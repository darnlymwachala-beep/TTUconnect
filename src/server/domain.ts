import crypto from 'node:crypto';

export const FREE_MESSAGE_QUOTA = 5;
export const UNLOCK_FEE_KES = 20;
export const KCB_PAYBILL_NUMBER = '522522';
export const KCB_ACCOUNT_NUMBER = '1356332528';
export const MIN_PROFILE_PHOTOS = 1;
export const MAX_PROFILE_PHOTOS = 5;

const TTU_REG_NUMBER_REGEX =
  /^((TU\d{2}|TTU)-)?[A-Z]{2,4}\d{2,4}[-/]\d{3,5}\/(19|20)\d{2}$/;

export function validateTtuMembership(input: {
  university?: string | null;
  registrationNumber: string;
  institutionalEmail?: string | null;
}): {
  valid: boolean;
  normalizedUniversity: string;
  normalizedRegNumber: string;
  normalizedInstitutionalEmail: string | null;
  error?: string;
} {
  const rawUni = (input.university || 'Taita Taveta University').trim();
  const uniLower = rawUni.toLowerCase().replace(/\s+/g, ' ');
  const isTtuUni =
    uniLower === 'taita taveta university' ||
    uniLower === 'taita taveta university (ttu)' ||
    uniLower === 'ttu';

  if (!isTtuUni) {
    return {
      valid: false,
      normalizedUniversity: rawUni,
      normalizedRegNumber: input.registrationNumber.trim().toUpperCase(),
      normalizedInstitutionalEmail: null,
      error:
        'TTU Connect is exclusively for Taita Taveta University (TTU) students.',
    };
  }

  const normalizedReg = input.registrationNumber
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

  if (!TTU_REG_NUMBER_REGEX.test(normalizedReg)) {
    return {
      valid: false,
      normalizedUniversity: 'Taita Taveta University',
      normalizedRegNumber: normalizedReg,
      normalizedInstitutionalEmail: null,
      error:
        'Enter a valid TTU admission/registration number (e.g. TU01-SC211-0123/2023 or BE212-1797/2026).',
    };
  }

  const instEmail = (input.institutionalEmail || '').trim().toLowerCase();
  if (
    instEmail &&
    !instEmail.endsWith('@ttu.ac.ke') &&
    !instEmail.endsWith('@students.ttu.ac.ke')
  ) {
    return {
      valid: false,
      normalizedUniversity: 'Taita Taveta University',
      normalizedRegNumber: normalizedReg,
      normalizedInstitutionalEmail: instEmail,
      error:
        'Institutional email must be a valid @ttu.ac.ke or @students.ttu.ac.ke address.',
    };
  }

  return {
    valid: true,
    normalizedUniversity: 'Taita Taveta University',
    normalizedRegNumber: normalizedReg,
    normalizedInstitutionalEmail: instEmail || null,
  };
}

export function calculateAge(dateOfBirth: string, referenceDate = new Date()): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth.trim());
  if (!match) {
    throw new Error('Invalid date of birth format. Use YYYY-MM-DD.');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const dob = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dob.getTime()) ||
    dob.getUTCFullYear() !== year ||
    dob.getUTCMonth() !== month - 1 ||
    dob.getUTCDate() !== day
  ) {
    throw new Error('Invalid calendar date of birth.');
  }

  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth() + 1;
  const refDay = referenceDate.getUTCDate();

  let age = refYear - year;
  if (refMonth < month || (refMonth === month && refDay < day)) {
    age -= 1;
  }
  return age;
}

export function isAdult18Plus(dateOfBirth: string, referenceDate = new Date()): boolean {
  try {
    const age = calculateAge(dateOfBirth, referenceDate);
    return age >= 18 && age <= 100;
  } catch {
    return false;
  }
}

export function orderUserPair(userA: number, userB: number): [number, number] {
  if (userA === userB) {
    throw new Error('Cannot pair a user with themselves.');
  }
  return userA < userB ? [userA, userB] : [userB, userA];
}

export function normalizeKenyanPhone(input: string): string {
  const cleaned = input.replace(/[\s\-()]/g, '');
  if (/^\+254(7|1)\d{8}$/.test(cleaned)) {
    return cleaned.slice(1);
  }
  if (/^254(7|1)\d{8}$/.test(cleaned)) {
    return cleaned;
  }
  if (/^0(7|1)\d{8}$/.test(cleaned)) {
    return `254${cleaned.slice(1)}`;
  }
  throw new Error('Enter a valid Kenyan mobile number (e.g. 0712345678 or 254712345678).');
}

export function maskPhoneNumber(msisdn: string): string {
  if (msisdn.length < 8) return '254*******';
  return `${msisdn.slice(0, 5)}****${msisdn.slice(-3)}`;
}

