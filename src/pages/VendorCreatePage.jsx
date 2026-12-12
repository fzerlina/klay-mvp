import { useState, useMemo, useRef } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useVendors, APPROVAL_TRIGGER_FIELDS, APPROVAL_TRIGGER_LABEL, DEFAULT_COMPANY_BANK } from "../state/VendorsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useModuleSettings } from "../state/ModuleSettingsContext";
import { initials } from "../lib/format";
import { COA, COA_BY_CODE } from "../data/seed/coa";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { accountsForMethod } from "../data/seed/bankAccounts";
import { COMPANY } from "../data/seed/company";
import { normalizePph } from "../data/labels";
import {
  MdFormPage, MdCard, MdGrid, MdField, MdAffixInput, MdToggle, MdRadioCards, MdActionBar,
  MdBanner, MdDir, MdVerified, MdHelp, MdIcon, MdEmpty,
} from "../components/MasterData";
import "./vendor-create.css";

// ── Create / Edit Vendor (production Figma "Master Data" › Create Vendor and
// Edit Vendor, 12 Dec 2026) ────────────────────────────────────────────────
// One form for both: /vendors/new creates, ?edit=<id> (or a /vendors/:id/edit
// route, if added) edits. Cards Identity / Contact / Tax & Compliance / Payment
// / Bank Account / Attachment / Internal Note / Relationship Tier; the shield
// marks fields whose change needs approval (APPROVAL_TRIGGER_FIELDS).
//
// Create lands as a Draft (Save as Draft) or goes straight to Active, pending
// approval (Submit for Approval). Edit says "Submit for Approval" when a
// gated field changed and "Save Changes" when none did (production "Edit —
// field requiring approval" / "does not require approval").
//
// Permissions (roles.js): creating needs ap.vendor.create (AP Staff; the FM is
// excluded by SoD); editing needs ap.vendor.edit; the vendor bank (payee)
// needs ap.vendor.edit_bank; the company paying accounts stay with the
// approver (ap.vendor.approve), as on the old Detail page; the tier needs
// ap.vendor.edit.

const TYPE_OPTIONS = [
  { v: "company", label: "Company (CV/PT/UD)" },
  { v: "individual", label: "Individual" },
];
const PARTY_OPTIONS = [
  { v: "third", label: "Third Party" },
  { v: "related", label: "Related Party" },
];
// Withholding choices for a Company; the rate resolves from the NPWP.
// Individuals are always PPh 21, with the rate chosen per bill.
const WHT_COMPANY = [
  { v: "none", label: "No Withholding" },
  { v: "pph23", label: "PPh 23" },
  { v: "pph05_final", label: "PPh 0.5% Final" },
  { v: "pph42", label: "PPh 4(2)" },
];
function rateFor(pph, hasNpwp) {
  if (pph === "pph23") return hasNpwp ? "2%" : "4%";
  if (pph === "pph42") return hasNpwp ? "10%" : "20%";
  return null;
}
const CURRENCY_OPTIONS = ["IDR", "USD", "SGD", "EUR", "JPY"];
const TIER_OPTIONS = [
  { value: "strategic", title: "Strategic", desc: "A key vendor you rely on, with high volume, critical supply, or a close ongoing relationship." },
  { value: "standard", title: "Standard", desc: "The default for most vendors, with a normal working relationship and no special handling." },
  { value: "at_risk", title: "In Dispute", desc: "A vendor that needs closer watching due to billing disputes or compliance concerns." },
];

// Payables a vendor can be booked on: the chart's Trade Payables, default first.
const AP_ACCOUNTS = [...new Set([DEFAULT_ACCOUNTS.ap, ...COA.filter((a) => a.parent === "g-trade-payable" && a.is_active).map((a) => a.code)])];
// The company's own paying accounts (Settings → Bank Accounts), as stored on
// the vendor record (name / branch / acc / holder).
const BANK_SHORT = { MDR: "Mandiri", PERMATA: "Permata" };
const COMPANY_ACCOUNT_OPTIONS = accountsForMethod("bank").map((a) => ({
  name: BANK_SHORT[a.bank] || a.bank, branch: a.name, acc: a.number, holder: COMPANY.legalName,
}));

const digitsOnly = (s) => (s || "").replace(/\D/g, "");
const termNumber = (t) => { const n = parseInt(digitsOnly(t), 10); return Number.isNaN(n) ? "" : String(n); };
// "+62 812 3456 7890" ⇄ local digits after +62.
const mobileLocal = (m) => digitsOnly(m).replace(/^62/, "").replace(/^0/, "");
const mobileFull = (local) => (digitsOnly(local) ? `+62 ${digitsOnly(local)}` : "");

