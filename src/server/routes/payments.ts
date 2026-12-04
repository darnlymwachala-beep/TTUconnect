import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  conversations,
  matches,
  participantMessageCounters,
  paymentEntitlements,
  paymentTransactions,
} from '../../db/schema.ts';
import {
  FREE_MESSAGE_QUOTA,
  hashNormalizedPhone,
  maskPhoneNumber,
  normalizeKenyanPhone,
  normalizeReceiptCode,
  orderUserPair,
  parseDarajaCallback,
  parseKcbBuniIpnPayload,
  UNLOCK_FEE_KES,
} from '../domain.ts';
import { AuthRequest, requireAuth, requireVerifiedStudent } from '../middleware.ts';
import {
  getMpesaConfig,
  initiateStkPushRequest,
  processMpesaCallback,
} from '../mpesa.ts';
import {
  getKcbConfig,
  processKcbBuniIpnNotification,
  tryReconcileReceiptWithExistingKcbIpn,
} from '../kcb.ts';
import { createRateLimiter } from '../rateLimit.ts';
import { logAudit } from '../audit.ts';

const router = Router();

const paymentLimiter = createRateLimiter({
  name: 'payments',
  windowMs: 5 * 60 * 1000,
  maxRequests: 20,
  keyGenerator: (req) => String((req as AuthRequest).currentUser?.id || req.ip),
});

router.get('/config-status', requireAuth, async (_req, res) => {
  const mpesaCfg = getMpesaConfig();
  const kcbCfg = getKcbConfig();

  // Do NOT expose paybill or account number until a conversation exhausts its 5 free messages
  return res.json({
    environment: kcbCfg.env,
    kcbEnv: kcbCfg.env,
    accountConfigured: kcbCfg.isAccountConfigured,
    ipnPublicKeyConfigured: kcbCfg.hasPublicKey,
    liveKcbIpnActive: kcbCfg.liveKcbIpnActive,
    mode: kcbCfg.liveKcbIpnActive
      ? 'production_kcb_ipn'
      : kcbCfg.env === 'production'
        ? 'production_unconfigured'
        : 'sandbox_kcb_ipn',
    unlockFeeKes: UNLOCK_FEE_KES,
    livePaymentsActive:
      kcbCfg.liveKcbIpnActive ||
      (mpesaCfg.env === 'production' &&
        mpesaCfg.hasDarajaCredentials &&
        Boolean(mpesaCfg.callbackUrl)),
  });
});

