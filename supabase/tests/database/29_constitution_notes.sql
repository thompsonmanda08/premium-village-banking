begin;
select * from no_plan();

select col_default_is('public', 'groups', 'constitution_notes', 'false', 'groups have no constitution notes unless set');
select col_not_null('public', 'groups', 'constitution_notes', 'the flag is never null');
select ok(not has_column_privilege('authenticated', 'public.groups', 'constitution_notes', 'UPDATE'), 'admins cannot turn the notes on themselves');

select tests.remember('u_cn', tests.create_user('notes@test.local'));
select tests.login_as(tests.id('u_cn'));
select create_group('Fresh Group', 'ZMW', 'Nia Notes', 'Nia');
reset role;
select is((select constitution_notes from groups where owner_user_id = tests.id('u_cn')), false, 'a group made in the app starts without notes');

select * from finish();
rollback;
