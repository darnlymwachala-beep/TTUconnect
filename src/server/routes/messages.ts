import { Router } from 'express';
import { and, desc, eq, lt, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  blocks,
  conversations,
  matches,
  messages,
  notifications,
  participantMessageCounters,
  paymentEntitlements,
  profiles,
  users,
} from '../../db/schema.ts';
import {
  evaluateMessagingPermission,
  FREE_MESSAGE_QUOTA,
  validateSafeAudioDataUrl,
} from '../domain.ts';
import { AuthRequest, requireAuth, requireVerifiedStudent } from '../middleware.ts';
import { createRateLimiter } from '../rateLimit.ts';
import { broadcastToUser, broadcastToUsers } from '../ws.ts';
import { formatPublicProfile } from './discovery.ts';

const router = Router();

const messageLimiter = createRateLimiter({
  name: 'messages',
  windowMs: 60 * 1000,
  maxRequests: 40,
  keyGenerator: (req) => String((req as AuthRequest).currentUser?.id || req.ip),
});

async function getConversationContext(conversationId: number, myId: number) {
  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!conv) return { error: 'Conversation not found.', status: 404 as const };
  if (conv.userLowId !== myId && conv.userHighId !== myId) {
    return { error: 'Access denied to private conversation.', status: 403 as const };
  }

  const partnerId = conv.userLowId === myId ? conv.userHighId : conv.userLowId;

  const [matchRow] = await db
    .select()
    .from(matches)
    .where(eq(matches.id, conv.matchId))
    .limit(1);

  const [partnerUser] = await db
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, partnerId))
    .limit(1);

  if (!partnerUser || partnerUser.status !== 'active') {
    return { error: 'Participant account is unavailable.', status: 403 as const };
  }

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

  const isBlocked = blockRows.length > 0;

  return {
    conv,
    matchRow,
    partnerId,
    isBlocked,
  };
}

router.get('/:id', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const conversationId = Number(req.params.id);
    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: 'Invalid conversation ID.' });
    }

    const ctx = await getConversationContext(conversationId, myId);
    if ('error' in ctx) {
      return res.status(ctx.status ?? 400).json({ error: ctx.error });
    }

    const { conv, matchRow, partnerId, isBlocked } = ctx;

    const [partnerProfile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, partnerId))
      .limit(1);

    const counterRows = await db
      .select()
      .from(participantMessageCounters)
      .where(eq(participantMessageCounters.conversationId, conv.id));

    const myCounter = counterRows.find((c) => c.userId === myId);
    const partnerCounter = counterRows.find((c) => c.userId === partnerId);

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
      myCounter?.hasPaid ||
        (isLowUser ? entitlement?.userLowPaid : entitlement?.userHighPaid) ||
        entitlement?.isFullyUnlocked
    );
    const partnerHasPaid = Boolean(
      partnerCounter?.hasPaid ||
        (isLowUser ? entitlement?.userHighPaid : entitlement?.userLowPaid) ||
        entitlement?.isFullyUnlocked
    );
    const isConversationFullyUnlocked = Boolean(myHasPaid && partnerHasPaid);

    const freeQuotaLimit = myCounter?.freeQuotaLimit ?? conv.freeQuotaLimit ?? FREE_MESSAGE_QUOTA;
    const myOutgoingCount = myCounter?.outgoingCount ?? 0;

    const permission = evaluateMessagingPermission({
      isMatchedActive: matchRow?.status === 'active',
      isBlocked,
      myOutgoingCount,
      freeQuotaLimit,
      myHasPaid,
      partnerHasPaid,
    });

    const rawLimit = Number(req.query.limit ?? 100);
    const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(10, Math.floor(rawLimit))) : 100;
    const rawBeforeId = Number(req.query.beforeId ?? 0);
    const beforeId = Number.isInteger(rawBeforeId) && rawBeforeId > 0 ? rawBeforeId : null;

    const historyDesc = await db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderId: messages.senderId,
        messageType: messages.messageType,
        body: messages.body,
        audioDataUrl: messages.audioDataUrl,
        audioDurationSec: messages.audioDurationSec,
        deliveryStatus: messages.deliveryStatus,
        readAt: messages.readAt,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(
        beforeId
          ? and(eq(messages.conversationId, conv.id), lt(messages.id, beforeId))
          : eq(messages.conversationId, conv.id)
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(limit + 1);

    const hasMoreMessages = historyDesc.length > limit;
    const history = (hasMoreMessages ? historyDesc.slice(0, limit) : historyDesc).reverse();

    return res.json({
      conversation: {
        id: conv.id,
        matchId: conv.matchId,
        matchStatus: matchRow?.status || 'disconnected',
        isPermanentlyUnlocked: isConversationFullyUnlocked,
        freeMessagesUsed: myOutgoingCount,
        freeQuotaLimit,
        unlockedByUserId: conv.unlockedByUserId,
        unlockedAt: conv.unlockedAt,
        isBlocked,
      },
      partner: partnerProfile ? formatPublicProfile(partnerProfile) : null,
      myCounter: {
        outgoingCount: myOutgoingCount,
        freeQuotaLimit,
        remainingFreeMessages: permission.remainingFreeMessages,
        hasPaid: myHasPaid,
        partnerHasPaid,
      },
      messagingState: permission,
      messages: history,
      hasMoreMessages,
    });
  } catch (err) {
    console.error('Load conversation error:', err);
    return res.status(500).json({ error: 'Unable to load conversation.' });
  }
});

