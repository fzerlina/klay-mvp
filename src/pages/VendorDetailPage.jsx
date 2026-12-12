import { useState, useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useBills } from "../state/BillsContext";
import { useVendors, VENDOR_TYPE_LABEL, PARTY_TYPE_LABEL } from "../state/VendorsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { PAYMENT_STATUS_META, usePayments } from "../state/PaymentsContext";
import { billReconOf } from "../lib/bankRecon";
import { useBankRecon } from "../state/BankReconContext";
import { paymentStatusOf } from "../lib/paymentStage";
import { workflowStatus, STATUS_LABEL } from "../lib/billStatus";
import { journalPayableLines } from "../lib/journalPayables";
import { PAYMENT_METHOD_BY_KEY } from "../lib/paymentBreakdown";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import { useModuleSettings } from "../state/ModuleSettingsContext";
import { WITHHOLDING, normalizePph, withholdingLabel } from "../data/labels";
import { COA_BY_CODE } from "../data/seed/coa";
import { formatDate } from "../lib/format";
import { TIER_LABEL } from "../components/RelationshipTier";
import {
  MdDetailPage, MdVersion, MdKpis, MdCard, MdKvGrid, MdKv, MdAccount, MdRowBox, MdDir,
  MdActionBar, MdBanner, MdTimeline, MdModal, MdEmpty, MdPill, MdLifecyclePill, MdApproval,
  MdVerified, MdIcon, mdIdr,
} from "../components/MasterData";
import { termDays, approvalKeyOf } from "./VendorsPage";
import "./vendor-detail.css";
import "./vendor-create.css";

// ── Vendor Detail (production Figma "Master Data" › Vendor Detail Page,
// 12 Dec 2026) ─────────────────────────────────────────────────────────────
// Tabs Details / Bill History / Payment History / Versions / Audit Trail, the
// version line ("with unapproved changes"), KPI cards, the production cards,
// and the sticky action bar whose buttons follow the production footer
// variants per POV: maker (ap.vendor.create / ap.vendor.edit) and approver
// (ap.vendor.approve). A shield marks fields whose change needs approval
// (APPROVAL_TRIGGER_FIELDS). Bill and payment history read the live Bills and
// Payments state, so this page and Bill Detail can't disagree.

const PKP_LABEL = { PKP: "PKP", NON_PKP: "Non-PKP", UNKNOWN: "Not set" };
const TIER_TONE = { strategic: "info", standard: "neutral", at_risk: "danger" };
const JOURNAL_TONE = { PAID: "success", POSTED: "success", APPROVED: "info", DRAFT: "neutral" };
const PAY_TONE = { muted: "neutral", partial: "warning", success: "success" };
const RECON_TONE = { muted: "neutral", warn: "warning", success: "success" };

// Human labels for changed-field keys on a version row.
const VER_FIELD_LABEL = {
  code: "Code", name: "Display name", legal_name: "Legal name", type: "Entity type",
  address: "Address", tax_id: "NPWP/NIK", pkp: "PKP status", pph: "Withholding",
  payment_terms: "Terms", currency: "Currency", acct: "Default account",
  banks: "Vendor bank account", company_bank: "Company bank", company_banks: "Company bank",
  contact: "Contact", contact_role: "Contact role", email: "Company email", phone: "Company phone",
  notes: "Internal note", relationship_tier: "Relationship tier", relationship_tier_note: "Tier note",
  status: "Lifecycle", approval: "Approval", party_type: "Party type", mobile: "Company mobile",
  contact_email: "Contact email", contact_mobile: "Contact mobile", payable_accts: "Payable account",
  attachments: "Attachment",
};

const pphShort = (pph) => WITHHOLDING[normalizePph(pph)]?.label || "No withholding";

