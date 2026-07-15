# Refresh Token Flow

How authentication token refresh works in `medipos-server`. Source of truth:
`src/modules/auth/` (`auth.service.ts`, `auth.controller.ts`, `refreshToken.model.ts`) and `src/utils/jwt.ts`.

Refresh tokens here are **stateful, rotating, httpOnly-cookie-based** tokens.

## The two tokens, and why there are two

| | Access token | Refresh token |
|---|---|---|
| Lifetime | **15 minutes** (`JWT_ACCESS_EXPIRES_IN`) | **7 days** (`JWT_REFRESH_EXPIRES_IN`) |
| Payload | `{ userId, tenantId, role, branchId }` | `{ userId, tenantId, jti }` |
| Secret | `JWT_ACCESS_SECRET` | `JWT_REFRESH_SECRET` (different secret, so one can never impersonate the other) |
| Where it lives | JSON response body → client keeps it in memory, sends `Authorization: Bearer ...` | **httpOnly cookie** scoped to `path: '/api/v1/auth'` — JavaScript can never read it (XSS protection), and the browser only sends it to auth endpoints |
| Server-side state | None — verified purely by signature | **A row in the `RefreshToken` collection**, keyed by `jti` |

The idea: the access token is what every API call uses, but it dies in 15 minutes, so
stealing it has a small blast radius. The refresh token lives 7 days but can only do one
thing — hit `/api/v1/auth/refresh` to get a new pair — and the server tracks its state so
it can be revoked.

## The key trick: only the `jti` is stored, never the token

When `issueTokens()` (`auth.service.ts`) runs, it generates a random UUID called
**`jti`** ("JWT ID"), embeds it inside the signed refresh token, and saves a record:

```
RefreshToken { tenantId, userId, jti, expiresAt, revokedAt?, replacedByJti? }
```

The signed JWT itself is the credential; the DB row is just its **on/off switch**. A TTL
index on `expiresAt` makes Mongo auto-delete expired rows (`refreshToken.model.ts`).

## Example: a day in the life of a cashier

**9:00 — Login.** `POST /api/v1/auth/login` → server verifies password, calls `issueTokens()`:

- Response body: `{ user, accessToken }` (access token, 15 min)
- `Set-Cookie: refreshToken=<jwt with jti=AAA>` (httpOnly, 7 days)
- DB now has: `{ jti: "AAA", revokedAt: undefined }`

**9:00–9:15 — Normal work.** Every sale/product request sends
`Authorization: Bearer <accessToken>`. The refresh cookie isn't sent to these routes at
all (wrong path).

**9:15 — Access token expires.** An API call gets 401. The client calls
`POST /api/v1/auth/refresh` (no body needed — the browser attaches the cookie
automatically). The server (`refresh()` in `auth.service.ts`):

1. Verifies the JWT signature → extracts `jti: "AAA"`.
2. Looks up the DB row for `AAA` (tenant-scoped, like everything else).
3. Row exists and `revokedAt` is unset → good.
4. **Re-reads the User** — so if the cashier was deactivated or their role changed since
   login, that takes effect now instead of persisting for 7 days.
5. Marks `AAA` as revoked (`revokedAt = now`), issues a new pair with `jti: "BBB"`, and
   stamps `AAA.replacedByJti = "BBB"`.

This is **rotation**: every refresh token is single-use. DB now:
`AAA (revoked, replaced by BBB)`, `BBB (live)`.

**9:15 onward** — repeats every ~15 minutes: BBB→CCC→DDD... a chain, always exactly one
live token.

**Theft scenario (reuse detection).** Suppose someone stole the cookie while `AAA` was
live. Either the attacker or the real cashier uses `AAA` first and gets `BBB`; whoever
presents `AAA` *second* hits the `record.revokedAt` branch — the server can't tell victim
from attacker, so it **revokes every unexpired refresh token for that user** and everyone
must log in again. A stolen token is useless the moment it's used twice.

**Logout.** `POST /auth/logout` marks the presented token's row `revokedAt = now` and
clears the cookie — the session dies server-side, not just in the browser.

## Architecture

```
┌──────────────────────────┐                       ┌─────────────────────────────────────┐
│  Client (POS/Dashboard)  │                       │            medipos-server           │
│                          │                       │                                     │
│  accessToken: in memory  │                       │  auth.routes → auth.controller      │
│  refreshToken: httpOnly  │                       │       → auth.service → jwt utils    │
│  cookie (JS can't read)  │                       │                        + MongoDB    │
└────────────┬─────────────┘                       └───────────────────┬─────────────────┘
             │                                                         │
   LOGIN     │  POST /api/v1/auth/login  {tenant code, phone, pass}    │
             │────────────────────────────────────────────────────────>│ verify bcrypt
             │                                                         │ jti = uuid "AAA"
             │  200 { user, accessToken }                              │ sign both tokens
             │  Set-Cookie: refreshToken (path=/api/v1/auth, 7d)       │ save RefreshToken{jti:AAA}
             │<────────────────────────────────────────────────────────│
             │                                                         │
   NORMAL    │  GET /api/v1/sales    Authorization: Bearer <access>    │
   API CALLS │────────────────────────────────────────────────────────>│ authenticate middleware:
             │  (cookie NOT sent — path doesn't match)                 │ verify signature only,
             │<────────────────────────────────────────────────────────│ no DB lookup (fast)
             │                                                         │
   ~15 MIN   │  ...access token expired → some call returns 401...     │
   LATER     │                                                         │
   REFRESH   │  POST /api/v1/auth/refresh   Cookie: refreshToken(AAA)  │
             │────────────────────────────────────────────────────────>│ 1 verify signature (refresh secret)
             │                                                         │ 2 find RefreshToken by jti AAA
             │                                                         │   ├─ revoked? ⇒ REUSE! revoke ALL
             │                                                         │   │  user's tokens, 401
             │                                                         │   └─ live ⇒ continue
             │                                                         │ 3 re-read User (still active?)
             │  200 { accessToken(new) }                               │ 4 revoke AAA, issue BBB,
             │  Set-Cookie: refreshToken(BBB)   ← ROTATED              │   AAA.replacedByJti = BBB
             │<────────────────────────────────────────────────────────│
             │                                                         │
   LOGOUT    │  POST /api/v1/auth/logout    Cookie: refreshToken(BBB)  │
             │────────────────────────────────────────────────────────>│ set BBB.revokedAt = now
             │  204  +  Clear-Cookie                                   │
             │<────────────────────────────────────────────────────────│

   MongoDB RefreshToken collection over time:
   { jti:"AAA", revokedAt:9:15, replacedByJti:"BBB" }   ← rotation chain
   { jti:"BBB", revokedAt:logout }                       ← TTL index purges
   ...                                                     rows after expiresAt
```

## Three subtleties worth knowing

- **The cookie `path` must equal the auth mount point** (`/api/v1/auth`,
  `auth.controller.ts`). If the router ever moves, the browser silently stops sending the
  cookie and refresh breaks end-to-end — there's a comment guarding exactly this.
- **Normal API calls never touch the database for auth** — `authenticate` only verifies
  the access token's signature. The DB check happens once per ~15 minutes at refresh
  time. That's the performance trade: fast requests, with at most a 15-minute window
  before a revoked user is locked out.
- **Multi-tenant discipline applies even here**: `RefreshToken` uses `tenantScopePlugin`,
  lookups go through `withTenant()`, and the unique index is `{ tenantId: 1, jti: 1 }` —
  same isolation rules as every other collection.
