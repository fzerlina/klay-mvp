import { useState, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useVendors } from "../state/VendorsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useBills } from "../state/BillsContext";
import { CAT_LABELS } from "../data/labels";
import { TODAY, daysSince } from "../lib/clock";
import { formatDate } from "../lib/format";
import AiChatDrawer from "./AiChatDrawer";
import SummaryDrawer from "./SummaryDrawer";
import { computeVendorsInsights, makeVendorsAiContext } from "./ai-vendors-context";
import {
  MdListPage, MdToolbar, MdKebab, MdEmpty, MdPager, MdFooter, MdFilterDrawer,
  MdLifecyclePill, MdApproval, MdModal, MdIcon, usePaged,
} from "../components/MasterData";
import "./invoices-ledger.css";
import "./vendor-create.css";

// ── Vendor List (production Figma "Master Data" › Vendor List, 12 Dec 2026) ──
// Tabs by lifecycle, search + Filter drawer + Sort, table, dark footer that
// turns into the bulk bar on selection. Row and bulk actions follow the
// production kebab / summary-row variants per POV: the maker (ap.vendor.create
// / ap.vendor.edit) and the approver (ap.vendor.approve). A Finance Manager
// holding both sees the union.

const PAGE_SIZE = 20;

// "NET 30" → "30 Days" (production wording).
export function termDays(t) {
  const n = parseInt(String(t || "").replace(/\D/g, ""), 10);
  if (Number.isNaN(n)) return t || "-";
  return n === 0 ? "Due on receipt" : `${n} Days`;
}

// Approval key for display. A Draft has not been submitted ("Not submitted"),
// unless its last event is a rejection, which production shows as Rejected.
export function approvalKeyOf(v, changeLog) {
  if (v.status === "draft") {
    const last = changeLog?.[v.id]?.[0];
    return last && /^Rejected/.test(last.action) ? "rejected" : "draft";
  }
  return v.approval || "approved";
}

const TERM_OPTIONS = ["NET 7", "NET 14", "NET 15", "NET 30", "NET 45", "NET 60"];
// Production filter offers the two non-default tiers only.
const TIER_OPTIONS = [{ value: "strategic", label: "Strategic" }, { value: "at_risk", label: "In Dispute" }];
const SORTS = [
  { key: "name-asc", label: "Name A-Z" },
  { key: "name-desc", label: "Name Z-A" },
  { key: "code-asc", label: "Code A-Z" },
  { key: "code-desc", label: "Code Z-A" },
];
const EMPTY_FILTER = { terms: [], tier: [] };

function ChipGroup({ title, options, value, onChange }) {
  const set = new Set(value);
  const toggle = (v) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); onChange([...n]); };
  return (
    <div className="md-drawer-group">
      <h3>{title}</h3>
      <div className="vd-chips">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={set.has(o.value)}
            className={`vd-chip${set.has(o.value) ? " on" : ""}`} onClick={() => toggle(o.value)}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}

