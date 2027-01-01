import { HeroScene } from "./HeroScene";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, CalendarDays, Camera, CheckCircle2, FileCheck2, MapPin, Megaphone, MessageCircle, Phone, ShieldCheck, Truck } from "lucide-react";
import { PublicEnquiryInput, buildWhatsAppShareUrl, formatIndiaDate, getAreaStatusLabel, publicWebsiteText, validatePublicEnquiry } from "@kootha/shared";
import { localMessage, publicText } from "./public-text";
import type { Locale } from "./public-text";
import { samplePhotos, sampleReport } from "./sample-report";

const consentNoticeVersion = "2026-07-12";
const initialEnquiry: PublicEnquiryInput = { customerName: "", businessName: "", mobileNumber: "", cityTown: "", areasToCover: "", preferredDate: "", numberOfDays: 1, advertisementDetails: "", packageInterest: "not_sure", liveTrackingNeeded: "not_sure", notes: "", consentToContact: false, companyWebsite: "" };

const stepIcons = [Megaphone, CalendarDays, Truck, FileCheck2] as const;

function configured(value?: string) { return Boolean(value?.trim() && !value.includes("replace-with")); }

// The form can only be sent with the human check in place. Until its key is
// set, visitors get the phone number instead of a form that fails at the end.
const enquiryFormReady = configured(import.meta.env.VITE_TURNSTILE_SITE_KEY);

const contactPhone = configured(import.meta.env.VITE_CONTACT_PHONE) ? import.meta.env.VITE_CONTACT_PHONE!.trim() : "";
const contactPhoneText = configured(import.meta.env.VITE_CONTACT_PHONE_DISPLAY)
  ? import.meta.env.VITE_CONTACT_PHONE_DISPLAY!.trim()
  : contactPhone.replace(/^\+?91[\s-]*(\d{5})[\s-]*(\d{5})$/, "+91 $1 $2");

function ContactLinks({ locale }: { locale: Locale }) {
  const c = publicText[locale];
  return <div className="contact-links">
    <a className="primary-button" href={`tel:${contactPhone}`}><Phone size={20} aria-hidden="true" /> {c.callNumber(contactPhoneText)}</a>
    <a className="secondary-button" href={buildWhatsAppShareUrl(contactPhone, c.whatsappMessage)} target="_blank" rel="noopener noreferrer"><MessageCircle size={20} aria-hidden="true" /> {c.whatsapp}</a>
  </div>;
}

function ContactPanel({ locale }: { locale: Locale }) {
  const text = publicText[locale].contactPanel;
  return <div className="contact-panel">
    {contactPhone ? <><h3>{text.title}</h3><p>{text.text}</p><ul>{text.list.map((item) => <li key={item}><CheckCircle2 size={20} aria-hidden="true" /> {item}</li>)}</ul><ContactLinks locale={locale} /></> : <p>{text.notReady}</p>}
  </div>;
}

// A small copy of the real report, filled with the sample work.
function ReportPreview({ locale }: { locale: Locale }) {
  const c = publicText[locale];
  const report = sampleReport[locale];
  return <a className="report-preview" href="/sample-report">
    <span className="report-preview-label">{c.sampleLabel}</span>
    <strong className="report-preview-name">{report.businessName}</strong>
    <span className="report-preview-dates">{report.town}, {formatIndiaDate(report.startDate, locale)} - {formatIndiaDate(report.endDate, locale)}</span>
    <span className="report-preview-photos">{report.photos!.map((photo) => <img key={photo.id} src={samplePhotos[photo.id as keyof typeof samplePhotos]} alt="" width={640} height={480} loading="lazy" />)}</span>
    <span className="report-preview-areas">{report.areas.map((area) => <span key={area.name}><span>{area.name}</span><b className={"is-" + area.status}>{getAreaStatusLabel(area.status, locale)}</b></span>)}</span>
    <span className="report-preview-open">{c.sample} <ArrowRight size={18} aria-hidden="true" /></span>
  </a>;
}

