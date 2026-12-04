import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, count, desc, eq, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  administratorAccounts,
  auditLogs,
  conversations,
  kcbIpnEvents,
  matches,
  mediaAssets,
  messages,
  notifications,
  participantMessageCounters,
  paymentEntitlements,
  paymentTransactions,
  platformSettings,
  posts,
  profiles,
  reports,
  sessions,
  stories,
  studentVerifications,
  systemEvents,
  users,
} from '../../db/schema.ts';
import { hashPassword, verifyPassword } from '../crypto.ts';
import { getPlatformSettings, logSystemEvent } from '../platform.ts';
import {
  AuthRequest,
  requireAdmin,
  requireAuth,
  setSessionCookie,
} from '../middleware.ts';
import { createRateLimiter } from '../rateLimit.ts';
import { logAudit } from '../audit.ts';
import { broadcastToUser } from '../ws.ts';
import { createSessionForUser, loadUserPayload } from './auth.ts';

const router = Router();

const adminAuthLimiter = createRateLimiter({
  name: 'admin_auth',
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
});

// Public check for whether any administrator account exists (never exposes secrets)
router.get('/portal-status', async (_req, res) => {
  try {
    const [{ value: adminCount }] = await db
      .select({ value: count() })
      .from(administratorAccounts)
      .where(eq(administratorAccounts.isActive, true));

    return res.json({
      hasAnyAdmin: Number(adminCount) > 0,
      requiresEnvPasscode: Boolean(process.env.ADMIN_PASSCODE?.trim()),
    });
  } catch (err) {
    console.error('Admin portal status error:', err);
    return res.status(500).json({ error: 'Unable to check administrator portal status.' });
  }
});

// One-time initial administrator setup ONLY when no active administrator exists yet
router.post('/setup-initial', adminAuthLimiter, async (req, res) => {
  try {
    const schema = z.object({
      fullName: z.string().min(2).max(120),
      email: z.string().email().max(160),
      password: z.string().min(8).max(128),
      adminPasscode: z.string().min(6).max(64),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid name, email, password (8+ chars), and passcode (6+ chars) are required.' });
    }

    const [{ value: adminCount }] = await db
      .select({ value: count() })
      .from(administratorAccounts)
      .where(eq(administratorAccounts.isActive, true));

    if (Number(adminCount) > 0) {
      return res.status(403).json({
        error: 'An administrator account already exists. Please sign in using the administrator login.',
      });
    }

    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const emailNormalized = parsed.data.email.trim().toLowerCase();

    if (envEmail && emailNormalized !== envEmail) {
      return res.status(403).json({ error: 'Email does not match the designated ADMIN_EMAIL configuration.' });
    }
    if (envPasscode && parsed.data.adminPasscode !== envPasscode) {
      return res.status(403).json({ error: 'Invalid server administrator passcode.' });
    }

    const [existingEmail] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    if (existingEmail) {
      return res.status(409).json({
        error: 'This email is already registered. Use a dedicated administrator email address.',
      });
    }

    const now = new Date();
    const createdAdmin = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          uid: `admin_${crypto.randomUUID()}`,
          email: emailNormalized,
          fullName: parsed.data.fullName.trim(),
          passwordHash: hashPassword(parsed.data.password),
          dateOfBirth: '1995-01-01',
          age: 31,
          role: 'super_admin',
          status: 'active',
          verificationStatus: 'verified',
          privacyConsentAt: now,
          termsAcceptedAt: now,
        })
        .returning();

      await tx.insert(administratorAccounts).values({
        userId: user.id,
        adminRole: 'super_admin',
        pinHash: hashPassword(parsed.data.adminPasscode),
        isActive: true,
        lastVerifiedAt: now,
      });

      return user;
    });

    const { token } = await createSessionForUser(createdAdmin.id);
    setSessionCookie(res, token);

    await logAudit({
      actorUserId: createdAdmin.id,
      action: 'admin.initial_account_created',
      targetType: 'administrator_account',
      targetId: createdAdmin.id,
      metadata: { reason: 'Initial designated administrator account provisioned.' },
      req,
    });

    const payload = await loadUserPayload(createdAdmin.id);
    return res.status(201).json({ token, ...payload });
  } catch (err) {
    console.error('Setup initial admin error:', err);
    return res.status(500).json({ error: 'Unable to provision administrator account.' });
  }
});

