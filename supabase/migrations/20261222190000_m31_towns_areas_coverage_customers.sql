-- M31 towns, areas, area coverage, customers and manual updates.
--
-- The foundation schema already had cities, areas, ad_work_areas and customers,
-- but no way to maintain them and nothing that used an area's centre point.
-- This migration adds:
--   1. an enquiry an admin can add for a phone or WhatsApp customer;
--   2. town, area and customer maintenance with an audit entry;
--   3. planned areas for a job, and coverage worked out from saved locations,
--      with a manual mark and reason where locations cannot answer;
--   4. approximate distance, stops and gaps for a day;
--   5. a customer update an admin writes, and a day note for the customer;
--   6. a driver-app call to say whether the driver is free for more work.
--
-- Coverage and distance are supporting information. They are worked out when
-- they are read, so locations that arrive late from an offline phone count.
set search_path = public;

create or replace function public.m31_write_audit(
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_details jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  insert into public.audit_logs (actor_type, actor_id, action, entity_type, entity_id, safe_details)
  values ('admin', auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb));
$$;
revoke all on function public.m31_write_audit(text, text, uuid, jsonb) from public, anon, authenticated;

create or replace function public.m31_clean_text(p_value text, p_max integer)
returns text
language sql
immutable
set search_path = pg_catalog, public
as $$
  select nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_value, '')), p_max), '');
$$;

-- The same person may be stored as 9876543210, +91 98765 43210 or 09876543210.
-- Both sides of every comparison go through this function, so shortening the
-- Indian prefixes only makes equal numbers compare equal.
create or replace function public.m6_normalize_mobile(p_mobile text)
returns text
language sql
immutable
set search_path = pg_catalog, public
as $$
  select case
    when digits ~ '^91[6-9][0-9]{9}$' then pg_catalog.right(digits, 10)
    when digits ~ '^0[6-9][0-9]{9}$' then pg_catalog.right(digits, 10)
    else digits
  end
  from (select pg_catalog.regexp_replace(coalesce(p_mobile, ''), '\D', '', 'g') as digits) cleaned;
$$;

