import crypto from 'node:crypto';
import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { callLogs, conversations } from '../../db/schema.ts';
import { AuthRequest, requireAuth, requireVerifiedStudent } from '../middleware.ts';

const router = Router();

/**
 * Build ICE server configuration strictly on the backend so any TURN secrets
 * stay out of browser bundles. Uses free Google STUN servers by default and
 * adds TURN servers only when configured via backend environment variables.
 */
export function buildIceServersConfig(): RTCIceServer[] {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ];

  const turnUrl = process.env.TURN_URL?.trim();
  const turnSecret = process.env.TURN_SECRET?.trim();
  const turnUsername = process.env.TURN_USERNAME?.trim();
  const turnCredential = process.env.TURN_CREDENTIAL?.trim();

  if (turnUrl) {
    const urls = turnUrl
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    if (urls.length > 0) {
      if (turnSecret) {
        // Ephemeral coturn REST API credentials (12-hour TTL)
        const unixExpiry = Math.floor(Date.now() / 1000) + 12 * 3600;
        const username = `${unixExpiry}:ttu_call`;
        const credential = crypto
          .createHmac('sha1', turnSecret)
          .update(username)
          .digest('base64');
        iceServers.push({ urls, username, credential });
      } else if (turnUsername && turnCredential) {
        iceServers.push({ urls, username: turnUsername, credential: turnCredential });
      }
    }
  }

  return iceServers;
}

router.get('/ice-servers', requireAuth, requireVerifiedStudent, (_req: AuthRequest, res) => {
  const iceServers = buildIceServersConfig();
  const hasTurn = iceServers.some((s) =>
    Array.isArray(s.urls)
      ? s.urls.some((u) => u.startsWith('turn:') || u.startsWith('turns:'))
      : typeof s.urls === 'string' && (s.urls.startsWith('turn:') || s.urls.startsWith('turns:'))
  );
  return res.json({ iceServers, hasTurn });
});

// Participant-only call history (metadata only, zero recordings; never exposed to admins)
router.get('/history/:conversationId', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const conversationId = Number(req.params.conversationId);
    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: 'Invalid conversation ID.' });
    }

    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);

    if (!conv || (conv.userLowId !== myId && conv.userHighId !== myId)) {
      return res.status(403).json({ error: 'Access denied to private call history.' });
    }

    const logs = await db
      .select({
        id: callLogs.id,
        conversationId: callLogs.conversationId,
        callerId: callLogs.callerId,
        calleeId: callLogs.calleeId,
        callType: callLogs.callType,
        status: callLogs.status,
        endReason: callLogs.endReason,
        startedAt: callLogs.startedAt,
        connectedAt: callLogs.connectedAt,
        endedAt: callLogs.endedAt,
        durationSec: callLogs.durationSec,
      })
      .from(callLogs)
      .where(eq(callLogs.conversationId, conversationId))
      .orderBy(desc(callLogs.startedAt))
      .limit(20);

    return res.json({ calls: logs });
  } catch (err) {
    console.error('Load call history error:', err);
    return res.status(500).json({ error: 'Unable to load call history.' });
  }
});

export default router;
