# Branch architecture

How multi-branch works across MediPOS: the data model, the request flows, and
which collections carry a branch dimension. Companion reading:
`src/db/tenantScope.plugin.ts` (tenant layer) and the design doc §6/§12.

## Two scoping layers — don't confuse them

| | Tenant | Branch |
|---|---|---|
| What it is | Security boundary between pharmacies | Organizational dimension *inside* one pharmacy |
| Enforcement | Automatic — `tenantScopePlugin` + `withTenant()` inject `{ tenantId }` into every query | Explicit — services filter by `branchId` deliberately |
| Cross-visibility | Never | A feature: owners/managers see all branches (reports, dashboard) |

Branch is **not** a security boundary. The one hard branch check is on the
stock-consuming path: sale finalization pins each batch to the sale's branch
(see flow 4 below).

The key design decision: **the product catalog is tenant-wide; only stock is
per-branch.** A `Product` has no `branchId` — each branch holds its own
`Batch` rows of that product, with their own quantities, expiries, and prices.

## Collections by branch dimension

**Branch-carrying (8):**

| Collection | `branchId` | Role |
|---|---|---|
| `branches` | — (the registry) | Name unique per tenant; exactly one `isMainBranch`; soft-disabled (`isActive: false`), never deleted |
| `users` | optional | Cashiers are pinned to a branch (rides in the JWT); owners/managers usually aren't |
| `batches` | required | **The heart of it** — stock quantities live per branch |
| `purchases` | required | Goods are received *into* a branch |
| `sales` | required | Every sale is billed against a branch |
| `salereturns` | required | Returns restock the original sale's branch |
| `stocktransfers` | `fromBranchId` + `toBranchId` | Audit trail of cross-branch stock moves |
| `dailysummaries` | required | Reports pre-aggregated per `{tenant, branch, day}` |

**Tenant-wide (no branch):** `products`, `suppliers`, `customers`,
`apitokens`, `counters` (invoice sequences).

**Global (no tenant scoping or platform-level):** `tenants`, `payments`,
`upgraderequests`, `refreshtokens` (per user).

Branch-scoped indexes always lead tenant-first, branch-second
(`src/modules/batches/batch.model.ts`):

```
{ tenantId, branchId, expiryDate }                      // FEFO / near-expiry scan
{ tenantId, productId, branchId, expiryDate }           // FEFO allocation per product
{ tenantId, productId, branchId, batchNo }  (unique)    // batch identity per branch
```

## The flows

### 1. Birth and limits

Registration (`src/modules/auth/auth.service.ts`) creates Tenant + a
`"Main Branch"` (`isMainBranch: true`) + the owner user in one transaction —
every tenant starts with one branch. `POST /branches` is capped by
`Tenant.branchLimit`, seeded from the plan map (silver 1 / gold 5 / platinum ∞)
and enforced against the count of *active* branches in
`src/modules/branches/branch.service.ts` (`assertUnderBranchLimit`). Flagging a
new main branch clears the previous flag. Mutations are owner/manager only.

### 2. How branch context reaches a request

- **Cashier**: `User.branchId` is baked into the JWT
  (`{ userId, tenantId, role, branchId }`) — locked to one shop.
- **Owner/manager**: picks a branch in the UI.
  - POS: `auth.activeBranchId` (localStorage) ?? JWT branch, defaulting to the
    main branch. Switching clears the cart (cart lines are batch-keyed and
    batches are branch-bound) and re-syncs the per-branch offline IndexedDB
    catalog.
  - Dashboard: `ui.selectedBranchId` (localStorage) as a global list/report
    filter; the switcher is hidden for single-branch tenants.

### 3. Stock in — purchases

A purchase is created for a branch; receiving it (transactionally) creates or
tops up `batches` rows carrying that `branchId`. Product search and the FEFO
batch picker then only surface batches of the active branch.

### 4. Stock out — sales and returns

Checkout sends `branchId` in the sale body. Inside the transaction
(`src/modules/sales/sale.service.ts`, `finalizeInSession`), each line runs the
atomic guarded decrement:

```ts
Batch.findOneAndUpdate(
  { _id, tenantId, branchId: input.branchId, quantityInStock: { $gte: qty } },
  { $inc: { quantityInStock: -qty } },
  { new: true, session },
)
```

so a sale can neither oversell a batch nor consume another branch's stock — a
null result throws `InsufficientStockError` (409) and aborts. Offline sales
replay the same path via `/sales/bulk-sync` (mismatches surface as flagged
conflicts, never silently applied). Returns restock the same batches, i.e. the
same branch.

### 5. Stock between branches — transfers

`POST /transfers` (owner/manager, `src/modules/transfers/transfer.service.ts`):
the source batch is decremented with the same `$gte` guard, and the destination
branch's matching batch is upserted **preserving batchNo, expiry, and both
prices** so FEFO ordering and profit snapshots stay correct at the receiving
shop. A `stocktransfers` document records from/to branch, batch, qty, and who
performed it.

### 6. Reporting

The nightly job aggregates sales into `dailysummaries` keyed
`{ tenantId, branchId, date }` (unique). Dashboards filter one branch via the
switcher or sum across branches for tenant-wide views — never re-scanning raw
sales.

## Picture

```
                        TENANT (hard boundary, auto-enforced)
  ┌────────────────────────────────────────────────────────────────────┐
  │  shared: products · suppliers · customers            branches (1..N)│
  │                                                                    │
  │   Branch A                                   Branch B              │
  │  ┌─────────────────────────┐   transfer    ┌──────────────────────┐│
  │  │ purchases → batches ────┼──────────────▶│ batches              ││
  │  │              │ FEFO     │ (atomic move) │   │                  ││
  │  │              ▼          │               │   ▼                  ││
  │  │ sales ⇄ salereturns     │               │ sales ⇄ salereturns  ││
  │  │              │          │               │   │                  ││
  │  │              ▼          │               │   ▼                  ││
  │  │ dailysummaries (A, day) │               │ dailysummaries (B)   ││
  │  └─────────────────────────┘               └──────────────────────┘│
  │   cashier JWT → locked to one branch;  owner/manager → UI switcher │
  └────────────────────────────────────────────────────────────────────┘
```
