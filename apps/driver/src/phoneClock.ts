// Kootha's server refuses places from before the work or from the future. Some phones
// have a clock that is minutes off, and then every place would be refused. So places
// get the server's time.
let serverIsAheadMs = 0;

/** Every answer from the server says its time. */
export function learnServerTime(date: string | null, askedAt: number, answeredAt: number): void {
  const server = Date.parse(date ?? "");
  // A slow answer does not tell the time exactly enough.
  if (!Number.isFinite(server) || answeredAt - askedAt > 5000) return;
  const ahead = server + 500 - (askedAt + answeredAt) / 2;
  serverIsAheadMs = Math.abs(ahead) > 5000 ? Math.round(ahead) : 0;
}

export function serverNow(now = Date.now()): number {
  return now + serverIsAheadMs;
}

/** The newest place comes last and has just arrived. */
export function inServerTime<T extends { timestamp: number }>(places: T[], now = Date.now()): T[] {
  const newest = places[places.length - 1];
  if (!newest || serverIsAheadMs === 0) return places;
  // Some phones give a place the time of the satellites. That is right already.
  const isPhoneTime = Math.abs(now - newest.timestamp) <= Math.abs(serverNow(now) - newest.timestamp);
  return isPhoneTime ? places.map((place) => ({ ...place, timestamp: serverNow(place.timestamp) })) : places;
}