// Initiate a KCB M-Pesa Paybill 522522 payment instruction & unique reconciliation reference
router.post(
  '/kcb/initiate',
  requireAuth,
  requireVerifiedStudent,
  paymentLimiter,
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        conversationId: z.coerce.number().int().positive(),
        phoneNumber: z.string().min(9).max(16).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Valid conversation ID is required.' });
      }

      const myId = req.currentUser!.id;
      const { conversationId, phoneNumber } = parsed.data;
      const kcbCfg = getKcbConfig();

      const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);

      if (!conv || (conv.userLowId !== myId && conv.userHighId !== myId)) {
        return res.status(403).json({ error: 'Conversation not accessible.' });
      }

      const [matchRow] = await db
        .select()
        .from(matches)
        .where(eq(matches.id, conv.matchId))
        .limit(1);

      if (!matchRow || matchRow.status !== 'active') {
        return res.status(403).json({ error: 'Match must be active before unlocking chat.' });
      }

      const [userLowId, userHighId] = orderUserPair(conv.userLowId, conv.userHighId);

      const [entitlement] = await db
        .select()
        .from(paymentEntitlements)
        .where(
          and(
            eq(paymentEntitlements.userLowId, userLowId),
            eq(paymentEntitlements.userHighId, userHighId)
          )
        )
        .limit(1);

      const [myCounter] = await db
        .select()
        .from(participantMessageCounters)
        .where(
          and(
            eq(participantMessageCounters.conversationId, conv.id),
            eq(participantMessageCounters.userId, myId)
          )
        )
        .limit(1);

      const isLowUser = myId === userLowId;
      const myHasPaid = Boolean(
        myCounter?.hasPaid ||
          (isLowUser ? entitlement?.userLowPaid : entitlement?.userHighPaid) ||
          entitlement?.isFullyUnlocked
      );

      if (myHasPaid) {
        return res.status(409).json({
          error: 'Your account has already permanently unlocked unlimited messaging in this conversation.',
        });
      }

      const usedFree = myCounter?.outgoingCount ?? 0;
      const quotaLimit = myCounter?.freeQuotaLimit ?? conv.freeQuotaLimit ?? FREE_MESSAGE_QUOTA;
      if (usedFree < quotaLimit) {
        return res.status(403).json({
          error: `You still have ${quotaLimit - usedFree} free message(s) left in this conversation. Payment instructions are shown only once you use all 5 of your free messages.`,
        });
      }

      let normalizedPhone: string | null = null;
      let maskedPhone = 'Pending';
      let phoneHash: string | null = null;
      if (phoneNumber && phoneNumber.trim() !== '') {
        normalizedPhone = normalizeKenyanPhone(phoneNumber);
        maskedPhone = maskPhoneNumber(normalizedPhone);
        phoneHash = hashNormalizedPhone(normalizedPhone);
      }

      const [existingPending] = await db
        .select()
        .from(paymentTransactions)
        .where(
          and(
            eq(paymentTransactions.userId, myId),
            eq(paymentTransactions.conversationId, conversationId),
            eq(paymentTransactions.provider, 'kcb_buni_ipn'),
            eq(paymentTransactions.status, 'pending')
          )
        )
        .orderBy(desc(paymentTransactions.createdAt))
        .limit(1);

      if (
        existingPending &&
        Date.now() - new Date(existingPending.createdAt).getTime() < 30 * 60 * 1000
      ) {
        let txOut = existingPending;
        if (phoneHash && existingPending.payerPhone !== phoneHash) {
          const [updated] = await db
            .update(paymentTransactions)
            .set({
              payerPhone: phoneHash,
              phoneNumberMasked: maskedPhone,
              updatedAt: new Date(),
            })
            .where(eq(paymentTransactions.id, existingPending.id))
            .returning();
          txOut = updated;
        }
        return res.status(200).json({
          transaction: {
            id: txOut.id,
            reference: txOut.reference,
            paybillNumber: txOut.paybillNumber,
            accountNumber: kcbCfg.accountNumber || null,
            amountKes: txOut.amountKes,
            submittedReceiptCode: txOut.submittedReceiptCode,
            phoneNumberMasked: txOut.phoneNumberMasked,
            environment: txOut.environment,
            status: txOut.status,
          },
          paybill: kcbCfg.paybill,
          accountNumber: kcbCfg.accountNumber || null,
          accountConfigured: kcbCfg.isAccountConfigured,
          amountKes: UNLOCK_FEE_KES,
          kcbEnv: kcbCfg.env,
          liveKcbIpnActive: kcbCfg.liveKcbIpnActive,
        });
      }

      const reference = `TTU-C${conv.id}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const [createdTx] = await db
        .insert(paymentTransactions)
        .values({
          reference,
          provider: 'kcb_buni_ipn',
          paybillNumber: kcbCfg.paybill,
          accountNumber: kcbCfg.accountNumber || null,
          payerPhone: phoneHash,
          userId: myId,
          matchId: conv.matchId,
          conversationId: conv.id,
          userLowId,
          userHighId,
          amountKes: UNLOCK_FEE_KES,
          phoneNumberMasked: maskedPhone,
          environment: kcbCfg.env,
          status: 'pending',
        })
        .returning();

      await logAudit({
        actorUserId: myId,
        action: 'payment.kcb_initiated',
        targetType: 'payment_transaction',
        targetId: createdTx.id,
        metadata: {
          reference,
          paybill: kcbCfg.paybill,
          environment: kcbCfg.env,
        },
        req,
      });

      return res.status(201).json({
        transaction: {
          id: createdTx.id,
          reference: createdTx.reference,
          paybillNumber: createdTx.paybillNumber,
          accountNumber: kcbCfg.accountNumber || null,
          amountKes: createdTx.amountKes,
          submittedReceiptCode: createdTx.submittedReceiptCode,
          phoneNumberMasked: createdTx.phoneNumberMasked,
          environment: createdTx.environment,
          status: createdTx.status,
        },
        paybill: kcbCfg.paybill,
        accountNumber: kcbCfg.accountNumber || null,
        accountConfigured: kcbCfg.isAccountConfigured,
        amountKes: UNLOCK_FEE_KES,
        kcbEnv: kcbCfg.env,
        liveKcbIpnActive: kcbCfg.liveKcbIpnActive,
      });
    } catch (err: any) {
      console.error('KCB initiate error:', err);
      return res
        .status(400)
        .json({ error: err.message || 'Unable to prepare KCB M-Pesa payment instructions.' });
    }
  }
);

// Submit M-Pesa transaction confirmation code & payer phone for KCB BUNI IPN reconciliation.
// NEVER unlocks chat from user input alone — only unlocks if a verified KCB BUNI IPN event matches!
router.post(
  '/kcb/submit-receipt',
  requireAuth,
  requireVerifiedStudent,
  paymentLimiter,
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        conversationId: z.coerce.number().int().positive(),
        receiptCode: z.string().min(6).max(24),
        phoneNumber: z.string().min(9).max(16).optional().or(z.literal('')),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Valid conversation ID and M-Pesa transaction confirmation code are required.',
        });
      }

      const myId = req.currentUser!.id;
      const receiptCode = normalizeReceiptCode(parsed.data.receiptCode);
      const { conversationId, phoneNumber } = parsed.data;
      const kcbCfg = getKcbConfig();

      let phoneHash: string | null = null;
      let maskedPhone: string | null = null;
      if (phoneNumber && phoneNumber.trim() !== '') {
        const normalized = normalizeKenyanPhone(phoneNumber);
        phoneHash = hashNormalizedPhone(normalized);
        maskedPhone = maskPhoneNumber(normalized);
      }

      const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);

      if (!conv || (conv.userLowId !== myId && conv.userHighId !== myId)) {
        return res.status(403).json({ error: 'Conversation not accessible.' });
      }

      const [userLowId, userHighId] = orderUserPair(conv.userLowId, conv.userHighId);
      const [entitlement] = await db
        .select()
        .from(paymentEntitlements)
        .where(
          and(
            eq(paymentEntitlements.userLowId, userLowId),
            eq(paymentEntitlements.userHighId, userHighId)
          )
        )
        .limit(1);

      const [myCounter] = await db
        .select()
        .from(participantMessageCounters)
        .where(
          and(
            eq(participantMessageCounters.conversationId, conv.id),
            eq(participantMessageCounters.userId, myId)
          )
        )
        .limit(1);

      const isLowUser = myId === userLowId;
      const myHasPaid = Boolean(
        myCounter?.hasPaid ||
          (isLowUser ? entitlement?.userLowPaid : entitlement?.userHighPaid) ||
          entitlement?.isFullyUnlocked
      );

      if (myHasPaid) {
        return res.status(409).json({
          error: 'Your account has already permanently unlocked unlimited messaging in this conversation.',
        });
      }

      const usedFree = myCounter?.outgoingCount ?? 0;
      const quotaLimit = myCounter?.freeQuotaLimit ?? conv.freeQuotaLimit ?? FREE_MESSAGE_QUOTA;
      if (usedFree < quotaLimit) {
        return res.status(403).json({
          error: `You still have ${quotaLimit - usedFree} free message(s) remaining. Complete your 5 free messages before submitting a payment code.`,
        });
      }

      // Check receipt hasn't already completed another payment
      const [alreadyUsed] = await db
        .select({ id: paymentTransactions.id })
        .from(paymentTransactions)
        .where(eq(paymentTransactions.mpesaReceiptNumber, receiptCode))
        .limit(1);

      if (alreadyUsed) {
        return res.status(409).json({
          error: 'This M-Pesa confirmation code has already been verified on another transaction.',
        });
      }

      // Locate or create pending transaction for this user & conversation
      let [pendingTx] = await db
        .select()
        .from(paymentTransactions)
        .where(
          and(
            eq(paymentTransactions.userId, myId),
            eq(paymentTransactions.conversationId, conversationId),
            eq(paymentTransactions.provider, 'kcb_buni_ipn'),
            eq(paymentTransactions.status, 'pending')
          )
        )
        .orderBy(desc(paymentTransactions.createdAt))
        .limit(1);

      if (!pendingTx) {
        const reference = `TTU-C${conv.id}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        [pendingTx] = await db
          .insert(paymentTransactions)
          .values({
            reference,
            provider: 'kcb_buni_ipn',
            paybillNumber: kcbCfg.paybill,
            accountNumber: kcbCfg.accountNumber || null,
            submittedReceiptCode: receiptCode,
            payerPhone: phoneHash,
            userId: myId,
            matchId: conv.matchId,
            conversationId: conv.id,
            userLowId,
            userHighId,
            amountKes: UNLOCK_FEE_KES,
            phoneNumberMasked: maskedPhone || 'Submitted',
            environment: kcbCfg.env,
            status: 'pending',
          })
          .returning();
      } else {
        [pendingTx] = await db
          .update(paymentTransactions)
          .set({
            submittedReceiptCode: receiptCode,
            ...(phoneHash ? { payerPhone: phoneHash, phoneNumberMasked: maskedPhone! } : {}),
            updatedAt: new Date(),
          })
          .where(eq(paymentTransactions.id, pendingTx.id))
          .returning();
      }

      await logAudit({
        actorUserId: myId,
        action: 'payment.kcb_receipt_submitted',
        targetType: 'payment_transaction',
        targetId: pendingTx.id,
        metadata: { receiptCode },
        req,
      });

      const reconcileRes = await tryReconcileReceiptWithExistingKcbIpn({
        paymentTxId: pendingTx.id,
        receiptCode,
        payerPhoneHash: phoneHash || pendingTx.payerPhone,
      });

      if ('conflict' in reconcileRes && reconcileRes.conflict) {
        return res.status(409).json({ error: reconcileRes.conflict });
      }
      if ('mismatch' in reconcileRes && reconcileRes.mismatch) {
        return res.status(400).json({ error: reconcileRes.mismatch });
      }

      if (reconcileRes.matched && reconcileRes.transaction) {
        return res.json({
          verified: true,
          unlocked: true,
          status: 'completed',
          transaction: reconcileRes.transaction,
          message:
            'KCB BUNI IPN confirmed your KSh 20 payment! Unlimited messaging is now unlocked for your account.',
        });
      }

      return res.status(202).json({
        verified: false,
        unlocked: false,
        status: 'pending',
        transaction: {
          id: pendingTx.id,
          reference: pendingTx.reference,
          submittedReceiptCode: pendingTx.submittedReceiptCode,
          paybillNumber: pendingTx.paybillNumber,
          accountNumber: pendingTx.accountNumber,
          amountKes: pendingTx.amountKes,
          status: pendingTx.status,
        },
        message:
          'Confirmation code saved. Chat remains locked until KCB BUNI IPN automatically verifies receipt of KSh 20.',
      });
    } catch (err: any) {
      console.error('Submit KCB receipt error:', err);
      return res.status(400).json({ error: err.message || 'Unable to submit confirmation code.' });
    }
  }
);

