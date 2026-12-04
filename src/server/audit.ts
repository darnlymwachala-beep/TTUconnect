import { Request } from 'express';
import { db } from '../db/index.ts';
import { auditLogs } from '../db/schema.ts';

export async function logAudit(params: {
  actorUserId?: number | null;
  action: string;
  targetType: string;
  targetId?: string | number | null;
  metadata?: Record<string, unknown>;
  req?: Request;
}) {
  try {
    const ipAddress =
      params.req?.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() ||
      params.req?.ip ||
      null;

    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId ?? null,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId !== undefined && params.targetId !== null ? String(params.targetId) : null,
      metadata: params.metadata ?? {},
      ipAddress,
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}