// Separate dedicated Administrator Login (supports name or email + password; ordinary students rejected)
router.post('/login', adminAuthLimiter, async (req, res) => {
  try {
    const schema = z.object({
      identifier: z.string().trim().min(2).max(160).optional(),
      name: z.string().trim().min(2).max(160).optional(),
      email: z.string().trim().min(2).max(160).optional(),
      password: z.string().min(1),
      adminPasscode: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Administrator name and password are required.',
      });
    }

    const rawIdentifier = (
      parsed.data.identifier ||
      parsed.data.name ||
      parsed.data.email ||
      ''
    ).trim();

    if (rawIdentifier.length < 2) {
      return res.status(400).json({
        error: 'Administrator name and password are required.',
      });
    }

    const normalized = rawIdentifier.toLowerCase();

    // Find active administrator matching full_name, email, or profile display_name
    const candidates = await db
      .select({
        user: users,
        adminAcc: administratorAccounts,
        profileDisplayName: profiles.displayName,
      })
      .from(users)
      .leftJoin(administratorAccounts, eq(administratorAccounts.userId, users.id))
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(
        or(
          sql`LOWER(COALESCE(${users.fullName}, '')) = ${normalized}`,
          sql`LOWER(${users.email}) = ${normalized}`,
          sql`LOWER(COALESCE(${profiles.displayName}, '')) = ${normalized}`
        )
      )
      .limit(10);

    // Prefer an active administrator account if multiple records share a display name
    const matched =
      candidates.find(
        (c) =>
          c.adminAcc?.isActive &&
          (c.user.role === 'admin' || c.user.role === 'super_admin')
      ) || candidates[0];

    if (
      !matched ||
      !matched.user.passwordHash ||
      !verifyPassword(parsed.data.password, matched.user.passwordHash)
    ) {
      return res.status(401).json({ error: 'Invalid administrator name or password.' });
    }

    const { user, adminAcc } = matched;

    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    if (envEmail && user.email.toLowerCase() !== envEmail) {
      return res.status(403).json({ error: 'Access denied. Designated administrator account required.' });
    }

    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Administrator account is inactive or suspended.' });
    }

    if (!adminAcc || !adminAcc.isActive || (user.role !== 'admin' && user.role !== 'super_admin')) {
      await logAudit({
        actorUserId: user.id,
        action: 'admin.unauthorized_login_attempt',
        targetType: 'user',
        targetId: user.id,
        req,
      });
      return res.status(403).json({ error: 'Administrator privileges are restricted to designated accounts.' });
    }

    await db
      .update(administratorAccounts)
      .set({ lastVerifiedAt: new Date() })
      .where(eq(administratorAccounts.id, adminAcc.id));

    const { token } = await createSessionForUser(user.id);
    setSessionCookie(res, token);

    await logAudit({
      actorUserId: user.id,
      action: 'admin.logged_in',
      targetType: 'administrator_account',
      targetId: adminAcc.id,
      req,
    });

    const payload = await loadUserPayload(user.id);
    return res.json({ token, ...payload });
  } catch (err) {
    console.error('Admin login error:', err);
    return res.status(500).json({ error: 'Administrator sign in failed.' });
  }
});

// Keep verify-pin for step-up verification if already signed in as admin
router.post('/verify-pin', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({ adminPin: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Administrator passcode is required.' });
    }

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const [adminAcc] = await db
      .select()
      .from(administratorAccounts)
      .where(eq(administratorAccounts.userId, req.currentUser!.id))
      .limit(1);

    const valid = envPasscode
      ? parsed.data.adminPin === envPasscode
      : Boolean(adminAcc && verifyPassword(parsed.data.adminPin, adminAcc.pinHash));

    if (!valid) {
      return res.status(403).json({ error: 'Invalid administrator passcode.' });
    }

    await db
      .update(administratorAccounts)
      .set({ lastVerifiedAt: new Date() })
      .where(eq(administratorAccounts.userId, req.currentUser!.id));

    return res.json({ ok: true, adminRole: req.adminRecord!.adminRole });
  } catch (err) {
    console.error('Verify admin PIN error:', err);
    return res.status(500).json({ error: 'Unable to verify administrator passcode.' });
  }
});

router.get('/stats', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const [{ value: totalStudents }] = await db
      .select({ value: count() })
      .from(users)
      .where(eq(users.role, 'student'));
    const [{ value: activeStudents }] = await db
      .select({ value: count() })
      .from(users)
      .where(and(eq(users.role, 'student'), eq(users.status, 'active')));
    const [{ value: verifiedUsers }] = await db
      .select({ value: count() })
      .from(users)
      .where(and(eq(users.role, 'student'), eq(users.verificationStatus, 'verified')));
    const [{ value: pendingVerifications }] = await db
      .select({ value: count() })
      .from(studentVerifications)
      .where(eq(studentVerifications.status, 'pending'));
    const [{ value: suspendedUsers }] = await db
      .select({ value: count() })
      .from(users)
      .where(eq(users.status, 'suspended'));
    const [{ value: activeMatches }] = await db
      .select({ value: count() })
      .from(matches)
      .where(eq(matches.status, 'active'));
    const [{ value: unlockedConversations }] = await db
      .select({ value: count() })
      .from(conversations)
      .where(eq(conversations.isPermanentlyUnlocked, true));
    const [{ value: openReports }] = await db
      .select({ value: count() })
      .from(reports)
      .where(eq(reports.status, 'open'));
    const [{ value: totalReports }] = await db.select({ value: count() }).from(reports);

    const [successfulPaymentsAgg] = await db
      .select({
        count: count(),
        totalKes: sql<number>`COALESCE(SUM(${paymentTransactions.amountKes}), 0)`,
      })
      .from(paymentTransactions)
      .where(eq(paymentTransactions.status, 'completed'));

    const [refundedPaymentsAgg] = await db
      .select({
        count: count(),
        totalKes: sql<number>`COALESCE(SUM(${paymentTransactions.amountKes}), 0)`,
      })
      .from(paymentTransactions)
      .where(eq(paymentTransactions.status, 'refunded'));

    const [{ value: unmatchedIpn }] = await db
      .select({ value: count() })
      .from(kcbIpnEvents)
      .where(eq(kcbIpnEvents.reconciliationStatus, 'unmatched'));

    return res.json({
      stats: {
        totalUsers: Number(totalStudents),
        activeUsers: Number(activeStudents),
        verifiedUsers: Number(verifiedUsers),
        pendingVerifications: Number(pendingVerifications),
        suspendedUsers: Number(suspendedUsers),
        activeMatches: Number(activeMatches),
        unlockedConversations: Number(unlockedConversations),
        openReports: Number(openReports),
        totalReports: Number(totalReports),
        successfulPaymentsCount: Number(successfulPaymentsAgg?.count || 0),
        grossRevenueKes: Number(successfulPaymentsAgg?.totalKes || 0),
        refundedCount: Number(refundedPaymentsAgg?.count || 0),
        refundedKes: Number(refundedPaymentsAgg?.totalKes || 0),
        unmatchedIpnCount: Number(unmatchedIpn),
      },
    });
  } catch (err) {
    console.error('Admin stats error:', err);
    return res.status(500).json({ error: 'Unable to load statistics.' });
  }
});

