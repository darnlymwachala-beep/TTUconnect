import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  administratorAccounts,
  mediaAssets,
  notifications,
  passwordResets,
  profiles,
  sessions,
  studentVerifications,
  users,
} from '../../db/schema.ts';
import { getPlatformSettings, logSystemEvent } from '../platform.ts';
import {
  generateResetCode,
  generateSessionToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../crypto.ts';
import {
  calculateAge,
  checkRegistrationCompleteness,
  isAdult18Plus,
  validateProfilePhotos,
  validateTtuMembership,
} from '../domain.ts';
import {
  AuthRequest,
  clearSessionCookie,
  requireAuth,
  setSessionCookie,
} from '../middleware.ts';
import { createRateLimiter } from '../rateLimit.ts';
import { logAudit } from '../audit.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';

const router = Router();

const authLimiter = createRateLimiter({
  name: 'auth',
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
});

const registerSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  university: z.string().min(2).max(120).optional().default('Taita Taveta University'),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: z.string().min(1).max(40).optional().default('Prefer not to say'),
  location: z.string().min(2).max(100).optional().default('Voi Campus, Taita Taveta'),
  displayName: z.string().min(2).max(60),
  registrationNumber: z.string().min(5).max(40),
  institutionalEmail: z.string().email().max(160).optional().or(z.literal('')),
  schoolOrFaculty: z.string().min(2).max(120),
  course: z.string().min(2).max(120),
  yearOfStudy: z.coerce.number().int().min(1).max(6),
  bio: z.string().max(500).optional().default(''),
  photos: z.array(z.string().max(2_600_000)).max(5).optional().default([]),
  interests: z.array(z.string().min(1).max(32)).min(1).max(10),
  preferredConnections: z.array(z.string().min(1).max(40)).min(1).max(5),
  acceptPrivacyAndTerms: z.literal(true),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const googleSchema = z.object({
  idToken: z.string().min(10),
  onboarding: z
    .object({
      fullName: z.string().min(2).max(120),
      university: z.string().min(2).max(120).optional().default('Taita Taveta University'),
      dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      gender: z.string().min(1).max(40).optional().default('Prefer not to say'),
      location: z.string().min(2).max(100).optional().default('Voi Campus, Taita Taveta'),
      displayName: z.string().min(2).max(60),
      registrationNumber: z.string().min(5).max(40),
      institutionalEmail: z.string().email().max(160).optional().or(z.literal('')),
      schoolOrFaculty: z.string().min(2).max(120),
      course: z.string().min(2).max(120),
      yearOfStudy: z.coerce.number().int().min(1).max(6),
      bio: z.string().max(500).optional().default(''),
      photos: z.array(z.string().max(2_600_000)).max(5).optional().default([]),
      interests: z.array(z.string().min(1).max(32)).min(1).max(10),
      preferredConnections: z.array(z.string().min(1).max(40)).min(1).max(5),
      acceptPrivacyAndTerms: z.literal(true),
    })
    .optional(),
});

export async function createSessionForUser(userId: number) {
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await db.insert(sessions).values({ userId, tokenHash, expiresAt });
  return { token, expiresAt };
}

export async function loadUserPayload(userId: number) {
  const [userRow] = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      fullName: users.fullName,
      age: users.age,
      role: users.role,
      status: users.status,
      verificationStatus: users.verificationStatus,
      privacyConsentAt: users.privacyConsentAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const [profileRow] = await db
    .select()
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  const [verificationRow] = await db
    .select()
    .from(studentVerifications)
    .where(eq(studentVerifications.userId, userId))
    .limit(1);

  const [adminRow] = await db
    .select({
      id: administratorAccounts.id,
      adminRole: administratorAccounts.adminRole,
      isActive: administratorAccounts.isActive,
    })
    .from(administratorAccounts)
    .where(eq(administratorAccounts.userId, userId))
    .limit(1);

  return {
    user: userRow,
    profile: profileRow || null,
    verification: verificationRow || null,
    isAdmin: Boolean(adminRow && adminRow.isActive),
    adminRole: adminRow?.isActive ? adminRow.adminRole : null,
  };
}

router.post('/register', authLimiter, async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Please check your registration details.',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    if (!isAdult18Plus(data.dateOfBirth)) {
      return res.status(403).json({
        error: 'Registration is restricted to adult students aged 18 and above.',
      });
    }

    const ttuCheck = validateTtuMembership({
      university: data.university,
      registrationNumber: data.registrationNumber,
      institutionalEmail: data.institutionalEmail,
    });
    if (!ttuCheck.valid) {
      return res.status(403).json({ error: ttuCheck.error });
    }

    // Validate submitted photos (if any were uploaded; valid 1..5 required for auto-approval)
    let sanitizedPhotos: string[] = [];
    if (data.photos && data.photos.length > 0) {
      const photoCheck = validateProfilePhotos(data.photos);
      if (!photoCheck.valid) {
        return res.status(400).json({ error: photoCheck.error });
      }
      sanitizedPhotos = photoCheck.sanitized;
    }

    const emailNormalized = data.email.trim().toLowerCase();
    const regNumNormalized = ttuCheck.normalizedRegNumber;
    const fullNameLower = data.fullName.trim().toLowerCase();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    if (existing.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const existingReg = await db
      .select({ id: studentVerifications.id })
      .from(studentVerifications)
      .where(sql`UPPER(${studentVerifications.registrationNumber}) = ${regNumNormalized}`)
      .limit(1);

    if (existingReg.length > 0) {
      return res.status(409).json({
        error: 'A student account with this TTU registration number already exists.',
      });
    }

    const adminNameClash = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          sql`${users.role} IN ('admin', 'super_admin')`,
          sql`LOWER(COALESCE(${users.fullName}, '')) = ${fullNameLower}`
        )
      )
      .limit(1);

    if (adminNameClash.length > 0) {
      return res.status(403).json({
        error: 'This name belongs to a designated platform administrator and cannot be registered as a student.',
      });
    }

    const age = calculateAge(data.dateOfBirth);
    const passwordHash = hashPassword(data.password);
    const uid = `local_${crypto.randomUUID()}`;
    const now = new Date();
    const settings = await getPlatformSettings();

    const completeness = checkRegistrationCompleteness({
      fullName: data.fullName,
      university: data.university,
      registrationNumber: data.registrationNumber,
      schoolOrFaculty: data.schoolOrFaculty,
      dateOfBirth: data.dateOfBirth,
      gender: data.gender,
      course: data.course,
      yearOfStudy: data.yearOfStudy,
      location: data.location,
      bio: data.bio,
      photos: sanitizedPhotos,
    });

    const autoApproved = settings.autoApproveCompleteRegistrations && completeness.complete;
    const avatarUrl = sanitizedPhotos[0] || '';
    const additionalPhotos = sanitizedPhotos.slice(1, 5);
    const mediaKeys = sanitizedPhotos
      .map((u) => /^\/api\/media\/([a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp))$/i.exec(u)?.[1])
      .filter((k): k is string => Boolean(k));

    const createdUser = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          uid,
          email: emailNormalized,
          fullName: data.fullName.trim(),
          passwordHash,
          dateOfBirth: data.dateOfBirth,
          age,
          role: 'student',
          status: 'active',
          verificationStatus: autoApproved ? 'verified' : 'pending',
          privacyConsentAt: now,
          termsAcceptedAt: now,
        })
        .returning();

      await tx.insert(studentVerifications).values({
        userId: user.id,
        university: ttuCheck.normalizedUniversity,
        registrationNumber: regNumNormalized,
        institutionalEmail: ttuCheck.normalizedInstitutionalEmail,
        schoolOrFaculty: data.schoolOrFaculty.trim(),
        course: data.course.trim(),
        yearOfStudy: data.yearOfStudy,
        ageConfirmed18Plus: true,
        status: autoApproved ? 'approved' : 'pending',
        reviewerNotes: autoApproved
          ? 'Automatically approved: all mandatory registration details and profile photo completed.'
          : settings.autoApproveCompleteRegistrations
            ? `Pending completion: missing ${completeness.missingFields.join(', ')}.`
            : 'Pending administrator review (manual approval mode active).',
        reviewedAt: autoApproved ? now : null,
      });

      await tx.insert(profiles).values({
        userId: user.id,
        displayName: data.displayName.trim(),
        age,
        gender: data.gender.trim(),
        location: data.location.trim(),
        course: data.course.trim(),
        yearOfStudy: data.yearOfStudy,
        avatarUrl,
        bio: data.bio.trim(),
        interests: data.interests,
        preferredConnections: data.preferredConnections,
        additionalPhotos,
      });

      if (mediaKeys.length > 0) {
        await tx
          .update(mediaAssets)
          .set({ ownerUserId: user.id })
          .where(inArray(mediaAssets.storageKey, mediaKeys));
      }

      await tx.insert(notifications).values({
        userId: user.id,
        type: 'account_verified',
        title: autoApproved
          ? 'Student Account Automatically Approved'
          : 'Complete Your Profile to Activate Discovery',
        body: autoApproved
          ? 'All mandatory TTU Connect requirements are complete. You can now discover and connect with fellow TTU students!'
          : settings.autoApproveCompleteRegistrations
            ? `Your account is currently pending. Complete the remaining fields in Profile (${completeness.missingFields.join(', ')}) for automatic approval.`
            : 'Your student registration has been submitted and is awaiting administrator review.',
      });

      return user;
    });

    const { token } = await createSessionForUser(createdUser.id);
    setSessionCookie(res, token);

    await logAudit({
      actorUserId: createdUser.id,
      action: autoApproved ? 'user.registered_auto_approved' : 'user.registered_pending',
      targetType: 'user',
      targetId: createdUser.id,
      metadata: { missingFields: completeness.missingFields },
      req,
    });

    const payload = await loadUserPayload(createdUser.id);
    return res.status(201).json({
      token,
      autoApproved,
      missingFields: completeness.missingFields,
      ...payload,
    });
  } catch (err: any) {
    console.error('Register error:', err);
    await logSystemEvent({
      level: 'error',
      source: 'auth_register',
      message: err?.message || 'Student registration failed unexpectedly.',
    });
    return res.status(500).json({ error: 'Unable to complete registration.' });
  }
});

