-- M31 customer proof report.
--
-- After a job is closed an admin can make one report page for the customer. The
-- report is a frozen copy: later changes to the job do not change what the
-- customer was shown. It is opened with a long random link that expires and can
-- be turned off.
--
-- Privacy rules built in here, not left to the page:
--   * only a digest of the link is stored, so the database cannot reveal it;
--   * the copy holds no phone number, no driver detail, no internal note and no
--     location reading, only the customer's own job details and results;
--   * photos are small copies of approved proof photos of the same job, and a
--     copy that still carries camera data (which can hold a location) is refused;
--   * photo copies are removed when the link is turned off or has expired.
set search_path = public;

alter table public.reports
  add column if not exists token_hash text,
  add column if not exists expires_at timestamptz,
  add column if not exists disabled_at timestamptz,
  add column if not exists disabled_by uuid,
  add column if not exists shared_at timestamptz,
  add column if not exists view_count integer not null default 0,
  add column if not exists last_viewed_at timestamptz,
  add column if not exists customer_update_id uuid references public.customer_updates(id) on delete set null;

create unique index if not exists reports_m31_token_hash_unique on public.reports (token_hash) where token_hash is not null;
create index if not exists reports_m31_ad_work_idx on public.reports (ad_work_id, created_at desc);

create table if not exists public.report_photos (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports(id) on delete cascade,
  proof_upload_id uuid not null references public.proof_uploads(id) on delete cascade,
  position integer not null check (position between 1 and 12),
  caption text not null,
  image_base64 text not null check (length(image_base64) between 100 and 600000),
  created_at timestamptz not null default now(),
  unique (report_id, position),
  unique (report_id, proof_upload_id)
);
alter table public.report_photos enable row level security;
-- Reached only through the functions below.
revoke all on public.report_photos from anon, authenticated;
revoke all on public.reports from anon, authenticated;

create or replace function public.m31_hash_report_token(p_token text)
returns text
language sql
immutable
set search_path = pg_catalog, public
as $$
  select 'v1:' || pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;
revoke all on function public.m31_hash_report_token(text) from public, anon, authenticated;

create or replace function public.m31_purge_report_photos()
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  delete from public.report_photos photo using public.reports report
  where photo.report_id = report.id
    and (report.disabled_at is not null or report.expires_at <= clock_timestamp());
$$;
revoke all on function public.m31_purge_report_photos() from public, anon, authenticated;

