begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

insert into public.user_profiles (auth_user_id, display_name, role) values ('32000000-0000-4000-8000-000000000001', 'Fake Map Admin', 'admin');
insert into public.drivers (id, name, phone, approval_status, onboarding_status) values ('32000000-0000-4000-8000-000000000002', 'Fake Map Driver', '9000032001', 'approved', 'approved');
insert into public.vehicles (id, vehicle_number, vehicle_type, onboarding_status, active) values ('32000000-0000-4000-8000-000000000003', 'FAKE-MAP-01', 'van', 'approved', true);
insert into public.gps_devices (id, device_code, vendor, model, adapter_type, protocol_type, status, installation_state)
values ('32000000-0000-4000-8000-000000000004', 'FAKE-MAP-GPS', 'Teltonika', 'FMC130-ME1', 'generic_http', 'https', 'pending_setup', 'pending');

create function pg_temp.issue(p_key text, p_actor uuid default '32000000-0000-4000-8000-000000000001', p_hash text default repeat('a', 64)) returns void language sql as $$
  select public.server_issue_gps_device_key_v1('32000000-0000-4000-8000-000000000004', p_key, p_hash, p_actor)
$$;

-- Making a device key
select ok(not has_function_privilege('authenticated', 'public.server_issue_gps_device_key_v1(uuid,text,text,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.server_issue_gps_device_key_v1(uuid,text,text,uuid)', 'EXECUTE'), 'Only the server can store a device key');
select throws_ok($$select pg_temp.issue('k1')$$, '55000', null, 'A device that is not fitted gets no key');
insert into public.gps_device_vehicle_links (gps_device_id, vehicle_id, effective_from, change_reason, created_by_admin)
values ('32000000-0000-4000-8000-000000000004', '32000000-0000-4000-8000-000000000003', now() - interval '2 hours', 'Fake link', '32000000-0000-4000-8000-000000000001');
update public.gps_devices set status = 'active', installation_state = 'installed' where id = '32000000-0000-4000-8000-000000000004';
select throws_ok($$select pg_temp.issue('k1', '32000000-0000-4000-8000-0000000000ff')$$, '42501', null, 'Someone who is not an admin gets no key');
select throws_ok($$select pg_temp.issue('k1', '32000000-0000-4000-8000-000000000001', 'short')$$, '22023', null, 'A broken check value is refused');
select lives_ok($$select pg_temp.issue('k1')$$, 'A fitted device gets a key');
select is((select gps_readiness || '/' || gsm_readiness from public.gps_devices where id = '32000000-0000-4000-8000-000000000004'), 'ready/ready', 'and is ready to be heard');
select is((select eligible from public.m21_lookup_device_credential('FAKE-MAP-GPS', 'k1', clock_timestamp())), true, 'The receiver accepts the key');
select lives_ok($$select pg_temp.issue('k2')$$, 'A second key can be made');
select is((select count(*) from public.gps_device_credential_metadata where gps_device_id = '32000000-0000-4000-8000-000000000004' and status = 'active'), 1::bigint, 'and only one key works at a time');

-- The live map
insert into public.ad_works (id, title, business_name, city) values ('32000000-0000-4000-8000-000000000005', 'Fake map job', 'Fake Map Stores', 'Ongole');
insert into public.ad_work_assignments (id, ad_work_id, driver_id, vehicle_id, status)
values ('32000000-0000-4000-8000-000000000006', '32000000-0000-4000-8000-000000000005', '32000000-0000-4000-8000-000000000002', '32000000-0000-4000-8000-000000000003', 'ready_for_execution');
insert into public.ad_work_days (id, ad_work_id, work_date, created_at) values ('32000000-0000-4000-8000-000000000007', '32000000-0000-4000-8000-000000000005', public.m30_business_date(), now() - interval '2 hours');

create function pg_temp.van() returns jsonb language sql as $$
  select item from jsonb_array_elements(public.admin_get_live_map_v1() -> 'vans') item where item ->> 'dayId' = '32000000-0000-4000-8000-000000000007'
