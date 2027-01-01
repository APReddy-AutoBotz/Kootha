import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { MapPin, Plus } from "lucide-react";
import { parseMapPoint } from "@kootha/shared";
import { callAdminRpc, errorText, readAdminRows } from "./admin-rpc";
import type { AdminConnection } from "./admin-rpc";

type Town = { id: string; name: string; district: string | null; state: string | null; active: boolean };
type Area = { id: string; city_id: string; name: string; center_lat: number | null; center_lng: number | null; radius_meters: number | null; active: boolean };

const sizes = [
  { value: 200, label: "Small - one junction or bus stand (200 m)" },
  { value: 500, label: "Medium - a market or street (500 m)" },
  { value: 1000, label: "Large - a colony or village (1 km)" },
  { value: 2500, label: "Very large - a wide area (2.5 km)" }
];

function TownForm({ connection, town, onDone }: { connection: AdminConnection; town: Town | null; onDone: (id: string | null) => void }) {
  const [name, setName] = useState(town?.name ?? "");
  const [district, setDistrict] = useState(town?.district ?? "");
  const [state, setState] = useState(town?.state ?? "Andhra Pradesh");
  const [active, setActive] = useState(town?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      onDone(await callAdminRpc<string>(connection, "admin_save_town_v1", {
        p_town_id: town?.id ?? null, p_name: name, p_district: district, p_state: state, p_active: active
      }));
    } catch (saveError) {
      setError(errorText(saveError, "Could not save the town."));
      setSaving(false);
    }
  }

  return (
    <form className="form-section m31-card" onSubmit={save} aria-label={town ? "Edit town" : "Add town"}>
      <h3>{town ? "Edit " + town.name : "Add a town"}</h3>
      <div className="form-grid">
        <label>Town name<input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>District<input maxLength={80} value={district} onChange={(event) => setDistrict(event.target.value)} /></label>
        <label>State<input maxLength={80} value={state} onChange={(event) => setState(event.target.value)} /></label>
      </div>
      {town && <label className="checkbox-row"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /><span>We work in this town</span></label>}
      {error && <p className="form-alert" role="alert">{error}</p>}
      <div className="admin-action-row">
        <button className="primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : "Save town"}</button>
        <button className="secondary-button" type="button" onClick={() => onDone(null)} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
}

function AreaForm({ connection, town, area, onDone }: { connection: AdminConnection; town: Town; area: Area | null; onDone: (saved: boolean) => void }) {
  const [name, setName] = useState(area?.name ?? "");
  const [point, setPoint] = useState(area?.center_lat != null && area.center_lng != null ? area.center_lat + ", " + area.center_lng : "");
  const [radius, setRadius] = useState(String(area?.radius_meters ?? 500));
  const [active, setActive] = useState(area?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const parsed = point.trim() ? parseMapPoint(point) : null;
  const known = sizes.some((size) => String(size.value) === radius);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (point.trim() && !parsed) {
      setError("That map point could not be read. Copy the two numbers from Google Maps, for example 15.5057, 80.0499.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await callAdminRpc(connection, "admin_save_area_v1", {
        p_area_id: area?.id ?? null, p_town_id: town.id, p_name: name,
        p_center_lat: parsed?.lat ?? null, p_center_lng: parsed?.lng ?? null, p_radius_meters: Number(radius), p_active: active
      });
      onDone(true);
    } catch (saveError) {
      setError(errorText(saveError, "Could not save the area."));
      setSaving(false);
    }
  }

  return (
    <form className="form-section m31-card" onSubmit={save} aria-label={area ? "Edit area" : "Add area"}>
      <h3>{area ? "Edit " + area.name : "Add an area in " + town.name}</h3>
      <div className="form-grid">
        <label>Area name<input required maxLength={80} value={name} placeholder="Main Road, Bus Stand, Gandhi Colony" onChange={(event) => setName(event.target.value)} /></label>
        <label>Map point<input value={point} placeholder="15.5057, 80.0499" onChange={(event) => { setPoint(event.target.value); setError(""); }} /></label>
        <label>How big is it?
          <select value={radius} onChange={(event) => setRadius(event.target.value)}>
            {!known && <option value={radius}>{radius} m</option>}
            {sizes.map((size) => <option key={size.value} value={size.value}>{size.label}</option>)}
          </select>
        </label>
      </div>
      <p className="form-help">
        In Google Maps, press and hold the middle of the area on a phone, or right-click it on a computer. Copy the two numbers it shows and paste them here.
        Without a map point, coverage has to be marked by hand.
        {parsed && <> <a href={"https://www.google.com/maps/search/?api=1&query=" + parsed.lat + "%2C" + parsed.lng} target="_blank" rel="noreferrer">Check this point on the map</a>.</>}
      </p>
      {area && <label className="checkbox-row"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /><span>Offer this area for new work</span></label>}
      {error && <p className="form-alert" role="alert">{error}</p>}
      <div className="admin-action-row">
        <button className="primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : "Save area"}</button>
        <button className="secondary-button" type="button" onClick={() => onDone(false)} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
}

