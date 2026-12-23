import { useEffect, useState } from "react";
import { Phone, Printer } from "lucide-react";
import {
  formatApproxDistance, formatIndiaDate, formatIndiaTime, formatMinutes, getAreaMarkedByLabel, getAreaStatusLabel, workingMinutes
} from "@kootha/shared";
import type { CustomerReport, ReportLocale } from "@kootha/shared";
import "./customer-report.css";

const text = {
  en: {
    title: "Proof of work", loading: "Opening your report...", print: "Print or save as PDF", language: "తెలుగు",
    closedTitle: "This report link is not open", closedBody: "It may have expired or been replaced by a newer one. Please ask the team for a new link.",
    failedTitle: "The report could not be opened", failedBody: "Check your internet connection and try again.", retry: "Try again",
    done: "Work completed", doneWithIssues: "Work completed with some issues", dates: "Dates", town: "Town", reference: "Reference", advertisement: "Advertisement",
    areas: "Areas", areasPlanned: "Areas planned", days: "Day by day", started: "Started", finished: "Finished", worked: "Working time", breaks: "Breaks",
    visited: "Areas visited", distance: "Distance travelled", stops: "Longer stops", photos: "Photos", photoWait: "Loading photo...", photoFailed: "Photo could not be loaded",
    notDone: "Not completed", completedDay: "Completed", totalDistance: "Total distance", daysDone: "Days completed", checkedPhotos: "Checked photos", areasCovered: "Areas covered", of: "of",
    basisLocation: "Areas and distance are estimates from the driver's phone location during the work. They support the photos and do not prove every street was covered.",
    basisPlain: "The photos in this report were checked by our team before they were added.", made: "Report made", open: "This link opens until", call: "Call us"
  },
  te: {
    title: "పని పూర్తయిన ఆధారం", loading: "మీ నివేదిక తెరుచుకుంటోంది...", print: "ప్రింట్ చేయండి లేదా PDF గా సేవ్ చేయండి", language: "English",
    closedTitle: "ఈ నివేదిక లింక్ ఇప్పుడు పనిచేయడం లేదు", closedBody: "గడువు ముగిసి ఉండవచ్చు లేదా కొత్త లింక్ ఇచ్చి ఉండవచ్చు. దయచేసి కొత్త లింక్ కోసం మా బృందాన్ని అడగండి.",
    failedTitle: "నివేదిక తెరవలేకపోయాం", failedBody: "మీ ఇంటర్నెట్ చూసి మళ్లీ ప్రయత్నించండి.", retry: "మళ్లీ ప్రయత్నించండి",
    done: "పని పూర్తయింది", doneWithIssues: "కొన్ని సమస్యలతో పని పూర్తయింది", dates: "తేదీలు", town: "ఊరు", reference: "రిఫరెన్స్", advertisement: "ప్రకటన",
    areas: "ప్రాంతాలు", areasPlanned: "ప్లాన్ చేసిన ప్రాంతాలు", days: "రోజువారీ వివరాలు", started: "ప్రారంభం", finished: "ముగింపు", worked: "పని సమయం", breaks: "విరామం",
    visited: "వెళ్లిన ప్రాంతాలు", distance: "ప్రయాణించిన దూరం", stops: "ఎక్కువసేపు ఆగినవి", photos: "ఫోటోలు", photoWait: "ఫోటో వస్తోంది...", photoFailed: "ఫోటో తెరవలేకపోయాం",
    notDone: "పూర్తి కాలేదు", completedDay: "పూర్తయింది", totalDistance: "మొత్తం దూరం", daysDone: "పూర్తయిన రోజులు", checkedPhotos: "పరిశీలించిన ఫోటోలు", areasCovered: "పూర్తయిన ప్రాంతాలు", of: "/",
    basisLocation: "ప్రాంతాలు, దూరం వివరాలు పని సమయంలో డ్రైవర్ ఫోన్ లొకేషన్ నుండి వేసిన అంచనాలు. ఇవి ఫోటోలకు తోడ్పాటు మాత్రమే. ప్రతి వీధికి వెళ్లినట్లు ఇవి నిరూపించవు.",
    basisPlain: "ఈ నివేదికలోని ఫోటోలను చేర్చే ముందు మా బృందం పరిశీలించింది.", made: "నివేదిక తయారైన తేదీ", open: "ఈ లింక్ పనిచేసే చివరి తేదీ", call: "మాకు కాల్ చేయండి"
  }
} as const;

