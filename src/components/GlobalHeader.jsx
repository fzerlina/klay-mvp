import { useState, useEffect, useRef } from "react";
import { NavLink } from "react-router-dom";
import { useCurrentUser, PERSONAS } from "../state/CurrentUserContext";
import { ROLES } from "../data/seed/roles";
import { computeApCloseSummary, computeBillPostingProgress } from "../data/seed/apClose";
import { TODAY } from "../lib/clock";

// Global header — matches Storybook "Shell / Global Header": brand-gradient bar,
// KLAY logo + "Today" pill on the left. Prototype-only controls live here too:
// the period-close pill (Storybook's "period pill" variant), Ask Klay, the
// notifications bell and the demo persona switcher (in the user-menu slot).

function initials(name) {
  if (!name) return "?";
  return name.trim().split(/\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase();
}

function primaryRoleLabel(roleKeys = []) {
  const names = roleKeys.map((k) => ROLES.find((r) => r.key === k)?.name || k);
  if (names.length === 0) return "No role";
  if (names.length === 1) return names[0];
  return `${names[0]} +${names.length - 1}`;
}

function useOutsideClose(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open, setOpen]);
  return ref;
}

function Logo() {
  return (
    // Official horizontal logo (KLAY—Brand Assets / LOGO / Klay_Logo_Horizontal-Kaolin.svg)
    <NavLink to="/command-center" className="gh-logo" aria-label="Klay home">
      <svg className="gh-logo-svg" viewBox="0 0 422.23 126.54" aria-hidden>
        <rect x="84.36" width="42.18" height="42.18" />
        <rect x="84.36" y="84.36" width="42.18" height="42.18" />
        <polygon points="42.18 42.18 42.18 0 0 0 0 42.18 0 84.36 0 126.54 42.18 126.54 42.18 84.36 84.36 84.36 84.36 42.18 42.18 42.18" />
        <path d="M180.19,30.88h12.31v28.61h8.21l15.98-28.61h13.6v2.16l-21.16,30.88,21.92,29.58v2.16h-13.82l-15.87-25.05h-8.85v25.05h-12.31V30.88Z" />
        <path d="M247.77,30.88h12.31v54.42h31.96v10.37h-44.27V30.88Z" />
        <path d="M320.32,30.88h19.33l18.89,64.78h-13.06l-4.21-16.3h-23l-4.21,16.3h-12.63l18.9-64.78ZM338.78,69.75l-1.94-7.77c-1.73-6.8-3.46-14.47-4.75-21.05h-4.43c-1.51,6.69-3.24,14.25-4.97,21.05l-1.94,7.77h18.03Z" />
        <path d="M364.04,30.88h13.28l14.36,36.17h3.13l14.68-36.17h12.74v2.16l-22.89,43.19v19.43h-12.31v-19.54l-23-43.08v-2.16Z" />
      </svg>
    </NavLink>
  );
}

function TodayPill() {
  const label = TODAY.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  return (
    <span className="gh-pill">
      <svg viewBox="0 0 24 24" aria-hidden><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>
      Today: {label}
    </span>
  );
}

// Period-close pill. Close owners (who can approve+post AP) see readiness;
// everyone else sees their open close tasks. Ring = period bills posted to GL.
function ClosePill() {
  const { hasLevel } = useCurrentUser();
  const isCloseOwner = hasLevel("ap", "approve+post");
  const s = computeApCloseSummary();
  const posting = computeBillPostingProgress();
  const R = 7;
  const C = 2 * Math.PI * R;
  const frac = posting.total ? posting.posted / posting.total : 0;
  const pct = Math.round(frac * 100);
  const sub = isCloseOwner
    ? (s.ready ? "Ready to close" : `${s.blockerCount} blocker${s.blockerCount === 1 ? "" : "s"}`)
    : (s.open === 0 ? "All caught up" : `${s.open} open task${s.open === 1 ? "" : "s"}`);
  return (
    <NavLink to="/close" className={({ isActive }) => `gh-pill gh-close${isActive ? " active" : ""}`} title={`April Close — ${sub} (${pct}% of bills posted)`}>
      <svg className="gh-close-ring" viewBox="0 0 18 18" aria-hidden>
        <circle cx="9" cy="9" r={R} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="2.2" />
        {frac > 0 && (
          <circle cx="9" cy="9" r={R} fill="none" stroke="#6FD39B" strokeWidth="2.2" strokeLinecap="round"
            strokeDasharray={`${frac * C} ${C}`} transform="rotate(-90 9 9)" />
        )}
      </svg>
      <span>April Close</span>
      <span className="gh-close-sub">· {sub}</span>
    </NavLink>
  );
}