$$;
select throws_ok($$select public.admin_get_live_map_v1()$$, '42501', null, 'The map is for admins only');
select ok(not has_function_privilege('anon', 'public.admin_get_live_map_v1()', 'EXECUTE'), 'and visitors cannot ask for it');
select set_config('request.jwt.claim.sub', '32000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', '{"sub":"32000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(pg_temp.van(), null, 'Work that has not started is not on the map');
update public.ad_work_days set execution_status = 'running', execution_started_at = now() - interval '1 hour', execution_updated_at = now() - interval '1 hour' where id = '32000000-0000-4000-8000-000000000007';
select is(pg_temp.van() -> 'last', 'null'::jsonb, 'A van with no location yet is listed without a place');
select is(pg_temp.van() -> 'loudspeaker', 'null'::jsonb, 'and nothing is said about a loudspeaker that is not wired');
select ok(not has_function_privilege('authenticated', 'public.m32_day_loudspeaker(uuid)', 'EXECUTE'), 'Loudspeaker readings are reached only through the admin functions');

insert into public.tracking_sessions (id, ad_work_id, ad_work_day_id, assignment_id, driver_id, vehicle_id, source_type, tracking_mode, status, started_at, point_count)
values ('32000000-0000-4000-8000-000000000008', '32000000-0000-4000-8000-000000000005', '32000000-0000-4000-8000-000000000007', '32000000-0000-4000-8000-000000000006', '32000000-0000-4000-8000-000000000002', '32000000-0000-4000-8000-000000000003', 'mobile', 'phone_location', 'running', now() - interval '1 hour', 0);
insert into public.location_points (tracking_session_id, ad_work_id, ad_work_day_id, source, recorded_at, lat, lng, accuracy_meters, speed)
select '32000000-0000-4000-8000-000000000008', '32000000-0000-4000-8000-000000000005', '32000000-0000-4000-8000-000000000007', 'phone', now() - make_interval(mins => 30 - n), 15.50 + n * 0.001, 80.05, 10, 5
from generate_series(1, 20) n;
select is((pg_temp.van() -> 'last' ->> 'source') || ' ' || (pg_temp.van() -> 'last' ->> 'speedKmh'), 'phone 18', 'The phone place is shown, with its speed in km an hour');
select is(jsonb_array_length(pg_temp.van() -> 'path'), 20, 'with the way it went');
insert into public.location_points (tracking_session_id, ad_work_id, ad_work_day_id, source, recorded_at, lat, lng, accuracy_meters)
values ('32000000-0000-4000-8000-000000000008', '32000000-0000-4000-8000-000000000005', '32000000-0000-4000-8000-000000000007', 'phone', now(), 15.99, 80.05, 900);
select is((pg_temp.van() -> 'last' ->> 'lat')::numeric, 15.52, 'A very rough place does not move the van');
insert into public.location_points (tracking_session_id, ad_work_id, ad_work_day_id, source, recorded_at, lat, lng, accuracy_meters)
values ('32000000-0000-4000-8000-000000000008', '32000000-0000-4000-8000-000000000005', '32000000-0000-4000-8000-000000000007', 'phone', now() - interval '9 minutes 50 seconds', 15.90, 80.05, 10);
select is((pg_temp.van() -> 'last' ->> 'lat')::numeric, 15.52, 'and neither does an impossible jump');
insert into public.location_points (tracking_session_id, ad_work_id, ad_work_day_id, source, recorded_at, lat, lng, speed, heading)
values ('32000000-0000-4000-8000-000000000008', '32000000-0000-4000-8000-000000000005', '32000000-0000-4000-8000-000000000007', 'device', now(), 15.53, 80.06, 22, 90);
select is((pg_temp.van() -> 'last' ->> 'source') || ' ' || (pg_temp.van() -> 'last' ->> 'speedKmh'), 'device 22', 'When the phone goes quiet the GPS device takes over');
select isnt(pg_temp.van() ->> 'phoneSeenAt', null, 'and the map still says when the phone was last heard');
update public.ad_work_days set execution_status = 'on_break', break_started_at = now(), execution_updated_at = now() where id = '32000000-0000-4000-8000-000000000007';
select is(pg_temp.van() ->> 'status', 'on_break', 'A van on a break stays on the map');
update public.ad_work_days set execution_status = 'completed', execution_completed_at = now() + interval '1 second', execution_updated_at = now() where id = '32000000-0000-4000-8000-000000000007';
select is(pg_temp.van(), null, 'Finished work leaves the map');

select * from finish();
rollback;
