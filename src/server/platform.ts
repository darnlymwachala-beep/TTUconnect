import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { platformSettings, systemEvents } from '../db/schema.ts';

export interface PlatformSettingsRecord {
  id: number;
  settingKey: string;
  autoApproveCompleteRegistrations: boolean;
  discoveryEnabled: boolean;
  freeMessagesPerStudent: number;
  unlockFeeKes: number;
  maxProfilePhotos: number;
  maintenanceBanner: string;
  updatedBy: number | null;
  updatedAt: Date;
}

const DEFAULT_SETTINGS_FALLBACK: PlatformSettingsRecord = {
  id: 0,
  settingKey: 'default',
  autoApproveCompleteRegistrations: true,
  discoveryEnabled: true,
  freeMessagesPerStudent: 5,
  unlockFeeKes: 20,
  maxProfilePhotos: 5,
  maintenanceBanner: '',
  updatedBy: null,
  updatedAt: new Date(),
};

export async function getPlatformSettings(): Promise<PlatformSettingsRecord> {
  try {
    const [existing] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.settingKey, 'default'))
      .limit(1);

    if (existing) return existing;

    const [created] = await db
      .insert(platformSettings)
      .values({ settingKey: 'default' })
      .onConflictDoNothing()
      .returning();

    if (created) return created;

    const [retry] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.settingKey, 'default'))
      .limit(1);

    return retry || DEFAULT_SETTINGS_FALLBACK;
  } catch (err) {
    console.error('Failed to read platform settings:', err);
    return DEFAULT_SETTINGS_FALLBACK;
  }
}

export async function logSystemEvent(params: {
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
  details?: Record<string, unknown>;
  userId?: number | null;
}) {
  try {
    await db.insert(systemEvents).values({
      level: params.level,
      source: params.source.slice(0, 80),
      message: params.message.slice(0, 500),
      details: params.details ?? {},
      userId: params.userId ?? null,
    });
  } catch (err) {
    console.error('System event logging failed:', err);
  }
}
