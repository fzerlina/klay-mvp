import { useState, useMemo, useRef } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  useCustomers, AR_ACCOUNTS, arAcctLabel,
  CUSTOMER_APPROVAL_TRIGGER_FIELDS, CUSTOMER_APPROVAL_TRIGGER_LABEL,
} from "../state/CustomersContext";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useModuleSettings } from "../state/ModuleSettingsContext";
import { initials } from "../lib/format";
import {
  MdFormPage, MdCard, MdGrid, MdField, MdAffixInput, MdToggle, MdRadioCards, MdActionBar,
  MdBanner, MdModal, MdRowBox, MdHelp, MdIcon, MdEmpty,
} from "../components/MasterData";
import "./customer-create.css";

// ── Create / Edit Customer — production match (Figma "Master Data" › Create
// Customer, 5659:426637, and the Edit frames on the Customer Detail page,
// 12 Dec 2026). One page, section cards: Identity · Contact · Payment & Tax ·
// Attachment · Internal Note · Relationship Tier, sticky Cancel / Save as a
// Draft / Submit for Approval. /customers/new creates; /customers/:id/edit (or ?edit=<id>)
// edits (no separate route).
// Editing an approved customer: a change to any approval-gated field
// (CUSTOMER_APPROVAL_TRIGGER_FIELDS) → "Submit for Approval" and the customer
// goes back to Pending; anything else → "Save Changes" (production popup).
// Kept from the prototype: NPWP / name duplicate check, PPh 21 rate for an
// individual, the reason note for a non-Standard tier, the create capability gate.

const ENTITY_OPTIONS = [
  { v: "perusahaan", label: "Company (CV/PT/UD)" },
  { v: "individu", label: "Individual" },
];
const PARTY_OPTIONS = [
  { v: "third_party", label: "Third Party" },
  { v: "related_party", label: "Related Party" },
];
const CURRENCY_OPTIONS = ["IDR", "USD", "SGD", "EUR", "JPY"];
// Withholding: a Company picks the type and the rate resolves from NPWP; an
// Individual is always PPh 21 at a rate set on the record.
const WHT_COMPANY = [
  { v: "none", label: "No Withholding" },
  { v: "pph23", label: "PPh 23" },
  { v: "pph42", label: "PPh 4(2)" },
];
function rateFor(pph, hasNpwp) {
  if (pph === "pph23") return hasNpwp ? "2%" : "4%";
  if (pph === "pph42") return hasNpwp ? "10%" : "20%";
  return null;
}
const TIER_OPTIONS = [
  { value: "strategic", title: "Strategic", desc: "A key customer you value highly, with high revenue or a close ongoing relationship." },
  { value: "standard", title: "Standard", desc: "The default for most customers, with a normal working relationship and no special handling." },
  { value: "at_risk", title: "In Dispute", desc: "A customer that needs closer watching due to overdue payments or billing disputes." },
];
const TIER_HELP = "A quick signal for how much attention a customer needs, from Strategic down to In Dispute.";

function digitsOnly(s) { return (s || "").replace(/\D/g, ""); }
function fmtThousands(v) { const n = digitsOnly(v); return n ? Number(n).toLocaleString("id-ID") : ""; }
// Phones are stored "+62 …"; the input shows the part after the country code.
function localPart(p) { return String(p || "").replace(/^\+?62[\s-]?/, ""); }
function withCc(p) { const s = String(p || "").trim(); return s ? `+62 ${s}` : ""; }
function blankPerson() { return { name: "", title: "", email: "", phone: "", waSame: false }; }

