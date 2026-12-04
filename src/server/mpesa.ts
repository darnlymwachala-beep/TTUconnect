import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  conversations,
  notifications,
  participantMessageCounters,
  paymentEntitlements,
  paymentTransactions,
} from '../db/schema.ts';
import {
  DarajaCallbackParsed,
  maskPhoneNumber,
  normalizeKenyanPhone,
  UNLOCK_FEE_KES,
} from './domain.ts';
import { broadcastToUser, broadcastToUsers } from './ws.ts';

export type MpesaEnvironment = 'sandbox' | 'production';

export function getMpesaConfig() {
  const env: MpesaEnvironment =
    process.env.MPESA_ENV === 'production' ? 'production' : 'sandbox';
  const consumerKey = process.env.MPESA_CONSUMER_KEY?.trim() || '';
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET?.trim() || '';
  const shortcode = process.env.MPESA_SHORTCODE?.trim() || '';
  const passkey = process.env.MPESA_PASSKEY?.trim() || '';
  const callbackUrl = process.env.MPESA_CALLBACK_URL?.trim() || '';
  const callbackSecret = process.env.MPESA_CALLBACK_SECRET?.trim() || '';

  const hasDarajaCredentials = Boolean(
    consumerKey && consumerSecret && shortcode && passkey
  );

  const baseUrl =
    env === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';

  return {
    env,
    baseUrl,
    consumerKey,
    consumerSecret,
    shortcode,
    passkey,
    callbackUrl,
    callbackSecret,
    hasDarajaCredentials,
  };
}

function formatDarajaTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

async function fetchDarajaAccessToken(): Promise<string> {
  const cfg = getMpesaConfig();
  const auth = Buffer.from(`${cfg.consumerKey}:${cfg.consumerSecret}`).toString(
    'base64'
  );
  const res = await fetch(
    `${cfg.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
    {
      headers: { Authorization: `Basic ${auth}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Daraja OAuth failed with status ${res.status}`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('Daraja OAuth response missing access_token.');
  }
  return data.access_token;
}

export async function initiateStkPushRequest(params: {
  phoneInput: string;
  reference: string;
  accountReference: string;
  transactionDesc: string;
}): Promise<{
  mode: 'production_daraja' | 'sandbox_daraja' | 'sandbox_simulated';
  environment: MpesaEnvironment;
  msisdnMasked: string;
  merchantRequestId: string;
  checkoutRequestId: string;
  customerMessage: string;
}> {
  const cfg = getMpesaConfig();
  const msisdn = normalizeKenyanPhone(params.phoneInput);
  const msisdnMasked = maskPhoneNumber(msisdn);

  if (cfg.env === 'production' && (!cfg.hasDarajaCredentials || !cfg.callbackUrl)) {
    throw new Error(
      'Production M-Pesa Daraja credentials and callback URL are not configured on the server.'
    );
  }

  if (cfg.hasDarajaCredentials) {
    const accessToken = await fetchDarajaAccessToken();
    const timestamp = formatDarajaTimestamp();
    const password = Buffer.from(
      `${cfg.shortcode}${cfg.passkey}${timestamp}`
    ).toString('base64');

    const baseAppUrl = process.env.APP_URL?.replace(/\/$/, '') || '';
    const effectiveCallbackUrl =
      cfg.callbackUrl ||
      `${baseAppUrl}/api/payments/mpesa/callback${
        cfg.callbackSecret ? `?token=${encodeURIComponent(cfg.callbackSecret)}` : ''
      }`;

    const stkBody = {
      BusinessShortCode: cfg.shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: UNLOCK_FEE_KES,
      PartyA: msisdn,
      PartyB: cfg.shortcode,
      PhoneNumber: msisdn,
      CallBackURL: effectiveCallbackUrl,
      AccountReference: params.accountReference.slice(0, 12),
      TransactionDesc: params.transactionDesc.slice(0, 13),
    };

    const res = await fetch(`${cfg.baseUrl}/mpesa/stkpush/v1/processrequest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(stkBody),
    });

    const data = (await res.json()) as Record<string, any>;
    if (!res.ok || data.ResponseCode !== '0') {
      throw new Error(
        data.errorMessage ||
          data.ResponseDescription ||
          'Safaricom Daraja rejected the STK Push request.'
      );
    }

    return {
      mode: cfg.env === 'production' ? 'production_daraja' : 'sandbox_daraja',
      environment: cfg.env,
      msisdnMasked,
      merchantRequestId: String(data.MerchantRequestID),
      checkoutRequestId: String(data.CheckoutRequestID),
      customerMessage:
        String(data.CustomerMessage || 'STK Push sent to your phone.'),
    };
  }

  // Sandbox Simulation Mode (only allowed when MPESA_ENV === 'sandbox')
  const merchantRequestId = `SIM_MR_${crypto.randomBytes(6).toString('hex')}`;
  const checkoutRequestId = `ws_CO_SANDBOX_${crypto.randomBytes(8).toString('hex')}`;

  return {
    mode: 'sandbox_simulated',
    environment: 'sandbox',
    msisdnMasked,
    merchantRequestId,
    checkoutRequestId,
    customerMessage:
      'Sandbox STK Push initiated. Complete or simulate the M-Pesa PIN confirmation callback below.',
  };
}

