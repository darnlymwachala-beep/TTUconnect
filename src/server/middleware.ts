import { NextFunction, Request, Response } from 'express';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { administratorAccounts, sessions, users } from '../db/schema.ts';
import { hashToken, verifySignedSessionFormat } from './crypto.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthenticatedUser {
  id: number;
  uid: string;
  email: string;
  age: number;
  role: string;
  status: string;
  verificationStatus: string;
}

export interface AuthRequest extends Request {
  currentUser?: AuthenticatedUser;
  authToken?: string;
  adminRecord?: {
    id: number;
    adminRole: string;
  };
}

export const SESSION_COOKIE_NAME = 'ttu_session';

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

function validateCsrfForCookieMutation(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  if (req.headers.authorization?.startsWith('Bearer ')) return true;
  if (req.headers['x-requested-with'] === 'TTUConnect') return true;

  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
    const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;

    if (!bearerToken && cookieToken && !validateCsrfForCookieMutation(req)) {
      return res.status(403).json({ error: 'CSRF validation failed for session cookie mutation.' });
    }

    const token = bearerToken || cookieToken;
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    // 1. Check TTU Connect session token
    if (verifySignedSessionFormat(token)) {
      const tokenHash = hashToken(token);
      const rows = await db
        .select({
          id: users.id,
          uid: users.uid,
          email: users.email,
          age: users.age,
          role: users.role,
          status: users.status,
          verificationStatus: users.verificationStatus,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
        .limit(1);

      const user = rows[0];
      if (!user) {
        return res.status(401).json({ error: 'Session expired or invalid.' });
      }
      if (user.status === 'suspended') {
        return res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
      }
      if (user.status === 'deleted') {
        return res.status(401).json({ error: 'This account is no longer active.' });
      }

      req.currentUser = user;
      req.authToken = token;
      return next();
    }

    // 2. Fallback: Firebase ID token verification (only when Firebase Admin is configured)
    if (!adminAuth) {
      return res.status(401).json({ error: 'Invalid or expired session token.' });
    }
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const rows = await db
        .select({
          id: users.id,
          uid: users.uid,
          email: users.email,
          age: users.age,
          role: users.role,
          status: users.status,
          verificationStatus: users.verificationStatus,
        })
        .from(users)
        .where(eq(users.uid, decoded.uid))
        .limit(1);

      const user = rows[0];
      if (!user) {
        return res.status(401).json({ error: 'Account onboarding incomplete.' });
      }
      if (user.status === 'suspended') {
        return res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
      }
      if (user.status === 'deleted') {
        return res.status(401).json({ error: 'This account is no longer active.' });
      }

      req.currentUser = user;
      req.authToken = token;
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid authentication token.' });
    }
  } catch (err) {
    console.error('Auth middleware error:', err);
    return res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

export function requireVerifiedStudent(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.currentUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.currentUser.age < 18) {
    return res.status(403).json({ error: 'TTU Connect is strictly restricted to adults aged 18 and above.' });
  }
  if (req.currentUser.verificationStatus !== 'verified') {
    return res.status(403).json({
      error: 'Student affiliation verification is pending administrator review.',
      code: 'VERIFICATION_REQUIRED',
      verificationStatus: req.currentUser.verificationStatus,
    });
  }
  return next();
}

export async function requireAdmin(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.currentUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (!['admin', 'super_admin'].includes(req.currentUser.role)) {
    return res.status(403).json({ error: 'Administrator privileges required.' });
  }

  try {
    const adminRows = await db
      .select({
        id: administratorAccounts.id,
        adminRole: administratorAccounts.adminRole,
        isActive: administratorAccounts.isActive,
        lastVerifiedAt: administratorAccounts.lastVerifiedAt,
      })
      .from(administratorAccounts)
      .where(eq(administratorAccounts.userId, req.currentUser.id))
      .limit(1);

    const admin = adminRows[0];
    if (!admin || !admin.isActive) {
      return res.status(403).json({ error: 'Administrator account is inactive or unauthorized.' });
    }

    req.adminRecord = { id: admin.id, adminRole: admin.adminRole };
    return next();
  } catch (err) {
    console.error('Admin check error:', err);
    return res.status(500).json({ error: 'Failed to verify administrator access.' });
  }
}
