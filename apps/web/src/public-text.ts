// All words on the public page, in both languages.
//
// The Telugu text is a draft. It should be read by a fluent Telugu speaker
// before the website is opened to customers.
export type Locale = "en" | "te";

const en = {
  language: "తెలుగు", how: "How it works", proof: "What you receive", send: "Send enquiry",
  eyebrow: "Advertisement work, made clear", headline: "Work planned clearly. Proof shared simply.",
  hero: "Kootha helps businesses arrange field advertisement work and receive useful proof after the work is done.",
  call: "Call",
  playVan: "Play the van again",
  stopVan: "Stop the moving van",
  trust: ["Admin-reviewed proof", "Work planned area by area", "Photo and work updates"],
  howEyebrow: "How Kootha works", howTitle: "Four clear steps", howAside: "The Kootha team manages the process.",
  steps: [
    ["Tell us the work", "Share your business, town, preferred date, and advertisement message."],
    ["We plan it clearly", "The team confirms the areas, timing, driver, vehicle, and proof needed."],
    ["The driver completes it", "The driver follows the plan and sends work updates and photo proof."],
    ["You receive proof", "Admin reviews the work and prepares one simple final proof summary."]
  ],
  proofEyebrow: "What you receive", proofTitle: "One simple record of the work",
  proofText: "Proof is reviewed by the Kootha team before it is included in the final summary.",
  proofList: ["Planned dates and areas", "Reviewed photo proof and updates", "Customer-safe final proof summary"],
  proofImage: "Simple final proof summary", sample: "See a sample report",
  startEyebrow: "Start here", startTitle: "Tell us about your advertisement work",
  startText: "Share the basic details. Availability, scope, schedule, proof, and payment are confirmed before work begins.",
  promise: "Your enquiry is private and reviewed only by the Kootha team.", enquiryImage: "Customer sending an enquiry",
  faqEyebrow: "Common questions", faqTitle: "Before you send an enquiry",
  faq: [
    ["What advertisement work can I request?", "Shop promotions, offers, events, openings, public announcements, and other field advertising."],
    ["Will customers see a live driver location?", "No. Customers receive reviewed updates and a final proof summary."]
  ],
  footer: "Clear advertisement work. Useful proof.", privacy: "Privacy", terms: "Terms", driverConsent: "Driver consent", dataRequest: "Data request",
  form: {
    label: "Customer enquiry form", step: (step: number) => `Step ${step} of 2`,
    contactTitle: "Your contact details", contactHelp: "We use these details only to discuss this enquiry.",
    name: "Your name", business: "Business or shop name", mobile: "Mobile number", town: "City or town", next: "Continue",
    workTitle: "Advertisement work", workHelp: "Approximate details are enough. Our team will confirm the plan.",
    message: "Advertisement message", date: "Preferred work date", days: "Number of days", areas: "Areas to cover",
    note: "Add a note (optional)", noteLabel: "Anything else?",
    consent: "I agree that the Kootha team may contact me about this enquiry.", privacyNotice: "Privacy notice",
    back: "Back", sending: "Sending...", verification: "Human verification", completeVerification: "Please complete the verification.",
    failed: "Could not send enquiry right now. Please try again later.", reference: "Reference"
  }
};