export default function VendorsPage() {
  const navigate = useNavigate();
  const { user, hasLevel, hasCapability } = useCurrentUser();
  // Onboarding is a discrete capability (roles.js): AP Staff holds it; the
  // Finance Manager is excluded by SoD (create + pay = fake-vendor fraud).
  const canCreateVendor = hasCapability("ap.vendor.create");
  // Maker POV: whoever keeps vendor records (create or edit).
  const canMaker = canCreateVendor || hasCapability("ap.vendor.edit");
  // Approver POV (Finance Manager, CFO) — SoD-separated from creating.
  const canApprove = hasCapability("ap.vendor.approve");
  const canBill = hasLevel("ap", "transact");
  const { vendors, changeLog, setVendorStatus, setVendorApproval, submitVendor, deleteVendor } = useVendors();
  const { bills } = useBills();

  const [tab, setTab] = useState("active");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("name-asc");
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [drawer, setDrawer] = useState(null); // draft filter while the drawer is open
  const [selected, setSelected] = useState(() => new Set());
  const [confirm, setConfirm] = useState(null); // { kind: "inactive" | "delete", ids }
  const [aiOpen, setAiOpen] = useState(false);
  const [aiSeedQuestion, setAiSeedQuestion] = useState(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2000);
  }

  const insights = useMemo(() => computeVendorsInsights(vendors), [vendors]);
  const aiContext = useMemo(() => makeVendorsAiContext(vendors), [vendors]);

  // Open AP per vendor (live bills) — carried into the CSV export.
  const apBalance = useMemo(() => {
    const m = {};
    for (const b of bills) if (b.pay !== "paid") m[b.vendor] = (m[b.vendor] || 0) + (b.sisa || 0);
    return m;
  }, [bills]);

  const counts = useMemo(() => {
    const c = { all: vendors.length, active: 0, inactive: 0, draft: 0 };
    for (const v of vendors) if (c[v.status] != null) c[v.status] += 1;
    return c;
  }, [vendors]);
  const tabs = [
    { key: "all", label: "All", count: counts.all },
    { key: "active", label: "Active", count: counts.active },
    { key: "inactive", label: "Inactive", count: counts.inactive },
    { key: "draft", label: "Draft", count: counts.draft },
  ];

  const filterCount = (filter.terms.length ? 1 : 0) + (filter.tier.length ? 1 : 0);
  const q = search.trim().toLowerCase();

  const rows = useMemo(() => {
    let list = tab === "all" ? vendors : vendors.filter((v) => v.status === tab);
    if (filter.terms.length) list = list.filter((v) => filter.terms.includes(v.payment_terms));
    if (filter.tier.length) list = list.filter((v) => filter.tier.includes(v.relationship_tier || "standard"));
    // Search: legal/display name, NPWP (full or digits only), code.
    if (q) {
      const qd = q.replace(/\D/g, "");
      list = list.filter((v) => (v.legal_name || "").toLowerCase().includes(q)
        || (v.name || "").toLowerCase().includes(q)
        || (v.code || "").toLowerCase().includes(q)
        || (v.tax_id && (v.tax_id.toLowerCase().includes(q) || (qd && v.tax_id.replace(/\D/g, "").includes(qd)))));
    }
    const nameOf = (v) => v.legal_name || v.name || "";
    const arr = [...list];
    if (sort === "name-asc") arr.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    else if (sort === "name-desc") arr.sort((a, b) => nameOf(b).localeCompare(nameOf(a)));
    else if (sort === "code-asc") arr.sort((a, b) => a.code.localeCompare(b.code));
    else if (sort === "code-desc") arr.sort((a, b) => b.code.localeCompare(a.code));
    return arr;
  }, [vendors, tab, filter, q, sort]);

  const { page, setPage, pageCount, pageRows, total } = usePaged(rows, PAGE_SIZE);
  const selectedRows = vendors.filter((v) => selected.has(v.id));

  // ── Actions per vendor + POV (production kebab, 12 Dec 2026) ─────────────
  const awaiting = (v) => v.status === "active" && v.approval === "pending_approval";
  function actionsFor(v) {
    const out = [];
    const isMaker = canMaker;
    if (v.status === "draft") {
      if (isMaker) {
        out.push({ label: "Edit", onClick: () => navigate(`/vendors/${v.id}/edit`) });
        out.push({ label: "Submit for Approval", onClick: () => doSubmit([v.id]) });
        if ((v.current_version || 0) === 0) out.push({ label: "Delete", danger: true, onClick: () => setConfirm({ kind: "delete", ids: [v.id] }) });
      }
      return out;
    }
    if (v.status === "active") {
      if (canApprove && awaiting(v)) out.push({ label: "Approve", onClick: () => doApprove([v.id]) });
      if (isMaker) {
        out.push({ label: "Edit", onClick: () => navigate(`/vendors/${v.id}/edit`) });
        if (canBill) out.push({ label: "Create New Bill", onClick: () => navigate(`/bills/new?vendor=${v.id}`) });
      }
      if (isMaker || canApprove) out.push({ label: "Make Inactive", danger: true, onClick: () => setConfirm({ kind: "inactive", ids: [v.id] }) });
      return out;
    }
    // inactive
    if (isMaker) out.push({ label: "Edit", onClick: () => navigate(`/vendors/${v.id}/edit`) });
    if (isMaker || canApprove) out.push({ label: "Reactivate", onClick: () => doReactivate([v.id]) });
    return out;
  }

  // Bulk actions = the ones every selected vendor allows (production summary row).
  function bulkKeysFor(v) {
    const k = new Set();
    if (v.status === "draft" && canMaker) k.add("submit");
    if (v.status === "active" && (canMaker || canApprove)) k.add("inactive");
    if (awaiting(v) && canApprove) k.add("approve");
    if (v.status === "inactive" && (canMaker || canApprove)) k.add("reactivate");
    return k;
  }
  const bulkKeys = selectedRows.length
    ? selectedRows.map(bulkKeysFor).reduce((acc, s) => new Set([...acc].filter((x) => s.has(x))))
    : new Set();

  const meta = { actor: user?.name };
  function doSubmit(ids) {
    ids.forEach((id) => submitVendor(id, meta));
    showToast(ids.length === 1 ? "Submitted — now Active, pending approval" : `${ids.length} vendors submitted for approval`);
    setSelected(new Set());
  }
  function doApprove(ids) {
    ids.forEach((id) => setVendorApproval(id, "approved", { ...meta, event: "Approved" }));
    showToast(ids.length === 1 ? "Vendor approved" : `${ids.length} vendors approved`);
    setSelected(new Set());
  }
  function doReactivate(ids) {
    ids.forEach((id) => setVendorStatus(id, "active", { ...meta, event: "Reactivated" }));
    showToast(ids.length === 1 ? "Vendor reactivated" : `${ids.length} vendors reactivated`);
    setSelected(new Set());
  }
  function runConfirm() {
    if (!confirm) return;
    if (confirm.kind === "inactive") {
      confirm.ids.forEach((id) => setVendorStatus(id, "inactive", { ...meta, event: "Deactivated" }));
      showToast(confirm.ids.length === 1 ? "Vendor made inactive" : `${confirm.ids.length} vendors made inactive`);
    } else {
      confirm.ids.forEach((id) => deleteVendor(id));
      showToast("Draft vendor deleted");
    }
    setSelected(new Set());
    setConfirm(null);
  }

  // ── Selection ───────────────────────────────────────────────────────────
  const pageIds = pageRows.map((v) => v.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const someOnPage = pageIds.some((id) => selected.has(id));
  const toggleAll = () => setSelected((prev) => {
    const n = new Set(prev);
    if (allOnPage) pageIds.forEach((id) => n.delete(id)); else pageIds.forEach((id) => n.add(id));
    return n;
  });
  const toggleOne = (id) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const changeTab = (k) => { setTab(k); setSelected(new Set()); setPage(1); };

  // ── Export (CSV) — visible page, or the selection ───────────────────────
  function exportCsv(list, label) {
    const headers = ["Code", "Legal Name", "Category", "Entity Type", "NPWP/NIK", "Terms", "Lifecycle", "Approval", "Contact", "Email", "Phone", "Address", "Last Transaction", "AP Balance"];
    const esc = (x) => { const s = String(x == null ? "" : x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [headers.join(",")];
    for (const v of list) {
      lines.push([v.code, v.legal_name || v.name, CAT_LABELS[v.category] || v.category, v.type, v.tax_id, termDays(v.payment_terms), v.status, approvalKeyOf(v, changeLog), v.contact, v.email, v.phone, v.address, v.lastTx, apBalance[v.id] || 0].map(esc).join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = `${TODAY.getFullYear()}${String(TODAY.getMonth() + 1).padStart(2, "0")}${String(TODAY.getDate()).padStart(2, "0")}`;
    a.href = url;
    a.download = `klay-vendors-${label}-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`${list.length} vendor${list.length === 1 ? "" : "s"} exported`);
  }

  // ── Empty states (production: search / filter / nothing yet) ────────────
  function emptyState() {
    if (q) return <MdEmpty icon="search" title={`No results for "${search.trim()}"`} body="No vendors match your search. Try different keywords." />;
    if (filterCount) {
      return (
        <MdEmpty icon="filter" title="No vendors match your filters" body="Try adjusting or clearing your filters to see more results."
          action={<button type="button" className="md-btn outline" onClick={() => setFilter(EMPTY_FILTER)}>Reset filter</button>} />
      );
    }
    if (vendors.length === 0) {
      return (
        <MdEmpty icon="building" title="No vendors yet" body="Add the people and companies you buy from, so bills and payments can name them."
          action={canCreateVendor && <button type="button" className="md-btn primary" onClick={() => navigate("/vendors/new")}><MdIcon name="plus" /> Create Vendor</button>} />
      );
    }
    const word = tab === "all" ? "" : `${tab} `;
    return <MdEmpty icon="building" title={`No ${word}vendors`} body={tab === "draft" ? "Vendors saved as a draft wait here until they are submitted for approval." : "Nothing to show on this tab."} />;
  }

  const footer = (
    <MdFooter selected={selectedRows.length} onClear={() => setSelected(new Set())} showing={total} noun="vendor">
      {selectedRows.length > 0 ? (
        <>
          <button type="button" className="md-footer-btn" onClick={() => exportCsv(selectedRows, "selected")}><MdIcon name="download" size="sm" /> Export {selectedRows.length} Selected</button>
          {bulkKeys.has("submit") && <button type="button" className="md-footer-btn solid" onClick={() => doSubmit(selectedRows.map((v) => v.id))}><MdIcon name="send" size="sm" /> Submit for Approval</button>}
          {bulkKeys.has("approve") && <button type="button" className="md-footer-btn solid" onClick={() => doApprove(selectedRows.map((v) => v.id))}><MdIcon name="check" size="sm" /> Approve</button>}
          {bulkKeys.has("reactivate") && <button type="button" className="md-footer-btn solid" onClick={() => doReactivate(selectedRows.map((v) => v.id))}><MdIcon name="restore" size="sm" /> Reactivate</button>}
          {bulkKeys.has("inactive") && !bulkKeys.has("approve") && <button type="button" className="md-footer-btn danger" onClick={() => setConfirm({ kind: "inactive", ids: selectedRows.map((v) => v.id) })}><MdIcon name="ban" size="sm" /> Make Inactive</button>}
        </>
      ) : (
        <button type="button" className="md-footer-btn" disabled={!pageRows.length} onClick={() => exportCsv(pageRows, tab)}><MdIcon name="download" size="sm" /> Export {pageRows.length} Visible</button>
      )}
    </MdFooter>
  );

  return (
    <>
      <MdListPage
        title="Vendor"
        subtitle="Manage your vendors and keep their details up to date."
        actions={(
          <button type="button" className="md-btn primary lg" disabled={!canCreateVendor}
            title={canCreateVendor ? undefined : "Requires the Create Vendors capability (AP Staff)"}
            onClick={() => canCreateVendor && navigate("/vendors/new")}>
            <MdIcon name="plus" /> Create Vendor
          </button>
        )}
        tabs={tabs}
        activeTab={tab}
        onTab={changeTab}
        footer={footer}
      >
        <MdToolbar
          search={search}
          onSearch={(s) => { setSearch(s); setPage(1); }}
          placeholder="Search vendor name, NPWP, or code"
          filterCount={filterCount}
          onFilter={() => setDrawer(filter)}
          sort={sort}
          sortOptions={SORTS}
          onSort={setSort}
          // Klay AI summary + chat over the vendor master (kept from the
          // prototype; production has no AI entry on this list).
          extra={<button type="button" className="md-btn ghost" onClick={() => setSummaryOpen(true)}>Ask Klay AI</button>}
        />

        <div className="md-table-card">
          {rows.length === 0 ? emptyState() : (
            <>
              <div className="md-table-scroll">
                <table className="md-table">
                  <thead>
                    <tr>
                      <th className="chk">
                        <input type="checkbox" className="md-check" aria-label="Select all on this page" checked={allOnPage}
                          ref={(el) => { if (el) el.indeterminate = !allOnPage && someOnPage; }} onChange={toggleAll} />
                      </th>
                      <th>Code</th>
                      <th>Legal Name</th>
                      <th>NPWP/NIK</th>
                      <th>Terms</th>
                      <th>Last Transaction</th>
                      <th>Lifecycle Status</th>
                      <th>Approval Status</th>
                      <th className="act">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((v) => {
                      const name = v.legal_name || v.name;
                      const stale = v.status === "active" && v.lastTx && daysSince(v.lastTx) > 60;
                      const items = actionsFor(v);
                      return (
                        <tr key={v.id} className={selected.has(v.id) ? "selected" : undefined} onClick={() => navigate(`/vendors/${v.id}`)}>
                          <td className="chk" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" className="md-check" aria-label={`Select ${name}`} checked={selected.has(v.id)} onChange={() => toggleOne(v.id)} />
                          </td>
                          <td className="code">{v.code}</td>
                          <td>
                            <div className="md-cell-name">
                              <span title={name}>{name}</span>
                              {v.relationship_tier === "at_risk" && <span className="md-tag" title={v.relationship_tier_note || undefined}>In Dispute</span>}
                            </div>
                          </td>
                          <td className="code">{v.tax_id || <span className="muted">-</span>}</td>
                          <td>{termDays(v.payment_terms)}</td>
                          <td>
                            {v.lastTx ? formatDate(v.lastTx) : <span className="muted">-</span>}
                            {/* Prototype signal kept: an active vendor gone quiet. */}
                            {stale && <div className="md-cell-sub">{daysSince(v.lastTx)} days ago</div>}
                          </td>
                          <td><MdLifecyclePill status={v.status} /></td>
                          <td><MdApproval status={approvalKeyOf(v, changeLog)} /></td>
                          <td className="act" onClick={(e) => e.stopPropagation()}>
                            {items.length > 0 && <MdKebab items={items} label={`Actions for ${name}`} />}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <MdPager page={page} pageCount={pageCount} onPage={setPage} total={total} pageSize={PAGE_SIZE} />
            </>
          )}
        </div>

        {/* Klay AI drawers (prototype feature), absolute to .lg-page. */}
        <div className={`ai-backdrop${aiOpen || summaryOpen ? " open" : ""}`}
          onClick={() => { setAiOpen(false); setSummaryOpen(false); }} aria-hidden={!(aiOpen || summaryOpen)} />
        <SummaryDrawer open={summaryOpen} insights={insights} onClose={() => setSummaryOpen(false)}
          onAsk={(question) => { setSummaryOpen(false); setAiSeedQuestion(question); setAiOpen(true); }} />
        <AiChatDrawer
          open={aiOpen}
          onClose={() => { setAiOpen(false); setAiSeedQuestion(null); }}
          initialQuestion={aiSeedQuestion}
          onConsumedInitialQuestion={() => setAiSeedQuestion(null)}
          context={aiContext}
          contextLabel="Vendors"
        />
      </MdListPage>

      {drawer && (
        <MdFilterDrawer
          onClose={() => setDrawer(null)}
          onReset={() => setDrawer(EMPTY_FILTER)}
          onApply={() => { setFilter(drawer); setDrawer(null); setPage(1); }}
        >
          <ChipGroup title="Terms" options={TERM_OPTIONS.map((t) => ({ value: t, label: termDays(t) }))} value={drawer.terms} onChange={(terms) => setDrawer({ ...drawer, terms })} />
          <ChipGroup title="Relationship Tier" options={TIER_OPTIONS} value={drawer.tier} onChange={(tier) => setDrawer({ ...drawer, tier })} />
        </MdFilterDrawer>
      )}

      {confirm && (
        <MdModal
          title={confirm.kind === "delete" ? "Delete this draft vendor?" : confirm.ids.length > 1 ? `Make ${confirm.ids.length} vendors inactive?` : "Make this vendor inactive?"}
          onClose={() => setConfirm(null)}
          actions={(
            <>
              <button type="button" className="md-btn outline neutral" onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="md-btn danger-solid" onClick={runConfirm}>{confirm.kind === "delete" ? "Delete" : "Make Inactive"}</button>
            </>
          )}
        >
          <p>
            {confirm.kind === "delete"
              ? "The draft is removed. It was never approved, so nothing has been posted against it."
              : "Inactive vendors can't be picked on new bills or purchase orders. Their history stays, and you can reactivate them later."}
          </p>
        </MdModal>
      )}

      {toast && <div className="vd-toast" role="status">{toast}</div>}
    </>
  );
}