type PhotoLoader = (photoId: string) => Promise<string>;

function ReportPhoto({ id, caption, load, locale }: { id: string; caption: string; load: PhotoLoader; locale: ReportLocale }) {
  const [source, setSource] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    load(id).then((base64) => { if (current) setSource("data:image/jpeg;base64," + base64); }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [id, load]);
  return (
    <figure>
      {source ? <img src={source} alt={caption} /> : <div className="report-photo-wait">{failed ? text[locale].photoFailed : text[locale].photoWait}</div>}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export function CustomerReportDocument({ report, locale, loadPhoto }: { report: CustomerReport; locale: ReportLocale; loadPhoto?: PhotoLoader }) {
  const t = text[locale];
  const daysDone = report.days.filter((day) => day.status === "completed").length;
  const photoCount = report.days.reduce((total, day) => total + day.photosApproved, 0);
  const covered = report.areas.filter((area) => area.status === "covered").length;
  const statesCoverage = report.areas.some((area) => area.status === "covered" || area.status === "missed");
  const sameDay = report.startDate === report.endDate;
  return (
    <article className="report-paper" lang={locale}>
      <header className="report-head">
        <p>{t.title}</p>
        <h1>{report.businessName || report.customerName}</h1>
        <p className={report.outcome === "completed" ? "report-outcome" : "report-outcome has-issues"}>{report.outcome === "completed" ? t.done : t.doneWithIssues}</p>
        {report.teamNote && <p className="report-note">{report.teamNote}</p>}
      </header>
      <dl className="report-facts">
        <div><dt>{t.dates}</dt><dd>{formatIndiaDate(report.startDate, locale)}{sameDay ? "" : " - " + formatIndiaDate(report.endDate, locale)}</dd></div>
        <div><dt>{t.town}</dt><dd>{report.town || "-"}</dd></div>
        <div><dt>{t.reference}</dt><dd>{report.reference}</dd></div>
      </dl>
      <dl className="report-totals">
        <div><dd>{daysDone} {t.of} {report.days.length}</dd><dt>{t.daysDone}</dt></div>
        {statesCoverage && <div><dd>{covered} {t.of} {report.areas.length}</dd><dt>{t.areasCovered}</dt></div>}
        <div><dd>{photoCount}</dd><dt>{t.checkedPhotos}</dt></div>
        {report.approxDistanceMeters !== null && <div><dd>{formatApproxDistance(report.approxDistanceMeters, locale)}</dd><dt>{t.totalDistance}</dt></div>}
      </dl>
      {report.message && <section><h2>{t.advertisement}</h2><p className="report-message">{report.message}</p></section>}
      {report.areas.length > 0 ? (
        <section><h2>{t.areas}</h2>
          <ul className="report-areas">
            {report.areas.map((area, index) => (
              <li key={index}><span>{area.name}{area.markedBy && <small>{getAreaMarkedByLabel(area.markedBy, locale)}{area.firstSeenAt ? ", " + formatIndiaTime(area.firstSeenAt) : ""}</small>}</span><strong className={"is-" + area.status}>{getAreaStatusLabel(area.status, locale)}</strong></li>
            ))}
          </ul>
        </section>
      ) : report.plannedAreasText && <section><h2>{t.areasPlanned}</h2><p>{report.plannedAreasText}</p></section>}
      <section><h2>{t.days}</h2>
        {report.days.map((day) => {
          const minutes = workingMinutes(day);
          return (
            <div className="report-day" key={day.date}>
              <h3>{formatIndiaDate(day.date, locale)} <small>{day.status === "completed" ? t.completedDay : t.notDone}</small></h3>
              <dl>
                {day.startedAt && <div><dt>{t.started}</dt><dd>{formatIndiaTime(day.startedAt)}</dd></div>}
                {day.completedAt && <div><dt>{t.finished}</dt><dd>{formatIndiaTime(day.completedAt)}</dd></div>}
                {minutes !== null && <div><dt>{t.worked}</dt><dd>{formatMinutes(minutes, locale)}</dd></div>}
                {day.breakMinutes > 0 && <div><dt>{t.breaks}</dt><dd>{formatMinutes(day.breakMinutes, locale)}</dd></div>}
                {day.approxDistanceMeters !== null && <div><dt>{t.distance}</dt><dd>{formatApproxDistance(day.approxDistanceMeters, locale)}</dd></div>}
                {day.stopCount !== null && day.stopCount > 0 && <div><dt>{t.stops}</dt><dd>{day.stopCount}</dd></div>}
                {day.areasSeen.length > 0 && <div className="is-wide"><dt>{t.visited}</dt><dd>{day.areasSeen.join(", ")}</dd></div>}
              </dl>
              {day.note && <p>{day.note}</p>}
            </div>
          );
        })}
      </section>
      {loadPhoto && report.photos && report.photos.length > 0 && (
        <section><h2>{t.photos}</h2><div className="report-photos">{report.photos.map((photo) => <ReportPhoto key={photo.id} id={photo.id} caption={photo.caption} load={loadPhoto} locale={locale} />)}</div></section>
      )}
      <footer className="report-foot">
        <p>{report.locationIncluded ? t.basisLocation : t.basisPlain}</p>
        <p>{t.made} {formatIndiaDate(report.generatedAt, locale)}.{report.expiresAt ? " " + t.open + " " + formatIndiaDate(report.expiresAt, locale) + "." : ""}</p>
      </footer>
    </article>
  );
}

const apiUrl = (import.meta.env.VITE_SUPABASE_URL ?? "").trim().replace(/\/$/, "");
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

async function callReport<T>(name: string, body: Record<string, unknown>): Promise<T | null> {
  const response = await fetch(apiUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: anonKey, Authorization: "Bearer " + anonKey, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error("Report request failed");
  return await response.json() as T | null;
}

// The secret part of the link sits after "#", which browsers do not send to the
// website, so it never reaches the hosting logs.
const token = () => window.location.hash.replace(/^#/, "").trim().toLowerCase();

const loadReportPhoto: PhotoLoader = async (photoId) => {
  const image = await callReport<string>("get_customer_report_photo", { p_token: token(), p_photo_id: photoId });
  if (!image) throw new Error("Photo not available");
  return image;
};

export function CustomerReportPage({ productName }: { productName: string }) {
  const [locale, setLocale] = useState<ReportLocale>(() => { try { return localStorage.getItem("kootha-locale") === "te" ? "te" : "en"; } catch { return "en"; } });
  const [state, setState] = useState<{ kind: "loading" | "closed" | "failed" } | { kind: "ready"; report: CustomerReport }>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const t = text[locale];
  const phone = import.meta.env.VITE_CONTACT_PHONE?.trim();
  const showPhone = Boolean(phone && !phone.includes("replace-with"));

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    document.head.appendChild(robots);
    const reload = () => setAttempt((current) => current + 1);
    window.addEventListener("hashchange", reload);
    return () => { robots.remove(); window.removeEventListener("hashchange", reload); };
  }, []);

  useEffect(() => {
    let current = true;
    if (!/^[0-9a-f]{64}$/.test(token())) { setState({ kind: "closed" }); return; }
    if (!apiUrl || !anonKey) { setState({ kind: "failed" }); return; }
    setState({ kind: "loading" });
    callReport<CustomerReport>("get_customer_report", { p_token: token() })
      .then((report) => { if (current) setState(report ? { kind: "ready", report } : { kind: "closed" }); })
      .catch(() => { if (current) setState({ kind: "failed" }); });
    return () => { current = false; };
  }, [attempt]);

  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  useEffect(() => {
    // The saved PDF takes its file name from the page title.
    document.title = state.kind === "ready" ? (state.report.businessName || state.report.customerName) + " - " + state.report.reference : t.title + " - " + productName;
  }, [state, t.title, productName]);

  function changeLocale() {
    const next = locale === "en" ? "te" : "en";
    try { localStorage.setItem("kootha-locale", next); } catch { /* storage unavailable */ }
    setLocale(next);
  }

  return (
    <main className="report-page">
      <div className="report-bar">
        <a href="/" aria-label={productName}><img src="/assets/kootha-logo.svg" alt={productName} /></a>
        <div>
          <button type="button" className="language-switch" onClick={changeLocale}>{t.language}</button>
          {state.kind === "ready" && <button type="button" className="secondary-button" onClick={() => window.print()}><Printer size={18} aria-hidden="true" /> {t.print}</button>}
        </div>
      </div>
      {state.kind === "ready" ? <CustomerReportDocument report={state.report} locale={locale} loadPhoto={loadReportPhoto} /> : (
        <section className="report-paper report-message-page" role={state.kind === "loading" ? "status" : undefined}>
          {state.kind === "loading" ? <h1>{t.loading}</h1> : state.kind === "closed" ? <><h1>{t.closedTitle}</h1><p>{t.closedBody}</p></> : <><h1>{t.failedTitle}</h1><p>{t.failedBody}</p><button type="button" className="primary-button" onClick={() => setAttempt((current) => current + 1)}>{t.retry}</button></>}
        </section>
      )}
      {showPhone && <p className="report-contact"><a className="secondary-button" href={"tel:" + phone}><Phone size={18} aria-hidden="true" /> {t.call}</a></p>}
    </main>
  );
}

const sampleReport: CustomerReport = {
  version: 1, reference: "SAMPLE", businessName: "Sample Textiles", customerName: "Sample customer", title: "Festival offer announcement", town: "Ongole",
  message: "Festival offer: 20% off on all sarees this week at Sample Textiles, Main Road.",
  startDate: "2026-10-10", endDate: "2026-10-11", plannedAreasText: null, outcome: "completed",
  areas: [
    { name: "Bus Stand", status: "covered", markedBy: "location", firstSeenAt: "2026-10-10T04:12:00Z" },
    { name: "Main Road", status: "covered", markedBy: "location", firstSeenAt: "2026-10-10T05:40:00Z" },
    { name: "Market Area", status: "covered", markedBy: "team", firstSeenAt: null },
    { name: "Colony", status: "missed", markedBy: null, firstSeenAt: null }
  ],
  days: [
    { date: "2026-10-10", status: "completed", startedAt: "2026-10-10T04:00:00Z", completedAt: "2026-10-10T11:30:00Z", breakMinutes: 45, photosApproved: 4, note: "Good crowd near the bus stand in the evening.", areasSeen: ["Bus Stand", "Main Road"], approxDistanceMeters: 18400, stopCount: 3 },
    { date: "2026-10-11", status: "completed", startedAt: "2026-10-11T04:05:00Z", completedAt: "2026-10-11T10:50:00Z", breakMinutes: 40, photosApproved: 3, note: null, areasSeen: ["Main Road"], approxDistanceMeters: 15100, stopCount: 2 }
  ],
  locationIncluded: true, approxDistanceMeters: 33500, teamNote: null, generatedAt: "2026-10-12T05:00:00Z"
};

export function SampleReportPage({ productName }: { productName: string }) {
  const [locale, setLocale] = useState<ReportLocale>(() => { try { return localStorage.getItem("kootha-locale") === "te" ? "te" : "en"; } catch { return "en"; } });
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  return (
    <main className="report-page">
      <div className="report-bar">
        <a href="/" aria-label={productName}><img src="/assets/kootha-logo.svg" alt={productName} /></a>
        <div>
          <button type="button" className="language-switch" onClick={() => setLocale((current) => current === "en" ? "te" : "en")}>{text[locale].language}</button>
          <a className="primary-button" href="/#enquiry">{locale === "te" ? "విచారణ పంపండి" : "Send enquiry"}</a>
        </div>
      </div>
      <p className="report-sample">{locale === "te" ? "ఇది నమూనా మాత్రమే. ఇందులోని వ్యాపారం, పని, అంకెలు కల్పితం. అసలు నివేదికలో పని ఫోటోలు కూడా ఉంటాయి." : "This is a sample. The business, work and figures are made up. A real report also shows photos of the work."}</p>
      <CustomerReportDocument report={sampleReport} locale={locale} />
    </main>
  );
}