export async function processMpesaCallback(
  parsed: DarajaCallbackParsed,
  rawPayload: Record<string, unknown>
) {
  const outcome = await db.transaction(async (tx) => {
    const [txRow] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.checkoutRequestId, parsed.checkoutRequestId))
      .limit(1);

    if (!txRow) {
      return { found: false as const };
    }

    // Idempotency guard: if already resolved, do not apply twice
    if (txRow.status !== 'pending') {
      return {
        found: true as const,
        alreadyProcessed: true as const,
        transaction: txRow,
        isFullyUnlocked: false,
      };
    }

    const now = new Date();

    if (parsed.resultCode !== 0) {
      const nextStatus = parsed.resultCode === 1032 ? 'cancelled' : 'failed';
      const [updatedTx] = await tx
        .update(paymentTransactions)
        .set({
          status: nextStatus,
          resultCode: parsed.resultCode,
          resultDesc: parsed.resultDesc,
          callbackPayload: rawPayload,
          updatedAt: now,
        })
        .where(
          and(
            eq(paymentTransactions.id, txRow.id),
            eq(paymentTransactions.status, 'pending')
          )
        )
        .returning();

      if (!updatedTx) {
        return {
          found: true as const,
          alreadyProcessed: true as const,
          transaction: txRow,
          isFullyUnlocked: false,
        };
      }

      await tx.insert(notifications).values({
        userId: txRow.userId,
        type: 'payment_failed',
        title: nextStatus === 'cancelled' ? 'M-Pesa Payment Cancelled' : 'M-Pesa Payment Failed',
        body:
          parsed.resultDesc ||
          'Your KSh 20 M-Pesa unlock payment was not completed. You can retry anytime.',
        relatedEntityId: txRow.conversationId,
      });

      return {
        found: true as const,
        alreadyProcessed: false as const,
        transaction: updatedTx,
        isFullyUnlocked: false,
        partnerId: txRow.userId === txRow.userLowId ? txRow.userHighId : txRow.userLowId,
      };
    }

    // Verify amount and receipt number strictly on success
    if (
      parsed.amountKes !== UNLOCK_FEE_KES ||
      !parsed.mpesaReceiptNumber ||
      parsed.mpesaReceiptNumber.trim() === ''
    ) {
      const [failedTx] = await tx
        .update(paymentTransactions)
        .set({
          status: 'failed',
          resultCode: parsed.resultCode,
          resultDesc: 'Verification failed: invalid amount or missing M-Pesa receipt.',
          callbackPayload: rawPayload,
          updatedAt: now,
        })
        .where(
          and(
            eq(paymentTransactions.id, txRow.id),
            eq(paymentTransactions.status, 'pending')
          )
        )
        .returning();

      await tx.insert(notifications).values({
        userId: txRow.userId,
        type: 'payment_failed',
        title: 'Payment Verification Failed',
        body: 'Received payment amount or receipt could not be verified for KSh 20.',
        relatedEntityId: txRow.conversationId,
      });

      return {
        found: true as const,
        alreadyProcessed: false as const,
        transaction: failedTx || txRow,
        isFullyUnlocked: false,
        partnerId: txRow.userId === txRow.userLowId ? txRow.userHighId : txRow.userLowId,
      };
    }

    const [updatedTx] = await tx
      .update(paymentTransactions)
      .set({
        status: 'completed',
        resultCode: 0,
        resultDesc: parsed.resultDesc || 'The service request is processed successfully.',
        mpesaReceiptNumber: parsed.mpesaReceiptNumber.trim(),
        callbackPayload: rawPayload,
        verifiedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(paymentTransactions.id, txRow.id),
          eq(paymentTransactions.status, 'pending')
        )
      )
      .returning();

    if (!updatedTx) {
      return {
        found: true as const,
        alreadyProcessed: true as const,
        transaction: txRow,
        isFullyUnlocked: false,
      };
    }

    // Mark only the paying student's message counter as paid
    const [existingCounter] = await tx
      .select()
      .from(participantMessageCounters)
      .where(
        and(
          eq(participantMessageCounters.conversationId, txRow.conversationId),
          eq(participantMessageCounters.userId, txRow.userId)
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
        conversationId: txRow.conversationId,
        userId: txRow.userId,
        outgoingCount: 5,
        freeQuotaLimit: 5,
        hasPaid: true,
        paidAt: now,
      });
    }

    // Update pair entitlement
    const [existingEnt] = await tx
      .select()
      .from(paymentEntitlements)
      .where(
        and(
          eq(paymentEntitlements.userLowId, txRow.userLowId),
          eq(paymentEntitlements.userHighId, txRow.userHighId)
        )
      )
      .limit(1);

    const isLowPayer = txRow.userId === txRow.userLowId;
    const nextLowPaid = isLowPayer ? true : Boolean(existingEnt?.userLowPaid);
    const nextHighPaid = !isLowPayer ? true : Boolean(existingEnt?.userHighPaid);
    const nextFullyUnlocked = nextLowPaid && nextHighPaid;

    if (!existingEnt) {
      await tx.insert(paymentEntitlements).values({
        userLowId: txRow.userLowId,
        userHighId: txRow.userHighId,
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
        unlockedByUserId: nextFullyUnlocked ? txRow.userId : null,
        unlockedAt: nextFullyUnlocked ? now : null,
      })
      .where(eq(conversations.id, txRow.conversationId));

    const partnerId = isLowPayer ? txRow.userHighId : txRow.userLowId;

    await tx.insert(notifications).values({
      userId: txRow.userId,
      type: 'payment_confirmed',
      title: 'KSh 20 Payment Confirmed',
      body: nextFullyUnlocked
        ? `Receipt ${updatedTx.mpesaReceiptNumber} verified. Both of you have paid and unlimited messaging is permanently unlocked!`
        : `Receipt ${updatedTx.mpesaReceiptNumber} verified. Your unlimited messaging in this conversation is now permanently unlocked!`,
      relatedEntityId: txRow.conversationId,
    });

    return {
      found: true as const,
      alreadyProcessed: false as const,
      transaction: updatedTx,
      hasPaid: true,
      isFullyUnlocked: nextFullyUnlocked,
      partnerId,
    };
  });

  if (outcome.found && !outcome.alreadyProcessed) {
    const isCompleted = outcome.transaction.status === 'completed';
    broadcastToUser(outcome.transaction.userId, 'payment:updated', {
      conversationId: outcome.transaction.conversationId,
      status: outcome.transaction.status,
      hasPaid: isCompleted,
      isFullyUnlocked: outcome.isFullyUnlocked,
    });
    broadcastToUser(outcome.transaction.userId, 'notification:new', {
      type: isCompleted ? 'payment_confirmed' : 'payment_failed',
    });

    if (isCompleted) {
      broadcastToUsers(
        [outcome.transaction.userLowId, outcome.transaction.userHighId],
        'conversation:unlocked',
        {
          conversationId: outcome.transaction.conversationId,
          paidUserId: outcome.transaction.userId,
          isFullyUnlocked: outcome.isFullyUnlocked,
        }
      );
    }
  }

  return outcome;
}
