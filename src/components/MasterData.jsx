// Master Data kit — the shared building blocks for Vendor, Customer, Items and
// Asset Register, matched to the production Figma "Master Data" (12 Dec 2026).
// Pages keep their own data and workflow logic; this file only carries the
// production layout so the four modules look and behave the same.
//
//   List:   <MdListPage> + <MdToolbar> + <table className="md-table"> + <MdFooter>
//   Detail: <MdDetailPage> + <MdKpis> + <MdCard> + <MdKvGrid>/<MdKv>
//   Form:   <MdFormPage> + <MdCard> + <MdGrid> + <MdField>
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./master-data.css";

/* ── Icons ─────────────────────────────────────────────────────── */
const PATHS = {
  back: <><path d="M19 12H5" /><path d="M12 19l-7-7 7-7" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>,
  filter: <path d="M3 4h18l-7 8.5V19l-4 2v-8.5L3 4z" />,
  sort: <><path d="M3 6h18" /><path d="M6 12h12" /><path d="M10 18h4" /></>,
  chevron: <path d="M6 9l6 6 6-6" />,
  chevronUp: <path d="M18 15l-6-6-6 6" />,
  kebab: <><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></>,
  x: <><path d="M18 6L6 18" /><path d="M6 6l12 12" /></>,
  download: <><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M5 21h14" /></>,
  edit: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></>,
  ban: <><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></>,
  send: <><path d="M22 2L11 13" /><path d="M22 2l-7 20-4-9-9-4 20-7z" /></>,
  save: <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><path d="M17 21v-8H7v8" /><path d="M7 3v5h8" /></>,
  check: <path d="M20 6L9 17l-5-5" />,
  checkCircle: <><circle cx="12" cy="12" r="9" /><path d="M8 12l3 3 5-6" /></>,
  shield: <><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" /><path d="M9 12l2 2 4-4" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  trash: <><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14H6L5 6" /></>,
  file: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z" /><path d="M14 3v6h6" /></>,
  paperclip: <path d="M21 11l-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8" />,
  building: <><path d="M3 21h18" /><path d="M5 21V5l7-3v19" /><path d="M19 21V9l-7-3" /><path d="M8 9h1M8 13h1M8 17h1" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>,
  phone: <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />,
  mobile: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>,
  bank: <><path d="M3 10l9-6 9 6" /><path d="M5 10v8M9 10v8M15 10v8M19 10v8" /><path d="M3 21h18" /></>,
  card: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18" /><path d="M7 15h4" /></>,
  arrowDown: <><path d="M12 5v14" /><path d="M5 12l7 7 7-7" /></>,
  arrowUp: <><path d="M12 19V5" /><path d="M5 12l7-7 7 7" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></>,
  alert: <><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4" /><path d="M12 17h.01" /></>,
  box: <><path d="M21 8l-9-5-9 5 9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></>,
  bill: <><path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2z" /><path d="M9 7h6M9 11h6M9 15h4" /></>,
  restore: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>,
};

export function MdIcon({ name, size, className = "" }) {
  const cls = `md-ic${size === "sm" ? " md-ic-sm" : size === "lg" ? " md-ic-lg" : ""}${className ? ` ${className}` : ""}`;
  return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true">{PATHS[name] || null}</svg>;
}

/** "?" tooltip marker used next to field labels. */
export function MdHelp({ text }) {
  if (!text) return null;
  return <span className="md-help" title={text} aria-label={text}>?</span>;
}

/** Lock (field frozen after posting) / shield (change needs approval) markers. */
export function MdLock({ title = "Locked once the record is in use" }) {
  return <span className="md-flag" title={title}><MdIcon name="lock" size="sm" /></span>;
}
export function MdVerified({ title = "Changing this field needs approval" }) {
  return <span className="md-flag verified" title={title}><MdIcon name="shield" size="sm" /></span>;
}

