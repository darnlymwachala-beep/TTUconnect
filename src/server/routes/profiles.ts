import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  notifications,
  profiles,
  studentVerifications,
  users,
} from '../../db/schema.ts';
import {
  checkRegistrationCompleteness,
  validateProfilePhotos,
} from '../domain.ts';
import { getPlatformSettings } from '../platform.ts';
import { AuthRequest, requireAuth } from '../middleware.ts';
import { logAudit } from '../audit.ts';
import { broadcastToUser } from '../ws.ts';

const router = Router();

const updateProfileSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  university: z.string().min(2).max(120).optional(),
  displayName: z.string().min(2).max(60),
  gender: z.string().min(2).max(40),
  location: z.string().min(2).max(100),
  course: z.string().min(2).max(120),
  yearOfStudy: z.coerce.number().int().min(1).max(6),
  bio: z.string().min(10).max(500),
  interests: z.array(z.string().min(1).max(32)).min(1).max(10),
  preferredConnections: z.array(z.string().min(1).max(40)).min(1).max(5),
  photos: z.array(z.string().max(2_600_000)).optional(),
  avatarUrl: z.string().max(2_600_000).optional(),
  additionalPhotos: z.array(z.string().max(2_600_000)).max(4).optional(),
  showAge: z.boolean().optional(),
  showGender: z.boolean().optional(),
  showLocation: z.boolean().optional(),
  showCourse: z.boolean().optional(),
  showYear: z.boolean().optional(),
  isDiscoverable: z.boolean().optional(),
  allowCallsFrom: z.enum(['everyone_matched', 'unlocked_only', 'nobody']).optional(),
});

router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, req.currentUser!.id))
      .limit(1);

    if (!profile) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    return res.json({ profile });
  } catch (err) {
    console.error('Fetch own profile error:', err);
    return res.status(500).json({ error: 'Failed to load profile.' });
  }
});

// Atomic photo gallery persistence (called immediately after photo upload, replace, reorder, or delete)
router.put('/photos', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      photos: z.array(z.string().max(2_600_000)).min(1).max(5),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Between 1 and 5 valid photographs are required.' });
    }

    const photoCheck = validateProfilePhotos(parsed.data.photos);
    if (!photoCheck.valid) {
      return res.status(400).json({ error: photoCheck.error });
    }

    const myId = req.currentUser!.id;
    const [existingProfile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, myId))
      .limit(1);

    if (!existingProfile) {
      return res.status(404).json({ error: 'Profile not found.' });
    }

    const avatarUrl = photoCheck.sanitized[0];
    const additionalPhotos = photoCheck.sanitized.slice(1, 5);
    const now = new Date();

    const [userRow] = await db.select().from(users).where(eq(users.id, myId)).limit(1);
    const [verRow] = await db
      .select()
      .from(studentVerifications)
      .where(eq(studentVerifications.userId, myId))
      .limit(1);
    const settings = await getPlatformSettings();

    const completeness = checkRegistrationCompleteness({
      fullName: userRow?.fullName,
      university: verRow?.university,
      registrationNumber: verRow?.registrationNumber,
      schoolOrFaculty: verRow?.schoolOrFaculty,
      dateOfBirth: userRow?.dateOfBirth,
      gender: existingProfile.gender,
      course: existingProfile.course,
      yearOfStudy: existingProfile.yearOfStudy,
      location: existingProfile.location,
      bio: existingProfile.bio,
      photos: photoCheck.sanitized,
    });

    const shouldAutoApprove =
      settings.autoApproveCompleteRegistrations &&
      userRow?.verificationStatus === 'pending' &&
      completeness.complete;

    const updated = await db.transaction(async (tx) => {
      const [savedProfile] = await tx
        .update(profiles)
        .set({
          avatarUrl,
          additionalPhotos,
          updatedAt: now,
        })
        .where(eq(profiles.userId, myId))
        .returning();

      if (shouldAutoApprove) {
        await tx
          .update(users)
          .set({ verificationStatus: 'verified', updatedAt: now })
          .where(eq(users.id, myId));
        if (verRow) {
          await tx
            .update(studentVerifications)
            .set({
              status: 'approved',
              reviewerNotes: 'Automatically approved after adding profile photograph.',
              reviewedAt: now,
            })
            .where(eq(studentVerifications.userId, myId));
        }
        await tx.insert(notifications).values({
          userId: myId,
          type: 'account_verified',
          title: 'Account Automatically Approved',
          body: 'Your profile photograph was saved and all requirements are complete. Discovery is now unlocked!',
        });
      }

      return savedProfile;
    });

    if (shouldAutoApprove) {
      broadcastToUser(myId, 'notification:new', { type: 'account_verified' });
    }

    return res.json({
      profile: updated,
      photos: [updated.avatarUrl, ...(updated.additionalPhotos || [])].filter(Boolean),
      autoApproved: shouldAutoApprove,
    });
  } catch (err) {
    console.error('Update photos error:', err);
    return res.status(500).json({ error: 'Unable to save profile photographs.' });
  }
});

