begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(21);

insert into auth.users (id, email) values
  ('33000000-0000-4000-8000-000000000001', 'm33-admin@example.test'),
  ('33000000-0000-4000-8000-000000000002', 'm33-other@example.test');
insert into public.user_profiles (auth_user_id, display_name, role) values ('33000000-0000-4000-8000-000000000001', 'Fake M33 Admin', 'admin');

insert into public.ad_works (id, title, business_name, city, areas_to_cover, start_date, end_date, number_of_days, status, execution_mode, driver_required, vehicle_required, photo_proof_needed)
values
  ('33000000-0000-4000-8000-000000000011', 'Fake village job', 'Fake Stores', 'Fake Village', 'Main street', current_date, current_date, 1, 'scheduled', 'driver_app', true, true, true),
  ('33000000-0000-4000-8000-000000000012', 'Fake second job', 'Fake Stores', 'Fake Village', 'Main street', current_date, current_date, 1, 'scheduled', 'driver_app', true, true, true);
insert into public.ad_work_days (id, ad_work_id, work_date, status, execution_status) values
  ('33000000-0000-4000-8000-000000000021', '33000000-0000-4000-8000-000000000011', current_date, 'scheduled', 'planned'),
  ('33000000-0000-4000-8000-000000000022', '33000000-0000-4000-8000-000000000012', current_date, 'scheduled', 'planned');

select ok(not has_function_privilege('anon', 'public.admin_set_driver_reporting_v1(uuid, boolean, boolean)', 'EXECUTE'), 'Visitors cannot change how a driver reports');
select ok(not has_function_privilege('anon', 'public.admin_add_driver_v1(text, text, text, text, text, boolean)', 'EXECUTE'), 'or add a driver');

set local role authenticated;
select set_config('request.jwt.claim.sub', '33000000-0000-4000-8000-000000000002', true);
select throws_ok($$select public.admin_set_driver_reporting_v1('33000000-0000-4000-8000-000000000011', false)$$, '42501', 'Admin access required', 'and neither can a person who is not an admin');
select throws_ok($$select public.admin_add_driver_v1('Fake', '9000033001', 'Fake Village')$$, '42501', 'Admin access required', 'who cannot add a driver either');

select set_config('request.jwt.claim.sub', '33000000-0000-4000-8000-000000000001', true);
select throws_ok($$select public.admin_add_driver_v1('Fake', '12345', 'Fake Village')$$, '22023', 'Enter a 10 digit mobile number', 'A driver needs a real mobile number');
select lives_ok($$select public.admin_add_driver_v1('Fake Subbaiah', '+91 90000 33001', 'Fake Village', 'fake 33 a 0001', 'van', true)$$, 'The admin adds a driver with his vehicle');
select throws_ok($$select public.admin_add_driver_v1('Again', '09000033001', 'Fake Village')$$, '23505', 'A driver with this mobile number is already in the list', 'The same mobile number is not added twice');
select throws_ok($$select public.admin_add_driver_v1('Other', '9000033002', 'Fake Village', 'FAKE-33-A-0001', 'van')$$, '23505', 'This vehicle number is already in the list', 'nor the same vehicle written another way');
select is((select d.onboarding_status || ' ' || v.onboarding_status from public.drivers d join public.vehicles v on v.driver_id = d.id where d.phone = '9000033001'), 'approved approved', 'Both can be chosen for work');

select lives_ok($$select public.admin_set_driver_reporting_v1('33000000-0000-4000-8000-000000000011', true, true)$$, 'Phone location can be switched on for a driver with a smartphone');
select is((select mobile_location_proof_required from public.ad_works where id = '33000000-0000-4000-8000-000000000011'), true, 'and it is kept');
select lives_ok($$select public.admin_set_driver_reporting_v1('33000000-0000-4000-8000-000000000011', false, true)$$, 'The team can take over the reporting');
select is((select execution_mode || ' ' || mobile_location_proof_required from public.ad_works where id = '33000000-0000-4000-8000-000000000011'), 'admin_managed false', 'and then no phone location is asked for');
select throws_ok($$select * from public.admin_update_ad_work_day('33000000-0000-4000-8000-000000000021', 'start')$$, '22000', 'Choose the driver and vehicle before starting the work', 'The work cannot start without a driver and vehicle');

select public.admin_set_driver_reporting_v1('33000000-0000-4000-8000-000000000012', false);
select public.save_ad_work_assignment(w.id, d.id, v.id) from public.ad_works w, public.drivers d join public.vehicles v on v.driver_id = d.id
where d.phone = '9000033001' and w.id in ('33000000-0000-4000-8000-000000000011', '33000000-0000-4000-8000-000000000012');
select lives_ok($$select * from public.admin_update_ad_work_day('33000000-0000-4000-8000-000000000021', 'start')$$, 'With them it starts');
select is((select execution_release_status from public.ad_works where id = '33000000-0000-4000-8000-000000000011'), 'released_to_driver', 'and counts as handed to the driver, so device readings are kept');
select throws_ok($$select * from public.admin_update_ad_work_day('33000000-0000-4000-8000-000000000022', 'start')$$, '22000', 'This vehicle is still working on another job. Complete that one first', 'One vehicle cannot do two jobs at the same time');
select throws_ok($$select public.admin_set_driver_reporting_v1('33000000-0000-4000-8000-000000000011', true)$$, '22000', 'Complete the running day before changing to the driver app', 'A running day is not handed to the app half way');
select lives_ok($$select * from public.admin_update_ad_work_day('33000000-0000-4000-8000-000000000021', 'complete')$$, 'The team completes the work');
select throws_ok($$select * from public.admin_update_ad_work_day('33000000-0000-4000-8000-000000000021', 'start')$$, '22000', 'This work day is already finished', 'A finished day does not start again');
select is((select closure_status from public.close_flexible_ad_work_with_final_summary(p_ad_work_id => '33000000-0000-4000-8000-000000000011', p_customer_accepted => 'yes', p_customer_updates_reviewed => true)), 'closed', 'Work without photos closes normally');

select * from finish();
rollback;
