-- The closing months: the last months of a cycle are for repaying and clearing balances before the payout.
-- In them no new loans are given and no excess is charged; members can still save, but new savings earn no interest
-- share. The group's standard is 3 months, so it is the default; a treasurer can change it while a cycle is planned.
--
--   * cycle_rules.closing_months (0..12, default 3).
--   * private.last_earning_month(cycle): the amended last_earning_month if set, else the cycle's months less the closing
--     months. close_figures uses it for the excess and the interest share; send_loan and loan_check refuse loans after it.
--   * send_loan also refuses a loan in the last month of a cycle of any length, not only month 12.

alter table public.cycle_rules add column closing_months int not null default 3 check (closing_months between 0 and 12);
comment on column public.cycle_rules.closing_months is
  'The last months of the cycle with no new loans and no excess charge. last_earning_month, when set by amend_cycle, wins.';
grant insert (closing_months), update (closing_months) on public.cycle_rules to authenticated;

create or replace function private.last_earning_month(p_cycle uuid) returns int
language sql stable set search_path = public, pg_temp as $$
  select coalesce(r.last_earning_month, greatest(private.cycle_months(p_cycle) - r.closing_months, 0))
  from cycle_rules r where r.cycle_id = p_cycle
$$;
revoke all on function private.last_earning_month(uuid) from public, anon, authenticated;

create or replace function public.send_loan(p_member uuid, p_principal numeric, p_wallet uuid,
  p_reason text default null, p_fee numeric default 0)
returns public.loans
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_m members;
  v_p periods;
  v_r cycle_rules;
  v_multiple numeric;
  v_cum numeric;
  v_owed numeric;
  v_unpaid numeric;
  v_paid_this_month numeric;
  v_cap_warning text;
  v_arrears text;
  v_interest numeric;
  v loans;
