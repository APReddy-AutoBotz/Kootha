-- M33: a driver without a smartphone can do a whole job.
--
-- * The team starts and completes the work after a phone call. The GPS device in
--   the vehicle records the way, with no driver app, Work Code or photos.
-- * Readings from the device find the job that is running, also when the vehicle
--   has finished jobs or the next one in the calendar. Before this, a second job
--   on the same vehicle made every reading ambiguous and it was refused.
-- * A job without photos closes normally.
-- * The customer report can carry locations that came only from the device.
-- * The admin can add a driver and vehicle by hand.

-- Body from 20260727010000_m21_secure_http_telemetry_ingestion.sql, with the
-- running job chosen when the vehicle has more than one.
create or replace function public.m21_persist_telemetry_event(
  p_credential_id uuid,
  p_adapter_id text,
  p_adapter_version text,
  p_idempotency_identity text,
  p_content_hash text,
  p_raw_payload_hash text,
  p_client_event_id text,
  p_stream_epoch text,
  p_sequence bigint,
  p_captured_at timestamptz,
  p_received_at timestamptz,
  p_normalized_at timestamptz,
  p_latitude numeric,
  p_longitude numeric,
  p_altitude_meters numeric,
  p_accuracy_meters numeric,
  p_speed_mps numeric,
  p_heading_degrees numeric,
  p_satellites integer,
  p_heartbeat boolean,
  p_battery_percent numeric,
  p_external_power boolean,
  p_firmware_version text,
  p_gps_fix text,
  p_gsm_signal_dbm numeric,
  p_observations jsonb,
  p_quality text,
  p_source text,
  p_synthetic boolean,
  p_processing_version text
)
returns table(
  disposition text,
  freshness text,
  offline_backfill boolean,
  quality text,
  reason_code text,
  retryable boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_credential public.gps_device_credential_metadata%rowtype;
  v_device public.gps_devices%rowtype;
  v_existing public.telemetry_receipts%rowtype;
  v_sequence_existing public.telemetry_receipts%rowtype;
  v_stream public.telemetry_stream_state%rowtype;
  v_policy public.m21_ingestion_policies%rowtype;
  v_link_count integer;
  v_assignment_count integer;
  v_release_count integer;
  v_execution_count integer;
  v_link public.gps_device_vehicle_links%rowtype;
  v_assignment public.m21_assignment_history%rowtype;
  v_day public.ad_work_days%rowtype;
  v_execution public.m21_execution_history%rowtype;
  v_actual_end timestamptz;
  v_current_execution_status text;
  v_current_execution_boundary timestamptz;
  v_receipt_id uuid := gen_random_uuid();
  v_session_id uuid;
  v_location boolean;
  v_work_valid boolean := false;
  v_sequence_gap boolean := false;
  v_out_of_order boolean := false;
  v_stream_found boolean := false;
  v_reason text;
  v_disposition text;
  v_freshness text;
  v_offline boolean := false;
  v_quality text;
  v_observation jsonb;
  v_ordinal integer := 0;
  v_value_type text;
  v_metric text;
  v_unit text;
  v_value jsonb;
  v_now timestamptz := clock_timestamp();
begin
  if char_length(p_adapter_id) not between 1 and 64
     or char_length(p_adapter_version) not between 1 and 32
     or char_length(p_idempotency_identity) not between 1 and 256
     or p_content_hash !~ '^[0-9a-f]{64}$'
     or p_raw_payload_hash !~ '^[0-9a-f]{64}$'
     or (p_client_event_id is not null
         and char_length(p_client_event_id) not between 1 and 128)
     or (p_stream_epoch is null) <> (p_sequence is null)
     or p_sequence < 0
     or p_quality not in ('valid', 'degraded', 'suspect')
     or p_source not in ('physical_device', 'simulator')
     or char_length(p_processing_version) not between 1 and 32
     or p_normalized_at < p_received_at - interval '5 minutes'
     or p_normalized_at > v_now + interval '5 minutes'
  then
    raise exception 'Invalid canonical telemetry input' using errcode = '22023';
  end if;

  v_location := p_latitude is not null or p_longitude is not null;
  if (p_latitude is null) <> (p_longitude is null)
     or (p_latitude is not null and p_latitude not between -90 and 90)
     or (p_longitude is not null and p_longitude not between -180 and 180)
     or (p_altitude_meters is not null and p_altitude_meters not between -1000 and 20000)
     or (p_accuracy_meters is not null and p_accuracy_meters not between 0 and 100000)
     or (p_speed_mps is not null and p_speed_mps not between 0 and 200)
     or (p_heading_degrees is not null and p_heading_degrees not between 0 and 360)
     or (p_satellites is not null and p_satellites not between 0 and 256)
     or (p_battery_percent is not null and p_battery_percent not between 0 and 100)
     or (p_firmware_version is not null and char_length(p_firmware_version) > 64)
     or (p_gps_fix is not null
         and p_gps_fix not in ('none', 'two_dimensional', 'three_dimensional'))
     or (p_gsm_signal_dbm is not null and p_gsm_signal_dbm not between -200 and 0)
     or jsonb_typeof(coalesce(p_observations, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_observations, '[]'::jsonb)) > 32
  then
    raise exception 'Invalid bounded telemetry measurement' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_credential_id::text || ':' || p_adapter_id || ':' ||
      p_adapter_version || ':' || p_idempotency_identity, 21
    )
  );

  select * into v_credential
  from public.gps_device_credential_metadata
  where id = p_credential_id
  for share;
  if not found then
    raise exception 'Authentication context invalid' using errcode = '42501';
  end if;
  select * into v_device
  from public.gps_devices where id = v_credential.gps_device_id for share;
  if v_device.status <> 'active'::public.gps_device_status
     or v_device.installation_state <> 'installed'
     or v_device.adapter_type <> 'generic_http'
     or v_device.protocol_type <> 'https'
     or v_device.gps_readiness <> 'ready'
     or v_device.gsm_readiness not in ('ready', 'degraded')
     or not public.m21_credential_is_eligible(v_credential.id, p_received_at)
  then
    raise exception 'Authentication context invalid' using errcode = '42501';
  end if;

  select * into v_existing
  from public.telemetry_receipts
  where gps_device_id = v_device.id
    and adapter_id = p_adapter_id
    and adapter_version = p_adapter_version
    and idempotency_identity = p_idempotency_identity
  for share;
  if found then
    if v_existing.content_hash = p_content_hash then
      return query select 'duplicate', 'not_applicable', false,
        v_existing.quality, 'duplicate_identical', false;
      return;
    end if;
    insert into public.telemetry_identity_conflicts (
      original_receipt_id, gps_device_id, incoming_content_hash, reason_code,
      first_seen_at, last_seen_at
    ) values (
      v_existing.id, v_device.id, p_content_hash, 'event_identity_conflict',
      p_received_at, p_received_at
    )
    on conflict on constraint telemetry_identity_conflicts_dedupe_key
    do update set
      last_seen_at = greatest(public.telemetry_identity_conflicts.last_seen_at,
                              excluded.last_seen_at),
      attempt_count = least(public.telemetry_identity_conflicts.attempt_count + 1,
                            1000000000);
    return query select 'duplicate_conflict', 'not_applicable', false,
      'rejected', 'event_identity_conflict', false;
    return;
  end if;

  select * into strict v_policy
  from public.m21_ingestion_policies where active
    and effective_from <= p_received_at
    and (effective_until is null or p_received_at < effective_until);

  if p_captured_at > p_received_at
       + make_interval(secs => v_policy.future_clock_skew_seconds) then
    v_reason := 'captured_time_invalid';
  end if;

  if p_stream_epoch is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        v_device.id::text || ':' || p_adapter_id || ':' ||
        p_adapter_version || ':' || p_stream_epoch, 22
      )
    );
    select * into v_sequence_existing
    from public.telemetry_receipts
    where gps_device_id = v_device.id
      and adapter_id = p_adapter_id
      and adapter_version = p_adapter_version
      and stream_epoch = p_stream_epoch
      and sequence = p_sequence
    for share;
    if found then
      if v_sequence_existing.content_hash = p_content_hash then
        return query select 'duplicate', 'not_applicable', false,
          v_sequence_existing.quality, 'duplicate_identical', false;
      else
        insert into public.telemetry_identity_conflicts (
          original_receipt_id, gps_device_id, incoming_content_hash, reason_code,
          first_seen_at, last_seen_at
        ) values (
          v_sequence_existing.id, v_device.id, p_content_hash,
          'sequence_replay_invalid', p_received_at, p_received_at
        )
        on conflict on constraint telemetry_identity_conflicts_dedupe_key
        do update set
          last_seen_at = greatest(public.telemetry_identity_conflicts.last_seen_at,
                                  excluded.last_seen_at),
          attempt_count = least(public.telemetry_identity_conflicts.attempt_count + 1,
                                1000000000);
        return query select 'duplicate_conflict', 'not_applicable', false,
          'rejected', 'sequence_replay_invalid', false;
      end if;
      return;
    end if;

    select * into v_stream
    from public.telemetry_stream_state
    where gps_device_id = v_device.id
      and adapter_id = p_adapter_id
      and adapter_version = p_adapter_version
      and stream_epoch = p_stream_epoch
    for update;
    v_stream_found := found;
    if v_stream_found then
      if p_sequence < v_stream.high_water_sequence
         - v_policy.reorder_window_sequences then
        v_reason := 'sequence_replay_invalid';
      elsif p_sequence < v_stream.high_water_sequence then
        v_out_of_order := true;
      elsif p_sequence > v_stream.high_water_sequence + 1 then
        v_sequence_gap := true;
      end if;
    end if;
  end if;

  -- Serialize authority resolution with every statement that can transition
  -- device/vehicle, assignment, release, or execution history.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('m21-authority-global', 2100)
  );
  if v_reason is null then
    select count(*), min(l.id::text)::uuid into v_link_count, v_link.id
    from public.gps_device_vehicle_links l
    where l.gps_device_id = v_device.id and l.is_primary
      and l.effective_from <= p_captured_at
      and (l.effective_until is null or p_captured_at < l.effective_until);
    if v_link_count = 1 then
      select * into v_link from public.gps_device_vehicle_links
      where id = v_link.id for share;
      select count(*), min(h.id::text)::uuid into v_assignment_count, v_assignment.id
      from public.m21_assignment_history h
      where h.vehicle_id = v_link.vehicle_id
        and h.assignment_status in ('assigned', 'ready_for_execution')
        and h.effective_from <= p_captured_at
        and (h.effective_until is null or p_captured_at < h.effective_until);
      if v_assignment_count > 1 then
        -- A van keeps its finished jobs and may already have its next one. The
        -- reading belongs to the job that was running at that moment.
        select count(*), min(h.id::text)::uuid into v_assignment_count, v_assignment.id
        from public.m21_assignment_history h
        where h.vehicle_id = v_link.vehicle_id
          and h.assignment_status in ('assigned', 'ready_for_execution')
          and h.effective_from <= p_captured_at
          and (h.effective_until is null or p_captured_at < h.effective_until)
          and exists (
            select 1
            from public.ad_work_days d
            join public.m21_execution_history e on e.ad_work_day_id = d.id
            where d.ad_work_id = h.ad_work_id
              and e.execution_status = 'running'
              and e.effective_from <= p_captured_at
              and (e.effective_until is null or p_captured_at < e.effective_until)
          );
        if v_assignment_count = 0 then
          v_reason := 'outside_active_work';
        end if;
      end if;
      if v_reason is not null then
        null;
      elsif v_assignment_count = 1 then
        select * into v_assignment from public.m21_assignment_history
        where id = v_assignment.id for share;
        select count(*) into v_release_count
        from public.m21_release_history r
        where r.ad_work_id = v_assignment.ad_work_id
          and r.release_status = 'released_to_driver'
          and r.effective_from <= p_captured_at
          and (r.effective_until is null or p_captured_at < r.effective_until);
        select count(*), min(d.id::text)::uuid, min(e.id::text)::uuid
          into v_execution_count, v_day.id, v_execution.id
        from public.ad_work_days d
        join public.m21_execution_history e on e.ad_work_day_id = d.id
        where d.ad_work_id = v_assignment.ad_work_id
          and e.execution_status = 'running'
          and e.effective_from <= p_captured_at
          and (
            e.effective_until is null
            or p_captured_at < e.effective_until
            or (
              p_captured_at = e.effective_until
              and exists (
                select 1 from public.m21_execution_history next_e
                where next_e.ad_work_day_id = e.ad_work_day_id
                  and next_e.effective_from = e.effective_until
                  and next_e.execution_status = 'completed'
              )
            )
          );
        if v_release_count = 1 and v_execution_count = 1 then
          select * into v_day from public.ad_work_days where id = v_day.id for share;
          select * into v_execution from public.m21_execution_history
          where id = v_execution.id for share;
          select min(effective_from) into v_actual_end
          from public.m21_execution_history
          where ad_work_day_id = v_day.id
            and execution_status = 'completed'
            and effective_from >= v_execution.effective_from;
          v_work_valid := true;
        elsif v_release_count > 1 or v_execution_count > 1 then
          v_reason := 'authority_ambiguous';
        else
          v_reason := 'outside_active_work';
        end if;
      elsif v_assignment_count > 1 then
        v_reason := 'authority_ambiguous';
      else
        v_reason := 'assignment_not_effective';
      end if;
    elsif v_link_count > 1 then
      v_reason := 'authority_ambiguous';
    else
      v_reason := 'vehicle_link_not_effective';
    end if;
  end if;

  if v_work_valid then
    if v_actual_end is not null
       and p_received_at > v_actual_end
         + make_interval(secs => v_policy.delayed_backfill_seconds) then
      v_work_valid := false;
      v_reason := 'delayed_backfill_expired';
    elsif v_actual_end is null
       and p_received_at > p_captured_at
         + make_interval(secs => v_policy.delayed_backfill_seconds) then
      v_work_valid := false;
      v_reason := 'delayed_backfill_expired';
    end if;
  end if;

  if v_work_valid then
    select e.execution_status, e.effective_from
    into v_current_execution_status, v_current_execution_boundary
    from public.m21_execution_history e
    where e.ad_work_day_id = v_day.id
      and e.effective_from <= p_received_at
      and (e.effective_until is null or p_received_at < e.effective_until)
    order by e.effective_from desc
    limit 1;
  end if;

  if v_work_valid and v_location then
    if (v_execution.effective_until is null
        or p_received_at <= v_execution.effective_until)
       and p_received_at - p_captured_at
         <= make_interval(secs => v_policy.live_freshness_seconds) then
      v_disposition := 'accepted_live';
      v_freshness := 'live';
    else
      v_disposition := 'accepted_delayed';
      v_freshness := 'degraded_freshness';
      v_offline := true;
    end if;
    v_reason := case when v_sequence_gap then 'sequence_gap'
                     when v_out_of_order then 'out_of_order_accepted'
                     else 'accepted' end;
    v_quality := case when p_quality = 'valid' and not v_sequence_gap
                      then 'valid' else 'degraded' end;
  elsif (
    p_heartbeat is not null or p_battery_percent is not null
    or p_external_power is not null or p_firmware_version is not null
    or p_gps_fix is not null or p_gsm_signal_dbm is not null
  ) and (
    v_work_valid
    or v_reason in (
      'vehicle_link_not_effective', 'assignment_not_effective',
      'outside_active_work'
    )
  ) then
    v_disposition := 'health_only';
    v_freshness := 'not_applicable';
    v_reason := coalesce(v_reason, 'health_only');
    v_quality := case when v_work_valid and p_quality <> 'suspect'
                      then p_quality else 'degraded' end;
  else
    v_disposition := 'rejected';
    v_freshness := 'not_applicable';
    v_reason := coalesce(v_reason, 'no_permitted_measurement');
    v_quality := 'rejected';
  end if;

  if p_stream_epoch is not null and v_disposition <> 'rejected' then
    if v_stream_found then
      if p_sequence > v_stream.high_water_sequence then
        update public.telemetry_stream_state
        set high_water_sequence = p_sequence,
            last_content_hash = p_content_hash, updated_at = p_received_at
        where gps_device_id = v_device.id
          and adapter_id = p_adapter_id
          and adapter_version = p_adapter_version
          and stream_epoch = p_stream_epoch;
      end if;
    else
      insert into public.telemetry_stream_state (
        gps_device_id, adapter_id, adapter_version, stream_epoch,
        high_water_sequence, last_content_hash, first_seen_at, updated_at
      ) values (
        v_device.id, p_adapter_id, p_adapter_version, p_stream_epoch,
        p_sequence, p_content_hash, p_received_at, p_received_at
      );
    end if;
  end if;

  if v_disposition in ('accepted_live', 'accepted_delayed') then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        v_device.id::text || ':' || v_day.id::text || ':'
        || v_link.id::text || ':' || v_assignment.id::text || ':'
        || v_execution.id::text || ':physical-session', 23
      )
    );
    select id into v_session_id
    from public.tracking_sessions
    where ad_work_day_id = v_day.id
      and gps_device_id = v_device.id
      and gps_device_vehicle_link_id = v_link.id
      and assignment_history_id = v_assignment.id
      and execution_history_id = v_execution.id
      and tracking_mode = 'physical_device'
    for update;
    if not found then
      insert into public.tracking_sessions (
        ad_work_id, ad_work_day_id, assignment_id, driver_id, vehicle_id,
        gps_device_id, gps_device_vehicle_link_id, assignment_history_id,
        execution_history_id, source_type, tracking_mode, status, started_at,
        ended_at, stopped_by, stop_reason, last_update_at, point_count,
        quality_status, tracking_health_status, synthetic, updated_at
      ) values (
        v_assignment.ad_work_id, v_day.id, v_assignment.assignment_id,
        v_assignment.driver_id, v_assignment.vehicle_id, v_device.id,
        v_link.id, v_assignment.id, v_execution.id,
        'device', 'physical_device',
        case
          when v_actual_end is not null and p_received_at >= v_actual_end
            then 'completed'::public.tracking_session_status
          when v_disposition = 'accepted_delayed'
               and v_current_execution_status = 'on_break'
            then 'paused'::public.tracking_session_status
          when v_disposition = 'accepted_delayed'
            then 'stopped'::public.tracking_session_status
          else 'running'::public.tracking_session_status
        end,
        least(p_captured_at, v_execution.effective_from),
        case when v_actual_end is not null and p_received_at >= v_actual_end
          then v_actual_end end,
        case when v_actual_end is not null and p_received_at >= v_actual_end
          then 'system'::public.stopped_by_type end,
        case
          when v_actual_end is not null and p_received_at >= v_actual_end
            then 'work_ended'
          when v_disposition = 'accepted_delayed'
               and v_current_execution_status = 'on_break'
            then 'break_started'
        end,
        p_captured_at, 0, 'unknown',
        case when v_disposition = 'accepted_live' then 'healthy' else 'stopped' end,
        p_synthetic, p_received_at
      ) returning id into v_session_id;
    else
      update public.tracking_sessions
      set started_at = least(started_at, p_captured_at, v_execution.effective_from)
      where id = v_session_id;
    end if;
  end if;

  insert into public.telemetry_receipts (
    id, gps_device_id, credential_id, adapter_id, adapter_version,
    idempotency_identity, content_hash, raw_payload_hash, client_event_id,
    stream_epoch, sequence, captured_at, received_at, normalized_at,
    disposition, reason_code, freshness, offline_backfill, quality, synthetic,
    processing_version, ad_work_id, ad_work_day_id, assignment_id, driver_id,
    vehicle_id, gps_device_vehicle_link_id, assignment_history_id,
    execution_history_id, tracking_session_id
  ) values (
    v_receipt_id, v_device.id, v_credential.id, p_adapter_id, p_adapter_version,
    p_idempotency_identity, p_content_hash, p_raw_payload_hash, p_client_event_id,
    p_stream_epoch, p_sequence, p_captured_at, p_received_at, p_normalized_at,
    v_disposition, v_reason, v_freshness, v_offline, v_quality, p_synthetic,
    p_processing_version,
    case when v_work_valid then v_assignment.ad_work_id end,
    case when v_work_valid then v_day.id end,
    case when v_work_valid then v_assignment.assignment_id end,
    case when v_work_valid then v_assignment.driver_id end,
    case when v_work_valid then v_assignment.vehicle_id end,
    case when v_work_valid then v_link.id end,
    case when v_work_valid then v_assignment.id end,
    case when v_work_valid then v_execution.id end,
    v_session_id
  );

  if v_disposition in ('accepted_live', 'accepted_delayed') then
    insert into public.location_points (
      tracking_session_id, ad_work_id, ad_work_day_id, assignment_id,
      driver_id, vehicle_id, device_id, source, recorded_at, received_at,
      lat, lng, altitude_meters, accuracy_meters, speed, heading,
      satellite_count, offline_synced, offline_backfill, freshness, quality,
      synthetic, telemetry_receipt_id, gps_device_vehicle_link_id,
      assignment_history_id, execution_history_id
    ) values (
      v_session_id, v_assignment.ad_work_id, v_day.id,
      v_assignment.assignment_id, v_assignment.driver_id,
      v_assignment.vehicle_id, v_device.id, 'physical_device',
      p_captured_at, p_received_at, p_latitude, p_longitude,
      p_altitude_meters, p_accuracy_meters,
      case when p_speed_mps is null then null else p_speed_mps * 3.6 end,
      p_heading_degrees, p_satellites, v_offline, v_offline, v_freshness,
      case when v_quality = 'valid' then 'good'::public.location_quality
           when v_quality = 'degraded' then 'weak'::public.location_quality
           else 'unknown'::public.location_quality end,
      p_synthetic, v_receipt_id, v_link.id, v_assignment.id, v_execution.id
    );
    update public.tracking_sessions
    set point_count = point_count + 1,
        status = case
          when v_disposition = 'accepted_live' and status <> 'completed'
               and v_actual_end is null
            then 'running'::public.tracking_session_status else status end,
        tracking_health_status = case
          when v_disposition = 'accepted_live' and status <> 'completed'
               and v_actual_end is null
            then 'healthy' else tracking_health_status end,
        last_update_at = greatest(coalesce(last_update_at, p_captured_at),
                                  p_captured_at),
        quality_status = case when v_quality = 'valid'
                              then 'good'::public.location_quality
                              else 'weak'::public.location_quality end,
        updated_at = p_received_at
    where id = v_session_id;

    for v_observation in
      select value from jsonb_array_elements(coalesce(p_observations, '[]'::jsonb))
    loop
      v_ordinal := v_ordinal + 1;
      if jsonb_typeof(v_observation) <> 'object'
         or exists (
           select 1 from jsonb_object_keys(v_observation) k
           where k not in (
             'contractVersion', 'capturedAt', 'deviceExternalId', 'source',
             'normalizationVersion', 'quality', 'synthetic', 'metric',
             'value', 'unit'
           )
         )
      then
        raise exception 'Unsupported sensor observation' using errcode = '22023';
      end if;
      v_metric := v_observation->>'metric';
      v_unit := v_observation->>'unit';
      v_value := v_observation->'value';
      v_value_type := case jsonb_typeof(v_value)
        when 'number' then 'number'
        when 'boolean' then 'boolean'
        when 'string' then 'controlled_text'
        else 'invalid'
      end;
      if (v_observation->>'capturedAt')::timestamptz is distinct from p_captured_at
         or v_observation->>'source' <> p_source
         or (v_observation->>'synthetic')::boolean is distinct from p_synthetic
      then
        raise exception 'Sensor observation binding mismatch' using errcode = '22023';
      end if;
      insert into public.telemetry_sensor_observations (
        telemetry_receipt_id, gps_device_id, ordinal, metric, value_type,
        number_value, boolean_value, controlled_text_value, unit, captured_at,
        source, quality, normalization_version, synthetic
      ) values (
        v_receipt_id, v_device.id, v_ordinal, v_metric, v_value_type,
        case when v_value_type = 'number' then (v_value #>> '{}')::numeric end,
        case when v_value_type = 'boolean' then (v_value #>> '{}')::boolean end,
        case when v_value_type = 'controlled_text' then v_value #>> '{}' end,
        v_unit, p_captured_at, p_source, v_observation->>'quality',
        v_observation->>'normalizationVersion', p_synthetic
      );
    end loop;
  end if;

  if (
    v_disposition = 'accepted_live'
    or (v_disposition = 'health_only'
      and p_captured_at <= p_received_at
      and p_received_at - p_captured_at
        <= make_interval(secs => v_policy.live_freshness_seconds))
  ) and (
    p_heartbeat is not null or p_battery_percent is not null
     or p_external_power is not null or p_firmware_version is not null
     or p_gps_fix is not null or p_gsm_signal_dbm is not null) then
    update public.gps_devices
    set last_heartbeat_at = case when coalesce(p_heartbeat, false)
                                 then greatest(coalesce(last_heartbeat_at,
                                                       p_received_at), p_received_at)
                                 else last_heartbeat_at end,
        last_telemetry_at = case when v_disposition = 'accepted_live'
                                 then greatest(coalesce(last_telemetry_at,
                                                       p_received_at), p_received_at)
                                 else last_telemetry_at end,
        battery_status = case
          when p_battery_percent is null then battery_status
          when p_battery_percent <= 10 then 'critical'
          when p_battery_percent <= 25 then 'low'
          else 'normal' end,
        external_power_status = case
          when p_external_power is null then external_power_status
          when p_external_power then 'connected' else 'disconnected' end,
        firmware_version = coalesce(p_firmware_version, firmware_version),
        gps_readiness = case
          when p_gps_fix is null then gps_readiness
          when p_gps_fix = 'none' then 'unavailable'
          else 'ready' end,
        gsm_readiness = case
          when p_gsm_signal_dbm is null then gsm_readiness
          when p_gsm_signal_dbm < -110 then 'degraded'
          else 'ready' end
    where id = v_device.id;
  end if;

  return query select v_disposition, v_freshness, v_offline,
    v_quality, v_reason, false;
end;
$$;

-- Body from 20260822110000_m28_execution_lock_schedule_history_closure.sql, with
-- the checks and the hand-over a job with a driver and vehicle needs.
create or replace function public.admin_update_ad_work_day(
  p_ad_work_day_id uuid,
  p_action text,
  p_note text default null
)
returns table(ad_work_day_id uuid, execution_status text, result_message text)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_day public.ad_work_days%rowtype;
  v_ad_work public.ad_works%rowtype;
  v_status text;
  v_vehicle_id uuid;
begin
  if not public.is_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
  if p_action not in ('start', 'complete', 'report_issue') then raise exception 'Invalid work action' using errcode = '22000'; end if;

  -- M21 telemetry and M28 cancellation both serialize on this lock before row locks.
  -- Legacy admin execution must follow the same order to avoid advisory/row deadlocks.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('m21-authority-global', 2100)
  );

  select * into v_day from public.ad_work_days where id = p_ad_work_day_id for update;
  if not found then raise exception 'Work day not found' using errcode = 'P0002'; end if;
  select * into v_ad_work from public.ad_works where id = v_day.ad_work_id for update;
  if v_ad_work.execution_mode <> 'admin_managed' then raise exception 'This work is managed in the driver app' using errcode = '22000'; end if;

  if p_action = 'start' then
    if v_day.execution_status in ('completed', 'cancelled') then
      raise exception 'This work day is already finished' using errcode = '22000';
    end if;
    if v_ad_work.driver_required then
      select a.vehicle_id into v_vehicle_id from public.ad_work_assignments a
      where a.ad_work_id = v_ad_work.id and a.status = 'ready_for_execution';
      if not found or (v_ad_work.vehicle_required and v_vehicle_id is null) then
        raise exception 'Choose the driver and vehicle before starting the work' using errcode = '22000';
      end if;
      if v_vehicle_id is not null and exists (
        select 1 from public.ad_work_days d
        join public.ad_work_assignments a on a.ad_work_id = d.ad_work_id and a.status <> 'cancelled'
        where a.vehicle_id = v_vehicle_id and d.id <> v_day.id and d.execution_status in ('running', 'on_break')
      ) then
        raise exception 'This vehicle is still working on another job. Complete that one first' using errcode = '22000';
      end if;
      -- Starting for a driver without a smartphone is also what hands the job to
      -- him. Readings from the vehicle's GPS device are kept only after that.
      update public.ad_works set execution_release_status = 'released_to_driver'
      where id = v_ad_work.id and execution_release_status is distinct from 'released_to_driver';
    end if;
    v_status := 'running';
    update public.ad_work_days
    set execution_status = v_status,
        execution_started_at = coalesce(execution_started_at, clock_timestamp()),
        last_resumed_at = case when v_day.execution_started_at is null then last_resumed_at else clock_timestamp() end,
        execution_updated_at = clock_timestamp()
    where id = v_day.id;
    update public.ad_works set execution_overall_status = 'running', updated_at = clock_timestamp() where id = v_ad_work.id;
  elsif p_action = 'complete' then
    v_status := 'completed';
    update public.ad_work_days
    set execution_status = v_status,
        execution_completed_at = clock_timestamp(),
        completion_note = nullif(trim(coalesce(p_note, '')), ''),
        execution_updated_at = clock_timestamp()
    where id = v_day.id;
    update public.ad_works
    set execution_overall_status = case
when not exists (
  select 1 from public.ad_work_days d
  where d.ad_work_id = v_ad_work.id and d.id <> v_day.id and d.execution_status <> 'completed'
) then 'completed' else 'running' end,
        execution_completed_at = case
when not exists (
  select 1 from public.ad_work_days d
  where d.ad_work_id = v_ad_work.id and d.id <> v_day.id and d.execution_status <> 'completed'
) then clock_timestamp() else execution_completed_at end,
        updated_at = clock_timestamp()
    where id = v_ad_work.id;
  else
    v_status := 'issue_reported';
    update public.ad_work_days
    set execution_status = v_status,
        issue_note = nullif(trim(coalesce(p_note, '')), ''),
        execution_updated_at = clock_timestamp()
    where id = v_day.id;
  end if;

  return query select v_day.id, v_status,
    case p_action when 'start' then 'Work started.' when 'complete' then 'Work completed.' else 'Issue recorded.' end;
end;
$$;

-- Body from 20261113194000_m30_closure_status_and_work_code.sql.
create or replace function public.close_flexible_ad_work_with_final_summary(
  p_ad_work_id uuid, p_closure_reason text default null, p_closure_note text default null,
  p_customer_accepted text default 'not_confirmed', p_internal_admin_note text default null,
  p_proof_not_required boolean default false, p_customer_updates_reviewed boolean default false,
  p_include_phone_location_proof boolean default false, p_phone_location_proof_customer_note text default null,
  p_phone_location_proof_customer_safe_confirmed boolean default false
)
returns table(ad_work_id uuid, final_summary_id uuid, closure_status text, warnings text[], result_message text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ad_work public.ad_works%rowtype;
  v_prepare record;
  v_status text;
  v_summary_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_customer_accepted not in ('yes', 'no', 'not_confirmed') then
    raise exception 'Invalid customer accepted value' using errcode = '22000';
  end if;

  -- Canonical M21/M28 ordering: take transaction authority before the first
  -- parent/day/session/assignment row lock. This prevents final closure from
  -- forming an inverse lock cycle with an M28 mutation.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('m21-authority-global', 2100)
  );

  select * into v_ad_work
  from public.ad_works
  where id = p_ad_work_id
  for update;
  if not found then
    raise exception 'Ad Work not found' using errcode = 'P0002';
  end if;

  if v_ad_work.execution_mode = 'driver_app' then
    if v_ad_work.execution_release_status <> 'released_to_driver' then
      raise exception 'Send work to the driver before finishing it' using errcode = '22000';
    end if;
    if not exists (
      select 1
      from public.ad_work_assignments assignment_row
      where assignment_row.ad_work_id = p_ad_work_id
        and assignment_row.status = 'ready_for_execution'
    ) then
      raise exception 'Choose an approved driver before finishing work' using errcode = '22000';
    end if;
  end if;

  select * into v_prepare
  from public.prepare_flexible_final_proof_summary(
    p_ad_work_id,
    true,
    p_proof_not_required,
    true,
    p_internal_admin_note,
    p_include_phone_location_proof,
    p_phone_location_proof_customer_note,
    p_phone_location_proof_customer_safe_confirmed
  )
  limit 1;

  -- These warnings stay on the summary for the admin to read, but they are not
  -- problems with the job, so on their own they do not make it "Closed with
  -- Issues". Photos are the driver's choice, so having none is one of them.
  v_status := case
    when exists (
      select 1
      from unnest(coalesce(v_prepare.warnings, '{}'::text[])) as warning_row(warning_text)
      where warning_row.warning_text not in (
        'GPS proof is not available in this version.',
        'Missing Proof.',
        'Premium live tracking was requested but not enabled in this MVP.'
      )
    ) then 'closed_with_issues'
    else 'closed'
  end;

  update public.ad_works
  set closure_status = v_status,
      closure_reason = nullif(trim(coalesce(p_closure_reason, '')), ''),
      closure_note = nullif(trim(coalesce(p_closure_note, '')), ''),
      closure_customer_accepted = p_customer_accepted,
      closure_internal_admin_note = nullif(trim(coalesce(p_internal_admin_note, '')), ''),
      closure_closed_at = now(),
      closure_closed_by = auth.uid(),
      updated_at = now()
  where id = p_ad_work_id;

  update public.final_proof_summaries
  set closure_status = v_status,
      warnings = v_prepare.warnings,
      closed_at = now(),
      closed_by = auth.uid(),
      closure_reason = nullif(trim(coalesce(p_closure_reason, '')), ''),
      closure_note = nullif(trim(coalesce(p_closure_note, '')), ''),
      customer_accepted = p_customer_accepted,
      internal_admin_note = nullif(trim(coalesce(p_internal_admin_note, '')), ''),
      updated_at = now()
  where final_proof_summaries.ad_work_id = p_ad_work_id
  returning id into v_summary_id;

  return query
  select p_ad_work_id,
         v_summary_id,
         v_status,
         v_prepare.warnings,
         'Ad Work closed.'::text;
end;
$$;

-- Body from 20261222200000_m31_customer_proof_report.sql.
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
    -- Phone locations are reviewed by the team first. A job whose locations come
    -- only from the vehicle's GPS device has no phone review to wait for.
    if coalesce(v_work.mobile_location_proof_required, false) then
      select r.review_status into v_review_status from public.location_proof_reviews r where r.ad_work_id = p_ad_work_id limit 1;
      select count(*) into v_point_count from public.location_points p where p.ad_work_id = p_ad_work_id;
      if public.m12_final_location_proof_status(true, v_review_status, v_point_count) <> 'reviewed_by_team' then
        raise exception 'Review the Phone Location Proof before adding location results to the report' using errcode = '22000';
      end if;
    elsif not exists (
      select 1 from public.location_points p
      where p.ad_work_id = p_ad_work_id and p.source in ('device', 'physical_device') and not p.synthetic
    ) then
      raise exception 'There are no saved locations to add to this report' using errcode = '22000';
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

-- How the driver of this job reports: with the driver app on his own phone, or
-- by calling the team. The team can also take over in the middle of a job, for
-- example when the phone stops working.
create or replace function public.admin_set_driver_reporting_v1(p_ad_work_id uuid, p_uses_app boolean, p_phone_location boolean default false)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_work public.ad_works%rowtype;
  v_phone_location boolean := coalesce(p_uses_app, false) and coalesce(p_phone_location, false);
begin
  if not public.is_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
  if p_uses_app is null then raise exception 'Choose how the driver reports the work' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('m21-authority-global', 2100));
  select * into v_work from public.ad_works w where w.id = p_ad_work_id for update;
  if not found then raise exception 'Ad Work not found' using errcode = 'P0002'; end if;
  if v_work.closure_status in ('closed', 'closed_with_issues', 'cancelled') then
    raise exception 'This work is already closed' using errcode = '22000';
  end if;
  if not v_work.driver_required then
    raise exception 'This work has no driver' using errcode = '22000';
  end if;
  if p_uses_app and v_work.execution_mode <> 'driver_app' and exists (
    select 1 from public.ad_work_days d where d.ad_work_id = p_ad_work_id and d.execution_status in ('running', 'on_break')
  ) then
    raise exception 'Complete the running day before changing to the driver app' using errcode = '22000';
  end if;

  if not p_uses_app then
    update public.tracking_sessions
    set status = 'stopped', ended_at = now(), stopped_by = 'admin', stop_reason = 'admin_stopped', updated_at = now()
    where ad_work_id = p_ad_work_id and tracking_mode = 'phone_location'
      and status in ('not_started', 'running', 'paused', 'failed', 'permission_missing');
  end if;

  update public.ad_works
  set execution_mode = case when p_uses_app then 'driver_app' else 'admin_managed' end,
      mobile_location_proof_required = v_phone_location,
      -- The app needs a Work Code. Without one the job has to be sent to the driver again.
      execution_release_status = case when p_uses_app and work_access_code_hash is null then 'not_released' else execution_release_status end,
      updated_at = now()
  where id = p_ad_work_id;
  perform public.m31_write_audit('driver_reporting_changed', 'ad_work', p_ad_work_id,
    jsonb_build_object('uses_app', p_uses_app, 'phone_location', v_phone_location));
