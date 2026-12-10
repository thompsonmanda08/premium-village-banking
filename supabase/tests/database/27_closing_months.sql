-- The closing months: no new loans and no excess in the last months of a cycle; saving goes on.
begin;
select * from no_plan();
select tests.ledger_fixture();

select col_default_is('public', 'cycle_rules', 'closing_months', '3', 'the standard is 3 closing months');
select ok(has_column_privilege('authenticated', 'public.cycle_rules', 'closing_months', 'UPDATE'), 'a treasurer can set it on a planned cycle');
select ok(not has_function_privilege('authenticated', 'private.last_earning_month(uuid)', 'EXECUTE'), 'last_earning_month is private');

-- The fixture has no closing months; put the standard back.
update cycle_rules set closing_months = 3 where cycle_id = tests.id('lcycle');
select is(private.last_earning_month(tests.id('lcycle')), 9, 'twelve months less three: October is the last earning month');

-- October (month 9) still lends.
select tests.ledger_jump(9);
select tests.ledger_pay('Gus', 9, 12000, 5000);  -- pays more than his excess
select tests.ledger_pay('Kim', 9, 1000, 0);      -- pays none of hers
select tests.login_as(tests.id('admin'));
select ok((loan_check(tests.lm('Gus'), 1000) ->> 'loans_open')::boolean, 'loans are open in month 9');
select tests.keep('oct', close_month(tests.lp(9)));
reset role;
-- November is a closing month: its minimum has no excess estimate, only what is still unpaid.
select ok(tests.fig('oct', 'Gus', 'excess_charged') > 0, 'the last earning month is charged excess');
select is(tests.fig('oct', 'Gus', 'next_minimum'), 0::numeric, 'paid in full: no excess estimate for a closing month');
select ok(tests.fig('oct', 'Kim', 'excess_charged') > 0, 'Kim is charged her share');
select is(tests.fig('oct', 'Kim', 'next_minimum'), tests.fig('oct', 'Kim', 'excess_charged'), 'unpaid excess stays in the minimum');

-- November (month 10) is the first closing month.
select tests.ledger_jump(10);
select tests.ledger_pay('Gus', 10, 500, 0);
select tests.login_as(tests.id('admin'));
select ok(not (loan_check(tests.lm('Gus'), 1000) ->> 'loans_open')::boolean, 'loans are closed in month 10');
select throws_ok($$select send_loan(tests.lm('Gus'), 1000, tests.id('w_airtel'))$$, 'P0001', 'loans_closed', 'and send_loan refuses');
select tests.keep('nov', close_month(tests.lp(10)));
reset role;
select is(tests.gfig('nov', 'excess_billed'), 0::numeric, 'no excess in a closing month');
select is(tests.fig('nov', 'Gus', 'cum_savings'), 12500::numeric, 'saving goes on');

-- An amended last earning month wins over the closing months.
update cycle_rules set last_earning_month = 11 where cycle_id = tests.id('lcycle');
select is(private.last_earning_month(tests.id('lcycle')), 11, 'amend_cycle''s month wins');

select * from finish();
rollback;
