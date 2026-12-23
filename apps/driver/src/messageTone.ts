// Decides how a message to the driver is coloured. Only messages known to be good
// news or plain progress are green; anything else is shown as a problem, so a
// failure can never look like a success.
const goodNews = [
  "Assigned Work opened",
  "Work update saved",
  "Work Completed",
  "Proof Sent",
  "The team can see that you are",
  "Application Sent",
  "Application submitted",
  "Allow Location Proof, then choose Start Location Proof",
  "Location Synced",
  "Location Saved Offline",
  "Location update saved",
  "Location update already saved",
  "Location Proof Running",
  "Location Proof Stopped",
  "Location Proof Paused",
  "Location Proof paused during break",
  "Phone Location Proof saved",
  "Syncing Location Proof",
  "No pending points to sync"
];

export function isDriverProblemMessage(message: string): boolean {
  if (/^Location Proof stopped (because|on this phone)/i.test(message)) return true;
  return !goodNews.some((start) => message.startsWith(start));
}
