# Design

## Late fees

| Option | For | Against |
| --- | --- | --- |
| A. Move the schedule to an `instalments` table | Easy to query and constrain | The running version only writes the JSON, so both copies need triggers or constant syncing, with money at stake |
| **B. Keep the JSON, add fee fields to it, plus an audit table (chosen)** | One source of truth. The running version copies unknown fields, so either version's repayment is correct in the other | Instalments stay hard to query in SQL |
| C. Work fees out on every read | Nothing to store | No record of what was charged. Past fees change when principal does |

Late fees are kept apart from `amountPaid`, which the running version uses to close instalments. It allocates only to
interest and principal, so its repayments leave fees owing. If it closes a loan that owes fees, the accrual job reopens it.

**Deploy order.** (1) `npm run migrate`: adds columns and tables, then backfills from the original due dates. (2) Deploy
workers, then API instances. (3) When no old instance is left, `npm run migrate:contract`: repairs what the old version
wrote last and forbids closed loans with unpaid fees. `migrate` never runs a `_contract_` file.

**Audit.** Every fee is one row in `late_fee_accruals` for one instalment and one Lagos day, with the unpaid principal, the
rate, the fee, the running total, the cap and the rule's name (`late-fee-v1`). Finance can recompute any row by hand, and
the rows of a loan add up to `loans.late_fees`. `repayments.late_fee_amount` shows which payment settled them.

## Auto-repay: exactly once

One attempt is **one database transaction**. It locks the loan, checks that its next attempt time has come, brings fees up
to date, locks the wallet, debits it, writes the ledger, allocates the money, records the attempt and notification, and sets
the next attempt time.

- **Two workers:** the second skips the locked loan. Later it finds the attempt time already moved. A unique key on (loan,
  slot) is the backstop.
- **Manual repayment at the same moment:** it uses the same loan lock, so whichever is second sees what is left to pay.
- **Crash:** MySQL undoes the whole transaction, and the loan is still due for the next poll.
- **Turned off mid-attempt:** the change waits for the lock, so that attempt finishes and no other starts.

**Decisions where the brief is silent.** An attempt collects everything due so far, oldest first. If workers were down at
08:00, the attempt runs once when they return. The Lagos day is read once, after the lock, so a run past midnight includes
the new day's fee. Paying early moves the next attempt to the next instalment.

**Gave up:** a job queue. Polling an indexed column adds up to 2 seconds of delay but leaves no second system to disagree
with the database.

**Before all 40,000 borrowers:** roll out by percentage, with an automatic stop if collected amounts and ledger debits
ever differ. A mistake here takes money from everyone at 08:00.
