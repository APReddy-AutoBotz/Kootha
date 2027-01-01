import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Plus } from "lucide-react";
import { vehicleTypeLabels, vehicleTypeOptions } from "@kootha/shared";
import { callAdminRpc, errorText, readAdminRows } from "./admin-rpc";
import type { AdminConnection } from "./admin-rpc";

type Work = { id: string; execution_mode: "driver_app" | "admin_managed"; mobile_location_proof_required: boolean };

/** How this job's driver reports: with the app on his own phone, or by calling the team. */
export function DriverReportingPanel({ connection, work, onSaved }: { connection: AdminConnection; work: Work; onSaved: () => Promise<void> }) {
  const [usesApp, setUsesApp] = useState(work.execution_mode === "driver_app");
  const [phoneLocation, setPhoneLocation] = useState(work.mobile_location_proof_required);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setUsesApp(work.execution_mode === "driver_app");
    setPhoneLocation(work.mobile_location_proof_required);
  }, [work.id, work.execution_mode, work.mobile_location_proof_required]);

  const changed = usesApp !== (work.execution_mode === "driver_app") || (usesApp && phoneLocation !== work.mobile_location_proof_required);

  async function save() {
    setSaving(true);
    setMessage("");
    setError("");
    try {
      await callAdminRpc(connection, "admin_set_driver_reporting_v1", { p_ad_work_id: work.id, p_uses_app: usesApp, p_phone_location: usesApp && phoneLocation });
      await onSaved();
      setMessage(usesApp ? "Saved. Send the work to the driver to give him a Work Code." : "Saved. Your team starts and completes this work.");
    } catch (saveError) {
      setError(errorText(saveError, "Could not save this choice."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="form-section" aria-labelledby="driver-reporting-title">
      <h3 id="driver-reporting-title">Does the driver use a smartphone?</h3>
      <div className="delivery-method-grid">
        <label className={usesApp ? "delivery-method-card is-selected" : "delivery-method-card"}>
          <input type="radio" name="driver-reporting" checked={usesApp} onChange={() => setUsesApp(true)} />
          <span><strong>Yes, he uses the driver app</strong><small>He starts and ends the work himself. Photos are his choice.</small></span>
        </label>
        <label className={usesApp ? "delivery-method-card" : "delivery-method-card is-selected"}>
          <input type="radio" name="driver-reporting" checked={!usesApp} onChange={() => setUsesApp(false)} />
          <span><strong>No smartphone</strong><small>He calls you. Your team starts and completes the work here, and the GPS device in the vehicle records the way.</small></span>
        </label>
      </div>
      {usesApp && <label className="checkbox-row"><input type="checkbox" checked={phoneLocation} onChange={(event) => setPhoneLocation(event.target.checked)} /><span>Also save location from his phone. Use this when the vehicle has no GPS device.</span></label>}
      {error && <p className="form-alert" role="alert">{error}</p>}
      {message && !changed && <p className="form-status" role="status">{message}</p>}
      {changed && <div className="admin-action-row"><button className="primary-button" type="button" disabled={saving} onClick={() => void save()}>{saving ? "Saving..." : "Save this choice"}</button></div>}
    </section>
  );
}

/** Before a job without a phone starts: will anything record the way? */
export function VehicleDeviceNote({ connection, adWorkId }: { connection: AdminConnection; adWorkId: string }) {
  const [note, setNote] = useState<{ text: string; good: boolean } | null>(null);
  useEffect(() => {
    let current = true;
    async function load() {
      const [assignment] = await readAdminRows<{ vehicle_id: string | null }>(connection, "ad_work_assignments?select=vehicle_id&status=eq.ready_for_execution&ad_work_id=eq." + adWorkId);
      if (!assignment?.vehicle_id) return { good: false, text: "Choose the driver and vehicle first, in the step before this one." };
      const [link] = await readAdminRows<{ gps_device_id: string }>(connection, "gps_device_vehicle_links?select=gps_device_id&is_primary=eq.true&effective_until=is.null&vehicle_id=eq." + assignment.vehicle_id);
      if (!link) return { good: false, text: "This vehicle has no GPS device, so the way will not be recorded. You can still do the work." };
      const [device] = await readAdminRows<{ last_heartbeat_at: string | null }>(connection, "gps_devices?select=last_heartbeat_at&id=eq." + link.gps_device_id);
      if (!device?.last_heartbeat_at) return { good: false, text: "This vehicle has a GPS device, but Kootha has never heard from it. Check it before the work starts." };
      const minutes = Math.round((Date.now() - new Date(device.last_heartbeat_at).getTime()) / 60000);
      const heard = new Date(device.last_heartbeat_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
      return minutes <= 15
        ? { good: true, text: "The GPS device in this vehicle is working. It records the way while the work is running." }
        : { good: false, text: "The GPS device in this vehicle was last heard on " + heard + ". Ask the driver to switch the vehicle on, then look again." };
    }
    load().then((result) => { if (current) setNote(result); }).catch(() => { if (current) setNote({ good: false, text: "Could not check the GPS device. Open Live Map after the work starts." }); });
    return () => { current = false; };
  }, [connection.url, connection.accessToken, adWorkId]);
  return note && <p className={note.good ? "form-status" : "quiet-note"} role="status">{note.text}</p>;
}

/** For a driver who cannot send the request in the driver app himself. */
export function AddDriver({ connection, onAdded }: { connection: AdminConnection; onAdded: (id: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [hasVehicle, setHasVehicle] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const id = await callAdminRpc<string>(connection, "admin_add_driver_v1", {
        p_name: values.get("name"), p_phone: values.get("phone"), p_town: values.get("town"),
        p_vehicle_number: hasVehicle ? values.get("vehicleNumber") : null,
        p_vehicle_type: hasVehicle ? values.get("vehicleType") : null,
        p_has_speaker: hasVehicle && values.get("speaker") === "on"
      });
      await onAdded(id);
      setOpen(false);
    } catch (saveError) {
      setError(errorText(saveError, "Could not add the driver."));
    } finally {
      setSaving(false);
    }
  }

  if (!open) return <div className="admin-action-row"><button className="primary-button" type="button" onClick={() => setOpen(true)}><Plus size={18} aria-hidden="true" /> Add driver</button></div>;
  return (
    <form className="form-section m31-card" onSubmit={save} aria-label="Add driver">
      <h3>Add a driver</h3>
      <p>Use this when you know the driver and have checked his papers. He does not need a smartphone.</p>
      <div className="form-grid">
        <label>Name<input name="name" required maxLength={80} /></label>
        <label>Mobile number<input name="phone" required inputMode="tel" maxLength={18} /></label>
        <label>Town or village<input name="town" required maxLength={80} /></label>
      </div>
      <label className="checkbox-row"><input type="checkbox" checked={hasVehicle} onChange={(event) => setHasVehicle(event.target.checked)} /><span>He has a vehicle</span></label>
      {hasVehicle && <>
        <div className="form-grid">
          <label>Vehicle number<input name="vehicleNumber" required maxLength={20} /></label>
          <label>Vehicle type<select name="vehicleType" defaultValue="van">{vehicleTypeOptions.map((type) => <option key={type} value={type}>{vehicleTypeLabels[type]}</option>)}</select></label>
        </div>
        <label className="checkbox-row"><input type="checkbox" name="speaker" defaultChecked /><span>It has a loudspeaker</span></label>
      </>}
      {error && <p className="form-alert" role="alert">{error}</p>}
      <div className="admin-action-row">
        <button className="primary-button" type="submit" disabled={saving}>{saving ? "Adding..." : "Add driver"}</button>
        <button className="secondary-button" type="button" disabled={saving} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