// Full list of registered students with profile summary & verification status (never exposes passwords/tokens)
router.get('/users', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        age: users.age,
        role: users.role,
        status: users.status,
        verificationStatus: users.verificationStatus,
        createdAt: users.createdAt,
        displayName: profiles.displayName,
        gender: profiles.gender,
        location: profiles.location,
        course: profiles.course,
        yearOfStudy: profiles.yearOfStudy,
        avatarUrl: profiles.avatarUrl,
        additionalPhotos: profiles.additionalPhotos,
        bio: profiles.bio,
        interests: profiles.interests,
        preferredConnections: profiles.preferredConnections,
        isDiscoverable: profiles.isDiscoverable,
        university: studentVerifications.university,
        registrationNumber: studentVerifications.registrationNumber,
        schoolOrFaculty: studentVerifications.schoolOrFaculty,
        verificationRecordStatus: studentVerifications.status,
      })
      .from(users)
      .leftJoin(profiles, eq(users.id, profiles.userId))
      .leftJoin(studentVerifications, eq(users.id, studentVerifications.userId))
      .where(ne(users.role, 'super_admin'))
      .orderBy(desc(users.createdAt));

    const formatted = rows.map((r) => ({
      ...r,
      photos: [r.avatarUrl, ...(r.additionalPhotos || [])].filter(Boolean),
    }));

    return res.json({ users: formatted });
  } catch (err) {
    console.error('Admin users error:', err);
    return res.status(500).json({ error: 'Unable to load student accounts.' });
  }
});

// Full student inspection detail (profile, all photos, verification, payments, reports)
router.get('/students/:userId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }

    const [userRow] = await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        fullName: users.fullName,
        age: users.age,
        dateOfBirth: users.dateOfBirth,
        role: users.role,
        status: users.status,
        verificationStatus: users.verificationStatus,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!userRow) {
      return res.status(404).json({ error: 'Student account not found.' });
    }

    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);

    const [verification] = await db
      .select()
      .from(studentVerifications)
      .where(eq(studentVerifications.userId, userId))
      .limit(1);

    const payments = await db
      .select({
        id: paymentTransactions.id,
        reference: paymentTransactions.reference,
        provider: paymentTransactions.provider,
        paybillNumber: paymentTransactions.paybillNumber,
        mpesaReceiptNumber: paymentTransactions.mpesaReceiptNumber,
        submittedReceiptCode: paymentTransactions.submittedReceiptCode,
        amountKes: paymentTransactions.amountKes,
        status: paymentTransactions.status,
        createdAt: paymentTransactions.createdAt,
        verifiedAt: paymentTransactions.verifiedAt,
      })
      .from(paymentTransactions)
      .where(eq(paymentTransactions.userId, userId))
      .orderBy(desc(paymentTransactions.createdAt));

    const studentReports = await db
      .select()
      .from(reports)
      .where(or(eq(reports.reportedUserId, userId), eq(reports.reporterId, userId)))
      .orderBy(desc(reports.createdAt));

    return res.json({
      student: userRow,
      profile: profile || null,
      photos: profile ? [profile.avatarUrl, ...(profile.additionalPhotos || [])].filter(Boolean) : [],
      verification: verification || null,
      payments,
      reports: studentReports,
    });
  } catch (err) {
    console.error('Admin student detail error:', err);
    return res.status(500).json({ error: 'Unable to load student details.' });
  }
});

router.get('/verifications', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const rows = await db
      .select({
        verification: studentVerifications,
        user: {
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          age: users.age,
          status: users.status,
          verificationStatus: users.verificationStatus,
          createdAt: users.createdAt,
        },
        profile: {
          displayName: profiles.displayName,
          gender: profiles.gender,
          location: profiles.location,
          course: profiles.course,
          yearOfStudy: profiles.yearOfStudy,
          avatarUrl: profiles.avatarUrl,
        },
      })
      .from(studentVerifications)
      .innerJoin(users, eq(studentVerifications.userId, users.id))
      .leftJoin(profiles, eq(users.id, profiles.userId))
      .orderBy(desc(studentVerifications.createdAt));

    return res.json({ verifications: rows });
  } catch (err) {
    console.error('Admin verifications error:', err);
    return res.status(500).json({ error: 'Unable to load verification records.' });
  }
});

router.post('/verifications/:userId/review', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const userId = Number(req.params.userId);
    const schema = z.object({
      decision: z.enum(['approved', 'rejected']),
      notes: z.string().min(3).max(400),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(userId)) {
      return res.status(400).json({ error: 'Decision and moderation reason notes are required.' });
    }

    const nextUserStatus = parsed.data.decision === 'approved' ? 'verified' : 'rejected';
    const now = new Date();

    await db.transaction(async (tx) => {
      await tx
        .update(studentVerifications)
        .set({
          status: parsed.data.decision,
          reviewerNotes: parsed.data.notes.trim(),
          reviewedBy: req.currentUser!.id,
          reviewedAt: now,
        })
        .where(eq(studentVerifications.userId, userId));

      await tx
        .update(users)
        .set({ verificationStatus: nextUserStatus, updatedAt: now })
        .where(eq(users.id, userId));

      await tx.insert(notifications).values({
        userId,
        type: parsed.data.decision === 'approved' ? 'account_verified' : 'account_rejected',
        title:
          parsed.data.decision === 'approved'
            ? 'Student Account Verified'
            : 'Verification Needs Attention',
        body: parsed.data.notes.trim(),
      });
    });

    broadcastToUser(userId, 'notification:new', { type: 'account_verified' });

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: `admin.verification_${parsed.data.decision}`,
      targetType: 'user',
      targetId: userId,
      metadata: { reason: parsed.data.notes.trim() },
      req,
    });

    return res.json({ ok: true });
  } catch (err) {
    console.error('Review verification error:', err);
    return res.status(500).json({ error: 'Unable to review verification request.' });
  }
});

