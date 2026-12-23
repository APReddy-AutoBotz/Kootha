import { useEffect, useState } from "react";
import { callAdminRpc, errorText, readAdminRows } from "./admin-rpc";
import type { AdminConnection } from "./admin-rpc";

type Device = { id: string; device_code: string; updated_at?: string | null; status: string; installation_state: string | null; adapter_type: string | null; last_heartbeat_at: string | null };

/** Everything a new GPS device needs before Kootha accepts it, in one button. */
export function DeviceConnectPanel({ connection, device, linkedVehicle, hasKey, vehicles, onChanged }: {
  connection: AdminConnection; device: Device; linkedVehicle: string | null; hasKey: boolean;
  vehicles: { id: string; vehicle_number: string }[]; onChanged: () => Promise<void>;
}) {
  const [vehicleId, setVehicleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [line, setLine] = useState("");
  const [copied, setCopied] = useState(false);
  const [imei, setImei] = useState<string | null | undefined>(undefined);

  // The device list shows only the last digits, so read the full number here.
  useEffect(() => {
    let current = true;
    readAdminRows<{ imei: string | null }>(connection, "gps_devices?select=imei&id=eq." + device.id)
      .then(([row]) => { if (current) setImei(row?.imei ?? null); })
      .catch((readError) => { if (current) setError(errorText(readError, "Could not read the device.")); });
    return () => { current = false; };
  }, [device.id, device.updated_at, connection.url, connection.accessToken]);

  const blocked = device.adapter_type !== "generic_http" ? "Edit the device and set the connection to Kootha gateway."
    : !/^\d{15}$/.test(imei ?? "") ? "Edit the device and add its 15-digit IMEI. It is printed on the label."
    : !/^[A-Za-z0-9_-]+$/.test(device.device_code) ? "The device code can use only letters, numbers, dash and underscore."
    : !["pending_setup", "active"].includes(device.status) ? "This device is not in use. Change its status under Admin actions first." : "";

  async function connect() {
    if (hasKey && !window.confirm("The key this device uses now will stop working. Make a new key?")) return;
    setBusy(true);
    setError("");
    setLine("");
    setCopied(false);
    try {
      // Each step is skipped when it is already done, so a failed try can be repeated.
      if (!linkedVehicle) await callAdminRpc(connection, "admin_link_gps_device_vehicle", { p_device_id: device.id, p_vehicle_id: vehicleId });
      if (!linkedVehicle || device.installation_state !== "installed") await callAdminRpc(connection, "admin_record_gps_device_event", { p_device_id: device.id, p_event_type: "installed" });
      if (!linkedVehicle || device.status !== "active") await callAdminRpc(connection, "admin_change_gps_device_status", { p_device_id: device.id, p_status: "active" });
      const response = await fetch("/api/admin/device-key", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + connection.accessToken },
        body: JSON.stringify({ deviceId: device.id })
      });
      const answer = await response.json().catch(() => ({})) as { key?: string; message?: string };
      if (!response.ok || !answer.key) throw new Error(answer.message || "The key could not be made. Try again.");
      setLine('"' + imei + '": "' + answer.key + '"');
    } catch (connectError) {
      setError(errorText(connectError, "The device could not be connected. Try again."));
    } finally {
      await onChanged().catch(() => undefined);
      setBusy(false);
    }
  }

  return (
    <section className="form-section" aria-labelledby="device-connect-title">
      <h3 id="device-connect-title">Connect this device</h3>
      {imei === undefined ? <p role="status">Loading...</p> : blocked ? <p className="quiet-note">{blocked}</p> : <>
        <p>{hasKey
          ? device.last_heartbeat_at ? "Connected. Last heard from " + new Date(device.last_heartbeat_at).toLocaleString() + "." : "The key is made. Kootha has not heard from the device yet."
          : "This links the device to its vehicle, marks it as fitted and makes its secret key."}</p>
        {!linkedVehicle && <label>Vehicle it is fitted in<select value={vehicleId} onChange={(event) => setVehicleId(event.target.value)}><option value="">Choose the vehicle</option>{vehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicle.vehicle_number}</option>)}</select></label>}
        <div className="admin-action-row"><button className={hasKey ? "secondary-button" : "primary-button"} type="button" disabled={busy || (!linkedVehicle && !vehicleId)} onClick={() => void connect()}>{busy ? "Connecting..." : hasKey ? "Make a new key" : "Connect device"}</button></div>
      </>}
      {error && <p className="form-alert" role="alert">{error}</p>}
      {line && <div className="device-key" role="status">
        <p><strong>Copy this line now. It is shown only once.</strong> On the GPS server run <code>sudo kootha-add-device</code> and paste it there. Do not send it by message or email.</p>
        <code>{line}</code>
        <div className="admin-action-row"><button className="secondary-button" type="button" onClick={() => void navigator.clipboard.writeText(line).then(() => setCopied(true)).catch(() => setError("Could not copy. Select the line and copy it by hand."))}>{copied ? "Copied" : "Copy"}</button></div>
      </div>}
    </section>
  );
}
