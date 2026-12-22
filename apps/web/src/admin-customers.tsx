import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Phone, Plus } from "lucide-react";
import { buildWhatsAppShareUrl, formatIndiaDate } from "@kootha/shared";
import type { EnquiryPrefill } from "./admin-enquiry";
import { callAdminRpc, errorText, readAdminRows } from "./admin-rpc";
import type { AdminConnection } from "./admin-rpc";

type Customer = {
  id: string; name: string; business_name: string | null; phone: string; city: string | null;
  address: string | null; notes: string | null; created_at: string;
};
type Work = {
  id: string; customer_id: string | null; title: string; start_date: string | null; number_of_days: number;
  closure_status: string; planning_status: string; payment_status: string; total_amount: number; paid_amount: number;
};

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

function workState(work: Work) {
  if (work.planning_status === "cancelled") return "Cancelled";
  if (work.closure_status === "closed") return "Closed";
  if (work.closure_status === "closed_with_issues") return "Closed with Issues";
  return "Open";
}

function unpaid(work: Work) {
  return work.planning_status === "cancelled" ? 0 : Math.max(0, Number(work.total_amount) - Number(work.paid_amount));
}

function CustomerForm({ connection, customer, onSaved }: { connection: AdminConnection; customer: Customer; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState({
    name: customer.name, businessName: customer.business_name ?? "", phone: customer.phone,
    city: customer.city ?? "", address: customer.address ?? "", notes: customer.notes ?? ""
  });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await callAdminRpc(connection, "admin_update_customer_v1", {
        p_customer_id: customer.id, p_name: form.name, p_business_name: form.businessName, p_phone: form.phone,
        p_city: form.city, p_address: form.address, p_notes: form.notes
      });
      await onSaved();
      setMessage({ text: "Customer saved.", failed: false });
    } catch (error) {
      setMessage({ text: errorText(error, "Could not save the customer."), failed: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form-section" onSubmit={save} aria-label="Customer details">
      <h3>Customer details</h3>
      <div className="form-grid">
        <label>Name<input required maxLength={80} value={form.name} onChange={(event) => set("name", event.target.value)} /></label>
        <label>Business or shop<input maxLength={120} value={form.businessName} onChange={(event) => set("businessName", event.target.value)} /></label>
        <label>Mobile number<input required inputMode="tel" maxLength={20} value={form.phone} onChange={(event) => set("phone", event.target.value)} /></label>
        <label>City or town<input maxLength={80} value={form.city} onChange={(event) => set("city", event.target.value)} /></label>
      </div>
      <label>Address<textarea maxLength={300} value={form.address} onChange={(event) => set("address", event.target.value)} /></label>
      <label>Notes for your team<textarea maxLength={1000} value={form.notes} onChange={(event) => set("notes", event.target.value)} /></label>
      <p className="form-help">Changes here apply to new work. Work already created keeps the details it was made with.</p>
      {message && <p className={message.failed ? "form-alert" : "form-status"} role={message.failed ? "alert" : "status"}>{message.text}</p>}
      <div className="admin-action-row"><button className="primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : "Save customer"}</button></div>
    </form>
  );
}

export function CustomersView({ connection, onOpenWork, onNewEnquiry }: {
  connection: AdminConnection;
  onOpenWork: (adWorkId: string) => void;
  onNewEnquiry: (prefill: EnquiryPrefill) => void;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [works, setWorks] = useState<Work[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setError("");
    try {
      const [customerRows, workRows] = await Promise.all([
        readAdminRows<Customer>(connection, "customers?select=id,name,business_name,phone,city,address,notes,created_at&order=name.asc"),
        readAdminRows<Work>(connection, "ad_works?select=id,customer_id,title,start_date,number_of_days,closure_status,planning_status,payment_status,total_amount,paid_amount&customer_id=not.is.null&order=start_date.desc.nullslast")
      ]);
      setCustomers(customerRows);
      setWorks(workRows);
      setSelectedId((current) => customerRows.some((customer) => customer.id === current) ? current : customerRows[0]?.id ?? "");
    } catch (loadError) {
      setError(errorText(loadError, "Could not load customers."));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, [connection.url, connection.accessToken]);

  const worksByCustomer = useMemo(() => {
    const grouped = new Map<string, Work[]>();
    for (const work of works) {
      if (work.customer_id) grouped.set(work.customer_id, [...(grouped.get(work.customer_id) ?? []), work]);
    }
    return grouped;
  }, [works]);
  const wanted = search.trim().toLowerCase();
  const shown = customers.filter((customer) => !wanted
    || [customer.name, customer.business_name, customer.phone, customer.city].some((value) => value?.toLowerCase().includes(wanted)));
  const selected = customers.find((customer) => customer.id === selectedId) ?? null;
  const selectedWorks = selected ? worksByCustomer.get(selected.id) ?? [] : [];
  const due = selectedWorks.reduce((total, work) => total + unpaid(work), 0);

  return (
    <div className="admin-lead-layout m31-customers">
      {error && <p className="form-alert" role="alert">{error}</p>}
      <section className="lead-list-panel" aria-label="Customer list">
        <div className="panel-heading"><h2>Customers</h2><span>{shown.length} shown</span></div>
        <div className="admin-filter-grid"><label>Search<input value={search} placeholder="Name, shop, mobile or town" onChange={(event) => setSearch(event.target.value)} /></label></div>
        <div className="lead-list">
          {shown.map((customer) => {
            const count = worksByCustomer.get(customer.id)?.length ?? 0;
            return (
              <button key={customer.id} type="button" className={customer.id === selectedId ? "m31-row is-selected" : "m31-row"} onClick={() => setSelectedId(customer.id)}>
                <span className="ad-work-row-main"><strong>{customer.business_name || customer.name}</strong><small>{customer.name} - {customer.phone}</small></span>
                <span className="ad-work-row-meta"><small>{customer.city || "Town not set"}</small><small>{count} job{count === 1 ? "" : "s"}</small></span>
              </button>
            );
          })}
          {!loading && shown.length === 0 && <p className="quiet-note">{customers.length ? "No customer matches this search." : "Customers appear here when you create Ad Work from an enquiry."}</p>}
        </div>
      </section>
      <section className="lead-detail-panel" aria-label="Customer">
        {!selected ? <p>Select a customer to see their details and past work.</p> : (
          <>
            <div className="panel-heading">
              <div><h2>{selected.business_name || selected.name}</h2><p>{selected.name} - {selected.phone}</p></div>
              {due > 0 && <span className="status-pill">{rupees.format(due)} to collect</span>}
            </div>
            <div className="admin-action-row">
              <button className="primary-button" type="button" onClick={() => onNewEnquiry({ customerName: selected.name, businessName: selected.business_name ?? "", mobileNumber: selected.phone, cityTown: selected.city ?? "" })}><Plus size={18} aria-hidden="true" /> New work for this customer</button>
              <a className="secondary-button" href={"tel:" + selected.phone.replace(/[^\d+]/g, "")}><Phone size={18} aria-hidden="true" /> Call</a>
              <a className="secondary-button" href={buildWhatsAppShareUrl(selected.phone, "")} target="_blank" rel="noreferrer">WhatsApp</a>
            </div>
            <section className="form-section" aria-label="Past work">
              <h3>Work for this customer</h3>
              <div className="lead-list">
                {selectedWorks.map((work) => (
                  <button key={work.id} type="button" className="m31-row" onClick={() => onOpenWork(work.id)}>
                    <span className="ad-work-row-main"><strong>{work.title}</strong><small>{formatIndiaDate(work.start_date) || "Date not set"} - {work.number_of_days} day{work.number_of_days === 1 ? "" : "s"}</small></span>
                    <span className="ad-work-row-meta"><small>{unpaid(work) > 0 ? rupees.format(unpaid(work)) + " to collect" : "Nothing due"}</small></span>
                    <span className="status-pill">{workState(work)}</span>
                    <span className="row-open">Open</span>
                  </button>
                ))}
                {selectedWorks.length === 0 && <p className="quiet-note">No work yet.</p>}
              </div>
            </section>
            <CustomerForm key={selected.id} connection={connection} customer={selected} onSaved={load} />
          </>
        )}
      </section>
    </div>
  );
}