router.post('/login', authLimiter, async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid email and password are required.' });
    }

    const emailNormalized = parsed.data.email.trim().toLowerCase();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    if (!user || !user.passwordHash || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'This account is currently suspended.' });
    }
    if (user.status === 'deleted') {
      return res.status(401).json({ error: 'Account does not exist.' });
    }

    const { token } = await createSessionForUser(user.id);
    setSessionCookie(res, token);

    await logAudit({
      actorUserId: user.id,
      action: 'user.logged_in',
      targetType: 'user',
      targetId: user.id,
      req,
    });

    const payload = await loadUserPayload(user.id);
    return res.json({ token, ...payload });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

router.post('/google', authLimiter, async (req, res) => {
  try {
    const parsed = googleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid Google sign-in payload.' });
    }

    if (!adminAuth) {
      return res.status(503).json({
        error: 'Google Sign-In is not configured on this server. Please sign in with email and password.',
      });
    }

    const decoded = await adminAuth.verifyIdToken(parsed.data.idToken);
    const emailNormalized = (decoded.email || '').trim().toLowerCase();
    if (!emailNormalized) {
      return res.status(400).json({ error: 'Google account must provide a verified email address.' });
    }

    let [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    if (!existingUser) {
      const [byEmail] = await db
        .select()
        .from(users)
        .where(eq(users.email, emailNormalized))
        .limit(1);
      if (byEmail) {
        const [updated] = await db
          .update(users)
          .set({ uid: decoded.uid, updatedAt: new Date() })
          .where(eq(users.id, byEmail.id))
          .returning();
        existingUser = updated;
      }
    }

    if (existingUser) {
      if (existingUser.status === 'suspended') {
        return res.status(403).json({ error: 'This account has been suspended.' });
      }
      if (existingUser.status === 'deleted') {
        return res.status(401).json({ error: 'Account is no longer active.' });
      }
      const { token } = await createSessionForUser(existingUser.id);
      setSessionCookie(res, token);
      const payload = await loadUserPayload(existingUser.id);
      return res.json({ token, needsOnboarding: false, ...payload });
    }

    if (!parsed.data.onboarding) {
      return res.status(200).json({
        needsOnboarding: true,
        email: emailNormalized,
        suggestedName: decoded.name || emailNormalized.split('@')[0],
      });
    }

    const ob = parsed.data.onboarding;
    if (!isAdult18Plus(ob.dateOfBirth)) {
      return res.status(403).json({
        error: 'Registration is restricted to adult students aged 18 and above.',
      });
    }

    const ttuCheck = validateTtuMembership({
      university: ob.university,
      registrationNumber: ob.registrationNumber,
      institutionalEmail: ob.institutionalEmail,
    });
    if (!ttuCheck.valid) {
      return res.status(403).json({ error: ttuCheck.error });
    }

    let sanitizedPhotos: string[] = [];
    if (ob.photos && ob.photos.length > 0) {
      const photoCheck = validateProfilePhotos(ob.photos);
      if (!photoCheck.valid) {
        return res.status(400).json({ error: photoCheck.error });
      }
      sanitizedPhotos = photoCheck.sanitized;
    }

    const obRegNormalized = ttuCheck.normalizedRegNumber;
    const existingReg = await db
      .select({ id: studentVerifications.id })
      .from(studentVerifications)
      .where(sql`UPPER(${studentVerifications.registrationNumber}) = ${obRegNormalized}`)
      .limit(1);
    if (existingReg.length > 0) {
      return res.status(409).json({
        error: 'A student account with this TTU registration number already exists.',
      });
    }

    const age = calculateAge(ob.dateOfBirth);
    const now = new Date();
    const settings = await getPlatformSettings();
    const completeness = checkRegistrationCompleteness({
      fullName: ob.fullName,
      university: ob.university,
      registrationNumber: ob.registrationNumber,
      schoolOrFaculty: ob.schoolOrFaculty,
      dateOfBirth: ob.dateOfBirth,
      gender: ob.gender,
      course: ob.course,
      yearOfStudy: ob.yearOfStudy,
      location: ob.location,
      bio: ob.bio,
      photos: sanitizedPhotos,
    });
    const autoApproved = settings.autoApproveCompleteRegistrations && completeness.complete;
    const mediaKeys = sanitizedPhotos
      .map((u) => /^\/api\/media\/([a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp))$/i.exec(u)?.[1])
      .filter((k): k is string => Boolean(k));

    const createdUser = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          uid: decoded.uid,
          email: emailNormalized,
          fullName: ob.fullName.trim(),
          dateOfBirth: ob.dateOfBirth,
          age,
          role: 'student',
          status: 'active',
          verificationStatus: autoApproved ? 'verified' : 'pending',
          privacyConsentAt: now,
          termsAcceptedAt: now,
        })
        .returning();

      await tx.insert(studentVerifications).values({
        userId: user.id,
        university: ttuCheck.normalizedUniversity,
        registrationNumber: obRegNormalized,
        institutionalEmail: ttuCheck.normalizedInstitutionalEmail,
        schoolOrFaculty: ob.schoolOrFaculty.trim(),
        course: ob.course.trim(),
        yearOfStudy: ob.yearOfStudy,
        ageConfirmed18Plus: true,
        status: autoApproved ? 'approved' : 'pending',
        reviewerNotes: autoApproved
          ? 'Automatically approved on complete registration.'
          : settings.autoApproveCompleteRegistrations
            ? `Pending completion: ${completeness.missingFields.join(', ')}.`
            : 'Pending administrator review.',
        reviewedAt: autoApproved ? now : null,
      });

      await tx.insert(profiles).values({
        userId: user.id,
        displayName: ob.displayName.trim(),
        age,
        gender: ob.gender.trim(),
        location: ob.location.trim(),
        course: ob.course.trim(),
        yearOfStudy: ob.yearOfStudy,
        avatarUrl: sanitizedPhotos[0] || '',
        bio: ob.bio.trim(),
        interests: ob.interests,
        preferredConnections: ob.preferredConnections,
        additionalPhotos: sanitizedPhotos.slice(1, 5),
      });

      if (mediaKeys.length > 0) {
        await tx
          .update(mediaAssets)
          .set({ ownerUserId: user.id })
          .where(inArray(mediaAssets.storageKey, mediaKeys));
      }

      await tx.insert(notifications).values({
        userId: user.id,
        type: 'account_verified',
        title: autoApproved
          ? 'Student Account Automatically Approved'
          : 'Complete Your Profile to Activate Discovery',
        body: autoApproved
          ? 'Your TTU Connect account is verified and ready for discovery.'
          : `Complete ${completeness.missingFields.join(', ')} in Profile for automatic approval.`,
      });

      return user;
    });

    const { token } = await createSessionForUser(createdUser.id);
    setSessionCookie(res, token);
    const payload = await loadUserPayload(createdUser.id);
    return res.status(201).json({
      token,
      needsOnboarding: false,
      autoApproved,
      missingFields: completeness.missingFields,
      ...payload,
    });
  } catch (err) {
    console.error('Google auth error:', err);
    return res.status(401).json({ error: 'Google sign-in verification failed.' });
  }
});

