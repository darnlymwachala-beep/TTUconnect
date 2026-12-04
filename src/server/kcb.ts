import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  conversations,
  kcbIpnEvents,
  notifications,
  participantMessageCounters,
  paymentEntitlements,
  paymentTransactions,
} from '../db/schema.ts';
import {
  hashNormalizedPhone,
  KCB_ACCOUNT_NUMBER,
  KCB_PAYBILL_NUMBER,
  KcbBuniIpnParsed,
  maskPhoneNumber,
  normalizeKenyanPhone,
  UNLOCK_FEE_KES,
  verifyKcbBuniSignature,
} from './domain.ts';
import { broadcastToUser, broadcastToUsers } from './ws.ts';

export type KcbEnvironment = 'sandbox' | 'production';

export function getKcbConfig() {
  const env: KcbEnvironment =
    process.env.KCB_ENV === 'production' ? 'production' : 'sandbox';
  const paybill = process.env.KCB_PAYBILL?.trim() || KCB_PAYBILL_NUMBER;
  const accountNumber = process.env.KCB_ACCOUNT_NUMBER?.trim() || KCB_ACCOUNT_NUMBER;
  const publicKeyPem = (process.env.KCB_BUNI_PUBLIC_KEY || '')
    .replace(/\\n/g, '\n')
    .trim();
  const consumerKey = process.env.KCB_BUNI_CONSUMER_KEY?.trim() || '';
  const consumerSecret = process.env.KCB_BUNI_CONSUMER_SECRET?.trim() || '';

  const isAccountConfigured = Boolean(accountNumber);
  const hasPublicKey = Boolean(publicKeyPem);
  const liveKcbIpnActive =
    env === 'production' && isAccountConfigured && hasPublicKey;

  return {
    env,
    paybill,
    accountNumber,
    publicKeyPem,
    consumerKey,
    consumerSecret,
    isAccountConfigured,
    hasPublicKey,
    liveKcbIpnActive,
  };
}

export async function unlockConversationFromVerifiedPayment(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    paymentTx: typeof paymentTransactions.$inferSelect;
    mpesaReceiptNumber: string;
    resultDesc: string;
    callbackPayload?: Record<string, unknown> | null;
  }
) {
  const now = new Date();
  const { paymentTx, mpesaReceiptNumber, resultDesc, callbackPayload } = params;

  const [updatedTx] = await tx
    .update(paymentTransactions)
    .set({
      status: 'completed',
      resultCode: 0,
      resultDesc,
      mpesaReceiptNumber,
      ...(callbackPayload ? { callbackPayload } : {}),
      verifiedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(paymentTransactions.id, paymentTx.id),
        eq(paymentTransactions.status, 'pending')
      )
    )
    .returning();

  if (!updatedTx) {
    return null;
  }

  // Mark only the paying student's message counter as unlocked
  const [existingCounter] = await tx
    .select()
    .from(participantMessageCounters)
    .where(
      and(
        eq(participantMessageCounters.conversationId, paymentTx.conversationId),
        eq(participantMessageCounters.userId, paymentTx.userId)
      )
    )
    .limit(1);

  if (existingCounter) {
    await tx
      .update(participantMessageCounters)
      .set({ hasPaid: true, paidAt: now })
      .where(eq(participantMessageCounters.id, existingCounter.id));
  } else {
    await tx.insert(participantMessageCounters).values({
      conversationId: paymentTx.conversationId,
      userId: paymentTx.userId,
      outgoingCount: 5,
      freeQuotaLimit: 5,
      hasPaid: true,
      paidAt: now,
    });
  }

  const [existingEnt] = await tx
    .select()
    .from(paymentEntitlements)
    .where(
      and(
        eq(paymentEntitlements.userLowId, paymentTx.userLowId),
        eq(paymentEntitlements.userHighId, paymentTx.userHighId)
      )
    )
    .limit(1);

  const isLowPayer = paymentTx.userId === paymentTx.userLowId;
  const nextLowPaid = isLowPayer ? true : Boolean(existingEnt?.userLowPaid);
  const nextHighPaid = !isLowPayer ? true : Boolean(existingEnt?.userHighPaid);
  const nextFullyUnlocked = nextLowPaid && nextHighPaid;

  if (!existingEnt) {
    await tx.insert(paymentEntitlements).values({
      userLowId: paymentTx.userLowId,
      userHighId: paymentTx.userHighId,
      userLowPaid: nextLowPaid,
      userHighPaid: nextHighPaid,
      userLowTxId: isLowPayer ? updatedTx.id : null,
      userHighTxId: !isLowPayer ? updatedTx.id : null,
      isFullyUnlocked: nextFullyUnlocked,
      unlockedAt: nextFullyUnlocked ? now : null,
      updatedAt: now,
    });
  } else {
    await tx
      .update(paymentEntitlements)
      .set({
        userLowPaid: nextLowPaid,
        userHighPaid: nextHighPaid,
        ...(isLowPayer ? { userLowTxId: updatedTx.id } : { userHighTxId: updatedTx.id }),
        isFullyUnlocked: nextFullyUnlocked,
        unlockedAt: nextFullyUnlocked ? existingEnt.unlockedAt || now : null,
        updatedAt: now,
      })
      .where(eq(paymentEntitlements.id, existingEnt.id));
  }

  await tx
    .update(conversations)
    .set({
      isPermanentlyUnlocked: nextFullyUnlocked,
      unlockedByUserId: nextFullyUnlocked ? paymentTx.userId : null,
      unlockedAt: nextFullyUnlocked ? now : null,
    })
    .where(eq(conversations.id, paymentTx.conversationId));

  const partnerId =
    paymentTx.userId === paymentTx.userLowId
      ? paymentTx.userHighId
      : paymentTx.userLowId;

  await tx.insert(notifications).values({
    userId: paymentTx.userId,
    type: 'payment_confirmed',
    title: 'KSh 20 KCB M-Pesa Payment Verified',
    body: nextFullyUnlocked
      ? `Receipt ${mpesaReceiptNumber} verified. Both of you have paid and unlimited messaging is now permanently unlocked!`
      : `Receipt ${mpesaReceiptNumber} verified. Your unlimited messaging in this conversation is now permanently unlocked!`,
    relatedEntityId: paymentTx.conversationId,
  });

  return {
    updatedTx,
    partnerId,
    isFullyUnlocked: nextFullyUnlocked,
  };
}

