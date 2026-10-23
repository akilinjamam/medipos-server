import { Tenant, TenantDoc } from '../tenants/tenant.model';
import { Payment, PaymentDoc } from './payment.model';
import { User } from '../users/user.model';
import { PLAN_FEATURES, Plan, PlanFeatures } from '../../config/planFeatures';
import { withTenant } from '../../db/tenantScope.plugin';
import { env, isProd } from '../../config/env';
import { ApiError } from '../../utils/ApiError';
import { logger } from '../../utils/logger';
import {
  ChangePlanInput,
  CreateUpgradeRequestInput,
  InitiatePaymentInput,
  WebhookInput,
} from './subscription.validation';
import { UpgradeRequest, UpgradeRequestDoc } from './upgradeRequest.model';
import { PLAN_PRICES, USER_LIMIT } from './subscription.config';
import { sslcommerzGateway } from './sslcommerz.gateway';
import { smsGateway } from '../notifications/sms.gateway';
import { cacheDel, tenantCacheKey } from '../../utils/cache';

function branchLimitFor(plan: Plan): number {
  const branches = PLAN_FEATURES[plan].branches;
  return Number.isFinite(branches) ? branches : 9999;
}

/** One billing cycle from now — used by webhook activation and dev plan changes. */
function nextMonthlyExpiry(): Date {
  const expiresAt = new Date();
  expiresAt.setMonth(expiresAt.getMonth() + 1);
  return expiresAt;
}

export interface SubscriptionView {
  plan: Plan;
  subscriptionStatus: TenantDoc['subscriptionStatus'];
  subscriptionExpiresAt?: Date;
  branchLimit: number;
  userLimit: number;
  features: PlanFeatures;
}

function toView(tenant: TenantDoc): SubscriptionView {
  return {
    plan: tenant.plan,
    subscriptionStatus: tenant.subscriptionStatus,
    subscriptionExpiresAt: tenant.subscriptionExpiresAt,
    branchLimit: tenant.branchLimit,
    userLimit: tenant.userLimit,
    features: PLAN_FEATURES[tenant.plan],
  };
}

/** Best-effort payment audit row — a failed write must never fail the IPN. */
async function recordPayment(
  fields: Pick<PaymentDoc, 'status'> &
    Partial<Pick<PaymentDoc, 'valId' | 'plan' | 'amount' | 'reason'>> & {
      tenantId: string;
      tranId: string;
    },
): Promise<void> {
  try {
    await Payment.create(fields);
  } catch (err) {
    logger.error(`Failed to record payment ${fields.tranId}: ${(err as Error).message}`);
  }
}

/**
 * Apply a plan to a tenant, realigning all derived limits from the maps.
 * Exported for the platform admin module — reuse this (never a raw Tenant
 * update) so limits stay aligned and the subscription-enforcement cache is
 * cleared, making plan/status changes take effect immediately.
 */
export async function applyPlan(
  tenantId: string,
  plan: Plan,
  patch: Partial<Pick<TenantDoc, 'subscriptionStatus' | 'subscriptionExpiresAt'>> = {},
): Promise<TenantDoc | null> {
  const tenant = await Tenant.findByIdAndUpdate(
    tenantId,
    {
      plan,
      branchLimit: branchLimitFor(plan),
      userLimit: USER_LIMIT[plan],
      ...patch,
    },
    { new: true },
  );
  // Drop the enforcement middleware's cached status so unblocking is immediate.
  await cacheDel(tenantCacheKey(tenantId, 'subscription'));
  return tenant;
}

