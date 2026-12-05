import { Router } from 'express';
import { and, eq, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  blocks,
  conversations,
  likes,
  matches,
  notifications,
  participantMessageCounters,
  paymentEntitlements,
  profiles,
  users,
} from '../../db/schema.ts';
import { FREE_MESSAGE_QUOTA, orderUserPair } from '../domain.ts';
import { AuthRequest, requireAuth, requireVerifiedStudent } from '../middleware.ts';
import { createRateLimiter } from '../rateLimit.ts';
import { broadcastToUsers } from '../ws.ts';
import { logAudit } from '../audit.ts';
import { getPlatformSettings } from '../platform.ts';

const router = Router();

const discoveryLimiter = createRateLimiter({
  name: 'discovery',
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyGenerator: (req) => String((req as AuthRequest).currentUser?.id || req.ip),
});

export function formatPublicProfile(profile: typeof profiles.$inferSelect) {
  const photos = [profile.avatarUrl, ...(profile.additionalPhotos || [])].filter(Boolean);
  return {
    userId: profile.userId,
    displayName: profile.displayName,
    age: profile.showAge ? profile.age : null,
    gender: profile.showGender ? profile.gender : null,
    location: profile.showLocation ? profile.location : null,
    course: profile.showCourse ? profile.course : null,
    yearOfStudy: profile.showYear ? profile.yearOfStudy : null,
    avatarUrl: profile.avatarUrl,
    bio: profile.bio,
    interests: profile.interests,
    preferredConnections: profile.preferredConnections,
    additionalPhotos: profile.additionalPhotos,
    photos,
    allowCallsFrom: profile.allowCallsFrom || 'everyone_matched',
  };
}

router.get('/', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const settings = await getPlatformSettings();
    if (!settings.discoveryEnabled) {
      return res.json({
        profiles: [],
        discoveryDisabled: true,
        message: 'Discovery is temporarily paused by platform administration.',
      });
    }

    const myId = req.currentUser!.id;
    const interestFilter =
      typeof req.query.interest === 'string' ? req.query.interest.trim().toLowerCase() : '';
    const preferenceFilter =
      typeof req.query.preference === 'string' ? req.query.preference.trim().toLowerCase() : '';
    const rawLimit = Number(req.query.limit ?? 25);
    const rawOffset = Number(req.query.offset ?? 0);
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 25;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

    const [blockRows, myLikes, candidates] = await Promise.all([
      db
        .select({ blockerId: blocks.blockerId, blockedUserId: blocks.blockedUserId })
        .from(blocks)
        .where(or(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, myId))),
      db
        .select({ toUserId: likes.toUserId })
        .from(likes)
        .where(eq(likes.fromUserId, myId)),
      db
        .select({ profile: profiles, user: users })
        .from(profiles)
        .innerJoin(users, eq(profiles.userId, users.id))
        .where(
          and(
            ne(users.id, myId),
            eq(users.status, 'active'),
            eq(users.verificationStatus, 'verified'),
            eq(profiles.isDiscoverable, true)
          )
        ),
    ]);

    const blockedIds = new Set<number>();
    for (const b of blockRows) {
      if (b.blockerId === myId) blockedIds.add(b.blockedUserId);
      if (b.blockedUserId === myId) blockedIds.add(b.blockerId);
    }

    const respondedIds = new Set<number>(myLikes.map((l) => l.toUserId));

    const visible = candidates
      .filter(({ user, profile }) => {
        if (user.age < 18) return false;
        if (blockedIds.has(user.id)) return false;
        if (respondedIds.has(user.id)) return false;
        // Require at least 1 photo on discoverable profile
        if (!profile.avatarUrl && (!profile.additionalPhotos || profile.additionalPhotos.length === 0)) {
          return false;
        }

        if (interestFilter) {
          const hasInterest = (profile.interests || []).some((i) =>
            i.toLowerCase().includes(interestFilter)
          );
          if (!hasInterest) return false;
        }
        if (preferenceFilter) {
          const hasPref = (profile.preferredConnections || []).some((p) =>
            p.toLowerCase().includes(preferenceFilter)
          );
          if (!hasPref) return false;
        }
        return true;
      })
      .map(({ profile }) => formatPublicProfile(profile));

    const page = visible.slice(offset, offset + limit);

    return res.json({
      profiles: page,
      totalCount: visible.length,
      hasMore: offset + page.length < visible.length,
    });
  } catch (err) {
    console.error('Discovery feed error:', err);
    return res.status(500).json({ error: 'Unable to load discovery feed.' });
  }
});