export function TownsAreasView({ connection, onChanged }: { connection: AdminConnection; onChanged: () => void }) {
  const [towns, setTowns] = useState<Town[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [editing, setEditing] = useState<{ kind: "town"; town: Town | null } | { kind: "area"; area: Area | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setError("");
    try {
      const [townRows, areaRows] = await Promise.all([
        readAdminRows<Town>(connection, "cities?select=id,name,district,state,active&order=active.desc,name.asc"),
        readAdminRows<Area>(connection, "areas?select=id,city_id,name,center_lat,center_lng,radius_meters,active&order=active.desc,name.asc")
      ]);
      setTowns(townRows);
      setAreas(areaRows);
      setSelectedId((current) => townRows.some((town) => town.id === current) ? current : townRows[0]?.id ?? "");
    } catch (loadError) {
      setError(errorText(loadError, "Could not load towns and areas."));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, [connection.url, connection.accessToken]);

  const selected = towns.find((town) => town.id === selectedId) ?? null;
  const townAreas = areas.filter((area) => area.city_id === selectedId);
  const withoutPoint = townAreas.filter((area) => area.active && area.center_lat == null).length;

  async function finish(saved: boolean, id?: string) {
    setEditing(null);
    if (!saved) return;
    await load();
    if (id) setSelectedId(id);
    onChanged();
  }

  return (
    <div className="m31-places">
      {error && <p className="form-alert" role="alert">{error}</p>}
      <div className="admin-action-row">
        <label className="m31-inline-label">Town
          <select value={selectedId} onChange={(event) => { setSelectedId(event.target.value); setEditing(null); }}>
            {towns.map((town) => <option key={town.id} value={town.id}>{town.name}{town.active ? "" : " (not in use)"}</option>)}
          </select>
        </label>
        {selected && <button className="secondary-button" type="button" onClick={() => setEditing({ kind: "town", town: selected })}>Edit town</button>}
        <button className="secondary-button" type="button" onClick={() => setEditing({ kind: "town", town: null })}><Plus size={18} aria-hidden="true" /> Add town</button>
        {selected && <button className="primary-button" type="button" onClick={() => setEditing({ kind: "area", area: null })}><Plus size={18} aria-hidden="true" /> Add area</button>}
      </div>
      {editing?.kind === "town" && <TownForm key={editing.town?.id ?? "new-town"} connection={connection} town={editing.town} onDone={(id) => void finish(Boolean(id), id ?? undefined)} />}
      {editing?.kind === "area" && selected && <AreaForm key={editing.area?.id ?? "new-area"} connection={connection} town={selected} area={editing.area} onDone={(saved) => void finish(saved)} />}
      {withoutPoint > 0 && <p className="quiet-note">{withoutPoint} area{withoutPoint === 1 ? " has" : "s have"} no map point yet, so coverage there cannot be worked out from saved locations.</p>}
      <div className="lead-list" aria-label="Areas">
        {townAreas.map((area) => (
          <button className="m31-row" type="button" key={area.id} onClick={() => setEditing({ kind: "area", area })}>
            <span className="ad-work-row-main">
              <strong>{area.name}</strong>
              <small><MapPin size={14} aria-hidden="true" /> {area.center_lat == null ? "No map point" : (area.radius_meters ?? 500) + " m around the map point"}</small>
            </span>
            <span className="status-pill">{area.active ? "In use" : "Not in use"}</span>
            <span className="row-open">Edit</span>
          </button>
        ))}
        {!loading && selected && townAreas.length === 0 && <p className="quiet-note">No areas in {selected.name} yet. Add the places customers ask for most.</p>}
        {!loading && towns.length === 0 && <p className="quiet-note">No towns yet. Add the first town you work in.</p>}
      </div>
    </div>
  );
}