// Official KCB BUNI Instant Payment Notification (IPN) Endpoint
router.post('/kcb/ipn', async (req, res) => {
  try {
    const parsed = parseKcbBuniIpnPayload(req.body);
    const rawBody: Buffer | string =
      (req as any).rawBody || JSON.stringify(req.body);
    const signatureHeader =
      req.headers.signature?.toString() ||
      req.headers['x-kcb-signature']?.toString();

    const result = await processKcbBuniIpnNotification({
      parsed,
      rawBody,
      signatureHeader,
      rawPayload: req.body as Record<string, unknown>,
    });

    if (result.rejectedAuth) {
      return res.status(401).json({
        transactionID: parsed.transactionReference,
        statusCode: 1,
        statusMessage: result.reason,
      });
    }

    return res.status(200).json({
      transactionID: parsed.transactionReference,
      statusCode: 0,
      statusMessage: 'Notification received',
    });
  } catch (err: any) {
    console.error('KCB BUNI IPN error:', err);
    return res.status(400).json({
      transactionID: '',
      statusCode: 1,
      statusMessage: err.message || 'Invalid KCB BUNI IPN payload',
    });
  }
});

// Sandbox-only KCB BUNI IPN simulator (strictly blocked when KCB_ENV === 'production')
router.post(
  '/sandbox/simulate-kcb-ipn',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const kcbCfg = getKcbConfig();
      if (kcbCfg.env === 'production') {
        return res.status(403).json({
          error: 'Sandbox KCB IPN simulation is strictly disabled in production mode.',
        });
      }

      const schema = z.object({
        transactionId: z.coerce.number().int().positive(),
        receiptCode: z.string().min(6).max(24).optional(),
        amountKes: z.coerce.number().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Valid sandbox transaction ID is required.' });
      }

      const [txRow] = await db
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.id, parsed.data.transactionId))
        .limit(1);

      if (!txRow || txRow.userId !== req.currentUser!.id) {
        return res.status(404).json({ error: 'Pending sandbox transaction not found.' });
      }
      if (txRow.environment !== 'sandbox') {
        return res.status(403).json({ error: 'Cannot simulate non-sandbox transaction.' });
      }

      const txRef = parsed.data.receiptCode
        ? normalizeReceiptCode(parsed.data.receiptCode)
        : txRow.submittedReceiptCode ||
          `SBXKCB${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const amount = parsed.data.amountKes ?? UNLOCK_FEE_KES;

      const syntheticKcbPayload = {
        transactionReference: txRef,
        requestId: `SBX-${crypto.randomUUID()}`,
        channelCode: '202',
        timestamp: new Date().toISOString(),
        transactionAmount: amount.toFixed(2),
        currency: 'KES',
        customerReference: txRow.reference,
        customerName: 'SANDBOX TTU STUDENT',
        customerMobileNumber: '254712345678',
        balance: '20.00',
        narration: `TTU Connect Unlock ${txRow.reference}`,
        creditAccountIdentifier: kcbCfg.accountNumber || 'SANDBOX_KCB_ACCOUNT',
        organizationShortCode: kcbCfg.paybill,
        tillNumber: kcbCfg.paybill,
      };

      const parsedIpn = parseKcbBuniIpnPayload(syntheticKcbPayload);
      const result = await processKcbBuniIpnNotification({
        parsed: parsedIpn,
        rawBody: JSON.stringify(syntheticKcbPayload),
        rawPayload: syntheticKcbPayload,
        allowUnsignedSandbox: true,
      });

      await logAudit({
        actorUserId: req.currentUser!.id,
        action: 'payment.sandbox_kcb_ipn_simulated',
        targetType: 'payment_transaction',
        targetId: txRow.id,
        metadata: { txRef, matched: !result.rejectedAuth && result.matched },
        req,
      });

      return res.json({
        ok: true,
        matched: !result.rejectedAuth ? result.matched : false,
        receiptCode: txRef,
        hasPaid: !result.rejectedAuth && result.matched,
        isFullyUnlocked:
          !result.rejectedAuth &&
          result.matched &&
          Boolean('isFullyUnlocked' in result ? result.isFullyUnlocked : false),
      });
    } catch (err: any) {
      console.error('Sandbox KCB IPN simulate error:', err);
      return res.status(400).json({ error: err.message || 'Unable to simulate sandbox KCB IPN.' });
    }
  }
);

router.post(
  '/stk-push',
  requireAuth,
  requireVerifiedStudent,
  paymentLimiter,
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        conversationId: z.coerce.number().int().positive(),
        phoneNumber: z.string().min(9).max(16),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: 'Valid conversation ID and Kenyan phone number are required.' });
      }

      const myId = req.currentUser!.id;
      const { conversationId, phoneNumber } = parsed.data;

      const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);

      if (!conv || (conv.userLowId !== myId && conv.userHighId !== myId)) {
        return res.status(403).json({ error: 'Conversation not accessible.' });
      }

      const [matchRow] = await db
        .select()
        .from(matches)
        .where(eq(matches.id, conv.matchId))
        .limit(1);

      if (!matchRow || matchRow.status !== 'active') {
        return res.status(403).json({ error: 'Match must be active before initiating payment.' });
      }

      const [userLowId, userHighId] = orderUserPair(conv.userLowId, conv.userHighId);

      const [entitlement] = await db
        .select()
        .from(paymentEntitlements)
        .where(
          and(
            eq(paymentEntitlements.userLowId, userLowId),
            eq(paymentEntitlements.userHighId, userHighId)
          )
        )
        .limit(1);

      const [myCounter] = await db
        .select()
        .from(participantMessageCounters)
        .where(
          and(
            eq(participantMessageCounters.conversationId, conv.id),
            eq(participantMessageCounters.userId, myId)
          )
        )
        .limit(1);

      const isLowUser = myId === userLowId;
      const myHasPaid = Boolean(
        myCounter?.hasPaid ||
          (isLowUser ? entitlement?.userLowPaid : entitlement?.userHighPaid) ||
          entitlement?.isFullyUnlocked
      );

      if (myHasPaid) {
        return res.status(409).json({
          error: 'Your account has already permanently unlocked messaging for this conversation.',
        });
      }

      const usedFree = myCounter?.outgoingCount ?? 0;
      const quotaLimit = myCounter?.freeQuotaLimit ?? conv.freeQuotaLimit ?? FREE_MESSAGE_QUOTA;
      if (usedFree < quotaLimit) {
        return res.status(403).json({
          error: `You still have ${quotaLimit - usedFree} free message(s) remaining before unlock payment is required.`,
        });
      }

      const reference = `TTU-KES20-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

      const stkResult = await initiateStkPushRequest({
        phoneInput: phoneNumber,
        reference,
        accountReference: `TTU-${conv.matchId}`,
        transactionDesc: 'TTUConnect20',
      });

      const [createdTx] = await db
        .insert(paymentTransactions)
        .values({
          reference,
          provider: 'daraja_stk',
          paybillNumber: getKcbConfig().paybill,
          accountNumber: getKcbConfig().accountNumber || null,
          merchantRequestId: stkResult.merchantRequestId,
          checkoutRequestId: stkResult.checkoutRequestId,
          userId: myId,
          matchId: conv.matchId,
          conversationId: conv.id,
          userLowId,
          userHighId,
          amountKes: UNLOCK_FEE_KES,
          phoneNumberMasked: stkResult.msisdnMasked,
          environment: stkResult.environment,
          status: 'pending',
        })
        .returning();

      return res.status(201).json({
        transaction: createdTx,
        mode: stkResult.mode,
        message: stkResult.customerMessage,
      });
    } catch (err: any) {
      console.error('STK push error:', err);
      return res.status(400).json({ error: err.message || 'Unable to initiate M-Pesa STK Push.' });
    }
  }
);

