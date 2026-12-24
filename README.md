# LendsqrPay

LendsqrPay is a wallet and consumer loan service. Borrowers hold an NGN wallet, send money to other LendsqrPay accounts, take short loans that are paid straight into the wallet, and repay them from the wallet balance.

**For reviewers:** [FIXES.md](FIXES.md) covers tickets LP-101 to LP-110. [DESIGN.md](DESIGN.md) covers late fees and Auto-repay.
The [Postman collection](docs/LendsqrPay.postman_collection.json) covers every endpoint.
[Design decisions](#design-decisions), the [database design](#database-design) and the [load test](#auto-repay-load-test) are below.

This repository holds the whole product:

| Path | What it is |
| --- | --- |
| `api/` | REST API and background worker. Node.js 22, TypeScript, Express 5, Knex, MySQL 8, Redis |
| `web/` | Borrower dashboard. Next.js 16 (App Router), React 19, TanStack Query, Tailwind CSS 4, shadcn/ui |
| `tools/adjutor-mock/` | Local stand-in for the Adjutor Karma blacklist API |
| `infra/` | Local infrastructure config |

## Quick start

You need Docker with Compose v2.

```bash
make up      # builds and starts mysql, redis, adjutor-mock, api, worker, web
make seed    # loads the sample dataset (about 10 seconds)
```

Then open http://localhost:3000 and sign in.

| Account | Email | Password |
| --- | --- | --- |
| Demo borrower | `demo@lendsqrpay.test` | `Password123!` |
| Second borrower | `tunde@lendsqrpay.test` | `Password123!` |

Every seeded user has the same password. Re-running `make seed` resets the data.

### Without Docker

```bash
cd api
cp .env.example .env          # point DB_* and REDIS_URL at your own MySQL 8 and Redis
npm ci
npm run migrate
npm run seed
npm run dev                   # http://localhost:4000
npm run dev:worker            # in another terminal; add AUTO_REPAY_ENABLED=true to .env for Auto-repay

node ../tools/adjutor-mock/server.mjs   # http://localhost:4010

cd ../web
cp .env.example .env.local
npm ci
npm run dev                   # http://localhost:3000
```

### Everything on one host, without Docker

`deploy/start.mjs` runs 2 API instances, 2 workers and the dashboard behind one port, and applies the expand migrations
first. `SEED_IF_EMPTY=true` loads the sample data into a new database.

The live copy is at **https://taiwo-lendsqrpay.up.railway.app** (sign in as `tunde@lendsqrpay.test`, `Password123!`). It runs
on Railway with MySQL 8.4 and Redis: build `npm run build`, start `npm start`, health check `/_health`, which passes only when
the dashboard and both API instances answer. It uses the simulated Karma API. `render.yaml` holds the same setup for Render. The API is reachable under `/_api`, for example `/_api/health/ready`.

```bash
npm --prefix api ci && npm --prefix api run build
npm --prefix web ci && npm --prefix web run build
node deploy/start.mjs         # http://localhost:8080, or set PORT
```

With `NODE_ENV=production` the API refuses to start without `JWT_SECRET` and `PROVIDER_WEBHOOK_SECRET`. `DB_SSL_CA` takes the
certificate of a managed database that requires TLS. For one on a private network without TLS, set
`DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true`.

## Tests

> GitHub Actions is currently blocked by an account billing lock, so the checks on earlier commits never started. All 99 API
> and 20 web tests pass locally; the commands are below.

```bash
make test
```

or, from each package, `npm test`. API tests run against a real MySQL database named `lendsqrpay_test`, which the test setup migrates automatically. The web package uses Vitest with Testing Library.

## Auto-repay load test

```bash
cd api                        # the database is emptied, so its name must end in _load
DB_NAME=lendsqrpay_load npm run migrate
DB_NAME=lendsqrpay_load npx tsx scripts/measure-auto-repay.ts --kill
```

The script seeds 20,000 instalments due at 08:00, starts two real worker processes just before 08:00 and checks every wallet
and loan afterwards. `--kill` ends one worker without warning after a quarter of the work and starts another.

| Due instalments | Workers | Time (limit: 15 min) | Rate | Loans without exactly one attempt | Wallets off the ledger |
| --- | --- | --- | --- | --- | --- |
| 20,000, one worker killed after 5,095 | 2 | **51 s** | 391/s | 0 | 0 |

Measured on a Windows 10 laptop with 8 threads and 8 GB of memory, running MySQL 8.4 with a 256 MB buffer pool and
`innodb_flush_log_at_trx_commit=1`.

## Sample data

The seed script (`api/src/db/seeds`) builds a deterministic snapshot shaped like production:

- 40,000 users, each with one wallet
- 50,000 ledger entries across funding, transfers, fees, disbursements and repayments
- about 6,900 loans: 3,000 overdue, 2,400 active, 1,500 closed

Production holds roughly 50 million ledger rows, so local timings are much smaller than what borrowers see. Use `EXPLAIN` and query counts as well as wall-clock time when you look at performance.

## Architecture

### API

```
api/src
├── app.ts                  Express app: middleware, routers, error handling
├── server.ts               HTTP entry point with graceful shutdown
├── worker.ts               Background worker (overdue sweep, late fees, Auto-repay)
├── config/                 Environment parsing with zod
├── db/                     Knex and Redis clients, migrations, seed
├── integrations/adjutor/   Karma blacklist client
├── jobs/                   Work run by the worker
├── lib/                    Money, dates, ids, errors, logger
├── middleware/             Auth, validation, rate limiting, request context
└── modules/
    ├── auth/               Signup, login, JWT
    ├── wallets/            Wallet summary, ledger, transaction history
    ├── transfers/          Wallet to wallet transfers and fees
    ├── idempotency/        Stored responses for retried requests
    ├── loans/              Applications, schedules, loan views
    ├── repayments/         Taking a repayment, whoever starts it
    ├── auto-repay/         Toggle, attempt times and the attempts themselves
    ├── notifications/      In-app notifications and the channel interface for email or SMS
    ├── webhooks/           Funding notifications from the collections provider
    └── health/             Liveness and readiness
```

Money is stored as `DECIMAL(18,2)` naira. `ledger_entries` is the record of every movement of money; each wallet's balance should always equal the sum of its ledger entries. A loan's repayment schedule lives in the `loans.schedule` JSON column.

### Database design

```mermaid
erDiagram
  users ||--|| wallets : owns
  users ||--o{ loans : borrows
  users ||--o{ idempotency_keys : sends
  users ||--o{ notifications : receives
  wallets ||--o{ ledger_entries : "every movement"
  wallets ||--o{ transfers : "sends or receives"
  wallets ||--o{ funding_events : "funded by"
  loans ||--o{ repayments : "paid by"
  loans ||--o{ late_fee_accruals : "one per instalment per late day"
  loans ||--o{ auto_repay_attempts : "one per time slot"
  loans {
    json schedule "instalments, with late fee totals"
    decimal late_fees
    decimal late_fees_paid
    date late_fees_accrued_on "last Lagos day charged"
    bigint open_loan_user_id UK "generated: one open loan per user"
    bigint duplicate_of_loan_id "borrowers who already had two"
    timestamp auto_repay_next_attempt_at "null when off"
  }
  late_fee_accruals {
    date accrual_date UK "with loan and instalment"
    string rule
    decimal unpaid_principal
    decimal fee
  }
  auto_repay_attempts {
    timestamp scheduled_at UK "with loan"
    enum result
    decimal amount_attempted
    decimal amount_collected
  }
```

These should always hold:

- `wallets.balance` = credits minus debits in `ledger_entries`
- `loans.amount_paid` = sum of `repayments.amount - late_fee_amount` (interest and principal only)
- `loans.late_fees` = sum of `late_fee_accruals.fee` = sum of `lateFee` in the schedule

### Design decisions

- **One lock order.** Anything that moves money locks loans first, then wallets, each by ascending id. See `api/src/db/transaction.ts`.
- **Reads show late fees before the job runs.** `GET /loans/:id` works out today's fee itself, so it is right from midnight.
- **`amountPaid` excludes late fees,** as the running version relies on that. Fees are in `lateFees` and `lateFeesPaid`.
- **Karma outages fail closed.** Signup and lending answer `503` within 5 seconds rather than skip the check.
- **With the flag off, Auto-repay does not exist.** Its endpoints answer `404` and the worker makes no attempts.

### Web

The dashboard follows atomic design:

```
web/components
├── atoms/       shadcn/ui primitives and the smallest pieces (Button, Input, Money, Logo)
├── molecules/   small compositions (FormField, StatTile, TransactionItem, NavLink)
├── organisms/   feature blocks (TransferForm, TransactionsList, RepaymentSchedule, Sidebar)
└── templates/   page layouts (AuthTemplate, DashboardTemplate)
```

Pages under `web/app` compose templates and organisms. Data fetching lives in `web/hooks`. `components.json` points shadcn's `ui` alias at `components/atoms`, so `npx shadcn add <component>` drops new primitives in the right place.

The browser never sees the JWT. `app/api/session` exchanges credentials for an httpOnly cookie, and `app/api/backend/[...path]` forwards requests to the API with the token attached. `proxy.ts` redirects signed-out visitors to `/login`.

## Conventions and contracts

These are rules the rest of the business relies on. Changes must keep them true.

**Time.** Business logic reads the time from `src/lib/clock.ts`, never from `new Date()` or the database's `NOW()`. Setting `CLOCK_START` (an ISO timestamp) starts the API, worker and jobs at that instant, and time moves forward from there; staging uses this to rehearse month-end and due dates. Business days are Africa/Lagos calendar days.

**Money.** Amounts at the API boundary are NGN with at most 2 decimal places. Any amount we compute (fees, interest, instalments, splits) rounds half up to the nearest kobo. For every wallet, the balance equals the sum of its ledger entries at all times.

**Idempotency.** `POST /wallet/transfers` takes an `Idempotency-Key` header. For 24 hours, a request with the same key and the same body gets the same status and body as the first response, including 4xx errors. The same key with a different body gets `422 IDEMPOTENCY_KEY_REUSED`. While the first request is still being processed, a repeat gets `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`. 5xx responses are not stored.

**Mobile compatibility.** Version 3 of the mobile app is in the stores and cannot be updated for six weeks. It calls `GET /wallet/transactions?page=&limit=` and reads `data[]` and `meta { page, limit, total, pages }`. That request and response shape must keep working.

**Compliance.** We must never lend to an identity that Karma blacklists. A Karma result older than one hour must not be used for a lending decision. Signup must respond within 5 seconds.

**Funding webhook.** The collections provider signs every call with `X-Provider-Signature: sha512=<hex>`, an HMAC-SHA512 of the raw request body keyed with `PROVIDER_WEBHOOK_SECRET`. It retries any non-2xx response for up to 24 hours.

**Migrations.** Migrations run against live production data during deploys, while the previous version of the API is still serving traffic. Migrations that may only run once the previous version is fully drained go in files whose name contains `_contract_`; the pipeline runs those in a separate, later step: `npm run migrate` skips pending contract files and `npm run migrate:contract` applies them.

**Jobs.** `npm run job -- <name>` runs a background job once, for example `npm run job -- mark-overdue` or `npm run job -- accrue-late-fees`. The worker runs the same jobs on a schedule.

## API reference

All endpoints except `/auth/*`, `/health/*` and `/webhooks/*` need `Authorization: Bearer <token>`. Errors look like `{ "error": { "code", "message", "details?", "requestId" } }`.

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/auth/signup` | Creates a user and wallet after a Karma blacklist check |
| `POST` | `/auth/login` | Returns a JWT and the user |
| `GET` | `/wallet` | Balance and account details |
| `GET` | `/wallet/transactions` | `page`, `limit`, `sort` query params |
| `POST` | `/wallet/transfers` | Requires an `Idempotency-Key` header |
| `GET` | `/loans` | The borrower's loans |
| `POST` | `/loans` | `{ principal, tenureMonths }`; disburses into the wallet |
| `GET` | `/loans/:id` | Loan with its repayment schedule |
| `POST` | `/loans/:id/repayments` | `{ amount }`; debits the wallet |
| `PUT` | `/loans/:id/auto-repay` | `{ enabled }`; returns the next attempt. Needs `AUTO_REPAY_ENABLED=true`, like the next two |
| `GET` | `/loans/:id/auto-repay/attempts` | Every attempt, newest first |
| `GET` | `/notifications` | In-app notifications, newest first; `limit` query param |
| `POST` | `/webhooks/funding` | Called by the collections provider when a wallet is funded |
| `GET` | `/health/live`, `/health/ready` | Probes |

## Local services

| Service | Port | Notes |
| --- | --- | --- |
| web | 3000 | Next.js dev server |
| api | 4000 | Reloads on change |
| adjutor-mock | 4010 | `POST /__control/latency {"ms": 2000}` changes response time, `POST /__control/mode {"mode": "ok" \| "error" \| "hang"}` simulates outages, `POST /__control/blacklist {"identity": "..."}` blacklists someone. `fraud@example.ng` and `08099999999` start blacklisted |
| mysql | 3306 | user `lendsqrpay` / `lendsqrpay`, root `root` |
| redis | 6378 | |
