import { useEffect, useRef, useState } from "react";
import { buildReportShareMessage, buildWhatsAppShareUrl, formatIndiaDate, formatIndiaTime } from "@kootha/shared";
import type { CustomerReport, ReportLocale } from "@kootha/shared";
import { CustomerReportDocument } from "./CustomerReportPage";
import { callAdminRpc, errorText } from "./admin-rpc";
import type { AdminConnection } from "./admin-rpc";

export type ReportPhoto = { id: string; caption: string; loadUrl: () => Promise<string> };
type SavedReport = { id: string; createdAt: string; expiresAt: string; state: "open" | "expired" | "turned_off"; sharedAt: string | null; viewCount: number; lastViewedAt: string | null; locationIncluded: boolean };
type NewLink = { reportId: string; url: string; expiresAt: string };

const longestSide = 1280;
const largestCopy = 330_000;

/**
 * Draws the photo again at a smaller size. The new picture holds only what can
 * be seen: the camera's own details, which can include a location, are not
 * carried over.
 */
async function makeReportCopy(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("A photo could not be opened. Refresh and try again.");
  const bitmap = await createImageBitmap(await response.blob());
  for (const [side, quality] of [[longestSide, 0.76], [1000, 0.68], [800, 0.6]] as const) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare photos. Try Chrome.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const base64 = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
    if (base64.length <= largestCopy) return base64;
  }
  throw new Error("A photo is too detailed to add. Leave it out and try again.");
}