router.post('/users/:userId/status', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const userId = Number(req.params.userId);
    const schema = z.object({
      action: z.enum(['suspend', 'reinstate', 'remove_profile']),
      reason: z.string().min(3, 'Moderation reason is required (min 3 characters).').max(400),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(userId)) {
      return res.status(400).json({
        error: parsed.error?.issues[0]?.message || 'Action and moderation reason are required.',
      });
    }
    if (userId === req.currentUser!.id) {
      return res.status(400).json({ error: 'You cannot moderate your own admin account.' });
    }

    const reasonText = parsed.data.reason.trim();

    if (parsed.data.action === 'suspend') {
      await db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({ status: 'suspended', updatedAt: new Date() })
          .where(eq(users.id, userId));
        await tx.delete(sessions).where(eq(sessions.userId, userId));
        await tx.insert(notifications).values({
          userId,
          type: 'account_rejected',
          title: 'Account Suspended by Moderation',
          body: `Your account was suspended: ${reasonText}`,
        });
      });
    } else if (parsed.data.action === 'reinstate') {
      await db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({ status: 'active', updatedAt: new Date() })
          .where(eq(users.id, userId));
        await tx.insert(notifications).values({
          userId,
          type: 'account_verified',
          title: 'Account Restored',
          body: `Your TTU Connect account has been restored: ${reasonText}`,
        });
      });
    } else if (parsed.data.action === 'remove_profile') {
      await db.transaction(async (tx) => {
        await tx
          .update(profiles)
          .set({
            bio: '[Profile removed by moderation]',
            additionalPhotos: [],
            avatarUrl: '',
            isDiscoverable: false,
            updatedAt: new Date(),
          })
          .where(eq(profiles.userId, userId));
        await tx
          .update(users)
          .set({ status: 'suspended', updatedAt: new Date() })
          .where(eq(users.id, userId));
        await tx.delete(sessions).where(eq(sessions.userId, userId));
      });
    }

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: `admin.user_${parsed.data.action}`,
      targetType: 'user',
      targetId: userId,
      metadata: { reason: reasonText },
      req,
    });

    return res.json({ ok: true });
  } catch (err) {
    console.error('Admin user status error:', err);
    return res.status(500).json({ error: 'Unable to update user status.' });
  }
});

// Remove a single inappropriate photograph from a student's profile
router.post('/users/:userId/remove-photo', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const userId = Number(req.params.userId);
    const schema = z.object({
      photoIndex: z.coerce.number().int().min(0).max(4),
      reason: z.string().min(3).max(400),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(userId)) {
      return res.status(400).json({ error: 'Valid photo index and moderation reason are required.' });
    }

    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);

    if (!profile) {
      return res.status(404).json({ error: 'Student profile not found.' });
    }

    const allPhotos = [profile.avatarUrl, ...(profile.additionalPhotos || [])].filter(Boolean);
    if (parsed.data.photoIndex >= allPhotos.length) {
      return res.status(400).json({ error: 'Photo index out of range.' });
    }

    const remaining = allPhotos.filter((_, idx) => idx !== parsed.data.photoIndex);
    const nextAvatar = remaining[0] || '';
    const nextAdditional = remaining.slice(1, 5);
    const reasonText = parsed.data.reason.trim();

    await db.transaction(async (tx) => {
      await tx
        .update(profiles)
        .set({
          avatarUrl: nextAvatar,
          additionalPhotos: nextAdditional,
          ...(remaining.length === 0 ? { isDiscoverable: false } : {}),
          updatedAt: new Date(),
        })
        .where(eq(profiles.userId, userId));

      await tx.insert(notifications).values({
        userId,
        type: 'account_rejected',
        title: 'Profile Photograph Removed by Moderation',
        body:
          remaining.length === 0
            ? `A photograph was removed (${reasonText}). Upload at least one compliant photograph to remain discoverable.`
            : `One of your profile photographs was removed (${reasonText}).`,
      });
    });

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: 'admin.photo_removed',
      targetType: 'profile',
      targetId: profile.id,
      metadata: { photoIndex: parsed.data.photoIndex, reason: reasonText, remainingCount: remaining.length },
      req,
    });

    return res.json({ ok: true, remainingPhotos: remaining });
  } catch (err) {
    console.error('Admin remove photo error:', err);
    return res.status(500).json({ error: 'Unable to remove photograph.' });
  }
});

// Permanently delete a student account by admin moderation with recorded reason
router.delete('/users/:userId', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const userId = Number(req.params.userId);
    const schema = z.object({
      reason: z.string().min(3, 'Moderation reason is required for permanent deletion.').max(400),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(userId)) {
      return res.status(400).json({
        error: parsed.error?.issues[0]?.message || 'Valid user ID and deletion reason required.',
      });
    }
    if (userId === req.currentUser!.id) {
      return res.status(400).json({ error: 'You cannot delete your own administrator account.' });
    }

    const [target] = await db
      .select({ id: users.id, email: users.email, role: users.role })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!target) {
      return res.status(404).json({ error: 'Student account not found.' });
    }
    if (target.role === 'super_admin' || target.role === 'admin') {
      return res.status(403).json({ error: 'Cannot delete administrator accounts via moderation.' });
    }

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: 'admin.user_permanently_deleted',
      targetType: 'user',
      targetId: userId,
      metadata: { reason: parsed.data.reason.trim(), deletedEmail: target.email },
      req,
    });

    await db.delete(users).where(eq(users.id, userId));

    return res.json({ ok: true, message: 'Account permanently removed.' });
  } catch (err) {
    console.error('Admin permanent delete user error:', err);
    return res.status(500).json({ error: 'Unable to permanently remove account.' });
  }
});

