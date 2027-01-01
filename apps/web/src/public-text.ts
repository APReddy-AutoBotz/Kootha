// All words on the public page, in both languages.
//
// The Telugu text is a draft. It should be read by a fluent Telugu speaker
// before the website is opened to customers.
export type Locale = "en" | "te";

const en = {
  language: "తెలుగు", how: "How it works", proof: "What you receive", send: "Send enquiry",
  eyebrow: "Loudspeaker van advertising", headline: "Your ad, heard street by street.",
  hero: "A Kootha van announces your offer, opening or event in the areas you choose. When it is done, you get proof of the work.",
  call: "Call", callNumber: (number: string) => "Call " + number, contact: "Contact us",
  whatsapp: "WhatsApp", whatsappMessage: "Hello Kootha, I want a loudspeaker van to announce my message. My town is: ",
  playVan: "Play the van again",
  stopVan: "Stop the moving van",
  hearVan: "Hear the van",
  muteVan: "Mute",
  trust: ["Planned area by area", "Work checked by our team", "One clear report at the end"],
  howEyebrow: "How it works", howTitle: "Four simple steps", howAside: "You tell us the message. We look after the rest.",
  steps: [
    ["Tell us your message", "Share what to announce, your town and areas, and the date you want."],
    ["We agree the plan", "We confirm the areas, dates, timing and price with you, then arrange the van and driver."],
    ["The van goes out", "The driver follows the plan, announces your message and keeps our team informed."],
    ["You get the proof", "We check the work and send you one simple report."]
  ],
  proofEyebrow: "What you receive", proofTitle: "See exactly what was done",
  proofText: "After the work you get a link to one report. Open it on your phone, print it, or save it as a PDF.",
  proofList: ["Working hours for each day", "Areas planned and covered", "Photos from the work, when available"],
  sample: "See a full sample report", sampleLabel: "Sample report",
  startEyebrow: "Start here", startTitle: "Tell us about your advertisement work",
  startText: "We agree the areas, dates and price with you before any work starts.",
  promise: "Your details stay with the Kootha team.",
  contactPanel: {
    title: "Call or message us", text: "Talk to us directly. It helps to have these ready:",
    list: ["What you want announced", "Your town and the areas", "The date and number of days"],
    notReady: "Enquiries are not open yet. Please check again soon."
  },
  faqEyebrow: "Common questions", faqTitle: "Good to know",
  faq: [
    ["What can you announce?", "Shop offers, new openings, events, sales and public announcements."],
    ["Which areas can the van cover?", "Tell us your town and the areas you want. We check what is possible and agree the plan with you."],
    ["How much does it cost?", "It depends on the areas and the number of days. We tell you the price before you agree to anything."],
    ["How do I know the work was done?", "You get one report with the dates, working hours and areas, and photos when available. Our team checks it first."],
    ["Can I watch the van live on a map?", "No. We send you checked updates and the final report."]
  ],
  footer: "Loudspeaker van advertising with proof of work.", privacy: "Privacy", terms: "Terms", driverConsent: "Driver consent", dataRequest: "Data request",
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
  eyebrow: "లౌడ్‌స్పీకర్ వాహన ప్రచారం", headline: "మీ ప్రకటన వీధి వీధినా వినిపిస్తుంది.",
  hero: "మీ ఆఫర్, ప్రారంభోత్సవం లేదా కార్యక్రమం గురించి మీరు కోరిన ప్రాంతాల్లో కూత వాహనం ప్రచారం చేస్తుంది. పని పూర్తయ్యాక పని జరిగినట్లు ఆధారం అందుతుంది.",
  call: "కాల్ చేయండి", callNumber: (number: string) => "కాల్: " + number, contact: "సంప్రదించండి",
  whatsapp: "వాట్సాప్", whatsappMessage: "నమస్తే కూత, మా ప్రకటనను లౌడ్‌స్పీకర్ వాహనంతో ప్రచారం చేయాలి. మా ఊరు: ",
  playVan: "వాహనం కదలికను మళ్లీ చూడండి",
  stopVan: "వాహనం కదలికను ఆపండి",
  hearVan: "ప్రకటన వినండి",
  muteVan: "శబ్దం ఆపండి",
  trust: ["ప్రాంతాల వారీగా ప్లాన్", "మా బృందం పరిశీలించిన పని", "చివరలో ఒకే స్పష్టమైన నివేదిక"],
  howEyebrow: "ఎలా పనిచేస్తుంది", howTitle: "నాలుగు సులభమైన దశలు", howAside: "సందేశం మీరు చెప్పండి. మిగతా పని మేము చూసుకుంటాం.",
  steps: [
    ["మీ సందేశం చెప్పండి", "ఏమి ప్రచారం చేయాలి, ఏ ఊరు, ఏ ప్రాంతాలు, ఏ తేదీ కావాలో తెలియజేయండి."],
    ["ప్లాన్ నిర్ధారిస్తాం", "ప్రాంతాలు, తేదీలు, సమయం, ధర మీతో మాట్లాడి నిర్ధారిస్తాం. తర్వాత వాహనం, డ్రైవర్‌ను ఏర్పాటు చేస్తాం."],
    ["వాహనం బయలుదేరుతుంది", "డ్రైవర్ ప్లాన్ ప్రకారం మీ సందేశాన్ని ప్రచారం చేసి, మా బృందానికి సమాచారం ఇస్తారు."],
    ["మీకు ఆధారం అందుతుంది", "జరిగిన పనిని పరిశీలించి, మీకు ఒక సులభమైన నివేదిక పంపుతాం."]
  ],
  proofEyebrow: "మీకు ఏమి అందుతుంది", proofTitle: "ఏ పని జరిగిందో స్పష్టంగా చూడండి",
  proofText: "పని పూర్తయ్యాక మీకు ఒక నివేదిక లింక్ వస్తుంది. దానిని ఫోన్‌లో చూడవచ్చు, ప్రింట్ చేయవచ్చు లేదా PDF గా సేవ్ చేయవచ్చు.",
  proofList: ["ప్రతి రోజు పని సమయం", "ప్లాన్ చేసిన, పూర్తయిన ప్రాంతాలు", "పని ఫోటోలు (అందుబాటులో ఉంటే)"],
  sample: "పూర్తి నమూనా నివేదిక చూడండి", sampleLabel: "నమూనా నివేదిక",
  startEyebrow: "ఇక్కడ మొదలుపెట్టండి", startTitle: "మీ ప్రకటన పని గురించి చెప్పండి",
  startText: "పని మొదలయ్యే ముందే ప్రాంతాలు, తేదీలు, ధర మీతో మాట్లాడి నిర్ధారిస్తాం.",
  promise: "మీ వివరాలు కూత బృందం దగ్గరే ఉంటాయి.",
  contactPanel: {
    title: "కాల్ చేయండి లేదా మెసేజ్ పంపండి", text: "మాతో నేరుగా మాట్లాడండి. ఈ వివరాలు సిద్ధంగా ఉంటే మంచిది:",
    list: ["ఏమి ప్రచారం చేయాలి", "మీ ఊరు, కావలసిన ప్రాంతాలు", "తేదీ, ఎన్ని రోజులు"],
    notReady: "విచారణలు ఇంకా ప్రారంభం కాలేదు. దయచేసి కొద్ది రోజుల తర్వాత చూడండి."
  },
  faqEyebrow: "తరచుగా అడిగే ప్రశ్నలు", faqTitle: "తెలుసుకోవలసినవి",
  faq: [
    ["ఏమి ప్రచారం చేయవచ్చు?", "షాపు ఆఫర్లు, కొత్త ప్రారంభోత్సవాలు, కార్యక్రమాలు, అమ్మకాలు, ప్రజా ప్రకటనలు."],
    ["వాహనం ఏ ప్రాంతాలకు వెళ్తుంది?", "మీ ఊరు, కావలసిన ప్రాంతాలు చెప్పండి. ఏది సాధ్యమో చూసి మీతో ప్లాన్ నిర్ధారిస్తాం."],
    ["ఎంత ఖర్చవుతుంది?", "ప్రాంతాలు, రోజుల సంఖ్యను బట్టి ఉంటుంది. మీరు ఒప్పుకునే ముందే ధర చెబుతాం."],
    ["పని జరిగిందని నాకు ఎలా తెలుస్తుంది?", "తేదీలు, పని సమయం, ప్రాంతాలతో ఒక నివేదిక అందుతుంది. ఫోటోలు ఉంటే అవి కూడా ఉంటాయి. ముందుగా మా బృందం పరిశీలిస్తుంది."],
    ["వాహనాన్ని మ్యాప్‌లో లైవ్‌గా చూడవచ్చా?", "లేదు. పరిశీలించిన సమాచారం, తుది నివేదిక పంపుతాం."]
  ],
  footer: "పని ఆధారంతో లౌడ్‌స్పీకర్ వాహన ప్రచారం.", privacy: "గోప్యత", terms: "నిబంధనలు", driverConsent: "డ్రైవర్ సమ్మతి", dataRequest: "డేటా అభ్యర్థన",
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