router.post('/:id/messages', requireAuth, requireVerifiedStudent, messageLimiter, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const conversationId = Number(req.params.id);
    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: 'Invalid conversation ID.' });
    }

    const schema = z
      .object({
        messageType: z.enum(['text', 'audio']).default('text'),
        body: z.string().trim().max(1500, 'Message is too long.').optional(),
        audioDataUrl: z.string().optional(),
        audioDurationSec: z.coerce.number().int().min(1).max(120).optional(),
      })
      .superRefine((val, ctx) => {
        if (val.messageType === 'text' && (!val.body || val.body.length < 1)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Message cannot be empty.',
          });
        }
        if (val.messageType === 'audio') {
          if (!val.audioDataUrl || !validateSafeAudioDataUrl(val.audioDataUrl)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Invalid or oversized voice note. Record up to 120 seconds (WebM/OGG/MP4/WAV/MP3 under 1.5 MB).',
            });
          }
        }
      });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message.' });
    }

    const isAudio = parsed.data.messageType === 'audio';
    const durationSec = isAudio ? parsed.data.audioDurationSec || 1 : null;
    const formattedDuration =
      durationSec !== null
        ? `${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, '0')}`
        : '';
    const messageBody = isAudio
      ? `[Voice note · ${formattedDuration}]`
      : (parsed.data.body || '').trim();

    const ctx = await getConversationContext(conversationId, myId);
    if ('error' in ctx) {
      return res.status(ctx.status ?? 400).json({ error: ctx.error });
    }

    const { conv, matchRow, partnerId, isBlocked } = ctx;

    const txResult = await db.transaction(async (tx) => {
      const [freshConv] = await tx
        .select()
        .from(conversations)
        .where(eq(conversations.id, conv.id))
        .limit(1);

      const counterRows = await tx
        .select()
        .from(participantMessageCounters)
        .where(eq(participantMessageCounters.conversationId, conv.id));

      const counter = counterRows.find((c) => c.userId === myId);
      const partnerCounter = counterRows.find((c) => c.userId === partnerId);

      const [entitlement] = await tx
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
      const partnerHasPaid = Boolean(
        partnerCounter?.hasPaid ||
          (isLowUser ? entitlement?.userHighPaid : entitlement?.userLowPaid) ||
          entitlement?.isFullyUnlocked
      );

      const freeQuotaLimit = counter?.freeQuotaLimit ?? freshConv?.freeQuotaLimit ?? FREE_MESSAGE_QUOTA;
      const myOutgoingCount = counter?.outgoingCount ?? 0;

      const permission = evaluateMessagingPermission({
        isMatchedActive: matchRow?.status === 'active',
        isBlocked,
        myOutgoingCount,
        freeQuotaLimit,
        myHasPaid,
        partnerHasPaid,
      });

      if (!permission.allowed) {
        return {
          rejected: true as const,
          httpStatus: permission.requiresPayment ? 402 : 403,
          permission,
        };
      }

      const [createdMsg] = await tx
        .insert(messages)
        .values({
          conversationId: conv.id,
          senderId: myId,
          messageType: isAudio ? 'audio' : 'text',
          body: messageBody,
          audioDataUrl: isAudio ? parsed.data.audioDataUrl!.trim() : null,
          audioDurationSec: durationSec,
          deliveryStatus: 'delivered',
        })
        .returning();

      await tx
        .update(conversations)
        .set({ lastMessageAt: createdMsg.createdAt })
        .where(eq(conversations.id, conv.id));

      let nextOutgoingCount = myOutgoingCount + 1;
      if (!counter) {
        await tx.insert(participantMessageCounters).values({
          conversationId: conv.id,
          userId: myId,
          outgoingCount: 1,
          freeQuotaLimit,
          hasPaid: myHasPaid,
        });
        nextOutgoingCount = 1;
      } else {
        const [updatedCounter] = await tx
          .update(participantMessageCounters)
          .set({ outgoingCount: sql`${participantMessageCounters.outgoingCount} + 1` })
          .where(eq(participantMessageCounters.id, counter.id))
          .returning();
        nextOutgoingCount = updatedCounter.outgoingCount;
      }

      const [myProfile] = await tx
        .select({ displayName: profiles.displayName })
        .from(profiles)
        .where(eq(profiles.userId, myId))
        .limit(1);

      await tx.insert(notifications).values({
        userId: partnerId,
        type: 'new_message',
        title: isAudio ? 'New Voice Note' : 'New Private Message',
        body: isAudio
          ? `${myProfile?.displayName || 'Your match'} sent you a voice note (${formattedDuration}).`
          : `${myProfile?.displayName || 'Your match'} sent you a new message.`,
        relatedEntityId: conv.id,
      });

      const updatedPermission = evaluateMessagingPermission({
        isMatchedActive: matchRow?.status === 'active',
        isBlocked,
        myOutgoingCount: nextOutgoingCount,
        freeQuotaLimit,
        myHasPaid,
        partnerHasPaid,
      });

      return {
        rejected: false as const,
        message: createdMsg,
        outgoingCount: nextOutgoingCount,
        permission: updatedPermission,
      };
    });

    if (txResult.rejected) {
      return res.status(txResult.httpStatus).json({
        error: txResult.permission.reason,
        messagingState: txResult.permission,
      });
    }

    broadcastToUsers([myId, partnerId], 'message:new', {
      conversationId: conv.id,
      message: txResult.message,
    });
    broadcastToUser(partnerId, 'notification:new', {
      type: 'new_message',
      conversationId: conv.id,
    });

    return res.status(201).json({
      message: txResult.message,
      outgoingCount: txResult.outgoingCount,
      messagingState: txResult.permission,
    });
  } catch (err) {
    console.error('Send message error:', err);
    return res.status(500).json({ error: 'Unable to send message.' });
  }
});

router.post('/:id/read', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const conversationId = Number(req.params.id);
    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: 'Invalid conversation ID.' });
    }

    const ctx = await getConversationContext(conversationId, myId);
    if ('error' in ctx) {
      return res.status(ctx.status ?? 400).json({ error: ctx.error });
    }

    const now = new Date();
    const updated = await db
      .update(messages)
      .set({ deliveryStatus: 'read', readAt: now })
      .where(
        and(
          eq(messages.conversationId, conversationId),
          ne(messages.senderId, myId),
          ne(messages.deliveryStatus, 'read')
        )
      )
      .returning({ id: messages.id });

    if (updated.length > 0) {
      broadcastToUser(ctx.partnerId, 'message:read', {
        conversationId,
        readAt: now.toISOString(),
      });
    }

    return res.json({ markedRead: updated.length });
  } catch (err) {
    console.error('Mark read error:', err);
    return res.status(500).json({ error: 'Unable to mark messages as read.' });
  }
});

export default router;