router.post('/respond', requireAuth, requireVerifiedStudent, discoveryLimiter, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      targetUserId: z.coerce.number().int().positive(),
      decision: z.enum(['like', 'pass']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid discovery response.' });
    }

    const myId = req.currentUser!.id;
    const { targetUserId, decision } = parsed.data;

    if (targetUserId === myId) {
      return res.status(400).json({ error: 'You cannot like or pass on your own profile.' });
    }

    const [targetUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);

    if (!targetUser || targetUser.status !== 'active' || targetUser.verificationStatus !== 'verified') {
      return res.status(404).json({ error: 'Target student profile is unavailable.' });
    }

    const blockCheck = await db
      .select({ id: blocks.id })
      .from(blocks)
      .where(
        or(
          and(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, targetUserId)),
          and(eq(blocks.blockerId, targetUserId), eq(blocks.blockedUserId, myId))
        )
      )
      .limit(1);

    if (blockCheck.length > 0) {
      return res.status(403).json({ error: 'Cannot interact with a blocked user.' });
    }

    const existingLike = await db
      .select({ id: likes.id, decision: likes.decision })
      .from(likes)
      .where(and(eq(likes.fromUserId, myId), eq(likes.toUserId, targetUserId)))
      .limit(1);

    if (existingLike.length > 0) {
      return res.status(409).json({ error: 'You have already responded to this profile.' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.insert(likes).values({
        fromUserId: myId,
        toUserId: targetUserId,
        decision,
      });

      if (decision !== 'like') {
        return { matched: false as const };
      }

      const [mutual] = await tx
        .select({ id: likes.id })
        .from(likes)
        .where(
          and(
            eq(likes.fromUserId, targetUserId),
            eq(likes.toUserId, myId),
            eq(likes.decision, 'like')
          )
        )
        .limit(1);

      if (!mutual) {
        return { matched: false as const };
      }

      const [userLowId, userHighId] = orderUserPair(myId, targetUserId);

      let [matchRow] = await tx
        .select()
        .from(matches)
        .where(and(eq(matches.userLowId, userLowId), eq(matches.userHighId, userHighId)))
        .limit(1);

      if (!matchRow) {
        [matchRow] = await tx
          .insert(matches)
          .values({ userLowId, userHighId, status: 'active' })
          .returning();
      } else if (matchRow.status !== 'active') {
        [matchRow] = await tx
          .update(matches)
          .set({ status: 'active', reconnectedAt: new Date() })
          .where(eq(matches.id, matchRow.id))
          .returning();
      }

      let [entitlement] = await tx
        .select()
        .from(paymentEntitlements)
        .where(
          and(
            eq(paymentEntitlements.userLowId, userLowId),
            eq(paymentEntitlements.userHighId, userHighId)
          )
        )
        .limit(1);

      if (!entitlement) {
        [entitlement] = await tx
          .insert(paymentEntitlements)
          .values({ userLowId, userHighId })
          .returning();
      }

      let [conversation] = await tx
        .select()
        .from(conversations)
        .where(eq(conversations.matchId, matchRow.id))
        .limit(1);

      if (!conversation) {
        [conversation] = await tx
          .insert(conversations)
          .values({
            matchId: matchRow.id,
            userLowId,
            userHighId,
            freeMessagesUsed: 0,
            freeQuotaLimit: FREE_MESSAGE_QUOTA,
            isPermanentlyUnlocked: entitlement.isFullyUnlocked,
            unlockedAt: entitlement.unlockedAt,
          })
          .returning();
      } else if (entitlement.isFullyUnlocked && !conversation.isPermanentlyUnlocked) {
        [conversation] = await tx
          .update(conversations)
          .set({
            isPermanentlyUnlocked: true,
            unlockedAt: entitlement.unlockedAt || new Date(),
          })
          .where(eq(conversations.id, conversation.id))
          .returning();
      }

      const unlocked = entitlement.isFullyUnlocked;

      await tx
        .insert(participantMessageCounters)
        .values({
          conversationId: conversation.id,
          userId: userLowId,
          outgoingCount: 0,
          freeQuotaLimit: FREE_MESSAGE_QUOTA,
          hasPaid: unlocked || entitlement.userLowPaid,
        })
        .onConflictDoUpdate({
          target: [participantMessageCounters.conversationId, participantMessageCounters.userId],
          set: { hasPaid: unlocked || entitlement.userLowPaid },
        });

      await tx
        .insert(participantMessageCounters)
        .values({
          conversationId: conversation.id,
          userId: userHighId,
          outgoingCount: 0,
          freeQuotaLimit: FREE_MESSAGE_QUOTA,
          hasPaid: unlocked || entitlement.userHighPaid,
        })
        .onConflictDoUpdate({
          target: [participantMessageCounters.conversationId, participantMessageCounters.userId],
          set: { hasPaid: unlocked || entitlement.userHighPaid },
        });

      const [myProfile] = await tx
        .select({ displayName: profiles.displayName })
        .from(profiles)
        .where(eq(profiles.userId, myId))
        .limit(1);
      const [targetProfile] = await tx
        .select({ displayName: profiles.displayName })
        .from(profiles)
        .where(eq(profiles.userId, targetUserId))
        .limit(1);

      await tx.insert(notifications).values([
        {
          userId: myId,
          type: 'new_match',
          title: 'New Mutual Match',
          body: `You and ${targetProfile?.displayName || 'a TTU student'} liked each other. Start chatting with 5 free messages!`,
          relatedEntityId: conversation.id,
        },
        {
          userId: targetUserId,
          type: 'new_match',
          title: 'New Mutual Match',
          body: `You and ${myProfile?.displayName || 'a TTU student'} liked each other. Start chatting with 5 free messages!`,
          relatedEntityId: conversation.id,
        },
      ]);

      return {
        matched: true as const,
        matchId: matchRow.id,
        conversationId: conversation.id,
        partnerDisplayName: targetProfile?.displayName || 'TTU Student',
      };
    });

    if (result.matched) {
      broadcastToUsers([myId, targetUserId], 'match:new', {
        matchId: result.matchId,
        conversationId: result.conversationId,
      });
      broadcastToUsers([myId, targetUserId], 'notification:new', {
        type: 'new_match',
      });
      await logAudit({
        actorUserId: myId,
        action: 'match.created',
        targetType: 'match',
        targetId: result.matchId,
        metadata: { conversationId: result.conversationId },
        req,
      });
    }

    return res.json(result);
  } catch (err) {
    console.error('Discovery respond error:', err);
    return res.status(500).json({ error: 'Unable to record your response.' });
  }
});