function formFrom(v, defaultTerm) {
  const bank = v?.banks?.[0] || {};
  const companyBanks = v?.company_banks?.length ? v.company_banks : [v?.company_bank || DEFAULT_COMPANY_BANK];
  return {
    code: v?.code || "",
    legal_name: v ? (v.legal_name || v.name || "") : "",
    type: v?.type === "individual" ? "individual" : "company",
    party_type: v?.party_type || "third",
    category: v?.category || "",
    address: v?.address || "",
    email: v?.email || "",
    phone: v?.phone || "",
    mobile: mobileLocal(v?.mobile),
    mobile_wa: !!v?.mobile_wa,
    hasContact: v ? !!(v.contact || v.contact_email || v.contact_mobile) : true,
    contact: v?.contact || "",
    contact_role: v?.contact_role || "",
    contact_email: v?.contact_email || "",
    contact_mobile: mobileLocal(v?.contact_mobile),
    contact_mobile_wa: !!v?.contact_mobile_wa,
    tax_id: v?.tax_id || "",
    pph: v ? normalizePph(v.pph) : "none",
    pkp: v ? v.pkp === "PKP" : true,
    terms: termNumber(v?.payment_terms || defaultTerm || "NET 30"),
    currency: v?.currency || "IDR",
    payable_accts: v?.payable_accts?.length ? [...v.payable_accts] : [DEFAULT_ACCOUNTS.ap],
    bank_name: bank.name || "",
    bank_branch: bank.branch || "",
    bank_code: bank.code || "",
    bank_acc: bank.acc || "",
    bank_holder: bank.holder || "",
    company_accs: companyBanks.map((b) => b.acc),
    company_pool: companyBanks,
    attachments: v?.attachments ? [...v.attachments] : [],
    notes: v?.notes || "",
    tier: v?.relationship_tier || "standard",
    tier_note: v?.relationship_tier_note || "",
  };
}

