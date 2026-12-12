# Self-serve Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A newly created group can start its first cycle from the Desk. Invites are capped per group, and the app name in mail and on pages is neutral.

**Architecture:**
- One security-definer RPC, `start_cycle`, creates the cycle, its rules, wallets and periods, then opens month 1, all in one transaction.
- A Desk card reuses the existing rules fields to call it.
- The invite API caps each group at 20 invites a day, before it revokes the old invite.

**Tech Stack:** Supabase Postgres (plpgsql, pgTAP), React 19 + TanStack Query, Vitest, Vercel functions.

**Spec:** `docs/superpowers/specs/2026-12-10-self-serve-groups-design.md`

## Global Constraints

- Branch `feat/self-serve-groups`, worktree `d:\dev\web\vb-groups`. Commit messages have no `Co-Authored-By` trailer.
- Owner asked: "as easy as possible". No wizard, no new settings, no approval step.
- Error codes are raised as the exception message, with errcode `P0001`, or `42501` for `not_admin`. They map to copy in `src/lib/errors.ts`.
- Neutral product name: `Village Banking`.
- Invite cap: 20 per group per rolling 24 hours, checked in `api/invite-member.ts` before the old invite is revoked. Error `invite_limit`, HTTP 429.
- `start_cycle` limits:
  - cycle length (`private.cycle_months`) from 3 to 12, and greater than `closing_months`. The default loan multiples cover months 1–12 only; longer cycles go through `amend_cycle`;
  - `starts_on` no earlier than `current_date - interval '2 months'`;
  - `payout_on` from `starts_on` to `ends_on`;
  - 1 to 5 wallet names, each 1–40 characters after trimming.
- Tests: run only file-scoped tests (`pnpm vitest run <file>`). pgTAP runs in CI (the `db` job): the local DB is not running. Never run the full suite without asking.
- Deploying migrations and pushing email templates to production each need the owner's explicit approval.

## Review Focus

- A double tap on **Start cycle** must not create two active cycles. The group row lock plus the `cycle_already_active` check cover it; pgTAP calls it twice (Task 1).
- An admin of group A passing group B's id must get `not_admin`, never a cycle (Task 1).
- Wallet names given as `[' Airtel ', 'airtel', '']` are trimmed, and blanks are dropped. Case-different duplicates are kept as typed: `wallets` is unique on `(group_id, name)`. Task 1 pins the trim and blank cases.
- A cycle created from the Desk on the first of a month must get periods whose labels start at that month. Task 1 checks that month 1's label equals `to_char(starts_on, 'Mon YYYY')`.
- Once a cycle exists, a member (not an admin) sees the existing "This page is for admins" screen, and the start card never shows to them (Task 3).

---

### Task 1: `start_cycle` RPC

**Files:**
- Create: `supabase/migrations/20261211000100_start_cycle.sql`
- Create: `supabase/tests/database/28_start_cycle.sql`
- Modify: `src/lib/database.types.ts` (the `Functions` block, next to `"create_group"`, same hand-edit style)
- Modify: `src/lib/errors.ts` and `src/lib/errors.test.ts`

**Interfaces:**
- Produces: `public.start_cycle(p_group uuid, p_label text, p_starts_on date, p_ends_on date, p_payout_on date, p_rules jsonb, p_wallets text[]) returns uuid` (the cycle id).
- `p_rules` keys:
  - `min_saving`, `membership_fee`, `penalty_per_day`, `loan_rate`, `excess_rate` (all numeric; rates are fractions);
  - `window_open_day`, `window_close_day`, `closing_months` (int).
  - A missing key keeps the column default.
- Types entry: `"start_cycle": { Args: { p_group: string; p_label: string; p_starts_on: string; p_ends_on: string; p_payout_on: string; p_rules: Json; p_wallets: string[] }; Returns: string }`.
- Error codes: `not_admin`, `cycle_already_active` and `invalid_body`, plus the table check constraints (23514) for out-of-range rule values.

