# Fixes

All ten tickets are fixed, in the order below: money and access first, then policy, then accuracy and speed. Each has a
`test(LP-…)` commit that fails on the original code, followed by its `fix(LP-…)` commit. Figures for existing damage come
from the seed built by the original code. "Repair" is what I would run in production; only the repairs marked **in a
migration** happen by themselves.

## LP-101: wallets hold NGN 18,450.00 more than the ledger

**Cause.** `createTransfer` credited the receiver on its own connection, outside the transaction. When a later step failed,
the sender was rolled back and the receiver kept the money. One easy way to fail: the API accepts 200-character notes but
the column held 140. Separately, the balance was debited with an unrounded fee while the ledger stored a rounded one.

**Why this fix.** The credit now runs in the transaction, and both wallets are locked in id order so opposite transfers
cannot deadlock. Raising the column to 200 characters alone would hide the symptom and leave every other failure leaking
money. The money helpers no longer default to the global connection, so forgetting the transaction is a type error.

**Find every affected wallet and the exact amount:**

```sql
SELECT w.id AS wallet_id, w.balance, COALESCE(l.total, 0) AS ledger_total, w.balance - COALESCE(l.total, 0) AS off_by
FROM wallets w
LEFT JOIN (
  SELECT wallet_id, SUM(IF(direction = 'credit', amount, -amount)) AS total FROM ledger_entries GROUP BY wallet_id
) l ON l.wallet_id = w.id
WHERE w.balance <> COALESCE(l.total, 0);
```

On the seed: 9 wallets (1864, 4569, 7128, 14144, 18633, 25506, 33630, 34002, 37116), adding up to exactly 18,450.00.

**Repair.** The ledger is right: nobody was debited for this money. For each wallet, lock it, check it is still off by the
same amount, and lower `balance` by `off_by`. Do not add a ledger entry, which would move the ledger away from the truth.
If the money is already spent, the balance cannot go below zero, so Finance must recover or write off the rest. Tell the
customer before their balance changes.

## LP-102: a retried transfer debits twice

**Cause.** The key was looked up, the transfer made, then the response stored, as three separate steps. Two requests
arriving together both found nothing. A crash before the last step had the same effect.

**Why this fix.** A MySQL named lock per user and key covers all API instances and answers `409` at once while the first
request runs. The transfer and its stored response commit together. The obvious alternative, a unique index on
`idempotency_keys`, cannot be added: production already has duplicates, and keys become reusable after 24 hours. 4xx
answers, validation errors included, are now replayed as the README promises, and keys expire after 24 hours. The
dashboard keeps its key until it has a definite answer, and its button is disabled while sending.

**Known gap.** Instances of the old version do not take the lock, so a retry can still double while they are being drained.

**Existing damage.** 12 borrowers, one repeat each: NGN 1,125,000.00 plus NGN 1,200.00 in fees. Find them with:

```sql
SELECT * FROM (
  SELECT k.user_id, k.idempotency_key, t.reference, t.amount, t.fee, t.receiver_wallet_id,
         ROW_NUMBER() OVER (PARTITION BY k.user_id, k.idempotency_key ORDER BY k.id) AS n
  FROM idempotency_keys k JOIN transfers t ON t.reference = k.response_body->>'$.data.reference'
) r WHERE n > 1;
```

**Repair.** Refund amount and fee to the sender with new ledger entries that name the original reference. Recover the amount
from the receiver only where the balance allows and Finance agrees, since they may have spent it in good faith.

## LP-106: transaction history readable across accounts

**Cause.** `GET /wallet/transactions` trusted a `walletId` from the query string. `sort` was also pasted into `ORDER BY`,
which allowed SQL injection and so reached every table.

**Why this fix.** History always comes from the token's wallet, and `sort` is `asc` or `desc`. Rejecting `walletId`
outright would break dashboards already open in browsers, which send their own id, so only someone else's gets a `403`.

**Existing damage.** No data changed, but data may have been read. Search access logs for `walletId` values that differ from
the caller's and for `sort` values other than `asc` and `desc`. That decides whether this is a reportable breach.

## Not on the list: anyone could credit a wallet