export default function VendorDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { vendorById, setVendorStatus, submitVendor, rejectVendor, setVendorApproval, deleteVendor, changeLog, versionsOf } = useVendors();
  const { user, hasCapability, hasLevel } = useCurrentUser();
  const vendor = vendorById(id);

  // POVs (roles.js). Maker keeps the record; approver signs it off (SoD).
  const canMaker = hasCapability("ap.vendor.create") || hasCapability("ap.vendor.edit");
  const canApprove = hasCapability("ap.vendor.approve");
  const canBill = hasLevel("ap", "transact");

  const { detailOf, payments } = usePayments();
  const { entries: journalEntries } = useJournalEntries();
  const { reconcilableAccounts } = useAccountingSettings();
  const { resolutions: reconResolutions } = useBankRecon();
  const { vendorCategories } = useModuleSettings();
  // The LIVE bills, not the static seed: payment status derives from the
  // ledger balance, so a bill paid in the demo reads Paid here too.
  const { bills } = useBills();

  const [tab, setTab] = useState("details");
  const [openVer, setOpenVer] = useState(null);
  const [dialog, setDialog] = useState(null); // "inactive" | "reject" | "delete"
  const [reason, setReason] = useState("");
  const [toast, setToast] = useState("");
  function flash(msg) { setToast(msg); setTimeout(() => setToast(""), 2200); }

  const txns = useMemo(() => {
    if (!vendor) return [];
    return bills.filter((b) => b.vendor === vendor.id).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  }, [vendor, bills]);
  // Journal payables owed to this vendor (a reimbursement, a bonus — see
  // lib/journalPayables.js) belong in the same history: the payee comes from
  // the vendor master (Payment discussion, 2026-10-07).
  const journalTxns = useMemo(() => {
    if (!vendor) return [];
    return journalPayableLines(journalEntries, reconcilableAccounts, (pid) => payments[pid]?.paidSoFar || 0)
      .filter((l) => l.vendorId === vendor.id)
      .sort((a, b) => (b.invoiceDate || "").localeCompare(a.invoiceDate || ""));
  }, [vendor, journalEntries, reconcilableAccounts, payments]);

  const outstanding = useMemo(
    () => txns.filter((b) => b.pay !== "paid").reduce((s, b) => s + (b.sisa || 0), 0)
      + journalTxns.reduce((s, l) => s + (l.remaining || 0), 0),
    [txns, journalTxns],
  );

  // Payment History: every recorded payment against this vendor's bills and
  // journal payables. Seed bills paid before the demo carry only a payment
  // date, so they get one line for the full amount.
  const paymentRows = useMemo(() => {
    const out = [];
    for (const b of txns) {
      const hist = detailOf(b.id)?.history || [];
      if (hist.length) {
        hist.forEach((h, i) => out.push({ key: `${b.id}-${i}`, date: h.at, ref: b.invNo, method: h.breakdown?.method, amount: h.cleared, je: h.je_number, open: `/bills/${b.id}` }));
      } else if (paymentStatusOf(b) === "paid" && b.paymentDate) {
        out.push({ key: `${b.id}-seed`, date: b.paymentDate, ref: b.invNo, method: "bank", amount: b.total, je: null, open: `/bills/${b.id}` });
      }
    }
    for (const l of journalTxns) {
      (detailOf(l.id)?.history || []).forEach((h, i) => out.push({ key: `${l.id}-${i}`, date: h.at, ref: l.id, method: h.breakdown?.method, amount: h.cleared, je: h.je_number, open: `/journal-entry?je=${l.je_number}` }));
    }
    return out.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  }, [txns, journalTxns, detailOf]);
  const totalPaid = useMemo(
    () => txns.reduce((s, b) => s + Math.max(0, (b.total || 0) - (b.sisa ?? b.total ?? 0)), 0)
      + journalTxns.reduce((s, l) => s + Math.max(0, (l.total || 0) - (l.remaining || 0)), 0),
    [txns, journalTxns],
  );

  const log = (vendor && changeLog[vendor.id]) || [];
  const vlist = vendor ? versionsOf(vendor.id) : [];

  if (!vendor) {
    return (
      <MdDetailPage backLabel="Back to vendors" onBack={() => navigate("/vendors")} title="Vendor not found">
        <MdEmpty icon="building" title="This vendor doesn't exist" body="It may have been a draft that was deleted." />
      </MdDetailPage>
    );
  }

  const name = vendor.legal_name || vendor.name;
  const isDraft = vendor.status === "draft";
  const awaiting = vendor.status === "active" && vendor.approval === "pending_approval";
  const apprKey = approvalKeyOf(vendor, changeLog);
  const everApproved = vlist.length > 0;
  const meta = { actor: user?.name };
  const bank = vendor.banks?.[0];
  const companyBanks = vendor.company_banks?.length ? vendor.company_banks : (vendor.company_bank ? [vendor.company_bank] : []);
  const isIndividual = vendor.type === "individual";
  const editPath = `/vendors/${vendor.id}/edit`;
  // The pending sensitive change, from the change log, for the banner.
  const pendingChange = awaiting && log.find((e) => /pending approval/i.test(e.action));

  function openDialog(kind) { setReason(""); setDialog(kind); }
  function confirmDialog() {
    if (dialog === "inactive") {
      setVendorStatus(vendor.id, "inactive", { ...meta, reason: reason.trim(), event: "Deactivated" });
      flash("Vendor made inactive");
    } else if (dialog === "reject") {
      if (reason.trim().length < 10) return;
      rejectVendor(vendor.id, { ...meta, reason: reason.trim() });
      flash("Vendor rejected");
    } else if (dialog === "delete") {
      if (deleteVendor(vendor.id)) { navigate("/vendors"); return; }
    }
    setDialog(null);
  }

  // ── Action bar (production footer variants, 12 Dec 2026) ─────────────────
  const btns = [];
  const B = (key, cls, icon, label, onClick, extra = {}) => btns.push(
    <button key={key} type="button" className={`md-btn ${cls}`} onClick={onClick} {...extra}><MdIcon name={icon} /> {label}</button>,
  );
  if (isDraft) {
    if (canMaker) {
      if (!everApproved) B("delete", "danger", "trash", "Delete", () => openDialog("delete"));
      B("edit", "outline", "edit", "Edit", () => navigate(editPath));
      B("submit", "primary", "send", "Submit for Approval", () => { submitVendor(vendor.id, meta); flash("Submitted — now Active, pending approval"); });
    }
  } else if (vendor.status === "active") {
    if (canMaker || canApprove) B("inactive", "danger", "ban", "Make Inactive", () => openDialog("inactive"));
    if (canMaker) B("edit", "outline", "edit", "Edit", () => navigate(editPath));
    if (awaiting && canApprove) {
      B("reject", "danger", "x", "Reject", () => openDialog("reject"));
      B("approve", "primary", "check", "Approve", () => { setVendorApproval(vendor.id, "approved", { ...meta, event: "Approved" }); flash("Vendor approved"); });
    } else if (canMaker && canBill) {
      // Bills accept an Active vendor; posting and paying wait for approval.
      B("bill", "primary", "bill", "Create New Bill", () => navigate(`/bills/new?vendor=${vendor.id}`),
        awaiting ? { title: "This vendor is pending approval: the bill can be drafted, but not posted or paid until it is approved." } : {});
    }
  } else {
    if (canMaker) B("edit", "outline", "edit", "Edit", () => navigate(editPath));
    if (canMaker || canApprove) B("reactivate", "outline", "restore", "Reactivate", () => { setVendorStatus(vendor.id, "active", { ...meta, event: "Reactivated" }); flash("Vendor reactivated"); });
  }

  const tabs = [
    { key: "details", label: "Details" },
    { key: "bills", label: "Bill History", count: txns.length + journalTxns.length },
    { key: "payments", label: "Payment History", count: paymentRows.length },
    { key: "versions", label: "Versions" },
    { key: "audit", label: "Audit Trail" },
  ];

  // Audit trail: completed approvals (from the frozen versions) plus this
  // session's change log, newest first.
  const auditItems = [
    ...log.map((e, i) => ({ key: `l${i}`, at: e.ts, title: e.action, meta: `${e.actor} · ${formatDate(e.ts.slice(0, 10))}`, body: e.detail, tone: /reject/i.test(e.action) ? "danger" : /pending/i.test(e.action) ? "warning" : "info" })),
    ...vlist.map((v) => ({ key: v.versionId, at: v.approvedAt, title: `Approved ${v.versionId}`, meta: `${v.approvedBy} · ${formatDate(v.approvedAt)}`, body: v.changedFields.length ? `Changed: ${v.changedFields.map((f) => VER_FIELD_LABEL[f] || f).join(", ")}` : (v.version === 1 ? "First approved version" : ""), tone: "success" })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));

  return (
    <MdDetailPage
      backLabel="Back to vendors"
      onBack={() => navigate("/vendors")}
      code={vendor.code}
      title={name}
      tabs={tabs}
      activeTab={tab}
      onTab={setTab}
      version={<MdVersion label={vlist[0]?.versionId || "Not approved yet"} note={everApproved && vendor.approval === "pending_approval" ? "with unapproved changes" : null} />}
      actionBar={btns.length > 0 && <MdActionBar>{btns}</MdActionBar>}
    >
      {tab === "details" && (
        <>
          {isDraft && (
            <MdBanner icon="info">
              <b>{apprKey === "rejected" ? "Rejected — back to Draft." : "Draft."}</b>{" "}
              {apprKey === "rejected" && log[0]?.detail ? `Reason: ${log[0].detail}. ` : ""}
              This vendor can't be used on bills yet. {canMaker ? "Submit it for approval to make it Active; an approver then signs it off before it can post or pay." : "Whoever onboarded it submits it for approval."}
            </MdBanner>
          )}
          {awaiting && (
            <MdBanner tone="warning" icon="alert">
              <b>Pending approval.</b>{" "}
              {pendingChange?.detail ? `Changed: ${pendingChange.detail}. ` : ""}
              Bills can be drafted for this vendor, but posting and payment wait until it is approved.
              {canApprove ? " Review the details, then Approve or Reject." : " An approver (Finance Manager or CFO) signs it off."}
            </MdBanner>
          )}

          <MdKpis items={[
            { label: "Outstanding (Open & Overdue)", value: mdIdr(outstanding), help: "Open balance on posted bills and journal payables for this vendor." },
            { label: "Total Paid", value: mdIdr(totalPaid), help: "Everything paid against this vendor's bills so far." },
          ]} />

          <MdCard title="Status & Identity">
            <MdKvGrid
              left={(
                <>
                  <MdKv label="Lifecycle Status" help="Draft until submitted; Active vendors can be used on bills; Inactive ones can't."><MdLifecyclePill status={vendor.status} /></MdKv>
                  <MdKv label="Approval Status" help="Whether the current version of this record has been signed off. Posting and payment wait for it."><MdApproval status={apprKey} variant="pill" /></MdKv>
                  <MdKv label="Latest Approved Version" mono value={vlist[0]?.versionId} />
                  <MdKv label="Relationship Tier" help={vendor.relationship_tier_note || "Strategic, Standard or In Dispute. Set on the vendor and shown wherever it appears."}>
                    <MdPill tone={TIER_TONE[vendor.relationship_tier] || "neutral"} title={vendor.relationship_tier_note || undefined}>{TIER_LABEL[vendor.relationship_tier] || "Standard"}</MdPill>
                  </MdKv>
                </>
              )}
              right={(
                <>
                  <MdKv label="Vendor Code" mono value={vendor.code} />
                  <MdKv label="Category" value={vendorCategories.find((c) => c.key === vendor.category)?.label || vendor.category} />
                  <MdKv label="Legal Name" verified value={vendor.legal_name || vendor.name} />
                  <MdKv label="Entity Type" value={VENDOR_TYPE_LABEL[vendor.type] || vendor.type} />
                  <MdKv label="Party Type" value={PARTY_TYPE_LABEL[vendor.party_type] || "Third Party"} />
                  <MdKv label="Address" value={vendor.address} />
                </>
              )}
            />
          </MdCard>

          <MdCard title="Contact">
            <MdRowBox icon="building" side={<ContactBits email={vendor.email} phone={vendor.phone} mobile={vendor.mobile} wa={vendor.mobile_wa} />}>
              <b className="vd-strong">Company Contact</b>
            </MdRowBox>
            <MdRowBox icon="user" side={<ContactBits email={vendor.contact_email} mobile={vendor.contact_mobile} wa={vendor.contact_mobile_wa} />}>
              <b className="vd-strong">Contact Person</b>
              {vendor.contact && <><span className="sep" /><span>{vendor.contact}</span>{vendor.contact_role && <span className="vd-muted">({vendor.contact_role})</span>}</>}
            </MdRowBox>
          </MdCard>

          <MdCard title="Tax & Payment">
            <MdKvGrid
              left={(
                <>
                  <MdKv label={isIndividual ? "NIK / NPWP" : "NPWP"} verified mono value={vendor.tax_id} />
                  <MdKv label="PKP Status" verified><MdPill tone="neutral">{PKP_LABEL[vendor.pkp] || vendor.pkp}</MdPill></MdKv>
                  <MdKv label="Faktur Pajak" verified>
                    {vendor.pkp === "PKP" ? <MdPill tone="warning">Required</MdPill> : <MdPill tone="neutral">Not required</MdPill>}
                  </MdKv>
                  <MdKv label="Withholding (PPh)" verified>
                    <MdPill tone="neutral" title={withholdingLabel(vendor.pph, !!vendor.tax_id)}>{pphShort(vendor.pph)}</MdPill>
                  </MdKv>
                </>
              )}
              right={(
                <>
                  <MdKv label="Terms" value={termDays(vendor.payment_terms)} />
                  <MdKv label="Currency"><MdPill tone="neutral">{vendor.currency || "IDR"}</MdPill></MdKv>
                  <MdKv label="Payable Account" verified>
                    <span className="vd-acct-list">
                      {(vendor.payable_accts || []).map((c) => <MdAccount key={c} code={c} name={COA_BY_CODE[c]?.name} />)}
                    </span>
                  </MdKv>
                </>
              )}
            />
          </MdCard>

          <MdCard title="Bank Account" titleExtra={<MdVerified />}>
            <div className="md-subbox">
              <div className="md-subbox-title">Vendor <MdDir dir="to" /></div>
              {bank ? <BankRow b={bank} /> : <div className="vd-muted">No bank account on file. Added through Edit; an approver confirms the payee.</div>}
            </div>
            <div className="md-subbox">
              <div className="md-subbox-title">Company <MdDir dir="from" /></div>
              {companyBanks.length ? companyBanks.map((b, i) => <BankRow key={`${b.acc}-${i}`} b={b} />) : <div className="vd-muted">No paying account set.</div>}
            </div>
          </MdCard>

          <MdCard title="Attachment">
            {vendor.attachments?.length ? vendor.attachments.map((a, i) => (
              <div key={`${a.name}-${i}`} className="vd-attach">
                {a.label && <div className="vd-attach-label">{a.label}</div>}
                <MdRowBox icon="file"><span className="vd-link-text">{a.name}</span>{a.size && <span className="md-file-size">• {a.size}</span>}</MdRowBox>
              </div>
            )) : <div className="vd-muted">No attachments.</div>}
          </MdCard>

          <MdCard title="Internal Note">
            <div className="vd-note">{vendor.notes || <span className="vd-muted">No notes.</span>}</div>
          </MdCard>
        </>
      )}

      {tab === "bills" && (
        <MdCard title="Bill History" sub="Bills and journal payables for this vendor. Open one to see it in full.">
          {txns.length + journalTxns.length === 0 ? (
            <MdEmpty icon="bill" title="No bills yet" body="Bills recorded for this vendor will be listed here." />
          ) : (
            <div className="md-table-scroll">
              <table className="md-mini-table">
                <thead>
                  <tr><th>Bill No.</th><th>Bill Date</th><th>Due Date</th><th className="num">Amount</th><th className="num">Outstanding</th><th>Status</th><th>Payment</th><th>Bank</th></tr>
                </thead>
                <tbody>
                  {txns.map((b) => {
                    const ws = workflowStatus(b);
                    const pm = PAYMENT_STATUS_META[paymentStatusOf(b)] || PAYMENT_STATUS_META.unpaid;
                    // "Did our payment reach you?" answered without the bank
                    // portal: derived per bill from the matching run.
                    const recon = billReconOf(b.id, detailOf(b.id)?.history || [], reconResolutions);
                    return (
                      <tr key={b.id} className="click" onClick={() => navigate(`/bills/${b.id}`)}>
                        <td className="vd-mono">{b.invNo}</td>
                        <td>{formatDate(b.date)}</td>
                        <td>{formatDate(b.due)}</td>
                        <td className="num">{mdIdr(b.total, { currency: "" })}</td>
                        <td className="num">{mdIdr(b.pay === "paid" ? 0 : b.sisa, { currency: "" })}</td>
                        <td><MdPill size="sm" tone={JOURNAL_TONE[ws] || "warning"}>{ws === "PAID" ? "Posted" : STATUS_LABEL[ws]}</MdPill></td>
                        <td><MdPill size="sm" tone={PAY_TONE[pm.tone] || "neutral"}>{pm.label}</MdPill></td>
                        <td><MdPill size="sm" tone={RECON_TONE[recon.tone] || "neutral"} title={recon.why}>{recon.label}</MdPill></td>
                      </tr>
                    );
                  })}
                  {journalTxns.map((l) => {
                    const pm = PAYMENT_STATUS_META[paymentStatusOf(l.raw)] || PAYMENT_STATUS_META.unpaid;
                    const recon = billReconOf(l.id, detailOf(l.id)?.history || [], reconResolutions);
                    return (
                      <tr key={l.id} className="click" onClick={() => navigate(`/journal-entry?je=${l.je_number}`)}>
                        <td className="vd-mono">{l.id}<div className="vd-subline">{l.reference || l.memo}</div></td>
                        <td>{formatDate(l.invoiceDate)}</td>
                        <td>{formatDate(l.dueDate)}</td>
                        <td className="num">{mdIdr(l.total, { currency: "" })}</td>
                        <td className="num">{mdIdr(l.remaining, { currency: "" })}</td>
                        <td><MdPill size="sm" tone="success">Journal · Posted</MdPill></td>
                        <td><MdPill size="sm" tone={PAY_TONE[pm.tone] || "neutral"}>{pm.label}</MdPill></td>
                        <td><MdPill size="sm" tone={RECON_TONE[recon.tone] || "neutral"} title={recon.why}>{recon.label}</MdPill></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </MdCard>
      )}

      {tab === "payments" && (
        <MdCard title="Payment History" sub={`Total paid ${mdIdr(totalPaid)}. Open a row to see the bill it settled.`}>
          {paymentRows.length === 0 ? (
            <MdEmpty icon="card" title="No payments yet" body="Payments recorded against this vendor's bills will be listed here." />
          ) : (
            <table className="md-mini-table">
              <thead><tr><th>Payment Date</th><th>Bill No.</th><th>Method</th><th>Journal</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {paymentRows.map((p) => (
                  <tr key={p.key} className="click" onClick={() => navigate(p.open)}>
                    <td>{formatDate(p.date)}</td>
                    <td className="vd-mono">{p.ref}</td>
                    <td>{PAYMENT_METHOD_BY_KEY[p.method]?.label || "Bank transfer"}</td>
                    <td className="vd-mono">{p.je || <span className="vd-muted">Before Klay</span>}</td>
                    <td className="num">{mdIdr(p.amount, { currency: "" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </MdCard>
      )}

      {tab === "versions" && (
        <MdCard title="Versions" sub="Each completed approval freezes the vendor's full record as a version.">
          {vlist.length === 0 ? (
            <MdEmpty icon="file" title="No approved version yet" body="This vendor has never completed an approval cycle." />
          ) : vlist.map((ver, i) => {
            const open = openVer === ver.versionId;
            return (
              <div key={ver.versionId} className={`vd-ver2${open ? " open" : ""}`}>
                <button type="button" className="vd-ver2-head" onClick={() => setOpenVer(open ? null : ver.versionId)} aria-expanded={open}>
                  <MdIcon name={open ? "chevronUp" : "chevron"} />
                  <span className="vd-mono vd-strong">{ver.versionId}</span>
                  {i === 0 && <MdPill size="sm" tone="success">Latest approved</MdPill>}
                  <span className="vd-muted">Approved {formatDate(ver.approvedAt)} · {ver.approvedBy}</span>
                  <span className="vd-ver2-changed">
                    {ver.changedFields.length ? `Changed: ${ver.changedFields.map((f) => VER_FIELD_LABEL[f] || f).join(", ")}` : "Initial version"}
                  </span>
                </button>
                {open && <VersionSnapshot data={ver.data} reason={ver.reason} />}
              </div>
            );
          })}
        </MdCard>
      )}

      {tab === "audit" && (
        <MdCard title="Audit Trail" sub="Approvals, status changes and edits to this vendor, newest first.">
          <MdTimeline items={auditItems} />
        </MdCard>
      )}

      {dialog && (
        <MdModal
          title={dialog === "delete" ? "Delete this draft vendor?" : dialog === "reject" ? `Reject ${name}?` : `Make ${name} inactive?`}
          onClose={() => setDialog(null)}
          actions={(
            <>
              <button type="button" className="md-btn outline neutral" onClick={() => setDialog(null)}>Cancel</button>
              <button type="button" className="md-btn danger-solid" onClick={confirmDialog} disabled={dialog === "reject" && reason.trim().length < 10}>
                {dialog === "delete" ? "Delete" : dialog === "reject" ? "Reject" : "Make Inactive"}
              </button>
            </>
          )}
        >
          <p>
            {dialog === "delete" && "The draft is removed. It was never approved, so nothing has been posted against it."}
            {dialog === "inactive" && "This vendor won't be available for new bills or purchase orders. Its history stays, and you can reactivate it later."}
            {dialog === "reject" && ((vendor.current_version || 0) === 0
              ? "This returns the vendor to Draft so whoever onboarded it can revise and resubmit. Record why."
              : "This discards the pending change; the vendor stays on its last approved version. Record why.")}
          </p>
          {dialog !== "delete" && (
            <textarea className="md-textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
              placeholder={dialog === "reject" ? "Reason, at least 10 characters (e.g. NPWP doesn't match the company name)" : "Reason (optional)"} />
          )}
        </MdModal>
      )}

      {toast && <div className="vd-toast" role="status">{toast}</div>}
    </MdDetailPage>
  );
}

function ContactBits({ email, phone, mobile, wa }) {
  const bits = [];
  if (email) bits.push(<span key="e" className="vd-cbit"><MdIcon name="mail" size="sm" /> {email}</span>);
  if (phone) bits.push(<span key="p" className="vd-cbit vd-mono"><MdIcon name="phone" size="sm" /> {phone}</span>);
  if (mobile) bits.push(<span key="m" className={`vd-cbit vd-mono${wa ? " wa" : ""}`} title={wa ? "Also on WhatsApp" : undefined}><MdIcon name="mobile" size="sm" /> {mobile}</span>);
  if (!bits.length) return <span className="vd-muted">-</span>;
  return bits.flatMap((b, i) => (i ? [<span key={`s${i}`} className="sep" />, b] : [b]));
}

function BankRow({ b }) {
  return (
    <MdRowBox icon="card" side={<span>a/n {b.holder || "-"}</span>}>
      <b className="vd-strong">{b.name}</b>
      {b.branch && <><span className="sep" /><span>{b.branch}</span></>}
      <span className="vd-mono">{b.acc}</span>
    </MdRowBox>
  );
}

// Read-only full record of a frozen version, laid out like the Details tab.
function VersionSnapshot({ data, reason }) {
  const bank = data.banks?.[0];
  const companyBanks = data.company_banks || (data.company_bank ? [data.company_bank] : []);
  return (
    <div className="vd-ver2-snap">
      {reason && <MdBanner icon="info">Reason: {reason}</MdBanner>}
      <MdKvGrid
        left={(
          <>
            <MdKv label="Vendor Code" mono value={data.code} />
            <MdKv label="Legal Name" value={data.legal_name || data.name} />
            <MdKv label="Entity Type" value={VENDOR_TYPE_LABEL[data.type] || data.type} />
            <MdKv label="Party Type" value={PARTY_TYPE_LABEL[data.party_type] || "Third Party"} />
            <MdKv label="Address" value={data.address} />
            <MdKv label="Relationship Tier" value={TIER_LABEL[data.relationship_tier] || "Standard"} />
            <MdKv label="Company Email" value={data.email} />
            <MdKv label="Company Phone" mono value={data.phone} />
            <MdKv label="Contact Person" value={data.contact ? `${data.contact}${data.contact_role ? ` (${data.contact_role})` : ""}` : ""} />
          </>
        )}
        right={(
          <>
            <MdKv label={data.type === "individual" ? "NIK / NPWP" : "NPWP"} mono value={data.tax_id} />
            <MdKv label="PKP Status" value={PKP_LABEL[data.pkp] || data.pkp} />
            <MdKv label="Withholding (PPh)" value={withholdingLabel(data.pph, !!data.tax_id)} />
            <MdKv label="Terms" value={termDays(data.payment_terms)} />
            <MdKv label="Currency" value={data.currency || "IDR"} />
            <MdKv label="Payable Account" value={(data.payable_accts || []).join(", ")} mono />
            <MdKv label="Vendor Bank" value={bank ? `${bank.name} ${bank.acc} a/n ${bank.holder || "-"}` : ""} />
            <MdKv label="Company Bank" value={companyBanks.map((b) => `${b.name} ${b.acc}`).join(", ")} />
            <MdKv label="Internal Note" value={data.notes} />
          </>
        )}
      />
    </div>
  );
}
