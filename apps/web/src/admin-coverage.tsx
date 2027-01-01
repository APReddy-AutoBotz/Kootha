import { useEffect, useId, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  buildDaySummaryMessage, buildWhatsAppShareUrl, formatApproxDistance, formatIndiaDate, formatIndiaTime, formatMinutes,
  getAreaMarkedByLabel, getAreaStatusLabel, projectRoute, splitRouteAtGaps, workingMinutes
} from "@kootha/shared";
import type { CoverageArea, CoverageDay, ReportLocale, WorkCoverage } from "@kootha/shared";
import { callAdminRpc, errorText, readAdminRows } from "./admin-rpc";
import type { AdminConnection } from "./admin-rpc";

type AreaOption = { id: string; name: string; city_id: string };
type TownOption = { id: string; name: string };

export function PlannedAreasPicker({ connection, adWorkId, townName, areas, towns }: {
  connection: AdminConnection; adWorkId: string; townName: string; areas: AreaOption[]; towns: TownOption[];
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);

  useEffect(() => {
    let current = true;
    setLoaded(false);
    setMessage(null);
    readAdminRows<{ area_id: string }>(connection, "ad_work_areas?select=area_id&ad_work_day_id=is.null&area_id=not.is.null&ad_work_id=eq." + encodeURIComponent(adWorkId))
      .then((rows) => {
        if (!current) return;
        const ids = rows.map((row) => row.area_id);
        setChosen(ids);
        setSaved(ids);
        setLoaded(true);
      })
      .catch((error) => { if (current) setMessage({ text: errorText(error, "Could not load the chosen areas."), failed: true }); });
    return () => { current = false; };
  }, [adWorkId, connection.url, connection.accessToken]);

  const town = towns.find((option) => option.name.trim().toLowerCase() === townName.trim().toLowerCase());
  const offered = areas.filter((area) => area.city_id === town?.id || chosen.includes(area.id) || saved.includes(area.id));
  const changed = chosen.length !== saved.length || chosen.some((id) => !saved.includes(id));

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      await callAdminRpc(connection, "admin_set_ad_work_areas_v1", { p_ad_work_id: adWorkId, p_area_ids: chosen });
      setSaved(chosen);
      setMessage({ text: "Areas saved.", failed: false });
    } catch (error) {
      setMessage({ text: errorText(error, "Could not save the areas."), failed: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="form-section" aria-label="Areas to check">
      <h3>Areas to check for coverage</h3>
      <p>Tick the places promised to the customer. Kootha then shows which ones were visited.</p>
      {offered.length === 0 && loaded && <p className="quiet-note">{town ? "No areas are set up for " + town.name + " yet." : "Choose a town from your list first."} Add them under Towns &amp; Areas.</p>}
      <div className="m31-area-choices">
        {offered.map((area) => (
          <label className="checkbox-row" key={area.id}>
            <input type="checkbox" disabled={!loaded} checked={chosen.includes(area.id)} onChange={(event) => setChosen((current) => event.target.checked ? [...current, area.id] : current.filter((id) => id !== area.id))} />
            <span>{area.name}</span>
          </label>
        ))}
      </div>
      {message && <p className={message.failed ? "form-alert" : "form-status"} role={message.failed ? "alert" : "status"}>{message.text}</p>}
      {offered.length > 0 && <div className="admin-action-row"><button className="secondary-button" type="button" disabled={!loaded || saving || !changed} onClick={() => void save()}>{saving ? "Saving..." : "Save areas"}</button></div>}
    </section>
  );
}

const drawing = { width: 640, height: 360, padding: 26 };

function RouteDrawing({ day, areas }: { day: CoverageDay; areas: CoverageArea[] }) {
  const titleId = useId();
  const projected = projectRoute(day.activity.path, areas, drawing);
  if (!projected || day.activity.path.length === 0) return null;
  const { place, scale } = projected;
  const first = day.activity.path[0];
  const last = day.activity.path[day.activity.path.length - 1];
  const start = place(first.lat, first.lng);
  const end = place(last.lat, last.lng);
  return (
    <figure className="m31-route">
      <svg viewBox={"0 0 " + drawing.width + " " + drawing.height} role="img" aria-labelledby={titleId}>
        <title id={titleId}>{"Movement on " + formatIndiaDate(day.workDate) + " drawn from " + day.activity.usablePointCount + " saved locations"}</title>
        {areas.filter((area) => area.centerLat !== null && area.centerLng !== null).map((area) => {
          const center = place(Number(area.centerLat), Number(area.centerLng));
          const seen = area.dayIds.includes(day.id);
          return (
            <g key={area.id}>
              <circle cx={center.x} cy={center.y} r={Math.max(4, area.radiusMeters * scale)} className={seen ? "m31-route-area is-seen" : "m31-route-area"} />
              <text x={center.x} y={center.y - Math.max(4, area.radiusMeters * scale) + 16} textAnchor="middle" className="m31-route-label">{area.name}</text>
            </g>
          );
        })}
        {splitRouteAtGaps(day.activity.path).map((piece, index) => (
          <polyline key={index} className="m31-route-line" points={piece.map((point) => { const spot = place(point.lat, point.lng); return spot.x.toFixed(1) + "," + spot.y.toFixed(1); }).join(" ")} />
        ))}
        {day.activity.stops.map((stop) => { const spot = place(stop.lat, stop.lng); return <circle key={stop.from} cx={spot.x} cy={spot.y} r={6} className="m31-route-stop" />; })}
        <circle cx={start.x} cy={start.y} r={7} className="m31-route-start" />
        <rect x={end.x - 6} y={end.y - 6} width={12} height={12} className="m31-route-end" />
      </svg>
      <figcaption>
        <span><i className="m31-key is-start" /> First location {formatIndiaTime(first.at)}</span>
        <span><i className="m31-key is-end" /> Last location {formatIndiaTime(last.at)}</span>
        <span><i className="m31-key is-stop" /> Stop of 10 minutes or more</span>
        <a href={"https://www.google.com/maps/search/?api=1&query=" + last.lat + "%2C" + last.lng} target="_blank" rel="noreferrer">Open last location in Google Maps</a>
      </figcaption>
    </figure>
  );
}

function dayStatusLabel(status: string) {
  return ({ planned: "Planned", ready: "Ready", running: "Running", on_break: "On a break", completed: "Completed", issue_reported: "Problem reported", cancelled: "Cancelled" } as Record<string, string>)[status] ?? status;
}

function DaySummary({ connection, adWorkId, businessName, customerPhone, day, areas, onSaved }: {
  connection: AdminConnection; adWorkId: string; businessName: string; customerPhone: string | null; day: CoverageDay; areas: CoverageArea[]; onSaved: (message: string) => Promise<void>;
}) {
  const [note, setNote] = useState(day.customerNote ?? "");
  const [locale, setLocale] = useState<ReportLocale>("en");
  const [includeLocation, setIncludeLocation] = useState(false);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const requestId = useRef(crypto.randomUUID());
  const minutes = workingMinutes(day);
  const { activity } = day;
  const text = buildDaySummaryMessage({ businessName, day: { ...day, customerNote: note }, areas, includeLocation }, locale);

  async function run(key: string, action: () => Promise<void>) {
    setSaving(key);
    setError("");
    try { await action(); } catch (runError) { setError(errorText(runError, "This could not be saved.")); } finally { setSaving(""); }
  }

  return (
    <article className="m31-card form-section">
      <div className="panel-heading">
        <h4>{formatIndiaDate(day.workDate)}</h4>
        <span className="status-pill">{dayStatusLabel(day.status)}</span>
      </div>
      <dl className="lead-detail-grid">
        <div><dt>Started</dt><dd>{formatIndiaTime(day.startedAt) || "Not started"}</dd></div>
        <div><dt>Finished</dt><dd>{formatIndiaTime(day.completedAt) || "Not finished"}</dd></div>
        <div><dt>Working time</dt><dd>{minutes === null ? "Not known yet" : formatMinutes(minutes)}</dd></div>
        <div><dt>Breaks</dt><dd>{day.breakMinutes ? formatMinutes(day.breakMinutes) : "None"}</dd></div>
        <div><dt>Distance</dt><dd>{activity.usablePointCount >= 2 ? formatApproxDistance(activity.approxDistanceMeters) : "Not recorded"}</dd></div>
        <div><dt>Distance inside planned areas</dt><dd>{activity.usablePointCount >= 2 && areas.some((area) => area.hasMapPoint) ? formatApproxDistance(activity.approxDistanceInAreasMeters) : "Not recorded"}</dd></div>
        <div><dt>Stops of 10 minutes or more</dt><dd>{activity.usablePointCount >= 2 ? activity.stops.length : "Not recorded"}</dd></div>
        <div><dt>Longest time with no location</dt><dd>{activity.usablePointCount >= 2 ? formatMinutes(activity.longestGapMinutes) : "Not recorded"}</dd></div>
        {day.loudspeaker && <div><dt>Loudspeaker had power</dt><dd>{formatMinutes(Math.round(day.loudspeaker.onSeconds / 60))}, out of {formatMinutes(Math.round(day.loudspeaker.knownSeconds / 60))} with readings</dd></div>}
        <div><dt>Photos</dt><dd>{day.photosApproved} approved of {day.photosUploaded}</dd></div>
        <div><dt>Alerts</dt><dd>{day.alertCount}</dd></div>
      </dl>
      {activity.pointCount === 0
        ? <p className="quiet-note">No location was saved for this day{day.status === "planned" || day.status === "ready" ? " yet." : ". Location proof may not have been started, or the phone has not sent it yet."}</p>
        : activity.usablePointCount === 0 ? <p className="quiet-note">{activity.pointCount} locations were saved, but all were too rough to use.</p>
          : <RouteDrawing day={day} areas={areas} />}
      <details className="more-details-block">
        <summary>Day summary for the customer</summary>
        <label>Note for the customer about this day<textarea maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <p className="form-help">This note is shown in the customer's report. Do not write internal remarks here.</p>
        <div className="form-grid">
          <label>Language
            <select value={locale} onChange={(event) => setLocale(event.target.value as ReportLocale)}><option value="en">English</option><option value="te">Telugu</option></select>
          </label>
          <label className="checkbox-row"><input type="checkbox" checked={includeLocation} disabled={activity.usablePointCount < 2} onChange={(event) => setIncludeLocation(event.target.checked)} /><span>I checked the locations. Add areas visited and distance.</span></label>
        </div>
        <pre className="m31-message">{text}</pre>
        {error && <p className="form-alert" role="alert">{error}</p>}
        <div className="admin-action-row">
          <button className="secondary-button" type="button" disabled={Boolean(saving)} onClick={() => void run("note", async () => {
            await callAdminRpc(connection, "admin_save_day_customer_note_v1", { p_ad_work_day_id: day.id, p_note: note });
            await onSaved("Day note saved.");
          })}>{saving === "note" ? "Saving..." : "Save note"}</button>
          <button className="secondary-button" type="button" disabled={Boolean(saving)} onClick={() => void run("update", async () => {
            await callAdminRpc(connection, "admin_create_customer_update_v1", { p_request_id: requestId.current, p_ad_work_id: adWorkId, p_ad_work_day_id: day.id, p_type: "in_progress", p_message: text });
            requestId.current = crypto.randomUUID();
            await onSaved("Added to Customer Updates.");
          })}>{saving === "update" ? "Saving..." : "Add to Customer Updates"}</button>
          <a className="primary-button" href={buildWhatsAppShareUrl(customerPhone, text)} target="_blank" rel="noreferrer">Open in WhatsApp</a>
        </div>
      </details>
    </article>
  );
}

export function WorkCoveragePanel({ connection, adWorkId, businessName, customerPhone }: {
  connection: AdminConnection; adWorkId: string; businessName: string; customerPhone: string | null;
}) {
  const [coverage, setCoverage] = useState<WorkCoverage | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const sequence = useRef(0);

  async function load() {
    const request = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const next = await callAdminRpc<WorkCoverage>(connection, "admin_get_ad_work_coverage_v1", { p_ad_work_id: adWorkId });
      if (request === sequence.current) setCoverage(next);
    } catch (loadError) {
      if (request === sequence.current) setError(errorText(loadError, "Could not load area coverage."));
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }
  useEffect(() => {
    setCoverage(null);
    setMessage("");
    void load();
    return () => { sequence.current += 1; };
  }, [adWorkId, connection.url, connection.accessToken]);

  async function mark(area: CoverageArea, value: "covered" | "missed" | "automatic") {
    setSaving(area.id);
    setError("");
    setMessage("");
    try {
      await callAdminRpc(connection, "admin_mark_area_coverage_v1", { p_ad_work_area_id: area.id, p_mark: value, p_reason: reasons[area.id] ?? "" });
      setReasons((current) => ({ ...current, [area.id]: "" }));
      await load();
      setMessage(area.name + (value === "automatic" ? " is worked out automatically again." : " saved."));
    } catch (markError) {
      setError(errorText(markError, "Could not save the area."));
    } finally {
      setSaving("");
    }
  }

  const covered = coverage?.areas.filter((area) => area.status === "covered").length ?? 0;

  return (
    <section className="form-section m31-coverage" aria-label="Areas and daily results">
      <div className="panel-heading">
        <div><h3>Areas and daily results</h3><p>Worked out from locations saved during the work. Use it with the photos, not as proof on its own.</p></div>
        {coverage && coverage.areas.length > 0 && <span className="status-pill">{covered} of {coverage.areas.length} areas covered</span>}
      </div>
      <div className="admin-action-row"><button className="secondary-button" type="button" disabled={loading} onClick={() => void load()}><RefreshCw size={18} aria-hidden="true" /> {loading ? "Loading..." : "Refresh results"}</button></div>
      {error && <p className="form-alert" role="alert">{error}</p>}
      {message && <p className="form-status" role="status">{message}</p>}
      {coverage && coverage.areas.length === 0 && <p className="quiet-note">No areas were chosen for this work. Choose them in the setup section to see which were covered.</p>}
      {coverage && coverage.areas.length > 0 && (
        <ul className="m31-area-list">
          {coverage.areas.map((area) => (
            <li key={area.id}>
              <div className="m31-area-line">
                <span><strong>{area.name}</strong><small>{[getAreaMarkedByLabel(area.markedBy), area.markedBy === "location" && area.firstSeenAt ? "first at " + formatIndiaTime(area.firstSeenAt) + " on " + formatIndiaDate(area.firstSeenAt) : "", area.reason ? "Reason: " + area.reason : "", !area.hasMapPoint ? "no map point, mark by hand" : ""].filter(Boolean).join(" - ")}</small></span>
                <span className={"m31-area-status is-" + area.status}>{getAreaStatusLabel(area.status)}</span>
              </div>
              <details>
                <summary>Mark by hand</summary>
                <label>Reason<input maxLength={300} value={reasons[area.id] ?? ""} placeholder="For example: supervisor saw the vehicle there" onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} onChange={(event) => setReasons((current) => ({ ...current, [area.id]: event.target.value }))} /></label>
                <div className="admin-action-row">
                  <button className="secondary-button" type="button" disabled={Boolean(saving)} onClick={() => void mark(area, "covered")}>Covered</button>
                  <button className="secondary-button" type="button" disabled={Boolean(saving)} onClick={() => void mark(area, "missed")}>Not covered</button>
                  {area.markedBy === "team" && <button className="secondary-button" type="button" disabled={Boolean(saving)} onClick={() => void mark(area, "automatic")}>Back to automatic</button>}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      {coverage?.days.filter((day) => day.status !== "cancelled").map((day) => (
        <DaySummary key={day.id} connection={connection} adWorkId={adWorkId} businessName={businessName} customerPhone={customerPhone} day={day} areas={coverage.areas}
          onSaved={async (text) => { await load(); setMessage(text); }} />
      ))}
    </section>
  );
}

export function WriteCustomerUpdate({ connection, adWorkId, onSaved }: { connection: AdminConnection; adWorkId: string; onSaved: () => void | Promise<void> }) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(crypto.randomUUID());
  async function save() {
    setSaving(true);
    setError("");
    try {
      await callAdminRpc(connection, "admin_create_customer_update_v1", { p_request_id: requestId.current, p_ad_work_id: adWorkId, p_ad_work_day_id: null, p_type: "manual", p_message: text });
      requestId.current = crypto.randomUUID();
      setText("");
      await onSaved();
    } catch (saveError) {
      setError(errorText(saveError, "Could not save the message."));
    } finally {
      setSaving(false);
    }
  }
  return (
    <details className="more-details-block">
      <summary>Write a message to the customer</summary>
      <label>Message<textarea maxLength={1500} value={text} onChange={(event) => setText(event.target.value)} /></label>
      {error && <p className="form-alert" role="alert">{error}</p>}
      <div className="admin-action-row"><button className="secondary-button" type="button" disabled={saving || !text.trim()} onClick={() => void save()}>{saving ? "Saving..." : "Add to Customer Updates"}</button></div>
    </details>
  );
}
