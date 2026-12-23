export type AdminConnection = { url: string; anonKey: string; accessToken: string };

function expireSessionIfNeeded(response: Response) {
  if (response.status === 401 || response.status === 403) {
    window.dispatchEvent(new Event("kootha:admin-session-expired"));
  }
}

async function readError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null) as { message?: unknown } | null;
  return typeof payload?.message === "string" && payload.message ? payload.message : fallback;
}

function headers(connection: AdminConnection) {
  return {
    apikey: connection.anonKey,
    Authorization: "Bearer " + connection.accessToken,
    "Content-Type": "application/json"
  };
}

export async function callAdminRpc<T>(connection: AdminConnection, name: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(connection.url + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: headers(connection),
    body: JSON.stringify(body)
  });
  expireSessionIfNeeded(response);
  if (!response.ok) throw new Error(await readError(response, "This could not be saved. Try again."));
  // A function that returns nothing answers with an empty body.
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

export async function readAdminRows<T>(connection: AdminConnection, query: string): Promise<T[]> {
  const response = await fetch(connection.url + "/rest/v1/" + query, { headers: headers(connection) });
  expireSessionIfNeeded(response);
  if (!response.ok) throw new Error(await readError(response, "This could not be loaded. Try again."));
  return await response.json() as T[];
}

export function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}