router.post('/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.authToken) {
      await db
        .delete(sessions)
        .where(eq(sessions.tokenHash, hashToken(req.authToken)));
    }
    clearSessionCookie(res);
    return res.json({ ok: true });
  } catch (err) {
    console.error('Logout error:', err);
    return res.status(500).json({ error: 'Logout failed.' });
  }
});

router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const payload = await loadUserPayload(req.currentUser!.id);
    return res.json(payload);
  } catch (err) {
    console.error('Get /me error:', err);
    return res.status(500).json({ error: 'Failed to load account profile.' });
  }
});

router.post('/forgot-password', authLimiter, async (req, res) => {
  try {
    const schema = z.object({ email: z.string().email() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid email is required.' });
    }

    const emailNormalized = parsed.data.email.trim().toLowerCase();
    const [user] = await db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    let resetCodeIssued: string | null = null;
    if (user && user.status === 'active') {
      const code = generateResetCode();
      const tokenHash = hashToken(code);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await db.insert(passwordResets).values({
        userId: user.id,
        tokenHash,
        expiresAt,
      });
      if (process.env.NODE_ENV !== 'production') {
        resetCodeIssued = code;
      }
      await logAudit({
        actorUserId: user.id,
        action: 'user.password_reset_requested',
        targetType: 'user',
        targetId: user.id,
        req,
      });
    }

    return res.json({
      message:
        'If an active account exists for that email, a password recovery token has been generated (expires in 30 minutes).',
      previewResetToken: resetCodeIssued,
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ error: 'Unable to initiate password recovery.' });
  }
});

router.post('/reset-password', authLimiter, async (req, res) => {
  try {
    const schema = z.object({
      token: z.string().min(16),
      newPassword: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Valid recovery token and new password (min 8 chars) are required.',
      });
    }

    const tokenHash = hashToken(parsed.data.token.trim());
    const [resetRow] = await db
      .select()
      .from(passwordResets)
      .where(
        and(
          eq(passwordResets.tokenHash, tokenHash),
          isNull(passwordResets.usedAt),
          gt(passwordResets.expiresAt, new Date())
        )
      )
      .limit(1);

    if (!resetRow) {
      return res.status(400).json({ error: 'Password recovery token is invalid or expired.' });
    }

    const newHash = hashPassword(parsed.data.newPassword);
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash: newHash, updatedAt: new Date() })
        .where(eq(users.id, resetRow.userId));
      await tx
        .update(passwordResets)
        .set({ usedAt: new Date() })
        .where(eq(passwordResets.id, resetRow.id));
      await tx.delete(sessions).where(eq(sessions.userId, resetRow.userId));
    });

    await logAudit({
      actorUserId: resetRow.userId,
      action: 'user.password_reset_completed',
      targetType: 'user',
      targetId: resetRow.userId,
      req,
    });

    return res.json({ message: 'Password updated successfully. You may now sign in.' });
  } catch (err) {
    console.error('Reset password error:', err);
    return res.status(500).json({ error: 'Unable to reset password.' });
  }
});