/* ── Pills ─────────────────────────────────────────────────────── */
const LIFECYCLE_TONE = { active: "success", inactive: "neutral", draft: "neutral", disposed: "danger", archived: "neutral" };
export function MdPill({ tone = "neutral", size, children, title }) {
  return <span className={`md-pill ${tone}${size === "sm" ? " sm" : ""}`} title={title}>{children}</span>;
}
export function MdLifecyclePill({ status }) {
  const key = String(status || "").toLowerCase();
  const label = key ? key.charAt(0).toUpperCase() + key.slice(1) : "—";
  return <MdPill tone={LIFECYCLE_TONE[key] || "neutral"}>{label}</MdPill>;
}
const APPROVAL_META = {
  approved: { tone: "success", label: "Approved" },
  pending_approval: { tone: "warning", label: "Pending Approval" },
  pending: { tone: "warning", label: "Pending Approval" },
  rejected: { tone: "danger", label: "Rejected" },
  draft: { tone: "", label: "Not submitted" },
};
/** Approval status: coloured dot + text (list) or pill (detail). */
export function MdApproval({ status, variant = "dot" }) {
  const m = APPROVAL_META[status] || { tone: "", label: status || "—" };
  if (variant === "pill") return <MdPill tone={m.tone || "neutral"}>{m.label}</MdPill>;
  return <span className={`md-dot ${m.tone}`}>{m.label}</span>;
}

