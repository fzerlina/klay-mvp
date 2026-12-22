import { useState, useEffect } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  ACCOUNTING_TABS, COMPANY_TABS, USERS_TABS,
  ITEMS_TABS, FIXED_ASSETS_TABS, RECONCILIATION_TABS, inTabs,
} from "./SettingsHeader";
import { useCurrentUser } from "../state/CurrentUserContext";

// Sidebar — matches Storybook "Shell / Sidebar": light sunken panel, entity
// switcher on top, grey uppercase group labels, flat nav items (active =
// brand-subtle fill + brand text). Ask Klay, notifications and the persona switcher
// moved to the GlobalHeader. Close has its own nav item here (12 Dec 2026).

const I = {
  home: <svg viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
  reports: <svg viewBox="0 0 24 24"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>,
  bills: <svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>,
  payment: <svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M2 10h20"/><path d="M16 14h2"/></svg>,
  people: <svg viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
  doc: <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>,
  globe: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>,
  journal: <svg viewBox="0 0 24 24"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>,
  asset: <svg viewBox="0 0 24 24"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>,
  box: <svg viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>,
  bank: <svg viewBox="0 0 24 24"><path d="M3 21h18"/><path d="M3 10h18"/><path d="M12 3l9 7H3z"/><path d="M6 10v8M10 10v8M14 10v8M18 10v8"/></svg>,
  wallet: <svg viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="12" rx="2"/><circle cx="12" cy="13" r="2.5"/><path d="M6 10v6M18 10v6"/></svg>,
  building: <svg viewBox="0 0 24 24"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1"/></svg>,
  branch: <svg viewBox="0 0 24 24"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10"/><path d="M18 9c0 5-12 3-12 8"/></svg>,
  request: <svg viewBox="0 0 24 24"><path d="M9 4h6v3H9z"/><path d="M15 5.5h2a2 2 0 0 1 2 2V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h4"/></svg>,
  close: <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><path d="M9 16l2 2 4-4"/></svg>,
  check: <svg viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
  cog: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>,
};

// Journal entries sit under General Ledger (daily work, as DualEntry lists them);
// the GL report itself is in Reports. Vendors, customers, items and assets sit
// together under Master Data, as production has them.
const NAV_GROUPS = [
  { label: "Overview", items: [
    { label: "Command Center", to: "/command-center", icon: I.home },
    // The Close module (/close) is off for now (22 Dec 2026).
    { label: "Reports", to: "/reports", module: "reports", icon: I.reports },
  ] },
  // Master Data (production nav, 12 Dec 2026): the records every module links
  // to — vendors on requests/POs/bills/payments, items on lines, customers on
  // invoices, assets capitalised from bills. One group, right under Overview.
  { label: "Master Data", items: [
    { label: "Vendor", to: "/vendors", module: "ap", icon: I.people },
    { label: "Customer", to: "/customers", module: "ar", icon: I.globe },
    { label: "Items", to: "/items", icon: I.box },
    { label: "Asset Register", to: "/assets", icon: I.asset },
  ] },
  { label: "Payables", items: [
    // Purchase & Expense Requests (12 Dec 2026 draft): first in the flow
    // (request → PO → bill → payment). Everyone raises them, so no module
    // gate; someone without AP sees Payables with only Requests in it.
    { label: "Requests", to: "/requests", icon: I.request },
    { label: "Purchase orders", to: "/purchase-orders", module: "purchasing", icon: I.doc },
    { label: "Bills", to: "/bills", module: "ap", icon: I.bills },
    { label: "Payment", to: "/payments", module: "ap", icon: I.payment },
  ] },
  { label: "Receivables", items: [
    { label: "Invoices", to: "/invoices", module: "ar", icon: I.doc },
  ] },
  { label: "General Ledger", items: [
    { label: "Journal Entries", to: "/journal-entry", module: "gl", icon: I.journal },
  ] },
  { label: "Reconciliation", items: [
    { label: "Bank Reconciliation", to: "/bank-reconciliation", module: "gl", icon: I.bank },
    { label: "Non-Bank Reconciliation", to: "/non-bank-reconciliation", module: "gl", icon: I.wallet },
  ] },
];