export function CustomerReportPanel({ connection, adWorkId, businessName, customerPhone, closed, canIncludeLocation, photos }: {
  connection: AdminConnection; adWorkId: string; businessName: string; customerPhone: string | null; closed: boolean; canIncludeLocation: boolean; photos: ReportPhoto[];
}) {
  const [reports, setReports] = useState<SavedReport[]>([]);
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [validDays, setValidDays] = useState("60");
  const [includeLocation, setIncludeLocation] = useState(false);
  const [preview, setPreview] = useState<CustomerReport | null>(null);
  const [link, setLink] = useState<NewLink | null>(null);
  const [locale, setLocale] = useState<ReportLocale>("en");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const sequence = useRef(0);
  const chosen = photos.filter((photo) => !leftOut.includes(photo.id)).slice(0, 12);
  const useLocation = includeLocation && canIncludeLocation;

  async function load() {
    const request = ++sequence.current;
    const next = await callAdminRpc<SavedReport[]>(connection, "admin_list_customer_reports_v1", { p_ad_work_id: adWorkId });
    if (request === sequence.current) setReports(next);
  }
  useEffect(() => {
    setLink(null); setPreview(null); setLeftOut([]); setMessage(""); setError("");
    load().catch((loadError) => setError(errorText(loadError, "Could not load the customer reports.")));
    return () => { sequence.current += 1; };
  }, [adWorkId, connection.url, connection.accessToken]);
  useEffect(() => setPreview(null), [note, includeLocation]);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key); setError(""); setMessage("");
    try { await action(); } catch (runError) { setError(errorText(runError, "This could not be done. Try again.")); } finally { setBusy(""); }
  }

  const create = () => run("create", async () => {
    const copies: { proofUploadId: string; caption: string; imageBase64: string }[] = [];
    for (const photo of chosen) copies.push({ proofUploadId: photo.id, caption: photo.caption, imageBase64: await makeReportCopy(await photo.loadUrl()) });
    const rows = await callAdminRpc<{ report_id: string; report_token: string; expires_at: string }[]>(connection, "admin_create_customer_report_v1", {
      p_ad_work_id: adWorkId, p_include_location: useLocation, p_team_note: note, p_valid_days: Number(validDays), p_photos: copies
    });
    setLink({ reportId: rows[0].report_id, url: window.location.origin + "/report#" + rows[0].report_token, expiresAt: rows[0].expires_at });
    setPreview(null);
    await load();
  });

  const shareText = link ? buildReportShareMessage({ businessName, url: link.url, expiresAt: link.expiresAt }, locale) : "";
  const hasOpenReport = reports.some((report) => report.state === "open");

  return (
    <section className="form-section m31-report" aria-label="Customer proof report">
      <div><h3>Customer proof report</h3><p>One page the customer can open on a phone, print, or save as PDF. It shows no phone numbers, driver details or internal notes.</p></div>
      {!closed ? <p className="quiet-note">Close the Ad Work first. The report is a fixed copy of the finished work.</p> : (
        <>
          <label>Message at the top of the report (optional)<textarea maxLength={600} value={note} placeholder="Thank you for choosing us." onChange={(event) => setNote(event.target.value)} /></label>
          <div className="form-grid">
            <label>Link stays open for
              <select value={validDays} onChange={(event) => setValidDays(event.target.value)}><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option><option value="180">180 days</option></select>
            </label>
            <label className="checkbox-row"><input type="checkbox" checked={useLocation} disabled={!canIncludeLocation} onChange={(event) => setIncludeLocation(event.target.checked)} /><span>Add areas visited and distance from saved locations</span></label>
          </div>
          {!canIncludeLocation && <p className="form-help">Location results can be added when the vehicle's GPS device recorded the way, or after the Phone Location Proof is reviewed.</p>}
          {photos.length > 0 && (
            <fieldset className="requirement-options">
              <legend>Approved photos to show ({chosen.length} of up to 12)</legend>
              {photos.map((photo) => (
                <label className="checkbox-row" key={photo.id}>
                  <input type="checkbox" checked={!leftOut.includes(photo.id)} onChange={(event) => setLeftOut((current) => event.target.checked ? current.filter((id) => id !== photo.id) : [...current, photo.id])} />
                  <span>{photo.caption}</span>
                </label>
              ))}
            </fieldset>
          )}
          {error && <p className="form-alert" role="alert">{error}</p>}
          {message && <p className="form-status" role="status">{message}</p>}
          <div className="admin-action-row">
            <button className="secondary-button" type="button" disabled={Boolean(busy)} onClick={() => void run("preview", async () => {
              setPreview(await callAdminRpc<CustomerReport>(connection, "admin_preview_customer_report_v1", { p_ad_work_id: adWorkId, p_include_location: useLocation, p_team_note: note }));
            })}>{busy === "preview" ? "Loading..." : "Preview"}</button>
            <button className="primary-button" type="button" disabled={Boolean(busy)} onClick={() => void create()}>{busy === "create" ? "Making the report..." : hasOpenReport ? "Make a new link" : "Make report link"}</button>
          </div>
          {hasOpenReport && !link && <p className="form-help">For safety the full link is shown only once, when it is made. If you no longer have it, make a new one. The old link then stops working.</p>}
          {preview && <div className="m31-report-preview" aria-label="Report preview"><p className="quiet-note">Preview. {chosen.length} photo{chosen.length === 1 ? "" : "s"} will be added below.</p><CustomerReportDocument report={preview} locale={locale} /></div>}
          {link && (
            <div className="m31-card form-section" aria-label="New report link">
              <h4>The report link is ready</h4>
              <label>Message language<select value={locale} onChange={(event) => setLocale(event.target.value as ReportLocale)}><option value="en">English</option><option value="te">Telugu</option></select></label>
              <pre className="m31-message">{shareText}</pre>
              <p className="form-help">Copy or send it now. It is not shown again after you leave this page.</p>
              <div className="admin-action-row">
                <a className="primary-button" href={buildWhatsAppShareUrl(customerPhone, shareText)} target="_blank" rel="noreferrer">Open in WhatsApp</a>
                <button className="secondary-button" type="button" onClick={() => void run("copy", async () => { await navigator.clipboard.writeText(shareText); setMessage("Message copied."); })}>Copy message</button>
                <a className="secondary-button" href={link.url} target="_blank" rel="noreferrer">Open report</a>
                <button className="secondary-button" type="button" disabled={Boolean(busy)} onClick={() => void run("shared", async () => {
                  await callAdminRpc(connection, "admin_update_customer_report_v1", { p_report_id: link.reportId, p_action: "mark_shared" });
                  await load();
                  setMessage("Marked as shared.");
                })}>Mark as shared</button>
              </div>
            </div>
          )}
        </>
      )}
      {reports.length > 0 && (
        <ul className="m31-area-list" aria-label="Reports made for this work">
          {reports.map((report) => (
            <li key={report.id}>
              <div className="m31-area-line">
                <span>
                  <strong>Report made {formatIndiaDate(report.createdAt)}, {formatIndiaTime(report.createdAt)}</strong>
                  <small>{[report.state === "open" ? "Open until " + formatIndiaDate(report.expiresAt) : report.state === "expired" ? "Expired " + formatIndiaDate(report.expiresAt) : "Turned off", report.sharedAt ? "shared" : "not marked as shared", report.viewCount === 0 ? "not opened yet" : "opened " + report.viewCount + " time" + (report.viewCount === 1 ? "" : "s")].join(" - ")}</small>
                </span>
                {report.state === "open" && <button className="secondary-button" type="button" disabled={Boolean(busy)} onClick={() => void run("off-" + report.id, async () => {
                  await callAdminRpc(connection, "admin_update_customer_report_v1", { p_report_id: report.id, p_action: "turn_off" });
                  if (link?.reportId === report.id) setLink(null);
                  await load();
                  setMessage("The link was turned off.");
                })}>Turn off link</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