-- A customer who gives no date gets today's date in India, not in UTC, and a
-- returning customer is found whichever way the number was typed.
create or replace function public.create_ad_work_from_enquiry(p_enquiry_id uuid)
 RETURNS TABLE(ad_work_id uuid, was_created boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_enquiry public.enquiries%rowtype;
  v_existing_id uuid;
  v_customer_id uuid;
  v_city_id uuid;
  v_ad_work_id uuid;
  v_start_date date;
  v_end_date date;
  v_day_count integer;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  select id into v_existing_id
  from public.ad_works
  where enquiry_id = p_enquiry_id
  limit 1;

  if v_existing_id is not null then
    return query select v_existing_id, false;
    return;
  end if;

  select * into v_enquiry
  from public.enquiries
  where id = p_enquiry_id;

  if not found then
    raise exception 'Enquiry not found' using errcode = 'P0002';
  end if;

  select id into v_customer_id
  from public.customers
  where public.m6_normalize_mobile(phone) = public.m6_normalize_mobile(v_enquiry.phone)
  order by created_at asc
  limit 1;

  if v_customer_id is null then
    insert into public.customers (
      source_enquiry_id,
      name,
      business_name,
      phone,
      city,
      notes
    )
    values (
      v_enquiry.id,
      trim(v_enquiry.customer_name),
      trim(v_enquiry.business_name),
      trim(v_enquiry.phone),
      trim(v_enquiry.city),
      nullif(trim(coalesce(v_enquiry.notes, '')), '')
    )
    returning id into v_customer_id;
  end if;

  select id into v_city_id
  from public.cities
  where lower(name) = lower(trim(v_enquiry.city))
  limit 1;

  v_start_date := coalesce(v_enquiry.preferred_start_date, public.m30_business_date());
  v_day_count := greatest(coalesce(v_enquiry.number_of_days, 1), 1);
  v_end_date := v_start_date + (v_day_count - 1);

  insert into public.ad_works (
    customer_id,
    enquiry_id,
    title,
    city_id,
    start_date,
    end_date,
    status,
    package_type,
    customer_live_enabled,
    payment_status,
    notes,
    customer_name,
    business_name,
    customer_phone,
    city,
    areas_to_cover,
    advertisement_details,
    package_interest,
    live_tracking_requested,
    live_tracking_enabled,
    planning_status,
    number_of_days,
    photo_proof_needed,
    audio_video_proof_needed,
    area_update_needed,
    final_report_needed,
    customer_update_scheduled,
    customer_update_started,
    customer_update_in_progress,
    customer_update_area_covered,
    customer_update_completed,
    customer_update_report_ready
  )
  values (
    v_customer_id,
    v_enquiry.id,
    trim(v_enquiry.business_name) || ' Ad Work',
    v_city_id,
    v_start_date,
    v_end_date,
    'scheduled',
    case
      when v_enquiry.package_interest in ('basic', 'standard', 'premium')
        then v_enquiry.package_interest::public.package_type
      else 'basic'::public.package_type
    end,
    false,
    'not_paid',
    nullif(trim(coalesce(v_enquiry.notes, '')), ''),
    trim(v_enquiry.customer_name),
    trim(v_enquiry.business_name),
    trim(v_enquiry.phone),
    trim(v_enquiry.city),
    nullif(trim(coalesce(v_enquiry.required_areas, '')), ''),
    nullif(trim(coalesce(v_enquiry.message, '')), ''),
    coalesce(v_enquiry.package_interest, 'not_sure'),
    coalesce(v_enquiry.live_tracking_needed, 'not_sure'),
    false,
    'planned',
    v_day_count,
    true,
    false,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    false
  )
  returning id into v_ad_work_id;

  perform public.sync_ad_work_days(
    v_ad_work_id,
    v_start_date,
    v_day_count,
    null,
    null,
    nullif(trim(coalesce(v_enquiry.required_areas, '')), '')
  );

  if nullif(trim(coalesce(v_enquiry.required_areas, '')), '') is not null then
    insert into public.ad_work_areas (
      ad_work_id,
      custom_area_text,
      planned_area_text,
      status,
      manual_note
    )
    values (
      v_ad_work_id,
      trim(v_enquiry.required_areas),
      trim(v_enquiry.required_areas),
      'pending',
      'Planned from enquiry'
    );
  end if;

  update public.enquiries
  set status = 'converted',
      updated_at = now()
  where id = v_enquiry.id;

  return query select v_ad_work_id, true;
end;
$function$;

create or replace function public.admin_create_enquiry_v1(p_request_id uuid, p_enquiry jsonb)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_source text := coalesce(p_enquiry ->> 'source', 'phone_call');
  v_package text := coalesce(p_enquiry ->> 'packageInterest', 'not_sure');
  v_name text := public.m31_clean_text(p_enquiry ->> 'customerName', 80);
  v_business text := public.m31_clean_text(p_enquiry ->> 'businessName', 120);
  v_phone text := public.m31_clean_text(p_enquiry ->> 'mobileNumber', 20);
  v_city text := public.m31_clean_text(p_enquiry ->> 'cityTown', 80);
  v_days integer;
  v_date date;
  v_created integer;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'A request reference is required' using errcode = '22023';
  end if;
  if v_name is null then raise exception 'Customer name is required' using errcode = '22023'; end if;
  if v_business is null then raise exception 'Business or shop name is required' using errcode = '22023'; end if;
  if v_city is null then raise exception 'City or town is required' using errcode = '22023'; end if;
  if v_phone is null or v_phone !~ '^\+?[0-9][0-9 -]{7,18}$' then
    raise exception 'Enter a valid mobile number' using errcode = '22023';
  end if;
  if v_source not in ('phone_call', 'whatsapp', 'admin') then
    raise exception 'Choose how the customer contacted you' using errcode = '22023';
  end if;
  if v_package not in ('basic', 'standard', 'premium', 'not_sure') then
    raise exception 'Choose a valid package' using errcode = '22023';
  end if;
  if coalesce(p_enquiry ->> 'consentToContact', 'false') <> 'true' then
    raise exception 'Confirm that the customer agreed to be contacted' using errcode = '22023';
  end if;
  begin
    v_days := coalesce(nullif(p_enquiry ->> 'numberOfDays', '')::integer, 1);
    v_date := nullif(p_enquiry ->> 'preferredDate', '')::date;
  exception when others then
    raise exception 'Enter a valid date and number of days' using errcode = '22023';
  end;
  if v_days < 1 or v_days > 60 then
    raise exception 'Number of days must be between 1 and 60' using errcode = '22023';
  end if;

  insert into public.enquiries (
    id, customer_name, business_name, phone, city, required_areas, preferred_start_date,
    number_of_days, source, status, message, package_interest, live_tracking_needed,
    notes, consent_to_contact
  ) values (
    p_request_id, v_name, v_business, v_phone, v_city,
    public.m31_clean_text(p_enquiry ->> 'areasToCover', 500), v_date, v_days,
    v_source::public.enquiry_source, 'new',
    public.m31_clean_text(p_enquiry ->> 'advertisementDetails', 1000), v_package, 'no',
    public.m31_clean_text(p_enquiry ->> 'notes', 600), true
  ) on conflict (id) do nothing;
  get diagnostics v_created = row_count;

  if v_created = 1 then
    perform public.m31_write_audit('enquiry_added_by_admin', 'enquiry', p_request_id, jsonb_build_object('source', v_source));
  end if;
  return p_request_id;
end;
$$;

create or replace function public.admin_save_town_v1(
  p_town_id uuid,
  p_name text,
  p_district text default null,
  p_state text default null,
  p_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_name text := public.m31_clean_text(p_name, 80);
  v_id uuid := p_town_id;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if v_name is null then raise exception 'Town name is required' using errcode = '22023'; end if;
  if exists (select 1 from public.cities c where lower(c.name) = lower(v_name) and c.id is distinct from p_town_id) then
    raise exception 'This town is already in the list' using errcode = '23505';
  end if;

  if v_id is null then
    insert into public.cities (name, district, state, active)
    values (v_name, public.m31_clean_text(p_district, 80), public.m31_clean_text(p_state, 80), coalesce(p_active, true))
    returning id into v_id;
  else
    update public.cities
    set name = v_name,
        district = public.m31_clean_text(p_district, 80),
        state = public.m31_clean_text(p_state, 80),
        active = coalesce(p_active, true)
    where id = v_id;
    if not found then raise exception 'Town not found' using errcode = 'P0002'; end if;
  end if;

  perform public.m31_write_audit(case when p_town_id is null then 'town_added' else 'town_updated' end, 'city', v_id,
    jsonb_build_object('active', coalesce(p_active, true)));
  return v_id;
end;
$$;

create or replace function public.admin_save_area_v1(
  p_area_id uuid,
  p_town_id uuid,
  p_name text,
  p_center_lat numeric default null,
  p_center_lng numeric default null,
  p_radius_meters integer default null,
  p_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_name text := public.m31_clean_text(p_name, 80);
  v_id uuid := p_area_id;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if v_name is null then raise exception 'Area name is required' using errcode = '22023'; end if;
  if not exists (select 1 from public.cities c where c.id = p_town_id) then
    raise exception 'Choose the town this area is in' using errcode = '22023';
  end if;
  if (p_center_lat is null) <> (p_center_lng is null) then
    raise exception 'Enter both numbers of the map point, or leave both empty' using errcode = '22023';
  end if;
  if p_center_lat is not null and (p_center_lat not between 6 and 38 or p_center_lng not between 68 and 98) then
    raise exception 'This map point is outside India. Check that the two numbers are in the right order' using errcode = '22023';
  end if;
  if coalesce(p_radius_meters, 500) not between 50 and 10000 then
    raise exception 'The area size must be between 50 and 10000 metres' using errcode = '22023';
  end if;
  if exists (select 1 from public.areas a where a.city_id = p_town_id and lower(a.name) = lower(v_name) and a.id is distinct from p_area_id) then
    raise exception 'This town already has an area with that name' using errcode = '23505';
  end if;

  if v_id is null then
    insert into public.areas (city_id, name, center_lat, center_lng, radius_meters, active)
    values (p_town_id, v_name, p_center_lat, p_center_lng, coalesce(p_radius_meters, 500), coalesce(p_active, true))
    returning id into v_id;
  else
    update public.areas
    set city_id = p_town_id,
        name = v_name,
        center_lat = p_center_lat,
        center_lng = p_center_lng,
        radius_meters = coalesce(p_radius_meters, 500),
        active = coalesce(p_active, true)
    where id = v_id;
    if not found then raise exception 'Area not found' using errcode = 'P0002'; end if;
  end if;

  perform public.m31_write_audit(case when p_area_id is null then 'area_added' else 'area_updated' end, 'area', v_id,
    jsonb_build_object('active', coalesce(p_active, true), 'has_map_point', p_center_lat is not null));
  return v_id;
end;
$$;

create or replace function public.admin_update_customer_v1(
  p_customer_id uuid,
  p_name text,
  p_business_name text,
  p_phone text,
  p_city text,
  p_address text,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_phone text := public.m31_clean_text(p_phone, 20);
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if public.m31_clean_text(p_name, 80) is null then
    raise exception 'Customer name is required' using errcode = '22023';
  end if;
  if v_phone is null or v_phone !~ '^\+?[0-9][0-9 -]{7,18}$' then
    raise exception 'Enter a valid mobile number' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.customers c
    where c.id <> p_customer_id
      and public.m6_normalize_mobile(c.phone) = public.m6_normalize_mobile(v_phone)
  ) then
    raise exception 'Another customer already has this mobile number' using errcode = '23505';
  end if;

  update public.customers
  set name = public.m31_clean_text(p_name, 80),
      business_name = public.m31_clean_text(p_business_name, 120),
      phone = v_phone,
      city = public.m31_clean_text(p_city, 80),
      address = public.m31_clean_text(p_address, 300),
      notes = public.m31_clean_text(p_notes, 1000),
      updated_at = now()
  where id = p_customer_id;
  if not found then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  perform public.m31_write_audit('customer_updated', 'customer', p_customer_id);
end;
$$;

-- Planned areas for a job. A removed area is only dropped while nobody has
-- marked it by hand, so a recorded decision is never lost silently.
create unique index if not exists ad_work_areas_m31_work_area_unique
  on public.ad_work_areas (ad_work_id, area_id)
  where ad_work_day_id is null and area_id is not null;

create or replace function public.admin_set_ad_work_areas_v1(p_ad_work_id uuid, p_area_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_ids uuid[] := coalesce(p_area_ids, '{}'::uuid[]);
  v_count integer;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.ad_works w where w.id = p_ad_work_id) then
    raise exception 'Ad Work not found' using errcode = 'P0002';
  end if;
  if cardinality(v_ids) > 60 then
    raise exception 'Choose at most 60 areas' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_ids) chosen(id) where not exists (select 1 from public.areas a where a.id = chosen.id)) then
    raise exception 'One of the chosen areas no longer exists' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.ad_work_areas planned
    where planned.ad_work_id = p_ad_work_id and planned.ad_work_day_id is null
      and planned.area_id is not null and planned.area_id <> all (v_ids)
      and planned.status in ('manual', 'missed')
  ) then
    raise exception 'An area you removed was already marked by hand. Set it back to automatic first' using errcode = '22000';
  end if;

  delete from public.ad_work_areas planned
  where planned.ad_work_id = p_ad_work_id and planned.ad_work_day_id is null
    and planned.area_id is not null and planned.area_id <> all (v_ids);

  insert into public.ad_work_areas (ad_work_id, area_id, status)
  select p_ad_work_id, chosen.id, 'pending'
  from (select distinct id from unnest(v_ids) picked(id)) chosen
  on conflict (ad_work_id, area_id) where ad_work_day_id is null and area_id is not null do nothing;

  select count(*) into v_count from public.ad_work_areas planned
  where planned.ad_work_id = p_ad_work_id and planned.ad_work_day_id is null and planned.area_id is not null;
  perform public.m31_write_audit('planned_areas_saved', 'ad_work', p_ad_work_id, jsonb_build_object('area_count', v_count));
  return v_count;