// Reports enriched with reporter, reported student profile + photos, and conversation evidence
router.get('/reports', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(reports)
      .orderBy(desc(reports.createdAt))
      .limit(100);

    const enriched = [];
    for (const rep of rows) {
      const [reporterUser] = await db
        .select({ id: users.id, email: users.email, fullName: users.fullName })
        .from(users)
        .where(eq(users.id, rep.reporterId))
        .limit(1);

      const [reporterProfile] = await db
        .select({ displayName: profiles.displayName })
        .from(profiles)
        .where(eq(profiles.userId, rep.reporterId))
        .limit(1);

      const [reportedUser] = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          status: users.status,
          verificationStatus: users.verificationStatus,
        })
        .from(users)
        .where(eq(users.id, rep.reportedUserId))
        .limit(1);

      const [reportedProfile] = await db
        .select()
        .from(profiles)
        .where(eq(profiles.userId, rep.reportedUserId))
        .limit(1);

      let evidenceMessages: Array<{
        id: number;
        senderId: number;
        messageType: string;
        body: string;
        audioDataUrl: string | null;
        audioDurationSec: number | null;
        createdAt: Date;
      }> = [];

      let convId = rep.conversationId;
      if (!convId && rep.messageId) {
        const [msg] = await db
          .select({ conversationId: messages.conversationId })
          .from(messages)
          .where(eq(messages.id, rep.messageId))
          .limit(1);
        convId = msg?.conversationId || null;
      }

      if (convId) {
        evidenceMessages = await db
          .select({
            id: messages.id,
            senderId: messages.senderId,
            messageType: messages.messageType,
            body: messages.body,
            audioDataUrl: messages.audioDataUrl,
            audioDurationSec: messages.audioDurationSec,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .where(eq(messages.conversationId, convId))
          .orderBy(asc(messages.createdAt))
          .limit(60);
      }

      enriched.push({
        ...rep,
        conversationId: convId,
        reporter: reporterUser
          ? {
              ...reporterUser,
              displayName: reporterProfile?.displayName || reporterUser.fullName || reporterUser.email,
            }
          : null,
        reportedAccount: reportedUser
          ? {
              ...reportedUser,
              profile: reportedProfile || null,
              photos: reportedProfile
                ? [reportedProfile.avatarUrl, ...(reportedProfile.additionalPhotos || [])].filter(Boolean)
                : [],
            }
          : null,
        evidenceMessages,
      });
    }

    return res.json({ reports: enriched });
  } catch (err) {
    console.error('Admin reports error:', err);
    return res.status(500).json({ error: 'Unable to load reports.' });
  }
});

router.post('/reports/:id/resolve', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      status: z.enum(['reviewing', 'resolved_action_taken', 'dismissed']),
      resolutionNotes: z.string().min(3, 'Please record a moderation reason or note.').max(500),
      suspendReportedUser: z.boolean().optional(),
      deleteReportedUser: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(id)) {
      return res.status(400).json({
        error: parsed.error?.issues[0]?.message || 'Valid status and moderation reason are required.',
      });
    }

    const [rep] = await db.select().from(reports).where(eq(reports.id, id)).limit(1);
    if (!rep) return res.status(404).json({ error: 'Report not found.' });

    const reasonText = parsed.data.resolutionNotes.trim();

    if (parsed.data.deleteReportedUser) {
      await logAudit({
        actorUserId: req.currentUser!.id,
        action: 'admin.report_resolved_account_deleted',
        targetType: 'report',
        targetId: id,
        metadata: { reportedUserId: rep.reportedUserId, reason: reasonText },
        req,
      });

      await db.transaction(async (tx) => {
        await tx
          .update(reports)
          .set({
            status: 'resolved_action_taken',
            resolutionNotes: reasonText,
            reviewedBy: req.currentUser!.id,
            reviewedAt: new Date(),
          })
          .where(eq(reports.id, id));
        await tx.delete(users).where(eq(users.id, rep.reportedUserId));
      });
      return res.json({ ok: true });
    }

    await db.transaction(async (tx) => {
      await tx
        .update(reports)
        .set({
          status: parsed.data.status,
          resolutionNotes: reasonText,
          reviewedBy: req.currentUser!.id,
          reviewedAt: new Date(),
        })
        .where(eq(reports.id, id));

      if (parsed.data.suspendReportedUser) {
        await tx
          .update(users)
          .set({ status: 'suspended', updatedAt: new Date() })
          .where(eq(users.id, rep.reportedUserId));
        await tx.delete(sessions).where(eq(sessions.userId, rep.reportedUserId));
      }
    });

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: 'admin.report_resolved',
      targetType: 'report',
      targetId: id,
      metadata: {
        status: parsed.data.status,
        suspended: Boolean(parsed.data.suspendReportedUser),
        reason: reasonText,
      },
      req,
    });

    return res.json({ ok: true });
  } catch (err) {
    console.error('Resolve report error:', err);
    return res.status(500).json({ error: 'Unable to update report.' });
  }
});

