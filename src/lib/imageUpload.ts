import { getMemoryAuthToken } from './api';

export type PhotoSlotStatus = 'compressing' | 'uploading' | 'uploaded' | 'error';

export interface UploadedPhotoSlot {
  id: string;
  url: string; // Either permanent /api/media/... URL or temporary preview data/blob URL while uploading
  previewUrl: string;
  status: PhotoSlotStatus;
  progress: number;
  error?: string;
  file?: File;
}

const VALID_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
const VALID_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

export function isSupportedImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase().trim();
  if (mime && VALID_MIME_TYPES.includes(mime)) return true;
  if (!mime || mime === 'application/octet-stream') {
    const lowerName = (file.name || '').toLowerCase();
    return VALID_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  }
  return false;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read the selected image file.'));
    };
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });
}

async function decodeImageSource(
  file: File
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  // Prefer createImageBitmap with EXIF orientation support so Android portrait selfies stay upright
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as any);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to standard Image element decoding
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Selected image could not be decoded. Please pick a JPG, PNG, or WebP photo.'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Compresses camera or gallery images (up to 25 MB raw Android photos) into crisp <= 1.2 MB
 * JPEG/PNG/WebP data URLs compatible with mobile uploads while preserving portrait orientation.
 */
export async function compressImageForUpload(
  file: File,
  options: { maxDimension?: number; maxDataUrlLength?: number } = {}
): Promise<string> {
  if (!isSupportedImageFile(file)) {
    throw new Error('Only JPG, JPEG, PNG, or WEBP images are supported.');
  }
  if (file.size === 0) {
    throw new Error('The selected file is empty.');
  }
  if (file.size > 30_000_000) {
    throw new Error('Image file is larger than 30 MB. Please choose a smaller file.');
  }

  const maxDimension = options.maxDimension ?? 1280;
  const maxDataUrlLength = options.maxDataUrlLength ?? 1_500_000;

  let decoded: Awaited<ReturnType<typeof decodeImageSource>>;
  try {
    decoded = await decodeImageSource(file);
  } catch {
    // Fallback if small valid image fails bitmap/objectURL in older WebView
    if (file.size <= 1_400_000) {
      return readFileAsDataUrl(file);
    }
    throw new Error('Could not process this photograph. Try selecting another JPG or PNG photo.');
  }

  try {
    const srcW = Math.max(1, decoded.width);
    const srcH = Math.max(1, decoded.height);
    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (file.size <= 1_500_000) return readFileAsDataUrl(file);
      throw new Error('Image compression is unavailable in this browser.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    decoded.draw(ctx, targetW, targetH);

    const lowerMime = (file.type || '').toLowerCase();
    const preferredOut =
      lowerMime === 'image/png' && file.size < 450_000
        ? 'image/png'
        : lowerMime === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';

    let out =
      preferredOut === 'image/png'
        ? canvas.toDataURL('image/png')
        : canvas.toDataURL(preferredOut, 0.84);

    if (out.length > maxDataUrlLength) {
      out = canvas.toDataURL('image/jpeg', 0.72);
    }
    if (out.length > maxDataUrlLength) {
      // Scale down further if image is still exceptionally dense
      const smallerCanvas = document.createElement('canvas');
      smallerCanvas.width = Math.max(1, Math.round(targetW * 0.72));
      smallerCanvas.height = Math.max(1, Math.round(targetH * 0.72));
      const sCtx = smallerCanvas.getContext('2d');
      if (sCtx) {
        sCtx.fillStyle = '#FFFFFF';
        sCtx.fillRect(0, 0, smallerCanvas.width, smallerCanvas.height);
        sCtx.drawImage(canvas, 0, 0, smallerCanvas.width, smallerCanvas.height);
        out = smallerCanvas.toDataURL('image/jpeg', 0.72);
      }
    }

    return out;
  } finally {
    decoded.cleanup();
  }
}

export interface UploadImageResult {
  url: string;
  storageKey: string;
  mimeType: string;
  byteSize: number;
}

/**
 * Compresses and uploads an image to Cloud SQL permanent storage with live progress tracking.
 */
export async function uploadImageWithProgress(params: {
  file: File;
  endpoint: '/api/media/upload' | '/api/media/upload-registration';
  purpose?: 'profile_photo' | 'story' | 'post';
  onProgress?: (percent: number) => void;
}): Promise<UploadImageResult> {
  const { file, endpoint, purpose = 'profile_photo', onProgress } = params;
  onProgress?.(10);

  const dataUrl = await compressImageForUpload(file);
  onProgress?.(30);

  return new Promise<UploadImageResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint, true);
    xhr.withCredentials = true;
    xhr.timeout = 45_000;
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('X-Requested-With', 'TTUConnect');

    const token = getMemoryAuthToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const uploadPct = 30 + Math.round((ev.loaded / ev.total) * 65);
        onProgress?.(Math.min(95, uploadPct));
      }
    };

    xhr.onload = () => {
      try {
        const json = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        if (xhr.status >= 200 && xhr.status < 300 && json?.url) {
          onProgress?.(100);
          resolve(json as UploadImageResult);
        } else {
          reject(new Error(json?.error || `Upload failed (${xhr.status}). Tap Retry.`));
        }
      } catch {
        reject(new Error(`Upload response invalid (${xhr.status}). Tap Retry.`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network connection interrupted during upload. Tap Retry.'));
    };

    xhr.ontimeout = () => {
      reject(new Error('Photo upload timed out on slow network. Tap Retry.'));
    };

    xhr.send(
      JSON.stringify(
        endpoint === '/api/media/upload' ? { dataUrl, purpose } : { dataUrl }
      )
    );
  });
}
