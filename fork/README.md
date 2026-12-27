# DTC-apps/my-actual: fork notes

This is a fork of [actualbudget/actual](https://github.com/actualbudget/actual), self-hosted on
the same VPS as the finance dashboard
([DTC-apps/finance-tracker-dash](https://github.com/DTC-apps/finance-tracker-dash)). Everything
specific to the fork lives in this `fork/` folder, so merging upstream releases never conflicts
with it.

| File                                               | What                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------------- |
| [`vps.md`](vps.md)                                 | Running Actual on the VPS: install, update, backups, moving, troubleshooting |
| [`docker-compose.vps.yml`](docker-compose.vps.yml) | The container settings used on the VPS                                       |
| [`actual-sync/`](actual-sync/README.md)            | The daily bank sync script (`sync.js`) and how to deploy it                  |

## Branches

There are only two branches:

| Branch        | What                                                                                               |
| ------------- | -------------------------------------------------------------------------------------------------- |
| `master`      | An exact mirror of upstream `master`. Never commit to it.                                          |
| `custom/main` | `master` plus **all** custom changes. The only branch with custom changes; the VPS builds from it. |

Custom changes are committed straight to `custom/main`. No feature branches and no pull requests:
when a change is done and checked, commit it on `custom/main` and push. Nothing ever goes to
`actualbudget/actual`.

## Custom changes

| Change                   | Files                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Make payment** button  | `packages/desktop-client/src/components/accounts/`: `MakePaymentButton.tsx`, `MakePaymentForm.tsx`, `makePayment.ts`, `makePayment.test.ts` (new); `Header.tsx`, `Account.tsx` (a few lines each)                                                                                                                                                                                       |
| Fork docs                | `fork/` (new)                                                                                                                                                                                                                                                                                                                                                                           |
| Daily bank sync script   | `fork/actual-sync/` (new): runs on the VPS, not part of the Actual image                                                                                                                                                                                                                                                                                                                |
| **Tag new imports**      | `packages/loot-core/src/server/accounts/sync.ts` (adds the tag), `packages/loot-core/src/shared/tags.ts`, `packages/loot-core/src/types/prefs.ts`; `packages/desktop-client/src/components/settings/ImportedTransactionsTagSettings.tsx` (new), `settings/index.tsx`                                                                                                                    |
| **To review** filter     | `packages/desktop-client/src/components/filters/FiltersMenu.tsx`, `accounts/Header.tsx` (one prop)                                                                                                                                                                                                                                                                                      |
| **Mark as reviewed**     | `packages/desktop-client/src/components/transactions/SelectedTransactionsButton.tsx`, `hooks/useTransactionBatchActions.ts`, `accounts/Account.tsx`, `accounts/Header.tsx` (a few lines each)                                                                                                                                                                                           |
| **Next month's ceiling** | `packages/loot-core/src/server/budget/`: `goal-template.ts`, `category-template-context.ts`, `actions.ts`, `app.ts`; `packages/desktop-client/src/`: `hooks/useNextMonthCeiling.ts`, `components/budget/envelope/budgetsummary/NextMonthCeiling.tsx`, `NextMonthCeilingBreakdown.tsx` (new), `BudgetSummary.tsx`, `components/modals/EnvelopeBudgetSummaryModal.tsx` (a few lines each) |
| GitHub image build       | `.github/workflows/docker-fork.yml` (new): builds `ghcr.io/dtc-apps/actual-server` from `custom/main`                                                                                                                                                                                                                                                                                   |

**Make payment:** on an open account with a negative balance (a credit card or loan), the account
toolbar shows **Make payment**. It opens a form prefilled with the amount owed, a source account
(the first open on-budget account by default) and today's date, and records the payment as a
normal transfer. Your rules are not run on the payment, so they can't change its payee. Desktop
and web only; the mobile layout doesn't have it.

**Tag new imports:** in Settings > General > Importing, **Tag new imports** sets a tag (for
example `#just-imported`) that bank sync and file imports add to the notes of every transaction
they create. Transactions that match ones already in the budget are left alone, and the tag is
never added twice. Empty turns it off; it is stored with the budget, so it syncs across devices.

**To review / Mark as reviewed:** with that tag set, the account pages' **Filter** menu offers
**To review (#tag)**, which shows only the tagged transactions. Select some and choose **Mark as
reviewed** in the selection menu to remove the tag from their notes (the rest of the notes is
kept). Desktop and web only.

**Next month's ceiling:** the current month's budget summary shows the most your budget automations
can ask for next month, and how much money that leaves to spare, even while this month is still
under way. See "Planning for Next Month" in `packages/docs/docs/experimental/budget-automation.md`.
Envelope budgets only, and only with budget automations turned on.

Custom changes prefer new files over edits to upstream files, and never touch the data schema,
migrations or sync logic. The fewer upstream lines they change, the fewer conflicts each update
brings.

## Staying current with upstream

On a computer with a clone of this repo (`upstream` is `https://github.com/actualbudget/actual.git`):

```sh
git remote add upstream https://github.com/actualbudget/actual.git   # once
git fetch upstream
git checkout master && git merge --ff-only upstream/master && git push origin master
git checkout custom/main && git merge master && git push origin custom/main
```

If the last merge has conflicts, they are in the few upstream lines a custom change edits (see the
table above). Then update the VPS: [`vps.md`](vps.md), "Updating Actual".

Releases sometimes upgrade Actual's data. Once the VPS runs a newer version, an older image can't
read the data any more, so take the update only when you mean to.

## Checks before pushing a custom change

From the repo root: `yarn typecheck`, `yarn lint` and `yarn test` (see [`AGENTS.md`](../AGENTS.md)).
Commit messages start with `[AI]` when an AI agent wrote them.