router.get('/payments', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const transactions = await db
      .select({
        id: paymentTransactions.id,
        reference: paymentTransactions.reference,
        provider: paymentTransactions.provider,
        paybillNumber: paymentTransactions.paybillNumber,
        accountNumber: paymentTransactions.accountNumber,
        submittedReceiptCode: paymentTransactions.submittedReceiptCode,
        mpesaReceiptNumber: paymentTransactions.mpesaReceiptNumber,
        userId: paymentTransactions.userId,
        matchId: paymentTransactions.matchId,
        conversationId: paymentTransactions.conversationId,
        amountKes: paymentTransactions.amountKes,
        phoneNumberMasked: paymentTransactions.phoneNumberMasked,
        environment: paymentTransactions.environment,
        status: paymentTransactions.status,
        resultDesc: paymentTransactions.resultDesc,
        refundReason: paymentTransactions.refundReason,
        verifiedAt: paymentTransactions.verifiedAt,
        refundedAt: paymentTransactions.refundedAt,
        createdAt: paymentTransactions.createdAt,
        payerEmail: users.email,
        payerName: profiles.displayName,
      })
      .from(paymentTransactions)
      .leftJoin(users, eq(paymentTransactions.userId, users.id))
      .leftJoin(profiles, eq(paymentTransactions.userId, profiles.userId))
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(150);

    const entitlements = await db
      .select()
      .from(paymentEntitlements)
      .orderBy(desc(paymentEntitlements.updatedAt))
      .limit(100);

    const ipnEvents = await db
      .select({
        id: kcbIpnEvents.id,
        transactionReference: kcbIpnEvents.transactionReference,
        amountKes: kcbIpnEvents.amountKes,
        currency: kcbIpnEvents.currency,
        customerReference: kcbIpnEvents.customerReference,
        customerName: kcbIpnEvents.customerName,
        customerMobileNumberMasked: kcbIpnEvents.customerMobileNumberMasked,
        creditAccountIdentifier: kcbIpnEvents.creditAccountIdentifier,
        signatureVerified: kcbIpnEvents.signatureVerified,
        reconciliationStatus: kcbIpnEvents.reconciliationStatus,
        reconciledTransactionId: kcbIpnEvents.reconciledTransactionId,
        createdAt: kcbIpnEvents.createdAt,
      })
      .from(kcbIpnEvents)
      .orderBy(desc(kcbIpnEvents.createdAt))
      .limit(100);

    return res.json({ transactions, entitlements, ipnEvents });
  } catch (err) {
    console.error('Admin payments error:', err);
    return res.status(500).json({ error: 'Unable to load payment records.' });
  }
});

router.post('/payments/:id/refund', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      reason: z.string().min(5).max(300),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(id)) {
      return res.status(400).json({ error: 'Refund reason (min 5 characters) is required.' });
    }

    const result = await db.transaction(async (tx) => {
      const [txRow] = await tx
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.id, id))
        .limit(1);

      if (!txRow) return { error: 'Transaction not found.', status: 404 as const };
      if (txRow.status !== 'completed') {
        return { error: 'Only completed payments can be refunded.', status: 400 as const };
      }

      const now = new Date();
      const [updated] = await tx
        .update(paymentTransactions)
        .set({
          status: 'refunded',
          refundReason: parsed.data.reason.trim(),
          refundedBy: req.currentUser!.id,
          refundedAt: now,
          updatedAt: now,
        })
        .where(eq(paymentTransactions.id, id))
        .returning();

      const isLowPayer = txRow.userId === txRow.userLowId;
      await tx
        .update(paymentEntitlements)
        .set({
          ...(isLowPayer
            ? { userLowPaid: false, userLowTxId: null }
            : { userHighPaid: false, userHighTxId: null }),
          isFullyUnlocked: false,
          unlockedAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(paymentEntitlements.userLowId, txRow.userLowId),
            eq(paymentEntitlements.userHighId, txRow.userHighId)
          )
        );

      await tx
        .update(conversations)
        .set({ isPermanentlyUnlocked: false, unlockedByUserId: null, unlockedAt: null })
        .where(eq(conversations.id, txRow.conversationId));

      await tx
        .update(participantMessageCounters)
        .set({ hasPaid: false, paidAt: null })
        .where(
          and(
            eq(participantMessageCounters.conversationId, txRow.conversationId),
            eq(participantMessageCounters.userId, txRow.userId)
          )
        );

      await tx.insert(notifications).values({
        userId: txRow.userId,
        type: 'payment_confirmed',
        title: 'Payment Refund Processed',
        body: `An administrator approved a refund for transaction ${txRow.reference} (${parsed.data.reason.trim()}).`,
        relatedEntityId: txRow.conversationId,
      });

      return { transaction: updated };
    });

    if ('error' in result) {
      return res.status(result.status ?? 400).json({ error: result.error });
    }

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: 'admin.payment_refunded',
      targetType: 'payment_transaction',
      targetId: id,
      metadata: { reason: parsed.data.reason.trim() },
      req,
    });

    return res.json({ ok: true, transaction: result.transaction });
  } catch (err) {
    console.error('Admin refund error:', err);
    return res.status(500).json({ error: 'Unable to process refund.' });
  }
});

router.get('/audit-logs', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const logs = await db
      .select({
        id: auditLogs.id,
        actorUserId: auditLogs.actorUserId,
        actorEmail: users.email,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        targetId: auditLogs.targetId,
        metadata: auditLogs.metadata,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(150);

    return res.json({ logs });
  } catch (err) {
    console.error('Admin audit logs error:', err);
    return res.status(500).json({ error: 'Unable to load audit logs.' });
  }
});

// Change Administrator Password (requires current password; updates user & administrator_accounts hashes)
router.post('/change-password', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      currentPassword: z.string().min(1, 'Current password is required.'),
      newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error?.issues[0]?.message || 'Valid current and new password required.',
      });
    }

    const adminId = req.currentUser!.id;
    const [adminUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, adminId))
      .limit(1);

    if (!adminUser || !adminUser.passwordHash) {
      return res.status(404).json({ error: 'Administrator account not found.' });
    }

    if (!verifyPassword(parsed.data.currentPassword, adminUser.passwordHash)) {
      return res.status(401).json({ error: 'Current administrator password is incorrect.' });
    }

    const nextHash = hashPassword(parsed.data.newPassword);
    const now = new Date();

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash: nextHash, updatedAt: now })
        .where(eq(users.id, adminId));
      await tx
        .update(administratorAccounts)
        .set({ pinHash: nextHash, lastVerifiedAt: now })
        .where(eq(administratorAccounts.userId, adminId));
    });

    await logAudit({
      actorUserId: adminId,
      action: 'admin.password_changed',
      targetType: 'administrator_account',
      targetId: adminId,
      metadata: { reason: 'Administrator updated account password.' },
      req,
    });

    await logSystemEvent({
      level: 'info',
      source: 'admin_security',
      message: `Administrator (${adminUser.fullName || adminUser.email}) changed password.`,
      userId: adminId,
    });

    return res.json({ message: 'Administrator password updated successfully.' });
  } catch (err) {
    console.error('Admin change password error:', err);
    return res.status(500).json({ error: 'Unable to update administrator password.' });
  }
});

