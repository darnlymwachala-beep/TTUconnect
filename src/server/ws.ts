import { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { eq, and, gt, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  blocks,
  callLogs,
  conversations,
  matches,
  notifications,
  paymentEntitlements,
  profiles,
  sessions,
  users,
} from '../db/schema.ts';
import { hashToken, verifySignedSessionFormat } from './crypto.ts';
import { evaluateCallPermission } from './domain.ts';
import { SESSION_COOKIE_NAME } from './middleware.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export function extractCookieValue(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return '';
}

const userSockets = new Map<number, Set<WebSocket>>();

export function broadcastToUser(userId: number, event: string, data: unknown) {
  const sockets = userSockets.get(userId);
  if (!sockets || sockets.size === 0) return;

  const payload = JSON.stringify({ event, data, timestamp: new Date().toISOString() });
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

export function broadcastToUsers(userIds: number[], event: string, data: unknown) {
  for (const id of userIds) {
    broadcastToUser(id, event, data);
  }
}

async function authenticateSocketToken(token: string): Promise<number | null> {
  if (!token) return null;

  if (verifySignedSessionFormat(token)) {
    const tokenHash = hashToken(token);
    const rows = await db
      .select({ userId: sessions.userId, status: users.status })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
      .limit(1);

    if (rows[0] && rows[0].status === 'active') {
      return rows[0].userId;
    }
  }

  if (!adminAuth) return null;

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const rows = await db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);
    if (rows[0] && rows[0].status === 'active') {
      return rows[0].id;
    }
  } catch {
    return null;
  }

  return null;
}

const CALL_SIGNAL_EVENTS = new Set([
  'call:offer',
  'call:answer',
  'call:ice',
  'call:hangup',
  'call:reject',
  'call:missed',
  'call:busy',
  'call:media-state',
]);