export async function processKcbBuniIpnNotification(params: {
  parsed: KcbBuniIpnParsed;
  rawBody: Buffer | string;
  signatureHeader?: string;
  rawPayload: Record<string, unknown>;
  allowUnsignedSandbox?: boolean;
}) {
  const cfg = getKcbConfig();
  const { parsed, rawBody, signatureHeader, rawPayload, allowUnsignedSandbox } = params;

  const signatureVerified = cfg.hasPublicKey
    ? verifyKcbBuniSignature(rawBody, signatureHeader, cfg.publicKeyPem)
    : Boolean(allowUnsignedSandbox && cfg.env === 'sandbox');

  if (cfg.env === 'production' && (!cfg.hasPublicKey || !signatureVerified)) {
    return {
      rejectedAuth: true as const,
      reason: 'Missing or invalid KCB BUNI RSA signature.',
    };
  }

  if (cfg.hasPublicKey && !signatureVerified && !allowUnsignedSandbox) {
    return {
      rejectedAuth: true as const,
      reason: 'KCB BUNI RSA signature verification failed.',
    };
  }

  let normalizedMobile: string | null = null;
  let maskedMobile: string | null = null;
  let mobileHash: string | null = null;
  if (parsed.customerMobileNumber) {
    try {
      normalizedMobile = normalizeKenyanPhone(parsed.customerMobileNumber);
      maskedMobile = maskPhoneNumber(normalizedMobile);
      mobileHash = hashNormalizedPhone(normalizedMobile);
    } catch {
      maskedMobile = parsed.customerMobileNumber.slice(0, 4) + '****';
    }
  }

  const outcome = await db.transaction(async (tx) => {
    const [existingEvent] = await tx
      .select()
      .from(kcbIpnEvents)
      .where(eq(kcbIpnEvents.transactionReference, parsed.transactionReference))
      .limit(1);

    if (existingEvent) {
      return {
        rejectedAuth: false as const,
        duplicate: true as const,
        matched: existingEvent.reconciliationStatus === 'matched',
        event: existingEvent,
      };
    }

    const accountMatchesIfConfigured =
      !cfg.accountNumber ||
      !parsed.creditAccountIdentifier ||
      parsed.creditAccountIdentifier.replace(/\s+/g, '').toUpperCase() ===
        cfg.accountNumber.replace(/\s+/g, '').toUpperCase();

    const validUnlockPayment =
      parsed.currency === 'KES' &&
      parsed.amountKes === UNLOCK_FEE_KES &&
      accountMatchesIfConfigured;

    const [insertedEvent] = await tx
      .insert(kcbIpnEvents)
      .values({
        transactionReference: parsed.transactionReference,
        requestId: parsed.requestId,
        channelCode: parsed.channelCode,
        timestamp: parsed.timestamp,
        transactionAmount: parsed.transactionAmountRaw,
        amountKes: parsed.amountKes,
        currency: parsed.currency,
        customerReference: parsed.customerReference,
        customerName: parsed.customerName,
        customerMobileNumberMasked: maskedMobile,
        customerMobileHash: mobileHash,
        narration: parsed.narration,
        creditAccountIdentifier: parsed.creditAccountIdentifier,
        organizationShortCode: parsed.organizationShortCode,
        tillNumber: parsed.tillNumber,
        signatureVerified,
        reconciliationStatus: validUnlockPayment ? 'unmatched' : 'ignored_mismatch',
        rawPayload,
      })
      .returning();

    if (!validUnlockPayment) {
      return {
        rejectedAuth: false as const,
        duplicate: false as const,
        matched: false as const,
        event: insertedEvent,
      };
    }

    // Reconcile against pending payment transactions
    const pendingList = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.status, 'pending'))
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(100);

    const custRefUpper = (parsed.customerReference || '').toUpperCase();
    const narrationUpper = (parsed.narration || '').toUpperCase();

    // Priority 1: Exact unique reference inside customerReference or narration
    let matchedTx = pendingList.find(
      (p) =>
        custRefUpper.includes(p.reference.toUpperCase()) ||
        narrationUpper.includes(p.reference.toUpperCase())
    );

    // Priority 2: User already submitted this exact transaction receipt code
    if (!matchedTx) {
      matchedTx = pendingList.find(
        (p) =>
          p.submittedReceiptCode &&
          p.submittedReceiptCode.toUpperCase() === parsed.transactionReference
      );
    }

    // Priority 3: Payer mobile number matches a single recent pending transaction for KSh 20
    if (!matchedTx && mobileHash) {
      const phoneMatches = pendingList.filter(
        (p) =>
          p.payerPhone &&
          p.payerPhone === mobileHash &&
          p.amountKes === UNLOCK_FEE_KES
      );
      if (phoneMatches.length === 1) {
        matchedTx = phoneMatches[0];
      }
    }

    if (!matchedTx) {
      return {
        rejectedAuth: false as const,
        duplicate: false as const,
        matched: false as const,
        event: insertedEvent,
      };
    }

    // Double-check this paying student hasn't already paid for this conversation
    const [payerCounter] = await tx
      .select({ hasPaid: participantMessageCounters.hasPaid })
      .from(participantMessageCounters)
      .where(
        and(
          eq(participantMessageCounters.conversationId, matchedTx.conversationId),
          eq(participantMessageCounters.userId, matchedTx.userId)
        )
      )
      .limit(1);

    const [entRow] = await tx
      .select()
      .from(paymentEntitlements)
      .where(
        and(
          eq(paymentEntitlements.userLowId, matchedTx.userLowId),
          eq(paymentEntitlements.userHighId, matchedTx.userHighId)
        )
      )
      .limit(1);

    const isLowPayer = matchedTx.userId === matchedTx.userLowId;
    const payerAlreadyPaid = Boolean(
      payerCounter?.hasPaid ||
        (isLowPayer ? entRow?.userLowPaid : entRow?.userHighPaid) ||
        entRow?.isFullyUnlocked
    );

    if (payerAlreadyPaid) {
      await tx
        .update(kcbIpnEvents)
        .set({ reconciliationStatus: 'ignored_mismatch' })
        .where(eq(kcbIpnEvents.id, insertedEvent.id));
      return {
        rejectedAuth: false as const,
        duplicate: false as const,
        matched: false as const,
        event: insertedEvent,
      };
    }

    const unlockRes = await unlockConversationFromVerifiedPayment(tx, {
      paymentTx: matchedTx,
      mpesaReceiptNumber: parsed.transactionReference,
      resultDesc: 'Verified automatically via KCB BUNI IPN.',
      callbackPayload: rawPayload,
    });

    if (!unlockRes) {
      return {
        rejectedAuth: false as const,
        duplicate: false as const,
        matched: false as const,
        event: insertedEvent,
      };
    }

    const [updatedEvent] = await tx
      .update(kcbIpnEvents)
      .set({
        reconciliationStatus: 'matched',
        reconciledTransactionId: unlockRes.updatedTx.id,
      })
      .where(eq(kcbIpnEvents.id, insertedEvent.id))
      .returning();

    return {
      rejectedAuth: false as const,
      duplicate: false as const,
      matched: true as const,
      event: updatedEvent,
      transaction: unlockRes.updatedTx,
      partnerId: unlockRes.partnerId,
      isFullyUnlocked: unlockRes.isFullyUnlocked,
    };
  });

  if (
    !outcome.rejectedAuth &&
    !outcome.duplicate &&
    outcome.matched &&
    'transaction' in outcome &&
    outcome.transaction
  ) {
    broadcastToUser(outcome.transaction.userId, 'payment:updated', {
      conversationId: outcome.transaction.conversationId,
      status: 'completed',
      hasPaid: true,
      isFullyUnlocked: Boolean(outcome.isFullyUnlocked),
    });
    broadcastToUsers(
      [outcome.transaction.userLowId, outcome.transaction.userHighId],
      'conversation:unlocked',
      {
        conversationId: outcome.transaction.conversationId,
        paidUserId: outcome.transaction.userId,
        isFullyUnlocked: Boolean(outcome.isFullyUnlocked),
      }
    );
    broadcastToUser(outcome.transaction.userId, 'notification:new', {
      type: 'payment_confirmed',
    });
  }

  return outcome;
}

