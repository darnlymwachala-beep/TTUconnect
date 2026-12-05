import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  generateSessionToken,
  hashPassword,
  verifyPassword,
  verifySignedSessionFormat,
} from '../src/server/crypto.ts';
import {
  calculateAge,
  checkRegistrationCompleteness,
  evaluateCallPermission,
  evaluateMessagingPermission,
  FREE_MESSAGE_QUOTA,
  isAdult18Plus,
  maskPhoneNumber,
  normalizeKenyanPhone,
  normalizeReceiptCode,
  orderUserPair,
  parseDarajaCallback,
  parseKcbBuniIpnPayload,
  validateProfilePhotos,
  validateSafeAudioDataUrl,
  validateSafeImageUrl,
  validateSafeVideoDataUrl,
  validateTtuMembership,
  verifyKcbBuniSignature,
} from '../src/server/domain.ts';
import { buildIceServersConfig } from '../src/server/routes/calls.ts';
import { getKcbConfig } from '../src/server/kcb.ts';
import { extractCookieValue } from '../src/server/ws.ts';

// Minimal valid 1x1 PNG header + data in base64 (starts with 0x89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// Minimal valid JPEG SOI header in base64 (starts with 0xFF 0xD8 0xFF)
const VALID_JPEG_DATA_URI = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/';

