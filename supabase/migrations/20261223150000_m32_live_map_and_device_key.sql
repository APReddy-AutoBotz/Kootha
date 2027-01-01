-- M32: show running vans on a live map, and let an admin connect a GPS device.
set search_path = public;

-- Until now nothing could store the check value of a device key or mark a device
-- ready, so a registered GPS device could never sign in to the receiver. The
-- website server calls this after it has made a new key. Only the check value is
-- stored; the key itself is shown to the admin once and never saved.
create or replace function public.server_issue_gps_device_key_v1(
  p_device_id uuid,
  p_credential_key_id text,
  p_verification_hash text,
  p_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_device public.gps_devices%rowtype;
begin
  if not exists (select 1 from public.user_profiles p where p.auth_user_id = p_actor_id and p.role = 'admin') then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_credential_key_id !~ '^[A-Za-z0-9_-]{1,64}$' or p_verification_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'The new key is not valid' using errcode = '22023';
  end if;

  select * into v_device from public.gps_devices d where d.id = p_device_id for update;
  if not found then raise exception 'Device not found' using errcode = 'P0002'; end if;
  -- The device code travels inside the key, which allows only these characters.
  if v_device.device_code !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'The device code can use only letters, numbers, dash and underscore' using errcode = '22023';
  end if;
  if v_device.adapter_type is distinct from 'generic_http' or v_device.protocol_type is distinct from 'https' then
    raise exception 'Set the connection to Kootha gateway first' using errcode = '55000';
  end if;
  if v_device.status <> 'active' or v_device.installation_state <> 'installed' or not exists (
    select 1 from public.gps_device_vehicle_links l
    where l.gps_device_id = p_device_id and l.is_primary and l.effective_until is null and l.effective_from <= clock_timestamp()
  ) then
    raise exception 'Link the device to a vehicle, record the installation and make it active first' using errcode = '55000';
  end if;

  -- One working key at a time: a new key turns the old one off.
  update public.gps_device_credential_metadata c
  set status = 'revoked', revoked_at = coalesce(c.revoked_at, clock_timestamp())
  where c.gps_device_id = p_device_id and c.status in ('pending', 'active', 'rotating');

  insert into public.gps_device_credential_metadata
    (gps_device_id, credential_key_id, status, verification_material_hash, issued_at, created_by_admin)
  values (p_device_id, p_credential_key_id, 'active', p_verification_hash, clock_timestamp(), p_actor_id);

  update public.gps_devices
  set gps_readiness = 'ready',
      gsm_readiness = case when gsm_readiness in ('ready', 'degraded') then gsm_readiness else 'ready' end
  where id = p_device_id;

  insert into public.audit_logs (actor_type, actor_id, action, entity_type, entity_id, safe_details)
  values ('admin', p_actor_id, 'gps_device_key_issued', 'gps_device', p_device_id,
    jsonb_build_object('gps_device_id', p_device_id));
end;
$$;
revoke all on function public.server_issue_gps_device_key_v1(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.server_issue_gps_device_key_v1(uuid, text, text, uuid) to service_role;

-- The last place of one day that can be believed, from the phone or from the
-- device. It leaves out the same readings as the route (m31_day_usable_points):
-- very rough ones, and a jump faster than 45 metres a second.
create or replace function public.m32_last_usable_point(p_day_id uuid, p_family text)
returns table(recorded_at timestamptz, lat double precision, lng double precision, speed numeric, heading numeric)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_good public.location_points%rowtype;
  v_row public.location_points%rowtype;
  v_moved double precision;
  v_found boolean := false;
begin
  for v_row in
    select p.* from public.location_points p
    where p.ad_work_day_id = p_day_id and not p.synthetic and coalesce(p.accuracy_meters, 0) <= 100
      and (case when p.source in ('device', 'physical_device') then 'device' else 'phone' end) = p_family
    order by p.recorded_at, p.id
  loop
    if v_found then
      v_moved := public.m31_distance_meters(v_good.lat::double precision, v_good.lng::double precision, v_row.lat::double precision, v_row.lng::double precision);
      continue when v_moved > 100 and v_moved > 45 * greatest(1, extract(epoch from v_row.recorded_at - v_good.recorded_at));
    end if;
    v_good := v_row;
    v_found := true;
  end loop;
  if v_found then
    recorded_at := v_good.recorded_at; lat := v_good.lat; lng := v_good.lng; speed := v_good.speed; heading := v_good.heading;
    return next;
  end if;
end;
$$;
revoke all on function public.m32_last_usable_point(uuid, text) from public, anon, authenticated;

-- The device's spare input can be wired to the loudspeaker amplifier. "On" means
-- the amplifier has power. It does not prove that an advertisement is playing.
alter table public.telemetry_sensor_observations
  drop constraint telemetry_sensor_observations_metric_check,
  drop constraint telemetry_sensor_observations_typed_value_check,
  drop constraint telemetry_sensor_observations_unit_check;
alter table public.telemetry_sensor_observations
  add constraint telemetry_sensor_observations_metric_check check (
    metric in ('fuel_level', 'temperature', 'door_state', 'vibration', 'external_power', 'ignition', 'tamper', 'loudspeaker_power')
  ),
  add constraint telemetry_sensor_observations_typed_value_check check (
    (value_type = 'number' and number_value is not null and boolean_value is null and controlled_text_value is null
      and metric in ('fuel_level', 'temperature', 'vibration'))
    or (value_type = 'boolean' and number_value is null and boolean_value is not null and controlled_text_value is null
      and metric in ('external_power', 'ignition', 'tamper', 'loudspeaker_power'))
    or (value_type = 'controlled_text' and number_value is null and boolean_value is null
      and controlled_text_value in ('open', 'closed', 'unknown') and metric = 'door_state')
  ),
  add constraint telemetry_sensor_observations_unit_check check (
    (metric = 'fuel_level' and unit = 'percentage')
    or (metric = 'temperature' and unit = 'celsius')
    or (metric = 'door_state' and unit = 'state')
    or (metric = 'vibration' and unit = 'meters_per_second_squared')
    or (metric in ('external_power', 'ignition', 'tamper', 'loudspeaker_power') and unit = 'boolean')
  );
create index telemetry_sensor_observations_loudspeaker_on_idx
  on public.telemetry_sensor_observations (gps_device_id)
  where metric = 'loudspeaker_power' and boolean_value;

-- One day's loudspeaker readings. A device whose input was never on is taken as
-- not wired, and nothing is said about it. Time is not counted across a gap of
-- more than ten minutes, as with distance.
create or replace function public.m32_day_loudspeaker(p_day_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with readings as (
    select o.gps_device_id, o.captured_at, o.boolean_value as is_on,
      extract(epoch from lead(o.captured_at) over (order by o.captured_at, o.id) - o.captured_at) as seconds
    from public.location_points p
    join public.telemetry_sensor_observations o on o.telemetry_receipt_id = p.telemetry_receipt_id
    where p.ad_work_day_id = p_day_id and p.source = 'physical_device' and not p.synthetic and o.metric = 'loudspeaker_power'
  )
  select jsonb_build_object(
    'on', (array_agg(readings.is_on order by readings.captured_at desc))[1],
    'at', max(readings.captured_at),
    'onSeconds', coalesce(round(sum(readings.seconds) filter (where readings.is_on and readings.seconds <= 600)), 0),
    'knownSeconds', coalesce(round(sum(readings.seconds) filter (where readings.seconds <= 600)), 0))
  from readings
  having exists (
    select 1 from public.telemetry_sensor_observations o
    where o.gps_device_id = any (array_agg(distinct readings.gps_device_id)) and o.metric = 'loudspeaker_power' and o.boolean_value
  )
$$;
revoke all on function public.m32_day_loudspeaker(uuid) from public, anon, authenticated;

-- The job's day results, now with the loudspeaker readings.
create or replace function public.admin_get_ad_work_coverage_v1(p_ad_work_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_coverage jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.ad_works w where w.id = p_ad_work_id) then
    raise exception 'Ad Work not found' using errcode = 'P0002';
  end if;
  v_coverage := public.m31_ad_work_coverage(p_ad_work_id, true);
  return jsonb_set(v_coverage, '{days}', (
    select coalesce(jsonb_agg(item || jsonb_build_object('loudspeaker', public.m32_day_loudspeaker((item ->> 'id')::uuid)) order by position), '[]'::jsonb)
    from jsonb_array_elements(v_coverage -> 'days') with ordinality as listed(item, position)
  ));
end;
$$;

-- Every job that is running or on a break, with where its van was last seen and
-- the way it went today. Locations exist only for running work, so a van that is
-- not working never appears here. Admins only; nothing here is for customers.
create or replace function public.admin_get_live_map_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  c_other_is_newer constant interval := interval '3 minutes';
  v_day record;
  v_path jsonb;
  v_count integer;
  v_family text;
  v_last record;
  v_phone record;
  v_device record;
  v_areas jsonb;
  v_vans jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  for v_day in
    select d.id as day_id, d.ad_work_id, d.execution_status, d.execution_started_at,
      coalesce(nullif(trim(w.business_name), ''), w.title) as business_name, w.city,
      driver.name as driver_name, vehicle.vehicle_number
    from public.ad_work_days d
    join public.ad_works w on w.id = d.ad_work_id
    left join public.ad_work_assignments a on a.ad_work_id = w.id and a.status <> 'cancelled'
    left join public.drivers driver on driver.id = a.driver_id
    left join public.vehicles vehicle on vehicle.id = a.vehicle_id
    where d.execution_status in ('running', 'on_break')
    order by d.execution_started_at nulls last, d.id
    limit 100
  loop
    select count(*), max(point.family) into v_count, v_family from public.m31_day_usable_points(v_day.day_id) point;

    select coalesce(jsonb_agg(jsonb_build_object('at', kept.recorded_at, 'lat', kept.lat, 'lng', kept.lng) order by kept.recorded_at), '[]'::jsonb)
    into v_path
    from (
      select point.*, row_number() over (order by point.recorded_at) as position
      from public.m31_day_usable_points(v_day.day_id) point
    ) kept
    where (kept.position - 1) % greatest(1, ceil(v_count / 400.0)::integer) = 0 or kept.position = v_count;

    select * into v_phone from public.m32_last_usable_point(v_day.day_id, 'phone');
    select * into v_device from public.m32_last_usable_point(v_day.day_id, 'device');

    -- The route uses whichever of phone and device reported more. If that one
    -- has gone quiet and the other has not, the van is where the other says.
    if v_family = 'device' and v_phone.recorded_at > v_device.recorded_at + c_other_is_newer then v_family := 'phone';
    elsif v_family = 'phone' and v_device.recorded_at > v_phone.recorded_at + c_other_is_newer then v_family := 'device';
    end if;
    if v_family = 'phone' then v_last := v_phone; else v_last := v_device; end if;

    select coalesce(jsonb_agg(jsonb_build_object('name', a.name, 'lat', a.center_lat, 'lng', a.center_lng,
      'radiusMeters', coalesce(a.radius_meters, 500)) order by a.name), '[]'::jsonb)
    into v_areas
    from public.ad_work_areas planned join public.areas a on a.id = planned.area_id
    where planned.ad_work_id = v_day.ad_work_id and planned.ad_work_day_id is null and a.center_lat is not null and a.center_lng is not null;

    v_vans := v_vans || jsonb_build_object(
      'dayId', v_day.day_id,
      'adWorkId', v_day.ad_work_id,
      'businessName', v_day.business_name,
      'town', v_day.city,
      'status', v_day.execution_status,
      'startedAt', v_day.execution_started_at,
      'driverName', v_day.driver_name,
      'vehicleNumber', v_day.vehicle_number,
      'phoneSeenAt', v_phone.recorded_at,
      'deviceSeenAt', v_device.recorded_at,
      'last', case when v_last.recorded_at is null then null else jsonb_build_object(
        'at', v_last.recorded_at, 'lat', v_last.lat, 'lng', v_last.lng, 'source', v_family,
        -- Phones report metres a second; device speed is already stored in km an hour.
        'speedKmh', round(greatest(0, case when v_family = 'phone' then v_last.speed * 3.6 else v_last.speed end)),
        'heading', v_last.heading) end,
      'loudspeaker', public.m32_day_loudspeaker(v_day.day_id),
      'path', v_path,
      'areas', v_areas
    );
  end loop;

  return jsonb_build_object('at', clock_timestamp(), 'vans', v_vans);
end;
$$;
revoke all on function public.admin_get_live_map_v1() from public, anon;
grant execute on function public.admin_get_live_map_v1() to authenticated;
