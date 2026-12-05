import { Router } from 'express';
import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  blocks,
  conversations,
  matches,
  messages,
  participantMessageCounters,
  paymentEntitlements,
  profiles,
  users,
} from '../../db/schema.ts';
import { FREE_MESSAGE_QUOTA, orderUserPair } from '../domain.ts';
import { AuthRequest, requireAuth, requireVerifiedStudent } from '../middleware.ts';
import { formatPublicProfile } from './discovery.ts';
import { logAudit } from '../audit.ts';

const router = Router();

router.get('/', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;

    const [matchRows, blockRows] = await Promise.all([
      db
        .select()
        .from(matches)
        .where(or(eq(matches.userLowId, myId), eq(matches.userHighId, myId)))
        .orderBy(desc(matches.createdAt)),
      db
        .select()
        .from(blocks)
        .where(or(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, myId))),
    ]);

    const blockedSet = new Set<number>();
    for (const b of blockRows) {
      blockedSet.add(b.blockerId === myId ? b.blockedUserId : b.blockerId);
    }

    const activeMatchCandidates = matchRows.filter((m) => {
      const partnerId = m.userLowId === myId ? m.userHighId : m.userLowId;
      return !blockedSet.has(partnerId);
    });

    if (activeMatchCandidates.length === 0) {
      return res.json({ matches: [] });
    }

    const partnerIds = Array.from(
      new Set(
        activeMatchCandidates.map((m) =>
          m.userLowId === myId ? m.userHighId : m.userLowId
        )
      )
    );
    const matchIds = activeMatchCandidates.map((m) => m.id);

    const [partnerUsers, partnerProfiles, convRows, myEntitlements] = await Promise.all([
      db
        .select({ id: users.id, status: users.status, verificationStatus: users.verificationStatus })
        .from(users)
        .where(inArray(users.id, partnerIds)),
      db
        .select()
        .from(profiles)
        .where(inArray(profiles.userId, partnerIds)),
      db
        .select()
        .from(conversations)
        .where(inArray(conversations.matchId, matchIds)),
      db
        .select()
        .from(paymentEntitlements)
        .where(or(eq(paymentEntitlements.userLowId, myId), eq(paymentEntitlements.userHighId, myId))),
    ]);

    const userMap = new Map(partnerUsers.map((u) => [u.id, u]));
    const profileMap = new Map(partnerProfiles.map((p) => [p.userId, p]));
    const convByMatchMap = new Map(convRows.map((c) => [c.matchId, c]));
    const entitlementMap = new Map(
      myEntitlements.map((e) => [`${e.userLowId}:${e.userHighId}`, e])
    );

    const convIds = convRows.map((c) => c.id);
    const [myCounters, unreadGrouped, latestMsgs] = convIds.length
      ? await Promise.all([
          db
            .select()
            .from(participantMessageCounters)
            .where(
              and(
                inArray(participantMessageCounters.conversationId, convIds),
                eq(participantMessageCounters.userId, myId)
              )
            ),
          db
            .select({
              conversationId: messages.conversationId,
              unreadCount: sql<number>`COUNT(*)::int`,
            })
            .from(messages)
            .where(
              and(
                inArray(messages.conversationId, convIds),
                ne(messages.senderId, myId),
                ne(messages.deliveryStatus, 'read')
              )
            )
            .groupBy(messages.conversationId),
          db
            .selectDistinctOn([messages.conversationId], {
              id: messages.id,
              conversationId: messages.conversationId,
              senderId: messages.senderId,
              body: messages.body,
              createdAt: messages.createdAt,
            })
            .from(messages)
            .where(inArray(messages.conversationId, convIds))
            .orderBy(messages.conversationId, desc(messages.createdAt), desc(messages.id)),
        ])
      : [[], [], []];

    const counterMap = new Map(myCounters.map((c) => [c.conversationId, c]));
    const unreadMap = new Map(unreadGrouped.map((u) => [u.conversationId, Number(u.unreadCount)]));
    const lastMsgMap = new Map(latestMsgs.map((msg) => [msg.conversationId, msg]));

    const enriched = [];
    for (const m of activeMatchCandidates) {
      const partnerId = m.userLowId === myId ? m.userHighId : m.userLowId;
      const partnerUser = userMap.get(partnerId);
      if (!partnerUser || partnerUser.status !== 'active') continue;

      const partnerProfile = profileMap.get(partnerId);
      if (!partnerProfile) continue;

      const conv = convByMatchMap.get(m.id);
      if (!conv) continue;

      const counter = counterMap.get(conv.id);
      const entitlement = entitlementMap.get(`${conv.userLowId}:${conv.userHighId}`);

      const isLowUser = myId === conv.userLowId;
      const myHasPaid = Boolean(
        counter?.hasPaid ||
          (isLowUser ? entitlement?.userLowPaid : entitlement?.userHighPaid) ||
          entitlement?.isFullyUnlocked
      );
      const myOutgoingCount = counter?.outgoingCount ?? 0;
      const freeQuotaLimit = counter?.freeQuotaLimit ?? conv.freeQuotaLimit ?? FREE_MESSAGE_QUOTA;
      const lastMsg = lastMsgMap.get(conv.id);

      enriched.push({
        matchId: m.id,
        status: m.status,
        createdAt: m.createdAt,
        conversationId: conv.id,
        isPermanentlyUnlocked: Boolean(entitlement?.isFullyUnlocked || conv.isPermanentlyUnlocked),
        myHasPaid,
        myOutgoingCount,
        freeQuotaLimit,
        unreadCount: unreadMap.get(conv.id) ?? 0,
        lastMessage: lastMsg
          ? {
              id: lastMsg.id,
              senderId: lastMsg.senderId,
              body: lastMsg.body,
              createdAt: lastMsg.createdAt,
            }
          : null,
        partner: formatPublicProfile(partnerProfile),
      });
    }

    return res.json({ matches: enriched });
  } catch (err) {
    console.error('Get matches error:', err);
    return res.status(500).json({ error: 'Unable to load matches.' });
  }
});

