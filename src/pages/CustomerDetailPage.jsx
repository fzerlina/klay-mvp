import { useState, useMemo, useEffect } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useInvoices } from "../state/InvoicesContext";
import {
  useCustomers, arAcctLabel, shipsToBilling, customerApprovalKey, customerTermLabel,
  CUSTOMER_APPROVAL_TRIGGER_LABEL, CUSTOMER_FIELD_LABEL,
} from "../state/CustomersContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { WITHHOLDING, normalizePph } from "../data/labels";
import { formatDateEn } from "../lib/format";
import { workflowStatus, STATUS_LABEL, displayNo } from "../lib/invoiceStatus";
import { COA_BY_CODE } from "../data/seed/coa";
import RelationshipTierControl, { TIER_LABEL } from "../components/RelationshipTier";
import {
  MdDetailPage, MdVersion, MdKpis, MdCard, MdKvGrid, MdKv, MdAccount, MdRowBox, MdActionBar,
  MdBanner, MdTimeline, MdModal, MdEmpty, MdPill, MdLifecyclePill, MdApproval, MdIcon, mdIdr,
} from "../components/MasterData";
import "./customer-create.css";

// ── Customer Detail — production match (Figma "Master Data" › Customer Detail
// Page, 5659:412418, 12 Dec 2026). Header (back · code · name · tabs · version),
// KPI cards (Outstanding / Total Paid), Status & Identity, Contact, Payment &
// Tax, Attachment, Internal Note, and a sticky action bar that changes per
// lifecycle / approval status and per POV:
//   Staff    Draft → Delete · Edit · Submit for Approval
//            Active / Rejected → Make Inactive · Edit · Create New Invoice
//   Approver Pending approval → Make Inactive · Reject · Approve
// Tabs: Details / Invoice History / Payment History / Versions / Audit Trail.
// Kept from the prototype (production has none of these): credit hold, the
// company receiving account, the editable relationship tier, PPh 21 rate.

const TYPE_LABEL = { perusahaan: "Company (CV/PT/UD)", individu: "Individual" };
const PARTY_LABEL = { third_party: "Third Party", related_party: "Related Party" };
const TIER_TONE = { strategic: "success", standard: "neutral", at_risk: "danger" };

const HELP = {
  lifecycle: "Draft: not usable yet. Active: can be used on new invoices. Inactive: no new invoices.",
  approval: "Whether the current details have been signed off. A pending customer can be invoiced, but invoices can't post until it's approved.",
  tier: "A quick signal for how much attention a customer needs, from Strategic down to In Dispute.",
};
const GATED_TITLE = "Changing this field needs approval";

function digitsOnly(s) { return (s || "").replace(/\D/g, ""); }
function maskAcc(acc) { const d = digitsOnly(acc); return d.length > 4 ? `•••• ${d.slice(-4)}` : acc; }
function whtShort(c) { return WITHHOLDING[normalizePph(c.pph)]?.label || "-"; }
function whtRate(c) {
  const key = normalizePph(c.pph);
  const w = WITHHOLDING[key];
  if (key === "pph21") return c.pph21Rate != null ? `${c.pph21Rate}%` : null;
  if (w?.npwp) return c.npwp ? w.npwp : w.nonNpwp;
  return null;
}
const fmtDate = (d) => (d ? formatDateEn(d) : "-");
const fmtTs = (ts) => {
  if (!ts) return "-";
  const d = new Date(ts);
  return `${formatDateEn(ts)} (${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")})`;
};

// Human value for a versioned / logged field — used by Versions and Audit Trail.
const ALL_LABELS = { ...CUSTOMER_FIELD_LABEL, ...CUSTOMER_APPROVAL_TRIGGER_LABEL, company_bank: "Receiving account", status: "Lifecycle", approval: "Approval" };
function fieldValue(k, v) {
  if (v == null || v === "" || (Array.isArray(v) && v.length === 0)) return "-";
  switch (k) {
    case "creditLimit": return mdIdr(v);
    case "top": return customerTermLabel(v);
    case "type": return TYPE_LABEL[v] || v;
    case "partyType": return PARTY_LABEL[v] || v;
    case "pph": return WITHHOLDING[normalizePph(v)]?.label || v;
    case "pph21Rate": return `${v}%`;
    case "accts": return v.map((a) => arAcctLabel(a)).join(", ");
    case "defaultAcct": return arAcctLabel(v);
    case "relationship_tier": return TIER_LABEL[v] || v;
    case "contacts": return v.map((c) => c.name).filter(Boolean).join(", ") || "-";
    case "attachments": return v.map((a) => a.name).join(", ");
    case "company_bank": return `${v.name} ${maskAcc(v.acc)}`;
    default: return typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
  }
}

