begin;
create extension if not exists pgtap with schema extensions;
select plan(34);

insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at) values
  ('31a00000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'fake-m31-admin@example.test', now(), now()),
  ('31a00000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'fake-m31-outsider@example.test', now(), now());
insert into public.user_profiles (auth_user_id, display_name, role)
values ('31a00000-0000-4000-8000-000000000001', 'Fake M31 Admin', 'admin');

create temporary table m31_ids (name text primary key, id uuid, value text) on commit drop;
grant all on m31_ids to authenticated, anon;

select set_config('request.jwt.claims', '{"sub":"31a00000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$select public.admin_create_enquiry_v1('31a00000-0000-4000-8000-000000000010', '{}'::jsonb)$$,
  '42501', null, 'A signed-in non-admin cannot add an enquiry');
select throws_ok(
  $$select public.admin_save_town_v1(null, 'Fake Outsider Town')$$, '42501', null, 'A signed-in non-admin cannot add a town');
select throws_ok(
  $$select public.admin_list_customer_reports_v1('31a00000-0000-4000-8000-000000000010')$$, '42501', null, 'A signed-in non-admin cannot list reports');

select set_config('request.jwt.claims', '{"sub":"31a00000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- Enquiry from a phone call
select throws_ok(
  $$select public.admin_create_enquiry_v1('31a00000-0000-4000-8000-000000000010', '{"customerName":"Fake","businessName":"Fake Shop","mobileNumber":"9000031001","cityTown":"Ongole"}'::jsonb)$$,
  '22023', 'Confirm that the customer agreed to be contacted', 'An enquiry needs the customer''s agreement');
select lives_ok(
  $$select public.admin_create_enquiry_v1('31a00000-0000-4000-8000-000000000010', '{"source":"phone_call","customerName":"Fake M31","businessName":"Fake M31 Shop","mobileNumber":"+91 90000 31001","cityTown":"Ongole","consentToContact":true}'::jsonb),
           public.admin_create_enquiry_v1('31a00000-0000-4000-8000-000000000010', '{"source":"phone_call","customerName":"Fake M31","businessName":"Fake M31 Shop","mobileNumber":"+91 90000 31001","cityTown":"Ongole","consentToContact":true}'::jsonb)$$,
  'Saving the same enquiry twice is accepted');
select is((select count(*) from public.enquiries where id = '31a00000-0000-4000-8000-000000000010'), 1::bigint, 'and adds it once');

insert into m31_ids (name, id)
select 'work', ad_work_id from public.create_ad_work_from_enquiry('31a00000-0000-4000-8000-000000000010');
select is(
  (select start_date from public.ad_works where id = (select id from m31_ids where name = 'work')),
  public.m30_business_date(), 'Work without a date starts on today''s date in India');

-- The same customer typed another way
select public.admin_create_enquiry_v1('31a00000-0000-4000-8000-000000000011', '{"source":"whatsapp","customerName":"Fake M31","businessName":"Fake M31 Shop","mobileNumber":"9000031001","cityTown":"Ongole","consentToContact":true}'::jsonb);
insert into m31_ids (name, id)
select 'work2', ad_work_id from public.create_ad_work_from_enquiry('31a00000-0000-4000-8000-000000000011');
select is(
  (select count(distinct customer_id) from public.ad_works where id in (select id from m31_ids where name in ('work', 'work2'))),
  1::bigint, 'The same mobile number typed with and without +91 is one customer');

-- Towns and areas
insert into m31_ids (name, id) select 'town', public.admin_save_town_v1(null, 'Fake M31 Town', 'Prakasam', 'Andhra Pradesh', true);
select throws_ok($$select public.admin_save_town_v1(null, 'fake m31 town')$$, '23505', null, 'A town cannot be added twice');
select throws_ok(
  $$select public.admin_save_area_v1(null, (select id from m31_ids where name = 'town'), 'Swapped', 80.05, 15.5, 500)$$,
  '22023', null, 'A map point with the numbers swapped is refused');
insert into m31_ids (name, id) select 'near', public.admin_save_area_v1(null, (select id from m31_ids where name = 'town'), 'Near', 15.5, 80.05, 500);
insert into m31_ids (name, id) select 'far', public.admin_save_area_v1(null, (select id from m31_ids where name = 'town'), 'Far', 15.7, 80.25, 500);
insert into m31_ids (name, id) select 'nopoint', public.admin_save_area_v1(null, (select id from m31_ids where name = 'town'), 'No point');
select is(
  public.admin_set_ad_work_areas_v1((select id from m31_ids where name = 'work'), array(select id from m31_ids where name in ('near', 'far', 'nopoint'))),
  3, 'Three areas are planned');

reset role;
insert into m31_ids (name, id) select 'day', d.id from public.ad_work_days d where d.ad_work_id = (select id from m31_ids where name = 'work');
insert into public.tracking_sessions (id, ad_work_day_id, ad_work_id)
values ('31a00000-0000-4000-8000-000000000020', (select id from m31_ids where name = 'day'), (select id from m31_ids where name = 'work'));
-- About 111 metres a minute for ten minutes, then standing still for fifteen.
insert into public.location_points (tracking_session_id, ad_work_id, ad_work_day_id, source, recorded_at, lat, lng, accuracy_meters)
select '31a00000-0000-4000-8000-000000000020', (select id from m31_ids where name = 'work'), (select id from m31_ids where name = 'day'),
  'phone', timestamptz '2026-12-20 04:00Z' + step * interval '1 minute', 15.5 + least(step, 10) * 0.001, 80.05, 10
from generate_series(0, 25) step;
-- Two wild readings inside the far area, and one very rough reading.
insert into public.location_points (tracking_session_id, ad_work_id, ad_work_day_id, source, recorded_at, lat, lng, accuracy_meters) values
  ('31a00000-0000-4000-8000-000000000020', (select id from m31_ids where name = 'work'), (select id from m31_ids where name = 'day'), 'phone', '2026-12-20 04:25:10Z', 15.7, 80.25, 10),
  ('31a00000-0000-4000-8000-000000000020', (select id from m31_ids where name = 'work'), (select id from m31_ids where name = 'day'), 'phone', '2026-12-20 04:25:15Z', 15.7, 80.25, 10),
  ('31a00000-0000-4000-8000-000000000020', (select id from m31_ids where name = 'work'), (select id from m31_ids where name = 'day'), 'phone', '2026-12-20 04:25:20Z', 15.7, 80.25, 900);

set local role authenticated;
insert into m31_ids (name, value) select 'coverage', public.admin_get_ad_work_coverage_v1((select id from m31_ids where name = 'work'))::text;
select is((select value::jsonb #>> '{areas,1,status}' from m31_ids where name = 'coverage'), 'covered', 'The area the phone passed through is covered');
select is((select value::jsonb #>> '{areas,0,status}' from m31_ids where name = 'coverage'), 'pending', 'Wild readings do not cover an area');
select ok(
  (select (value::jsonb #>> '{days,0,activity,approxDistanceMeters}')::integer between 1000 and 1250 from m31_ids where name = 'coverage'),
  'Distance leaves out the wild reading and standing still');
select is((select jsonb_array_length(value::jsonb #> '{days,0,activity,stops}') from m31_ids where name = 'coverage'), 1, 'The fifteen-minute stop is found');

select throws_ok(
  $$select public.admin_mark_area_coverage_v1((select id from public.ad_work_areas where area_id = (select id from m31_ids where name = 'nopoint')), 'covered', ' ')$$,
  '22023', null, 'Marking an area by hand needs a reason');
select lives_ok(
  $$select public.admin_mark_area_coverage_v1((select id from public.ad_work_areas where area_id = (select id from m31_ids where name = 'nopoint')), 'covered', 'Supervisor saw it')$$,
  'An area can be marked by hand with a reason');
select throws_ok(
  $$select public.admin_set_ad_work_areas_v1((select id from m31_ids where name = 'work'), array(select id from m31_ids where name = 'near'))$$,
  '22000', null, 'An area marked by hand is not dropped silently');

-- Customer report
select throws_ok(
  $$select * from public.admin_create_customer_report_v1((select id from m31_ids where name = 'work'), false, null, 30, '[]'::jsonb)$$,
  '22000', 'Close the Ad Work before making the customer report', 'Open work has no customer report');

reset role;
update public.ad_works set closure_status = 'closed', closure_closed_at = now(), closure_internal_admin_note = 'Fake internal remark'
where id = (select id from m31_ids where name = 'work');
insert into public.proof_uploads (id, ad_work_id, ad_work_day_id, type, file_path, upload_status, review_status, area_place_name) values
  ('31a00000-0000-4000-8000-000000000031', (select id from m31_ids where name = 'work'), (select id from m31_ids where name = 'day'), 'photo', 'm31/approved.jpg', 'uploaded', 'approved', 'Bus Stand'),
  ('31a00000-0000-4000-8000-000000000032', (select id from m31_ids where name = 'work'), (select id from m31_ids where name = 'day'), 'photo', 'm31/rejected.jpg', 'uploaded', 'rejected', 'Bus Stand');
insert into m31_ids (name, value) values ('image', encode('\xffd8ffe0'::bytea || repeat('a', 200)::bytea || '\xffd9'::bytea, 'base64'));
insert into m31_ids (name, value) values ('camera', encode('\xffd8ffe1'::bytea || '\x457869660000'::bytea || repeat('a', 200)::bytea, 'base64'));

set local role authenticated;
select throws_ok(
  $$select * from public.admin_create_customer_report_v1((select id from m31_ids where name = 'work'), true, null, 30, '[]'::jsonb)$$,
  '22000', null, 'Location results need a reviewed Phone Location Proof');
select throws_ok(
  $$select * from public.admin_create_customer_report_v1((select id from m31_ids where name = 'work'), false, null, 30,
    jsonb_build_array(jsonb_build_object('proofUploadId', '31a00000-0000-4000-8000-000000000032', 'imageBase64', (select value from m31_ids where name = 'image'))))$$,
  '22023', 'Only approved photos of this job can be added', 'A rejected photo cannot be added');
select throws_ok(
  $$select * from public.admin_create_customer_report_v1((select id from m31_ids where name = 'work'), false, null, 30,
    jsonb_build_array(jsonb_build_object('proofUploadId', '31a00000-0000-4000-8000-000000000031', 'imageBase64', (select value from m31_ids where name = 'camera'))))$$,
  '22023', null, 'A photo that still carries camera details is refused');
insert into m31_ids (name, id, value)
select 'report', report_id, report_token from public.admin_create_customer_report_v1((select id from m31_ids where name = 'work'), false, 'Fake thank you', 30,
  jsonb_build_array(jsonb_build_object('proofUploadId', '31a00000-0000-4000-8000-000000000031', 'imageBase64', (select value from m31_ids where name = 'image'))));

set local role anon;
insert into m31_ids (name, value) select 'opened', public.get_customer_report((select value from m31_ids where name = 'report'))::text;
select is((select value::jsonb ->> 'teamNote' from m31_ids where name = 'opened'), 'Fake thank you', 'The customer can open the report without signing in');
select ok(
  (select value not like '%9000031001%' and value not like '%Fake internal remark%' and value not like '%80.05%' and value not like '%Supervisor saw it%' from m31_ids where name = 'opened'),
  'The report holds no phone number, internal remark or location reading');
select ok(
  (select not exists (select 1 from jsonb_array_elements(value::jsonb -> 'areas') area where area ->> 'markedBy' = 'location') from m31_ids where name = 'opened'),
  'Location results stay out unless they were chosen');
select is(
  public.get_customer_report_photo((select value from m31_ids where name = 'report'), (select (value::jsonb #>> '{photos,0,id}')::uuid from m31_ids where name = 'opened')),
  (select value from m31_ids where name = 'image'), 'The customer can open the photo copy');
select is(public.get_customer_report(repeat('0', 64)), null::jsonb, 'A wrong link opens nothing');
select throws_ok($$select * from public.reports$$, '42501', null, 'Anonymous callers cannot read the reports table');
select throws_ok($$select * from public.report_photos$$, '42501', null, 'Anonymous callers cannot read the photo copies');

reset role;
select ok(
  not exists (select 1 from public.reports r where to_jsonb(r)::text like '%' || (select value from m31_ids where name = 'report') || '%'),
  'The database does not hold the link itself');
set local role authenticated;
select public.admin_update_customer_report_v1((select id from m31_ids where name = 'report'), 'turn_off');
reset role;
select is(public.get_customer_report((select value from m31_ids where name = 'report')), null::jsonb, 'A turned-off link opens nothing');
select is((select count(*) from public.report_photos where report_id = (select id from m31_ids where name = 'report')), 0::bigint, 'and its photo copies are removed');

-- A link never outlives the 12 months that proof photos are kept
update public.ad_works set closure_closed_at = now() - interval '11 months' where id = (select id from m31_ids where name = 'work');
set local role authenticated;
select ok(
  (select expires_at < now() + interval '40 days' from public.admin_create_customer_report_v1((select id from m31_ids where name = 'work'), false, null, 180, '[]'::jsonb)),
  'A 180-day link for old work ends when its photos are due to be deleted');
reset role;
update public.ad_works set closure_closed_at = now() - interval '13 months' where id = (select id from m31_ids where name = 'work');
set local role authenticated;
select throws_ok(
  $$select * from public.admin_create_customer_report_v1((select id from m31_ids where name = 'work'), false, null, 30, '[]'::jsonb)$$,
  '22000', null, 'Work past the keeping time gets no new report');
reset role;

select * from finish();
rollback;