- [ ] **Step 1: Write `28_start_cycle.sql`** in the style of `17_create_group.sql` (use `tests.create_user`, `tests.login_as`, `create_group` to make two groups). Assertions:
  - `has_function_privilege`: `anon` cannot execute; `authenticated` can.
  - The admin of group B calling with group A's id throws `42501`.
  - Happy path:
    - Call: `start_cycle(g, ' Cycle 2027 ', '<first of next month>', '<that + 12 months>', '<that + 11 months + 7 days>', '{"loan_rate":0.2,"closing_months":3}', array[' Airtel ', '', 'MTN'])`.
    - One cycle with `status = 'active'` and label `Cycle 2027`.
    - Its `cycle_rules.loan_rate = 0.2`, `excess_rate = 0.10` (the default), and `closing_months = 3`.
    - The group's wallet names, sorted, are `{Airtel,MTN}`.
    - 12 periods; month 1 has `status = 'open'` and `label = to_char(starts_on, 'Mon YYYY')`; months 2–12 are `planned`.
    - One `audit_log` row with `action = 'cycle.started'`.
  - A second call for the same group throws `P0001` `cycle_already_active`.
  - A fresh group gets `invalid_body` for each of these:
    - 2-month length;
    - 13-month length;
    - length equal to `closing_months` (`'{"closing_months":3}'` with 3 months);
    - `starts_on` 3 months ago;
    - `payout_on` after `ends_on`;
    - wallets `array['', ' ']`;
    - 6 wallets;
    - blank label.

- [ ] **Step 2: Write the migration.** Shape:
  - `language plpgsql security definer set search_path = public, pg_temp`.
  - Take `select … from groups where id = p_group for update` first.
  - Check, in this order: `is_admin`, then an existing active cycle, then the inputs.
  - Insert `cycles`, then `cycle_rules`:
    - `loan_multiples` and `tenor_bands` use the same literals as `private.create_cycle` in `20261008000400_bootstrap.sql`;
    - each rule column is `coalesce((p_rules->>'key')::type, <column default>)`.
  - Compute the length with `private.cycle_months(v_cycle)` after the insert. It raises inside the same transaction, so a failure rolls back.
  - Insert wallets from `select distinct trim(w) from unnest(p_wallets) w where trim(w) <> ''`, with `on conflict (group_id, name) do nothing`.
  - `update cycles set status = 'active'`.
  - `perform private.ensure_periods(v_cycle)`.
  - Set month 1 to `status = 'open'` directly. Don't call `open_period`: it re-checks admin and isn't needed here.
  - `perform private.audit(p_group, 'cycle.started', 'cycles', v_cycle, jsonb_build_object('label', …, 'starts_on', …, 'ends_on', …))`.
  - End with `revoke execute … from public, anon, authenticated; grant execute … to authenticated;`.

- [ ] **Step 3: Add copy to `errors.ts`**, with one assertion in `errors.test.ts` (`invalid_body` already has copy):
  - `cycle_already_active: 'This group already has a running cycle.'`

- [ ] **Step 4: Add the types entry** to `database.types.ts`.

- [ ] **Step 5: Verify.** Run `pnpm vitest run src/lib/errors.test.ts`; expect PASS. Run `pnpm typecheck`; expect no errors. pgTAP runs in CI.

- [ ] **Step 6: Commit.** `git commit -m "feat(db): start_cycle creates and opens a group's first cycle"`

### Task 2: Invite cap

**Files:**
- Modify: `api/invite-member.ts` (between the `member_not_active` check and the revoke at line 42) and `api/invite-member.test.ts`
- Modify: `src/lib/errors.ts` and `src/lib/errors.test.ts`

**Interfaces:**
- Produces: the API answers `429 { error: 'invite_limit' }` when the group already has 20 or more invites with `created_at` in the last 24 hours. The old invite is not revoked, and no mail is sent.
- No migration. Only this API sends mail, so only it needs the cap. RLS `invites_select` already lets admins count their group's invites.

- [ ] **Step 1: Failing API tests** in `invite-member.test.ts`.
  - Add `inviteCount: 0` to `db`. Make the fake query's `gt` return `q`, and make the awaited head-count query resolve `{ count: db.inviteCount, error: null }`.
  - `db.inviteCount = 20`: status 429, body `{ error: 'invite_limit' }`. `db.calls` contains no `'update invites'` and no `'send'`.
  - `db.inviteCount = 19`: status 200.
- [ ] **Step 2: Implement.** Before the revoke:
  ```ts
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const { count, error: countError } = await asCaller.from('invites').select('id', { count: 'exact', head: true }).eq('group_id', member.group_id).gt('created_at', since)
  if (countError) throw countError
  if ((count ?? 0) >= INVITES_PER_DAY) throw new HttpError(429, 'invite_limit')
  ```
  `INVITES_PER_DAY = 20` goes in `api/_lib/invite.ts`, next to `INVITE_TTL_DAYS`. Two requests at the same moment can both pass at 19: accepted at this load.