// One "old → new" line (Versions + Audit Trail, production).
function ChangeLine({ field, from, to }) {
  const isNew = from == null || from === "" || (Array.isArray(from) && !from.length);
  return (
    <div className="cu-change">
      <span className="cu-change-lbl">{ALL_LABELS[field] || field}</span>
      <span className="cu-change-val">
        {!isNew && <><s>{fieldValue(field, from)}</s><span className="cu-change-arrow">→</span></>}
        <span className="cu-change-to">{fieldValue(field, to)}</span>
        {isNew && <span className="cu-change-new">(New)</span>}
      </span>
    </div>
  );
}

// AR payment status as the invoice history shows it.
function payMeta(inv) {
  if (workflowStatus(inv) !== "POSTED") return null;
  if (inv.payStatus === "paid") return { tone: "success", label: "Paid" };
  if (inv.payStatus === "partial" || (inv.receipts || []).length) return { tone: "warning", label: "Partial Paid" };
  if (inv.payStatus === "overdue") return { tone: "danger", label: "Overdue" };
  return { tone: "", label: "Unpaid" };
}
const JOURNAL_PILL = { POSTED: "success", PENDING_REVIEW: "warning", APPROVED: "info", ON_HOLD: "danger", DRAFT: "neutral", CANCELED: "neutral" };

// Payments against one invoice: bank-matched receipts, else the "Payment
// received" audit entry on a seed invoice that is paid in full.
function paymentsOf(inv) {
  if ((inv.receipts || []).length) {
    return inv.receipts.map((r, i) => ({ key: `${inv.id}-r${i}`, ref: r.lineId || `RCV-${inv.id}-${i + 1}`, date: r.date, amount: r.amount || 0, reconciled: !!r.lineId }));
  }
  if (inv.payStatus === "paid") {
    const a = (inv.audit || []).find((e) => e.type === "paid");
    return [{ key: `${inv.id}-p`, ref: `RCV-${inv.id}`, date: a?.date || inv.due, amount: inv.total || 0, reconciled: false }];
  }
  return [];
}