end;
$$;

create or replace function public.admin_mark_area_coverage_v1(p_ad_work_area_id uuid, p_mark text, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_reason text := public.m31_clean_text(p_reason, 300);
  v_ad_work_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_mark not in ('covered', 'missed', 'automatic') then
    raise exception 'Choose covered, missed or automatic' using errcode = '22023';
  end if;
  if p_mark <> 'automatic' and v_reason is null then
    raise exception 'Write a short reason when you mark an area by hand' using errcode = '22023';
  end if;

  update public.ad_work_areas
  set status = case p_mark when 'covered' then 'manual' when 'missed' then 'missed' else 'pending' end::public.area_coverage_status,
      manual_note = case when p_mark = 'automatic' then null else v_reason end,
      updated_at = now()
  where id = p_ad_work_area_id
  returning ad_work_id into v_ad_work_id;
  if v_ad_work_id is null then raise exception 'Planned area not found' using errcode = 'P0002'; end if;
  perform public.m31_write_audit('area_coverage_marked', 'ad_work', v_ad_work_id,
    jsonb_build_object('ad_work_area_id', p_ad_work_area_id, 'mark', p_mark));
end;
$$;

create or replace function public.m31_distance_meters(
  p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision
)
returns double precision
language sql
immutable
set search_path = pg_catalog
as $$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;

-- The locations of one day that can be relied on, in order. Rough points (worse
-- than 100 metres) and simulator points are left out, and so is a jump faster
-- than 45 metres a second from the last good reading: that is a bad reading, not
-- a journey. If both a phone and a vehicle device reported, only the one with
-- more points is used, so movement is not counted twice. Distance, stops, the
-- route drawing and area coverage all read this one list.
create or replace function public.m31_day_usable_points(p_day_id uuid)
returns table(recorded_at timestamptz, lat double precision, lng double precision, accuracy double precision, family text)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_family text;
  v_good_lat double precision;
  v_good_lng double precision;
  v_good_at timestamptz;
  v_moved double precision;
  v_row record;
begin
  select case when p.source in ('device', 'physical_device') then 'device' else 'phone' end
  into v_family
  from public.location_points p
  where p.ad_work_day_id = p_day_id and not p.synthetic and coalesce(p.accuracy_meters, 0) <= 100
  group by 1 order by count(*) desc, 1 desc limit 1;

  for v_row in
    select p.recorded_at as at, p.lat::double precision as point_lat, p.lng::double precision as point_lng,
      coalesce(p.accuracy_meters, 0)::double precision as point_accuracy
    from public.location_points p
    where p.ad_work_day_id = p_day_id and not p.synthetic and coalesce(p.accuracy_meters, 0) <= 100
      and (case when p.source in ('device', 'physical_device') then 'device' else 'phone' end) = v_family
    order by p.recorded_at, p.id
  loop
    if v_good_at is not null then
      v_moved := public.m31_distance_meters(v_good_lat, v_good_lng, v_row.point_lat, v_row.point_lng);
      continue when v_moved > 100 and v_moved > 45 * greatest(1, extract(epoch from v_row.at - v_good_at));
    end if;
    v_good_lat := v_row.point_lat; v_good_lng := v_row.point_lng; v_good_at := v_row.at;
    recorded_at := v_row.at; lat := v_row.point_lat; lng := v_row.point_lng; accuracy := v_row.point_accuracy; family := v_family;
    return next;
  end loop;
end;
$$;
revoke all on function public.m31_day_usable_points(uuid) from public, anon, authenticated;

-- What the saved locations say about one day. Distance is not counted across a
-- gap of more than ten minutes, and small wobble while standing still is ignored.
create or replace function public.m31_day_activity(p_day_id uuid, p_include_path boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  c_max_gap constant interval := interval '10 minutes';
  c_stop_radius constant double precision := 75;
  c_stop_length constant interval := interval '10 minutes';
  v_ad_work_id uuid;
  v_family text;
  v_total integer := 0;
  v_usable integer := 0;
  v_first timestamptz;
  v_last timestamptz;
  v_longest_gap interval := interval '0';
  v_distance double precision := 0;
  v_inside_distance double precision := 0;
  v_stops jsonb := '[]'::jsonb;
  v_path jsonb := '[]'::jsonb;
  v_step integer;
  v_prev_at timestamptz;
  v_anchor_lat double precision;
  v_anchor_lng double precision;
  v_anchor_inside boolean;
  v_stop_lat double precision;
  v_stop_lng double precision;
  v_stop_from timestamptz;
  v_moved double precision;
  v_row record;
begin
  select d.ad_work_id into v_ad_work_id from public.ad_work_days d where d.id = p_day_id;

  select count(*) into v_total
  from public.location_points p where p.ad_work_day_id = p_day_id and not p.synthetic;

  select count(*), max(point.family) into v_usable, v_family from public.m31_day_usable_points(p_day_id) point;
  v_step := greatest(1, ceil(v_usable / 300.0)::integer);

  for v_row in
    select point.recorded_at, point.lat, point.lng, point.accuracy,
      row_number() over (order by point.recorded_at) as position,
      exists (
        select 1 from public.ad_work_areas planned
        join public.areas a on a.id = planned.area_id
        where planned.ad_work_id = v_ad_work_id and planned.ad_work_day_id is null and a.center_lat is not null
          and public.m31_distance_meters(point.lat, point.lng, a.center_lat, a.center_lng) <= coalesce(a.radius_meters, 500)
      ) as inside
    from public.m31_day_usable_points(p_day_id) point
    order by point.recorded_at
  loop
    if p_include_path and ((v_row.position - 1) % v_step = 0 or v_row.position = v_usable) then
      v_path := v_path || jsonb_build_object('at', v_row.recorded_at, 'lat', v_row.lat, 'lng', v_row.lng);
    end if;

    if v_prev_at is null or v_row.recorded_at - v_prev_at > c_max_gap then
      if v_prev_at is null then
        v_first := v_row.recorded_at;
      else
        v_longest_gap := greatest(v_longest_gap, v_row.recorded_at - v_prev_at);
        if v_prev_at - v_stop_from >= c_stop_length then
          v_stops := v_stops || jsonb_build_object('from', v_stop_from, 'to', v_prev_at, 'lat', v_stop_lat, 'lng', v_stop_lng);
        end if;
      end if;
      v_anchor_lat := v_row.lat; v_anchor_lng := v_row.lng; v_anchor_inside := v_row.inside;
      v_stop_lat := v_row.lat; v_stop_lng := v_row.lng; v_stop_from := v_row.recorded_at;
      v_prev_at := v_row.recorded_at;
      continue;
    end if;

    v_longest_gap := greatest(v_longest_gap, v_row.recorded_at - v_prev_at);
    v_moved := public.m31_distance_meters(v_anchor_lat, v_anchor_lng, v_row.lat, v_row.lng);
    if v_moved > greatest(25, v_row.accuracy) then
      v_distance := v_distance + v_moved;
      if v_anchor_inside and v_row.inside then v_inside_distance := v_inside_distance + v_moved; end if;
      v_anchor_lat := v_row.lat; v_anchor_lng := v_row.lng; v_anchor_inside := v_row.inside;
    end if;
    if public.m31_distance_meters(v_stop_lat, v_stop_lng, v_row.lat, v_row.lng) > c_stop_radius then
      if v_prev_at - v_stop_from >= c_stop_length then
        v_stops := v_stops || jsonb_build_object('from', v_stop_from, 'to', v_prev_at, 'lat', v_stop_lat, 'lng', v_stop_lng);
      end if;
      v_stop_lat := v_row.lat; v_stop_lng := v_row.lng; v_stop_from := v_row.recorded_at;
    end if;
    v_prev_at := v_row.recorded_at;
  end loop;

  if v_prev_at is not null and v_prev_at - v_stop_from >= c_stop_length then
    v_stops := v_stops || jsonb_build_object('from', v_stop_from, 'to', v_prev_at, 'lat', v_stop_lat, 'lng', v_stop_lng);
  end if;
  v_last := v_prev_at;

  return jsonb_build_object(
    'source', v_family,
    'pointCount', v_total,
    'usablePointCount', v_usable,
    'firstLocationAt', v_first,
    'lastLocationAt', v_last,
    'longestGapMinutes', round(extract(epoch from v_longest_gap) / 60)::integer,
    'approxDistanceMeters', round(v_distance)::integer,
    'approxDistanceInAreasMeters', round(v_inside_distance)::integer,
    'stops', v_stops,
    'path', v_path
  );
end;
$$;
revoke all on function public.m31_day_activity(uuid, boolean) from public, anon, authenticated;

-- Coverage for one job. An area counts as seen when at least two usable
-- locations fall inside it, so one bad reading cannot mark it.
create or replace function public.m31_ad_work_coverage(p_ad_work_id uuid, p_include_path boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_finished boolean;
  v_has_points boolean;
  v_areas jsonb;
  v_days jsonb;
begin
  select not exists (
      select 1 from public.ad_work_days d
      where d.ad_work_id = p_ad_work_id and d.execution_status not in ('completed', 'cancelled')
    ) and exists (select 1 from public.ad_work_days d where d.ad_work_id = p_ad_work_id and d.execution_status = 'completed')
    or exists (select 1 from public.ad_works w where w.id = p_ad_work_id and w.closure_status in ('closed', 'closed_with_issues'))
  into v_finished;
  select exists (
    select 1 from public.location_points p
    join public.ad_work_days d on d.id = p.ad_work_day_id
    where d.ad_work_id = p_ad_work_id and not p.synthetic and coalesce(p.accuracy_meters, 0) <= 100
  ) into v_has_points;

  with planned as (
    select w.id, w.area_id, w.status, w.manual_note, w.created_at,
      coalesce(a.name, w.custom_area_text, w.planned_area_text) as name,
      c.name as town, a.center_lat, a.center_lng, coalesce(a.radius_meters, 500) as radius_meters
    from public.ad_work_areas w
    left join public.areas a on a.id = w.area_id
    left join public.cities c on c.id = a.city_id
    where w.ad_work_id = p_ad_work_id and w.ad_work_day_id is null
      -- The enquiry's own wording stays as a line only until real areas are chosen.
      and (w.area_id is not null or not exists (
        select 1 from public.ad_work_areas other
        where other.ad_work_id = p_ad_work_id and other.ad_work_day_id is null and other.area_id is not null
      ))
  ), seen as (
    select planned.id, d.id as day_id, d.work_date, count(*) as point_count,
      min(p.recorded_at) as first_seen, max(p.recorded_at) as last_seen
    from public.ad_work_days d
    cross join lateral public.m31_day_usable_points(d.id) p
    join planned on public.m31_distance_meters(p.lat, p.lng, planned.center_lat, planned.center_lng) <= planned.radius_meters
      and d.ad_work_id = p_ad_work_id
    where planned.center_lat is not null
    group by planned.id, d.id, d.work_date
    having count(*) >= 2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', planned.id,
    'areaId', planned.area_id,
    'name', planned.name,
    'town', planned.town,
    'hasMapPoint', planned.center_lat is not null,
    'centerLat', planned.center_lat,
    'centerLng', planned.center_lng,
    'radiusMeters', planned.radius_meters,
    'status', case
      when planned.status = 'manual' then 'covered'
      when planned.status = 'missed' then 'missed'
      when totals.point_count is not null then 'covered'
      when planned.center_lat is not null and v_finished and v_has_points then 'missed'
      when v_finished then 'not_recorded'
      else 'pending' end,
    'markedBy', case when planned.status in ('manual', 'missed') then 'team' when totals.point_count is not null then 'location' else null end,
    'reason', case when planned.status in ('manual', 'missed') then planned.manual_note else null end,
    'firstSeenAt', totals.first_seen,
    'lastSeenAt', totals.last_seen,
    'dayIds', coalesce(totals.day_ids, '[]'::jsonb)
  ) order by planned.name, planned.id), '[]'::jsonb)
  into v_areas
  from planned
  left join lateral (
    select sum(seen.point_count) as point_count, min(seen.first_seen) as first_seen, max(seen.last_seen) as last_seen,
      jsonb_agg(seen.day_id order by seen.work_date) as day_ids
    from seen where seen.id = planned.id
  ) totals on true;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'workDate', d.work_date,
    'status', d.execution_status,
    'startedAt', d.execution_started_at,
    'completedAt', d.execution_completed_at,
    'breakMinutes', coalesce((
      select round(sum(extract(epoch from coalesce(h.effective_until, d.execution_completed_at, now()) - h.effective_from)) / 60)::integer
      from public.m21_execution_history h
      where h.ad_work_day_id = d.id and h.execution_status = 'on_break'
    ), 0),
    'photosUploaded', (select count(*) from public.proof_uploads u where u.ad_work_day_id = d.id and u.upload_status = 'uploaded'),
    'photosApproved', (select count(*) from public.proof_uploads u where u.ad_work_day_id = d.id and u.upload_status = 'uploaded' and u.review_status = 'approved'),
    'alertCount', (select count(*) from public.alerts al where al.ad_work_day_id = d.id and not al.synthetic),
    'customerNote', d.summary_note,
    'activity', public.m31_day_activity(d.id, p_include_path)
  ) order by d.work_date), '[]'::jsonb)
  into v_days
  from public.ad_work_days d where d.ad_work_id = p_ad_work_id;

  return jsonb_build_object('adWorkId', p_ad_work_id, 'finished', v_finished, 'hasLocations', v_has_points, 'areas', v_areas, 'days', v_days);