- [ ] **Step 3: Add copy** `invite_limit: 'This group has sent 20 invites today. Try again tomorrow.'`, with an assertion in `errors.test.ts`.
- [ ] **Step 4: Run** `pnpm vitest run api/invite-member.test.ts src/lib/errors.test.ts`. Expect PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: cap invites at 20 per group per day"`

### Task 3: Start-cycle card on the Desk

**Files:**
- Modify: `src/features/settings/RulesSection.tsx` (export `GROUPS` as `RULE_FIELD_GROUPS`, and drop ` (K)` from the three money labels: a USD or KES group would see the Kwacha sign)
- Modify: `src/features/settings/rulesForm.ts` (add `toRulesPayload` and `defaultStartValues`)
- Create: `src/features/desk/StartCycleCard.tsx`
- Create: `src/features/desk/StartCycleCard.test.tsx`
- Modify: `src/features/desk/DeskPage.tsx:39-41` and `src/features/desk/DeskPage.test.tsx:64-68`
- Test: `src/features/settings/rulesForm.test.ts`

**Interfaces:**
- Consumes: `start_cycle` from Task 1, `validateRules`, and `RulesFormValues`.
- Produces:
  - `toRulesPayload(v: RulesFormValues): { min_saving: number; membership_fee: number; penalty_per_day: number; loan_rate: number; excess_rate: number; window_open_day: number; window_close_day: number; closing_months: number }`. Rates are percent divided by 100, the same conversion `RulesForm.save` uses. Make `RulesForm.save` call it too.
  - `defaultStartValues(today: Date): RulesFormValues`:
    - `label` is ``Cycle ${year of starts_on}``;
    - `starts_on` is the first day of next month;
    - `ends_on` is `starts_on` plus 12 months;
    - `payout_on` is the 8th of the month before `ends_on`;
    - rules default to `min_saving 250`, `membership_fee 50`, `penalty_per_day 50`, `loan_rate_pct 15`, `excess_rate_pct 10`, `window_open_day 5`, `window_close_day 7`, `closing_months 3`.
  - `StartCycleCard({ groupId }: { groupId: string })`.

- [ ] **Step 1: Failing tests in `rulesForm.test.ts`.**
  - `defaultStartValues(new Date(2026, 11, 10))` gives:
    - `starts_on '2027-01-01'`, `ends_on '2028-01-01'`, `payout_on '2027-12-08'`, `label 'Cycle 2027'`;
    - `closing_months '3'`;
    - `validateRules(...)` returns `{}`.
  - `toRulesPayload` turns `loan_rate_pct '15'` into `loan_rate 0.15`.

- [ ] **Step 2: Implement both functions** in `rulesForm.ts`. Use `localISODate` from `@/lib/format` for the dates. Refactor `RulesForm.save` to call `toRulesPayload`.

- [ ] **Step 3: Failing tests in `StartCycleCard.test.tsx`.** Mock `@/lib/supabase` `rpc`, as in `DeskPage.test.tsx`, and use `renderLedger`.
  - It renders heading `Start your first cycle`, the four cycle fields, and a `Wallets` field with value `Airtel, MTN`.
  - The rules fields sit in a `<details>` element headed `Rules`, closed by default.
  - Submitting with defaults calls `rpc('start_cycle', { p_group: 'g1', p_label: 'Cycle 2027', p_starts_on, p_ends_on, p_payout_on, p_rules: toRulesPayload(values), p_wallets: ['Airtel', 'MTN'] })`.
  - Clearing the label shows `Enter a name for the cycle.`, and `rpc` is not called.
  - Wallets `' , '` shows `Enter at least one wallet.`, and `rpc` is not called.
  - The RPC rejects with `cycle_already_active`: the alert shows `This group already has a running cycle.`
  - On success, the `['ledger-cycle', 'g1']` query is invalidated.