export function hashNormalizedPhone(msisdn: string): string {
  return crypto.createHash('sha256').update(msisdn).digest('hex');
}

export function normalizeReceiptCode(input: string): string {
  const normalized = input.trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9]{6,20}$/.test(normalized)) {
    throw new Error('Enter a valid M-Pesa transaction confirmation code (6–20 letters/numbers).');
  }
  return normalized;
}

export interface MessagingPermissionInput {
  isMatchedActive: boolean;
  isBlocked: boolean;
  myOutgoingCount: number;
  freeQuotaLimit: number;
  myHasPaid: boolean;
  partnerHasPaid?: boolean;
}

export interface MessagingPermissionResult {
  allowed: boolean;
  reason?: string;
  requiresPayment: boolean;
  waitingForPartnerPayment: boolean;
  remainingFreeMessages: number;
}

export function evaluateMessagingPermission(
  input: MessagingPermissionInput
): MessagingPermissionResult {
  if (!input.isMatchedActive) {
    return {
      allowed: false,
      reason: 'Only active matched users can exchange messages.',
      requiresPayment: false,
      waitingForPartnerPayment: false,
      remainingFreeMessages: 0,
    };
  }
  if (input.isBlocked) {
    return {
      allowed: false,
      reason: 'Messaging is unavailable because a block is active between these accounts.',
      requiresPayment: false,
      waitingForPartnerPayment: false,
      remainingFreeMessages: 0,
    };
  }

  const remaining = Math.max(0, input.freeQuotaLimit - input.myOutgoingCount);

  if (input.myHasPaid) {
    return {
      allowed: true,
      requiresPayment: false,
      waitingForPartnerPayment: input.partnerHasPaid === false,
      remainingFreeMessages: remaining,
    };
  }

  if (remaining > 0) {
    return {
      allowed: true,
      requiresPayment: false,
      waitingForPartnerPayment: false,
      remainingFreeMessages: remaining,
    };
  }

  return {
    allowed: false,
    reason:
      'You have used all 5 of your free messages in this conversation. Pay KSh 20 via KCB M-Pesa (Paybill 522522) to unlock unlimited messaging for your account.',
    requiresPayment: true,
    waitingForPartnerPayment: false,
    remainingFreeMessages: 0,
  };
}