async function handleCallSignal(
  ws: WebSocket,
  userId: number,
  rawMsg: string
) {
  let msg: any;
  try {
    msg = JSON.parse(rawMsg);
  } catch {
    return;
  }

  const event = typeof msg?.event === 'string' ? msg.event : '';
  if (!CALL_SIGNAL_EVENTS.has(event)) return;

  const conversationId = Number(msg?.conversationId);
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    ws.send(
      JSON.stringify({
        event: 'call:error',
        data: { conversationId: msg?.conversationId, reason: 'Invalid conversation ID.' },
      })
    );
    return;
  }

  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);

  // Strict participant authorization — admins and non-participants cannot inspect or join calls
  if (!conv || (conv.userLowId !== userId && conv.userHighId !== userId)) {
    ws.send(
      JSON.stringify({
        event: 'call:error',
        data: { conversationId, reason: 'Access denied to private call session.' },
      })
    );
    return;
  }

  const partnerId = conv.userLowId === userId ? conv.userHighId : conv.userLowId;
  const callLogId = Number.isInteger(Number(msg?.callLogId)) ? Number(msg.callLogId) : null;
  const callType = msg?.callType === 'video' ? 'video' : 'audio';

  const [matchRow] = await db
    .select()
    .from(matches)
    .where(eq(matches.id, conv.matchId))
    .limit(1);

  const [callerUser] = await db
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const [partnerUser] = await db
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, partnerId))
    .limit(1);

  const [callerProfile] = await db
    .select({
      displayName: profiles.displayName,
      avatarUrl: profiles.avatarUrl,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  const [partnerProfile] = await db
    .select({
      allowCallsFrom: profiles.allowCallsFrom,
    })
    .from(profiles)
    .where(eq(profiles.userId, partnerId))
    .limit(1);

  const blockRows = await db
    .select({ id: blocks.id })
    .from(blocks)
    .where(
      or(
        and(eq(blocks.blockerId, userId), eq(blocks.blockedUserId, partnerId)),
        and(eq(blocks.blockerId, partnerId), eq(blocks.blockedUserId, userId))
      )
    )
    .limit(1);

  const isBlocked = blockRows.length > 0;

  // Handle terminal / state signals cleanly
  if (
    event === 'call:hangup' ||
    event === 'call:reject' ||
    event === 'call:missed' ||
    event === 'call:busy'
  ) {
    if (callLogId) {
      const [existingLog] = await db
        .select()
        .from(callLogs)
        .where(and(eq(callLogs.id, callLogId), eq(callLogs.conversationId, conversationId)))
        .limit(1);

      if (existingLog) {
        const now = new Date();
        const durationSec = existingLog.connectedAt
          ? Math.max(0, Math.round((now.getTime() - existingLog.connectedAt.getTime()) / 1000))
          : 0;
        const nextStatus =
          event === 'call:reject'
            ? 'declined'
            : event === 'call:missed'
              ? 'missed'
              : event === 'call:busy'
                ? 'declined'
                : existingLog.connectedAt
                  ? 'ended'
                  : 'missed';

        await db
          .update(callLogs)
          .set({
            status: nextStatus,
            endedAt: now,
            durationSec,
            endReason: typeof msg?.reason === 'string' ? msg.reason.slice(0, 140) : event,
          })
          .where(eq(callLogs.id, existingLog.id));
      }
    }

    if (event === 'call:missed' && callerProfile?.displayName) {
      await db.insert(notifications).values({
        userId: partnerId,
        type: 'missed_call',
        title: `Missed ${callType === 'video' ? 'Video' : 'Voice'} Call`,
        body: `You missed a ${callType} call from ${callerProfile.displayName}.`,
        relatedEntityId: conversationId,
      });
      broadcastToUser(partnerId, 'notification:new', { type: 'missed_call', conversationId });
    }

    broadcastToUser(partnerId, event, {
      conversationId,
      fromUserId: userId,
      callLogId,
      callType,
      reason: msg?.reason,
    });
    return;
  }

  if (event === 'call:media-state') {
    broadcastToUser(partnerId, 'call:media-state', {
      conversationId,
      fromUserId: userId,
      callLogId,
      payload: msg?.payload ?? null,
    });
    return;
  }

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

  const isConversationFullyUnlocked = Boolean(
    conv.isPermanentlyUnlocked || entitlement?.isFullyUnlocked
  );

  const callPermission = evaluateCallPermission({
    isMatchedActive: matchRow?.status === 'active',
    isBlocked,
    callerActive: callerUser?.status === 'active',
    calleeActive: partnerUser?.status === 'active',
    isConversationFullyUnlocked,
    calleeAllowCallsFrom:
      event === 'call:offer'
        ? partnerProfile?.allowCallsFrom || 'everyone_matched'
        : 'everyone_matched',
  });

  if (!callPermission.allowed) {
    ws.send(
      JSON.stringify({
        event: 'call:error',
        data: {
          conversationId,
          reason: callPermission.reason || 'Calling is currently restricted for this conversation.',
        },
      })
    );
    return;
  }

  const partnerOnline = (userSockets.get(partnerId)?.size || 0) > 0;
  if (event === 'call:offer' && !partnerOnline) {
    await db.insert(callLogs).values({
      conversationId,
      callerId: userId,
      calleeId: partnerId,
      callType,
      status: 'missed',
      endedAt: new Date(),
      endReason: 'Recipient offline',
    });

    await db.insert(notifications).values({
      userId: partnerId,
      type: 'missed_call',
      title: `Missed ${callType === 'video' ? 'Video' : 'Voice'} Call`,
      body: `${callerProfile?.displayName || 'Your match'} tried to ${callType === 'video' ? 'video' : 'voice'} call you while you were away.`,
      relatedEntityId: conversationId,
    });

    ws.send(
      JSON.stringify({
        event: 'call:error',
        data: {
          conversationId,
          reason: 'Your match is currently offline. They were notified of your call attempt.',
        },
      })
    );
    return;
  }

  let resolvedCallLogId = callLogId;
  if (event === 'call:offer') {
    const [createdLog] = await db
      .insert(callLogs)
      .values({
        conversationId,
        callerId: userId,
        calleeId: partnerId,
        callType,
        status: 'ringing',
      })
      .returning();
    resolvedCallLogId = createdLog.id;

    // Echo callLogId back to caller so hangup/missed tracking stays exact
    ws.send(
      JSON.stringify({
        event: 'call:ringing',
        data: {
          conversationId,
          callLogId: resolvedCallLogId,
          callType,
        },
      })
    );
  } else if (event === 'call:answer' && resolvedCallLogId) {
    await db
      .update(callLogs)
      .set({
        status: 'active',
        connectedAt: new Date(),
      })
      .where(and(eq(callLogs.id, resolvedCallLogId), eq(callLogs.conversationId, conversationId)));
  }

  broadcastToUser(partnerId, event, {
    conversationId,
    fromUserId: userId,
    callLogId: resolvedCallLogId,
    callType,
    callerName: callerProfile?.displayName || 'Your match',
    callerAvatar: callerProfile?.avatarUrl || '',
    payload: msg.payload ?? null,
  });
}

export function initWebSocketServer(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws, req) => {
    try {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const queryToken = url.searchParams.get('token') || '';
      const cookieToken = extractCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
      const token = queryToken || cookieToken;
      const userId = await authenticateSocketToken(token);

      if (!userId) {
        ws.close(4001, 'Unauthorized');
        return;
      }

      if (!userSockets.has(userId)) {
        userSockets.set(userId, new Set());
      }
      userSockets.get(userId)!.add(ws);

      ws.send(JSON.stringify({ event: 'connected', data: { userId } }));

      ws.on('message', (raw) => {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 65_536) return;
        handleCallSignal(ws, userId, text).catch(() => {});
      });

      ws.on('close', () => {
        const set = userSockets.get(userId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            userSockets.delete(userId);
          }
        }
      });

      ws.on('error', () => {
        const set = userSockets.get(userId);
        if (set) {
          set.delete(ws);
        }
      });
    } catch {
      ws.close(4000, 'Connection error');
    }
  });

  return wss;
}
