-- Work can now go from issue_reported back to running (20261223123000). The
-- execution history took execution_started_at for that step, so the time spent
-- waiting on the problem was recorded as running. Use the time of the change.
-- The rest of the function is unchanged from
-- 20260727010000_m21_secure_http_telemetry_ingestion.sql.
set search_path = public;

create or replace function public.m21_capture_execution_history()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
declare v_at timestamptz := clock_timestamp(); v_effective timestamptz;
begin
  if tg_op = 'INSERT' then
    insert into public.m21_execution_history
      (ad_work_day_id, execution_status, effective_from, history_origin)
    values (new.id, new.execution_status, coalesce(new.created_at, v_at), 'observed');
  elsif new.execution_status is distinct from old.execution_status then
    v_effective := case
      when new.execution_status = 'running' and old.execution_status = 'on_break'
        then new.last_resumed_at
      when new.execution_status = 'running' and old.execution_status = 'issue_reported'
        then new.execution_updated_at
      when new.execution_status = 'running' then new.execution_started_at
      when new.execution_status = 'on_break' then new.break_started_at
      when new.execution_status = 'completed' then new.execution_completed_at
      else new.execution_updated_at end;
    select greatest(coalesce(v_effective, v_at),
      max(effective_from) + interval '1 microsecond') into v_effective
    from public.m21_execution_history
    where ad_work_day_id = old.id and effective_until is null;
    update public.m21_execution_history set effective_until = v_effective
    where ad_work_day_id = old.id and effective_until is null;
    insert into public.m21_execution_history
      (ad_work_day_id, execution_status, effective_from, history_origin)
    values (new.id, new.execution_status, v_effective, 'observed');
    if new.execution_status = 'on_break' then
      update public.tracking_sessions
      set status = 'paused', stop_reason = 'break_started',
          tracking_health_status = 'stopped', updated_at = v_at
      where ad_work_day_id = new.id and tracking_mode = 'physical_device'
        and execution_history_id = (
          select id from public.m21_execution_history
          where ad_work_day_id = new.id and execution_status = 'running'
          order by effective_from desc limit 1
        );
    elsif new.execution_status = 'completed' then
      update public.tracking_sessions
      set status = 'completed', ended_at = v_effective, stopped_by = 'system',
          stop_reason = 'work_ended', tracking_health_status = 'stopped',
          updated_at = v_at
      where ad_work_day_id = new.id and tracking_mode = 'physical_device'
        and status in ('not_started', 'running', 'paused');
    end if;
  end if; return new;
end; $$;
