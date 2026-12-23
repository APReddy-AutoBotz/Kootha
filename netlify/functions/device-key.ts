import { randomBytes } from "node:crypto";
import { deriveCredentialVerificationHashV1 } from "./_telemetry/server-crypto";

// Makes a new key for one GPS device and shows it to the admin once. Only the
// check value is stored, so a lost key is replaced, never looked up.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
  });
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") return json(405, { message: "Method not allowed." }, { allow: "POST" });
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const serverKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const pepper = process.env.TELEMETRY_CREDENTIAL_PEPPER;
  if (!url || !serverKey || !pepper || pepper.length < 32) {
    return json(503, { message: "Device keys are not set up on the website server yet." });
  }
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return json(401, { message: "Sign in again." });
  const body = await request.json().catch(() => null) as { deviceId?: unknown } | null;
  const deviceId = body?.deviceId;
  if (typeof deviceId !== "string" || !UUID.test(deviceId)) return json(400, { message: "Choose a device." });

  const call = (path: string, authorization: string, init: RequestInit = {}) => fetch(url + path, {
    ...init,
    headers: { apikey: serverKey, authorization: "Bearer " + authorization, "content-type": "application/json" },
    signal: AbortSignal.timeout(7_000),
  });
  try {
    // Supabase checks the admin's own sign-in; the database checks the role again.
    const signedIn = await call("/auth/v1/user", token);
    if (!signedIn.ok) return json(401, { message: "Sign in again." });
    const user = await signedIn.json() as { id?: unknown };
    const isAdmin = await call("/rest/v1/rpc/is_admin", token, { method: "POST", body: "{}" });
    if (typeof user.id !== "string" || !isAdmin.ok || await isAdmin.json() !== true) return json(403, { message: "Admin access required." });

    const found = await call("/rest/v1/gps_devices?select=device_code&id=eq." + deviceId, serverKey);
    const [device] = found.ok ? await found.json() as { device_code: string }[] : [];
    if (!device) return json(404, { message: "Device not found." });

    const keyId = "k" + Date.now().toString(36) + randomBytes(4).toString("hex");
    const secret = randomBytes(32).toString("base64url");
    const saved = await call("/rest/v1/rpc/server_issue_gps_device_key_v1", serverKey, {
      method: "POST",
      body: JSON.stringify({
        p_device_id: deviceId,
        p_credential_key_id: keyId,
        p_verification_hash: deriveCredentialVerificationHashV1(pepper, device.device_code, keyId, secret),
        p_actor_id: user.id,
      }),
    });
    if (!saved.ok) {
      const problem = await saved.json().catch(() => ({})) as { code?: unknown; message?: unknown };
      // These come from the checks in the database function and are written for the admin.
      const known = ["22023", "55000", "P0002"].includes(String(problem.code)) && typeof problem.message === "string";
      return json(known ? 409 : 503, { message: known ? problem.message as string : "The key could not be made. Try again." });
    }
    const encode = (value: string) => Buffer.from(value).toString("base64url");
    return json(201, { key: "kt1." + encode(device.device_code) + "." + encode(keyId) + "." + secret });
  } catch {
    return json(503, { message: "The key could not be made. Try again." });
  }
}

export const config = { path: "/api/admin/device-key" };