- [ ] **Step 4: Implement `StartCycleCard`.**
  - A `Card` with `CardHeader` title `Start your first cycle` and the body text `Set the dates and the wallets members pay into. Rules lock once the cycle starts.`
  - The fields come from `RULE_FIELD_GROUPS`: the "The cycle" group is shown, and the other groups go inside `<details><summary>Rules</summary>…</details>`.
  - Wallets: a `TextField` with label `Wallets` and hint `Mobile money wallets, separated by commas.` Validate with `split(',').map(trim).filter(Boolean)`, requiring a length from 1 to 5; error `Enter at least one wallet.` or `Use 5 wallets or fewer.`
  - Submit through `useMutation`, show errors with `friendlyError`, and on success call `haptic()` and `qc.invalidateQueries({ queryKey: ['ledger-cycle', groupId] })`.

- [ ] **Step 5: Wire it into `DeskPage`.**
  - Replace the `No active cycle` `EmptyState` at `DeskPage.tsx:40` with `<StartCycleCard groupId={group.id} />`.
  - Change the `DeskPage.test.tsx` "no active cycle" test to expect heading `Start your first cycle`.
  - The admin guard at line 97 already keeps members out.

- [ ] **Step 6: Run** `pnpm vitest run src/features/settings src/features/desk/StartCycleCard.test.tsx src/features/desk/DeskPage.test.tsx`. Expect PASS.

- [ ] **Step 7: Commit.** `git commit -m "feat(desk): start your first cycle from the desk"`

### Task 4: Neutral app name

**Files:**
- Modify: `supabase/templates/{confirmation,email_change,invite,magic_link,reauthentication,recovery}.html`
- Modify: `supabase/config.toml:249-269` (subjects)
- Modify: `src/features/legal/TermsPage.tsx:57,121` and `src/features/legal/TermsPage.test.tsx`
- Modify: `src/features/exports/{memberWorkbook,monthWorkbook,periodWorkbook}.ts` (`wb.creator`)
- Modify: `src/features/group/CreateGroupPage.tsx:123` (placeholder `e.g. Chilenje Savers`)
- Modify: `vite.config.ts:24` (manifest description) and `README.md:3`
- Leave alone: `bootstrap.sql`, `04_bootstrap.sql`, test fixtures, and the `scripts/` loaders. Those name our own group.

- [ ] **Step 1: Replace the name** with `Village Banking` in the templates and subjects. Keep the meaning: "You're invited to Premium Village Banking" becomes "You're invited to Village Banking". The invite email can't know the group name, because GoTrue templates only get `.Email`, `.ConfirmationURL` and `.RedirectTo`.
- [ ] **Step 2: Terms.**
  - Line 57: "This app keeps the records of your village banking group, a savings group run by its members."
  - Line 121: "Your group decides how your information is used."
  - Update the matching `TermsPage.test.tsx` assertions.
- [ ] **Step 3: Set `wb.creator = 'Village Banking'`** in the three workbooks. Update the manifest description to `Savings, declarations and loans for village banking groups.`
- [ ] **Step 4: Check and run.**
  - `git grep -n "Premium Village Banking" -- src supabase/templates supabase/config.toml vite.config.ts` must list only test fixtures.
  - Run `pnpm vitest run src/features/legal src/features/exports src/features/group/CreateGroupPage.test.tsx`. Expect PASS.
- [ ] **Step 5: Commit.** `git commit -m "chore: neutral app name in mail, terms and exports"`

### Task 5: Ship (each step needs the owner's approval)

- [ ] **Step 1:** Push the branch, open the PR and wait for CI. The `db` job runs pgTAP 28.
- [ ] **Step 2:** After merge: dry-run, then apply the migration.
  ```
  node_modules/.bin/supabase db push --db-url "$SUPABASE_DB_URL" --dry-run
  node_modules/.bin/supabase db push --db-url "$SUPABASE_DB_URL" --yes
  ```
- [ ] **Step 3:** Push the email templates and subjects to the hosted project through the Management API. This needs a new, valid `SUPABASE_ACCESS_TOKEN`; it's blocked until the owner replaces it.
- [ ] **Step 4:** Check in the Supabase dashboard (Auth, then SMTP settings) that the project sends through its own mail server and note its hourly limit. The per-group cap doesn't stop many throwaway accounts; the project-wide mail limit does, and our own sign-in mail shares it.
- [ ] **Step 5:** Smoke test with a throwaway Google account:
  1. Sign up.
  2. Create a group.
  3. Start a cycle.
  4. Check that month 1 is open on the Desk.