// Asynchronous Safaricom Daraja Webhook Callback
router.post('/mpesa/callback', async (req, res) => {
  try {
    const cfg = getMpesaConfig();
    if (cfg.callbackSecret) {
      const provided =
        req.query.token?.toString() ||
        req.headers['x-mpesa-callback-secret']?.toString() ||
        '';
      if (provided !== cfg.callbackSecret) {
        return res.status(403).json({ ResultCode: 1, ResultDesc: 'Forbidden' });
      }
    }

    const parsed = parseDarajaCallback(req.body);
    const outcome = await processMpesaCallback(parsed, req.body);

    if (!outcome.found) {
      return res.status(404).json({ ResultCode: 1, ResultDesc: 'Transaction reference not found' });
    }

    return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (err) {
    console.error('M-Pesa callback processing error:', err);
    return res.status(400).json({ ResultCode: 1, ResultDesc: 'Invalid callback payload' });
  }
});

// Own payment transactions only
router.get('/my-transactions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        id: paymentTransactions.id,
        reference: paymentTransactions.reference,
        provider: paymentTransactions.provider,
        paybillNumber: paymentTransactions.paybillNumber,
        accountNumber: paymentTransactions.accountNumber,
        submittedReceiptCode: paymentTransactions.submittedReceiptCode,
        checkoutRequestId: paymentTransactions.checkoutRequestId,
        mpesaReceiptNumber: paymentTransactions.mpesaReceiptNumber,
        conversationId: paymentTransactions.conversationId,
        matchId: paymentTransactions.matchId,
        amountKes: paymentTransactions.amountKes,
        phoneNumberMasked: paymentTransactions.phoneNumberMasked,
        environment: paymentTransactions.environment,
        status: paymentTransactions.status,
        resultDesc: paymentTransactions.resultDesc,
        verifiedAt: paymentTransactions.verifiedAt,
        refundedAt: paymentTransactions.refundedAt,
        createdAt: paymentTransactions.createdAt,
      })
      .from(paymentTransactions)
      .where(eq(paymentTransactions.userId, req.currentUser!.id))
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(50);

    return res.json({ transactions: rows });
  } catch (err) {
    console.error('Fetch my transactions error:', err);
    return res.status(500).json({ error: 'Unable to load payment history.' });
  }
});

export default router;
