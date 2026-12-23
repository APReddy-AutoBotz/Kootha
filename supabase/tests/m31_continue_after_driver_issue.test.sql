begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into public.drivers (id, name, phone, approval_status, onboarding_status)
values ('31b00000-0000-4000-8000-000000000001', 'Fake Issue Driver', '9000031201', 'approved', 'approved');
insert into public.vehicles (id, vehicle_number, vehicle_type, onboarding_status, active)
values ('31b00000-0000-4000-8000-000000000002', 'FAKE-ISSUE-01', 'van', 'approved', true);
insert into public.ad_works (
  id, title, start_date, end_date, number_of_days, status, planning_status, assignment_status,
  execution_release_status, execution_overall_status, closure_status, execution_mode, driver_required, vehicle_required,
  mobile_location_proof_required, work_access_code_hash, work_access_code_hint, work_access_code_created_at
) values (
  '31b00000-0000-4000-8000-000000000101', 'Fake issue job', public.m30_business_date(), public.m30_business_date(), 1,
  'scheduled', 'planned', 'ready_for_execution', 'released_to_driver', 'not_started', 'not_ready', 'driver_app', true, true,
  true, public.m6_hash_work_code('FAKE2ISSUE'), 'SSUE', clock_timestamp()
);
insert into public.ad_work_assignments (id, ad_work_id, driver_id, vehicle_id, status)
values ('31b00000-0000-4000-8000-000000000201', '31b00000-0000-4000-8000-000000000101', '31b00000-0000-4000-8000-000000000001', '31b00000-0000-4000-8000-000000000002', 'ready_for_execution');
insert into public.ad_work_days (id, ad_work_id, work_date, status, planning_status, execution_status, driver_id, vehicle_id)
values ('31b00000-0000-4000-8000-000000000301', '31b00000-0000-4000-8000-000000000101', public.m30_business_date(), 'scheduled', 'planned', 'ready',
  '31b00000-0000-4000-8000-000000000001', '31b00000-0000-4000-8000-000000000002');

create function pg_temp.act(p_action text, p_note text default null) returns text language sql as $$
  select execution_status from public.driver_update_work_day('9000031201', 'FAKE2ISSUE', '31b00000-0000-4000-8000-000000000301', p_action, p_note)
$$;
create function pg_temp.day() returns public.ad_work_days language sql as $$
  select d from public.ad_work_days d where id = '31b00000-0000-4000-8000-000000000301'
$$;

select ok(has_function_privilege('anon', 'public.driver_update_work_day(text,text,uuid,text,text,text,text)', 'EXECUTE'),
  'The driver app can still use the function');

-- A problem before the work started
select is(pg_temp.act('issue', 'Fake puncture'), 'issue_reported', 'A driver can report a problem before starting');
select throws_ok($$select pg_temp.act('end', 'Fake done')$$, '22000', 'This work has not started', 'Work that never started cannot be ended');
select is(pg_temp.act('resume'), 'running', 'The driver can go on after the problem is solved');
select isnt((pg_temp.day()).execution_started_at, null, 'and the start time is recorded');

-- A problem while working, with location running
select is((select status from public.driver_start_mobile_tracking('9000031201', 'FAKE2ISSUE', '31b00000-0000-4000-8000-000000000301', true)), 'running', 'Location starts');
select is(pg_temp.act('issue', 'Fake speaker stopped'), 'issue_reported', 'A driver can report a problem while working');
select is((select count(*) from public.tracking_sessions where ad_work_day_id = '31b00000-0000-4000-8000-000000000301' and status = 'running'), 0::bigint, 'Location stops when a problem is reported');
select is(pg_temp.act('resume'), 'running', 'The driver can continue the work');
select is((select status from public.driver_start_mobile_tracking('9000031201', 'FAKE2ISSUE', '31b00000-0000-4000-8000-000000000301', true)), 'running', 'Location can start again after the problem');
select is((pg_temp.day()).issue_note, 'Fake speaker stopped', 'The problem note stays on the day');

-- Ending straight from a reported problem
select pg_temp.act('issue', 'Fake rain');
select is(pg_temp.act('end', 'Fake finished early because of rain'), 'completed', 'The driver can end the work after a problem');
select is((select execution_overall_status from public.ad_works where id = '31b00000-0000-4000-8000-000000000101'), 'completed', 'and the job shows as completed');

-- Completed work stays completed
select pg_temp.act('issue', 'Fake late problem');
select throws_ok($$select pg_temp.act('resume')$$, '22000', 'This work is already completed', 'Completed work cannot be reopened by the driver');
select throws_ok($$select pg_temp.act('end', 'Fake again')$$, '22000', 'This work is already completed', 'and cannot be ended twice');

-- The wait between a problem and going on is not counted as running
insert into public.ad_works (
  id, title, start_date, end_date, number_of_days, status, planning_status, assignment_status,
  execution_release_status, execution_overall_status, closure_status, execution_mode, driver_required, vehicle_required,
  work_access_code_hash, work_access_code_hint, work_access_code_created_at
) values (
  '31b00000-0000-4000-8000-000000000102', 'Fake waiting job', public.m30_business_date(), public.m30_business_date(), 1,
  'scheduled', 'planned', 'ready_for_execution', 'released_to_driver', 'not_started', 'not_ready', 'driver_app', true, true,
  public.m6_hash_work_code('FAKE3ISSUE'), 'SSUE', clock_timestamp()
);
insert into public.ad_work_assignments (id, ad_work_id, driver_id, vehicle_id, status)
values ('31b00000-0000-4000-8000-000000000202', '31b00000-0000-4000-8000-000000000102', '31b00000-0000-4000-8000-000000000001', '31b00000-0000-4000-8000-000000000002', 'ready_for_execution');
insert into public.ad_work_days (id, ad_work_id, work_date, status, planning_status, execution_status, driver_id, vehicle_id, created_at)
values ('31b00000-0000-4000-8000-000000000302', '31b00000-0000-4000-8000-000000000102', public.m30_business_date(), 'scheduled', 'planned', 'ready',
  '31b00000-0000-4000-8000-000000000001', '31b00000-0000-4000-8000-000000000002', now() - interval '4 hours');
update public.ad_work_days set execution_status = 'running', execution_started_at = now() - interval '3 hours', execution_updated_at = now() - interval '3 hours'
where id = '31b00000-0000-4000-8000-000000000302';
update public.ad_work_days set execution_status = 'issue_reported', issue_note = 'Fake wait', execution_updated_at = now() - interval '2 hours'
where id = '31b00000-0000-4000-8000-000000000302';
select execution_status from public.driver_update_work_day('9000031201', 'FAKE3ISSUE', '31b00000-0000-4000-8000-000000000302', 'resume', null);
select is(
  (select effective_from from public.m21_execution_history where ad_work_day_id = '31b00000-0000-4000-8000-000000000302' and effective_until is null),
  now(), 'History starts running again when the driver goes on, not when the problem was reported');

select * from finish();
rollback;