export const subscriptionService = {
  async getMine(tenantId: string): Promise<SubscriptionView> {
    const tenant = await Tenant.findById(tenantId);
    if (!tenant) throw ApiError.notFound('Tenant not found');
    return toView(tenant);
  },

  /**
   * Direct plan change — a LOCAL DEV convenience only. Rejected when the
   * payment gateway is configured (otherwise a lapsed owner could reactivate
   * for free) AND in production regardless of gateway — a production deploy
   * without gateway credentials means manual billing, where upgrades go
   * through the owner console, never self-serve. In dev it applies the plan
   * and resets the subscription to active for one cycle, so it unblocks.
   */
  async changePlan(tenantId: string, input: ChangePlanInput): Promise<SubscriptionView> {
    if (sslcommerzGateway.isConfigured()) {
      throw ApiError.forbidden('Plan changes require payment — use the checkout flow');
    }
    if (isProd) {
      throw ApiError.forbidden(
        `Plan changes are handled manually — contact ${env.SUPPORT_CONTACT ?? 'support'} to upgrade`,
      );
    }
    const tenant = await applyPlan(tenantId, input.plan, {
      subscriptionStatus: 'active',
      subscriptionExpiresAt: nextMonthlyExpiry(),
    });
    if (!tenant) throw ApiError.notFound('Tenant not found');
    return toView(tenant);
  },

  /**
   * What the tenant dashboard needs to render the right upgrade path: whether
   * billing is manual (no gateway) and, if so, where to send the money.
   */
  getPaymentInfo(): {
    manual: boolean;
    bkashNumber?: string;
    nagadNumber?: string;
    supportContact?: string;
    prices: Record<Plan, number>;
  } {
    return {
      manual: !sslcommerzGateway.isConfigured(),
      bkashNumber: env.PAYMENT_BKASH_NUMBER || undefined,
      nagadNumber: env.PAYMENT_NAGAD_NUMBER || undefined,
      supportContact: env.SUPPORT_CONTACT || undefined,
      prices: PLAN_PRICES,
    };
  },

  /**
   * Manual billing: tenant owner has sent money to the platform owner's
   * personal number and submits the TrxID. Never changes the plan — the
   * platform owner verifies and approves from the owner console. One pending
   * request per tenant; the amount is pinned server-side to the list price.
   */
  async requestUpgrade(
    tenantId: string,
    userId: string,
    input: CreateUpgradeRequestInput,
  ): Promise<UpgradeRequestDoc> {
    if (sslcommerzGateway.isConfigured()) {
      throw ApiError.forbidden('Online payment is available — use the checkout flow');
    }
    const pending = await withTenant(UpgradeRequest.findOne({ status: 'pending' }), tenantId);
    if (pending) {
      throw ApiError.conflict('You already have a pending upgrade request awaiting verification');
    }
    const request = await UpgradeRequest.create({
      tenantId,
      plan: input.plan,
      amount: PLAN_PRICES[input.plan],
      method: input.method,
      trxId: input.trxId,
      status: 'pending',
      requestedBy: userId,
    });
    logger.info(
      `Upgrade request ${request._id} (${input.plan}, ${input.method} ${input.trxId}) from tenant ${tenantId}`,
    );
    return request;
  },

  /** Latest manual upgrade request (any status) — drives the dashboard status view. */
  async getMyUpgradeRequest(tenantId: string): Promise<UpgradeRequestDoc | null> {
    return withTenant(UpgradeRequest.findOne().sort({ createdAt: -1 }), tenantId);
  },

  /**
   * Start a paid subscription checkout (design doc §4). Creates an SSLCommerz
   * session and returns the hosted GatewayPageURL for the client to redirect to.
   * The plan is NOT changed here — only after the IPN is validated.
   */
  async initiatePayment(
    tenantId: string,
    input: InitiatePaymentInput,
  ): Promise<{ gatewayUrl: string; tranId: string; amount: number }> {
    if (!sslcommerzGateway.isConfigured()) {
      throw new ApiError(
        503,
        `Payment gateway is not configured — contact ${env.SUPPORT_CONTACT ?? 'support'} to upgrade`,
      );
    }

    const tenant = await Tenant.findById(tenantId);
    if (!tenant) throw ApiError.notFound('Tenant not found');

    const amount = PLAN_PRICES[input.plan];
    // A fresh, unique transaction id per attempt.
    const tranId = `MP-${tenantId}-${Date.now()}`;

    // Bill contact = the tenant owner (first one found).
    const owner = await withTenant(User.findOne({ role: 'owner', isActive: true }), tenantId);

    const apiBase = env.APP_BASE_URL.replace(/\/$/, '');
    const session = await sslcommerzGateway.initSession({
      tranId,
      amount,
      plan: input.plan,
      tenantId,
      customerName: owner?.name ?? tenant.name,
      customerPhone: owner?.phone ?? '01700000000',
      customerEmail: owner?.email,
      successUrl: `${apiBase}/api/v1/subscriptions/payment-return?result=success`,
      failUrl: `${apiBase}/api/v1/subscriptions/payment-return?result=fail`,
      cancelUrl: `${apiBase}/api/v1/subscriptions/payment-return?result=cancel`,
      ipnUrl: `${apiBase}/api/v1/subscriptions/webhook`,
    });

    logger.info(`Subscription checkout started for tenant ${tenantId} (${input.plan}, ${tranId})`);
    return { gatewayUrl: session.gatewayUrl, tranId, amount };
  },

  /**
   * Payment IPN handler (design doc §6 — public, no tenant middleware). Trusts
   * nothing in the payload: it (1) checks the `verify_sign` hash, (2) re-validates
   * the transaction with SSLCommerz via `val_id`, and (3) confirms the paid
   * amount matches the plan's price before activating. Anything off → `past_due`.
   *
   * Called from BOTH the server-to-server IPN and the browser's success return
   * (`payment-return`) — the gateway POSTs the same signed payload to each, and
   * locally only the browser one can reach the API. Idempotent per `tran_id` so
   * whichever arrives second is a no-op (also covers gateway IPN retries).
   */
  async handleWebhook(payload: WebhookInput): Promise<void> {
    const body = payload as unknown as Record<string, string>;
    const tenantId = payload.value_a;

    const alreadyProcessed = await withTenant(
      Payment.findOne({ tranId: payload.tran_id, status: 'valid' }),
      tenantId,
    );
    if (alreadyProcessed) {
      logger.info(`Payment ${payload.tran_id} already processed — skipping`);
      return;
    }

    const markPastDue = async (why: string) => {
      await Tenant.updateOne({ _id: tenantId }, { subscriptionStatus: 'past_due' });
      await cacheDel(tenantCacheKey(tenantId, 'subscription'));
      await recordPayment({
        tenantId,
        tranId: payload.tran_id,
        valId: payload.val_id,
        status: 'rejected',
        reason: why,
      });
      logger.warn(
        `Subscription payment rejected for tenant ${tenantId} (${payload.tran_id}): ${why}`,
      );
    };

    // (1) Signature — proves the IPN came from SSLCommerz (carries our passwd).
    if (sslcommerzGateway.isConfigured() && !sslcommerzGateway.verifySignature(body)) {
      return markPastDue('signature mismatch');
    }

    // (2) Server-side validation via val_id (authoritative source of truth).
    if (!payload.val_id) return markPastDue('missing val_id');
    const result = await sslcommerzGateway.validate(payload.val_id);
    if (result.status !== 'VALID' && result.status !== 'VALIDATED') {
      return markPastDue(`validation status ${result.status}`);
    }

    // (3) The purchased plan + that the right amount was actually paid.
    const plan = result.valueB as Plan | undefined;
    if (!plan || !(plan in PLAN_PRICES)) return markPastDue('unknown plan');
    if (result.amount !== PLAN_PRICES[plan]) {
      return markPastDue(`amount ${result.amount} != price ${PLAN_PRICES[plan]}`);
    }

    const expiresAt = nextMonthlyExpiry();
    await applyPlan(tenantId, plan, {
      subscriptionStatus: 'active',
      subscriptionExpiresAt: expiresAt,
    });
    await recordPayment({
      tenantId,
      tranId: payload.tran_id,
      valId: payload.val_id,
      plan,
      amount: result.amount,
      status: 'valid',
    });
    logger.info(
      `Subscription ${plan} active for tenant ${tenantId} until ${expiresAt.toISOString()}`,
    );
  },

  /**
   * Cron job (design doc §10): remind owners whose subscription or trial
   * expires within `withinDays` so they renew/subscribe before auto-downgrade.
   * Trials are included regardless of plan (silver is a paid tier too — a
   * silver trial still needs a first payment). Iterates the global Tenant
   * collection (not tenant-scoped). Returns how many reminded.
   */
  async runRenewalReminders(withinDays = 7): Promise<number> {
    const now = new Date();
    const cutoff = new Date(now);
    cutoff.setDate(cutoff.getDate() + withinDays);

    const tenants = await Tenant.find({
      subscriptionStatus: { $in: ['active', 'past_due', 'trialing'] },
      subscriptionExpiresAt: { $gte: now, $lte: cutoff },
      $or: [{ plan: { $ne: 'silver' } }, { subscriptionStatus: 'trialing' }],
    });

    let reminded = 0;
    for (const tenant of tenants) {
      const owner = await withTenant(
        User.findOne({ role: 'owner', isActive: true }),
        String(tenant._id),
      );
      if (!owner?.phone) continue;
      const on = tenant.subscriptionExpiresAt?.toISOString().slice(0, 10) ?? 'soon';
      const body =
        tenant.subscriptionStatus === 'trialing'
          ? `MediPOS: your free trial ends on ${on}. Subscribe to keep full access.`
          : `MediPOS: your ${tenant.plan} subscription expires on ${on}. Please renew to avoid downgrade to Silver.`;
      await smsGateway.send({ to: owner.phone, body });
      reminded += 1;
    }
    return reminded;
  },

  /**
   * Cron job (design doc §10): auto-downgrade any subscription that has lapsed
   * (expiry passed and not renewed) to the Silver tier and mark it canceled.
   * Expired trials lapse the same way — including silver trials, where only the
   * status flips (the plan is already silver). Limits realign via `applyPlan`;
   * existing branches/users over the new cap are kept (only new creation is
   * blocked). Returns how many.
   */
  async runAutoDowngrade(): Promise<number> {
    const now = new Date();
    const expired = await Tenant.find({
      subscriptionExpiresAt: { $lt: now },
      $or: [{ plan: { $ne: 'silver' } }, { subscriptionStatus: 'trialing' }],
    });

    for (const tenant of expired) {
      const wasTrial = tenant.subscriptionStatus === 'trialing';
      await applyPlan(String(tenant._id), 'silver', { subscriptionStatus: 'canceled' });
      logger.warn(
        wasTrial
          ? `Trial lapsed — tenant ${tenant._id} marked canceled (silver)`
          : `Subscription lapsed — tenant ${tenant._id} downgraded to Silver`,
      );

      const owner = await withTenant(
        User.findOne({ role: 'owner', isActive: true }),
        String(tenant._id),
      );
      if (owner?.phone) {
        await smsGateway.send({
          to: owner.phone,
          body: wasTrial
            ? `MediPOS: your free trial has ended and access is paused. Subscribe from the dashboard to restore it.`
            : `MediPOS: your subscription has expired and access is paused. Renew from the dashboard to restore it.`,
        });
      }
    }
    return expired.length;
  },
};