// Snapshot of the form from a customer record (edit) or blank (create).
function formFrom(c, defaultTerm) {
  if (!c) {
    return {
      code: "", legalName: "", type: "", partyType: "third_party", npwp: "", address: "", shippingAddress: "",
      companyEmail: "", companyPhone: "", companyMobile: "", companyMobileWa: false, contacts: [],
      top: defaultTerm, currency: "IDR", creditLimit: "", pph: "none", pph21Rate: "5",
      accts: [DEFAULT_ACCOUNTS.ar], freeTradeZone: false, attachments: [], notes: "",
      tier: "standard", tierNote: "",
    };
  }
  // Default AR account leads the list (production: the first account is the default).
  const accts = [c.defaultAcct, ...(c.accts || []).filter((a) => a !== c.defaultAcct)].filter(Boolean);
  return {
    code: c.code || "", legalName: c.legalName || c.name || "", type: c.type || "perusahaan", partyType: c.partyType || "third_party",
    npwp: c.npwp || "", address: c.address || "", shippingAddress: c.shippingAddress || "",
    companyEmail: c.companyEmail || "", companyPhone: localPart(c.companyPhone), companyMobile: localPart(c.companyMobile), companyMobileWa: !!c.companyMobileWa,
    contacts: (c.contacts || []).map((p) => ({ ...p, title: p.title === "—" ? "" : (p.title || ""), phone: localPart(p.phone), waSame: !!p.waSame })),
    top: c.top || defaultTerm, currency: c.currency || "IDR", creditLimit: c.creditLimit ? String(c.creditLimit) : "",
    pph: c.pph || (c.type === "individu" ? "pph21" : "none"), pph21Rate: c.pph21Rate != null ? String(c.pph21Rate) : "5",
    accts: accts.length ? accts : [DEFAULT_ACCOUNTS.ar], freeTradeZone: !!c.freeTradeZone, attachments: c.attachments || [],
    notes: c.notes || "", tier: c.relationship_tier || "standard", tierNote: c.relationship_tier_note || "",
  };
}

function Flag() { return <span className="cu-flag" aria-hidden="true" />; }

function PhoneInput({ value, onChange, placeholder, id }) {
  return (
    <div className="md-affix cu-phone">
      <span className="md-affix-pre"><Flag /> +62</span>
      <input id={id} type="tel" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d\s-]/g, ""))} placeholder={placeholder} />
    </div>
  );
}

