-- Self-serve groups (design 2026-12-10): a group made in the app starts its first cycle from the Desk.
-- start_cycle does in one transaction what the import used to do by hand: the cycle and its rules, the wallets members
-- pay into, the months, and month 1 opened. After that the usual open_period / close_month / amend_cycle take over.
-- Length is 3–12 months: the default loan multiples cover months 1–12 only; longer cycles go through amend_cycle.

create or replace function public.start_cycle(p_group uuid, p_label text, p_starts_on date, p_ends_on date,
  p_payout_on date, p_rules jsonb, p_wallets text[])
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_cycle uuid;
  v_label text := trim(coalesce(p_label, ''));
  v_rules jsonb := coalesce(p_rules, '{}'::jsonb);
  v_wallets text[];
  v_months int;
begin
  -- Serialise starts per group: a double tap waits here, then finds the active cycle.
  perform 1 from groups where id = p_group for update;
  if not found or not is_admin(p_group) then raise exception 'not_admin' using errcode = '42501'; end if;
  if exists (select 1 from cycles where group_id = p_group and status = 'active') then
    raise exception 'cycle_already_active' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(distinct w), '{}') into v_wallets
    from (select trim(x) as w from unnest(coalesce(p_wallets, '{}')) x) t
   where w <> '';
  if v_label = '' or length(v_label) > 60
     or p_starts_on is null or p_ends_on is null or p_payout_on is null
     or p_starts_on < current_date - interval '2 months'
     or p_ends_on <= p_starts_on or p_payout_on < p_starts_on or p_payout_on > p_ends_on
     or cardinality(v_wallets) not between 1 and 5
     or exists (select 1 from unnest(v_wallets) w where length(w) > 40) then
    raise exception 'invalid_body' using errcode = 'P0001';
  end if;

  insert into cycles (group_id, label, starts_on, ends_on, payout_on)
  values (p_group, v_label, p_starts_on, p_ends_on, p_payout_on) returning id into v_cycle;

  -- Missing keys keep the column defaults; multiples and tenors are the ones private.create_cycle uses.
  insert into cycle_rules (cycle_id, min_saving, loan_rate, excess_rate, penalty_per_day, membership_fee,
    window_open_day, window_close_day, closing_months, loan_multiples, tenor_bands)
  values (v_cycle,
    coalesce((v_rules ->> 'min_saving')::numeric, 250),
    coalesce((v_rules ->> 'loan_rate')::numeric, 0.15),
    coalesce((v_rules ->> 'excess_rate')::numeric, 0.10),
    coalesce((v_rules ->> 'penalty_per_day')::numeric, 50),
    coalesce((v_rules ->> 'membership_fee')::numeric, 50),
    coalesce((v_rules ->> 'window_open_day')::int, 5),
    coalesce((v_rules ->> 'window_close_day')::int, 7),
    coalesce((v_rules ->> 'closing_months')::int, 3),
    '[{"from_month":1,"to_month":4,"multiple":3},{"from_month":5,"to_month":9,"multiple":2},{"from_month":10,"to_month":11,"multiple":1},{"from_month":12,"to_month":12,"multiple":0}]',
    '[{"max":3000,"months":1},{"max":5000,"months":2},{"max":9999.99,"months":3},{"max":null,"months":4}]');

  v_months := private.cycle_months(v_cycle);
  if v_months not between 3 and 12 or v_months <= coalesce((v_rules ->> 'closing_months')::int, 3) then
    raise exception 'invalid_body' using errcode = 'P0001';
  end if;

  insert into wallets (group_id, name) select p_group, w from unnest(v_wallets) w on conflict (group_id, name) do nothing;

  update cycles set status = 'active' where id = v_cycle;
  perform private.ensure_periods(v_cycle);
  update periods set status = 'open' where cycle_id = v_cycle and month_index = 1;

  perform private.audit(p_group, 'cycle.started', 'cycles', v_cycle,
    jsonb_build_object('label', v_label, 'starts_on', p_starts_on, 'ends_on', p_ends_on, 'payout_on', p_payout_on));
  return v_cycle;
end $$;

revoke execute on function public.start_cycle(uuid, text, date, date, date, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.start_cycle(uuid, text, date, date, date, jsonb, text[]) to authenticated;