/* ── List page ─────────────────────────────────────────────────── */
export function MdTabs({ tabs, active, onChange }) {
  return (
    <div className="md-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={active === t.key}
          className={`md-tab${active === t.key ? " active" : ""}`} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count != null && <span className="md-tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Page shell: title + subtitle + CTA, tabs, scrolling body, dark footer. */
export function MdListPage({ title, subtitle, actions, tabs, activeTab, onTab, footer, children }) {
  return (
    <div className="md-page lg-page">
      <div className="md-scroll">
        <div className="md-head">
          <div>
            <h1 className="md-title">{title}</h1>
            {subtitle && <p className="md-sub">{subtitle}</p>}
          </div>
          {actions && <div className="md-head-actions">{actions}</div>}
        </div>
        {tabs && <MdTabs tabs={tabs} active={activeTab} onChange={onTab} />}
        <div className="md-body">{children}</div>
      </div>
      {footer}
    </div>
  );
}

function useOutside(ref, onClose, open) {
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const k = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [ref, onClose, open]);
}

/** Search + Filter button + "Sort by" menu. sortOptions: [{key,label}]. */
export function MdToolbar({ search, onSearch, placeholder, filterCount = 0, onFilter, sort, sortOptions, onSort, extra }) {
  const [sortOpen, setSortOpen] = useState(false);
  const ref = useRef(null);
  useOutside(ref, () => setSortOpen(false), sortOpen);
  const current = sortOptions?.find((o) => o.key === sort);
  return (
    <div className="md-toolbar">
      <label className="md-search">
        <MdIcon name="search" />
        <input value={search} onChange={(e) => onSearch(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
        {search && <button type="button" className="md-search-x" onClick={() => onSearch("")} aria-label="Clear search">×</button>}
      </label>
      <div className="md-toolbar-right">
        {extra}
        {onFilter && (
          <button type="button" className={`md-btn outline neutral${filterCount ? " active" : ""}`} onClick={onFilter}>
            <MdIcon name="filter" /> Filter
            {filterCount > 0 && <span className="md-btn-badge">{filterCount}</span>}
          </button>
        )}
        {sortOptions && (
          <div className="md-pop-wrap" ref={ref}>
            <button type="button" className="md-btn outline neutral" aria-haspopup="menu" aria-expanded={sortOpen} onClick={() => setSortOpen((o) => !o)}>
              <MdIcon name="sort" /> Sort by: {current?.label || "—"} <MdIcon name="chevron" size="sm" />
            </button>
            {sortOpen && (
              <div className="md-pop" role="menu">
                <div className="md-pop-hd">Sort By</div>
                {sortOptions.map((o) => (
                  <button key={o.key} type="button" role="menuitemradio" aria-checked={o.key === sort}
                    className={`md-pop-item${o.key === sort ? " on" : ""}`} onClick={() => { onSort(o.key); setSortOpen(false); }}>
                    {o.label}{o.key === sort && <MdIcon name="check" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Row "…" button with a floating menu. items: [{label, onClick, danger, disabled, title} | "sep"]. */
export function MdKebab({ items, label = "Row actions" }) {
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const menu = useRef(null);
  useEffect(() => {
    if (!pos) return undefined;
    const h = (e) => { if (!menu.current?.contains(e.target) && !btn.current?.contains(e.target)) setPos(null); };
    const k = (e) => { if (e.key === "Escape") setPos(null); };
    const s = () => setPos(null);
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    window.addEventListener("scroll", s, true);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); window.removeEventListener("scroll", s, true); };
  }, [pos]);
  const open = (e) => {
    e.stopPropagation();
    if (pos) { setPos(null); return; }
    const r = btn.current.getBoundingClientRect();
    setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
  };
  useLayoutEffect(() => {
    if (!pos || !menu.current) return;
    const r = menu.current.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 8) setPos((p) => ({ ...p, top: Math.max(8, p.top - r.height - 36) }));
  }, [pos?.right]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = (items || []).filter(Boolean);
  return (
    <>
      <button ref={btn} type="button" className="md-kebab" aria-label={label} aria-haspopup="menu" onClick={open}>
        <MdIcon name="kebab" />
      </button>
      {pos && createPortal(
        <div ref={menu} className="md-kebab-menu" role="menu" style={{ top: pos.top, right: pos.right }} onClick={(e) => e.stopPropagation()}>
          {visible.map((it, i) => it === "sep"
            ? <div key={`s${i}`} className="md-pop-sep" />
            : (
              <button key={it.label} type="button" role="menuitem" disabled={it.disabled} title={it.title}
                className={`md-pop-item${it.danger ? " danger" : ""}`}
                onClick={() => { setPos(null); it.onClick?.(); }}>
                {it.label}
              </button>
            ))}
        </div>,
        document.body,
      )}
    </>
  );
}

export function MdEmpty({ icon = "search", title, body, action }) {
  return (
    <div className="md-empty">
      <div className="md-empty-ic"><MdIcon name={icon} /></div>
      <div className="md-empty-title">{title}</div>
      {body && <div className="md-empty-body">{body}</div>}
      {action}
    </div>
  );
}

/** Numbered pager under the table. */
export function MdPager({ page, pageCount, onPage, total, pageSize }) {
  if (pageCount <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const nums = [];
  for (let i = 1; i <= pageCount; i += 1) {
    if (i === 1 || i === pageCount || Math.abs(i - page) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  return (
    <div className="md-pager">
      <span>Showing {from}–{to} of {total}</span>
      <div className="md-pages">
        {nums.map((n, i) => n === "…"
          ? <span key={`g${i}`} style={{ alignSelf: "center" }}>…</span>
          : <button key={n} type="button" className={`md-page-btn${n === page ? " on" : ""}`} onClick={() => onPage(n)}>{n}</button>)}
      </div>
      <div className="md-pager-nav">
        <button type="button" className="md-btn outline neutral sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <button type="button" className="md-btn outline neutral sm" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

/** Dark footer: "N Selected · Clear · Showing X nouns" left, subtotal + actions right. */
export function MdFooter({ selected = 0, onClear, showing, noun, nounPlural, subtotal, children }) {
  const word = showing === 1 ? noun : (nounPlural || `${noun}s`);
  return (
    <div className="md-footer">
      <div className="md-footer-left">
        {selected > 0 && (
          <>
            <span><b>{selected}</b> Selected</span>
            <button type="button" className="md-footer-btn" onClick={onClear}><MdIcon name="x" size="sm" /> Clear</button>
          </>
        )}
        <span style={selected > 0 ? { marginLeft: 12 } : undefined}>Showing <b>{showing}</b> {word}</span>
      </div>
      <div className="md-footer-right">
        {subtotal && <span>{subtotal.label} <b>{subtotal.value}</b></span>}
        {children}
      </div>
    </div>
  );
}

/** Right-side filter drawer. */
export function MdFilterDrawer({ title = "Filter", onClose, onApply, onReset, children }) {
  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <>
      <div className="md-drawer-backdrop" onClick={onClose} aria-hidden />
      <aside className="md-drawer" role="dialog" aria-label={title}>
        <div className="md-drawer-hd">
          <h2>{title}</h2>
          <button type="button" className="md-drawer-x" onClick={onClose} aria-label="Close filter"><MdIcon name="x" className="md-ic-lg" /></button>
        </div>
        <div className="md-drawer-body">{children}</div>
        <div className="md-drawer-ft">
          <button type="button" className="md-btn outline neutral" onClick={onReset}>Reset</button>
          <button type="button" className="md-btn primary" onClick={onApply}>Apply Filter</button>
        </div>
      </aside>
    </>,
    document.body,
  );
}

/** One group of checkboxes inside the drawer. options: [{value,label}] ; value: Set|array. */
export function MdFilterGroup({ title, options, value, onChange }) {
  const set = new Set(value || []);
  const toggle = (v) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); onChange([...n]); };
  return (
    <div className="md-drawer-group">
      <h3>{title}</h3>
      <div className="md-drawer-opts">
        {options.map((o) => (
          <label key={o.value} className="md-drawer-opt">
            <input type="checkbox" className="md-check" checked={set.has(o.value)} onChange={() => toggle(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}

/* ── Detail page ───────────────────────────────────────────────── */
/** Header (back, code, name, tabs, version) + centred body + sticky action bar. */
export function MdDetailPage({ backLabel, onBack, code, title, titleExtra, tabs, activeTab, onTab, version, actionBar, wide, children }) {
  return (
    <div className="md-page">
      <div className="md-scroll">
        <div className="md-dhead">
          <button type="button" className="md-back" onClick={onBack}><MdIcon name="back" /> {backLabel}</button>
          {code && <div className="md-dcode">{code}</div>}
          <div className="md-dtitle-row" style={code ? undefined : { marginTop: 14 }}>
            <h1 className="md-dtitle">{title}</h1>
            {titleExtra}
          </div>
          <div className="md-dnav">
            {tabs ? (
              <div className="md-dtabs" role="tablist">
                {tabs.map((t) => (
                  <button key={t.key} type="button" role="tab" aria-selected={activeTab === t.key}
                    className={`md-dtab${activeTab === t.key ? " active" : ""}`} onClick={() => onTab(t.key)}>
                    {t.label}
                    {t.count != null && <span className="md-tab-count">{t.count}</span>}
                  </button>
                ))}
              </div>
            ) : <div style={{ height: 12 }} />}
            {version && <div className="md-version">{version}</div>}
          </div>
        </div>
        <div className="md-dbody">
          <div className={`md-dcol${wide ? " wide" : ""}`}>{children}</div>
        </div>
      </div>
      {actionBar}
    </div>
  );
}

/** "Version: V-001v3 (with unapproved changes)". */
export function MdVersion({ label, note }) {
  return <>Version:<b>{label}</b>{note && <em>({note})</em>}</>;
}

/** KPI cards. items: [{label, value, help, tone, hint}]. */
export function MdKpis({ items }) {
  return (
    <div className="md-kpis" style={{ "--md-kpi-cols": items.length }}>
      {items.map((k) => (
        <div key={k.label} className="md-kpi">
          <div className="md-kpi-label">{k.label}<MdHelp text={k.help} /></div>
          <div className={`md-kpi-value${k.tone === "danger" ? " danger" : ""}`} title={typeof k.value === "string" ? k.value : undefined}>{k.value}</div>
          {k.hint && <div className="md-kpi-hint">{k.hint}</div>}
        </div>
      ))}
    </div>
  );
}

/** Section card. */
export function MdCard({ title, titleExtra, actions, sub, children, id, style }) {
  return (
    <section className="md-card" id={id} style={style}>
      {(title || actions) && (
        <div className="md-card-head">
          <h2 className="md-card-title">{title}{titleExtra}</h2>
          {actions && <div className="md-card-acts">{actions}</div>}
        </div>
      )}
      {sub && <p className="md-card-sub">{sub}</p>}
      {children}
    </section>
  );
}

/** Two columns of key/value rows: <MdKvGrid left={[...]} right={[...]} /> or children. */
export function MdKvGrid({ left, right, children }) {
  if (children) return <div className="md-kv-grid">{children}</div>;
  return (
    <div className="md-kv-grid">
      <div className="md-kv-col">{left}</div>
      <div className="md-kv-col">{right}</div>
    </div>
  );
}

/** One key/value row. Label left (with ? / lock / shield), value right-aligned. */
export function MdKv({ label, help, locked, verified, mono, value, stack, children }) {
  const v = children ?? value;
  const empty = v == null || v === "";
  return (
    <div className={`md-kv${stack ? " stack" : ""}`}>
      <span className="md-kv-label">
        {label}
        {locked && <MdLock />}
        {verified && <MdVerified />}
        <MdHelp text={help} />
      </span>
      <span className={`md-kv-value${mono ? " mono" : ""}`}>{empty ? <span className="muted">-</span> : v}</span>
    </div>
  );
}

/** "21000 • Account Payable" */
export function MdAccount({ code, name }) {
  if (!code && !name) return <span className="muted">-</span>;
  return (
    <span className="md-acct">
      {code && <span className="code">{code}</span>}
      {code && name && <span className="sep" />}
      {name && <span>{name}</span>}
    </span>
  );
}

/** Boxed row: icon + main content + right side content. */
export function MdRowBox({ icon, children, side }) {
  return (
    <div className="md-rowbox">
      {icon && <span className="md-rowbox-ic"><MdIcon name={icon} className="md-ic-lg" /></span>}
      <div className="md-rowbox-main">{children}</div>
      {side && <div className="md-rowbox-side">{side}</div>}
    </div>
  );
}

/** "Paid to" / "Paid from" direction tag. */
export function MdDir({ dir = "to" }) {
  return <span className="md-dir"><MdIcon name={dir === "to" ? "arrowDown" : "arrowUp"} size="sm" /> {dir === "to" ? "Paid to" : "Paid from"}</span>;
}

/** Sticky bottom bar. */
export function MdActionBar({ note, children }) {
  return (
    <div className="md-actionbar">
      {note ? <div className="md-actionbar-note">{note}</div> : <span />}
      <div className="md-actionbar-btns">{children}</div>
    </div>
  );
}

export function MdBanner({ tone = "info", icon = "info", children, actions }) {
  return (
    <div className={`md-banner${tone === "info" ? "" : ` ${tone}`}`}>
      <MdIcon name={icon} />
      <div className="md-banner-body">{children}</div>
      {actions && <div className="md-banner-acts">{actions}</div>}
    </div>
  );
}

/** Timeline list for Audit Trail / Versions. items: [{key, title, meta, body, tone}]. */
export function MdTimeline({ items }) {
  if (!items?.length) return <MdEmpty icon="file" title="Nothing recorded yet" />;
  return (
    <div className="md-timeline">
      {items.map((it) => (
        <div key={it.key} className="md-tl-item">
          <span className={`md-tl-dot ${it.tone || ""}`} />
          <div>
            <div className="md-tl-title">{it.title}</div>
            {it.meta && <div className="md-tl-meta">{it.meta}</div>}
            {it.body && <div className="md-tl-body">{it.body}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Simple confirm / reason modal. */
export function MdModal({ title, children, onClose, actions }) {
  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <div className="md-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="md-modal" role="dialog" aria-label={title}>
        <h2>{title}</h2>
        {children}
        {actions && <div className="md-modal-ft">{actions}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ── Form page ─────────────────────────────────────────────────── */
/** Create / Edit page: back link + title, centred form cards, sticky action bar. */
export function MdFormPage({ backLabel, onBack, title, actionBar, children }) {
  return (
    <div className="md-page">
      <div className="md-scroll">
        <div className="md-dhead" style={{ paddingBottom: 16 }}>
          <button type="button" className="md-back" onClick={onBack}><MdIcon name="back" /> {backLabel}</button>
          <div className="md-dtitle-row" style={{ marginTop: 14 }}><h1 className="md-dtitle">{title}</h1></div>
        </div>
        <div className="md-dbody"><div className="md-form-col">{children}</div></div>
      </div>
      {actionBar}
    </div>
  );
}

export function MdGrid({ cols = 2, children, style }) {
  return <div className="md-grid" style={{ "--md-cols": cols, ...style }}>{children}</div>;
}

/** Labelled field. `span` = full row. */
export function MdField({ label, optional, required, help, verified, hint, error, counter, span, children, htmlFor }) {
  return (
    <div className={`md-field${span ? " md-span-all" : ""}`}>
      {label && (
        <label className="md-label" htmlFor={htmlFor}>
          {label}
          {required && <span className="req">*</span>}
          {verified && <MdVerified />}
          <MdHelp text={help} />
          {optional && <span className="opt">optional</span>}
        </label>
      )}
      {children}
      {error ? <div className="md-err">{error}</div> : hint ? <div className="md-hint">{hint}</div> : null}
      {counter && <div className="md-counter">{counter}</div>}
    </div>
  );
}

/** Input with a prefix ("IDR") or suffix ("Days"). */
export function MdAffixInput({ prefix, suffix, ...props }) {
  return (
    <div className="md-affix">
      {prefix && <span className="md-affix-pre">{prefix}</span>}
      <input {...props} />
      {suffix && <span className="md-affix-suf">{suffix}</span>}
    </div>
  );
}

export function MdToggle({ checked, onChange, label, disabled }) {
  return (
    <label className="md-toggle">
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="md-toggle-track" />
      {label}
    </label>
  );
}

/** Radio cards. options: [{value, title, desc}]. */
export function MdRadioCards({ options, value, onChange, cols }) {
  return (
    <div className="md-radio-cards" role="radiogroup" style={cols ? { "--md-cols": cols } : undefined}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
          className={`md-radio-card${value === o.value ? " on" : ""}`} onClick={() => onChange(o.value)}>
          <span className="md-radio-dot" />
          <span>
            <div className="md-radio-title">{o.title}</div>
            {o.desc && <div className="md-radio-desc">{o.desc}</div>}
          </span>
        </button>
      ))}
    </div>
  );
}

/** "General Ledger Account Set" — accounts inherited from the category. rows: [{purpose, code, name, dim}]. */
export function MdGlAccountSet({ rows, note, table = false }) {
  if (table) {
    return (
      <>
        <table className="md-mini-table">
          <thead><tr><th>Purpose</th><th style={{ width: "48%" }}>Account</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.purpose}>
                <td>{r.purpose}</td>
                <td>
                  <MdAccount code={r.code} name={r.name} />
                  {r.dim && <div style={{ marginTop: 4 }}><MdPill size="sm">{r.dim}</MdPill></div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {note && <div className="md-card-note">{note}</div>}
      </>
    );
  }
  return (
    <>
      <div className="md-kv-col">
        {rows.map((r) => <MdKv key={r.purpose} label={r.purpose} value={<MdAccount code={r.code} name={r.name} />} />)}
      </div>
      {note && <div className="md-card-note">{note}</div>}
    </>
  );
}

/** Format a number as "IDR 1.250.000,00" (production shows two decimals). */
export function mdIdr(n, { currency = "IDR", decimals = 2 } = {}) {
  if (n == null || Number.isNaN(Number(n))) return "-";
  const v = Number(n).toLocaleString("id-ID", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return currency ? `${currency} ${v}` : v;
}

/** Plain list helper: search + sort + paginate. */
export function usePaged(rows, pageSize = 20) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safe = Math.min(page, pageCount);
  useEffect(() => { if (page !== safe) setPage(safe); }, [page, safe]);
  return { page: safe, setPage, pageCount, pageRows: rows.slice((safe - 1) * pageSize, safe * pageSize), pageSize, total: rows.length };
}