// Edit inappropriate or inaccurate student profile content (never touches admin accounts)
router.patch('/users/:userId/profile', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const userId = Number(req.params.userId);
    const schema = z.object({
      displayName: z.string().trim().min(2).max(60).optional(),
      bio: z.string().trim().min(3).max(500).optional(),
      course: z.string().trim().min(2).max(120).optional(),
      location: z.string().trim().min(2).max(100).optional(),
      yearOfStudy: z.coerce.number().int().min(1).max(6).optional(),
      isDiscoverable: z.boolean().optional(),
      reason: z.string().trim().min(3, 'Moderation reason is required.').max(400),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({
        error: parsed.error?.issues[0]?.message || 'Valid student fields and moderation reason required.',
      });
    }

    const [targetUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!targetUser) return res.status(404).json({ error: 'Student account not found.' });
    if (targetUser.role === 'super_admin' || targetUser.role === 'admin') {
      return res.status(403).json({ error: 'Cannot modify administrator profiles here.' });
    }

    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);

    if (!profile) return res.status(404).json({ error: 'Student profile not found.' });

    const d = parsed.data;
    const now = new Date();

    const [updated] = await db
      .update(profiles)
      .set({
        ...(d.displayName !== undefined ? { displayName: d.displayName } : {}),
        ...(d.bio !== undefined ? { bio: d.bio } : {}),
        ...(d.course !== undefined ? { course: d.course } : {}),
        ...(d.location !== undefined ? { location: d.location } : {}),
        ...(d.yearOfStudy !== undefined ? { yearOfStudy: d.yearOfStudy } : {}),
        ...(d.isDiscoverable !== undefined ? { isDiscoverable: d.isDiscoverable } : {}),
        updatedAt: now,
      })
      .where(eq(profiles.userId, userId))
      .returning();

    await db.insert(notifications).values({
      userId,
      type: 'account_rejected',
      title: 'Profile Content Moderated',
      body: `An administrator updated your profile details: ${d.reason}`,
    });

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: 'admin.student_profile_edited',
      targetType: 'profile',
      targetId: profile.id,
      metadata: {
        userId,
        reason: d.reason,
        fields: Object.keys(d).filter((k) => k !== 'reason'),
      },
      req,
    });

    return res.json({ ok: true, profile: updated });
  } catch (err) {
    console.error('Admin edit profile error:', err);
    return res.status(500).json({ error: 'Unable to update student profile.' });
  }
});

// Moderate Stories & Social Posts
router.get('/social', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const storyRows = await db
      .select({
        id: stories.id,
        userId: stories.userId,
        mediaType: stories.mediaType,
        mediaUrl: stories.mediaUrl,
        caption: stories.caption,
        accentTone: stories.accentTone,
        expiresAt: stories.expiresAt,
        createdAt: stories.createdAt,
        authorName: profiles.displayName,
        authorEmail: users.email,
      })
      .from(stories)
      .innerJoin(users, eq(stories.userId, users.id))
      .leftJoin(profiles, eq(stories.userId, profiles.userId))
      .orderBy(desc(stories.createdAt))
      .limit(80);

    const postRows = await db
      .select({
        id: posts.id,
        userId: posts.userId,
        caption: posts.caption,
        mediaType: posts.mediaType,
        mediaUrl: posts.mediaUrl,
        shareCount: posts.shareCount,
        createdAt: posts.createdAt,
        authorName: profiles.displayName,
        authorEmail: users.email,
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .leftJoin(profiles, eq(posts.userId, profiles.userId))
      .orderBy(desc(posts.createdAt))
      .limit(80);

    return res.json({ stories: storyRows, posts: postRows });
  } catch (err) {
    console.error('Admin social list error:', err);
    return res.status(500).json({ error: 'Unable to load social content.' });
  }
});

router.delete('/social/stories/:storyId', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const storyId = Number(req.params.storyId);
    const schema = z.object({
      reason: z.string().trim().min(3).max(400).optional().default('Removed for policy violation'),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!Number.isInteger(storyId) || storyId <= 0 || !parsed.success) {
      return res.status(400).json({ error: 'Invalid story ID or moderation reason.' });
    }

    const [removed] = await db
      .delete(stories)
      .where(eq(stories.id, storyId))
      .returning();

    if (!removed) return res.status(404).json({ error: 'Story not found.' });

    await db.insert(notifications).values({
      userId: removed.userId,
      type: 'account_rejected',
      title: 'Campus Story Removed by Moderation',
      body: `Your story was removed: ${parsed.data.reason}`,
    });

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: 'admin.story_removed',
      targetType: 'story',
      targetId: storyId,
      metadata: { authorUserId: removed.userId, reason: parsed.data.reason },
      req,
    });

    return res.json({ ok: true });
  } catch (err) {
    console.error('Admin delete story error:', err);
    return res.status(500).json({ error: 'Unable to remove story.' });
  }
});