describe('TTU Connect Authentication, Age & Photo Gallery Rules', () => {
  it('hashes and verifies passwords with scrypt timing-safe comparison', () => {
    const hash = hashPassword('TtuCampus#2026');
    expect(hash).toContain(':');
    expect(verifyPassword('TtuCampus#2026', hash)).toBe(true);
    expect(verifyPassword('WrongPassword', hash)).toBe(false);
  });

  it('generates and validates signed session tokens', () => {
    const token = generateSessionToken();
    expect(verifySignedSessionFormat(token)).toBe(true);
    expect(verifySignedSessionFormat(`${token}tampered`)).toBe(false);
    expect(
      extractCookieValue(`foo=bar; ttu_session=${encodeURIComponent(token)}; other=1`, 'ttu_session')
    ).toBe(token);
    expect(extractCookieValue(undefined, 'ttu_session')).toBe('');
  });

  it('enforces 18+ adult age restriction accurately', () => {
    const ref = new Date('2026-12-01T00:00:00Z');
    expect(calculateAge('2008-11-30', ref)).toBe(18);
    expect(isAdult18Plus('2008-11-30', ref)).toBe(true);
    expect(isAdult18Plus('2009-01-15', ref)).toBe(false);
    expect(isAdult18Plus('not-a-date', ref)).toBe(false);
  });

  it('validates image magic bytes and rejects unsafe or spoofed image URIs', () => {
    expect(validateSafeImageUrl('javascript:alert(1)')).toBe(false);
    expect(validateSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    // Spoofed PNG header claiming to be JPEG
    expect(validateSafeImageUrl('data:image/jpeg;base64,iVBORw0KGgoAAAANSUhEUgAAAAE=')).toBe(false);
    expect(validateSafeImageUrl(VALID_PNG_DATA_URI)).toBe(true);
    expect(validateSafeImageUrl(VALID_JPEG_DATA_URI)).toBe(true);
    expect(validateSafeImageUrl('/src/assets/images/student_avatar_amara_1796273446422.jpg')).toBe(true);
    expect(validateSafeImageUrl('/api/media/med_abc123456789.jpg')).toBe(true);
    expect(validateSafeImageUrl('/api/media/med_abc123456789.webp')).toBe(true);
    expect(validateSafeImageUrl('/api/media/../secret.jpg')).toBe(false);
    expect(validateSafeImageUrl('/api/media/bad.svg')).toBe(false);
  });

  it('enforces 1 to 5 profile photographs and never allows an empty gallery', () => {
    expect(validateProfilePhotos([]).valid).toBe(false);
    expect(validateProfilePhotos([VALID_PNG_DATA_URI]).valid).toBe(true);
    const sixPhotos = [1, 2, 3, 4, 5, 6].map(
      (n) => `/src/assets/images/photo_${n}.jpg`
    );
    expect(validateProfilePhotos(sixPhotos).valid).toBe(false);
  });

  it('auto-approves only when all mandatory registration fields and >=1 photo are complete', () => {
    const complete = checkRegistrationCompleteness({
      fullName: 'Amara Muthoni',
      university: 'Taita Taveta University',
      registrationNumber: 'TU01-SC211-0123/2024',
      schoolOrFaculty: 'School of Science & Informatics',
      dateOfBirth: '2004-06-15',
      gender: 'Woman',
      course: 'BSc. Computer Science',
      yearOfStudy: 3,
      location: 'Voi Campus, Taita Taveta',
      bio: 'Passionate about software engineering and Taita hills hiking.',
      photos: [VALID_JPEG_DATA_URI],
    });
    expect(complete.complete).toBe(true);
    expect(complete.missingFields).toEqual([]);

    const incomplete = checkRegistrationCompleteness({
      fullName: 'Brian K.',
      university: 'Taita Taveta University',
      registrationNumber: 'TU01-SC211-0456/2024',
      schoolOrFaculty: 'School of Mines & Engineering',
      dateOfBirth: '2004-06-15',
      gender: 'Man',
      course: 'BSc. Mining',
      yearOfStudy: 2,
      location: 'Voi Campus',
      bio: 'Mining engineering student.',
      photos: [],
    });
    expect(incomplete.complete).toBe(false);
    expect(incomplete.missingFields).toContain('profilePhotograph');
  });

  it('enforces TTU-only university, admission formats, and optional institutional email domains', () => {
    const tuFormat = validateTtuMembership({
      university: 'Taita Taveta University',
      registrationNumber: ' tu01-sc211-0123/2023 ',
      institutionalEmail: 'amara@students.ttu.ac.ke',
    });
    expect(tuFormat.valid).toBe(true);
    expect(tuFormat.normalizedUniversity).toBe('Taita Taveta University');
    expect(tuFormat.normalizedRegNumber).toBe('TU01-SC211-0123/2023');

    const beFormat = validateTtuMembership({
      university: 'TTU',
      registrationNumber: 'BE212-1797/2026',
      institutionalEmail: 'staff@ttu.ac.ke',
    });
    expect(beFormat.valid).toBe(true);
    expect(beFormat.normalizedUniversity).toBe('Taita Taveta University');

    expect(
      validateTtuMembership({
        university: 'University of Nairobi',
        registrationNumber: 'TU01-SC211-0123/2023',
      }).valid
    ).toBe(false);

    expect(
      validateTtuMembership({
        university: 'Taita Taveta University',
        registrationNumber: '12345',
      }).valid
    ).toBe(false);

    expect(
      validateTtuMembership({
        university: 'Taita Taveta University',
        registrationNumber: 'TU01-SC211-0123/2023',
        institutionalEmail: 'student@gmail.com',
      }).valid
    ).toBe(false);
  });
});

describe('TTU Connect Matching & Canonical Pair Entitlements', () => {
  it('orders user pairs consistently and blocks self-matching', () => {
    expect(orderUserPair(42, 7)).toEqual([7, 42]);
    expect(orderUserPair(7, 42)).toEqual([7, 42]);
    expect(() => orderUserPair(9, 9)).toThrow();
  });
});

describe('TTU Connect Messaging Quota (5 Free/Student & Per-Student KSh 20 Unlock)', () => {
  it('allows up to 5 free messages per student before requiring unlock payment', () => {
    const fourthMsg = evaluateMessagingPermission({
      isMatchedActive: true,
      isBlocked: false,
      myOutgoingCount: 4,
      freeQuotaLimit: FREE_MESSAGE_QUOTA,
      myHasPaid: false,
      partnerHasPaid: false,
    });
    expect(fourthMsg.allowed).toBe(true);
    expect(fourthMsg.remainingFreeMessages).toBe(1);
    expect(fourthMsg.requiresPayment).toBe(false);

    const fifthUsed = evaluateMessagingPermission({
      isMatchedActive: true,
      isBlocked: false,
      myOutgoingCount: 5,
      freeQuotaLimit: FREE_MESSAGE_QUOTA,
      myHasPaid: false,
      partnerHasPaid: false,
    });
    expect(fifthUsed.allowed).toBe(false);
    expect(fifthUsed.requiresPayment).toBe(true);
    expect(fifthUsed.remainingFreeMessages).toBe(0);
  });

  it('unlocks unlimited messaging only for the student who completed verified payment', () => {
    const payerState = evaluateMessagingPermission({
      isMatchedActive: true,
      isBlocked: false,
      myOutgoingCount: 5,
      freeQuotaLimit: FREE_MESSAGE_QUOTA,
      myHasPaid: true,
      partnerHasPaid: false,
    });
    expect(payerState.allowed).toBe(true);
    expect(payerState.requiresPayment).toBe(false);
    expect(payerState.waitingForPartnerPayment).toBe(true);

    const unpaidPartnerState = evaluateMessagingPermission({
      isMatchedActive: true,
      isBlocked: false,
      myOutgoingCount: 5,
      freeQuotaLimit: FREE_MESSAGE_QUOTA,
      myHasPaid: false,
      partnerHasPaid: true,
    });
    expect(unpaidPartnerState.allowed).toBe(false);
    expect(unpaidPartnerState.requiresPayment).toBe(true);
  });

  it('blocks messaging whenever a block is active or match is disconnected', () => {
    expect(
      evaluateMessagingPermission({
        isMatchedActive: true,
        isBlocked: true,
        myOutgoingCount: 0,
        freeQuotaLimit: 5,
        myHasPaid: true,
      }).allowed
    ).toBe(false);

    expect(
      evaluateMessagingPermission({
        isMatchedActive: false,
        isBlocked: false,
        myOutgoingCount: 0,
        freeQuotaLimit: 5,
        myHasPaid: true,
      }).allowed
    ).toBe(false);
  });
});

describe('TTU Connect KCB BUNI IPN & M-Pesa Helpers', () => {
  it('normalizes and masks Kenyan mobile numbers and receipt codes', () => {
    expect(normalizeKenyanPhone('0712345678')).toBe('254712345678');
    expect(normalizeKenyanPhone('+254712345678')).toBe('254712345678');
    expect(maskPhoneNumber('254712345678')).toBe('25471****678');
    expect(normalizeReceiptCode(' sjk8x2910z ')).toBe('SJK8X2910Z');
    expect(() => normalizeReceiptCode('bad!')).toThrow();
  });

  it('parses official KCB BUNI IPN payloads and validates RSA-SHA256 signatures', () => {
    const payload = {
      transactionReference: 'SJK8X2910Z',
      requestId: 'req-123',
      channelCode: '202',
      timestamp: '2026-12-02T12:00:00Z',
      transactionAmount: '20.00',
      currency: 'KES',
      customerReference: 'TTU-C15-AB12CD',
      customerName: 'AMARA MUTHONI',
      customerMobileNumber: '254712345678',
      narration: 'Unlock Chat TTU-C15-AB12CD',
      creditAccountIdentifier: '1234567890',
      organizationShortCode: '522522',
    };

    const parsed = parseKcbBuniIpnPayload(payload);
    expect(parsed.transactionReference).toBe('SJK8X2910Z');
    expect(parsed.amountKes).toBe(20);
    expect(parsed.currency).toBe('KES');
    expect(parsed.customerReference).toBe('TTU-C15-AB12CD');

    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const rawBody = JSON.stringify(payload);
    const sig = crypto
      .sign('RSA-SHA256', Buffer.from(rawBody, 'utf8'), privateKey)
      .toString('base64');

    expect(verifyKcbBuniSignature(rawBody, sig, publicKey)).toBe(true);
    expect(verifyKcbBuniSignature(rawBody + ' ', sig, publicKey)).toBe(false);
    expect(verifyKcbBuniSignature(rawBody, undefined, publicKey)).toBe(false);
  });

  it('parses Daraja STK Push callbacks safely', () => {
    const ok = parseDarajaCallback({
      Body: {
        stkCallback: {
          MerchantRequestID: 'MR-1',
          CheckoutRequestID: 'ws_CO_123',
          ResultCode: 0,
          ResultDesc: 'Success',
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 20 },
              { Name: 'MpesaReceiptNumber', Value: 'QWE123RTY' },
              { Name: 'PhoneNumber', Value: '254712345678' },
            ],
          },
        },
      },
    });
    expect(ok.resultCode).toBe(0);
    expect(ok.amountKes).toBe(20);
    expect(ok.mpesaReceiptNumber).toBe('QWE123RTY');
  });

  it('validates voice note audio magic bytes and rejects spoofed or unsafe payloads', () => {
    // EBML WebM header: 1A 45 DF A3
    const validWebm = `data:audio/webm;codecs=opus;base64,${Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]).toString('base64')}`;
    // OggS header
    const validOgg = `data:audio/ogg;base64,${Buffer.from('OggS\x00\x02').toString('base64')}`;
    // Spoofed text claiming to be audio/webm
    const spoofed = `data:audio/webm;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;

    expect(validateSafeAudioDataUrl(validWebm)).toBe(true);
    expect(validateSafeAudioDataUrl(validOgg)).toBe(true);
    expect(validateSafeAudioDataUrl(spoofed)).toBe(false);
    expect(validateSafeAudioDataUrl('javascript:alert(1)')).toBe(false);
  });

  it('validates story/post video magic bytes and rejects spoofed or unsafe payloads', () => {
    const validMp4 = `data:video/mp4;base64,${Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]).toString('base64')}`;
    const validWebm = `data:video/webm;base64,${Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42]).toString('base64')}`;
    const spoofed = `data:video/mp4;base64,${Buffer.from('<html>not-video</html>').toString('base64')}`;

    expect(validateSafeVideoDataUrl(validMp4)).toBe(true);
    expect(validateSafeVideoDataUrl(validWebm)).toBe(true);
    expect(validateSafeVideoDataUrl(spoofed)).toBe(false);
    expect(validateSafeVideoDataUrl('data:text/html;base64,PGh0bWw+')).toBe(false);
  });
});

describe('TTU Connect Voice & Video Call Privacy & ICE Server Config', () => {
  it('enforces call privacy preferences, blocks, active match, and active status', () => {
    expect(
      evaluateCallPermission({
        isMatchedActive: true,
        isBlocked: false,
        callerActive: true,
        calleeActive: true,
        isConversationFullyUnlocked: false,
        calleeAllowCallsFrom: 'everyone_matched',
      }).allowed
    ).toBe(true);

    expect(
      evaluateCallPermission({
        isMatchedActive: true,
        isBlocked: false,
        callerActive: true,
        calleeActive: true,
        isConversationFullyUnlocked: false,
        calleeAllowCallsFrom: 'unlocked_only',
      }).allowed
    ).toBe(false);

    expect(
      evaluateCallPermission({
        isMatchedActive: true,
        isBlocked: false,
        callerActive: true,
        calleeActive: true,
        isConversationFullyUnlocked: true,
        calleeAllowCallsFrom: 'unlocked_only',
      }).allowed
    ).toBe(true);

    expect(
      evaluateCallPermission({
        isMatchedActive: true,
        isBlocked: false,
        callerActive: true,
        calleeActive: true,
        isConversationFullyUnlocked: true,
        calleeAllowCallsFrom: 'nobody',
      }).allowed
    ).toBe(false);

    expect(
      evaluateCallPermission({
        isMatchedActive: true,
        isBlocked: true,
        callerActive: true,
        calleeActive: true,
        isConversationFullyUnlocked: true,
        calleeAllowCallsFrom: 'everyone_matched',
      }).allowed
    ).toBe(false);

    expect(
      evaluateCallPermission({
        isMatchedActive: false,
        isBlocked: false,
        callerActive: true,
        calleeActive: true,
        isConversationFullyUnlocked: true,
        calleeAllowCallsFrom: 'everyone_matched',
      }).allowed
    ).toBe(false);
  });

  it('builds Google STUN servers by default and signs ephemeral TURN REST credentials when configured', () => {
    const prevUrl = process.env.TURN_URL;
    const prevSecret = process.env.TURN_SECRET;
    try {
      delete process.env.TURN_URL;
      delete process.env.TURN_SECRET;
      const defaultServers = buildIceServersConfig();
      expect(defaultServers.length).toBeGreaterThanOrEqual(2);
      expect(String(defaultServers[0].urls)).toContain('stun:');

      process.env.TURN_URL = 'turn:turn.ttuconnect.test:3478,turns:turn.ttuconnect.test:5349';
      process.env.TURN_SECRET = 'test-ephemeral-secret';
      const withTurn = buildIceServersConfig();
      const turnEntry = withTurn.find((s) => Array.isArray(s.urls));
      expect(turnEntry).toBeDefined();
      expect(turnEntry?.username).toContain(':ttu_call');
      expect(typeof turnEntry?.credential).toBe('string');
      expect(turnEntry?.credential).not.toBe('test-ephemeral-secret');
    } finally {
      if (prevUrl !== undefined) process.env.TURN_URL = prevUrl;
      else delete process.env.TURN_URL;
      if (prevSecret !== undefined) process.env.TURN_SECRET = prevSecret;
      else delete process.env.TURN_SECRET;
    }
  });

  it('defaults KCB collection config to Paybill 522522 and Account 1356332528 and supports overrides', () => {
    const prevPaybill = process.env.KCB_PAYBILL_NUMBER;
    const prevAccount = process.env.KCB_ACCOUNT_NUMBER;
    try {
      delete process.env.KCB_PAYBILL_NUMBER;
      delete process.env.KCB_ACCOUNT_NUMBER;
      const defaults = getKcbConfig();
      expect(defaults.paybill).toBe('522522');
      expect(defaults.accountNumber).toBe('1356332528');
      expect(defaults.isAccountConfigured).toBe(true);

      process.env.KCB_PAYBILL_NUMBER = '522522';
      process.env.KCB_ACCOUNT_NUMBER = '9988776655';
      const custom = getKcbConfig();
      expect(custom.paybill).toBe('522522');
      expect(custom.accountNumber).toBe('9988776655');
    } finally {
      if (prevPaybill !== undefined) process.env.KCB_PAYBILL_NUMBER = prevPaybill;
      else delete process.env.KCB_PAYBILL_NUMBER;
      if (prevAccount !== undefined) process.env.KCB_ACCOUNT_NUMBER = prevAccount;
      else delete process.env.KCB_ACCOUNT_NUMBER;
    }
  });
});