// Settings — each entry is a tabbed page, lit on any of its tabs. Accounting
// folds open by itself on any of its pages (Storybook nav item with children).
const SECTION_TABS = {
  company: COMPANY_TABS, users: USERS_TABS, ledger: ACCOUNTING_TABS,
  fixedAssets: FIXED_ASSETS_TABS, itemSettings: ITEMS_TABS, reconciliation: RECONCILIATION_TABS,
};
const SETTINGS = [
  { key: "company", label: "Company", module: "settings", to: "/company-settings", icon: I.building },
  { key: "users", label: "Users & Roles", module: "settings", to: "/users", icon: I.people },
  { key: "approval", label: "Approval Workflow", module: "settings", to: "/approval", icon: I.branch },
  { key: "accountingSettings", label: "Accounting", module: "settings", icon: I.cog, items: [
    { key: "ledger", label: "General Settings", to: "/chart-of-accounts" },
    { key: "fixedAssets", label: "Fixed Assets", to: "/settings/fixed-assets" },
    { key: "itemSettings", label: "Items", to: "/settings/items" },
    { key: "invoiceTemplates", label: "Invoice Templates", to: "/settings/invoice-templates" },
    { key: "expenseCategories", label: "Expense Categories", to: "/settings/expense-categories" },
    { key: "reconciliation", label: "Reconciliation", to: "/settings/reconciliation" },
  ] },
];

const STORAGE_KEY = "klay.sidebar.collapsed";
function readInitialCollapsed() {
  if (typeof window === "undefined") return false;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved !== null) return saved === "true";
  } catch (_) {}
  return window.innerWidth < 1100;
}

function Item({ to, label, icon, collapsed, lit }) {
  return (
    <NavLink
      to={to}
      title={label}
      className={({ isActive }) => `sb-item${(lit ?? isActive) ? " active" : ""}`}
    >
      {icon}
      {!collapsed && <span className="sb-item-label">{label}</span>}
    </NavLink>
  );
}

export default function Sidebar() {
  const [collapsed, setCollapsed] = useState(readInitialCollapsed);
  const [openKeys, setOpenKeys] = useState({});
  const { can } = useCurrentUser();
  const { pathname } = useLocation();

  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_KEY, String(collapsed)); } catch (_) {}
  }, [collapsed]);

  const groups = NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((it) => can(it.module)) }))
    .filter((g) => g.items.length > 0);
  const settings = SETTINGS.filter((s) => can(s.module));
  const litTab = (key, to) => (SECTION_TABS[key] ? inTabs(SECTION_TABS[key], pathname) : pathname === to || pathname.startsWith(to + "/"));

  return (
    <nav className={`sb${collapsed ? " collapsed" : ""}`} aria-label="Main">
      <div className="sb-entity">
        <span className="sb-entity-logo" aria-hidden>
          <svg viewBox="0 0 24 24"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>
        </span>
        {!collapsed && <span className="sb-entity-name">PT Klay Indonesia</span>}
        <button
          type="button"
          className="sb-toggle"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? "Open sidebar" : "Close sidebar"}
          aria-label={collapsed ? "Open sidebar" : "Close sidebar"}
          aria-pressed={collapsed}
        >
          <svg viewBox="0 0 16 16"><rect x="2" y="2.5" width="12" height="11" rx="2.5"/><path d="M6.5 2.5v11"/>{collapsed ? <path d="M9 6.5l1.5 1.5L9 9.5"/> : <path d="M11 6.5L9.5 8 11 9.5"/>}</svg>
        </button>
      </div>

      <div className="sb-scroll">
        {groups.map((g) => (
          <div className="sb-group" key={g.label}>
            {collapsed ? <div className="sb-group-rule" /> : <p className="sb-group-label">{g.label}</p>}
            {g.items.map((it) => <Item key={it.to} {...it} collapsed={collapsed} />)}
          </div>
        ))}

        {settings.length > 0 && (
          <div className="sb-group">
            {collapsed ? <div className="sb-group-rule" /> : <p className="sb-group-label">Settings</p>}
            {settings.map((s) => {
              if (s.to) return <Item key={s.key} to={s.to} label={s.label} icon={s.icon} collapsed={collapsed} lit={litTab(s.key, s.to)} />;
              const here = s.items.some((it) => litTab(it.key, it.to));
              const isOpen = openKeys[s.key] ?? here;
              if (collapsed) {
                return <Item key={s.key} to={s.items[0].to} label={s.label} icon={s.icon} collapsed lit={here} />;
              }
              return (
                <div key={s.key}>
                  <button
                    type="button"
                    className={`sb-item sb-parent${here && !isOpen ? " active" : ""}`}
                    aria-expanded={isOpen}
                    onClick={() => setOpenKeys((o) => ({ ...o, [s.key]: !isOpen }))}
                  >
                    {s.icon}
                    <span className="sb-item-label">{s.label}</span>
                    <svg className="sb-chev" viewBox="0 0 16 16" style={{ transform: isOpen ? "rotate(180deg)" : "none" }}><path d="M4 6l4 4 4-4"/></svg>
                  </button>
                  {isOpen && (
                    <div className="sb-children">
                      {s.items.map((it) => (
                        <NavLink key={it.to} to={it.to} className={() => `sb-child${litTab(it.key, it.to) ? " active" : ""}`}>
                          {it.label}
                        </NavLink>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </nav>
  );
}