export default function CustomerCreatePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { id: routeId } = useParams();
  const editId = routeId || params.get("edit");
  const { customers, customerById, addCustomer, updateCustomer, submitCustomer } = useCustomers();
  const { user, hasCapability, hasLevel } = useCurrentUser();
  const { paymentTerms, defaultTerm } = useModuleSettings();
  const existing = editId ? customerById(editId) : null;
  const isEdit = !!existing;
  const isDraftRecord = !existing || existing.status === "draft";

  // Capabilities (roles.js): create = ar.customer.create (AR Staff); editing an
  // existing record = ar transact / ar.customer.edit. Tier = ar.customer.edit.
  const canCreateCustomer = hasCapability("ar.customer.create");
  const canEdit = hasLevel("ar", "transact") || hasCapability("ar.customer.edit");
  const canClassify = hasCapability("ar.customer.edit");
  const allowed = isEdit ? canEdit : canCreateCustomer;

  const [initial] = useState(() => formFrom(existing, defaultTerm));
  const [f, setF] = useState(initial);
  const set = (patch) => setF((prev) => ({ ...prev, ...patch }));
  const [tried, setTried] = useState(false);
  const [dedupDismissed, setDedupDismissed] = useState(false);
  const [confirm, setConfirm] = useState(null); // "save" | "approval"
  const fileKind = useRef("company_profile");
  const fileInput = useRef(null);

  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2200);
  }

  const TERM_OPTIONS = paymentTerms.filter((t) => t.customers);
  const termOpts = TERM_OPTIONS.some((t) => t.code === f.top) ? TERM_OPTIONS : [...TERM_OPTIONS, { code: f.top, days: parseInt(digitsOnly(f.top), 10) || 0 }];
  // The default AR account leads, even if Settings points it outside Trade Receivables.
  const arCodes = [...new Set([DEFAULT_ACCOUNTS.ar, ...AR_ACCOUNTS.map((a) => a.code), ...f.accts])];

  const isCompany = f.type !== "individu";
  const effectivePph = f.type === "individu" ? "pph21" : (f.pph === "pph21" ? "none" : f.pph);
  const hasNpwp = digitsOnly(f.npwp).length >= 6;
  const pphRate = rateFor(effectivePph, hasNpwp);

  // ── Duplicate check (NPWP exact, else a name match) — excludes this record ──
  const others = useMemo(() => customers.filter((c) => c.id !== editId), [customers, editId]);
  const npwpMatch = useMemo(() => {
    const d = digitsOnly(f.npwp);
    if (d.length < 6) return null;
    return others.find((c) => c.npwp && digitsOnly(c.npwp) === d) || null;
  }, [f.npwp, others]);
  const nameMatch = useMemo(() => {
    const n = f.legalName.trim().toLowerCase();
    if (isEdit || hasNpwp || n.length < 6) return null;
    return others.find((c) => (c.legalName || c.name || "").toLowerCase() === n || (c.name || "").toLowerCase().includes(n)) || null;
  }, [f.legalName, hasNpwp, others, isEdit]);
  const showDedup = !!npwpMatch || (!dedupDismissed && !!nameMatch);

  // ── Validation ──────────────────────────────────────────────────────────
  const personErr = f.contacts.some((p) => !p.name.trim() && (p.email || p.phone || p.title));
  const errors = {
    legalName: !f.legalName.trim() && "Legal name is required",
    type: !f.type && "Select an entity type",
    address: !f.address.trim() && "Billing address is required",
    top: !f.top && "Terms are required",
    accts: !f.accts.length && "Pick at least one receivable account",
    pph21Rate: f.type === "individu" && !(parseFloat(f.pph21Rate) > 0) && "Enter the PPh 21 rate",
    tierNote: f.tier !== "standard" && canClassify && !f.tierNote.trim() && "Add a reason for this tier",
    npwp: npwpMatch && "This NPWP already belongs to another customer",
    contacts: personErr && "Each contact person needs a name",
  };
  const firstError = Object.values(errors).find(Boolean);
  const err = (k) => (tried ? errors[k] || null : null);

  // ── Build the record / patch ────────────────────────────────────────────
  function buildFields(form = f) {
    const ff = form;
    const pph = ff.type === "individu" ? "pph21" : (ff.pph === "pph21" ? "none" : ff.pph);
    const legal = ff.legalName.trim();
    return {
      code: ff.code.trim() || existing?.code || "",
      name: legal,
      legalName: legal,
      type: ff.type || "perusahaan",
      partyType: ff.partyType,
      npwp: ff.npwp.trim(),
      address: ff.address.trim(),
      // Empty = ships to the billing address (CustomersContext.shipToAddress).
      shippingAddress: ff.shippingAddress.trim() === ff.address.trim() ? "" : ff.shippingAddress.trim(),
      companyEmail: ff.companyEmail.trim(),
      companyPhone: withCc(ff.companyPhone),
      companyMobile: withCc(ff.companyMobile),
      companyMobileWa: !!ff.companyMobile.trim() && ff.companyMobileWa,
      // A new contact list keeps the first person as primary (Invoices read contacts[0]).
      contacts: ff.contacts.filter((p) => p.name.trim()).map((p, i) => ({
        name: p.name.trim(), title: p.title.trim(), email: p.email.trim(), emailFin: p.emailFin || "",
        phone: withCc(p.phone), waSame: !!p.waSame, primary: i === 0,
      })),
      top: ff.top,
      currency: ff.currency,
      creditLimit: parseInt(digitsOnly(ff.creditLimit), 10) || 0,
      pph,
      pph21Rate: ff.type === "individu" ? (parseFloat(ff.pph21Rate) || 0) : null,
      accts: ff.accts,
      defaultAcct: ff.accts[0],
      freeTradeZone: ff.freeTradeZone,
      attachments: ff.attachments,
      notes: ff.notes.trim(),
      relationship_tier: ff.tier,
      relationship_tier_note: ff.tier !== "standard" ? ff.tierNote.trim() : "",
    };
  }

  // Edit: which fields actually changed, and which of those need approval.
  // Compared against the form as it opened (not the raw record), so seed
  // quirks — an empty legalName, "—" titles — don't count as edits.
  const editDiff = useMemo(() => {
    if (!existing) return { changed: [], gated: [] };
    const base = buildFields(initial);
    const next = buildFields();
    const changed = Object.keys(next).filter((k) => JSON.stringify(base[k] ?? null) !== JSON.stringify(next[k] ?? null));
    return { changed, gated: changed.filter((k) => CUSTOMER_APPROVAL_TRIGGER_FIELDS.includes(k)) };
  }, [f, existing]); // eslint-disable-line react-hooks/exhaustive-deps

  const meta = { actor: user?.name };

  function create(submit) {
    setTried(true);
    if (submit ? firstError : (errors.legalName || errors.npwp)) { showToast(submit ? firstError : (errors.legalName || errors.npwp)); return; }
    const fields = buildFields();
    const rec = addCustomer({ ...fields, initials: initials(fields.name), source: "MANUAL", actor: user?.name });
    if (submit) submitCustomer(rec.id, meta);
    showToast(submit ? "Customer submitted for approval" : "Saved as a draft");
    setTimeout(() => navigate(`/customers/${rec.id}`), 500);
  }

  function saveEdit(submit) {
    setTried(true);
    if (submit ? firstError : (errors.legalName || errors.npwp)) { showToast(submit ? firstError : (errors.legalName || errors.npwp)); return; }
    const next = buildFields();
    const patch = Object.fromEntries(editDiff.changed.map((k) => [k, next[k]]));
    if (editDiff.changed.length) updateCustomer(existing.id, patch, meta);
    if (submit && existing.status === "draft") submitCustomer(existing.id, meta);
    setConfirm(null);
    showToast(submit && existing.status === "draft" ? "Customer submitted for approval"
      : editDiff.gated.length ? "Changes submitted for approval" : "Changes saved");
    setTimeout(() => navigate(`/customers/${existing.id}`), 500);
  }

  function onPrimary() {
    if (!isEdit) { create(true); return; }
    if (isDraftRecord) { saveEdit(true); return; }
    setTried(true);
    if (firstError) { showToast(firstError); return; }
    setConfirm(editDiff.gated.length ? "approval" : "save");
  }

  // ── Attachments ──────────────────────────────────────────────────────────
  function pickFile(kind) { fileKind.current = kind; fileInput.current?.click(); }
  function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const size = file.size >= 1048576 ? `${Math.max(1, Math.round(file.size / 1048576))} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`;
    set({ attachments: [...f.attachments.filter((a) => !(a.kind === "company_profile" && fileKind.current === "company_profile")), { kind: fileKind.current, name: file.name, size }] });
  }

  const back = () => navigate(isEdit ? `/customers/${existing.id}` : "/customers");

  // ── No access / not found ───────────────────────────────────────────────
  if (editId && !existing) {
    return (
      <MdFormPage backLabel="Back to customers" onBack={() => navigate("/customers")} title="Edit Customer">
        <MdCard><MdEmpty icon="user" title="Customer not found" body="It may have been deleted, or the link is wrong." /></MdCard>
      </MdFormPage>
    );
  }
  if (!allowed) {
    return (
      <MdFormPage backLabel="Back to customers" onBack={() => navigate("/customers")} title={isEdit ? existing.legalName || existing.name : "Create New Customer"}>
        <MdCard>
          <MdEmpty icon="lock" title={isEdit ? "You don't have permission to edit customers" : "You don't have permission to create customers"}
            body={`This needs the ${isEdit ? "Edit Customers" : "Create Customers"} permission, which your account (${user?.name || "—"}) doesn't have. Approving customers is kept apart from creating them on purpose.`}
            action={<button type="button" className="md-btn outline" onClick={() => navigate("/customers")}>Back to customers</button>} />
        </MdCard>
      </MdFormPage>
    );
  }

  // ── Primary button label ────────────────────────────────────────────────
  const noChanges = isEdit && !editDiff.changed.length && !isDraftRecord;
  const primaryLabel = !isEdit || isDraftRecord || editDiff.gated.length ? "Submit for Approval" : "Save Changes";

  const actionBar = (
    <MdActionBar note={isEdit && !isDraftRecord && editDiff.gated.length > 0
      ? `Needs approval: ${editDiff.gated.map((k) => CUSTOMER_APPROVAL_TRIGGER_LABEL[k] || k).join(", ")}`
      : null}>
      <button type="button" className="md-btn danger lg" onClick={back}><MdIcon name="x" /> Cancel</button>
      {isDraftRecord && (
        <button type="button" className="md-btn outline lg" onClick={() => (isEdit ? saveEdit(false) : create(false))}><MdIcon name="save" /> Save as a Draft</button>
      )}
      <button type="button" className="md-btn primary lg" disabled={noChanges} onClick={onPrimary}>
        <MdIcon name={primaryLabel === "Save Changes" ? "check" : "send"} /> {primaryLabel}
      </button>
    </MdActionBar>
  );

  return (
    <>
      <MdFormPage
        backLabel="Back to customers"
        onBack={back}
        title={isEdit ? (existing.legalName || existing.name) : "Create New Customer"}
        actionBar={actionBar}
      >
        {/* ── Identity ── */}
        <MdCard title="Identity">
          <MdGrid>
            <MdField label="Customer Code" optional hint="Leave blank to auto-generate" htmlFor="cu-code">
              <input id="cu-code" className="md-input mono" value={f.code} onChange={(e) => set({ code: e.target.value })} placeholder="C-000" />
            </MdField>
            <MdField label="Legal Name" verified={isEdit} error={err("legalName")} htmlFor="cu-legal">
              <input id="cu-legal" className={`md-input${err("legalName") ? " invalid" : ""}`} value={f.legalName} onChange={(e) => { set({ legalName: e.target.value }); setDedupDismissed(false); }} placeholder="Input legal name" />
            </MdField>
            <MdField label="Entity Type" error={err("type")} htmlFor="cu-type">
              <select id="cu-type" className={`md-select${err("type") ? " invalid" : ""}`} value={f.type} onChange={(e) => set({ type: e.target.value })}>
                <option value="" disabled>Select type</option>
                {ENTITY_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
              </select>
            </MdField>
            <MdField label="Party Type" help="Related parties (affiliates, shareholders' companies) are disclosed separately in the financial statements." htmlFor="cu-party">
              <select id="cu-party" className="md-select" value={f.partyType} onChange={(e) => set({ partyType: e.target.value })}>
                {PARTY_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
              </select>
            </MdField>
            <MdField span label={f.type === "individu" ? "NIK / NPWP" : "NPWP"} verified={isEdit} optional={f.type === "individu"} error={err("npwp")} hint="Checked for duplicates as you type" htmlFor="cu-npwp">
              <input id="cu-npwp" className={`md-input mono${err("npwp") ? " invalid" : ""}`} value={f.npwp} onChange={(e) => { set({ npwp: e.target.value }); setDedupDismissed(false); }} placeholder="00.000.000.0-000.000" />
            </MdField>
            {showDedup && (
              <div className="md-span-all">
                <MdBanner
                  tone="warning"
                  icon="alert"
                  actions={(
                    <>
                      <button type="button" className="md-btn outline sm" onClick={() => navigate(`/customers/${(npwpMatch || nameMatch).id}`)}>Open existing</button>
                      {!npwpMatch && <button type="button" className="md-btn ghost sm" onClick={() => setDedupDismissed(true)}>Different customer</button>}
                    </>
                  )}
                >
                  {npwpMatch ? (
                    <><b>Possible duplicate — NPWP match.</b> {npwpMatch.legalName || npwpMatch.name} ({npwpMatch.code}) already has this NPWP.</>
                  ) : (
                    <><b>Possible duplicate — name match.</b> The name is similar to {nameMatch.legalName || nameMatch.name} ({nameMatch.code}). No NPWP entered to confirm.</>
                  )}
                </MdBanner>
              </div>
            )}
            <MdField label="Billing Address" verified={isEdit} error={err("address")} counter={`${f.address.length}/1000`} htmlFor="cu-bill">
              <textarea id="cu-bill" className={`md-textarea${err("address") ? " invalid" : ""}`} maxLength={1000} value={f.address} onChange={(e) => set({ address: e.target.value })} placeholder="Input address (example: Jl. Sudirman No.123, Jakarta Selatan 12190)" />
            </MdField>
            <MdField label="Shipping Address" verified={isEdit} hint="Leave blank to ship to the billing address" counter={`${f.shippingAddress.length}/1000`} htmlFor="cu-ship">
              <textarea id="cu-ship" className="md-textarea" maxLength={1000} value={f.shippingAddress} onChange={(e) => set({ shippingAddress: e.target.value })} placeholder="Input address (example: Jl. Sudirman No.123, Jakarta Selatan 12190)" />
            </MdField>
          </MdGrid>
        </MdCard>

        {/* ── Contact ── */}
        <MdCard title="Contact">
          <MdGrid cols={3}>
            <MdField label="Company Email" optional htmlFor="cu-cemail">
              <input id="cu-cemail" type="email" className="md-input" value={f.companyEmail} onChange={(e) => set({ companyEmail: e.target.value })} placeholder="Input email (e.g. finance@customer.com)" />
            </MdField>
            <MdField label="Company Phone" optional htmlFor="cu-cphone">
              <PhoneInput id="cu-cphone" value={f.companyPhone} onChange={(v) => set({ companyPhone: v })} placeholder="e.g. 021 5550142" />
            </MdField>
            <MdField label="Company Mobile" optional htmlFor="cu-cmobile">
              <PhoneInput id="cu-cmobile" value={f.companyMobile} onChange={(v) => set({ companyMobile: v })} placeholder="812 3456 7890" />
              <label className="md-checkline">
                <input type="checkbox" className="md-check" checked={f.companyMobileWa} onChange={(e) => set({ companyMobileWa: e.target.checked })} />
                This number is also WhatsApp
              </label>
            </MdField>
          </MdGrid>

          {f.contacts.map((p, i) => {
            const upd = (patch) => set({ contacts: f.contacts.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            const nameErr = tried && !p.name.trim() && (p.email || p.phone || p.title);
            return (
              <div key={i} className="md-subbox cu-person">
                <div className="md-subbox-title">
                  Contact Person{i === 0 && f.contacts.length > 1 ? <span className="cu-primary">Primary</span> : null}
                  <button type="button" className="md-x cu-person-x" aria-label="Remove contact person" onClick={() => set({ contacts: f.contacts.filter((_, j) => j !== i) })}><MdIcon name="trash" /></button>
                </div>
                <MdGrid>
                  <MdField label="Contact Name" error={nameErr ? "Contact name is required" : null}>
                    <input className={`md-input${nameErr ? " invalid" : ""}`} value={p.name} onChange={(e) => upd({ name: e.target.value })} placeholder="Input name" />
                  </MdField>
                  <MdField label="Role" optional>
                    <input className="md-input" value={p.title} onChange={(e) => upd({ title: e.target.value })} placeholder="e.g. Finance Staff" />
                  </MdField>
                  <MdField label="Email" optional>
                    <input type="email" className="md-input" value={p.email} onChange={(e) => upd({ email: e.target.value })} placeholder="name@company.com" />
                  </MdField>
                  <MdField label="Mobile" optional>
                    <PhoneInput value={p.phone} onChange={(v) => upd({ phone: v })} placeholder="812 3456 7890" />
                    <label className="md-checkline">
                      <input type="checkbox" className="md-check" checked={p.waSame} onChange={(e) => upd({ waSame: e.target.checked })} />
                      This number is also WhatsApp
                    </label>
                  </MdField>
                </MdGrid>
              </div>
            );
          })}
          <button type="button" className="md-link cu-add" onClick={() => set({ contacts: [...f.contacts, blankPerson()] })}><MdIcon name="plus" size="sm" /> Add contact person</button>
        </MdCard>

        {/* ── Payment & Tax ── */}
        <MdCard title="Payment & Tax">
          <MdGrid>
            <MdField label="Terms" verified={isEdit} error={err("top")} hint="Terms are set up in Settings › Receivables" htmlFor="cu-terms">
              <div className="md-affix cu-select-affix">
                <select id="cu-terms" value={f.top} onChange={(e) => set({ top: e.target.value })}>
                  {termOpts.map((t) => <option key={t.code} value={t.code}>{t.days === 0 ? `0 (${t.code})` : t.days}</option>)}
                </select>
                <span className="md-affix-suf">Days</span>
              </div>
            </MdField>
            <MdField label="Currency" htmlFor="cu-ccy">
              <select id="cu-ccy" className="md-select" value={f.currency} onChange={(e) => set({ currency: e.target.value })}>
                {CURRENCY_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </MdField>
            <MdField label="Credit Limit" verified={isEdit} hint="Leave blank for no limit" htmlFor="cu-limit">
              <MdAffixInput id="cu-limit" prefix="IDR" inputMode="numeric" value={fmtThousands(f.creditLimit)} onChange={(e) => set({ creditLimit: digitsOnly(e.target.value) })} placeholder="000" />
            </MdField>
            <MdField label="Withholding (PPh)" verified={isEdit}
              hint={f.type === "individu" ? "Individuals are always PPh 21." : pphRate ? `Rate ${pphRate} — from ${hasNpwp ? "the NPWP on file" : "no NPWP (higher rate)"}.` : null}
              htmlFor="cu-wht">
              {f.type === "individu" ? (
                <select id="cu-wht" className="md-select" value="pph21" disabled><option value="pph21">PPh 21</option></select>
              ) : (
                <select id="cu-wht" className="md-select" value={effectivePph} onChange={(e) => set({ pph: e.target.value })}>
                  {WHT_COMPANY.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
                </select>
              )}
            </MdField>
            <MdField label="Receivable Account" verified={isEdit} error={err("accts")}
              hint={f.accts.length > 1 ? "The first account is the default an invoice opens on." : null}>
              {f.accts.map((a, i) => (
                <div key={`${a}-${i}`} className="md-inline-row">
                  <select className="md-select" aria-label={`Receivable account ${i + 1}`} value={a}
                    onChange={(e) => set({ accts: f.accts.map((x, j) => (j === i ? e.target.value : x)) })}>
                    {arCodes.filter((code) => code === a || !f.accts.includes(code)).map((code) => (
                      <option key={code} value={code}>{arAcctLabel(code)}</option>
                    ))}
                  </select>
                  {f.accts.length > 1 && (i === 0
                    ? <span className="cu-default">Default</span>
                    : <button type="button" className="md-x" aria-label="Remove account" onClick={() => set({ accts: f.accts.filter((_, j) => j !== i) })}><MdIcon name="x" /></button>)}
                </div>
              ))}
              {arCodes.some((code) => !f.accts.includes(code)) && (
                <button type="button" className="md-link" onClick={() => set({ accts: [...f.accts, arCodes.find((code) => !f.accts.includes(code))] })}>
                  <MdIcon name="plus" size="sm" /> Add another Receivable Account
                </button>
              )}
            </MdField>
            <div className="md-field">
              <MdField label="Free Trade Zone">
                <MdToggle checked={f.freeTradeZone} onChange={(v) => set({ freeTradeZone: v })} label="This customer is in a Free Trade Zone" />
              </MdField>
              {f.type === "individu" && (
                <MdField label="PPh 21 Rate" verified={isEdit} error={err("pph21Rate")} htmlFor="cu-pph21">
                  <MdAffixInput id="cu-pph21" suffix="%" inputMode="decimal" value={f.pph21Rate} onChange={(e) => set({ pph21Rate: e.target.value.replace(/[^\d.]/g, "") })} />
                </MdField>
              )}
            </div>
          </MdGrid>
        </MdCard>

        {/* ── Attachment ── */}
        <MdCard title="Attachment">
          {f.attachments.length > 0 && (
            <div className="cu-attach-list">
              {f.attachments.map((a, i) => (
                <MdRowBox key={`${a.name}-${i}`} icon="file" side={(
                  <button type="button" className="md-x" aria-label={`Remove ${a.name}`} onClick={() => set({ attachments: f.attachments.filter((_, j) => j !== i) })}><MdIcon name="x" /></button>
                )}>
                  <span className="muted">{a.kind === "company_profile" ? "Company Profile" : "Others"}</span>
                  <span className="sep" />
                  <span>{a.name}</span>{a.size && <span className="md-file-size">• {a.size}</span>}
                </MdRowBox>
              ))}
            </div>
          )}
          <div className="cu-attach-btns">
            <button type="button" className="md-attach-add" onClick={() => pickFile("company_profile")}><MdIcon name="arrowUp" size="sm" /> Company Profile</button>
            <button type="button" className="md-attach-add" onClick={() => pickFile("other")}><MdIcon name="arrowUp" size="sm" /> Others</button>
          </div>
          <input ref={fileInput} type="file" hidden onChange={onFile} accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx" />
        </MdCard>

        {/* ── Internal Note ── */}
        <MdCard title="Internal Note">
          <MdField counter={`${f.notes.length}/1000`}>
            <textarea className="md-textarea" aria-label="Internal note" maxLength={1000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Put a note…" />
          </MdField>
        </MdCard>

        {/* ── Relationship Tier ── */}
        {canClassify && (
          <MdCard title="Relationship Tier" titleExtra={<MdHelp text={TIER_HELP} />}>
            <MdRadioCards options={TIER_OPTIONS} value={f.tier} onChange={(v) => set({ tier: v })} />
            {f.tier !== "standard" && (
              <div className="cu-tier-note">
                <MdField label="Reason for this tier" error={err("tierNote")} counter={`${f.tierNote.length}/200`}>
                  <textarea className={`md-textarea${err("tierNote") ? " invalid" : ""}`} maxLength={200} value={f.tierNote} onChange={(e) => set({ tierNote: e.target.value })} placeholder="e.g. anchor account, repeated late payment" />
                </MdField>
              </div>
            )}
          </MdCard>
        )}
        {tried && errors.contacts && <MdBanner tone="danger" icon="alert">{errors.contacts}</MdBanner>}
      </MdFormPage>

      {confirm === "save" && (
        <MdModal title="Save changes to this customer?" onClose={() => setConfirm(null)} actions={(
          <>
            <button type="button" className="md-btn outline" onClick={() => setConfirm(null)}>Cancel</button>
            <button type="button" className="md-btn primary" onClick={() => saveEdit(false)}>Save Changes</button>
          </>
        )}>
          <p>Your changes will apply to future invoices for this customer. Invoices already posted won't be affected.</p>
        </MdModal>
      )}
      {confirm === "approval" && (
        <MdModal title="Submit these changes for approval?" onClose={() => setConfirm(null)} actions={(
          <>
            <button type="button" className="md-btn outline" onClick={() => setConfirm(null)}>Cancel</button>
            <button type="button" className="md-btn primary" onClick={() => saveEdit(false)}><MdIcon name="send" /> Submit for Approval</button>
          </>
        )}>
          <p>
            {editDiff.gated.map((k) => CUSTOMER_APPROVAL_TRIGGER_LABEL[k] || k).join(", ")} {editDiff.gated.length === 1 ? "needs" : "need"} approval.
            The customer stays usable for new invoices, but its invoices can't post until an approver signs the change off.
          </p>
        </MdModal>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </>
  );
}