export default function CustomerDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const {
    customerById, setCustomerStatus, submitCustomer, rejectCustomer, setCustomerApproval,
    setCustomerHold, setCompanyBank, deleteCustomer, changeLog, versionsOf,
  } = useCustomers();
  const { invoices } = useInvoices();
  const { user, hasCapability, hasLevel } = useCurrentUser();
  const customer = customerById(id);

  const canApprove = hasCapability("ar.customer.approve");
  const canTransact = hasLevel("ar", "transact");

  const [tab, setTab] = useState("details");
  const [dialog, setDialog] = useState(null);
  const [reason, setReason] = useState("");
  const [bankForm, setBankForm] = useState(null);
  const [openVer, setOpenVer] = useState(() => new Set(["pending"]));
  const [snapVer, setSnapVer] = useState(null);
  const [closedGroups, setClosedGroups] = useState(() => new Set());
  const [toast, setToast] = useState("");
  function flash(msg) { setToast(msg); setTimeout(() => setToast(""), 2200); }

  const invs = useMemo(() => (customer
    ? invoices.filter((inv) => inv.customer === customer.id && inv.approval !== "canceled").sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    : []), [invoices, customer]);
  const payGroups = useMemo(() => invs
    .map((inv) => {
      const pays = paymentsOf(inv);
      const paid = pays.reduce((s, p) => s + p.amount, 0);
      return { inv, pays, paid, outstanding: Math.max(0, (inv.total || 0) - paid) };
    })
    .filter((g) => g.pays.length), [invs]);
  const paymentCount = payGroups.reduce((s, g) => s + g.pays.length, 0);
  const totalPaid = payGroups.reduce((s, g) => s + g.paid, 0);
  // Outstanding = posted invoices not yet paid in full, less what's received.
  const outstanding = useMemo(() => invs
    .filter((inv) => workflowStatus(inv) === "POSTED" && inv.payStatus !== "paid")
    .reduce((s, inv) => s + Math.max(0, (inv.total || 0) - (inv.receipts || []).reduce((t, r) => t + (r.amount || 0), 0)), 0), [invs]);

  // ?hold=1 (from the list kebab) opens the credit-hold dialog straight away.
  useEffect(() => {
    if (params.get("hold") && customer && canApprove && !customer.on_hold) {
      setReason("");
      setDialog("hold");
      setParams({}, { replace: true });
    }
  }, [params, customer, canApprove, setParams]);

  if (!customer) {
    return (
      <div className="md-page">
        <MdEmpty icon="user" title="Customer not found" body="It may have been deleted, or the link is wrong."
          action={<button type="button" className="md-btn outline" onClick={() => navigate("/customers")}>Back to customers</button>} />
      </div>
    );
  }

  const vlist = versionsOf(customer.id);
  const log = changeLog[customer.id] || [];
  const appr = customerApprovalKey(customer);
  const isDraft = customer.status === "draft";
  const awaitingApproval = !isDraft && customer.approval === "pending_approval" && !customer.rejection;
  const hasPendingChange = awaitingApproval && vlist.length > 0;
  const name = customer.legalName || customer.name;
  const meta = { actor: user?.name };

  const creditUsed = customer.ar || 0;
  const creditPct = customer.creditLimit > 0 ? Math.round((creditUsed / customer.creditLimit) * 100) : 0;
  const overLimit = customer.creditLimit > 0 && creditUsed > customer.creditLimit;

  // ── Dialog actions ───────────────────────────────────────────────────────
  function openDialog(kind) { setReason(""); setDialog(kind); }
  function confirm() {
    const r = reason.trim();
    if (dialog === "inactive") {
      if (!r) return;
      setCustomerStatus(customer.id, "inactive", { ...meta, event: "Made inactive", reason: r });
      flash(`${name} is now inactive`);
    } else if (dialog === "reject") {
      if (!r) return;
      rejectCustomer(customer.id, { ...meta, reason: r });
      flash(`${name} rejected`);
    } else if (dialog === "hold") {
      if (r.length < 10) return;
      setCustomerHold(customer.id, true, { ...meta, reason: r });
      flash(`${name} placed on credit hold`);
    } else if (dialog === "approve") {
      setCustomerApproval(customer.id, "approved", { ...meta, event: "Approved" });
      flash(`${name} approved`);
    } else if (dialog === "delete") {
      deleteCustomer(customer.id);
      navigate("/customers");
      return;
    }
    setDialog(null);
  }
  function saveBank() {
    if (!bankForm.name.trim() || digitsOnly(bankForm.acc).length < 4) return;
    setCompanyBank(customer.id, { ...bankForm }, meta);
    flash("Receiving account updated");
    setBankForm(null);
  }

  // ── Version label in the header ──────────────────────────────────────────
  const versionNode = vlist.length
    ? <MdVersion label={vlist[0].versionId} note={hasPendingChange ? "with unapproved changes" : null} />
    : <MdVersion label="-" />;

  const tabs = [
    { key: "details", label: "Details" },
    { key: "invoices", label: "Invoice History", count: invs.length },
    { key: "payments", label: "Payment History", count: paymentCount },
    { key: "versions", label: "Versions" },
    { key: "audit", label: "Audit Trail" },
  ];

  // ── Action bar per status / POV ──────────────────────────────────────────
  const editBtn = canTransact && (
    <button type="button" className="md-btn outline lg" onClick={() => navigate(`/customers/${customer.id}/edit`)}><MdIcon name="edit" /> Edit</button>
  );
  const inactiveBtn = (canTransact || canApprove) && customer.status === "active" && (
    <button type="button" className="md-btn danger lg" onClick={() => openDialog("inactive")}><MdIcon name="ban" /> Make Inactive</button>
  );
  const holdBtn = canApprove && customer.status === "active" && (customer.on_hold
    ? <button type="button" className="md-btn outline neutral lg" onClick={() => { setCustomerHold(customer.id, false, meta); flash(`${name} released from credit hold`); }}><MdIcon name="lock" /> Release Hold</button>
    : <button type="button" className="md-btn outline neutral lg" onClick={() => openDialog("hold")}><MdIcon name="lock" /> Credit Hold</button>);
  let actions;
  if (isDraft) {
    actions = canTransact && (
      <>
        <button type="button" className="md-btn danger lg" onClick={() => openDialog("delete")}><MdIcon name="trash" /> Delete</button>
        {editBtn}
        <button type="button" className="md-btn primary lg" onClick={() => { submitCustomer(customer.id, meta); flash(`${name} submitted for approval`); }}><MdIcon name="send" /> Submit for Approval</button>
      </>
    );
  } else if (awaitingApproval && canApprove) {
    actions = (
      <>
        {inactiveBtn}
        <button type="button" className="md-btn danger lg" onClick={() => openDialog("reject")}><MdIcon name="x" /> Reject</button>
        <button type="button" className="md-btn primary lg" onClick={() => openDialog("approve")}><MdIcon name="check" /> Approve</button>
      </>
    );
  } else if (customer.status === "inactive") {
    actions = (
      <>
        {editBtn}
        {(canTransact || canApprove) && (
          <button type="button" className="md-btn primary lg" onClick={() => { setCustomerStatus(customer.id, "active", { ...meta, event: "Reactivated" }); flash(`${name} reactivated`); }}><MdIcon name="restore" /> Reactivate</button>
        )}
      </>
    );
  } else {
    actions = (
      <>
        {holdBtn}
        {inactiveBtn}
        {editBtn}
        {canTransact && !customer.rejection && (
          <button type="button" className="md-btn primary lg" onClick={() => navigate(`/invoices/new?customer=${customer.id}`)}><MdIcon name="bill" /> Create New Invoice</button>
        )}
      </>
    );
  }

  return (
    <>
      <MdDetailPage
        backLabel="Back to customers"
        onBack={() => navigate("/customers")}
        code={customer.code}
        title={name}
        titleExtra={isDraft ? <MdPill tone="neutral">Draft</MdPill> : null}
        tabs={tabs}
        activeTab={tab}
        onTab={setTab}
        version={versionNode}
        actionBar={<MdActionBar>{actions}</MdActionBar>}
      >
        {tab === "details" && (
          <>
            {customer.rejection && (
              <MdBanner tone="danger" icon="alert">
                <b>Rejected</b>
                <div>Reason for rejecting: {customer.rejection.reason || "-"}{customer.rejection.by ? ` · by ${customer.rejection.by}` : ""}</div>
              </MdBanner>
            )}
            {overLimit && (
              <MdBanner tone="danger" icon="alert">
                <b>Over Credit Limit</b>
                <div>Receivables (<span className="md-mono">{mdIdr(creditUsed)}</span>) are over the <span className="md-mono">{mdIdr(customer.creditLimit)}</span> credit limit. Review may be needed before posting new invoices.</div>
              </MdBanner>
            )}
            {customer.on_hold && (
              <MdBanner tone="warning" icon="lock">
                <b>Credit hold</b>
                <div>No new invoices should be issued until the hold is released.{customer.hold_reason ? ` Reason: ${customer.hold_reason}` : ""}</div>
              </MdBanner>
            )}

            {!isDraft && (
              <MdKpis items={[
                { label: "Outstanding (Open & Overdue)", value: mdIdr(outstanding) },
                { label: "Total Paid", value: mdIdr(totalPaid) },
              ]} />
            )}

            <MdCard title="Status & Identity">
              <MdKvGrid
                left={(
                  <>
                    <MdKv label="Lifecycle Status" help={HELP.lifecycle}><MdLifecyclePill status={customer.status} /></MdKv>
                    <MdKv label="Approval Status" help={HELP.approval}>{appr === "draft" ? null : <MdApproval status={appr} variant="pill" />}</MdKv>
                    <MdKv label="Latest Approved Version" mono value={vlist[0]?.versionId} />
                    <MdKv label="Relationship Tier" help={HELP.tier}>
                      <span className="cu-tier">
                        {(customer.relationship_tier || "standard") === "standard" && <MdPill tone="neutral">Standard</MdPill>}
                        <RelationshipTierControl customerId={customer.id} />
                      </span>
                    </MdKv>
                    {customer.on_hold && <MdKv label="Credit Hold" value={customer.hold_reason || "On hold"} />}
                  </>
                )}
                right={(
                  <>
                    <MdKv label="Customer Code" mono value={customer.code} />
                    <MdKv label="Legal Name" verified value={name} />
                    <MdKv label="Entity Type" value={TYPE_LABEL[customer.type] || customer.type} />
                    <MdKv label="Party Type" value={PARTY_LABEL[customer.partyType] || "Third Party"} />
                    <MdKv label={customer.type === "individu" ? "NIK / NPWP" : "NPWP"} verified mono value={customer.npwp} />
                    <MdKv label="Billing Address" verified value={customer.address} />
                    <MdKv label="Shipping Address" verified value={shipsToBilling(customer) ? (customer.address ? "Same as billing address" : "") : customer.shippingAddress} />
                  </>
                )}
              />
            </MdCard>

            <ContactCard customer={customer} />

            <MdCard title="Payment & Tax">
              <MdKvGrid
                left={(
                  <>
                    <MdKv label="Terms" verified value={customerTermLabel(customer.top)} />
                    <MdKv label="Currency"><MdPill tone="neutral">{customer.currency || "IDR"}</MdPill></MdKv>
                    <MdKv label="Credit Limit" verified>
                      {customer.creditLimit > 0 ? (
                        <span className="cu-inline">
                          <span className="md-mono">{mdIdr(customer.creditLimit, { currency: "" })}</span>
                          {overLimit && <MdPill tone="danger" size="sm">Over Limit</MdPill>}
                        </span>
                      ) : null}
                    </MdKv>
                    <MdKv label="Credit Used">
                      <span className={`md-mono${overLimit ? " cu-over" : ""}`}>
                        {mdIdr(creditUsed, { currency: "" })}
                        {customer.creditLimit > 0 && <span className="cu-pct"> ({creditPct}%)</span>}
                      </span>
                    </MdKv>
                  </>
                )}
                right={(
                  <>
                    <MdKv label="Withholding (PPh)" verified>
                      <span className="cu-inline">
                        <MdPill tone="neutral">{whtShort(customer)}</MdPill>
                        {whtRate(customer) && <span className="cu-pct">{whtRate(customer)}</span>}
                      </span>
                    </MdKv>
                    <MdKv label="Free Trade Zone"><MdPill tone="neutral">{customer.freeTradeZone ? "Yes" : "No"}</MdPill></MdKv>
                    <MdKv label="Receivable Account" verified>
                      <span className="cu-accts">
                        {(customer.accts || []).map((a) => (
                          <span key={a} className="cu-inline">
                            <MdAccount code={a} name={COA_BY_CODE[a]?.name} />
                            {customer.accts.length > 1 && a === customer.defaultAcct && <MdPill tone="info" size="sm">Default</MdPill>}
                          </span>
                        ))}
                      </span>
                    </MdKv>
                  </>
                )}
              />
            </MdCard>

            {/* Receiving account — our own house account, kept from the prototype.
                Logged, not approval-gated (it's ours, not the customer's). */}
            <MdCard
              title="Receiving Account"
              sub="The company account this customer pays into."
              actions={canApprove && (
                <button type="button" className="md-btn outline sm" onClick={() => setBankForm({ name: "", branch: "", acc: "", holder: "", ...(customer.company_bank || {}) })}>
                  {customer.company_bank ? "Change" : "Set account"}
                </button>
              )}
            >
              {customer.company_bank ? (
                <MdRowBox icon="bank" side={<span>a/n {customer.company_bank.holder || "-"}</span>}>
                  <b>{customer.company_bank.name}</b>
                  {customer.company_bank.branch && <span className="muted">{customer.company_bank.branch}</span>}
                  <span className="sep" />
                  <span className="md-mono">{maskAcc(customer.company_bank.acc)}</span>
                </MdRowBox>
              ) : <span className="muted">-</span>}
            </MdCard>

            <MdCard title="Attachment">
              {(customer.attachments || []).length ? (
                ["company_profile", "other"].map((kind) => {
                  const files = customer.attachments.filter((a) => (a.kind || "other") === kind);
                  if (!files.length) return null;
                  return (
                    <div key={kind} className="cu-attach-group">
                      <div className="cu-attach-lbl">{kind === "company_profile" ? "Company Profile" : "Others"}</div>
                      {files.map((f) => (
                        <MdRowBox key={f.name} icon="file">
                          <span>{f.name}</span>{f.size && <span className="md-file-size">• {f.size}</span>}
                        </MdRowBox>
                      ))}
                    </div>
                  );
                })
              ) : <span className="muted">-</span>}
            </MdCard>

            <MdCard title="Internal Note">
              <div className="cu-note">{customer.notes || "-"}</div>
            </MdCard>
          </>
        )}

        {tab === "invoices" && (
          <MdCard title="Invoice History">
            {invs.length === 0 ? (
              <MdEmpty icon="bill" title="No invoice yet" body="Invoices for this customer will appear here." />
            ) : (
              <table className="md-mini-table cu-hist">
                <thead>
                  <tr><th>Reference</th><th>Invoice Date</th><th>Journal Status</th><th>Payment Status</th><th className="num">Total (IDR)</th><th aria-label="Open" /></tr>
                </thead>
                <tbody>
                  {invs.map((inv) => {
                    const ws = workflowStatus(inv);
                    const pm = payMeta(inv);
                    return (
                      <tr key={inv.id} className="click" onClick={() => navigate(`/invoices/${inv.id}`)}>
                        <td>
                          <div className="md-mono">{displayNo(inv)}</div>
                          {inv.custPO && <div className="cu-sub">Customer PO: {inv.custPO}</div>}
                        </td>
                        <td>{fmtDate(inv.date)}</td>
                        <td><MdPill tone={JOURNAL_PILL[ws] || "neutral"}>{STATUS_LABEL[ws] || ws}</MdPill></td>
                        <td>{pm ? <span className={`md-dot ${pm.tone}`}>{pm.label}</span> : <span className="muted">-</span>}</td>
                        <td className="num">{mdIdr(inv.total || 0, { currency: "" })}</td>
                        <td className="cu-open"><OpenIcon /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </MdCard>
        )}

        {tab === "payments" && (
          <MdCard title="Payment History">
            {payGroups.length === 0 ? (
              <MdEmpty icon="card" title="No transactions yet" body="Payments received from this customer will appear here." />
            ) : (
              <table className="md-mini-table cu-hist">
                <thead>
                  <tr><th style={{ width: 28 }} /><th>Reference</th><th>Payment Status</th><th>Payment Date</th><th>Company Bank Account</th><th className="num">Payment Amount (IDR)</th><th className="num">Outstanding (IDR)</th><th aria-label="Open" /></tr>
                </thead>
                <tbody>
                  {payGroups.map(({ inv, pays, outstanding: left }) => {
                    const open = !closedGroups.has(inv.id);
                    const pm = payMeta(inv);
                    const bank = customer.company_bank;
                    return [
                      <tr key={inv.id} className="cu-group">
                        <td>
                          <button type="button" className="cu-caret" aria-expanded={open} aria-label={open ? "Collapse" : "Expand"}
                            onClick={() => setClosedGroups((s) => { const n = new Set(s); if (n.has(inv.id)) n.delete(inv.id); else n.add(inv.id); return n; })}>
                            <MdIcon name={open ? "chevronUp" : "chevron"} size="sm" />
                          </button>
                        </td>
                        <td><div className="md-mono">{displayNo(inv)}</div></td>
                        <td>{pm && <span className={`md-dot ${pm.label === "Paid" ? "success" : "warning"}`}>{pm.label === "Paid" ? "Paid" : "Partial Paid"}</span>}</td>
                        <td /><td /><td />
                        <td className="num">{mdIdr(left, { currency: "" })}</td>
                        <td />
                      </tr>,
                      ...(open ? pays.map((p) => (
                        <tr key={p.key} className="click" onClick={() => navigate(`/invoices/${inv.id}`)}>
                          <td />
                          <td className="md-mono">{p.ref}</td>
                          <td />
                          <td>{fmtDate(p.date)}</td>
                          <td>
                            {bank ? (
                              <>
                                <div>{bank.name} <span className="md-mono">{maskAcc(bank.acc)}</span></div>
                                <div className="cu-sub">a/n {bank.holder || "-"}</div>
                              </>
                            ) : <span className="muted">-</span>}
                          </td>
                          <td className="num">
                            {mdIdr(p.amount, { currency: "" })}
                            <div><span className={`md-tag ${p.reconciled ? "cu-tag-strategic" : "warning"}`}>{p.reconciled ? "Reconciled" : "Not Reconciled"}</span></div>
                          </td>
                          <td />
                          <td className="cu-open"><OpenIcon /></td>
                        </tr>
                      )) : []),
                    ];
                  })}
                </tbody>
              </table>
            )}
          </MdCard>
        )}

        {tab === "versions" && (
          <VersionsTab
            customer={customer}
            vlist={vlist}
            pending={awaitingApproval}
            openVer={openVer}
            setOpenVer={setOpenVer}
            snapVer={snapVer}
            setSnapVer={setSnapVer}
          />
        )}

        {tab === "audit" && (
          <MdCard title="Audit Trail">
            <MdTimeline items={auditItems(log, vlist)} />
          </MdCard>
        )}
      </MdDetailPage>

      {/* ── Dialogs (production copy) ── */}
      {dialog === "inactive" && (
        <ReasonModal
          title="Make this customer inactive?"
          body="Once it's inactivated, your team won't be able to create new invoices for this customer. Invoices already created stay active and can still be paid, and you can reactivate the customer anytime."
          label="Reason For Inactivating" placeholder="Put a reason for inactivating…"
          reason={reason} setReason={setReason} confirmLabel="Make Inactive"
          onClose={() => setDialog(null)} onConfirm={confirm} disabled={!reason.trim()}
        />
      )}
      {dialog === "reject" && (
        <ReasonModal
          title="Reject this customer?"
          body="The customer will be sent back to the person who submitted it. Your reason will help them fix what's needed and resubmit."
          label="Reason For Rejecting" placeholder="Explain what needs to be fixed before resubmitting…"
          reason={reason} setReason={setReason} confirmLabel="Reject"
          onClose={() => setDialog(null)} onConfirm={confirm} disabled={!reason.trim()}
        />
      )}
      {dialog === "hold" && (
        <ReasonModal
          title={`Place ${name} on credit hold?`}
          body="No new invoices should be issued until the hold is released. Use it for over-limit exposure, bad-debt risk, or an open dispute."
          label="Reason For Credit Hold" placeholder="e.g. AR far exceeds the credit limit — pausing new orders until paid down"
          reason={reason} setReason={setReason} confirmLabel="Place on Hold" hint="At least 10 characters."
          onClose={() => setDialog(null)} onConfirm={confirm} disabled={reason.trim().length < 10}
        />
      )}
      {dialog === "approve" && (
        <MdModal title="Approve this customer?" onClose={() => setDialog(null)} actions={(
          <>
            <button type="button" className="md-btn outline" onClick={() => setDialog(null)}>Cancel</button>
            <button type="button" className="md-btn primary" onClick={confirm}><MdIcon name="check" /> Approve</button>
          </>
        )}>
          <p>{hasPendingChange
            ? "The changed details become the customer's new approved version. Invoices posted before stay on the version they used."
            : "The customer's details are signed off and its invoices can be posted."}</p>
        </MdModal>
      )}
      {dialog === "delete" && (
        <MdModal title="Delete this customer?" onClose={() => setDialog(null)} actions={(
          <>
            <button type="button" className="md-btn outline" onClick={() => setDialog(null)}>Cancel</button>
            <button type="button" className="md-btn danger-solid" onClick={confirm}>Delete Customer</button>
          </>
        )}>
          <p>This customer will be permanently removed from your list. This can't be undone.</p>
        </MdModal>
      )}
      {bankForm && (
        <MdModal title={customer.company_bank ? "Change receiving account" : "Set receiving account"} onClose={() => setBankForm(null)} actions={(
          <>
            <button type="button" className="md-btn outline" onClick={() => setBankForm(null)}>Cancel</button>
            <button type="button" className="md-btn primary" disabled={!bankForm.name.trim() || digitsOnly(bankForm.acc).length < 4} onClick={saveBank}>Save account</button>
          </>
        )}>
          <p>The company account this customer's invoices are paid <b>into</b>. It's our own account, so the change is logged but doesn't need approval.</p>
          <div className="cu-modal-grid">
            <label className="md-field"><span className="md-label">Bank name</span><input className="md-input" value={bankForm.name} onChange={(e) => setBankForm({ ...bankForm, name: e.target.value })} placeholder="BCA / Mandiri / BNI…" autoFocus /></label>
            <label className="md-field"><span className="md-label">Branch</span><input className="md-input" value={bankForm.branch} onChange={(e) => setBankForm({ ...bankForm, branch: e.target.value })} placeholder="KCU Sudirman" /></label>
            <label className="md-field"><span className="md-label">Account number</span><input className="md-input mono" value={bankForm.acc} onChange={(e) => setBankForm({ ...bankForm, acc: e.target.value })} placeholder="123-456-7890" /></label>
            <label className="md-field"><span className="md-label">Account holder</span><input className="md-input" value={bankForm.holder} onChange={(e) => setBankForm({ ...bankForm, holder: e.target.value })} placeholder="Registered account name" /></label>
          </div>
        </MdModal>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </>
  );
}

// "Open" mark on history rows (the kit has no external-link icon).
function OpenIcon() {
  return (
    <svg className="md-ic cu-open-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  );
}

function ReasonModal({ title, body, label, placeholder, reason, setReason, confirmLabel, onClose, onConfirm, disabled, hint }) {
  return (
    <MdModal title={title} onClose={onClose} actions={(
      <>
        <button type="button" className="md-btn outline" onClick={onClose}>Cancel</button>
        <button type="button" className="md-btn danger-solid" disabled={disabled} onClick={onConfirm}>{confirmLabel}</button>
      </>
    )}>
      <p>{body}</p>
      <div className="md-field">
        <label className="md-label" htmlFor="cu-reason">{label}</label>
        <textarea id="cu-reason" className="md-textarea" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} autoFocus />
        <div className="cu-modal-foot">
          {hint ? <span className="md-hint">{hint}</span> : <span />}
          <span className="md-counter">{reason.length}/300</span>
        </div>
      </div>
    </MdModal>
  );
}

// Contact card: the company's own lines, then each contact person (production).
function ContactCard({ customer }) {
  const people = (customer.contacts || []).filter((c) => c.name);
  const primary = people[0];
  // Seed customers carry no company lines — fall back to the finance inbox /
  // primary contact so the Company Contact row is never empty.
  const email = customer.companyEmail || primary?.emailFin || "";
  const phone = customer.companyPhone || "";
  const mobile = customer.companyMobile || "";
  const hasCompany = email || phone || mobile;
  return (
    <MdCard title="Contact">
      {!hasCompany && !people.length && <span className="muted">-</span>}
      {hasCompany && (
        <MdRowBox icon="building" side={(
          <>
            {email && <span className="cu-inline"><MdIcon name="mail" size="sm" /> {email}</span>}
            {phone && <><span className="sep" /><span className="cu-inline md-mono"><MdIcon name="phone" size="sm" /> {phone}</span></>}
            {mobile && <><span className="sep" /><span className={`cu-inline md-mono${customer.companyMobileWa ? " cu-wa" : ""}`} title={customer.companyMobileWa ? "Also WhatsApp" : undefined}><MdIcon name="mobile" size="sm" /> {mobile}</span></>}
          </>
        )}>
          <b>Company Contact</b>
        </MdRowBox>
      )}
      {people.map((p, i) => (
        <MdRowBox key={`${p.name}-${i}`} icon="user" side={(
          <>
            {p.email && <span className="cu-inline"><MdIcon name="mail" size="sm" /> {p.email}</span>}
            {p.phone && <><span className="sep" /><span className={`cu-inline md-mono${p.waSame ? " cu-wa" : ""}`} title={p.waSame ? "Also WhatsApp" : undefined}><MdIcon name="phone" size="sm" /> {p.phone}</span></>}
          </>
        )}>
          <b>Contact Person</b>
          <span className="sep" />
          <span>{p.name}</span>
          {p.title && p.title !== "—" && <span className="muted">({p.title})</span>}
        </MdRowBox>
      ))}
    </MdCard>
  );
}

// Versions tab (production): one card per version, newest first. A pending
// change on an approved customer shows on top as "Pending Approval", diffed
// against the current approved version. Expand → changed fields (old → new)
// + "Show full snapshot".
const SNAP_FIELDS = ["code", "legalName", "type", "partyType", "npwp", "address", "shippingAddress", "top", "currency", "creditLimit", "pph", "pph21Rate", "freeTradeZone", "accts", "defaultAcct", "relationship_tier", "notes"];
function diffOf(prev, next) {
  if (!prev) return [];
  return SNAP_FIELDS.concat(["contacts", "attachments", "companyEmail", "companyPhone", "companyMobile", "company_bank"])
    .filter((k) => JSON.stringify(prev[k] ?? null) !== JSON.stringify(next[k] ?? null))
    .map((k) => ({ field: k, from: prev[k], to: next[k] }));
}

function VersionsTab({ customer, vlist, pending, openVer, setOpenVer, snapVer, setSnapVer }) {
  const cards = [];
  if (pending) {
    const prev = vlist[0]?.data;
    cards.push({
      key: "pending", id: vlist.length ? `${customer.code}·v${vlist.length + 1}` : `${customer.code}·v1`,
      pill: <MdPill tone="warning">Pending Approval</MdPill>,
      meta: prev ? <><b>{diffOf(prev, customer).length} changes</b> <span className="muted">from {vlist[0].versionId}</span></> : "Awaiting its first approval",
      changes: diffOf(prev, customer), data: customer,
    });
  }
  vlist.forEach((v, i) => {
    const prev = vlist[i + 1]?.data;
    const changes = prev ? diffOf(prev, v.data) : [];
    cards.push({
      key: v.versionId, id: v.versionId,
      pill: i === 0 ? <MdPill tone="success">Current</MdPill> : (v.version === 1 ? <MdPill tone="neutral">Initial Version</MdPill> : null),
      meta: (
        <>
          {prev && <><b>{changes.length} changes</b> <span className="muted">from {vlist[i + 1].versionId}</span><span className="cu-dotsep" /></>}
          Approved {formatDateEn(v.approvedAt)}{v.approvedBy ? ` by ${v.approvedBy}` : ""}
        </>
      ),
      changes, data: v.data, reason: v.reason,
    });
  });
  if (!cards.length) {
    return <MdCard><MdEmpty icon="file" title="No versions yet" body="A version is saved each time this customer is approved." /></MdCard>;
  }
  const toggle = (k) => setOpenVer((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return cards.map((c) => {
    const open = openVer.has(c.key);
    return (
      <section key={c.key} className="md-card cu-ver">
        <button type="button" className="cu-ver-head" aria-expanded={open} onClick={() => toggle(c.key)}>
          <span className="md-mono cu-ver-id">{c.id}</span>
          {c.pill}
          <MdIcon name={open ? "chevronUp" : "chevron"} className="cu-ver-caret" />
        </button>
        <div className="cu-ver-meta">{c.meta}</div>
        {open && (
          <div className="cu-ver-body">
            {c.reason && <div className="cu-sub">Reason: {c.reason}</div>}
            {c.changes.length > 0 && c.changes.map((ch) => <ChangeLine key={ch.field} {...ch} />)}
            <button type="button" className="md-link" onClick={() => setSnapVer(snapVer === c.key ? null : c.key)}>
              {snapVer === c.key ? "Hide full snapshot" : "Show full snapshot"} <MdIcon name={snapVer === c.key ? "chevronUp" : "chevron"} size="sm" />
            </button>
            {snapVer === c.key && (
              <div className="cu-snap">
                <MdKvGrid
                  left={SNAP_FIELDS.slice(0, 9).map((k) => <MdKv key={k} label={ALL_LABELS[k] || k} value={fieldValue(k, c.data[k])} />)}
                  right={SNAP_FIELDS.slice(9).map((k) => <MdKv key={k} label={ALL_LABELS[k] || k} value={fieldValue(k, c.data[k])} />)}
                />
              </div>
            )}
          </div>
        )}
      </section>
    );
  });
}

// Audit Trail: the session change log, plus the approvals that came with the
// seed (imported records) so the trail is never empty for an approved customer.
function auditItems(log, vlist) {
  const tone = (a) => (/reject|inactive|hold/i.test(a) ? "danger" : /approved|reactivat|released/i.test(a) ? "success" : /pending|submitted|sensitive/i.test(a) ? "warning" : "info");
  const items = log.map((e, i) => ({
    key: `l${i}`,
    title: e.action,
    tone: tone(e.action),
    meta: `by ${e.actor || "—"} • ${fmtTs(e.ts)}`,
    body: (e.changes?.length || e.detail) ? (
      <>
        {e.changes?.length ? e.changes.map((ch) => <ChangeLine key={ch.field} {...ch} />) : <span>{e.detail}</span>}
      </>
    ) : null,
  }));
  vlist
    .filter((v) => !log.some((e) => (e.detail || "").includes(v.versionId)))
    .forEach((v) => items.push({ key: v.versionId, title: v.version === 1 ? "Approved customer" : `Approved changes (${v.versionId})`, tone: "success", meta: `by ${v.approvedBy || "—"} • ${fmtDate(v.approvedAt)}` }));
  return items;
}
