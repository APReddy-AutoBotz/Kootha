import { useState } from "react";
import type { FormEvent } from "react";
import { callAdminRpc, errorText } from "./admin-rpc";
import type { AdminConnection } from "./admin-rpc";

const emptyForm = {
  source: "phone_call", customerName: "", businessName: "", mobileNumber: "", cityTown: "", areasToCover: "",
  preferredDate: "", numberOfDays: "1", advertisementDetails: "", packageInterest: "not_sure", notes: "", consentToContact: false
};

export type EnquiryPrefill = Partial<Pick<typeof emptyForm, "customerName" | "businessName" | "mobileNumber" | "cityTown">>;

export function AddEnquiryForm({ connection, towns, prefill, onSaved, onCancel }: {
  connection: AdminConnection;
  towns: string[];
  prefill?: EnquiryPrefill;
  onSaved: (enquiryId: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  // The same reference is sent if Save is pressed again after a lost reply, so the enquiry is added once.
  const [requestId] = useState(() => crypto.randomUUID());
  const [form, setForm] = useState({ ...emptyForm, ...prefill });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof typeof emptyForm>(key: K, value: (typeof emptyForm)[K]) => setForm((current) => ({ ...current, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const id = await callAdminRpc<string>(connection, "admin_create_enquiry_v1", { p_request_id: requestId, p_enquiry: form });
      await onSaved(id);
    } catch (saveError) {
      setError(errorText(saveError, "Could not add the enquiry."));
      setSaving(false);
    }
  }

  return (
    <form className="form-section m31-card" onSubmit={save} aria-label="Add enquiry">
      <div className="panel-heading">
        <div>
          <h2>Add enquiry</h2>
          <p>For a customer who called, messaged or met you. You can create Ad Work from it straight away.</p>
        </div>
      </div>
      <div className="form-grid">
        <label>How did they contact you?
          <select value={form.source} onChange={(event) => set("source", event.target.value)}>
            <option value="phone_call">Phone call</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="admin">In person or other</option>
          </select>
        </label>
        <label>Customer name<input required maxLength={80} value={form.customerName} onChange={(event) => set("customerName", event.target.value)} /></label>
        <label>Business or shop name<input required maxLength={120} value={form.businessName} onChange={(event) => set("businessName", event.target.value)} /></label>
        <label>Mobile number<input required inputMode="tel" maxLength={20} value={form.mobileNumber} onChange={(event) => set("mobileNumber", event.target.value)} /></label>
        <label>City or town<input required maxLength={80} list="m31-enquiry-towns" value={form.cityTown} onChange={(event) => set("cityTown", event.target.value)} /></label>
        <label>Preferred date<input type="date" value={form.preferredDate} onChange={(event) => set("preferredDate", event.target.value)} /></label>
        <label>Number of days<input required type="number" min={1} max={60} value={form.numberOfDays} onChange={(event) => set("numberOfDays", event.target.value)} /></label>
        <label>Package
          <select value={form.packageInterest} onChange={(event) => set("packageInterest", event.target.value)}>
            <option value="not_sure">Not sure yet</option>
            <option value="basic">Basic</option>
            <option value="standard">Standard</option>
            <option value="premium">Premium</option>
          </select>
        </label>
      </div>
      <datalist id="m31-enquiry-towns">{towns.map((town) => <option key={town} value={town} />)}</datalist>
      <label>Areas to cover<textarea maxLength={500} value={form.areasToCover} onChange={(event) => set("areasToCover", event.target.value)} /></label>
      <label>Advertisement message<textarea maxLength={1000} value={form.advertisementDetails} onChange={(event) => set("advertisementDetails", event.target.value)} /></label>
      <label>Notes<textarea maxLength={600} value={form.notes} onChange={(event) => set("notes", event.target.value)} /></label>
      <label className="checkbox-row">
        <input type="checkbox" checked={form.consentToContact} onChange={(event) => set("consentToContact", event.target.checked)} />
        <span>The customer agreed that we may contact them about this enquiry.</span>
      </label>
      {error && <p className="form-alert" role="alert">{error}</p>}
      <div className="admin-action-row">
        <button className="primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : "Save enquiry"}</button>
        <button className="secondary-button" type="button" onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
}