`POST /webhooks/funding` never checked `X-Provider-Signature`, although the README says calls are signed. It now verifies
the HMAC over the raw body. In production the service refuses to start without `PROVIDER_WEBHOOK_SECRET` or `JWT_SECRET`
(which used to fall back to `"secret"`). **Set both before deploying.** Then compare `funding_events` with the provider's
own statement: any event they do not know is fraud.

## LP-108: a borrower has two active loans

**Cause.** Two applications sent together both passed the "no open loan" check before either had inserted.

**Why this fix.** Applications from one borrower now queue on the wallet lock, and a unique index on a generated column
makes a second open loan impossible, also for the old version during the rollout. A plain unique index would fail on the
borrowers who already have two, so the migration flags the later loan in `duplicate_of_loan_id` and leaves it out. Lending
now also checks the phone number with Karma, as signup does.

**Existing damage.** Users 4127, 9154, 16630 and 29871, loans disbursed 180 to 300 ms apart. Both loans stay open and
payable. **Repair** is for Risk to decide. I suggest taking back the second principal while it is unspent and waiving its
interest, because the borrower applied once.

## LP-110: repayments fail around 08:00

**Cause.** A deadlock. A repayment locks the loan, then the wallet. The funding webhook locked the wallet, then the loan.
When a salary landed during a repayment each waited for the other, and MySQL cancelled one.

**Why this fix.** Every path now locks loans first, then wallets. Retrying alone, the obvious fix, would hide the 500s but
make them more frequent as traffic grows. A limited retry is there only as a safety net. **Repair:** none, as failed
repayments were fully rolled back.

## LP-103: instalments do not add up

**Cause.** Each instalment was rounded separately and the remainder was dropped.

**Why this fix.** The last instalment takes the remainder. Changing the loan total to match the instalments would alter what
the borrower agreed to. **Repair, in a migration:** 1,488 loans, each off by at most NGN 0.02. The old version keeps
creating such schedules until it is drained, so they are also corrected when read, and the contract migration runs the
repair again.

## LP-104: Lagos borrowers overdue on their due date

**Cause.** Due dates were compared with the database's `NOW()` in UTC, so a loan was late from 01:00 Lagos time on its due
date.

**Why this fix.** Everything compares Lagos calendar days taken from `clock.ts`. Shifting the comparison by a day would only
move the error to another hour. The schedule also counts from the Lagos day of disbursement, and money rows are dated by
the business clock. **Repair, by the job itself:** it returns loans marked too early to `active`. If overdue status is
reported to a credit bureau, those reports need correcting too.

## LP-109: signup hangs when Karma is slow

**Cause.** The call had no time limit, and results were cached for ever in a map that never shrank. The second half also
broke the rule that results older than an hour must not be used for lending.

**Why this fix.** Calls stop after 3 seconds. Results live 55 minutes, at most 10,000 of them. When Karma cannot answer,
signup and lending return `503`. Letting signups through unchecked would keep growth up during an outage, but the README
says an account is created after the check. **Repair:** re-check borrowers with open loans, as some decisions used old
results. The API key was also being written to error logs, so rotate it.

## LP-105: slow transaction history

**Cause.** No index on `ledger_entries.wallet_id`, so every request read the whole table twice and sorted the result. It also
ran up to 100 extra queries per page to find counterparties.

**Why this fix.** An index on `(wallet_id, created_at, id)` finds the page and counts it without touching the table, and one
query loads all counterparties: 3 queries whatever the page size. Cursor paging would be faster on very deep pages, but
version 3 of the mobile app needs `page` and `total`. The index is built online, with writes allowed.

## LP-107: stale balance, or another loan's data

**Cause.** Every loan shared one cache key, and a repayment refreshed nothing.

**Why this fix.** Loans are cached by id, and a repayment refreshes the loan, wallet and history. Turning caching off would
also work, at the cost of a loading state on every page. **Repair:** none.

## Not fixed, and what I would check next

- `POST /loans/:id/repayments` takes no `Idempotency-Key`, so a manual repayment retried on a bad network can be charged
  twice (never beyond what is owed). I would add an optional key, using the code from LP-102.
- `idempotency_keys` is never cleaned up. Rows older than 24 hours can be deleted in small batches.
- Very deep pages of history still walk the index. Measure on 50 million rows before deciding on cursors for mobile v4.
- A daily alert on the LP-101 query, so that Finance is not the first to notice.
