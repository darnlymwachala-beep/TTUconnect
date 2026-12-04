import { Router } from 'express';
import { and, desc, eq, ne, or } from 'drizzle-orm';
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

    const matchRows = await db
      .select()
      .from(matches)
      .where(or(eq(matches.userLowId, myId), eq(matches.userHighId, myId)))
      .orderBy(desc(matches.createdAt));

    const blockRows = await db
      .select()
      .from(blocks)
      .where(or(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, myId)));

    const blockedSet = new Set<number>();
    for (const b of blockRows) {
      blockedSet.add(b.blockerId === myId ? b.blockedUserId : b.blockerId);
    }

    const enriched = [];
    for (const m of matchRows) {
      const partnerId = m.userLowId === myId ? m.userHighId : m.userLowId;
      if (blockedSet.has(partnerId)) continue;

      const [partnerUser] = await db
        .select({ status: users.status, verificationStatus: users.verificationStatus })
        .from(users)
        .where(eq(users.id, partnerId))
        .limit(1);
      if (!partnerUser || partnerUser.status !== 'active') continue;

      const [partnerProfile] = await db
        .select()
        .from(profiles)
        .where(eq(profiles.userId, partnerId))
        .limit(1);
      if (!partnerProfile) continue;

      const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.matchId, m.id))
        .limit(1);
      if (!conv) continue;

      const [counter] = await db
        .select()
        .from(participantMessageCounters)
        .where(
          and(
            eq(participantMessageCounters.conversationId, conv.id),
            eq(participantMessageCounters.userId, myId)
          )
        )
        .limit(1);

      const [entitlement] = await db
        .select()
        .from(paymentEntitlements)
        .where(
          and(
            eq(paymentEntitlements.userLowId, conv.userLowId),
            eq(paymentEntitlements.userHighId, conv.userHighId)
          )
        )
        .limit(1);

      const isLowUser = myId === conv.userLowId;
      const myHasPaid = Boolean(
        counter?.hasPaid ||
          (isLowUser ? entitlement?.userLowPaid : entitlement?.userHighPaid) ||
          entitlement?.isFullyUnlocked
      );
      const myOutgoingCount = counter?.outgoingCount ?? 0;
      const freeQuotaLimit = counter?.freeQuotaLimit ?? conv.freeQuotaLimit ?? FREE_MESSAGE_QUOTA;

      const unreadRows = await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conv.id),
            ne(messages.senderId, myId),
            ne(messages.deliveryStatus, 'read')
          )
        );

      const [lastMsg] = await db
        .select({
          id: messages.id,
          senderId: messages.senderId,
          body: messages.body,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(eq(messages.conversationId, conv.id))
        .orderBy(desc(messages.createdAt))
        .limit(1);

      enriched.push({
        matchId: m.id,
        status: m.status,
        createdAt: m.createdAt,
        conversationId: conv.id,
        isPermanentlyUnlocked: Boolean(entitlement?.isFullyUnlocked || conv.isPermanentlyUnlocked),
        myHasPaid,
        myOutgoingCount,
        freeQuotaLimit,
        unreadCount: unreadRows.length,
        lastMessage: lastMsg || null,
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