router.post('/:matchId/disconnect', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const matchId = Number(req.params.matchId);
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid match ID.' });
    }

    const [m] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
    if (!m || (m.userLowId !== myId && m.userHighId !== myId)) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    await db
      .update(matches)
      .set({ status: 'disconnected' })
      .where(eq(matches.id, matchId));

    await logAudit({
      actorUserId: myId,
      action: 'match.disconnected',
      targetType: 'match',
      targetId: matchId,
      req,
    });

    return res.json({
      ok: true,
      message: 'Match disconnected. Existing payment entitlements are retained if you reconnect later.',
    });
  } catch (err) {
    console.error('Disconnect match error:', err);
    return res.status(500).json({ error: 'Unable to disconnect match.' });
  }
});

router.post('/:matchId/reconnect', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const matchId = Number(req.params.matchId);
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid match ID.' });
    }

    const [m] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
    if (!m || (m.userLowId !== myId && m.userHighId !== myId)) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const partnerId = m.userLowId === myId ? m.userHighId : m.userLowId;
    const blockRows = await db
      .select({ id: blocks.id })
      .from(blocks)
      .where(
        or(
          and(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, partnerId)),
          and(eq(blocks.blockerId, partnerId), eq(blocks.blockedUserId, myId))
        )
      )
      .limit(1);

    if (blockRows.length > 0) {
      return res.status(403).json({ error: 'Cannot reconnect while a block is active.' });
    }

    const [userLowId, userHighId] = orderUserPair(myId, partnerId);

    await db.transaction(async (tx) => {
      await tx
        .update(matches)
        .set({ status: 'active', reconnectedAt: new Date() })
        .where(eq(matches.id, matchId));

      const [entitlement] = await tx
        .select()
        .from(paymentEntitlements)
        .where(
          and(
            eq(paymentEntitlements.userLowId, userLowId),
            eq(paymentEntitlements.userHighId, userHighId)
          )
        )
        .limit(1);

      if (entitlement) {
        await tx
          .update(conversations)
          .set({
            isPermanentlyUnlocked: entitlement.isFullyUnlocked,
            unlockedAt: entitlement.unlockedAt,
          })
          .where(eq(conversations.matchId, matchId));
      }
    });

    await logAudit({
      actorUserId: myId,
      action: 'match.reconnected',
      targetType: 'match',
      targetId: matchId,
      req,
    });

    return res.json({ ok: true, message: 'Match reconnected with existing entitlements preserved.' });
  } catch (err) {
    console.error('Reconnect match error:', err);
    return res.status(500).json({ error: 'Unable to reconnect match.' });
  }
});

export default router;
