import { createHash, timingSafeEqual } from 'crypto';
import { Types } from 'mongoose';
import { Tenant, TenantDoc } from '../tenants/tenant.model';
import { User } from '../users/user.model';
import { Branch } from '../branches/branch.model';
import { Payment, PaymentDoc } from '../subscriptions/payment.model';
import { UpgradeRequest, UpgradeRequestDoc } from '../subscriptions/upgradeRequest.model';
import { applyPlan } from '../subscriptions/subscription.service';
import { PLAN_PRICES } from '../subscriptions/subscription.config';
import { Plan } from '../../config/planFeatures';
import { withTenant } from '../../db/tenantScope.plugin';
import { env } from '../../config/env';
import { ApiError } from '../../utils/ApiError';
import { buildSort } from '../../utils/validators';
import {
  AdminLoginInput,
  ListTenantsQuery,
  ListUpgradeRequestsQuery,
  RecordPaymentInput,
  RejectUpgradeRequestInput,
  UpdateSubscriptionInput,
} from './admin.validation';
import { isAdminConfigured, signAdminToken } from './superAdmin.middleware';

/** Constant-time string comparison (hash first so lengths always match). */
function safeEquals(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export interface AdminTenantListItem {
  id: string;
  name: string;
  code?: string;
  plan: Plan;
  subscriptionStatus: TenantDoc['subscriptionStatus'];
  subscriptionExpiresAt?: Date;
  branchLimit: number;
  userLimit: number;
  userCount: number;
  branchCount: number;
  totalPaid: number;
  lastPaymentAt?: Date;
  createdAt: Date;
}

/** `$group` a collection by tenantId over the given tenant ids. */
async function countsByTenant(
  model: typeof User | typeof Branch,
  ids: Types.ObjectId[],
): Promise<Map<string, number>> {
  // Aggregations are not auto-scoped by the tenant plugin — this cross-tenant
  // rollup is exactly the admin console's (legitimate) use case.
  const rows: { _id: Types.ObjectId; count: number }[] = await model.aggregate([
    { $match: { tenantId: { $in: ids }, isActive: true } },
    { $group: { _id: '$tenantId', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.count]));
}

async function paymentTotalsByTenant(
  ids: Types.ObjectId[],
): Promise<Map<string, { total: number; lastAt?: Date }>> {
  const rows: { _id: Types.ObjectId; total: number; lastAt?: Date }[] = await Payment.aggregate([
    { $match: { tenantId: { $in: ids }, status: 'valid' } },
    { $group: { _id: '$tenantId', total: { $sum: '$amount' }, lastAt: { $max: '$createdAt' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), { total: r.total, lastAt: r.lastAt }]));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const adminService = {
  async login(input: AdminLoginInput): Promise<{ accessToken: string; email: string }> {
    if (!isAdminConfigured()) {
      throw new ApiError(503, 'Admin console is not configured on this server');
    }
    const emailOk = safeEquals(input.email.toLowerCase(), env.SUPERADMIN_EMAIL!.toLowerCase());
    const passwordOk = safeEquals(input.password, env.SUPERADMIN_PASSWORD!);
    if (!emailOk || !passwordOk) {
      throw ApiError.unauthorized('Invalid email or password');
    }
    return { accessToken: signAdminToken(input.email), email: input.email };
  },

  async listTenants(query: ListTenantsQuery): Promise<{
    data: AdminTenantListItem[];
    total: number;
    page: number;
    limit: number;
  }> {
    const filter: Record<string, unknown> = {};
    if (query.plan) filter.plan = query.plan;
    if (query.status) filter.subscriptionStatus = query.status;
    if (query.search) {
      const rx = new RegExp(escapeRegExp(query.search), 'i');
      filter.$or = [{ name: rx }, { code: rx }];
    }

    const sort = buildSort(query.sortBy, query.sortDir, { createdAt: -1 });
    const [tenants, total] = await Promise.all([
      Tenant.find(filter)
        .sort(sort)
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
      Tenant.countDocuments(filter),
    ]);

    const ids = tenants.map((t) => t._id);
    const [userCounts, branchCounts, paid] = await Promise.all([
      countsByTenant(User, ids),
      countsByTenant(Branch, ids),
      paymentTotalsByTenant(ids),
    ]);

    const data = tenants.map((t) => {
      const key = String(t._id);
      return {
        id: key,
        name: t.name,
        code: t.code,
        plan: t.plan,
        subscriptionStatus: t.subscriptionStatus,
        subscriptionExpiresAt: t.subscriptionExpiresAt,
        branchLimit: t.branchLimit,
        userLimit: t.userLimit,
        userCount: userCounts.get(key) ?? 0,
        branchCount: branchCounts.get(key) ?? 0,
        totalPaid: paid.get(key)?.total ?? 0,
        lastPaymentAt: paid.get(key)?.lastAt,
        createdAt: t.createdAt,
      };
    });

    return { data, total, page: query.page, limit: query.limit };
  },

  async getTenant(id: string) {
    const tenant = await Tenant.findById(id);
    if (!tenant) throw ApiError.notFound('Tenant not found');

    const [owner, userCount, branchCount, payments] = await Promise.all([
      withTenant(User.findOne({ role: 'owner', isActive: true }), id),
      withTenant(User.countDocuments({ isActive: true }), id),
      withTenant(Branch.countDocuments({ isActive: true }), id),
      withTenant(Payment.find().sort({ createdAt: -1 }).limit(50), id),
    ]);

    return {
      tenant,
      owner: owner ? { name: owner.name, phone: owner.phone, email: owner.email } : null,
      userCount,
      branchCount,
      payments,
    };
  },

  /**
   * Manual subscription override (replaces the dev-only self-serve changePlan
   * as the manual-billing tool). Always goes through `applyPlan` so derived
   * limits realign and the subscription-enforcement cache is invalidated.
   */
  async updateSubscription(id: string, input: UpdateSubscriptionInput): Promise<TenantDoc> {
    const current = await Tenant.findById(id);
    if (!current) throw ApiError.notFound('Tenant not found');

    const patch: Partial<Pick<TenantDoc, 'subscriptionStatus' | 'subscriptionExpiresAt'>> = {};
    if (input.status !== undefined) patch.subscriptionStatus = input.status;
    if (input.expiresAt !== undefined) patch.subscriptionExpiresAt = input.expiresAt;

    const tenant = await applyPlan(id, input.plan ?? current.plan, patch);
    if (!tenant) throw ApiError.notFound('Tenant not found');
    return tenant;
  },

  /**
   * Cross-tenant list of manual upgrade requests (owner console), tenant
   * name/code merged in for display. Not tenant-scoped by design — like the
   * other admin rollups.
   */
  async listUpgradeRequests(query: ListUpgradeRequestsQuery): Promise<{
    data: (ReturnType<UpgradeRequestDoc['toJSON']> & {
      tenantName?: string;
      tenantCode?: string;
    })[];
    total: number;
    page: number;
    limit: number;
  }> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;

    const [requests, total] = await Promise.all([
      UpgradeRequest.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
      UpgradeRequest.countDocuments(filter),
    ]);

    const ids = [...new Set(requests.map((r) => String(r.tenantId)))];
    const tenants = await Tenant.find({ _id: { $in: ids } }).select('name code');
    const byId = new Map(tenants.map((t) => [String(t._id), t]));

    const data = requests.map((r) => ({
      ...r.toJSON(),
      tenantName: byId.get(String(r.tenantId))?.name,
      tenantCode: byId.get(String(r.tenantId))?.code,
    }));

    return { data, total, page: query.page, limit: query.limit };
  },

  /**
   * Approve a verified upgrade request: records the manual Payment (TrxID as
   * the transaction reference) and activates the plan in one step, then marks
   * the request approved. The platform owner must have checked the money
   * actually arrived before clicking this.
   */
  async approveUpgradeRequest(
    id: string,
  ): Promise<{ request: UpgradeRequestDoc; tenant: TenantDoc }> {
    const request = await UpgradeRequest.findById(id);
    if (!request) throw ApiError.notFound('Upgrade request not found');
    if (request.status !== 'pending') {
      throw ApiError.conflict(`Request is already ${request.status}`);
    }

    const { tenant } = await adminService.recordManualPayment(String(request.tenantId), {
      plan: request.plan,
      amount: request.amount,
      reference: request.trxId,
      note: `Approved upgrade request (${request.method})`,
    });

    request.status = 'approved';
    await request.save();
    return { request, tenant };
  },

  async rejectUpgradeRequest(
    id: string,
    input: RejectUpgradeRequestInput,
  ): Promise<UpgradeRequestDoc> {
    const request = await UpgradeRequest.findById(id);
    if (!request) throw ApiError.notFound('Upgrade request not found');
    if (request.status !== 'pending') {
      throw ApiError.conflict(`Request is already ${request.status}`);
    }
    request.status = 'rejected';
    if (input.reason) request.note = input.reason;
    await request.save();
    return request;
  },

  /**
   * Manual billing: record a payment received outside the gateway (bKash/
   * Nagad/bank) AND activate the plan for one cycle in a single step, so the
   * Payment audit trail — and therefore revenue stats / totalPaid — stays
   * truthful. Renewing early extends from the current expiry, not from today.
   */
  async recordManualPayment(
    id: string,
    input: RecordPaymentInput,
  ): Promise<{ tenant: TenantDoc; payment: PaymentDoc }> {
    const current = await Tenant.findById(id);
    if (!current) throw ApiError.notFound('Tenant not found');

    const amount = input.amount ?? PLAN_PRICES[input.plan];
    const payment = await Payment.create({
      tenantId: id,
      tranId: input.reference ?? `MANUAL-${id}-${Date.now()}`,
      plan: input.plan,
      amount,
      status: 'valid',
      source: 'manual',
      note: input.note,
    });

    const now = new Date();
    const base =
      current.subscriptionExpiresAt && current.subscriptionExpiresAt > now
        ? new Date(current.subscriptionExpiresAt)
        : now;
    const expiresAt = new Date(base);
    expiresAt.setMonth(expiresAt.getMonth() + 1);

    const tenant = await applyPlan(id, input.plan, {
      subscriptionStatus: 'active',
      subscriptionExpiresAt: expiresAt,
    });
    if (!tenant) throw ApiError.notFound('Tenant not found');
    return { tenant, payment };
  },

  async platformStats() {
    const [byStatus, byPlan, activeByPlan, signups, revenue] = await Promise.all([
      Tenant.aggregate([{ $group: { _id: '$subscriptionStatus', count: { $sum: 1 } } }]),
      Tenant.aggregate([{ $group: { _id: '$plan', count: { $sum: 1 } } }]),
      Tenant.aggregate([
        { $match: { subscriptionStatus: 'active' } },
        { $group: { _id: '$plan', count: { $sum: 1 } } },
      ]),
      Tenant.aggregate([
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
        { $limit: 24 },
      ]),
      Payment.aggregate([
        { $match: { status: 'valid' } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
            total: { $sum: '$amount' },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 24 },
      ]),
    ]);

    // Approximate MRR: active tenants at today's plan prices.
    const mrr = activeByPlan.reduce(
      (sum: number, row: { _id: Plan; count: number }) => sum + PLAN_PRICES[row._id] * row.count,
      0,
    );

    return {
      tenantsByStatus: Object.fromEntries(byStatus.map((r) => [r._id, r.count])),
      tenantsByPlan: Object.fromEntries(byPlan.map((r) => [r._id, r.count])),
      totalTenants: byStatus.reduce((sum: number, r: { count: number }) => sum + r.count, 0),
      mrr,
      signupsByMonth: signups.map((r) => ({ month: r._id as string, count: r.count as number })),
      revenueByMonth: revenue.map((r) => ({
        month: r._id as string,
        total: r.total as number,
        count: r.count as number,
      })),
    };
  },
};