end;
$$;
revoke all on function public.m31_ad_work_coverage(uuid, boolean) from public, anon, authenticated;

create or replace function public.admin_get_ad_work_coverage_v1(p_ad_work_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.ad_works w where w.id = p_ad_work_id) then
    raise exception 'Ad Work not found' using errcode = 'P0002';
  end if;
  return public.m31_ad_work_coverage(p_ad_work_id, true);
end;
$$;

create or replace function public.admin_save_day_customer_note_v1(p_ad_work_day_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  update public.ad_work_days set summary_note = public.m31_clean_text(p_note, 500) where id = p_ad_work_day_id;
  if not found then raise exception 'Work day not found' using errcode = 'P0002'; end if;
  perform public.m31_write_audit('day_customer_note_saved', 'ad_work_day', p_ad_work_day_id);
end;
$$;

create or replace function public.admin_create_customer_update_v1(
  p_request_id uuid,
  p_ad_work_id uuid,
  p_ad_work_day_id uuid,
  p_type text,
  p_message text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_message text := public.m31_clean_text(p_message, 1500);
  v_created integer;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_request_id is null then raise exception 'A request reference is required' using errcode = '22023'; end if;
  if v_message is null then raise exception 'Write the message for the customer' using errcode = '22023'; end if;
  if p_type not in ('manual', 'in_progress', 'area_covered', 'report_ready') then
    raise exception 'Choose a valid update type' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ad_works w where w.id = p_ad_work_id) then
    raise exception 'Ad Work not found' using errcode = 'P0002';
  end if;
  if p_ad_work_day_id is not null and not exists (
    select 1 from public.ad_work_days d where d.id = p_ad_work_day_id and d.ad_work_id = p_ad_work_id
  ) then
    raise exception 'That day does not belong to this Ad Work' using errcode = '22023';
  end if;

  insert into public.customer_updates (id, ad_work_id, ad_work_day_id, type, message, created_by)
  values (p_request_id, p_ad_work_id, p_ad_work_day_id, p_type::public.customer_update_type, v_message, auth.uid())
  on conflict (id) do nothing;
  get diagnostics v_created = row_count;
  if v_created = 1 then
    perform public.m31_write_audit('customer_update_written', 'ad_work', p_ad_work_id, jsonb_build_object('type', p_type));
  end if;
  return p_request_id;
end;
$$;

create or replace function public.driver_set_availability(p_mobile text, p_work_code text, p_available boolean)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_driver_id uuid;
begin
  select driver_record.id into v_driver_id
  from public.ad_works aw
  join public.ad_work_assignments assignment on assignment.ad_work_id = aw.id
  join public.drivers driver_record on driver_record.id = assignment.driver_id
  where aw.execution_mode = 'driver_app'
    and aw.execution_release_status = 'released_to_driver'
    and aw.work_access_code_hash = public.m6_hash_work_code(p_work_code)
    and public.m6_normalize_mobile(driver_record.phone) = public.m6_normalize_mobile(p_mobile)
    and assignment.status = 'ready_for_execution'
  limit 1;
  if v_driver_id is null then
    raise exception 'Invalid work code or mobile number' using errcode = '42501';
  end if;

  update public.drivers
  set availability_status_text = case when coalesce(p_available, false) then 'available' else 'not_available' end
  where id = v_driver_id;
  insert into public.audit_logs (actor_type, actor_id, action, entity_type, entity_id, safe_details)
  values ('driver', v_driver_id, 'driver_availability_set', 'driver', v_driver_id, jsonb_build_object('available', coalesce(p_available, false)));
  return case when coalesce(p_available, false) then 'available' else 'not_available' end;
end;
$$;

do $grants$
declare
  v_signature text;
begin
  foreach v_signature in array array[
    'public.create_ad_work_from_enquiry(uuid)',
    'public.admin_create_enquiry_v1(uuid,jsonb)',
    'public.admin_save_town_v1(uuid,text,text,text,boolean)',
    'public.admin_save_area_v1(uuid,uuid,text,numeric,numeric,integer,boolean)',
    'public.admin_update_customer_v1(uuid,text,text,text,text,text,text)',
    'public.admin_set_ad_work_areas_v1(uuid,uuid[])',
    'public.admin_mark_area_coverage_v1(uuid,text,text)',
    'public.admin_get_ad_work_coverage_v1(uuid)',
    'public.admin_save_day_customer_note_v1(uuid,text)',
    'public.admin_create_customer_update_v1(uuid,uuid,uuid,text,text)'
  ] loop
    execute format('revoke all on function %s from public, anon', v_signature);
    execute format('grant execute on function %s to authenticated', v_signature);
  end loop;
end;
$grants$;

revoke all on function public.driver_set_availability(text, text, boolean) from public;
grant execute on function public.driver_set_availability(text, text, boolean) to anon, authenticated;
