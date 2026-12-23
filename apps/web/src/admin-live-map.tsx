import { useEffect, useRef, useState } from "react";
import { Maximize2, RefreshCw, Volume2, VolumeX } from "lucide-react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import { describeAge, describeLoudspeaker, describeVan, splitRouteAtGaps } from "@kootha/shared";
import type { LiveMap, LiveVan } from "@kootha/shared";
import { callAdminRpc, errorText } from "./admin-rpc";
import type { AdminConnection } from "./admin-rpc";
import "./admin-live-map.css";

type Leaflet = typeof import("leaflet");
const REFRESH_MS = 15000;

const van = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>';

export function LiveMapView({ connection, onOpenWork }: { connection: AdminConnection; onOpenWork: (adWorkId: string) => void }) {
  const [data, setData] = useState<LiveMap | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [leaflet, setLeaflet] = useState<Leaflet | null>(null);
  const sequence = useRef(0);
  const holder = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const framed = useRef("");
  const following = useRef(true);

  async function load() {
    const request = ++sequence.current;
    try {
      const next = await callAdminRpc<LiveMap>(connection, "admin_get_live_map_v1", {});
      if (request !== sequence.current) return;
      setData(next);
      setError("");
    } catch (loadError) {
      if (request === sequence.current) setError(errorText(loadError, "Could not load the map."));
    } finally {
      setNow(Date.now());
    }
  }

  useEffect(() => {
    void load();
    // Nothing is fetched while the page is in the background.
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { sequence.current += 1; window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [connection.url, connection.accessToken]);

  const vans = data?.vans ?? [];
  const placed = vans.filter((item) => item.last);
  const hasMap = placed.length > 0;

  useEffect(() => {
    let current = true;
    if (hasMap && !leaflet) import("leaflet").then((module) => { if (current) setLeaflet(module.default ?? module); }).catch(() => { if (current) setError("The map could not be loaded. Check the internet connection and refresh."); });
    return () => { current = false; };
  }, [hasMap, leaflet]);

  useEffect(() => {
    if (!leaflet || !hasMap || !holder.current) return;
    const created = leaflet.map(holder.current, { zoomControl: true, attributionControl: true });
    leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors'
    }).addTo(created);
    created.attributionControl.setPrefix(false);
    // Once the admin drags the map, it stays where they put it.
    created.on("dragstart", () => { following.current = false; });
    map.current = created;
    layer.current = leaflet.layerGroup().addTo(created);
    framed.current = "";
    return () => { created.remove(); map.current = null; layer.current = null; };
  }, [leaflet, hasMap]);

  function frame(which: LiveVan[]) {
    if (!leaflet || !map.current) return;
    following.current = true;
    const points = which.flatMap((item) => [...item.path, ...(item.last ? [item.last] : [])]).map((point) => [Number(point.lat), Number(point.lng)] as [number, number]);
    if (points.length > 0) map.current.fitBounds(leaflet.latLngBounds(points), { padding: [44, 44], maxZoom: 16 });
  }

  useEffect(() => {
    if (!leaflet || !map.current || !layer.current) return;
    const group = layer.current;
    group.clearLayers();
    for (const item of placed) {
      const isChosen = item.dayId === chosen;
      const faded = chosen !== null && !isChosen;
      if (isChosen || placed.length === 1) {
        for (const area of item.areas) {
          leaflet.circle([Number(area.lat), Number(area.lng)], { radius: Number(area.radiusMeters), className: "live-area" })
            .bindTooltip(textNode(area.name), { permanent: true, direction: "center", className: "live-area-name" }).addTo(group);
        }
      }
      for (const piece of splitRouteAtGaps(item.path)) {
        leaflet.polyline(piece.map((point) => [Number(point.lat), Number(point.lng)] as [number, number]), { className: faded ? "live-route is-faded" : "live-route" }).addTo(group);
      }
      const about = describeVan(item, now);
      const label = [item.vehicleNumber, item.businessName].filter(Boolean).join(", ");
      const arrow = about.state === "moving" && item.last!.heading !== null ? '<i style="transform:rotate(' + Math.round(Number(item.last!.heading)) + 'deg)"></i>' : "";
      leaflet.marker([Number(item.last!.lat), Number(item.last!.lng)], {
        icon: leaflet.divIcon({ className: "live-van is-" + about.state + (faded ? " is-faded" : ""), html: arrow + "<span>" + van + "</span>", iconSize: [44, 44], iconAnchor: [22, 22] }),
        title: label, alt: label + ". " + about.text, zIndexOffset: isChosen ? 1000 : 0
      }).on("click", () => setChosen(item.dayId)).addTo(group);
    }
    const signature = placed.map((item) => item.dayId).sort().join();
    if (signature !== framed.current) { framed.current = signature; frame(placed); return; }
    const watched = placed.find((item) => item.dayId === chosen) ?? (placed.length === 1 ? placed[0] : null);
    if (watched && following.current) {
      const spot: [number, number] = [Number(watched.last!.lat), Number(watched.last!.lng)];
      if (!map.current.getBounds().pad(-0.1).contains(spot)) map.current.panTo(spot);
    }
  }, [leaflet, data, chosen, now]);

  function choose(item: LiveVan) {
    setChosen(item.dayId);
    if (item.last) { frame([item]); holder.current?.scrollIntoView({ block: "nearest" }); }
  }

  return (
    <section className="live-map" aria-label="Vans working now">
      {error && <p className="form-alert" role="alert">{error}{data ? " Showing what was known " + describeAge(data.at, now) + "." : ""}</p>}
      {!data && !error && <p role="status">Loading...</p>}
      {data && vans.length === 0 && <div className="live-empty form-section"><h2>No van is working now</h2><p>A van appears here when its driver starts a job. Locations are kept only while a job is running.</p></div>}
      {vans.length > 0 && (
        <div className={hasMap ? "live-layout" : "live-layout has-no-map"}>
          <div className="live-list">
            <div className="live-list-head"><h2>{vans.length} working now</h2><small>Updates every 15 seconds</small></div>
            <ul>
              {vans.map((item) => {
                const about = describeVan(item, now);
                const speaker = describeLoudspeaker(item, now);
                return (
                  <li key={item.dayId} className={item.dayId === chosen ? "is-chosen" : ""}>
                    <button type="button" aria-pressed={item.dayId === chosen} onClick={() => choose(item)}>
                      <strong>{item.vehicleNumber || "Vehicle not set"}</strong>
                      <span>{[item.businessName, item.town].filter(Boolean).join(", ")}</span>
                      {item.driverName && <span>Driver: {item.driverName}</span>}
                      <span className={"live-state is-" + about.state}>{about.text}</span>
                      {speaker && <span className={speaker.on ? "live-speaker is-on" : "live-speaker"}>{speaker.on ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}{speaker.text}</span>}
                      {item.last && <small>{item.last.source === "device" ? "From the GPS device" : "From the driver's phone"}{otherSource(item, now)}</small>}
                    </button>
                    <button className="live-open" type="button" onClick={() => onOpenWork(item.adWorkId)}>Open job</button>
                  </li>
                );
              })}
            </ul>
          </div>
          {hasMap && (
            <div className="live-canvas">
              <div ref={holder} className="live-holder" role="application" aria-label="Map of the vans working now" />
              <div className="live-tools">
                <button type="button" onClick={() => { setChosen(null); frame(placed); }}><Maximize2 size={18} aria-hidden="true" /> Show all</button>
                <button type="button" onClick={() => void load()}><RefreshCw size={18} aria-hidden="true" /> Update now</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// Names come from customers, so they are placed as text and never as markup.
function textNode(text: string) {
  const span = document.createElement("span");
  span.textContent = text;
  return span;
}

function otherSource(item: LiveVan, now: number) {
  const other = item.last?.source === "device" ? item.phoneSeenAt : item.deviceSeenAt;
  if (!other) return "";
  return (item.last?.source === "device" ? ". Phone: " : ". GPS device: ") + describeAge(other, now);
}