function AskKlay() {
  return (
    <button type="button" className="gh-pill gh-btn" title="Ask Klay (⌘J)"
      onClick={() => window.dispatchEvent(new CustomEvent("klay:open-launcher"))}>
      <svg className="gh-ai-icon" viewBox="0 0 14 14" aria-hidden>
        <path d="M7 1.5l1.3 3.2L11.5 6l-3.2 1L7 10l-1.3-3L2.5 6l3.2-1.3L7 1.5z" />
        <path d="M11.5 9.5l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5.5-1.2z" />
      </svg>
      Ask Klay
      <kbd className="gh-kbd">⌘J</kbd>
    </button>
  );
}

function Notifications() {
  return (
    <button type="button" className="gh-icon-btn" title="Notifications" aria-label="Notifications">
      <svg viewBox="0 0 24 24" aria-hidden><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>
      <span className="gh-notif-dot" />
    </button>
  );
}

// User menu (Storybook "Shell / User Menu — pill"). A click opens the product
// menu: Logout only, styled as production's UserMenu. The prototype has no login
// screen, so Logout just closes the menu. Shift+click opens the demo persona
// switcher instead, which re-runs every can()/level() gate in the app.
function UserMenu() {
  const { user, setUserId } = useCurrentUser();
  const [open, setOpen] = useState(false);
  const [demo, setDemo] = useState(false);
  const ref = useOutsideClose(open, setOpen);
  const toggle = (e) => {
    setDemo(e.shiftKey);
    setOpen((o) => !o);
  };
  return (
    <div className="gh-user-wrap" ref={ref}>
      <button type="button" className={`gh-user${open ? " open" : ""}`} onClick={toggle}
        aria-haspopup="menu" aria-expanded={open}>
        <span className="gh-av">{initials(user.name)}</span>
        <span className="gh-user-id">
          <span className="gh-user-name">{user.name}</span>
          <span className="gh-user-role">{primaryRoleLabel(user.roleKeys)}</span>
        </span>
        <svg className="gh-caret" viewBox="0 0 12 12" aria-hidden><polyline points="3 5 6 8 9 5" /></svg>
      </button>
      {open && !demo && (
        <div className="gh-menu gh-menu-account" role="menu">
          <button type="button" role="menuitem" className="gh-logout" onClick={() => setOpen(false)}>
            <svg viewBox="0 0 24 24" aria-hidden><path d="M9 7.5C9.3 4 11.1 2.5 15 2.5h.2c4.3 0 6 1.7 6 6v7c0 4.3-1.7 6-6 6H15c-3.9 0-5.7-1.5-6-4.9" /><path d="M15 12H3.6M5.9 8.6 2.5 12l3.4 3.4" /></svg>
            Logout
          </button>
        </div>
      )}
      {open && demo && (
        <div className="gh-menu" role="menu">
          <div className="gh-menu-hdr">Viewing as</div>
          {PERSONAS.map((p) => (
            <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === user.id}
              className={`gh-menu-opt${p.id === user.id ? " active" : ""}`}
              onClick={() => { setUserId(p.id); setOpen(false); }}>
              <span className="gh-av gh-av-sm">{initials(p.name)}</span>
              <span className="gh-menu-opt-body">
                <span className="gh-menu-opt-name">{p.name}</span>
                <span className="gh-menu-opt-role">{primaryRoleLabel(p.roleKeys)}</span>
              </span>
              {p.id === user.id && <svg className="gh-check" viewBox="0 0 12 12" aria-hidden><polyline points="2 6 5 9 10 3" /></svg>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function GlobalHeader() {
  return (
    <header className="gh">
      <div className="gh-left">
        <Logo />
        <TodayPill />
        <ClosePill />
      </div>
      <div className="gh-right">
        <AskKlay />
        <Notifications />
        <UserMenu />
      </div>
    </header>
  );
}