create or replace function public.m31_build_report_snapshot(p_ad_work_id uuid, p_include_location boolean, p_team_note text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_work public.ad_works%rowtype;
  v_coverage jsonb;
  v_areas jsonb;
  v_days jsonb;
  v_distance integer;
begin
  select * into v_work from public.ad_works w where w.id = p_ad_work_id;
  v_coverage := public.m31_ad_work_coverage(p_ad_work_id, false);

  -- Without the location summary, only what the team marked by hand is stated.
  select coalesce(jsonb_agg(jsonb_build_object(
    'name', area ->> 'name',
    'status', case
      when area ->> 'markedBy' = 'team' then area ->> 'status'
      when p_include_location then area ->> 'status'
      else 'planned' end,
    'markedBy', case when area ->> 'markedBy' = 'team' or p_include_location then area ->> 'markedBy' else null end,
    'firstSeenAt', case when p_include_location and area ->> 'markedBy' = 'location' then area ->> 'firstSeenAt' else null end
  )), '[]'::jsonb) into v_areas
  from jsonb_array_elements(v_coverage -> 'areas') area;

  select coalesce(jsonb_agg(jsonb_build_object(
    'date', day_item ->> 'workDate',
    'status', day_item ->> 'status',
    'startedAt', day_item ->> 'startedAt',
    'completedAt', day_item ->> 'completedAt',
    'breakMinutes', (day_item ->> 'breakMinutes')::integer,
    'photosApproved', (day_item ->> 'photosApproved')::integer,
    'note', day_item ->> 'customerNote',
    'areasSeen', case when p_include_location then (
      select coalesce(jsonb_agg(area ->> 'name'), '[]'::jsonb)
      from jsonb_array_elements(v_coverage -> 'areas') area
      where area -> 'dayIds' ? (day_item ->> 'id')
    ) else '[]'::jsonb end,
    'approxDistanceMeters', case when p_include_location and (day_item #>> '{activity,usablePointCount}')::integer >= 2
      then (day_item #>> '{activity,approxDistanceMeters}')::integer else null end,
    'stopCount', case when p_include_location and (day_item #>> '{activity,usablePointCount}')::integer >= 2
      then jsonb_array_length(day_item #> '{activity,stops}') else null end
  )), '[]'::jsonb) into v_days
  from jsonb_array_elements(v_coverage -> 'days') day_item
  where day_item ->> 'status' <> 'cancelled';

  select sum((day_item ->> 'approxDistanceMeters')::integer) into v_distance from jsonb_array_elements(v_days) day_item;

  return jsonb_build_object(
    'version', 1,
    'reference', 'AW-' || upper(left(replace(p_ad_work_id::text, '-', ''), 8)),
    'businessName', v_work.business_name,
    'customerName', v_work.customer_name,
    'title', v_work.title,
    'town', v_work.city,
    'message', v_work.advertisement_details,
    'package', v_work.package_interest,
    'startDate', v_work.start_date,
    'endDate', v_work.end_date,
    'plannedAreasText', v_work.areas_to_cover,
    'outcome', case when v_work.closure_status = 'closed_with_issues' then 'completed_with_issues' else 'completed' end,
    'closedAt', v_work.closure_closed_at,
    'areas', v_areas,
    'days', v_days,
    'locationIncluded', p_include_location,
    'approxDistanceMeters', v_distance,
    'teamNote', public.m31_clean_text(p_team_note, 600),
    'generatedAt', now()
  );
end;
$$;
revoke all on function public.m31_build_report_snapshot(uuid, boolean, text) from public, anon, authenticated;

create or replace function public.admin_preview_customer_report_v1(p_ad_work_id uuid, p_include_location boolean, p_team_note text default null)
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
  return public.m31_build_report_snapshot(p_ad_work_id, coalesce(p_include_location, false), p_team_note);
end;
$$;

create or replace function public.admin_create_customer_report_v1(
  p_ad_work_id uuid,
  p_include_location boolean,
  p_team_note text,
  p_valid_days integer,
  p_photos jsonb default '[]'::jsonb
)
returns table(report_id uuid, report_token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_work public.ad_works%rowtype;
  v_review_status text;
  v_point_count integer;
  v_token text;
  v_report_id uuid;
  v_update_id uuid;
  v_expires timestamptz;
  v_photo jsonb;
  v_position integer := 0;
  v_proof public.proof_uploads%rowtype;
  v_bytes bytea;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into v_work from public.ad_works w where w.id = p_ad_work_id for update;
  if not found then raise exception 'Ad Work not found' using errcode = 'P0002'; end if;
  if v_work.closure_status not in ('closed', 'closed_with_issues') then
    raise exception 'Close the Ad Work before making the customer report' using errcode = '22000';
  end if;
  if p_valid_days is null or p_valid_days not between 1 and 180 then
    raise exception 'The link can stay open for 1 to 180 days' using errcode = '22023';
  end if;
  -- Proof photos are kept for 12 months after closure, so a link must not promise
  -- them for longer than that.
  v_expires := least(now() + make_interval(days => p_valid_days), coalesce(v_work.closure_closed_at, now()) + interval '12 months');
  if v_expires <= now() + interval '1 day' then
    raise exception 'This work was closed about a year ago and its photos are due to be deleted. A new report cannot be made' using errcode = '22000';
  end if;
  if jsonb_typeof(coalesce(p_photos, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_photos, '[]'::jsonb)) > 12 then
    raise exception 'Choose at most 12 photos' using errcode = '22023';
  end if;
  if coalesce(p_include_location, false) then
    select r.review_status into v_review_status from public.location_proof_reviews r where r.ad_work_id = p_ad_work_id limit 1;
    select count(*) into v_point_count from public.location_points p where p.ad_work_id = p_ad_work_id;
    if public.m12_final_location_proof_status(v_work.mobile_location_proof_required, v_review_status, v_point_count) <> 'reviewed_by_team' then
      raise exception 'Review the Phone Location Proof before adding location results to the report' using errcode = '22000';
    end if;
  end if;

  update public.reports
  set disabled_at = now(), disabled_by = auth.uid(), status = 'disabled'
  where ad_work_id = p_ad_work_id and disabled_at is null;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  insert into public.customer_updates (ad_work_id, type, message, created_by)
  values (p_ad_work_id, 'report_ready', 'Your proof report is ready. Please open the report link we sent you.', auth.uid())
  returning id into v_update_id;

  insert into public.reports (ad_work_id, status, generated_at, generated_by, report_snapshot, token_hash, expires_at, customer_update_id)
  values (p_ad_work_id, 'generated', now(), auth.uid(),
    public.m31_build_report_snapshot(p_ad_work_id, coalesce(p_include_location, false), p_team_note),
    public.m31_hash_report_token(v_token), v_expires, v_update_id)
  returning id into v_report_id;

  for v_photo in select value from jsonb_array_elements(coalesce(p_photos, '[]'::jsonb)) loop
    v_position := v_position + 1;
    select * into v_proof from public.proof_uploads u
    where u.id = (v_photo ->> 'proofUploadId')::uuid
      and u.ad_work_id = p_ad_work_id and u.upload_status = 'uploaded' and u.review_status = 'approved';
    if not found then
      raise exception 'Only approved photos of this job can be added' using errcode = '22023';
    end if;
    begin
      v_bytes := decode(v_photo ->> 'imageBase64', 'base64');
    exception when others then
      raise exception 'A photo could not be read. Try again' using errcode = '22023';
    end;
    if v_bytes is null or substring(v_bytes from 1 for 3) <> '\xffd8ff'::bytea then
      raise exception 'Report photos must be JPEG copies' using errcode = '22023';
    end if;
    if position('\x457869660000'::bytea in v_bytes) > 0 then
      raise exception 'A photo still carries camera details. Try again' using errcode = '22023';
    end if;
    insert into public.report_photos (report_id, proof_upload_id, position, caption, image_base64)
    values (v_report_id, v_proof.id, v_position,
      coalesce(public.m31_clean_text(v_photo ->> 'caption', 120), public.m31_clean_text(v_proof.area_place_name, 120), 'Work photo'),
      v_photo ->> 'imageBase64');
  end loop;

  perform public.m31_purge_report_photos();
  perform public.m31_write_audit('customer_report_created', 'ad_work', p_ad_work_id,
    jsonb_build_object('report_id', v_report_id, 'photo_count', v_position, 'valid_days', p_valid_days, 'location_included', coalesce(p_include_location, false)));
  return query select v_report_id, v_token, v_expires;
end;
$$;

create or replace function public.admin_list_customer_reports_v1(p_ad_work_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  perform public.m31_purge_report_photos();
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', report.id,
      'createdAt', report.created_at,
      'expiresAt', report.expires_at,
      'state', case when report.disabled_at is not null then 'turned_off' when report.expires_at <= now() then 'expired' else 'open' end,
      'sharedAt', report.shared_at,
      'viewCount', report.view_count,
      'lastViewedAt', report.last_viewed_at,
      'locationIncluded', coalesce((report.report_snapshot ->> 'locationIncluded')::boolean, false)
    ) order by report.created_at desc), '[]'::jsonb)
    from public.reports report
    where report.ad_work_id = p_ad_work_id and report.token_hash is not null
  );
end;
$$;

create or replace function public.admin_update_customer_report_v1(p_report_id uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_report public.reports%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into v_report from public.reports r where r.id = p_report_id for update;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;

  if p_action = 'turn_off' then
    update public.reports set disabled_at = coalesce(disabled_at, now()), disabled_by = coalesce(disabled_by, auth.uid()), status = 'disabled'
    where id = p_report_id;
    perform public.m31_purge_report_photos();
  elsif p_action = 'mark_shared' then
    if v_report.disabled_at is not null or v_report.expires_at <= now() then
      raise exception 'This link is no longer open. Make a new one' using errcode = '22000';
    end if;
    update public.reports set shared_at = now(), status = 'shared' where id = p_report_id;
    update public.customer_updates
    set sharing_status = 'shared_manually', sharing_method = 'manual_whatsapp', shared_at = now(), shared_by = auth.uid(), updated_at = now()
    where id = v_report.customer_update_id;
  else
    raise exception 'Choose a valid action' using errcode = '22023';
  end if;
  perform public.m31_write_audit('customer_report_' || p_action, 'ad_work', v_report.ad_work_id, jsonb_build_object('report_id', p_report_id));
end;
$$;

-- Public. A wrong, expired or turned-off link all give the same empty answer.
create or replace function public.get_customer_report(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_report public.reports%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  update public.reports r
  set view_count = r.view_count + 1, last_viewed_at = now()
  where r.token_hash = public.m31_hash_report_token(p_token)
    and r.disabled_at is null and r.expires_at > now()
  returning * into v_report;
  if v_report.id is null then return null; end if;
  return v_report.report_snapshot || jsonb_build_object(
    'expiresAt', v_report.expires_at,
    'photos', (
      select coalesce(jsonb_agg(jsonb_build_object('id', photo.id, 'caption', photo.caption) order by photo.position), '[]'::jsonb)
      from public.report_photos photo where photo.report_id = v_report.id
    )
  );
end;
$$;

create or replace function public.get_customer_report_photo(p_token text, p_photo_id uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select photo.image_base64
  from public.report_photos photo
  join public.reports report on report.id = photo.report_id
  where photo.id = p_photo_id
    and p_token ~ '^[0-9a-f]{64}$'
    and report.token_hash = public.m31_hash_report_token(p_token)
    and report.disabled_at is null and report.expires_at > now();
$$;

create or replace function public.run_data_retention(p_deleted_proof_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_enquiries integer:=0; v_location_points integer:=0; v_proofs integer:=0;
  v_summaries integer:=0; v_audit integer:=0; v_reports integer:=0; v_result jsonb;
begin
  delete from public.enquiries where status in ('rejected','not_interested','invalid_spam')
    and created_at<clock_timestamp()-interval '180 days'; get diagnostics v_enquiries=row_count;
  delete from public.location_points lp using public.tracking_sessions ts,public.ad_work_days awd,public.ad_works aw
    where lp.tracking_session_id=ts.id and ts.ad_work_day_id=awd.id and awd.ad_work_id=aw.id
      and aw.closure_closed_at<clock_timestamp()-interval '90 days'
      and not exists(select 1 from public.m23_comparison_pairs cp
        where cp.phone_point_id=lp.id or cp.physical_point_id=lp.id);
  get diagnostics v_location_points=row_count;
  delete from public.proof_uploads where id=any(coalesce(p_deleted_proof_ids,'{}')); get diagnostics v_proofs=row_count;
  delete from public.final_proof_summaries fps using public.ad_works aw where fps.ad_work_id=aw.id
    and aw.closure_closed_at<clock_timestamp()-interval '12 months'; get diagnostics v_summaries=row_count;
  delete from public.audit_logs where created_at<clock_timestamp()-interval '12 months'
    and entity_type not in ('m23_comparison','alert'); get diagnostics v_audit=row_count;
  perform public.m31_purge_report_photos();
  delete from public.reports r where r.created_at<clock_timestamp()-interval '12 months'; get diagnostics v_reports=row_count;
  v_result:=jsonb_build_object('enquiries',v_enquiries,'location_points',v_location_points,
    'proof_uploads',v_proofs,'final_summaries',v_summaries,'audit_logs',v_audit,'reports',v_reports);
  insert into public.data_retention_runs(result_status,safe_counts) values('completed',v_result);
  return v_result;
end;
$function$;

do $grants$
declare
  v_signature text;
begin
  foreach v_signature in array array[
    'public.admin_preview_customer_report_v1(uuid,boolean,text)',
    'public.admin_create_customer_report_v1(uuid,boolean,text,integer,jsonb)',
    'public.admin_list_customer_reports_v1(uuid)',
    'public.admin_update_customer_report_v1(uuid,text)'
  ] loop
    execute format('revoke all on function %s from public, anon', v_signature);
    execute format('grant execute on function %s to authenticated', v_signature);
  end loop;
end;
$grants$;

revoke all on function public.get_customer_report(text) from public;
revoke all on function public.get_customer_report_photo(text, uuid) from public;
grant execute on function public.get_customer_report(text) to anon, authenticated;
grant execute on function public.get_customer_report_photo(text, uuid) to anon, authenticated;
