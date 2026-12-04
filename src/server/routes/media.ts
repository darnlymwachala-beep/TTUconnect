import crypto from 'node:crypto';
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { mediaAssets } from '../../db/schema.ts';
import { validateImageMagicBytes } from '../domain.ts';
import { AuthRequest, requireAuth } from '../middleware.ts';
import { logSystemEvent } from '../platform.ts';
import { createRateLimiter } from '../rateLimit.ts';

const router = Router();

const MAX_DECODED_IMAGE_BYTES = 1_850_000;

const uploadLimiter = createRateLimiter({
  name: 'media_upload',
  windowMs: 10 * 60 * 1000,
  maxRequests: 40,
  keyGenerator: (req) => String((req as AuthRequest).currentUser?.id || req.ip),
});

const regUploadLimiter = createRateLimiter({
  name: 'reg_media_upload',
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
});

function parseAndValidateImageDataUrl(rawDataUrl: string): {
  valid: boolean;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  ext?: 'jpg' | 'png' | 'webp';
  base64Payload?: string;
  byteSize?: number;
  error?: string;
} {
  const trimmed = rawDataUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Image data is empty.' };
  }
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(trimmed);
  if (!match) {
    return {
      valid: false,
      error: 'Unsupported image format. Please choose a JPG, JPEG, PNG, or WEBP file.',
    };
  }

  const rawSubtype = match[1].toLowerCase();
  const base64Clean = match[2].replace(/\s+/g, '');
  if (!validateImageMagicBytes(base64Clean, rawSubtype)) {
    return {
      valid: false,
      error: 'Image file failed integrity validation. Please select another JPG, PNG, or WEBP photo.',
    };
  }

  const buf = Buffer.from(base64Clean, 'base64');
  if (buf.length < 32) {
    return { valid: false, error: 'Image file appears corrupted or empty.' };
  }
  if (buf.length > MAX_DECODED_IMAGE_BYTES) {
    return {
      valid: false,
      error: 'Compressed image exceeds 1.8 MB limit. Please pick a smaller image.',
    };
  }

  const mimeType: 'image/jpeg' | 'image/png' | 'image/webp' =
    rawSubtype === 'png'
      ? 'image/png'
      : rawSubtype === 'webp'
        ? 'image/webp'
        : 'image/jpeg';
  const ext: 'jpg' | 'png' | 'webp' =
    rawSubtype === 'png' ? 'png' : rawSubtype === 'webp' ? 'webp' : 'jpg';

  return {
    valid: true,
    mimeType,
    ext,
    base64Payload: base64Clean,
    byteSize: buf.length,
  };
}

// Serve stored permanent image asset by unguessable storageKey
router.get('/:storageKey', async (req, res) => {
  try {
    const storageKey = String(req.params.storageKey || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,80}\.(jpg|jpeg|png|webp)$/i.test(storageKey)) {
      return res.status(400).json({ error: 'Invalid media identifier.' });
    }

    const [asset] = await db
      .select({
        mimeType: mediaAssets.mimeType,
        dataBase64: mediaAssets.dataBase64,
      })
      .from(mediaAssets)
      .where(eq(mediaAssets.storageKey, storageKey))
      .limit(1);

    if (!asset) {
      return res.status(404).json({ error: 'Media asset not found.' });
    }

    const buffer = Buffer.from(asset.dataBase64, 'base64');
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(buffer);
  } catch (err) {
    console.error('Media fetch error:', err);
    return res.status(500).json({ error: 'Unable to load image asset.' });
  }
});

// Authenticated permanent image upload (profile photos, stories, posts)
router.post('/upload', requireAuth, uploadLimiter, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      dataUrl: z.string().min(32).max(2_700_000),
      purpose: z.enum(['profile_photo', 'story', 'post']).optional().default('profile_photo'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid image upload request or image exceeds size cap.' });
    }

    const validated = parseAndValidateImageDataUrl(parsed.data.dataUrl);
    if (!validated.valid || !validated.mimeType || !validated.ext || !validated.base64Payload) {
      return res.status(400).json({ error: validated.error || 'Invalid image payload.' });
    }

    const storageKey = `m_${crypto.randomUUID().replace(/-/g, '')}.${validated.ext}`;
    const [inserted] = await db
      .insert(mediaAssets)
      .values({
        storageKey,
        ownerUserId: req.currentUser!.id,
        purpose: parsed.data.purpose,
        mimeType: validated.mimeType,
        byteSize: validated.byteSize || 0,
        dataBase64: validated.base64Payload,
      })
      .returning({
        id: mediaAssets.id,
        storageKey: mediaAssets.storageKey,
        mimeType: mediaAssets.mimeType,
        byteSize: mediaAssets.byteSize,
      });

    return res.status(201).json({
      id: inserted.id,
      storageKey: inserted.storageKey,
      url: `/api/media/${inserted.storageKey}`,
      mimeType: inserted.mimeType,
      byteSize: inserted.byteSize,
    });
  } catch (err: any) {
    console.error('Authenticated media upload error:', err);
    await logSystemEvent({
      level: 'error',
      source: 'media_upload',
      message: err?.message || 'Authenticated photo upload failed.',
      userId: req.currentUser?.id ?? null,
    });
    return res.status(500).json({ error: 'Unable to save photograph on server. Please retry.' });
  }
});

// Pre-registration profile photo upload (claimed on user creation)
router.post('/upload-registration', regUploadLimiter, async (req, res) => {
  try {
    const schema = z.object({
      dataUrl: z.string().min(32).max(2_700_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid image upload request or image exceeds size cap.' });
    }

    const validated = parseAndValidateImageDataUrl(parsed.data.dataUrl);
    if (!validated.valid || !validated.mimeType || !validated.ext || !validated.base64Payload) {
      return res.status(400).json({ error: validated.error || 'Invalid image payload.' });
    }

    const storageKey = `r_${crypto.randomUUID().replace(/-/g, '')}.${validated.ext}`;
    const [inserted] = await db
      .insert(mediaAssets)
      .values({
        storageKey,
        ownerUserId: null,
        purpose: 'profile_photo',
        mimeType: validated.mimeType,
        byteSize: validated.byteSize || 0,
        dataBase64: validated.base64Payload,
      })
      .returning({
        id: mediaAssets.id,
        storageKey: mediaAssets.storageKey,
        mimeType: mediaAssets.mimeType,
        byteSize: mediaAssets.byteSize,
      });

    return res.status(201).json({
      id: inserted.id,
      storageKey: inserted.storageKey,
      url: `/api/media/${inserted.storageKey}`,
      mimeType: inserted.mimeType,
      byteSize: inserted.byteSize,
    });
  } catch (err: any) {
    console.error('Registration media upload error:', err);
    await logSystemEvent({
      level: 'error',
      source: 'media_upload_registration',
      message: err?.message || 'Registration photo upload failed.',
    });
    return res.status(500).json({ error: 'Unable to upload photograph right now. Please tap Retry.' });
  }
});

export default router;