router.post('/change-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      currentPassword: z.string().optional(),
      newPassword: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.currentUser!.id))
      .limit(1);

    if (!user) return res.status(404).json({ error: 'User not found.' });

    if (user.passwordHash) {
      if (
        !parsed.data.currentPassword ||
        !verifyPassword(parsed.data.currentPassword, user.passwordHash)
      ) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
    }

    await db
      .update(users)
      .set({ passwordHash: hashPassword(parsed.data.newPassword), updatedAt: new Date() })
      .where(eq(users.id, user.id));

    await logAudit({
      actorUserId: user.id,
      action: 'user.password_changed',
      targetType: 'user',
      targetId: user.id,
      req,
    });

    return res.json({ message: 'Password changed successfully.' });
  } catch (err) {
    console.error('Change password error:', err);
    return res.status(500).json({ error: 'Unable to change password.' });
  }
});

router.delete('/account', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.currentUser!.id;

    await logAudit({
      actorUserId: userId,
      action: 'user.account_deleted',
      targetType: 'user',
      targetId: userId,
      req,
    });

    await db.delete(users).where(eq(users.id, userId));
    clearSessionCookie(res);

    return res.json({
      message: 'Your TTU Connect account and personal profile have been permanently deleted.',
    });
  } catch (err) {
    console.error('Account deletion error:', err);
    return res.status(500).json({ error: 'Unable to delete account.' });
  }
});

export default router;