router.delete('/social/posts/:postId', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.postId);
    const schema = z.object({
      reason: z.string().trim().min(3).max(400).optional().default('Removed for policy violation'),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
      return res.status(400).json({ error: 'Invalid post ID or moderation reason.' });
    }

    const [removed] = await db
      .delete(posts)
      .where(eq(posts.id, postId))
      .returning();

    if (!removed) return res.status(404).json({ error: 'Post not found.' });

    await db.insert(notifications).values({
      userId: removed.userId,
      type: 'account_rejected',
      title: 'Campus Post Removed by Moderation',
      body: `Your post was removed: ${parsed.data.reason}`,
    });

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: 'admin.post_removed',
      targetType: 'post',
      targetId: postId,
      metadata: { authorUserId: removed.userId, reason: parsed.data.reason },
      req,
    });

    return res.json({ ok: true });
  } catch (err) {
    console.error('Admin delete post error:', err);
    return res.status(500).json({ error: 'Unable to remove post.' });
  }
});

// Monitor Matches & Messaging Activity (metadata summary; private audio/video calls are never exposed)
router.get('/matches', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const convRows = await db
      .select({
        matchId: matches.id,
        matchStatus: matches.status,
        matchCreatedAt: matches.createdAt,
        conversationId: conversations.id,
        userLowId: conversations.userLowId,
        userHighId: conversations.userHighId,
        isPermanentlyUnlocked: conversations.isPermanentlyUnlocked,
        lastMessageAt: conversations.lastMessageAt,
      })
      .from(conversations)
      .innerJoin(matches, eq(conversations.matchId, matches.id))
      .orderBy(desc(conversations.createdAt))
      .limit(100);

    const profileRows = await db
      .select({
        userId: profiles.userId,
        displayName: profiles.displayName,
        course: profiles.course,
      })
      .from(profiles);
    const profileMap = new Map<number, { displayName: string; course: string }>();
    for (const p of profileRows) {
      profileMap.set(p.userId, { displayName: p.displayName, course: p.course });
    }

    const msgCounts = await db
      .select({
        conversationId: messages.conversationId,
        total: count(),
      })
      .from(messages)
      .groupBy(messages.conversationId);
    const countMap = new Map<number, number>();
    for (const c of msgCounts) {
      countMap.set(c.conversationId, Number(c.total));
    }

    const [{ value: storedMediaCount }] = await db
      .select({ value: count() })
      .from(mediaAssets);

    const items = convRows.map((c) => ({
      matchId: c.matchId,
      conversationId: c.conversationId,
      matchStatus: c.matchStatus,
      isPermanentlyUnlocked: c.isPermanentlyUnlocked,
      messageCount: countMap.get(c.conversationId) || 0,
      lastMessageAt: c.lastMessageAt,
      createdAt: c.matchCreatedAt,
      studentLow: {
        userId: c.userLowId,
        displayName: profileMap.get(c.userLowId)?.displayName || `Student #${c.userLowId}`,
        course: profileMap.get(c.userLowId)?.course || '—',
      },
      studentHigh: {
        userId: c.userHighId,
        displayName: profileMap.get(c.userHighId)?.displayName || `Student #${c.userHighId}`,
        course: profileMap.get(c.userHighId)?.course || '—',
      },
    }));

    return res.json({ matches: items, storedMediaCount: Number(storedMediaCount) });
  } catch (err) {
    console.error('Admin matches monitor error:', err);
    return res.status(500).json({ error: 'Unable to load match activity.' });
  }
});

// Platform Settings Read & Update
router.get('/settings', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const settings = await getPlatformSettings();
    return res.json({ settings });
  } catch (err) {
    console.error('Admin load settings error:', err);
    return res.status(500).json({ error: 'Unable to load platform settings.' });
  }
});

router.put('/settings', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      autoApproveCompleteRegistrations: z.boolean(),
      discoveryEnabled: z.boolean(),
      freeMessagesPerStudent: z.coerce.number().int().min(1).max(20),
      unlockFeeKes: z.coerce.number().int().min(10).max(500),
      maxProfilePhotos: z.coerce.number().int().min(1).max(5),
      maintenanceBanner: z.string().trim().max(240).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error?.issues[0]?.message || 'Invalid platform settings values.',
      });
    }

    await getPlatformSettings();
    const now = new Date();
    const [updated] = await db
      .update(platformSettings)
      .set({
        autoApproveCompleteRegistrations: parsed.data.autoApproveCompleteRegistrations,
        discoveryEnabled: parsed.data.discoveryEnabled,
        freeMessagesPerStudent: parsed.data.freeMessagesPerStudent,
        unlockFeeKes: parsed.data.unlockFeeKes,
        maxProfilePhotos: parsed.data.maxProfilePhotos,
        maintenanceBanner: parsed.data.maintenanceBanner,
        updatedBy: req.currentUser!.id,
        updatedAt: now,
      })
      .where(eq(platformSettings.settingKey, 'default'))
      .returning();

    await logAudit({
      actorUserId: req.currentUser!.id,
      action: 'admin.platform_settings_updated',
      targetType: 'platform_settings',
      targetId: updated.id,
      metadata: parsed.data,
      req,
    });

    await logSystemEvent({
      level: 'info',
      source: 'platform_settings',
      message: 'Platform settings updated by SUPER_ADMIN.',
      details: parsed.data,
      userId: req.currentUser!.id,
    });

    return res.json({ settings: updated });
  } catch (err) {
    console.error('Admin update settings error:', err);
    return res.status(500).json({ error: 'Unable to save platform settings.' });
  }
});

// Application Activity & System Error Log
router.get('/system-logs', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const events = await db
      .select({
        id: systemEvents.id,
        level: systemEvents.level,
        source: systemEvents.source,
        message: systemEvents.message,
        details: systemEvents.details,
        userId: systemEvents.userId,
        createdAt: systemEvents.createdAt,
      })
      .from(systemEvents)
      .orderBy(desc(systemEvents.createdAt))
      .limit(120);

    return res.json({ events });
  } catch (err) {
    console.error('Admin system logs error:', err);
    return res.status(500).json({ error: 'Unable to load system logs.' });
  }
});

export default router;