const te: typeof en = {
  language: "English", how: "ఎలా పనిచేస్తుంది", proof: "మీకు ఏమి అందుతుంది", send: "విచారణ పంపండి",
  eyebrow: "స్పష్టమైన ప్రకటన పని", headline: "పని స్పష్టంగా ప్లాన్ చేస్తాం. ఆధారం సులభంగా అందిస్తాం.",
  hero: "వ్యాపారాల కోసం ప్రకటన పనిని ఏర్పాటు చేసి, పని పూర్తయిన తర్వాత ఉపయోగకరమైన ఆధారాన్ని అందించడంలో కూత సహాయం చేస్తుంది.",
  call: "కాల్ చేయండి",
  playVan: "వాహనం కదలికను మళ్లీ చూడండి",
  stopVan: "వాహనం కదలికను ఆపండి",
  trust: ["మా బృందం పరిశీలించిన ఆధారం", "ప్రాంతాల వారీగా ప్లాన్ చేసిన పని", "ఫోటోలు, పని సమాచారం"],
  howEyebrow: "కూత ఎలా పనిచేస్తుంది", howTitle: "నాలుగు సులభమైన దశలు", howAside: "మొత్తం పనిని కూత బృందమే చూసుకుంటుంది.",
  steps: [
    ["పని గురించి చెప్పండి", "మీ వ్యాపారం, ఊరు, కావలసిన తేదీ, ప్రకటన సందేశం తెలియజేయండి."],
    ["మేము ప్లాన్ చేస్తాం", "ప్రాంతాలు, సమయం, డ్రైవర్, వాహనం, కావలసిన ఆధారాన్ని మా బృందం నిర్ధారిస్తుంది."],
    ["డ్రైవర్ పని పూర్తి చేస్తారు", "డ్రైవర్ ప్లాన్ ప్రకారం పని చేసి, పని సమాచారం, ఫోటోలు పంపుతారు."],
    ["మీకు ఆధారం అందుతుంది", "మా బృందం పనిని పరిశీలించి, సులభంగా అర్థమయ్యే ఒక నివేదికను తయారు చేస్తుంది."]
  ],
  proofEyebrow: "మీకు ఏమి అందుతుంది", proofTitle: "పని మొత్తానికి ఒకే సులభమైన నివేదిక",
  proofText: "నివేదికలో చేర్చే ముందు ప్రతి ఆధారాన్ని కూత బృందం పరిశీలిస్తుంది.",
  proofList: ["ప్లాన్ చేసిన తేదీలు, ప్రాంతాలు", "పరిశీలించిన ఫోటోలు, పని సమాచారం", "మీ కోసం తయారు చేసిన తుది నివేదిక"],
  proofImage: "సులభమైన తుది నివేదిక", sample: "నమూనా నివేదిక చూడండి",
  startEyebrow: "ఇక్కడ మొదలుపెట్టండి", startTitle: "మీ ప్రకటన పని గురించి చెప్పండి",
  startText: "ముఖ్యమైన వివరాలు పంపండి. పని మొదలయ్యే ముందు అందుబాటు, పని వివరాలు, సమయం, ఆధారం, చెల్లింపు నిర్ధారిస్తాం.",
  promise: "మీ విచారణ గోప్యంగా ఉంటుంది. దానిని కూత బృందం మాత్రమే చూస్తుంది.", enquiryImage: "విచారణ పంపుతున్న కస్టమర్",
  faqEyebrow: "తరచుగా అడిగే ప్రశ్నలు", faqTitle: "విచారణ పంపే ముందు",
  faq: [
    ["ఎలాంటి ప్రకటన పనిని అడగవచ్చు?", "షాపు ప్రచారం, ఆఫర్లు, కార్యక్రమాలు, ప్రారంభోత్సవాలు, ప్రజా ప్రకటనలు, ఇతర క్షేత్రస్థాయి ప్రచారం."],
    ["కస్టమర్లకు డ్రైవర్ ప్రస్తుత లొకేషన్ కనిపిస్తుందా?", "కనిపించదు. కస్టమర్లకు పరిశీలించిన సమాచారం, తుది నివేదిక అందుతాయి."]
  ],
  footer: "స్పష్టమైన ప్రకటన పని. ఉపయోగకరమైన ఆధారం.", privacy: "గోప్యత", terms: "నిబంధనలు", driverConsent: "డ్రైవర్ సమ్మతి", dataRequest: "డేటా అభ్యర్థన",
  form: {
    label: "కస్టమర్ విచారణ ఫారం", step: (step: number) => `2 దశల్లో ${step}వ దశ`,
    contactTitle: "మిమ్మల్ని సంప్రదించే వివరాలు", contactHelp: "ఈ విచారణ గురించి మాట్లాడటానికి మాత్రమే ఈ వివరాలు వాడతాం.",
    name: "మీ పేరు", business: "వ్యాపారం లేదా షాపు పేరు", mobile: "మొబైల్ నంబర్", town: "ఊరు లేదా పట్టణం", next: "ముందుకు",
    workTitle: "ప్రకటన పని", workHelp: "సుమారు వివరాలు చాలు. ప్లాన్‌ను మా బృందం నిర్ధారిస్తుంది.",
    message: "ప్రకటన సందేశం", date: "పని కావలసిన తేదీ", days: "ఎన్ని రోజులు", areas: "ఏ ప్రాంతాల్లో చేయాలి",
    note: "ఇంకేమైనా చెప్పాలా (తప్పనిసరి కాదు)", noteLabel: "ఇతర వివరాలు",
    consent: "ఈ విచారణ గురించి కూత బృందం నన్ను సంప్రదించడానికి నేను అంగీకరిస్తున్నాను.", privacyNotice: "గోప్యతా నోటీసు",
    back: "వెనుకకు", sending: "పంపుతోంది...", verification: "మనిషి అని నిర్ధారణ", completeVerification: "దయచేసి ధృవీకరణ పూర్తి చేయండి.",
    failed: "ప్రస్తుతం విచారణ పంపలేకపోయాం. కాసేపటి తర్వాత మళ్లీ ప్రయత్నించండి.", reference: "రిఫరెన్స్"
  }
};

export const publicText: Record<Locale, typeof en> = { en, te };

const teluguMessages: Record<string, string> = {
  "Customer name is required.": "మీ పేరు రాయండి.",
  "Business or shop name is required.": "వ్యాపారం లేదా షాపు పేరు రాయండి.",
  "Enter a valid mobile number.": "సరైన మొబైల్ నంబర్ రాయండి.",
  "City or town is required.": "ఊరు లేదా పట్టణం పేరు రాయండి.",
  "Areas to cover are required.": "ఏ ప్రాంతాల్లో చేయాలో రాయండి.",
  "Preferred date is required.": "పని కావలసిన తేదీ ఎంచుకోండి.",
  "Number of days must be at least 1.": "కనీసం ఒక రోజు ఉండాలి.",
  "Advertisement message or details are required.": "ప్రకటన సందేశం రాయండి.",
  "Consent is required before sending an enquiry.": "విచారణ పంపే ముందు మీ అంగీకారం అవసరం.",
  "Enquiry details are too large.": "వివరాలు చాలా ఎక్కువగా ఉన్నాయి. కొంచెం తగ్గించండి.",
  "Please check the enquiry details and try again.": "వివరాలు చూసి మళ్లీ ప్రయత్నించండి.",
  "Verification failed. Please try again.": "ధృవీకరణ జరగలేదు. మళ్లీ ప్రయత్నించండి.",
  "Too many enquiries. Please wait and try again.": "చాలా విచారణలు వచ్చాయి. కాసేపు ఆగి మళ్లీ ప్రయత్నించండి."
};

/** Messages from the checks and the server are written in English; show the Telugu wording where there is one. */
export function localMessage(message: string, locale: Locale): string {
  if (locale === "en") return message;
  if (teluguMessages[message]) return teluguMessages[message];
  if (message.endsWith(" is too long.")) return "ఒక వివరం చాలా పొడవుగా ఉంది. కొంచెం తగ్గించండి.";
  return publicText.te.form.failed;
}
