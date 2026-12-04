import 'dotenv/config';
import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { createPool, db } from '../db/index.ts';
import { administratorAccounts, users } from '../db/schema.ts';
import { hashPassword } from './crypto.ts';
import { logAudit } from './audit.ts';
import { logSystemEvent } from './platform.ts';

async function provisionSuperAdmin() {
  const adminName = (process.env.SUPER_ADMIN_NAME || 'Darnly Mwachala').trim();
  const adminPassword = process.env.SUPER_ADMIN_PASSWORD || '';
  const adminEmail = (
    process.env.SUPER_ADMIN_EMAIL ||
    process.env.ADMIN_EMAIL ||
    'darnlymwachala@students.ac.ke'
  )
    .trim()
    .toLowerCase();

  if (adminName.length < 2) {
    throw new Error('SUPER_ADMIN_NAME must be at least 2 characters.');
  }
  if (adminPassword.length < 6) {
    throw new Error(
      'SUPER_ADMIN_PASSWORD env var must be provided (min 6 characters) to provision administrator.'
    );
  }

  const now = new Date();
  const passwordHash = hashPassword(adminPassword);

  // Locate any existing super_admin or admin account matching the designated owner without creating duplicates
  const existingAdmins = await db
    .select({
      user: users,
      adminAcc: administratorAccounts,
    })
    .from(users)
    .leftJoin(administratorAccounts, eq(administratorAccounts.userId, users.id))
    .where(
      sql`${users.role} = 'super_admin' OR LOWER(COALESCE(${users.fullName}, '')) = ${adminName.toLowerCase()} OR LOWER(${users.email}) = ${adminEmail}`
    );

  const primary =
    existingAdmins.find((r) => r.user.role === 'super_admin') ||
    existingAdmins.find((r) => r.adminAcc !== null) ||
    existingAdmins[0];

  if (primary) {
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          fullName: adminName,
          passwordHash,
          role: 'super_admin',
          status: 'active',
          verificationStatus: 'verified',
          updatedAt: now,
        })
        .where(eq(users.id, primary.user.id));

      if (primary.adminAcc) {
        await tx
          .update(administratorAccounts)
          .set({
            adminRole: 'super_admin',
            pinHash: passwordHash,
            isActive: true,
            lastVerifiedAt: now,
          })
          .where(eq(administratorAccounts.id, primary.adminAcc.id));
      } else {
        await tx.insert(administratorAccounts).values({
          userId: primary.user.id,
          adminRole: 'super_admin',
          pinHash: passwordHash,
          isActive: true,
          lastVerifiedAt: now,
        });
      }
    });

    await logAudit({
      actorUserId: primary.user.id,
      action: 'admin.super_admin_provisioned_updated',
      targetType: 'administrator_account',
      targetId: primary.user.id,
      metadata: { fullName: adminName, role: 'super_admin' },
    });

    await logSystemEvent({
      level: 'info',
      source: 'admin_provision',
      message: `Designated SUPER_ADMIN (${adminName}) credentials configured.`,
      userId: primary.user.id,
    });

    console.log(
      `SUPER_ADMIN updated cleanly: userId=${primary.user.id}, name="${adminName}", email="${primary.user.email}"`
    );
  } else {
    const created = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          uid: `admin_${crypto.randomUUID()}`,
          email: adminEmail,
          fullName: adminName,
          passwordHash,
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
        pinHash: passwordHash,
        isActive: true,
        lastVerifiedAt: now,
      });

      return user;
    });

    await logAudit({
      actorUserId: created.id,
      action: 'admin.super_admin_provisioned_created',
      targetType: 'administrator_account',
      targetId: created.id,
      metadata: { fullName: adminName, role: 'super_admin' },
    });

    console.log(
      `SUPER_ADMIN created cleanly: userId=${created.id}, name="${adminName}", email="${created.email}"`
    );
  }
}

provisionSuperAdmin()
  .then(async () => {
    await createPool().end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Provisioning failed:', err);
    await createPool().end();
    process.exit(1);
  });