begin
  select * into v_m from members where id = p_member;
  if not found then raise exception 'member_not_found' using errcode = 'P0001'; end if;
  if not is_admin(v_m.group_id) then raise exception 'not_admin' using errcode = '42501'; end if;
  -- NaN and Infinity sort above every number, so the range test refuses them; 9999999999.99 is the column's limit.
  if p_principal is null or not (p_principal > 0 and p_principal <= 9999999999.99) or p_principal <> round(p_principal, 2)
     or p_fee is null or not (p_fee >= 0 and p_fee <= 9999999999.99) or p_fee <> round(p_fee, 2) then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if length(trim(coalesce(p_reason, ''))) > 500 then raise exception 'invalid_note' using errcode = 'P0001'; end if;
  if v_m.status <> 'active' then raise exception 'member_not_active' using errcode = 'P0001'; end if;
  -- One send at a time per group: the lock makes the cash check and the send a single step, so two treasurers
  -- sending at once cannot both spend the same kwacha. close_month takes the same lock. Lock order is the month, then
  -- nothing else: declarations lock the member row and then the declaration (or the month FOR SHARE), never the reverse.
  select * into v_p from periods where group_id = v_m.group_id and status = 'open' for update;
  if not found then raise exception 'period_not_open' using errcode = 'P0001'; end if;
  select * into v_r from cycle_rules where cycle_id = v_p.cycle_id;
  select (x ->> 'multiple')::numeric into v_multiple
    from jsonb_array_elements(v_r.loan_multiples) x
   where v_p.month_index between (x ->> 'from_month')::int and (x ->> 'to_month')::int
   limit 1;
  if v_p.month_index >= private.cycle_months(v_p.cycle_id) or v_p.month_index > private.last_earning_month(v_p.cycle_id)
     or coalesce(v_multiple, 0) = 0 then raise exception 'loans_closed' using errcode = 'P0001'; end if;
  -- App-entered loans name an active wallet of the group (imported history has none, and does not come through here).
  if not exists (select 1 from wallets w where w.id = p_wallet and w.group_id = v_m.group_id and w.active) then
    raise exception 'wallet_not_found' using errcode = 'P0001';
  end if;
  if p_principal > private.lending_cash(v_p.id) then raise exception 'insufficient_cash' using errcode = 'P0001'; end if;

  -- Cap: what is still owed on loans + this loan ≤ multiple × cumulative savings including this month's saving.
  -- Excess and penalties owed are not loans and do not count.
  v_cum := coalesce((select sum(l.amount) from private.ledger_lines l
                     where l.member_id = p_member and l.cycle_id = v_p.cycle_id and l.kind = 'saving'
                       and l.month_index <= v_p.month_index), 0);
  v_owed := private.loans_owed(p_member, v_p.id);
  if v_owed + p_principal > v_multiple * v_cum then
    v_cap_warning := format('Over the cap: owes K%s, new loan K%s, cap K%s (%s x savings of K%s)',
                            round(v_owed, 2), round(p_principal, 2), round(v_multiple * v_cum, 2), v_multiple, round(v_cum, 2));
    if coalesce(trim(p_reason), '') = '' then raise exception 'over_cap_needs_reason' using errcode = 'P0001'; end if;
  end if;
  -- Arrears: previous month's minimum minus payments received so far THIS month.
  -- A member has cleared arrears if they already paid this month even before the close.
  select coalesce(sum(l.amount), 0) into v_paid_this_month
    from private.ledger_lines l
   where l.period_id = v_p.id and l.member_id = p_member and l.kind = 'payment';
  select s.next_minimum into v_unpaid
    from periods prev join statements s on s.period_id = prev.id and s.member_id = p_member
   where prev.cycle_id = v_p.cycle_id and prev.month_index = v_p.month_index - 1;
  if coalesce(v_unpaid, 0) - v_paid_this_month > 0 then
    v_arrears := format('K%s of last month''s minimum unpaid (K%s due, K%s paid so far); already owes K%s in all',
                        round(coalesce(v_unpaid, 0) - v_paid_this_month, 2), round(coalesce(v_unpaid, 0), 2),
                        round(v_paid_this_month, 2), round(greatest(private.member_balance(p_member, v_p.id), 0), 2));
  end if;

  v_interest := round(p_principal * v_r.loan_rate, 2);
  v := private.schedule_loan(v_p.id, p_member, p_principal, v_interest, p_wallet, clock_timestamp());
  update loans set cap_warning = v_cap_warning, arrears_warning = v_arrears, approved_reason = nullif(trim(p_reason), '')
   where id = v.id returning * into v;

  insert into entries (group_id, period_id, member_id, kind, amount, loan_id, wallet_id, source, created_by)
  values (v_m.group_id, v_p.id, p_member, 'loan_sent', p_principal, v.id, p_wallet, 'app', auth.uid());
  if v_interest > 0 then
    insert into entries (group_id, period_id, member_id, kind, amount, loan_id, source, created_by)
    values (v_m.group_id, v_p.id, p_member, 'loan_interest', v_interest, v.id, 'app', auth.uid());
  end if;
  -- The transfer fee is paid from the fee pot (members' declared fees), never from lending cash.
  if p_fee > 0 then
    insert into entries (group_id, period_id, member_id, kind, amount, loan_id, wallet_id, source, created_by)
    values (v_m.group_id, v_p.id, null, 'payout_fee', p_fee, v.id, p_wallet, 'app', auth.uid());
  end if;

  perform private.audit(v_m.group_id, 'loan.sent', 'loans', v.id, jsonb_build_object(
    'member_id', p_member, 'principal', p_principal, 'interest', v_interest, 'term_months', v.term_months,
    'fee', p_fee, 'cap_warning', v_cap_warning, 'arrears_warning', v_arrears, 'reason', nullif(trim(p_reason), '')));
  return v;
end $$;

create or replace function public.loan_check(p_member uuid, p_principal numeric default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_m members;
  v_p periods;
  v_r cycle_rules;
  v_multiple numeric;
  v_open boolean;
  v_cash numeric;
  v_cum numeric;
  v_owed numeric;
  v_cap numeric;
  v_unpaid numeric;
  v_paid_this_month numeric;
  v_arrears text;
  v_term int;
  v_out jsonb;
begin
  select * into v_m from members where id = p_member;
  if not found then raise exception 'member_not_found' using errcode = 'P0001'; end if;
  if not is_admin(v_m.group_id) then raise exception 'not_admin' using errcode = '42501'; end if;
  if v_m.status <> 'active' then raise exception 'member_not_active' using errcode = 'P0001'; end if;
  if p_principal is not null
     and (not (p_principal > 0 and p_principal <= 9999999999.99) or p_principal <> round(p_principal, 2)) then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  select * into v_p from periods where group_id = v_m.group_id and status = 'open';
  if not found then raise exception 'period_not_open' using errcode = 'P0001'; end if;
  select * into v_r from cycle_rules where cycle_id = v_p.cycle_id;

  select (x ->> 'multiple')::numeric into v_multiple
    from jsonb_array_elements(v_r.loan_multiples) x
   where v_p.month_index between (x ->> 'from_month')::int and (x ->> 'to_month')::int
   limit 1;
  v_open := v_p.month_index < private.cycle_months(v_p.cycle_id) and v_p.month_index <= private.last_earning_month(v_p.cycle_id)
            and coalesce(v_multiple, 0) > 0;
  v_cash := private.lending_cash(v_p.id);
  v_cum := coalesce((select sum(l.amount) from private.ledger_lines l
                     where l.member_id = p_member and l.cycle_id = v_p.cycle_id and l.kind = 'saving'
                       and l.month_index <= v_p.month_index), 0);
  v_owed := private.loans_owed(p_member, v_p.id);
  v_cap := coalesce(v_multiple, 0) * v_cum;

  -- Arrears: the same sentence send_loan stores (previous month's minimum less payments received so far this month).
  select coalesce(sum(l.amount), 0) into v_paid_this_month
    from private.ledger_lines l
   where l.period_id = v_p.id and l.member_id = p_member and l.kind = 'payment';
  select s.next_minimum into v_unpaid
    from periods prev join statements s on s.period_id = prev.id and s.member_id = p_member
   where prev.cycle_id = v_p.cycle_id and prev.month_index = v_p.month_index - 1;
  if coalesce(v_unpaid, 0) - v_paid_this_month > 0 then
    v_arrears := format('K%s of last month''s minimum unpaid (K%s due, K%s paid so far); already owes K%s in all',
                        round(coalesce(v_unpaid, 0) - v_paid_this_month, 2), round(coalesce(v_unpaid, 0), 2),
                        round(v_paid_this_month, 2), round(greatest(private.member_balance(p_member, v_p.id), 0), 2));
  end if;

  v_out := jsonb_build_object(
    'period_id', v_p.id, 'label', v_p.label, 'month_index', v_p.month_index, 'loans_open', v_open,
    'lending_cash', v_cash, 'multiple', coalesce(v_multiple, 0), 'cum_savings', v_cum, 'loans_owed', v_owed,
    'cap', v_cap, 'headroom', v_cap - v_owed, 'arrears', v_arrears);

  if p_principal is not null then
    -- The term is the tenor band for the size, shortened so the last instalment falls by the cycle's last month (as
    -- schedule_loan does).
    select (b ->> 'months')::int into v_term
      from jsonb_array_elements(v_r.tenor_bands) with ordinality as x(b, i)
     where b ->> 'max' is null or p_principal <= (b ->> 'max')::numeric
     order by i
     limit 1;
    v_term := least(coalesce(v_term, 1), private.cycle_months(v_p.cycle_id) - v_p.month_index);
    v_out := v_out || jsonb_build_object(
      'principal', p_principal, 'interest', round(p_principal * v_r.loan_rate, 2),
      'term_months', case when v_term < 1 then null else v_term end,
      'over_cap', v_owed + p_principal > v_cap, 'insufficient_cash', p_principal > v_cash);
  end if;
  return v_out;
end $$;

create or replace function private.close_figures(p_period uuid, p_imported boolean default false) returns jsonb
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_p periods;
  v_r cycle_rules;
  v_prev_id uuid;
  v_prev_gs group_statements;
  v_received numeric;
  v_savings numeric;
  v_loans numeric;
  v_fee_in numeric;
  v_fee_out numeric;
  v_meet_in numeric;
  v_opening numeric;
  v_idle numeric;
  v_excess numeric;
  v_out jsonb;
begin
  select * into v_p from periods where id = p_period;
  if not found then raise exception 'period_not_open' using errcode = 'P0001'; end if;
  select * into v_r from cycle_rules where cycle_id = v_p.cycle_id;
  select id into v_prev_id from periods where cycle_id = v_p.cycle_id and month_index = v_p.month_index - 1;
  select * into v_prev_gs from group_statements where period_id = v_prev_id;

  -- Step 2, cash. Payments for last month's statement arrive in this month's window. Transfer fees and membership
  -- sit in their own pots and never touch lending cash.
  select coalesce(sum(amount) filter (where kind = 'payment'), 0),
         coalesce(sum(amount) filter (where kind = 'saving'), 0),
         coalesce(sum(amount) filter (where kind = 'loan_sent'), 0),
         coalesce(sum(amount) filter (where kind = 'txn_fee'), 0),
         coalesce(sum(amount) filter (where kind = 'payout_fee'), 0),
         coalesce(sum(amount) filter (where kind = 'membership'), 0)
    into v_received, v_savings, v_loans, v_fee_in, v_fee_out, v_meet_in
    from private.ledger_lines where period_id = p_period;
  v_opening := coalesce(v_prev_gs.idle_cash, 0) + v_received;
  v_idle := v_opening + v_savings - v_loans;
  -- Step 3, the excess charge: the cycle's rate (10%) of idle lending cash, to the ngwee. None after the last earning
  -- month (the group stops charging excess once it stops lending).
  v_excess := case when v_p.month_index > private.last_earning_month(v_p.cycle_id) then 0
                   else round(v_r.excess_rate * greatest(v_idle, 0), 2) end;

  with mem as (
    select m.id, m.short_name, coalesce(ms.defaulted, false) as defaulted
    from members m
    left join member_status ms on ms.member_id = m.id and ms.cycle_id = v_p.cycle_id
    where m.group_id = v_p.group_id
      and (m.status = 'active'
           or exists (select 1 from private.ledger_lines x where x.member_id = m.id and x.cycle_id = v_p.cycle_id))
  ),
  lines as (
    select l.* from private.ledger_lines l
    where l.cycle_id = v_p.cycle_id and l.month_index <= v_p.month_index and l.member_id is not null
  ),
  sums as (
    select mem.id, mem.short_name, mem.defaulted,
      coalesce(sum(l.amount) filter (where l.kind = 'saving' and l.month_index = v_p.month_index), 0) as saving,
      coalesce(sum(l.amount) filter (where l.kind = 'saving'), 0) as cum_savings,
      -- Savings that earn interest: none deposited after the last earning month.
      coalesce(sum(l.amount) filter (where l.kind = 'saving'
                                       and l.month_index <= private.last_earning_month(v_p.cycle_id)), 0) as earning_savings,
      coalesce(sum(l.amount) filter (where l.kind = 'payment' and l.month_index = v_p.month_index), 0) as paid_total,
      coalesce(sum(l.amount) filter (where l.kind = 'loan_sent' and l.month_index = v_p.month_index), 0) as principal_sent,
      coalesce(sum(l.amount) filter (where l.kind = 'loan_interest' and l.month_index = v_p.month_index), 0) as interest_charged,
      coalesce(sum(l.amount) filter (where l.kind = 'penalty' and l.month_index = v_p.month_index), 0) as penalties_charged,
      -- This month's excess and interest shares are what the close produces, so a replay of a closed month ignores
      -- the ones already booked; only corrections posted this month (and an import's own excess) are inputs.
      coalesce(sum(l.amount) filter (where l.kind = 'excess_charge' and l.month_index = v_p.month_index
                                       and l.source = 'correction'), 0) as excess_adjust,
      coalesce(sum(l.amount) filter (where l.kind = 'excess_charge' and l.month_index = v_p.month_index
                                       and l.source = 'import'), 0) as excess_imported,
      coalesce(sum(l.amount) filter (where l.kind = 'interest_share' and l.month_index = v_p.month_index
                                       and l.source = 'correction'), 0) as share_adjust,
      coalesce(sum(l.amount) filter (where l.kind = 'excess_charge' and l.month_index < v_p.month_index), 0) as excess_before,
      coalesce(sum(l.amount) filter (where l.kind = 'penalty'), 0) as penalties_to_date,
      coalesce(sum(l.amount) filter (where l.kind = 'loan_interest'), 0) as interest_to_date
    from mem left join lines l on l.member_id = mem.id
    group by mem.id, mem.short_name, mem.defaulted
  ),
  -- What earlier statements of this cycle already applied, bucket by bucket.
  earlier as (
    select s.member_id,
           sum(s.paid_to_excess) as exc_paid, sum(s.paid_to_penalties) as pen_paid,
           sum(s.paid_to_interest) as int_paid, sum(s.paid_to_principal) as pri_paid
    from statements s join periods p on p.id = s.period_id
    where p.cycle_id = v_p.cycle_id and p.month_index < v_p.month_index
    group by s.member_id
  ),
  prev as (
    select s.member_id, s.closing_owed, s.next_minimum, s.interest_earned_to_date
    from statements s where s.period_id = v_prev_id
  ),
  -- Step 3, the split: by cumulative savings including this month's deposit, every member billed (arrears and
  -- defaulters too), each share cut to the ngwee; the remainder goes to the largest saver so the parts sum exactly.
  ex1 as (
    select s.id,
           case when p_imported then s.excess_imported
                else coalesce(trunc(v_excess * s.cum_savings / nullif(sum(s.cum_savings) over (), 0), 2), 0) end as share,
           row_number() over (order by s.cum_savings desc, s.short_name) as rnk,
           sum(s.cum_savings) over () as total_cum
    from sums s
  ),
  ex as (
    select ex1.id,
           ex1.share + case when ex1.rnk = 1 and not p_imported and ex1.total_cum > 0
                            then v_excess - sum(ex1.share) over () else 0 end as share
    from ex1
  ),
  due as (
    select s.*, ex.share as excess_share, ex.share + s.excess_adjust as excess_charged,
           s.excess_before + ex.share + s.excess_adjust - coalesce(pr.exc_paid, 0) as exc_due,
           s.penalties_to_date - coalesce(pr.pen_paid, 0) as pen_due,
           s.interest_to_date - coalesce(pr.int_paid, 0) as int_due,
           coalesce(pr.int_paid, 0) as int_paid_before,
           coalesce(pr.pri_paid, 0) as pri_paid_before
    from sums s join ex on ex.id = s.id left join earlier pr on pr.member_id = s.id
  ),
  -- Step 4, payments: excess, then penalties, then loan interest, then principal. Whatever is left (or a reversal,
  -- when a correction makes the month's payments negative) goes to principal; beyond the debt it is a credit.
  a1 as (select d.*, case when d.paid_total > 0 then least(d.paid_total, greatest(d.exc_due, 0)) else 0 end as to_exc from due d),
  a2 as (select a1.*, case when a1.paid_total > 0 then least(a1.paid_total - a1.to_exc, greatest(a1.pen_due, 0)) else 0 end as to_pen
         from a1),
  a3 as (select a2.*, case when a2.paid_total > 0 then least(a2.paid_total - a2.to_exc - a2.to_pen, greatest(a2.int_due, 0)) else 0 end
                as to_int
         from a2),
  alloc as (select a3.*, a3.paid_total - a3.to_exc - a3.to_pen - a3.to_int as to_pri from a3),
  -- Payments always clear the oldest loan first, so everything paid to interest and to principal so far fills the
  -- member's loans in the order they were sent. That gives each loan's remaining balance without storing one.
  loan_amounts as (
    select l.id as loan_id, l.member_id, l.sent_at,
           coalesce(sum(x.amount) filter (where x.kind = 'loan_sent'), 0) as principal,
           coalesce(sum(x.amount) filter (where x.kind = 'loan_interest'), 0) as interest
    from loans l
    join periods lp on lp.id = l.period_id
    left join private.ledger_lines x on x.loan_id = l.id and x.month_index <= v_p.month_index
    where lp.cycle_id = v_p.cycle_id and lp.month_index <= v_p.month_index
    group by l.id, l.member_id, l.sent_at
  ),
  loan_left as (
    select la.loan_id, la.member_id, la.sent_at,
           (la.interest - least(la.interest, greatest(0, a.int_paid_before + a.to_int - coalesce(sum(la.interest) over w, 0))))
         + (la.principal - least(la.principal, greatest(0, a.pri_paid_before + a.to_pri - coalesce(sum(la.principal) over w, 0))))
           as remaining
    from loan_amounts la join alloc a on a.id = la.member_id
    window w as (partition by la.member_id order by la.sent_at, la.loan_id rows between unbounded preceding and 1 preceding)
  ),
  -- Next month's instalments on loans still owing, each capped at what that loan still owes (a waiver or an early
  -- payment shortens the schedule rather than asking for money that is not owed).
  next_due as (
    select ll.member_id, sum(least(i.amount_due, greatest(ll.remaining, 0))) as amount
    from loan_left ll
    join loan_instalments i on i.loan_id = ll.loan_id
    join periods np on np.id = i.period_id and np.month_index = v_p.month_index + 1
    group by ll.member_id
  ),
  -- Step 5, interest earned: what was collected this month (paid to excess, penalties and loan interest), shared by
  -- cumulative savings that earn interest (see earning_savings) among members not in default; the remainder to the
  -- largest share.
  pool as (select coalesce(sum(a.to_exc + a.to_pen + a.to_int), 0) as collected from alloc a),
  sh1 as (
    select a.id,
           case when a.defaulted then 0
                else coalesce(trunc(pool.collected * a.earning_savings
                                    / nullif(sum(a.earning_savings) filter (where not a.defaulted) over (), 0), 2), 0) end as share,
           row_number() over (order by a.defaulted, a.earning_savings desc, a.short_name) as rnk,
           coalesce(sum(a.earning_savings) filter (where not a.defaulted) over (), 0) as total_cum
    from alloc a cross join pool
  ),
  sh as (
    select sh1.id,
           sh1.share + case when sh1.rnk = 1 and sh1.total_cum > 0
                            then (select collected from pool) - sum(sh1.share) over () else 0 end as share
    from sh1
  ),
  -- Step 6, statements.
  final as (
    select a.id as member_id, a.short_name,
           coalesce(pv.closing_owed, 0) as opening_owed,
           a.saving, a.cum_savings,
           a.principal_sent as loan_principal_sent, a.interest_charged as loan_interest_charged,
           a.excess_charged, a.penalties_charged, a.paid_total,
           a.to_exc as paid_to_excess, a.to_pen as paid_to_penalties, a.to_int as paid_to_interest, a.to_pri as paid_to_principal,
           coalesce(pv.closing_owed, 0) + a.principal_sent + a.interest_charged + a.excess_charged + a.penalties_charged
             - a.paid_total as closing_owed,
           greatest(0, coalesce(pv.next_minimum, 0) - a.paid_total) as unpaid_minimum,
           coalesce(nd.amount, 0) as next_due,
           a.excess_share,
           sh.share as interest_share,
           sh.share + a.share_adjust as interest_earned,
           coalesce(pv.interest_earned_to_date, 0) + sh.share + a.share_adjust as interest_earned_to_date
    from alloc a
    join sh on sh.id = a.id
    left join prev pv on pv.member_id = a.id
    left join next_due nd on nd.member_id = a.id
  ),
  final2 as (
    select f.*,
           case when p_imported and wf.value is not null then wf.value
                else greatest(0, least(f.closing_owed, f.next_due + f.excess_charged + f.unpaid_minimum)) end as next_minimum
    from final f
    left join workbook_figures wf on wf.period_id = p_period and wf.member_id = f.member_id and wf.field = 'next_minimum'
  )
  select jsonb_build_object(
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
        'member_id', member_id, 'short_name', short_name, 'opening_owed', opening_owed, 'saving', saving,
        'cum_savings', cum_savings, 'loan_principal_sent', loan_principal_sent, 'loan_interest_charged', loan_interest_charged,
        'excess_charged', excess_charged, 'penalties_charged', penalties_charged, 'paid_total', paid_total,
        'paid_to_excess', paid_to_excess, 'paid_to_penalties', paid_to_penalties, 'paid_to_interest', paid_to_interest,
        'paid_to_principal', paid_to_principal, 'closing_owed', closing_owed, 'next_minimum', next_minimum,
        'unpaid_minimum', unpaid_minimum, 'interest_earned', interest_earned, 'interest_earned_to_date', interest_earned_to_date,
        'excess_share', excess_share, 'interest_share', interest_share) order by short_name), '[]'::jsonb) from final2),
    'loans', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', loan_id, 'remaining', remaining)
                                        order by sent_at, loan_id), '[]'::jsonb) from loan_left),
    'collected', (select collected from pool))
  into v_out;

  return jsonb_build_object(
    'period_id', p_period, 'label', v_p.label, 'month_index', v_p.month_index, 'committed', false,
    'group', jsonb_build_object(
      'opening_cash', v_opening, 'received', v_received, 'savings', v_savings, 'loans_sent', v_loans,
      'idle_cash', v_idle, 'excess_rate', v_r.excess_rate,
      'excess_billed', (select coalesce(sum((m ->> 'excess_share')::numeric), 0) from jsonb_array_elements(v_out -> 'members') m),
      'interest_collected', (v_out ->> 'collected')::numeric,
      'fee_pot_in', v_fee_in, 'fee_pot_out', v_fee_out,
      'fee_pot_balance', coalesce(v_prev_gs.fee_pot_balance, 0) + v_fee_in - v_fee_out,
      'meeting_pot_in', v_meet_in, 'meeting_pot_balance', coalesce(v_prev_gs.meeting_pot_balance, 0) + v_meet_in,
      'total_savings', (select coalesce(sum((m ->> 'cum_savings')::numeric), 0) from jsonb_array_elements(v_out -> 'members') m),
      'total_owed', (select coalesce(sum((m ->> 'closing_owed')::numeric), 0) from jsonb_array_elements(v_out -> 'members') m)),
    'members', v_out -> 'members',
    'loans', v_out -> 'loans');
end $$;