function Turnstile({ locale, onToken }: { locale: Locale; onToken: (token: string) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() ?? "";
  useEffect(() => {
    if (!siteKey || !container.current) return;
    let cancelled = false;
    let widgetId: string | undefined;
    const render = () => {
      if (cancelled || !container.current || !window.turnstile) return;
      container.current.replaceChildren();
      widgetId = window.turnstile.render(container.current, { sitekey: siteKey, language: locale, callback: onToken, "expired-callback": () => onToken(""), "error-callback": () => onToken("") });
    };
    if (window.turnstile) render();
    else {
      const existing = document.querySelector<HTMLScriptElement>('script[data-kootha-turnstile]');
      const script = existing ?? document.createElement("script");
      script.addEventListener("load", render, { once: true });
      if (!existing) { script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; script.async = true; script.defer = true; script.dataset.koothaTurnstile = "true"; document.head.appendChild(script); }
    }
    return () => { cancelled = true; if (widgetId && window.turnstile) window.turnstile.remove(widgetId); };
  }, [locale, onToken, siteKey]);
  return <div className="turnstile-slot" ref={container} aria-label={publicText[locale].form.verification} />;
}

async function submitEnquiry(input: PublicEnquiryInput, locale: Locale, turnstileToken: string) {
  const response = await fetch("/api/enquiries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, locale, turnstileToken, consentNoticeVersion }) });
  const result = await response.json().catch(() => ({})) as { message?: string; reference?: string };
  if (!response.ok) throw new Error(result.message || publicText.en.form.failed);
  return result;
}

function EnquiryForm({ locale }: { locale: Locale }) {
  const f = publicText[locale].form;
  const [form, setForm] = useState(initialEnquiry);
  const [step, setStep] = useState<1 | 2>(1);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [token, setToken] = useState("");
  const [showContact, setShowContact] = useState(false);
  const onToken = useCallback((value: string) => setToken(value), []);
  const set = <K extends keyof PublicEnquiryInput>(key: K, value: PublicEnquiryInput[K]) => setForm((current) => ({ ...current, [key]: value }));

  function next() {
    const nextErrors = [!form.customerName.trim() ? "Customer name is required." : "", !form.businessName.trim() ? "Business or shop name is required." : "", !/^\+?[0-9][0-9\s-]{7,18}$/.test(form.mobileNumber.trim()) ? "Enter a valid mobile number." : "", !form.cityTown.trim() ? "City or town is required." : ""].filter(Boolean);
    setErrors(nextErrors); if (!nextErrors.length) setStep(2);
  }

  async function submit(event: FormEvent) {
    event.preventDefault(); setMessage(""); setShowContact(false);
    const validation = validatePublicEnquiry(form); if (validation.length) { setErrors(validation); return; }
    if (!enquiryFormReady) { setErrors([]); setMessage(locale === "te" ? f.failed : publicWebsiteText.onlineNotConfigured); return; }
    if (!token) { setMessage(f.completeVerification); return; }
    try { setErrors([]); setSending(true); const result = await submitEnquiry(form, locale, token); setForm(initialEnquiry); setStep(1); setToken(""); setMessage((locale === "te" ? "విచారణ అందింది. కూత బృందం త్వరలో మిమ్మల్ని సంప్రదిస్తుంది." : publicWebsiteText.successMessage) + (result.reference ? ` ${f.reference}: ${result.reference}.` : "")); }
    catch (error) { setShowContact(Boolean(contactPhone)); setMessage(localMessage(error instanceof Error ? error.message : f.failed, locale)); }
    finally { setSending(false); }
  }

  return <form className="enquiry-form kootha-enquiry-form" onSubmit={submit} aria-label={f.label}>
    <input className="honeypot" hidden aria-hidden="true" tabIndex={-1} autoComplete="off" value={form.companyWebsite} onChange={(e) => set("companyWebsite", e.target.value)} />
    <div className="form-progress"><span className="form-progress-copy">{f.step(step)}</span><span className="form-progress-track"><span style={{ width: step === 1 ? "50%" : "100%" }} /></span></div>
    {step === 1 ? <div className="form-step"><div className="form-step-heading"><span className="form-step-number">1</span><div><h3>{f.contactTitle}</h3><p>{f.contactHelp}</p></div></div><div className="form-grid">
      <label>{f.name}<input value={form.customerName} maxLength={80} autoComplete="name" onChange={(e) => set("customerName", e.target.value)} required /></label>
      <label>{f.business}<input value={form.businessName} maxLength={120} autoComplete="organization" onChange={(e) => set("businessName", e.target.value)} required /></label>
      <label>{f.mobile}<input value={form.mobileNumber} maxLength={20} inputMode="tel" autoComplete="tel" onChange={(e) => set("mobileNumber", e.target.value)} required /></label>
      <label>{f.town}<input value={form.cityTown} maxLength={80} autoComplete="address-level2" onChange={(e) => set("cityTown", e.target.value)} required /></label>
    </div><button className="primary-button form-next-button" type="button" onClick={next}>{f.next} <ArrowRight size={20} /></button></div> :
    <div className="form-step"><div className="form-step-heading"><span className="form-step-number">2</span><div><h3>{f.workTitle}</h3><p>{f.workHelp}</p></div></div>
      <label>{f.message}<textarea value={form.advertisementDetails} maxLength={1000} onChange={(e) => set("advertisementDetails", e.target.value)} required /></label>
      <div className="form-grid"><label>{f.date}<input type="date" value={form.preferredDate} onChange={(e) => set("preferredDate", e.target.value)} required /></label><label>{f.days}<input type="number" min="1" max="30" value={form.numberOfDays} onChange={(e) => set("numberOfDays", Number(e.target.value))} required /></label></div>
      <label>{f.areas}<textarea value={form.areasToCover} maxLength={500} onChange={(e) => set("areasToCover", e.target.value)} required /></label>
      <details className="optional-details"><summary>{f.note}</summary><label>{f.noteLabel}<textarea value={form.notes} maxLength={600} onChange={(e) => set("notes", e.target.value)} /></label></details>
      <label className="consent-row"><input type="checkbox" checked={form.consentToContact} onChange={(e) => set("consentToContact", e.target.checked)} /><span>{f.consent} <a href="/privacy">{f.privacyNotice}</a>.</span></label>
      {enquiryFormReady && <Turnstile locale={locale} onToken={onToken} />}
      <div className="form-action-row"><button className="text-button" type="button" onClick={() => { setErrors([]); setStep(1); }}>{f.back}</button><button className="primary-button" disabled={sending}>{sending ? f.sending : publicText[locale].send}</button></div>
    </div>}
    {!!errors.length && <div className="form-alert" role="alert">{errors.map((error) => <p key={error}>{localMessage(error, locale)}</p>)}</div>}{message && <p className="form-status" role="status">{message}</p>}{showContact && <ContactLinks locale={locale} />}
  </form>;
}

export function PublicWebsite() {
  const [locale, setLocale] = useState<Locale>(() => localStorage.getItem("kootha-locale") === "te" ? "te" : "en");
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const c = publicText[locale];
  const changeLocale = () => { const next = locale === "en" ? "te" : "en"; localStorage.setItem("kootha-locale", next); setLocale(next); };
  return <main className="page-shell kootha-public-page">
    <header className="topbar kootha-topbar"><a className="brand kootha-brand" href="/"><img src="/assets/kootha-logo.svg" alt="Kootha" /></a><nav className="nav-actions"><a href="#how-it-works">{c.how}</a><a href="#proof">{c.proof}</a><a className="nav-link" href="#enquiry">{enquiryFormReady ? c.send : c.contact}</a><button className="language-switch" type="button" onClick={changeLocale}>{c.language}</button></nav></header>
    <section className="kootha-hero"><HeroScene playLabel={c.playVan} stopLabel={c.stopVan} hearLabel={c.hearVan} muteLabel={c.muteVan} /><div className="hero-copy"><p className="eyebrow">{c.eyebrow}</p><h1>{c.headline}</h1><p>{c.hero}</p><div className="hero-action-row">
      {enquiryFormReady
        ? <><a className="primary-button hero-button" href="#enquiry">{c.send} <ArrowRight size={20} /></a>{contactPhone && <a className="secondary-button hero-call-button" href={`tel:${contactPhone}`}><Phone size={19} /> {c.callNumber(contactPhoneText)}</a>}</>
        : contactPhone ? <ContactLinks locale={locale} />
        : <a className="primary-button hero-button" href="/sample-report">{c.sample} <ArrowRight size={20} /></a>}
    </div></div></section>
    <section className="trust-strip"><span><MapPin size={22} /> {c.trust[0]}</span><span><Camera size={22} /> {c.trust[1]}</span><span><FileCheck2 size={22} /> {c.trust[2]}</span></section>
    <section className="section-band process-section" id="how-it-works"><div className="section-heading-row"><div><p className="eyebrow">{c.howEyebrow}</p><h2>{c.howTitle}</h2></div><p>{c.howAside}</p></div><ol className="service-timeline">{c.steps.map(([title, text], index) => { const Icon = stepIcons[index]; return <li key={title}><span className="timeline-number">{index + 1}</span><Icon size={26} /><h3>{title}</h3><p>{text}</p></li>; })}</ol></section>
    <section className="proof-band" id="proof"><div className="proof-band-copy"><p className="eyebrow">{c.proofEyebrow}</p><h2>{c.proofTitle}</h2><p>{c.proofText}</p><div className="proof-list">{c.proofList.map((item) => <span key={item}><CheckCircle2 /> {item}</span>)}</div></div><ReportPreview locale={locale} /></section>
    <section className="section-band enquiry-section kootha-enquiry-section" id="enquiry"><div className="enquiry-intro"><p className="eyebrow">{c.startEyebrow}</p><h2>{c.startTitle}</h2><p>{c.startText}</p><div className="enquiry-promise"><ShieldCheck size={24} /><span>{c.promise}</span></div></div>{enquiryFormReady ? <EnquiryForm locale={locale} /> : <ContactPanel locale={locale} />}</section>
    <section className="section-band faq-section"><div><p className="eyebrow">{c.faqEyebrow}</p><h2>{c.faqTitle}</h2></div><div className="faq-list">{c.faq.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div></section>
    <footer className="site-footer"><img src="/assets/kootha-logo-tagline.svg" alt="Kootha - Your message. Everywhere." /><p>{c.footer}{contactPhone && <><br /><a href={`tel:${contactPhone}`}>{contactPhoneText}</a></>}</p><nav><a href="/privacy">{c.privacy}</a><a href="/terms">{c.terms}</a><a href="/driver-consent">{c.driverConsent}</a><a href="/data-request">{c.dataRequest}</a></nav></footer>
  </main>;
}