router.put('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid profile details.',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const myId = req.currentUser!.id;
    const d = parsed.data;

    const [existingProfile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, myId))
      .limit(1);

    if (!existingProfile) {
      return res.status(404).json({ error: 'Profile not found.' });
    }

    // Build candidate 1..5 gallery photos and NEVER allow an empty gallery
    const candidatePhotos =
      d.photos !== undefined
        ? d.photos
        : d.avatarUrl !== undefined || d.additionalPhotos !== undefined
          ? [
              d.avatarUrl !== undefined ? d.avatarUrl : existingProfile.avatarUrl,
              ...(d.additionalPhotos !== undefined
                ? d.additionalPhotos
                : existingProfile.additionalPhotos || []),
            ]
          : [existingProfile.avatarUrl, ...(existingProfile.additionalPhotos || [])];

    const photoCheck = validateProfilePhotos(candidatePhotos);
    if (!photoCheck.valid) {
      return res.status(400).json({ error: photoCheck.error });
    }

    const avatarUrl = photoCheck.sanitized[0];
    const additionalPhotos = photoCheck.sanitized.slice(1, 5);

    const [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.id, myId))
      .limit(1);

    const [verRow] = await db
      .select()
      .from(studentVerifications)
      .where(eq(studentVerifications.userId, myId))
      .limit(1);

    const nextFullName = d.fullName?.trim() || userRow?.fullName || d.displayName.trim();
    const rawUni = d.university?.trim() || verRow?.university || 'Taita Taveta University';
    const uniLower = rawUni.toLowerCase().replace(/\s+/g, ' ');
    if (
      uniLower !== 'taita taveta university' &&
      uniLower !== 'taita taveta university (ttu)' &&
      uniLower !== 'ttu'
    ) {
      return res.status(403).json({
        error: 'TTU Connect profiles are restricted to Taita Taveta University students.',
      });
    }
    const nextUniversity = 'Taita Taveta University';
    const settings = await getPlatformSettings();

    const completeness = checkRegistrationCompleteness({
      fullName: nextFullName,
      university: nextUniversity,
      registrationNumber: verRow?.registrationNumber,
      schoolOrFaculty: verRow?.schoolOrFaculty,
      dateOfBirth: userRow?.dateOfBirth,
      gender: d.gender,
      course: d.course,
      yearOfStudy: d.yearOfStudy,
      location: d.location,
      bio: d.bio,
      photos: photoCheck.sanitized,
    });

    const shouldAutoApprove =
      settings.autoApproveCompleteRegistrations &&
      userRow?.verificationStatus === 'pending' &&
      completeness.complete;
    const now = new Date();

    const updated = await db.transaction(async (tx) => {
      const [savedProfile] = await tx
        .update(profiles)
        .set({
          displayName: d.displayName.trim(),
          gender: d.gender.trim(),
          location: d.location.trim(),
          course: d.course.trim(),
          yearOfStudy: d.yearOfStudy,
          bio: d.bio.trim(),
          interests: d.interests,
          preferredConnections: d.preferredConnections,
          avatarUrl,
          additionalPhotos,
          ...(d.showAge !== undefined ? { showAge: d.showAge } : {}),
          ...(d.showGender !== undefined ? { showGender: d.showGender } : {}),
          ...(d.showLocation !== undefined ? { showLocation: d.showLocation } : {}),
          ...(d.showCourse !== undefined ? { showCourse: d.showCourse } : {}),
          ...(d.showYear !== undefined ? { showYear: d.showYear } : {}),
          ...(d.isDiscoverable !== undefined ? { isDiscoverable: d.isDiscoverable } : {}),
          ...(d.allowCallsFrom !== undefined ? { allowCallsFrom: d.allowCallsFrom } : {}),
          updatedAt: now,
        })
        .where(eq(profiles.userId, myId))
        .returning();

      await tx
        .update(users)
        .set({
          fullName: nextFullName,
          ...(shouldAutoApprove ? { verificationStatus: 'verified' } : {}),
          updatedAt: now,
        })
        .where(eq(users.id, myId));

      if (verRow) {
        await tx
          .update(studentVerifications)
          .set({
            university: nextUniversity,
            course: d.course.trim(),
            yearOfStudy: d.yearOfStudy,
            ...(shouldAutoApprove
              ? {
                  status: 'approved',
                  reviewerNotes:
                    'Automatically approved after completing all mandatory profile & photo requirements.',
                  reviewedAt: now,
                }
              : {}),
          })
          .where(eq(studentVerifications.userId, myId));
      }

      if (shouldAutoApprove) {
        await tx.insert(notifications).values({
          userId: myId,
          type: 'account_verified',
          title: 'Account Automatically Approved',
          body: 'All required profile fields and photographs are complete. You can now use TTU Connect Discovery!',
        });
      }

      return savedProfile;
    });

    if (shouldAutoApprove) {
      broadcastToUser(myId, 'notification:new', { type: 'account_verified' });
    }

    await logAudit({
      actorUserId: myId,
      action: shouldAutoApprove ? 'profile.updated_auto_approved' : 'profile.updated',
      targetType: 'profile',
      targetId: updated.id,
      req,
    });

    return res.json({
      profile: updated,
      autoApproved: shouldAutoApprove,
      missingFields: completeness.missingFields,
    });
  } catch (err) {
    console.error('Update profile error:', err);
    return res.status(500).json({ error: 'Failed to update profile.' });
  }
});

export default router;