end;
$$;
revoke all on function public.admin_set_driver_reporting_v1(uuid, boolean, boolean) from public, anon;
grant execute on function public.admin_set_driver_reporting_v1(uuid, boolean, boolean) to authenticated;

-- Adds a driver the team already knows, with his vehicle when he has one. A
-- driver without a smartphone cannot send the request in the driver app.
create or replace function public.admin_add_driver_v1(
  p_name text, p_phone text, p_town text,
  p_vehicle_number text default null, p_vehicle_type text default null, p_has_speaker boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_name text := public.m31_clean_text(p_name, 80);
  v_phone text := public.m6_normalize_mobile(p_phone);
  v_town text := public.m31_clean_text(p_town, 80);
  v_number text := upper(public.m31_clean_text(p_vehicle_number, 20));
  v_driver_id uuid;
begin
  if not public.is_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
  if v_name is null or v_town is null then raise exception 'Enter the name and town' using errcode = '22023'; end if;
  if v_phone is null or v_phone !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a 10 digit mobile number' using errcode = '22023'; end if;
  if v_number is not null and coalesce(p_vehicle_type, 'other') not in ('auto', 'car', 'van', 'small_truck', 'other') then
    raise exception 'Choose the vehicle type' using errcode = '22023';
  end if;
  if exists (select 1 from public.drivers d where public.m6_normalize_mobile(d.phone) = v_phone) then
    raise exception 'A driver with this mobile number is already in the list' using errcode = '23505';
  end if;
  if v_number is not null and exists (
    select 1 from public.vehicles v
    where regexp_replace(lower(v.vehicle_number), '[^a-z0-9]', '', 'g') = regexp_replace(lower(v_number), '[^a-z0-9]', '', 'g')
  ) then
    raise exception 'This vehicle number is already in the list' using errcode = '23505';
  end if;

  insert into public.drivers (name, phone, city, service_areas, approval_status, availability_status, onboarding_status, availability_status_text)
  values (v_name, v_phone, v_town, '{}', 'approved', 'not_available', 'approved', 'unknown')
  returning id into v_driver_id;
  if v_number is not null then
    insert into public.vehicles (driver_id, vehicle_number, vehicle_type, mic_available, mic_system_available, active, city, onboarding_status, gps_device_available, gps_device_status)
    values (v_driver_id, v_number, coalesce(p_vehicle_type, 'other'), coalesce(p_has_speaker, false), coalesce(p_has_speaker, false), true, v_town, 'approved', 'no', 'none');
  end if;
  perform public.m31_write_audit('driver_added', 'driver', v_driver_id, jsonb_build_object('with_vehicle', v_number is not null));
  return v_driver_id;
end;
$$;
revoke all on function public.admin_add_driver_v1(text, text, text, text, text, boolean) from public, anon;
grant execute on function public.admin_add_driver_v1(text, text, text, text, text, boolean) to authenticated;