// GET /api/discovery/incoming-likes — Students who already liked you (pending your response)
router.get('/incoming-likes', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;

    const blockRows = await db
      .select({ blockerId: blocks.blockerId, blockedUserId: blocks.blockedUserId })
      .from(blocks)
      .where(or(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, myId)));

    const blockedIds = new Set<number>();
    for (const b of blockRows) {
      blockedIds.add(b.blockerId === myId ? b.blockedUserId : b.blockerId);
    }

    const myResponses = await db
      .select({ toUserId: likes.toUserId })
      .from(likes)
      .where(eq(likes.fromUserId, myId));
    const respondedSet = new Set(myResponses.map((r) => r.toUserId));

    const incomingRows = await db
      .select({
        likedAt: likes.createdAt,
        profile: profiles,
        userStatus: users.status,
        userVerification: users.verificationStatus,
        userAge: users.age,
      })
      .from(likes)
      .innerJoin(users, eq(likes.fromUserId, users.id))
      .innerJoin(profiles, eq(likes.fromUserId, profiles.userId))
      .where(and(eq(likes.toUserId, myId), eq(likes.decision, 'like')));

    const visibleLikes = incomingRows
      .filter(
        (r) =>
          r.userStatus === 'active' &&
          r.userVerification === 'verified' &&
          r.userAge >= 18 &&
          !blockedIds.has(r.profile.userId) &&
          !respondedSet.has(r.profile.userId)
      )
      .map((r) => ({
        likedAt: r.likedAt,
        profile: formatPublicProfile(r.profile),
      }));

    return res.json({ likes: visibleLikes });
  } catch (err) {
    console.error('Incoming likes error:', err);
    return res.status(500).json({ error: 'Unable to load incoming likes.' });
  }
});

// GET /api/discovery/profile/:userId — View a verified student's public profile
router.get('/profile/:userId', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const targetUserId = Number(req.params.userId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }

    const blockCheck = await db
      .select({ id: blocks.id })
      .from(blocks)
      .where(
        or(
          and(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, targetUserId)),
          and(eq(blocks.blockerId, targetUserId), eq(blocks.blockedUserId, myId))
        )
      )
      .limit(1);
    if (blockCheck.length > 0) {
      return res.status(403).json({ error: 'Profile unavailable.' });
    }

    const [row] = await db
      .select({ user: users, profile: profiles })
      .from(users)
      .innerJoin(profiles, eq(users.id, profiles.userId))
      .where(eq(users.id, targetUserId))
      .limit(1);

    if (
      !row ||
      row.user.status !== 'active' ||
      row.user.verificationStatus !== 'verified' ||
      row.user.age < 18
    ) {
      return res.status(404).json({ error: 'Student profile not found.' });
    }

    const [myLike] = await db
      .select({ decision: likes.decision })
      .from(likes)
      .where(and(eq(likes.fromUserId, myId), eq(likes.toUserId, targetUserId)))
      .limit(1);

    return res.json({
      profile: formatPublicProfile(row.profile),
      myDecision: myLike?.decision || null,
    });
  } catch (err) {
    console.error('View profile error:', err);
    return res.status(500).json({ error: 'Unable to load student profile.' });
  }
});

export default router;