export function validateImageMagicBytes(base64Payload: string, mime: string): boolean {
  try {
    const clean = base64Payload.slice(0, 64);
    const bytes = Buffer.from(clean, 'base64');
    if (bytes.length < 4) return false;

    const lower = mime.toLowerCase();
    if (lower === 'jpeg' || lower === 'jpg') {
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (lower === 'png') {
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    }
    if (lower === 'webp') {
      return (
        bytes.length >= 12 &&
        bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        bytes.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function validateSafeImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^\/src\/assets\/images\/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp)$/i.test(trimmed)) {
    return true;
  }
  if (/^\/api\/media\/[a-zA-Z0-9_-]{8,80}\.(jpg|jpeg|png|webp)$/i.test(trimmed)) {
    return true;
  }
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(trimmed);
  if (!match || trimmed.length > 2_500_000) {
    return false;
  }
  return validateImageMagicBytes(match[2], match[1]);
}

export function validateAudioMagicBytes(base64Payload: string, mime: string): boolean {
  try {
    const bytes = Buffer.from(base64Payload.slice(0, 64), 'base64');
    if (bytes.length < 4) return false;
    const lower = mime.toLowerCase();

    if (lower === 'webm') {
      return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    }
    if (lower === 'ogg') {
      return bytes.subarray(0, 4).toString('ascii') === 'OggS';
    }
    if (lower === 'wav') {
      return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WAVE';
    }
    if (lower === 'mp4' || lower === 'aac') {
      return (
        (bytes.length >= 8 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') ||
        (bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0)
      );
    }
    if (lower === 'mpeg' || lower === 'mp3') {
      return (
        bytes.subarray(0, 3).toString('ascii') === 'ID3' ||
        (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function validateSafeAudioDataUrl(dataUrl: string): boolean {
  const trimmed = dataUrl.trim();
  if (!trimmed || trimmed.length > 2_200_000) return false;
  const match = /^data:audio\/(webm|ogg|mp4|mpeg|mp3|wav|aac)(?:;[a-zA-Z0-9.=_-]+)*;base64,([A-Za-z0-9+/=]+)$/i.exec(
    trimmed
  );
  if (!match) return false;
  return validateAudioMagicBytes(match[2], match[1]);
}

export function validateVideoMagicBytes(base64Payload: string, mime: string): boolean {
  try {
    const bytes = Buffer.from(base64Payload.slice(0, 64), 'base64');
    if (bytes.length < 8) return false;
    const lower = mime.toLowerCase();
    if (lower === 'webm') {
      return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    }
    if (lower === 'mp4' || lower === 'quicktime') {
      return bytes.subarray(4, 8).toString('ascii') === 'ftyp';
    }
    return false;
  } catch {
    return false;
  }
}

export function validateSafeVideoDataUrl(dataUrl: string): boolean {
  const trimmed = dataUrl.trim();
  if (!trimmed || trimmed.length > 4_800_000) return false;
  const match = /^data:video\/(mp4|webm|quicktime)(?:;[a-zA-Z0-9.=_-]+)*;base64,([A-Za-z0-9+/=]+)$/i.exec(
    trimmed
  );
  if (!match) return false;
  return validateVideoMagicBytes(match[2], match[1]);
}

export type AllowCallsFrom = 'everyone_matched' | 'unlocked_only' | 'nobody';

export function evaluateCallPermission(input: {
  isMatchedActive: boolean;
  isBlocked: boolean;
  callerActive: boolean;
  calleeActive: boolean;
  isConversationFullyUnlocked: boolean;
  calleeAllowCallsFrom: string;
}): { allowed: boolean; reason?: string } {
  if (!input.callerActive || !input.calleeActive) {
    return { allowed: false, reason: 'Calls are unavailable because one of the accounts is suspended or inactive.' };
  }
  if (!input.isMatchedActive) {
    return { allowed: false, reason: 'Voice and video calls are only available between actively matched students.' };
  }
  if (input.isBlocked) {
    return { allowed: false, reason: 'Calling is disabled because a block exists between these accounts.' };
  }
  if (input.calleeAllowCallsFrom === 'nobody') {
    return { allowed: false, reason: 'This student has turned off incoming voice and video calls in privacy settings.' };
  }
  if (input.calleeAllowCallsFrom === 'unlocked_only' && !input.isConversationFullyUnlocked) {
    return { allowed: false, reason: 'This student only accepts calls in KSh 20 unlocked conversations.' };
  }
  return { allowed: true };
}

export function validateProfilePhotos(
  photos: string[]
): { valid: boolean; sanitized: string[]; error?: string } {
  const cleaned = photos.map((p) => p.trim()).filter(Boolean);
  const deduped: string[] = [];
  for (const p of cleaned) {
    if (!deduped.includes(p)) deduped.push(p);
  }
  if (deduped.length < MIN_PROFILE_PHOTOS) {
    return {
      valid: false,
      sanitized: [],
      error: 'At least one profile photograph is required. Gallery cannot be empty.',
    };
  }
  if (deduped.length > MAX_PROFILE_PHOTOS) {
    return {
      valid: false,
      sanitized: [],
      error: `Maximum of ${MAX_PROFILE_PHOTOS} profile photographs allowed.`,
    };
  }
  for (const p of deduped) {
    if (!validateSafeImageUrl(p)) {
      return {
        valid: false,
        sanitized: [],
        error: 'All photographs must be valid JPEG, PNG, or WebP images under 1.8 MB.',
      };
    }
  }
  return { valid: true, sanitized: deduped };
}

export interface RegistrationCompletenessInput {
  fullName?: string | null;
  university?: string | null;
  registrationNumber?: string | null;
  schoolOrFaculty?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  course?: string | null;
  yearOfStudy?: number | null;
  location?: string | null;
  bio?: string | null;
  photos?: string[] | null;
}

export function checkRegistrationCompleteness(input: RegistrationCompletenessInput): {
  complete: boolean;
  missingFields: string[];
} {
  const missing: string[] = [];

  if (!input.fullName || input.fullName.trim().length < 2) missing.push('fullName');
  if (!input.university || input.university.trim().length < 2) missing.push('university');
  if (!input.registrationNumber || input.registrationNumber.trim().length < 5) {
    missing.push('registrationNumber');
  }
  if (!input.schoolOrFaculty || input.schoolOrFaculty.trim().length < 2) {
    missing.push('schoolOrFaculty');
  }
  if (!input.dateOfBirth || !isAdult18Plus(input.dateOfBirth)) missing.push('dateOfBirth18Plus');
  if (!input.gender || input.gender.trim().length < 2 || input.gender.trim() === 'Prefer not to say') {
    missing.push('gender');
  }
  if (!input.course || input.course.trim().length < 2) missing.push('course');
  if (
    !input.yearOfStudy ||
    !Number.isInteger(input.yearOfStudy) ||
    input.yearOfStudy < 1 ||
    input.yearOfStudy > 6
  ) {
    missing.push('yearOfStudy');
  }
  if (!input.location || input.location.trim().length < 2) missing.push('location');
  if (!input.bio || input.bio.trim().length < 10) missing.push('bio');

  const photoValidation = validateProfilePhotos(input.photos || []);
  if (!photoValidation.valid) {
    missing.push('profilePhotograph');
  }

  return {
    complete: missing.length === 0,
    missingFields: missing,
  };
}

export interface DarajaCallbackParsed {
  merchantRequestId: string;
  checkoutRequestId: string;
  resultCode: number;
  resultDesc: string;
  amountKes: number | null;
  mpesaReceiptNumber: string | null;
  phoneNumber: string | null;
}

export function parseDarajaCallback(payload: unknown): DarajaCallbackParsed {
  const body = (payload as Record<string, any>)?.Body?.stkCallback;
  if (!body || typeof body !== 'object') {
    throw new Error('Malformed Daraja STK callback payload.');
  }

  const merchantRequestId = String(body.MerchantRequestID || '');
  const checkoutRequestId = String(body.CheckoutRequestID || '');
  const resultCode = Number(body.ResultCode);
  const resultDesc = String(body.ResultDesc || '');

  if (!checkoutRequestId || Number.isNaN(resultCode)) {
    throw new Error('Missing CheckoutRequestID or ResultCode in Daraja callback.');
  }

  let amountKes: number | null = null;
  let mpesaReceiptNumber: string | null = null;
  let phoneNumber: string | null = null;

  const items = body.CallbackMetadata?.Item;
  if (Array.isArray(items)) {
    for (const item of items) {
      if (item?.Name === 'Amount' && item.Value !== undefined) {
        amountKes = Number(item.Value);
      } else if (item?.Name === 'MpesaReceiptNumber' && item.Value !== undefined) {
        mpesaReceiptNumber = String(item.Value);
      } else if (item?.Name === 'PhoneNumber' && item.Value !== undefined) {
        phoneNumber = String(item.Value);
      }
    }
  }

  return {
    merchantRequestId,
    checkoutRequestId,
    resultCode,
    resultDesc,
    amountKes,
    mpesaReceiptNumber,
    phoneNumber,
  };
}

export interface KcbBuniIpnParsed {
  transactionReference: string;
  requestId: string | null;
  channelCode: string | null;
  timestamp: string | null;
  transactionAmountRaw: string;
  amountKes: number;
  currency: string;
  customerReference: string | null;
  customerName: string | null;
  customerMobileNumber: string | null;
  narration: string | null;
  creditAccountIdentifier: string | null;
  organizationShortCode: string | null;
  tillNumber: string | null;
}

export function normalizeKcbAmount(value: string | number): number {
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num) || num <= 0) {
    return NaN;
  }
  return Math.round(num * 100) / 100;
}

export function parseKcbBuniIpnPayload(payload: unknown): KcbBuniIpnParsed {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Malformed KCB BUNI IPN notification body.');
  }
  const p = payload as Record<string, any>;
  const transactionReference = String(p.transactionReference || p.transactionID || '').trim().toUpperCase();
  const transactionAmountRaw = String(p.transactionAmount ?? '').trim();
  const amountNum = normalizeKcbAmount(transactionAmountRaw);
  const currency = String(p.currency || 'KES').trim().toUpperCase();

  if (!transactionReference) {
    throw new Error('Missing transactionReference in KCB BUNI IPN payload.');
  }
  if (!transactionAmountRaw || Number.isNaN(amountNum)) {
    throw new Error('Invalid transactionAmount in KCB BUNI IPN payload.');
  }

  return {
    transactionReference,
    requestId: p.requestId ? String(p.requestId).trim() : null,
    channelCode: p.channelCode ? String(p.channelCode).trim() : null,
    timestamp: p.timestamp ? String(p.timestamp).trim() : null,
    transactionAmountRaw,
    amountKes: Math.round(amountNum),
    currency,
    customerReference: p.customerReference ? String(p.customerReference).trim() : null,
    customerName: p.customerName ? String(p.customerName).trim() : null,
    customerMobileNumber: p.customerMobileNumber ? String(p.customerMobileNumber).trim() : null,
    narration: p.narration ? String(p.narration).trim() : null,
    creditAccountIdentifier: p.creditAccountIdentifier
      ? String(p.creditAccountIdentifier).trim()
      : null,
    organizationShortCode: p.organizationShortCode ? String(p.organizationShortCode).trim() : null,
    tillNumber: p.tillNumber ? String(p.tillNumber).trim() : null,
  };
}

export function verifyKcbBuniSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  publicKeyPem: string
): boolean {
  if (!signatureHeader || !publicKeyPem.trim()) return false;
  try {
    const sigBuffer = Buffer.from(signatureHeader.trim(), 'base64');
    if (sigBuffer.length === 0) return false;
    const bodyBuffer = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
    return crypto.verify('RSA-SHA256', bodyBuffer, publicKeyPem, sigBuffer);
  } catch {
    return false;
  }
}