export default function VendorCreatePage() {
  const navigate = useNavigate();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const editId = params.id || searchParams.get("edit");
  const { vendors, vendorById, addVendor, submitVendor, updateVendor, setVendorTier } = useVendors();
  const { user, hasCapability } = useCurrentUser();
  const { defaultTerm, vendorCategories } = useModuleSettings();
  const vendor = editId ? vendorById(editId) : null;
  const isEdit = !!editId;

  const canCreateVendor = hasCapability("ap.vendor.create");
  const canEditVendor = hasCapability("ap.vendor.edit");
  // Entering the payee is open to staff: the vendor lands pending approval,
  // so the approval flow is the control, not a create-time gate.
  const canBank = hasCapability("ap.vendor.edit_bank");
  // Our own paying account has no approval flow, so it stays with the approver.
  const canCompanyBank = hasCapability("ap.vendor.approve");
  const canClassify = hasCapability("ap.vendor.edit");

  const initial = useMemo(() => formFrom(vendor, defaultTerm), [vendor?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [f, setF] = useState(initial);
  const set = (patch) => setF((prev) => ({ ...prev, ...patch }));
  const [tried, setTried] = useState(false);
  const [dedupDismissed, setDedupDismissed] = useState(false);
  const fileRef = useRef(null);
  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2200);
  }

  const isCompany = f.type !== "individual";
  const effectivePph = isCompany ? f.pph : "pph21";
  const hasNpwp = digitsOnly(f.tax_id).length >= 6;
  const pphRate = rateFor(effectivePph, hasNpwp);
  function changeType(next) {
    // PKP defaults from the entity type (Company issues Faktur Pajak); the
    // toggle can still override it. Individuals are always PPh 21.
    set({ type: next, pkp: next === "company", pph: next === "individual" ? "pph21" : (f.pph === "pph21" ? "none" : f.pph) });
  }

  // ── NPWP duplicate check as you type (Vendor Master PRD Zone 2) ──────────
  const npwpMatch = useMemo(() => {
    const d = digitsOnly(f.tax_id);
    if (d.length < 6) return null;
    return vendors.find((v) => v.id !== editId && v.tax_id && digitsOnly(v.tax_id) === d) || null;
  }, [f.tax_id, vendors, editId]);
  // Name-similarity fallback when no NPWP is entered (lower confidence).
  const nameMatch = useMemo(() => {
    const n = f.legal_name.trim().toLowerCase();
    if (hasNpwp || n.length < 6) return null;
    return vendors.find((v) => v.id !== editId && ((v.legal_name || v.name).toLowerCase().includes(n) || n.includes((v.legal_name || v.name).toLowerCase()))) || null;
  }, [f.legal_name, hasNpwp, vendors, editId]);
  const dupe = !dedupDismissed && (npwpMatch || nameMatch);

  // ── Build the record from the form ───────────────────────────────────────
  function recordFromForm() {
    const bank = f.bank_name.trim() || f.bank_acc.trim()
      ? [{ name: f.bank_name.trim(), branch: f.bank_branch.trim(), code: f.bank_code.trim(), acc: f.bank_acc.trim(), holder: f.bank_holder.trim(), isDefault: true }]
      : [];
    const pool = [...f.company_pool, ...COMPANY_ACCOUNT_OPTIONS];
    const companyBanks = f.company_accs.map((acc) => pool.find((b) => b.acc === acc)).filter(Boolean);
    return {
      legal_name: f.legal_name.trim(),
      type: f.type,
      party_type: f.party_type,
      category: f.category,
      address: f.address.trim(),
      email: f.email.trim(),
      phone: f.phone.trim(),
      mobile: mobileFull(f.mobile),
      mobile_wa: !!digitsOnly(f.mobile) && f.mobile_wa,
      contact: f.hasContact ? f.contact.trim() : "",
      contact_role: f.hasContact ? f.contact_role.trim() : "",
      contact_email: f.hasContact ? f.contact_email.trim() : "",
      contact_mobile: f.hasContact ? mobileFull(f.contact_mobile) : "",
      contact_mobile_wa: f.hasContact && !!digitsOnly(f.contact_mobile) && f.contact_mobile_wa,
      tax_id: f.tax_id.trim(),
      pkp: f.pkp ? "PKP" : "NON_PKP",
      pph: effectivePph,
      payment_terms: `NET ${parseInt(f.terms, 10) || 0}`,
      currency: f.currency,
      payable_accts: f.payable_accts.filter(Boolean),
      banks: bank,
      company_banks: companyBanks,
      company_bank: companyBanks[0] || null,
      attachments: f.attachments,
      notes: f.notes.trim(),
    };
  }

  // ── Validation: a draft needs a name; submitting needs the rest ──────────
  const errors = {};
  if (!f.legal_name.trim()) errors.legal_name = "Legal name is required";
  if (!f.category) errors.category = "Pick a category";
  // NPWP and contact email are required for a new vendor (prototype rule);
  // older records may lack them, so an edit doesn't block on them.
  if (!isEdit && !f.tax_id.trim()) errors.tax_id = isCompany ? "NPWP is required" : "NIK or NPWP is required";
  if (npwpMatch) errors.tax_id = `This NPWP is already on ${npwpMatch.code}`;
  if (!f.terms || parseInt(f.terms, 10) < 0) errors.terms = "Enter the payment terms in days";
  if (!f.payable_accts.filter(Boolean).length) errors.payable_accts = "Pick a payable account";
  if (f.hasContact && !f.contact.trim()) errors.contact = "Contact name is required";
  if (!isEdit && f.hasContact && !f.contact_email.trim()) errors.contact_email = "Contact email is required";
  if (canClassify && f.tier !== initial.tier && f.tier !== "standard" && !f.tier_note.trim()) errors.tier_note = "Say why this tier";
  const err = (k) => (tried ? errors[k] : undefined);

  // ── Edit: what changed, and does it need approval? ───────────────────────
  const editPatch = useMemo(() => {
    if (!isEdit || !vendor) return {};
    const next = recordFromForm();
    const before = { ...recordFromFormOf(initial, vendor) };
    const patch = {};
    for (const k of Object.keys(next)) {
      if (JSON.stringify(next[k]) !== JSON.stringify(before[k])) patch[k] = next[k];
    }
    // Bills read `name`; keep it on the legal name when that changes.
    if (patch.legal_name) patch.name = patch.legal_name;
    return patch;
  }, [f, isEdit, vendor, initial]); // eslint-disable-line react-hooks/exhaustive-deps
  const gatedChanged = Object.keys(editPatch).filter((k) => APPROVAL_TRIGGER_FIELDS.includes(k));
  const tierChanged = canClassify && (f.tier !== initial.tier || (f.tier !== "standard" && f.tier_note.trim() !== initial.tier_note));
  const anyChange = Object.keys(editPatch).length > 0 || tierChanged;

  const back = () => navigate(isEdit ? `/vendors/${editId}` : "/vendors");

  function saveNew(submit) {
    setTried(true);
    if (submit ? Object.keys(errors).length : errors.legal_name) {
      showToast(submit ? "Complete the highlighted fields first" : "Legal name is required");
      return;
    }
    const rec = recordFromForm();
    const created = addVendor({
      ...rec,
      code: f.code.trim(),
      name: rec.legal_name,
      initials: initials(rec.legal_name),
      acct: rec.payable_accts[0] || DEFAULT_ACCOUNTS.ap,
      relationship_tier: canClassify ? f.tier : "standard",
      relationship_tier_note: canClassify && f.tier !== "standard" ? f.tier_note.trim() : "",
      source: "MANUAL",
    });
    if (submit) submitVendor(created.id, { actor: user?.name });
    showToast(submit ? "Submitted for approval" : "Saved as a draft");
    setTimeout(() => navigate(`/vendors/${created.id}`), 500);
  }

  function saveEdit(submitDraft) {
    setTried(true);
    const blocking = submitDraft || vendor.status !== "draft" ? Object.keys(errors) : (errors.legal_name ? ["legal_name"] : []);
    if (blocking.length) { showToast("Complete the highlighted fields first"); return; }
    if (Object.keys(editPatch).length) updateVendor(vendor.id, editPatch, { actor: user?.name });
    if (tierChanged) setVendorTier(vendor.id, f.tier, f.tier === "standard" ? "" : f.tier_note.trim(), user?.name);
    if (submitDraft) submitVendor(vendor.id, { actor: user?.name });
    showToast(submitDraft ? "Submitted for approval" : gatedChanged.length ? "Changes sent for approval" : "Changes saved");
    setTimeout(() => navigate(`/vendors/${vendor.id}`), 500);
  }

  // ── Guards ───────────────────────────────────────────────────────────────
  if (isEdit && !vendor) {
    return (
      <MdFormPage backLabel="Back to vendors" onBack={() => navigate("/vendors")} title="Edit Vendor">
        <MdEmpty icon="building" title="This vendor doesn't exist" />
      </MdFormPage>
    );
  }
  if (isEdit ? !canEditVendor : !canCreateVendor) {
    return (
      <MdFormPage backLabel={isEdit ? "Back to detail" : "Back to vendors"} onBack={back} title={isEdit ? (vendor.legal_name || vendor.name) : "Create New Vendor"}>
        <MdCard>
          <MdEmpty icon="lock" title={`You don't have permission to ${isEdit ? "edit" : "create"} vendors`}
            body={isEdit
              ? `Editing a vendor needs the Edit vendors permission, which ${user?.name || "your account"} doesn't have.`
              : `Creating a vendor needs the Create vendors permission, which ${user?.name || "your account"} doesn't have. It's kept apart from approving and paying vendors on purpose.`} />
        </MdCard>
      </MdFormPage>
    );
  }

  // ── Action bar ───────────────────────────────────────────────────────────
  const cancel = <button key="c" type="button" className="md-btn danger" onClick={back}><MdIcon name="x" /> Cancel</button>;
  let actionBar;
  if (!isEdit) {
    actionBar = (
      <MdActionBar note="Saved as a Draft, a vendor can't be used yet. Submitted, it's Active and waits for an approver before bills can post or pay.">
        {cancel}
        <button type="button" className="md-btn outline" onClick={() => saveNew(false)}><MdIcon name="save" /> Save as Draft</button>
        <button type="button" className="md-btn primary" onClick={() => saveNew(true)} disabled={!!npwpMatch}><MdIcon name="send" /> Submit for Approval</button>
      </MdActionBar>
    );
  } else if (vendor.status === "draft") {
    actionBar = (
      <MdActionBar note="This vendor is a Draft. Submit it to make it Active, pending approval.">
        {cancel}
        <button type="button" className="md-btn outline" onClick={() => saveEdit(false)} disabled={!anyChange}><MdIcon name="save" /> Save Changes</button>
        <button type="button" className="md-btn primary" onClick={() => saveEdit(true)} disabled={!!npwpMatch}><MdIcon name="send" /> Submit for Approval</button>
      </MdActionBar>
    );
  } else {
    const note = gatedChanged.length
      ? `${gatedChanged.filter((k) => k !== "name").map((k) => APPROVAL_TRIGGER_LABEL[k] || k).join(", ")} changed: this needs approval. The vendor stays usable, but posting and payment wait for it.`
      : anyChange ? "These changes don't need approval." : "No changes yet.";
    actionBar = (
      <MdActionBar note={note}>
        {cancel}
        {gatedChanged.length
          ? <button type="button" className="md-btn primary" onClick={() => saveEdit(false)} disabled={!!npwpMatch}><MdIcon name="send" /> Submit for Approval</button>
          : <button type="button" className="md-btn primary" onClick={() => saveEdit(false)} disabled={!anyChange}><MdIcon name="checkCircle" /> Save Changes</button>}
      </MdActionBar>
    );
  }

  const payableOptions = (current) => [...new Set([...AP_ACCOUNTS, ...(current ? [current] : [])])];
  const companyOptions = [...f.company_pool, ...COMPANY_ACCOUNT_OPTIONS].filter((b, i, arr) => arr.findIndex((x) => x.acc === b.acc) === i);

  function addFiles(files) {
    const list = [...files].map((file) => ({
      label: f.attachments.length ? "" : "Company Profile",
      name: file.name,
      size: file.size >= 1048576 ? `${Math.round(file.size / 1048576)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`,
    }));
    set({ attachments: [...f.attachments, ...list] });
  }

  return (
    <MdFormPage
      backLabel={isEdit ? "Back to detail" : "Back to vendors"}
      onBack={back}
      title={isEdit ? (vendor.legal_name || vendor.name) : "Create New Vendor"}
      actionBar={actionBar}
    >
      {/* Identity */}
      <MdCard title="Identity">
        <MdGrid>
          <MdField label="Vendor Code" optional={!isEdit} hint={isEdit ? "Set when the vendor was created" : "Leave blank to auto-generate"} htmlFor="vd-code">
            <input id="vd-code" className="md-input mono" value={f.code} disabled={isEdit} onChange={(e) => set({ code: e.target.value })} placeholder="V-001" />
          </MdField>
          <MdField label="Legal Name" verified error={err("legal_name")} htmlFor="vd-legal">
            <input id="vd-legal" className={`md-input${err("legal_name") ? " invalid" : ""}`} value={f.legal_name}
              onChange={(e) => { set({ legal_name: e.target.value }); setDedupDismissed(false); }} placeholder="e.g. CV Putra Mandala Sakti" />
          </MdField>
          <MdField label="Entity Type" htmlFor="vd-type">
            <select id="vd-type" className="md-select" value={f.type} onChange={(e) => changeType(e.target.value)}>
              {TYPE_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
            </select>
          </MdField>
          <MdField label="Party Type" help="Related Party: a company under common ownership or control. Its transactions are disclosed separately." htmlFor="vd-party">
            <select id="vd-party" className="md-select" value={f.party_type} onChange={(e) => set({ party_type: e.target.value })}>
              {PARTY_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
            </select>
          </MdField>
          {/* Category: kept from the prototype; Bills start a line on its default account. */}
          <MdField label="Category" error={err("category")} hint="Bills start a line on this category's default account" htmlFor="vd-cat">
            <select id="vd-cat" className={`md-select${err("category") ? " invalid" : ""}`} value={f.category} onChange={(e) => set({ category: e.target.value })}>
              <option value="">Pick a category</option>
              {vendorCategories.map((c) => <option key={c.key} value={c.key}>{c.description ? `${c.label} - ${c.description}` : c.label}</option>)}
            </select>
          </MdField>
          <div />
          <MdField label="Address" span counter={`${f.address.length}/1000`} htmlFor="vd-addr">
            <textarea id="vd-addr" className="md-textarea" maxLength={1000} value={f.address} onChange={(e) => set({ address: e.target.value })} placeholder="Jl. Merpati Raya No. 12, Jakarta Selatan 12430" />
          </MdField>
        </MdGrid>
      </MdCard>

      {/* Contact */}
      <MdCard title="Contact">
        <MdGrid cols={3}>
          <MdField label="Company Email" optional htmlFor="vd-email">
            <input id="vd-email" type="email" className="md-input" value={f.email} onChange={(e) => set({ email: e.target.value })} placeholder="finance@vendor.com" />
          </MdField>
          <MdField label="Company Phone" optional htmlFor="vd-phone">
            <input id="vd-phone" className="md-input mono" value={f.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="021 5550 142" />
          </MdField>
          <MdField label="Company Mobile" optional htmlFor="vd-mobile">
            <MdAffixInput id="vd-mobile" prefix="+62" value={f.mobile} onChange={(e) => set({ mobile: e.target.value })} placeholder="812 3456 7890" />
            <label className="md-checkline"><input type="checkbox" className="md-check" checked={f.mobile_wa} onChange={(e) => set({ mobile_wa: e.target.checked })} /> This number is also WhatsApp</label>
          </MdField>
        </MdGrid>

        {f.hasContact ? (
          <div className="md-subbox vd-gap-top">
            <div className="md-subbox-title vd-spread">
              Contact Person
              <button type="button" className="md-x" aria-label="Remove contact person" onClick={() => set({ hasContact: false })}><MdIcon name="trash" /></button>
            </div>
            <MdGrid>
              <MdField label="Contact Name" error={err("contact")} htmlFor="vd-cname">
                <input id="vd-cname" className={`md-input${err("contact") ? " invalid" : ""}`} value={f.contact} onChange={(e) => set({ contact: e.target.value })} placeholder="Hermione" />
              </MdField>
              <MdField label="Role" htmlFor="vd-crole">
                <input id="vd-crole" className="md-input" value={f.contact_role} onChange={(e) => set({ contact_role: e.target.value })} placeholder="Finance Staff" />
              </MdField>
              <MdField label="Email" error={err("contact_email")} htmlFor="vd-cemail">
                <input id="vd-cemail" type="email" className={`md-input${err("contact_email") ? " invalid" : ""}`} value={f.contact_email} onChange={(e) => set({ contact_email: e.target.value })} placeholder="name@vendor.com" />
              </MdField>
              <MdField label="Mobile" optional htmlFor="vd-cmobile">
                <MdAffixInput id="vd-cmobile" prefix="+62" value={f.contact_mobile} onChange={(e) => set({ contact_mobile: e.target.value })} placeholder="812 3456 7890" />
                <label className="md-checkline"><input type="checkbox" className="md-check" checked={f.contact_mobile_wa} onChange={(e) => set({ contact_mobile_wa: e.target.checked })} /> This number is also WhatsApp</label>
              </MdField>
            </MdGrid>
          </div>
        ) : (
          <button type="button" className="md-link vd-gap-top" onClick={() => set({ hasContact: true })}><MdIcon name="plus" /> Add Contact Person</button>
        )}
      </MdCard>

      {/* Tax & Compliance */}
      <MdCard title="Tax & Compliance">
        <MdGrid cols={3}>
          <MdField label={isCompany ? "NPWP" : "NIK / NPWP"} verified error={err("tax_id")}
            hint="Checked for duplicates as you type. A missing or invalid NPWP means a higher withholding rate." htmlFor="vd-npwp">
            <input id="vd-npwp" className={`md-input mono${err("tax_id") ? " invalid" : ""}`} value={f.tax_id}
              onChange={(e) => { set({ tax_id: e.target.value }); setDedupDismissed(false); }} placeholder="02.345.678.9-412.758" />
          </MdField>
          <MdField label="Withholding (PPh)" verified htmlFor="vd-pph"
            hint={isCompany ? (pphRate ? `Rate ${pphRate}, from ${hasNpwp ? "the NPWP on file" : "no NPWP (higher rate)"}` : "Rate is fixed for this type") : "Individuals are always PPh 21; the rate is set per bill"}>
            {isCompany ? (
              <select id="vd-pph" className="md-select" value={f.pph} onChange={(e) => set({ pph: e.target.value })}>
                {WHT_COMPANY.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
              </select>
            ) : (
              <select id="vd-pph" className="md-select" value="pph21" disabled><option value="pph21">PPh 21</option></select>
            )}
          </MdField>
          <MdField label="PKP Status" verified>
            <div className="vd-pkp">
              <MdToggle checked={f.pkp} onChange={(on) => set({ pkp: on })} label="This vendor is PKP" />
              {f.pkp && <MdBanner icon="info">Bills for this vendor need a Faktur Pajak</MdBanner>}
            </div>
          </MdField>
        </MdGrid>
        {dupe && (
          <div className="vd-gap-top">
            <MdBanner tone="warning" icon="alert"
              actions={(
                <>
                  <button type="button" className="md-btn outline sm" onClick={() => navigate(`/vendors/${(npwpMatch || nameMatch).id}`)}>Open {(npwpMatch || nameMatch).code}</button>
                  {!npwpMatch && <button type="button" className="md-btn ghost sm" onClick={() => setDedupDismissed(true)}>Different vendor</button>}
                </>
              )}>
              {npwpMatch
                ? <><b>Duplicate NPWP.</b> {npwpMatch.legal_name || npwpMatch.name} ({npwpMatch.code}) already has this NPWP. Use that vendor instead.</>
                : <><b>Possible duplicate.</b> The name is close to {nameMatch.legal_name || nameMatch.name} ({nameMatch.code}). With no NPWP to compare, this is only a name match.</>}
            </MdBanner>
          </div>
        )}
      </MdCard>

      {/* Payment */}
      <MdCard title="Payment">
        <MdGrid>
          <MdField label="Terms" error={err("terms")} htmlFor="vd-terms">
            <MdAffixInput id="vd-terms" suffix="Days" inputMode="numeric" value={f.terms} onChange={(e) => set({ terms: digitsOnly(e.target.value).slice(0, 3) })} placeholder="30" />
          </MdField>
          <MdField label="Currency" htmlFor="vd-cur">
            <select id="vd-cur" className="md-select" value={f.currency} onChange={(e) => set({ currency: e.target.value })}>
              {CURRENCY_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </MdField>
          <MdField label="Payable Account" verified span error={err("payable_accts")} hint="The first account is the default on new bills">
            <div className="vd-rows">
              {f.payable_accts.map((code, i) => (
                <div key={i} className="md-inline-row vd-half">
                  <select className="md-select mono" aria-label={`Payable account ${i + 1}`} value={code}
                    onChange={(e) => set({ payable_accts: f.payable_accts.map((c, j) => (j === i ? e.target.value : c)) })}>
                    <option value="">Pick an account</option>
                    {payableOptions(code).filter((c) => c === code || !f.payable_accts.includes(c)).map((c) => <option key={c} value={c}>{c} · {COA_BY_CODE[c]?.name || c}</option>)}
                  </select>
                  <button type="button" className="md-x" aria-label="Remove account" disabled={f.payable_accts.length === 1}
                    onClick={() => set({ payable_accts: f.payable_accts.filter((_, j) => j !== i) })}><MdIcon name="x" /></button>
                </div>
              ))}
              {f.payable_accts.length < AP_ACCOUNTS.length && (
                <button type="button" className="md-link" onClick={() => set({ payable_accts: [...f.payable_accts, ""] })}><MdIcon name="plus" /> Add another Payable Account</button>
              )}
            </div>
          </MdField>
        </MdGrid>
      </MdCard>

      {/* Bank Account */}
      <MdCard title="Bank Account" titleExtra={<MdVerified />}>
        <div className="md-subbox">
          <div className="md-subbox-title">Vendor <MdDir dir="to" /></div>
          {!canBank && <div className="vd-muted vd-gap-bottom">You can't change the vendor's bank account. Someone with the Change vendor bank/payee permission adds it, and an approver confirms it.</div>}
          <MdGrid>
            <MdField label="Bank" htmlFor="vd-bank">
              <input id="vd-bank" className="md-input" value={f.bank_name} disabled={!canBank} onChange={(e) => set({ bank_name: e.target.value })} placeholder="Mandiri" />
            </MdField>
            <MdField label="Bank Code (BI)" htmlFor="vd-bankcode">
              <input id="vd-bankcode" className="md-input mono" value={f.bank_code} disabled={!canBank} onChange={(e) => set({ bank_code: digitsOnly(e.target.value).slice(0, 3) })} placeholder="008" />
            </MdField>
            <MdField label="Account Number" htmlFor="vd-bankacc">
              <input id="vd-bankacc" className="md-input mono" value={f.bank_acc} disabled={!canBank} onChange={(e) => set({ bank_acc: e.target.value })} placeholder="1234567890" />
            </MdField>
            <MdField label="Account Holder" htmlFor="vd-bankholder">
              <input id="vd-bankholder" className="md-input" value={f.bank_holder} disabled={!canBank} onChange={(e) => set({ bank_holder: e.target.value })} placeholder="Registered account name" />
            </MdField>
          </MdGrid>
        </div>
        <div className="md-subbox">
          <div className="md-subbox-title">Company <MdDir dir="from" /><MdHelp text="Our own accounts this vendor's bills are paid from. Not a payee, so a change is logged but needs no approval." /></div>
          {!canCompanyBank && <div className="vd-muted vd-gap-bottom">Set by an approver (Finance Manager or CFO).</div>}
          <div className="vd-rows">
            {f.company_accs.map((acc, i) => (
              <div key={i} className="md-inline-row vd-half">
                <select className="md-select" aria-label={`Company account ${i + 1}`} value={acc} disabled={!canCompanyBank}
                  onChange={(e) => set({ company_accs: f.company_accs.map((a, j) => (j === i ? e.target.value : a)) })}>
                  <option value="">Pick an account</option>
                  {companyOptions.filter((b) => b.acc === acc || !f.company_accs.includes(b.acc)).map((b) => <option key={b.acc} value={b.acc}>{b.name} · {b.acc}{b.branch ? ` (${b.branch})` : ""}</option>)}
                </select>
                {canCompanyBank && (
                  <button type="button" className="md-x" aria-label="Remove account" disabled={f.company_accs.length === 1}
                    onClick={() => set({ company_accs: f.company_accs.filter((_, j) => j !== i) })}><MdIcon name="x" /></button>
                )}
              </div>
            ))}
            {canCompanyBank && (
              <button type="button" className="md-link" onClick={() => set({ company_accs: [...f.company_accs, ""] })}><MdIcon name="plus" /> Add another bank account</button>
            )}
          </div>
        </div>
      </MdCard>

      {/* Attachment */}
      <MdCard title="Attachment">
        {f.attachments.map((a, i) => (
          <div key={`${a.name}-${i}`} className="vd-attach">
            {a.label && <div className="vd-attach-label">{a.label}</div>}
            <div className="md-rowbox">
              <span className="md-rowbox-ic"><MdIcon name="file" className="md-ic-lg" /></span>
              <div className="md-rowbox-main"><span className="vd-link-text">{a.name}</span>{a.size && <span className="md-file-size">• {a.size}</span>}</div>
              <button type="button" className="md-x" aria-label={`Remove ${a.name}`} onClick={() => set({ attachments: f.attachments.filter((_, j) => j !== i) })}><MdIcon name="x" /></button>
            </div>
          </div>
        ))}
        <input ref={fileRef} type="file" hidden multiple onChange={(e) => { addFiles(e.target.files || []); e.target.value = ""; }} />
        <button type="button" className="md-attach-add" onClick={() => fileRef.current?.click()}><MdIcon name="paperclip" size="sm" /> Add Attachment</button>
      </MdCard>

      {/* Internal Note */}
      <MdCard title="Internal Note">
        <MdField counter={`${f.notes.length}/1000`}>
          <textarea className="md-textarea" aria-label="Internal note" maxLength={1000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Context for whoever approves or pays this vendor" />
        </MdField>
      </MdCard>

      {/* Relationship Tier (ap.vendor.edit) */}
      {canClassify && (
        <MdCard title="Relationship Tier" titleExtra={<MdHelp text="Shown wherever the vendor appears (AP Aging, bills, payments) as a signal when deciding what to pay first." />}>
          <MdRadioCards options={TIER_OPTIONS} value={f.tier} onChange={(tier) => set({ tier })} />
          {/* Prototype rule kept: a non-standard tier records why. */}
          {f.tier !== "standard" && (
            <div className="vd-gap-top">
              <MdField label="Reason" error={err("tier_note")} counter={`${f.tier_note.length}/200`} htmlFor="vd-tiernote">
                <textarea id="vd-tiernote" className={`md-textarea${err("tier_note") ? " invalid" : ""}`} rows={2} maxLength={200} value={f.tier_note}
                  onChange={(e) => set({ tier_note: e.target.value })} placeholder="e.g. Renewal leverage, repeated billing disputes" />
              </MdField>
            </div>
          )}
        </MdCard>
      )}

      {toast && <div className="vd-toast" role="status">{toast}</div>}
    </MdFormPage>
  );
}

// The record as it stood when the form opened, built the same way as the
// save, so the edit diff compares like with like (no phantom changes from
// fields the old seed never had).
function recordFromFormOf(initial, vendor) {
  const pool = [...initial.company_pool, ...COMPANY_ACCOUNT_OPTIONS];
  const companyBanks = initial.company_accs.map((acc) => pool.find((b) => b.acc === acc)).filter(Boolean);
  const bank = vendor.banks?.[0];
  return {
    legal_name: initial.legal_name.trim(),
    type: initial.type,
    party_type: initial.party_type,
    category: initial.category,
    address: initial.address.trim(),
    email: initial.email.trim(),
    phone: initial.phone.trim(),
    mobile: mobileFull(initial.mobile),
    mobile_wa: !!digitsOnly(initial.mobile) && initial.mobile_wa,
    contact: initial.hasContact ? initial.contact.trim() : "",
    contact_role: initial.hasContact ? initial.contact_role.trim() : "",
    contact_email: initial.hasContact ? initial.contact_email.trim() : "",
    contact_mobile: initial.hasContact ? mobileFull(initial.contact_mobile) : "",
    contact_mobile_wa: initial.hasContact && !!digitsOnly(initial.contact_mobile) && initial.contact_mobile_wa,
    tax_id: initial.tax_id.trim(),
    pkp: initial.pkp ? "PKP" : "NON_PKP",
    pph: initial.type === "individual" ? "pph21" : initial.pph,
    payment_terms: `NET ${parseInt(initial.terms, 10) || 0}`,
    currency: initial.currency,
    payable_accts: initial.payable_accts.filter(Boolean),
    // The stored bank, untouched, so an unedited bank never reads as changed.
    banks: vendor.banks?.length
      ? (initial.bank_name || initial.bank_acc ? [{ name: bank.name || "", branch: bank.branch || "", code: bank.code || "", acc: bank.acc || "", holder: bank.holder || "", isDefault: true }] : [])
      : [],
    company_banks: companyBanks,
    company_bank: companyBanks[0] || null,
    attachments: initial.attachments,
    notes: initial.notes.trim(),
  };
}
