import { useState, useMemo, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useCustomers, customerApprovalKey, customerTermLabel } from "../state/CustomersContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { TODAY } from "../lib/clock";
import AiChatDrawer from "./AiChatDrawer";
import SummaryDrawer from "./SummaryDrawer";
import { computeCustomersInsights, makeCustomersAiContext } from "./ai-customers-context";
import {
  MdListPage, MdToolbar, MdKebab, MdEmpty, MdPager, MdFooter, MdFilterDrawer,
  MdLifecyclePill, MdApproval, MdIcon, MdModal, mdIdr, usePaged,
} from "../components/MasterData";
import "./modules.css";
import "./invoices-ledger.css"; // Klay AI drawer backdrop
import "./customer-create.css";

// ── Customer List — production match (Figma "Master Data" › Customer List,
// 5659:431133, 12 Dec 2026). Built on the Master Data kit: tabs All / Active /
// Inactive / Draft, search + Filter drawer + Sort by, a checkbox table, row
// kebab, dark footer with bulk actions and "Export N Visible".
// Staff POV vs Approver POV follows the capabilities in roles.js: creating /
// editing is ar transact + ar.customer.create; Approve is ar.customer.approve
// (Finance Manager, CFO). The approver-only POV has no Draft tab (production).

const SORT_OPTIONS = [
  { key: "name-asc", label: "Name A-Z" },
  { key: "name-desc", label: "Name Z-A" },
  { key: "code-asc", label: "Code A-Z" },
  { key: "code-desc", label: "Code Z-A" },
];

// Filter drawer chips (production: Terms + Relationship Tier). Terms come from
// the customers actually on file so a chip never filters to nothing.
const TIER_CHIPS = [
  { value: "strategic", label: "Strategic" },
  { value: "at_risk", label: "In Dispute" },
];
const EMPTY_FILTERS = { terms: [], tier: [] };

// Credit exposure tag under the limit: amber from 80% used, red over the limit.
function creditTag(c) {
  const limit = c.creditLimit || 0;
  if (limit <= 0) return null;
  const pct = Math.round(((c.ar || 0) / limit) * 100);
  if (pct > 100) return { tone: "", label: "Over Limit" };
  if (pct >= 80) return { tone: "warning", label: `${pct}% Used` };
  return null;
}

function nameOf(c) { return c.legalName || c.name || ""; }

