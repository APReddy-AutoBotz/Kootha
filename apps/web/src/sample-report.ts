import type { CustomerReport, ReportLocale } from "@kootha/shared";

// Made-up work, shown on the home page and at /sample-report. It leaves out
// distance and phone location, because reports leave them out by default.
export const samplePhotos = { van: "/assets/sample/van.jpg", market: "/assets/sample/market.jpg" } as const;

const english: CustomerReport = {
  version: 1, reference: "SAMPLE", businessName: "Sample Textiles", customerName: "Sample customer", title: "Festival offer announcement", town: "Ongole",
  message: "Festival offer: 20% off on all sarees this week at Sample Textiles, Main Road.",
  startDate: "2026-10-10", endDate: "2026-10-11", plannedAreasText: null, outcome: "completed",
  areas: [
    { name: "Bus Stand", status: "covered", markedBy: "team", firstSeenAt: null },
    { name: "Main Road", status: "covered", markedBy: "team", firstSeenAt: null },
    { name: "Market Area", status: "covered", markedBy: "team", firstSeenAt: null },
    { name: "Colony", status: "missed", markedBy: null, firstSeenAt: null }
  ],
  days: [
    { date: "2026-10-10", status: "completed", startedAt: "2026-10-10T04:00:00Z", completedAt: "2026-10-10T11:30:00Z", breakMinutes: 45, photosApproved: 1, note: "Good crowd near the bus stand in the evening.", areasSeen: [], approxDistanceMeters: null, stopCount: null },
    { date: "2026-10-11", status: "completed", startedAt: "2026-10-11T04:05:00Z", completedAt: "2026-10-11T10:50:00Z", breakMinutes: 40, photosApproved: 1, note: null, areasSeen: [], approxDistanceMeters: null, stopCount: null }
  ],
  photos: [{ id: "van", caption: "Main Road" }, { id: "market", caption: "Market Area" }],
  locationIncluded: false, approxDistanceMeters: null, teamNote: null, generatedAt: "2026-10-12T05:00:00Z"
};

const teluguAreas = ["బస్ స్టాండ్", "మెయిన్ రోడ్", "మార్కెట్ ప్రాంతం", "కాలనీ"];
const telugu: CustomerReport = {
  ...english, businessName: "నమూనా టెక్స్‌టైల్స్", customerName: "నమూనా కస్టమర్", title: "పండుగ ఆఫర్ ప్రచారం", town: "ఒంగోలు",
  message: "పండుగ ఆఫర్: ఈ వారం మెయిన్ రోడ్‌లోని నమూనా టెక్స్‌టైల్స్‌లో అన్ని చీరలపై 20% తగ్గింపు.",
  areas: english.areas.map((area, index) => ({ ...area, name: teluguAreas[index] })),
  days: english.days.map((day) => ({ ...day, note: day.note && "సాయంత్రం బస్ స్టాండ్ దగ్గర జనం బాగా ఉన్నారు." })),
  photos: [{ id: "van", caption: teluguAreas[1] }, { id: "market", caption: teluguAreas[2] }]
};

export const sampleReport: Record<ReportLocale, CustomerReport> = { en: english, te: telugu };

/** Hands the report page the same kind of base64 text the server sends for real photos. */
export async function loadSamplePhoto(id: string): Promise<string> {
  const response = await fetch(samplePhotos[id as keyof typeof samplePhotos]);
  if (!response.ok) throw new Error("Photo not available");
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
