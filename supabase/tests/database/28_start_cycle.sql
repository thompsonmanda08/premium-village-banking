begin;
select * from no_plan();

-- Two self-serve groups, each made by its founder through create_group.
select tests.remember('u_sa', tests.create_user('start-a@test.local'));
select tests.remember('u_sb', tests.create_user('start-b@test.local'));
-- tests.remember writes tests.ids, which only the test runner may do: remember after reset role.
select tests.login_as(tests.id('u_sa'));
select create_group('Start A', 'ZMW', 'Ada Start', 'Ada');
reset role;
select tests.login_as(tests.id('u_sb'));
select create_group('Start B', 'USD', 'Bo Start', 'Bo');
reset role;
select tests.remember('g_sa', (select id from groups where owner_user_id = tests.id('u_sa')));
select tests.remember('g_sb', (select id from groups where owner_user_id = tests.id('u_sb')));

-- The dates every call uses: the first of next month, twelve months long.
create temp table d as
select (date_trunc('month', current_date) + interval '1 month')::date as s,
       (date_trunc('month', current_date) + interval '13 months')::date as e,
       (date_trunc('month', current_date) + interval '12 months' + interval '7 days')::date as p;
grant select on d to authenticated, anon;

-- privileges
select ok(not has_function_privilege('anon', 'public.start_cycle(uuid,text,date,date,date,jsonb,text[])', 'EXECUTE'), 'anon cannot execute start_cycle');
select ok(has_function_privilege('authenticated', 'public.start_cycle(uuid,text,date,date,date,jsonb,text[])', 'EXECUTE'), 'authenticated can execute start_cycle');

-- another group's admin is refused
select tests.login_as(tests.id('u_sb'));
select throws_ok($$select start_cycle(tests.id('g_sa'), 'X', (select s from d), (select e from d), (select p from d), '{}', array['Airtel'])$$,
  '42501', null, 'the admin of another group cannot start a cycle here');
reset role;

-- happy path
select tests.login_as(tests.id('u_sa'));
select lives_ok($$select start_cycle(tests.id('g_sa'), ' Cycle 2027 ', (select s from d), (select e from d), (select p from d),
  '{"loan_rate":0.2,"closing_months":3}', array[' Airtel ', '', 'MTN'])$$, 'the founder starts the first cycle');
reset role;
select is((select label || '/' || status from cycles where group_id = tests.id('g_sa')), 'Cycle 2027/active', 'one active cycle, label trimmed');
select is((select r.loan_rate || '/' || r.excess_rate || '/' || r.closing_months from cycle_rules r join cycles c on c.id = r.cycle_id where c.group_id = tests.id('g_sa')),
  '0.2000/0.1000/3', 'given rules applied, the rest keep their defaults');
select is((select array_agg(name order by name) from wallets where group_id = tests.id('g_sa')), array['Airtel', 'MTN'], 'wallets trimmed, blanks dropped');
select is((select count(*)::int from periods where group_id = tests.id('g_sa')), 12, 'twelve months');
select is((select status || '/' || label from periods where group_id = tests.id('g_sa') and month_index = 1),
  'open/' || to_char((select s from d), 'Mon YYYY'), 'month 1 is open and named after the start month');
select is((select count(*)::int from periods where group_id = tests.id('g_sa') and month_index > 1 and status = 'planned'), 11, 'the other months are planned');
select is((select count(*)::int from audit_log where group_id = tests.id('g_sa') and action = 'cycle.started'), 1, 'the start is audited');

-- a second start is refused
select tests.login_as(tests.id('u_sa'));
select throws_ok($$select start_cycle(tests.id('g_sa'), 'Again', (select s from d), (select e from d), (select p from d), '{}', array['Airtel'])$$,
  'P0001', 'cycle_already_active', 'a group with an active cycle cannot start another');
reset role;

-- validation, on group B which has no cycle yet
select tests.login_as(tests.id('u_sb'));
select throws_ok($$select start_cycle(tests.id('g_sb'), 'C', (select s from d), (select s + interval '2 months' from d)::date, (select s from d), '{}', array['Airtel'])$$,
  'P0001', 'invalid_body', 'two months is too short');
select throws_ok($$select start_cycle(tests.id('g_sb'), 'C', (select s from d), (select s + interval '13 months' from d)::date, (select p from d), '{}', array['Airtel'])$$,
  'P0001', 'invalid_body', 'thirteen months is too long');
select throws_ok($$select start_cycle(tests.id('g_sb'), 'C', (select s from d), (select s + interval '3 months' from d)::date, (select s from d), '{"closing_months":3}', array['Airtel'])$$,
  'P0001', 'invalid_body', 'a cycle no longer than its closing months');
select throws_ok($$select start_cycle(tests.id('g_sb'), 'C', (select s - interval '4 months' from d)::date, (select e - interval '4 months' from d)::date, (select p - interval '4 months' from d)::date, '{}', array['Airtel'])$$,
  'P0001', 'invalid_body', 'a start more than two months back (4 from next month: past the limit on any day of the month)');
select throws_ok($$select start_cycle(tests.id('g_sb'), 'C', (select s from d), (select e from d), (select e + 1 from d), '{}', array['Airtel'])$$,
  'P0001', 'invalid_body', 'payout after the end');
select throws_ok($$select start_cycle(tests.id('g_sb'), 'C', (select s from d), (select e from d), (select p from d), '{}', array['', ' '])$$,
  'P0001', 'invalid_body', 'no wallet name');
select throws_ok($$select start_cycle(tests.id('g_sb'), 'C', (select s from d), (select e from d), (select p from d), '{}', array['a', 'b', 'c', 'd', 'e', 'f'])$$,
  'P0001', 'invalid_body', 'six wallets');
select throws_ok($$select start_cycle(tests.id('g_sb'), '  ', (select s from d), (select e from d), (select p from d), '{}', array['Airtel'])$$,
  'P0001', 'invalid_body', 'blank label');
reset role;
select is((select count(*)::int from cycles where group_id = tests.id('g_sb')), 0, 'failed starts leave nothing behind');

select * from finish();
rollback;
