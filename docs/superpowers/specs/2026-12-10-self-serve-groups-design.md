# Self-serve groups: sign up, create a group, start a cycle

Date: 2026-12-10. Status: draft for approval.

## Intent

Anyone can sign up. A new account either follows an invite link into an existing group, or creates its own group and
runs village banking in the app without help from us. The owner asked for the simplest version: no wizard, no new
settings, no approval step.

## What already works

- Sign-up is open in production (Google, magic link, email). `disable_signup` is false.
- An account with no group lands on `NoGroupScreen`. It offers **Create a new group** or **ask your treasurer for an
  invite**. These are the only two ways forward.
- `create_group` makes the group and the caller its owner and admin. One group per person
  (`20261010002000_one_group_per_member.sql`).
- Invites (`api/invite-member.ts`, `/invite/:token`) link an account to a member row.
- RLS keeps every group's rows to its own members. Proof files go through `api/proof.ts` with the caller's RLS.

## What blocks a new group today

1. **No way to start a cycle.** The ledger reads only an `active` cycle (`useLedgerCycle`). Only the import RPC sets a
   cycle active. `private.create_cycle` exists but no app role can call it.
2. **No wallets.** Declarations, loans and approvals need an active wallet. Only the import RPC creates wallets
   (`Airtel`, `MTN`), and no app role can insert one.
3. **Our name on their mail.** The auth email templates, Terms page and install hint say "Premium Village Banking".
   Another group's invites would arrive under our group's name.

## Approaches considered

- **A. One "Start your first cycle" card on the Desk (picked).** It shows only when the group has no active cycle. It
  needs one form and one RPC, reuses the rules fields we already have, and runs once a year.
- B. A setup wizard right after creating the group. It's smoother the first time but adds 3–4 screens. Rejected: it
  makes the app more complicated.
- C. We set cycles up by script for each new group. Rejected: not self-serve.

## Design

### 1. `public.start_cycle` (one migration)

`start_cycle(p_group uuid, p_label text, p_starts_on date, p_ends_on date, p_payout_on date, p_rules jsonb, p_wallets text[])`
returns the cycle id. It is a security definer and executable by `authenticated`. In one transaction it:

- refuses unless `is_admin(p_group)` (`not_admin`, 42501);
- refuses if the group already has an `active` cycle (`cycle_already_active`);
- validates its inputs:
  - the length (`private.cycle_months`) is between 3 and 12 and greater than `closing_months` (the default loan multiples stop at month 12; longer cycles use `amend_cycle`);
  - `p_starts_on` is no more than 2 months in the past;
  - `p_payout_on` is on or before `ends_on`;
  - at least one non-blank wallet name, with 5 at most (`invalid_body`);
- inserts the cycle and its `cycle_rules`. The rules use the column defaults, overlaid with the editable keys in
  `p_rules` (`min_saving`, `loan_rate`, `excess_rate`, `penalty_per_day`, `membership_fee`, `window_close_day`,
  `closing_months`). `loan_multiples` and `tenor_bands` use the same defaults as `private.create_cycle`;
- inserts the wallets (`on conflict do nothing`);
- sets the cycle to `active`, runs `private.ensure_periods`, and opens month 1 with its default deadline;
- writes an audit row (`cycle.started`).

The existing `open_period`, `close_month` and `amend_cycle` handle everything after that. The rules lock once the cycle
is active, as they already do; `amend_cycle` is the only way to change them.

### 2. Desk card and form (one component)

On the Desk, if `useLedgerCycle` returns `cycle: null` and the caller is an admin, show **Start your first cycle**.
The form has:

- **Cycle name** (default `Cycle <year>`);
- **Starts on** (default: the 1st of next month);
- **Ends on** (default: 12 months later);
- **Payout day** (default: the 8th of the last month);
- **Wallets**: one text field, comma-separated, default `Airtel, MTN`;
- **Rules**: a collapsed section of the existing `rulesForm` fields, prefilled with the defaults.

On success, invalidate `ledger-cycle` and land on the open month 1.

### 3. Neutral app name

Replace "Premium Village Banking" with a neutral product name in:

- `supabase/templates/*.html` and the subjects in `config.toml`;
- `TermsPage`, the `CreateGroupPage` placeholder, the PWA manifest description and README.

The Excel workbooks' `creator` becomes the neutral name. The hosted project's email templates are
pushed through the Management API, which needs a valid `SUPABASE_ACCESS_TOKEN`; ours is invalid today.

### 4. Invite cap (abuse guard)

`api/invite-member.ts` sends mail on our project's shared quota. Before it revokes the member's old invite, it counts
the group's invites from the last 24 hours and answers `429 invite_limit` at 20. Checking before the revoke means a
refused re-invite leaves the old link working. A one-line message in the invite sheet explains it.

## Loopholes reviewed

| # | Loophole | Risk | Handling |
|---|----------|------|----------|
| 1 | A stranger's group uses invites to spam any email address | It burns the shared GoTrue mail quota, so Premium VB's own sign-in and invite mail stops | Invite cap (§4) stops casual misuse only: many throwaway accounts still get 20 each. The real limit is the project's mail rate limit; check custom SMTP before launch |
| 2 | Invite and auth mail say "Premium Village Banking" for every group | Members of other groups are confused, and the mail looks like impersonation of our group | Neutral name (§3) |
| 3 | Throwaway accounts create many empty groups | DB clutter only. One group per account; GoTrue limits sign-ups per IP | Accepted. Add a captcha only if it happens |
| 4 | `start_cycle` called twice (double tap, two admins) | Two active cycles | `cycle_already_active` check, plus a lock on the group row |
| 5 | Backdated start, so months open in the past with penalties | Wrong penalties | Start no more than 2 months back (§1) |
| 6 | Cycle shorter than the closing months | No month allows loans | cycle length > `closing_months` (§1) |
| 7 | Rules can't be fixed after a mistake | The owner is stuck with a wrong rate | Unchanged: `amend_cycle` exists. The form shows the rules before submit |
| 8 | No wallets, so nothing can be declared | Group is stuck | `start_cycle` creates them (§1) |
| 9 | Premium VB member creates a second group | Blocked by one-group-per-person; they must leave first | Unchanged, by design |
| 10 | Invite to an account already in another group | Refused today (`already_in_group`) | Unchanged |
| 11 | Group named "Premium Village Banking" by a stranger | Confusion only; groups are isolated | Accepted |
| 12 | Planned "Cycle 2027" on our group | `start_cycle` is only offered with no active cycle; our group has one | Not affected |

## Non-goals

- Payments, billing or plans for groups.
- Changing the rule engine per group: payment order, excess formula and loan bands stay as they are.
- Owner transfer, deleting a group, leaving as owner.
- Password sign-up form (Google and magic link already create accounts).
- A captcha or an approval step for new groups.

## Tests

- pgTAP `28_start_cycle.sql`:
  - anon and non-admin refused;
  - happy path creates the cycle, rules, wallets and periods, and opens month 1;
  - second call refused;
  - bad months, dates and wallets refused.
- Vitest:
  - the start-cycle form (validation, RPC payload);
  - the Desk shows the card only for an admin with no active cycle;
  - the invite cap returns 429.
- Run file-scoped only; the full suite needs approval.

## Left to the builder

The exact neutral product name: until the owner picks one, use "Village Banking".