function ChipGroup({ title, options, value, onChange }) {
  const set = new Set(value);
  const toggle = (v) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); onChange([...n]); };
  return (
    <div className="md-drawer-group">
      <h3>{title}</h3>
      <div className="cu-chips">
        {options.map((o) => (
          <button key={o.value} type="button" className={`cu-chip${set.has(o.value) ? " on" : ""}`} aria-pressed={set.has(o.value)} onClick={() => toggle(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function CustomersPage() {
  const navigate = useNavigate();
  const { user, hasLevel, hasCapability } = useCurrentUser();
  const canTransact = hasLevel("ar", "transact");
  // Onboarding a customer is a discrete capability (roles.js): AR Staff holds it.
  const canCreateCustomer = hasCapability("ar.customer.create");
  // Approve / credit hold are the approver control — SoD-separated from creating.
  const canApprove = hasCapability("ar.customer.approve");
  // Approver-only POV (no create rights) doesn't see drafts — production.
  const showDraftTab = canCreateCustomer || canTransact;
  const { customers, setCustomerStatus, setCustomerApproval, submitCustomer, setCustomerHold, deleteCustomer } = useCustomers();

  const [tab, setTab] = useState("active");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("name-asc");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [drawer, setDrawer] = useState(null); // draft filters while the drawer is open
  const [selected, setSelected] = useState(() => new Set());
  const [dialog, setDialog] = useState(null); // { kind: "inactive"|"delete", ids }
  const [reason, setReason] = useState("");

  const [aiOpen, setAiOpen] = useState(false);
  const [aiSeedQuestion, setAiSeedQuestion] = useState(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const insights = useMemo(() => computeCustomersInsights(customers), [customers]);
  const aiContext = useMemo(() => makeCustomersAiContext(customers), [customers]);
  function askAi(question) { setSummaryOpen(false); setAiSeedQuestion(question); setAiOpen(true); }

  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2000);
  }

  // ── Tabs (by lifecycle status) ─────────────────────────────────────────
  const visibleCustomers = useMemo(
    () => (showDraftTab ? customers : customers.filter((c) => c.status !== "draft")),
    [customers, showDraftTab],
  );
  const counts = useMemo(() => {
    const n = { all: visibleCustomers.length, active: 0, inactive: 0, draft: 0 };
    for (const c of visibleCustomers) if (n[c.status] != null) n[c.status] += 1;
    return n;
  }, [visibleCustomers]);
  const tabs = [
    { key: "all", label: "All", count: counts.all },
    { key: "active", label: "Active", count: counts.active },
    { key: "inactive", label: "Inactive", count: counts.inactive },
    ...(showDraftTab ? [{ key: "draft", label: "Draft", count: counts.draft }] : []),
  ];

  const termOptions = useMemo(() => {
    const seen = new Map();
    for (const c of customers) if (c.top && !seen.has(c.top)) seen.set(c.top, parseInt(String(c.top).replace(/\D/g, ""), 10) || 0);
    return [...seen.entries()].sort((a, b) => a[1] - b[1]).map(([value]) => ({ value, label: customerTermLabel(value) }));
  }, [customers]);

  const filterCount = (filters.terms.length ? 1 : 0) + (filters.tier.length ? 1 : 0);
  const q = search.trim().toLowerCase();

  const rows = useMemo(() => {
    let list = tab === "all" ? visibleCustomers : visibleCustomers.filter((c) => c.status === tab);
    if (filters.terms.length) list = list.filter((c) => filters.terms.includes(c.top));
    if (filters.tier.length) list = list.filter((c) => filters.tier.includes(c.relationship_tier || "standard"));
    if (q) {
      // Search: legal / display name, customer code, NPWP (with or without punctuation).
      const qDigits = q.replace(/\D/g, "");
      list = list.filter((c) =>
        (c.name || "").toLowerCase().includes(q)
        || (c.legalName || "").toLowerCase().includes(q)
        || (c.code || "").toLowerCase().includes(q)
        || (c.npwp && (c.npwp.toLowerCase().includes(q) || (qDigits.length >= 3 && c.npwp.replace(/\D/g, "").includes(qDigits)))));
    }
    const arr = [...list];
    if (sort === "name-asc") arr.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    else if (sort === "name-desc") arr.sort((a, b) => nameOf(b).localeCompare(nameOf(a)));
    else if (sort === "code-asc") arr.sort((a, b) => a.code.localeCompare(b.code));
    else if (sort === "code-desc") arr.sort((a, b) => b.code.localeCompare(a.code));
    return arr;
  }, [visibleCustomers, tab, filters, q, sort]);

  const { page, setPage, pageCount, pageRows, pageSize, total } = usePaged(rows, 20);

  // Selection is per view — changing tab, search or filters clears it.
  useEffect(() => { setSelected(new Set()); }, [tab, q, filters]);
  const allOnPage = pageRows.length > 0 && pageRows.every((r) => selected.has(r.id));
  const toggleAll = () => setSelected((prev) => {
    const n = new Set(prev);
    if (allOnPage) pageRows.forEach((r) => n.delete(r.id)); else pageRows.forEach((r) => n.add(r.id));
    return n;
  });
  const toggleOne = (id) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectedRows = rows.filter((r) => selected.has(r.id));

  // Bulk actions (production): staff → Make Inactive on active rows; approver →
  // Approve on rows awaiting approval.
  const bulkInactive = canTransact ? selectedRows.filter((c) => c.status === "active") : [];
  const bulkApprove = canApprove ? selectedRows.filter((c) => c.status === "active" && c.approval === "pending_approval" && !c.rejection) : [];

  // ── Export (CSV of the visible page, or of the selection) ──────────────
  function exportCsv(list, label) {
    const headers = ["Code", "Legal Name", "NPWP/NIK", "Terms", "Credit Limit (IDR)", "Credit Used (IDR)", "Lifecycle Status", "Approval Status", "Relationship Tier", "Credit Hold"];
    const esc = (v) => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [headers.join(",")];
    for (const c of list) {
      lines.push([c.code, nameOf(c), c.npwp || "", customerTermLabel(c.top), c.creditLimit || 0, c.ar || 0, c.status, customerApprovalKey(c), c.relationship_tier || "standard", c.on_hold ? "yes" : ""].map(esc).join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const stamp = `${TODAY.getFullYear()}${String(TODAY.getMonth() + 1).padStart(2, "0")}${String(TODAY.getDate()).padStart(2, "0")}`;
    a.download = `klay-customers-${tab}-${stamp}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`${list.length} ${list.length === 1 ? "customer" : "customers"} exported (${label})`);
  }

  // ── Row + bulk actions ──────────────────────────────────────────────────
  const meta = { actor: user?.name };
  function approve(list) {
    list.forEach((c) => setCustomerApproval(c.id, "approved", { ...meta, event: "Approved" }));
    showToast(list.length === 1 ? `${nameOf(list[0])} approved` : `${list.length} customers approved`);
    setSelected(new Set());
  }
  function openInactive(list) { setReason(""); setDialog({ kind: "inactive", list }); }
  function confirmDialog() {
    if (!dialog) return;
    if (dialog.kind === "inactive") {
      if (!reason.trim()) return;
      dialog.list.forEach((c) => setCustomerStatus(c.id, "inactive", { ...meta, event: "Made inactive", reason: reason.trim() }));
      showToast(dialog.list.length === 1 ? `${nameOf(dialog.list[0])} is now inactive` : `${dialog.list.length} customers made inactive`);
    } else if (dialog.kind === "delete") {
      deleteCustomer(dialog.list[0].id);
      showToast(`${nameOf(dialog.list[0])} deleted`);
    }
    setSelected(new Set());
    setDialog(null);
  }

  function kebabItems(c) {
    const items = [];
    const pending = c.status === "active" && c.approval === "pending_approval" && !c.rejection;
    if (c.status === "draft") {
      if (canTransact) {
        items.push({ label: "Edit", onClick: () => navigate(`/customers/${c.id}/edit`) });
        // Kept from the prototype: submit straight from the list.
        items.push({ label: "Submit for Approval", onClick: () => { submitCustomer(c.id, meta); showToast(`${nameOf(c)} submitted for approval`); } });
        items.push("sep");
        items.push({ label: "Delete", danger: true, onClick: () => setDialog({ kind: "delete", list: [c] }) });
      }
      return items;
    }
    if (pending && canApprove) items.push({ label: "Approve", onClick: () => approve([c]) });
    if (canTransact && !(pending && canApprove && !canCreateCustomer)) {
      items.push({ label: "Edit", onClick: () => navigate(`/customers/${c.id}/edit`) });
      if (c.status === "active") items.push({ label: "Create New Invoice", onClick: () => navigate(`/invoices/new?customer=${c.id}`) });
    }
    // Credit hold stays an approver control (prototype; production has no hold).
    if (canApprove && c.status === "active") {
      items.push(c.on_hold
        ? { label: "Release Credit Hold", onClick: () => { setCustomerHold(c.id, false, meta); showToast(`${nameOf(c)} released from credit hold`); } }
        : { label: "Place on Credit Hold", onClick: () => navigate(`/customers/${c.id}?hold=1`) });
    }
    if (c.status === "active" && (canTransact || canApprove)) {
      items.push("sep");
      items.push({ label: "Make Inactive", danger: true, onClick: () => openInactive([c]) });
    }
    if (c.status === "inactive" && (canTransact || canApprove)) {
      items.push({ label: "Reactivate", onClick: () => { setCustomerStatus(c.id, "active", { ...meta, event: "Reactivated" }); showToast(`${nameOf(c)} reactivated`); } });
    }
    return items;
  }

  // ── Empty states (production copy) ─────────────────────────────────────
  let empty = null;
  if (rows.length === 0) {
    if (q) empty = <MdEmpty icon="search" title={`No results for "${search.trim()}"`} body="No customers match your search. Try different keywords." />;
    else if (filterCount) empty = <MdEmpty icon="filter" title="No customers match your filters" body="Try adjusting or clearing your filters to see more results." action={<button type="button" className="md-btn outline neutral" onClick={() => setFilters(EMPTY_FILTERS)}>Clear filters</button>} />;
    else empty = <MdEmpty icon="user" title="No customers yet" body="Customers will appear here once there are any in this status." />;
  }

  const footer = (
    <MdFooter selected={selected.size} onClear={() => setSelected(new Set())} showing={rows.length} noun="customer">
      {selected.size > 0 ? (
        <>
          <button type="button" className="md-footer-btn" onClick={() => exportCsv(selectedRows, "selected")}><MdIcon name="download" size="sm" /> Export {selected.size} Selected</button>
          {bulkApprove.length > 0 && (
            <button type="button" className="md-footer-btn solid" onClick={() => approve(bulkApprove)}><MdIcon name="check" size="sm" /> Approve{bulkApprove.length !== selected.size ? ` ${bulkApprove.length}` : ""}</button>
          )}
          {bulkInactive.length > 0 && bulkApprove.length === 0 && (
            <button type="button" className="md-footer-btn danger" onClick={() => openInactive(bulkInactive)}><MdIcon name="ban" size="sm" /> Make Inactive{bulkInactive.length !== selected.size ? ` ${bulkInactive.length}` : ""}</button>
          )}
        </>
      ) : (
        <button type="button" className="md-footer-btn" disabled={!pageRows.length} onClick={() => exportCsv(pageRows, "visible")}><MdIcon name="download" size="sm" /> Export {pageRows.length} Visible</button>
      )}
    </MdFooter>
  );

  return (
    <>
      <MdListPage
        title="Customer"
        subtitle="Manage your customers and keep their details up to date."
        actions={canCreateCustomer && (
          <button type="button" className="md-btn primary lg" onClick={() => navigate("/customers/new")}>
            <MdIcon name="plus" /> Create Customer
          </button>
        )}
        tabs={tabs}
        activeTab={tab}
        onTab={(k) => { setTab(k); setPage(1); }}
        footer={footer}
      >
        <MdToolbar
          search={search}
          onSearch={(v) => { setSearch(v); setPage(1); }}
          placeholder="Search customer name, NPWP, or code"
          filterCount={filterCount}
          onFilter={() => setDrawer(filters)}
          sort={sort}
          sortOptions={SORT_OPTIONS}
          onSort={setSort}
        />

        <div className="md-table-card">
          {empty || (
            <>
              <div className="md-table-scroll">
                <table className="md-table cu-table">
                  <thead>
                    <tr>
                      <th className="chk"><input type="checkbox" className="md-check" checked={allOnPage} onChange={toggleAll} aria-label="Select all on this page" /></th>
                      <th>Code</th>
                      <th>Legal Name</th>
                      <th>NPWP/NIK</th>
                      <th>Terms</th>
                      <th className="num">Credit Limit (IDR)</th>
                      <th>Lifecycle Status</th>
                      <th>Approval Status</th>
                      <th className="act">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((c) => {
                      const tag = creditTag(c);
                      const appr = customerApprovalKey(c);
                      const items = kebabItems(c);
                      return (
                        <tr key={c.id} className={selected.has(c.id) ? "selected" : undefined} onClick={() => navigate(`/customers/${c.id}`)}>
                          <td className="chk" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" className="md-check" checked={selected.has(c.id)} onChange={() => toggleOne(c.id)} aria-label={`Select ${nameOf(c)}`} />
                          </td>
                          <td className="code">{c.code}</td>
                          <td>
                            <div className="md-cell-name">
                              <span title={nameOf(c)}>{nameOf(c)}</span>
                              {(c.relationship_tier === "strategic" || c.relationship_tier === "at_risk" || c.on_hold) && (
                                <div className="cu-tags">
                                  {c.relationship_tier === "strategic" && <span className="md-tag cu-tag-strategic">Strategic</span>}
                                  {c.relationship_tier === "at_risk" && <span className="md-tag">In Dispute</span>}
                                  {c.on_hold && <span className="md-tag warning" title={c.hold_reason ? `Credit hold: ${c.hold_reason}` : "On credit hold"}>Credit Hold</span>}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="code">{c.npwp || <span className="muted">-</span>}</td>
                          <td>{customerTermLabel(c.top)}</td>
                          <td className="num">
                            {mdIdr(c.creditLimit || 0, { currency: "" })}
                            {tag && <div className="cu-credit-tag"><span className={`md-tag${tag.tone ? ` ${tag.tone}` : ""}`} title={`Credit used ${mdIdr(c.ar || 0)} of ${mdIdr(c.creditLimit)}`}>{tag.label}</span></div>}
                          </td>
                          <td><MdLifecyclePill status={c.status} /></td>
                          <td>{appr === "draft" ? <span className="muted">-</span> : <MdApproval status={appr} />}</td>
                          <td className="act" onClick={(e) => e.stopPropagation()}>
                            {items.length > 0 && <MdKebab items={items} label={`Actions for ${nameOf(c)}`} />}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <MdPager page={page} pageCount={pageCount} onPage={setPage} total={total} pageSize={pageSize} />
            </>
          )}
        </div>
      </MdListPage>

      {drawer && (
        <MdFilterDrawer
          onClose={() => setDrawer(null)}
          onReset={() => setDrawer(EMPTY_FILTERS)}
          onApply={() => { setFilters(drawer); setPage(1); setDrawer(null); }}
        >
          <ChipGroup title="Terms" options={termOptions} value={drawer.terms} onChange={(v) => setDrawer((d) => ({ ...d, terms: v }))} />
          <ChipGroup title="Relationship Tier" options={TIER_CHIPS} value={drawer.tier} onChange={(v) => setDrawer((d) => ({ ...d, tier: v }))} />
        </MdFilterDrawer>
      )}

      {dialog?.kind === "inactive" && (
        <MdModal
          title={dialog.list.length === 1 ? "Make this customer inactive?" : `Make ${dialog.list.length} customers inactive?`}
          onClose={() => setDialog(null)}
          actions={(
            <>
              <button type="button" className="md-btn outline" onClick={() => setDialog(null)}>Cancel</button>
              <button type="button" className="md-btn danger-solid" disabled={!reason.trim()} onClick={confirmDialog}>Make Inactive</button>
            </>
          )}
        >
          <p>Once it's inactivated, your team won't be able to create new invoices for {dialog.list.length === 1 ? "this customer" : "these customers"}. Invoices already created stay active and can still be paid, and you can reactivate anytime.</p>
          <div className="md-field">
            <label className="md-label" htmlFor="cu-inactive-reason">Reason For Inactivating</label>
            <textarea id="cu-inactive-reason" className="md-textarea" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Put a reason for inactivating…" autoFocus />
            <div className="md-counter">{reason.length}/300</div>
          </div>
        </MdModal>
      )}

      {dialog?.kind === "delete" && (
        <MdModal
          title="Delete this customer?"
          onClose={() => setDialog(null)}
          actions={(
            <>
              <button type="button" className="md-btn outline" onClick={() => setDialog(null)}>Cancel</button>
              <button type="button" className="md-btn danger-solid" onClick={confirmDialog}>Delete Customer</button>
            </>
          )}
        >
          <p>This customer will be permanently removed from your list. This can't be undone.</p>
        </MdModal>
      )}

      {/* ── Klay AI drawers (kept from the prototype) ── */}
      <div
        className={`ai-backdrop${aiOpen || summaryOpen ? " open" : ""}`}
        onClick={() => { setAiOpen(false); setSummaryOpen(false); }}
        aria-hidden={!(aiOpen || summaryOpen)}
      />
      <SummaryDrawer open={summaryOpen} insights={insights} onClose={() => setSummaryOpen(false)} onAsk={askAi} />
      <AiChatDrawer
        open={aiOpen}
        onClose={() => { setAiOpen(false); setAiSeedQuestion(null); }}
        initialQuestion={aiSeedQuestion}
        onConsumedInitialQuestion={() => setAiSeedQuestion(null)}
        context={aiContext}
        contextLabel="Customers"
      />

      {toast && <div className="toast show">{toast}</div>}
    </>
  );
}