export async function tryReconcileReceiptWithExistingKcbIpn(params: {
  paymentTxId: number;
  receiptCode: string;
  payerPhoneHash?: string | null;
}) {
  const { paymentTxId, receiptCode, payerPhoneHash } = params;

  const outcome = await db.transaction(async (tx) => {
    const [paymentTx] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, paymentTxId))
      .limit(1);

    if (!paymentTx || paymentTx.status !== 'pending') {
      return { matched: false as const };
    }

    // Ensure receipt has never been used to unlock another transaction
    const [usedElsewhere] = await tx
      .select({ id: paymentTransactions.id })
      .from(paymentTransactions)
      .where(eq(paymentTransactions.mpesaReceiptNumber, receiptCode))
      .limit(1);

    if (usedElsewhere) {
      return {
        matched: false as const,
        conflict: 'This M-Pesa confirmation code has already been applied.',
      };
    }

    const [ipnEvent] = await tx
      .select()
      .from(kcbIpnEvents)
      .where(
        and(
          eq(kcbIpnEvents.transactionReference, receiptCode),
          eq(kcbIpnEvents.reconciliationStatus, 'unmatched')
        )
      )
      .limit(1);

    if (!ipnEvent) {
      return { matched: false as const };
    }

    if (ipnEvent.amountKes !== UNLOCK_FEE_KES || ipnEvent.currency !== 'KES') {
      return {
        matched: false as const,
        mismatch: 'Verified KCB IPN amount or currency did not match KSh 20 KES.',
      };
    }

    if (
      ipnEvent.customerMobileHash &&
      payerPhoneHash &&
      ipnEvent.customerMobileHash !== payerPhoneHash
    ) {
      return {
        matched: false as const,
        mismatch:
          'Phone number does not match the verified KCB M-Pesa IPN notification for this receipt.',
      };
    }

    const [payerCounter] = await tx
      .select({ hasPaid: participantMessageCounters.hasPaid })
      .from(participantMessageCounters)
      .where(
        and(
          eq(participantMessageCounters.conversationId, paymentTx.conversationId),
          eq(participantMessageCounters.userId, paymentTx.userId)
        )
      )
      .limit(1);

    const [entRow] = await tx
      .select()
      .from(paymentEntitlements)
      .where(
        and(
          eq(paymentEntitlements.userLowId, paymentTx.userLowId),
          eq(paymentEntitlements.userHighId, paymentTx.userHighId)
        )
      )
      .limit(1);

    const isLowPayer = paymentTx.userId === paymentTx.userLowId;
    const payerAlreadyPaid = Boolean(
      payerCounter?.hasPaid ||
        (isLowPayer ? entRow?.userLowPaid : entRow?.userHighPaid) ||
        entRow?.isFullyUnlocked
    );

    if (payerAlreadyPaid) {
      return {
        matched: false as const,
        conflict: 'Your account has already unlocked messaging for this conversation.',
      };
    }

    const unlockRes = await unlockConversationFromVerifiedPayment(tx, {
      paymentTx,
      mpesaReceiptNumber: receiptCode,
      resultDesc: 'Matched submitted receipt with verified KCB BUNI IPN event.',
      callbackPayload: (ipnEvent.rawPayload as Record<string, unknown>) || undefined,
    });

    if (!unlockRes) {
      return { matched: false as const };
    }

    await tx
      .update(kcbIpnEvents)
      .set({
        reconciliationStatus: 'matched',
        reconciledTransactionId: unlockRes.updatedTx.id,
      })
      .where(eq(kcbIpnEvents.id, ipnEvent.id));

    return {
      matched: true as const,
      transaction: unlockRes.updatedTx,
      partnerId: unlockRes.partnerId,
      isFullyUnlocked: unlockRes.isFullyUnlocked,
    };
  });

  if (outcome.matched && outcome.transaction) {
    broadcastToUser(outcome.transaction.userId, 'payment:updated', {
      conversationId: outcome.transaction.conversationId,
      status: 'completed',
      hasPaid: true,
      isFullyUnlocked: Boolean(outcome.isFullyUnlocked),
    });
    broadcastToUsers(
      [outcome.transaction.userLowId, outcome.transaction.userHighId],
      'conversation:unlocked',
      {
        conversationId: outcome.transaction.conversationId,
        paidUserId: outcome.transaction.userId,
        isFullyUnlocked: Boolean(outcome.isFullyUnlocked),
      }
    );
    broadcastToUser(outcome.transaction.userId, 'notification:new', {
      type: 'payment_confirmed',
    });
  }

  return outcome;
}
