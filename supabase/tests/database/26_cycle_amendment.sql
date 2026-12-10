-- A cycle that moves its end a month on (Feb 2027, a 13th month for repayments) and stops earning after November.
begin;
select * from no_plan();
select tests.ledger_fixture();

-- privileges ---------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.amend_cycle(uuid, date, date, int, jsonb, text)', 'EXECUTE'), 'anon has no execute on amend_cycle');
select ok(not has_function_privilege('authenticated', 'private.cycle_months(uuid)', 'EXECUTE'), 'cycle_months is private');

select is(private.cycle_months(tests.id('lcycle')), 12, 'Feb 2026 to 15 Feb 2027 is twelve months');

-- November open, nine months closed; Gus saves 12,000 so there is cash and room for a 10,000 loan.
select tests.ledger_jump(10);
select tests.ledger_pay('Gus', 10, 12000, 0);

select tests.login_as(tests.id('admin'));
select is((loan_check(tests.lm('Gus'), 10000) ->> 'term_months')::int, 2, 'before: a November loan must end by month 12');
reset role;

-- who may amend, and what is refused ------------------------------------------------------------
select tests.login_as(tests.id('member'));
select throws_ok($$select amend_cycle(tests.id('lcycle'), date '2027-03-15', date '2027-03-08', 10, '[{"from_month":1,"to_month":10,"multiple":1}]', 'treasurer notice of 8 Dec 2026')$$, '42501', 'not_admin', 'members cannot amend the cycle');
reset role;
select tests.login_as(tests.id('admin'));
select throws_ok($$select amend_cycle(tests.id('lcycle'), date '2027-03-15', date '2027-03-08', 10, '[]', ' ')$$,
  'P0001', 'reason_required', 'a reason is required');
select throws_ok($$select amend_cycle(tests.id('lcycle'), date '2027-03-15', date '2027-03-20', 10, '[]', 'x')$$,
  'P0001', 'invalid_date', 'the payout cannot fall after the end');
-- Ending mid-November leaves nine months (Feb to Oct), but November has opened.
select throws_ok($$select amend_cycle(tests.id('lcycle'), date '2026-11-15', date '2026-11-10', 9, '[]', 'x')$$,
  'P0001', 'invalid_date', 'the end cannot drop a month that has opened');
select throws_ok($$select amend_cycle(tests.id('lcycle'), date '2027-03-15', date '2027-03-08', 8, '[]', 'x')$$,
  'P0001', 'invalid_month', 'the last earning month cannot rewrite a closed month');
select throws_ok($$select amend_cycle(tests.id('lcycle'), date '2027-03-15', date '2027-03-08', 10, '[{"from_month":1}]', 'x')$$,
  'P0001', 'invalid_amount', 'loan multiples must be complete');

select lives_ok($$select amend_cycle(tests.id('lcycle'), date '2027-03-15', date '2027-03-08', 10, '[{"from_month":1,"to_month":10,"multiple":1}]', 'treasurer notice of 8 Dec 2026')$$, 'the admin amends the cycle');
reset role;

select is(private.cycle_months(tests.id('lcycle')), 13, 'now thirteen months');
select is((select label from periods where cycle_id = tests.id('lcycle') and month_index = 13), 'Feb 2027', 'a 13th month, Feb 2027');
select is((select status from periods where cycle_id = tests.id('lcycle') and month_index = 13), 'planned', 'it is planned');
select is((select payout_on from cycles where id = tests.id('lcycle')), date '2027-03-08', 'the payout day moved');
select is((select last_earning_month from cycle_rules where cycle_id = tests.id('lcycle')), 10, 'November is the last earning month');
select is((select count(*)::int from audit_log where action = 'cycle.amended' and entity_id = tests.id('lcycle')
             and data ->> 'reason' = 'treasurer notice of 8 Dec 2026' and data -> 'from' ->> 'ends_on' = '2027-02-15'), 1,
  'the change is audited with the old and new values');

-- loans: the term now runs to month 13 ---------------------------------------------------------
select tests.login_as(tests.id('admin'));
select is((loan_check(tests.lm('Gus'), 10000) ->> 'term_months')::int, 3, 'after: a November loan runs Dec, Jan and Feb');
select lives_ok($$select send_loan(tests.lm('Gus'), 10000, tests.id('w_airtel'), 'test loan')$$, 'the loan is sent');
reset role;
select is((select term_months from loans where member_id = tests.lm('Gus')), 3, 'three instalments');
select is((select array_agg(p.month_index order by p.month_index) from loan_instalments i join periods p on p.id = i.period_id
           join loans l on l.id = i.loan_id where l.member_id = tests.lm('Gus')), array[11, 12, 13], 'due in months 11, 12 and 13');

-- December: no excess, and December savings earn no share of the interest -----------------------
select tests.ledger_jump(11);
select tests.ledger_pay('Gus', 11, 0, 2000);   -- 1,500 of it is loan interest: the month's interest pool
select tests.ledger_pay('Hal', 11, 1000, 0);   -- saved after the last earning month
select tests.login_as(tests.id('admin'));
select is((loan_check(tests.lm('Gus')) ->> 'loans_open')::boolean, false, 'no loans in December');
select tests.keep('dec', close_month(tests.lp(11)));
reset role;
select is(tests.gfig('dec', 'excess_billed'), 0::numeric, 'no excess charged after the last earning month');
select is(tests.gfig('dec', 'interest_collected'), 1500::numeric, 'loan interest is still collected');
select is(tests.fig('dec', 'Gus', 'interest_share'), 1500::numeric, 'shared by savings up to November only');
select is(tests.fig('dec', 'Hal', 'interest_share'), 0::numeric, 'December savings earn nothing');
select is(tests.fig('dec', 'Hal', 'cum_savings'), 1000::numeric, 'but still count as savings');

select * from finish();
rollback;
