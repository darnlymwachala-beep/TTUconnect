import { Router } from 'express';
import { and, desc, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  blocks,
  matches,
  messages,
  notifications,
  profiles,
  reports,
} from '../../db/schema.ts';
import { orderUserPair } from '../domain.ts';
import { AuthRequest, requireAuth } from '../middleware.ts';
import { createRateLimiter } from '../rateLimit.ts';
import { logAudit } from '../audit.ts';

const router = Router();

const reportLimiter = createRateLimiter({
  name: 'reports',
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  keyGenerator: (req) => String((req as AuthRequest).currentUser?.id || req.ip),
});

// Safety features (blocking & reporting) remain 100% free at all times.
router.post('/block', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({ targetUserId: z.coerce.number().int().positive() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid target user ID is required.' });
    }

    const myId = req.currentUser!.id;
    const { targetUserId } = parsed.data;
    if (myId === targetUserId) {
      return res.status(400).json({ error: 'You cannot block yourself.' });
    }

    const [low, high] = orderUserPair(myId, targetUserId);

    await db.transaction(async (tx) => {
      await tx
        .insert(blocks)
        .values({ blockerId: myId, blockedUserId: targetUserId })
        .onConflictDoNothing();

      await tx
        .update(matches)
        .set({ status: 'disconnected' })
        .where(and(eq(matches.userLowId, low), eq(matches.userHighId, high)));
    });

    await logAudit({
      actorUserId: myId,
      action: 'safety.user_blocked',
      targetType: 'user',
      targetId: targetUserId,
      req,
    });

    return res.json({
      ok: true,
      message: 'User blocked. They can no longer view your profile or message you.',
    });
  } catch (err) {
    console.error('Block user error:', err);
    return res.status(500).json({ error: 'Unable to block user.' });
  }
});

router.delete('/block/:targetUserId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const targetUserId = Number(req.params.targetUserId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }

    await db
      .delete(blocks)
      .where(and(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, targetUserId)));

    await logAudit({
      actorUserId: myId,
      action: 'safety.user_unblocked',
      targetType: 'user',
      targetId: targetUserId,
      req,
    });

    return res.json({ ok: true, message: 'User unblocked.' });
  } catch (err) {
    console.error('Unblock error:', err);
    return res.status(500).json({ error: 'Unable to unblock user.' });
  }
});

router.get('/blocks', requireAuth, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const rows = await db
      .select({
        id: blocks.id,
        blockedUserId: blocks.blockedUserId,
        createdAt: blocks.createdAt,
        displayName: profiles.displayName,
      })
      .from(blocks)
      .leftJoin(profiles, eq(blocks.blockedUserId, profiles.userId))
      .where(eq(blocks.blockerId, myId))
      .orderBy(desc(blocks.createdAt));

    return res.json({ blocks: rows });
  } catch (err) {
    console.error('Get blocks error:', err);
    return res.status(500).json({ error: 'Unable to load blocked users.' });
  }
});

router.post('/report', requireAuth, reportLimiter, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      reportedUserId: z.coerce.number().int().positive(),
      conversationId: z.coerce.number().int().positive().optional(),
      messageId: z.coerce.number().int().positive().optional(),
      reason: z.string().min(3).max(120),
      details: z.string().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please select a reason for your report.' });
    }

    const myId = req.currentUser!.id;
    if (myId === parsed.data.reportedUserId) {
      return res.status(400).json({ error: 'You cannot report your own account.' });
    }

    let resolvedConversationId = parsed.data.conversationId ?? null;
    if (parsed.data.messageId) {
      const [msg] = await db
        .select({ id: messages.id, conversationId: messages.conversationId })
        .from(messages)
        .where(
          and(
            eq(messages.id, parsed.data.messageId),
            or(
              eq(messages.senderId, parsed.data.reportedUserId),
              eq(messages.senderId, myId)
            )
          )
        )
        .limit(1);
      if (!msg) {
        return res.status(404).json({ error: 'Referenced message not found.' });
      }
      if (!resolvedConversationId) {
        resolvedConversationId = msg.conversationId;
      }
    }

    const [created] = await db
      .insert(reports)
      .values({
        reporterId: myId,
        reportedUserId: parsed.data.reportedUserId,
        conversationId: resolvedConversationId,
        messageId: parsed.data.messageId ?? null,
        reason: parsed.data.reason.trim(),
        details: parsed.data.details?.trim() || null,
        status: 'open',
      })
      .returning();

    await logAudit({
      actorUserId: myId,
      action: 'safety.report_submitted',
      targetType: 'report',
      targetId: created.id,
      metadata: { reportedUserId: parsed.data.reportedUserId },
      req,
    });

    return res.status(201).json({
      report: created,
      message: 'Report submitted to TTU Connect moderation team.',
    });
  } catch (err) {
    console.error('Report error:', err);
    return res.status(500).json({ error: 'Unable to submit report.' });
  }
});

router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, myId))
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    return res.json({ notifications: rows });
  } catch (err) {
    console.error('Notifications error:', err);
    return res.status(500).json({ error: 'Unable to load notifications.' });
  }
});

router.post('/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.userId, req.currentUser!.id), eq(notifications.isRead, false)));

    return res.json({ ok: true });
  } catch (err) {
    console.error('Mark notifications read error:', err);
    return res.status(500).json({ error: 'Unable to update notifications.' });
  }
});

export default router;
