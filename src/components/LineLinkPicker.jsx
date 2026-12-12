// Line description cell for payables forms (request, PO, bill): type a free
// description, or link the line to Master Data — an Item from Item Master or an
// Asset from Asset Register (new asset of a category, or more cost on an
// existing one). See lib/lineLinks.js for what each link means (12 Dec 2026).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ASSET_LINE_CATEGORIES, linkableAssets } from "../lib/lineLinks";
import "../pages/bill-create.css";
import "./line-link-picker.css";

const KIND = { stocked: "Stocked item", non_stocked: "Non-stocked item", service: "Service" };
const chev = <svg viewBox="0 0 24 24" aria-hidden><path d="M6 9l6 6 6-6" /></svg>;

function Hl({ text, q }) {
  const t = String(text || "");
  const i = q ? t.toLowerCase().indexOf(q) : -1;
  if (i < 0) return t;
  return <>{t.slice(0, i)}<mark>{t.slice(i, i + q.length)}</mark>{t.slice(i + q.length)}</>;
}

/**
 * value: the line's description text. link: { itemId, assetId, assetCategory }.
 * onText(text) — typed text; onPickItem(item); onPickAsset({ assetId } | { assetCategory }).
 */
export default function LineLinkPicker({
  value, link = {}, items = [], assets = [], onText, onPickItem, onPickAsset,
  onGoToItems, onGoToAssets, placeholder = "Select item or asset", ariaLabel = "Item or asset", invalid,
}) {
  const [pos, setPos] = useState(null);
  const [scope, setScope] = useState("all"); // all | items | assets
  const anchor = useRef(null);
  const pop = useRef(null);
  const open = !!pos;

  const show = () => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.max(r.width, 360);
    const left = Math.min(r.left, window.innerWidth - width - 12);
    const up = r.bottom + 360 > window.innerHeight && r.top > 370;
    setPos({ left, top: up ? r.top - 4 : r.bottom + 4, width, up });
  };
  const close = () => setPos(null);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!anchor.current?.contains(e.target) && !pop.current?.contains(e.target)) close(); };
    // Close when the page scrolls, not when the list or the input itself does.
    const scroll = (e) => { if (!pop.current?.contains(e.target) && !anchor.current?.contains(e.target)) close(); };
    const key = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", down);
    window.addEventListener("scroll", scroll, true);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); window.removeEventListener("scroll", scroll, true); document.removeEventListener("keydown", key); };
  }, [open]);

  // While a line is linked, its text is the linked record's name: search from
  // scratch rather than filtering on it.
  const linked = !!(link.itemId || link.assetId || link.assetCategory);
  const q = linked ? "" : String(value || "").toLowerCase().trim();
  const match = (...xs) => !q || xs.some((x) => String(x || "").toLowerCase().includes(q));
  const itemRows = scope === "assets" ? [] : items.filter((x) => match(x.name, x.sku)).slice(0, 30);
  // New-asset categories: the typed text becomes the asset's name, so when it
  // names no category ("Laptop Dell"), every category is still offered.
  const catHits = ASSET_LINE_CATEGORIES.filter((c) => match(c.label, c.typeLabel, "new asset"));
  const newRows = scope === "items" ? [] : (catHits.length ? catHits : ASSET_LINE_CATEGORIES);
  const assetRows = scope === "items" ? [] : linkableAssets(assets).filter((a) => match(a.name, a.asset_tag)).slice(0, q ? 20 : 8);
  const empty = !itemRows.length && !newRows.length && !assetRows.length;

  return (
    <>
      <div ref={anchor} className={`bc-input bc-select bc-combo${open ? " open" : ""}${invalid ? " invalid" : ""}`}>
        <input value={value || ""} placeholder={placeholder} title={value} aria-label={ariaLabel}
          onFocus={() => { if (!open) show(); }}
          onClick={() => { if (!open) show(); }}
          onChange={(e) => { onText(e.target.value); if (!open) show(); }} />
        <button type="button" tabIndex={-1} className="bc-combo-chev" onClick={() => (open ? close() : show())} aria-label="Show items and assets">{chev}</button>
      </div>
      {open && createPortal(
        <div ref={pop} className="bc-pop llp-pop" style={{ position: "fixed", left: pos.left, width: pos.width, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}>
          <div className="llp-scope" role="tablist">
            {[["all", "All"], ["items", "Items"], ["assets", "Assets"]].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={scope === k} className={scope === k ? "on" : ""} onClick={() => setScope(k)}>{l}</button>
            ))}
          </div>
          <div className="bc-pop-list">
            {empty && <div className="bc-pop-empty">Nothing matches — the line keeps your description.</div>}
            {itemRows.length > 0 && <div className="bc-pop-group">Items</div>}
            {itemRows.map((x) => (
              <button type="button" key={x.id} className={`bc-pop-opt${link.itemId === x.id ? " sel" : ""}`} onClick={() => { onPickItem(x); close(); }}>
                <span className="bc-pop-opt-name"><Hl text={x.name} q={q} /></span>
                <span className="bc-pop-opt-sub">{KIND[x.item_type] || "Item"} · {x.sku}</span>
              </button>
            ))}
            {(newRows.length > 0 || assetRows.length > 0) && <div className="bc-pop-group">Assets</div>}
            {/* Existing assets first: a match there is the likelier pick. */}
            {assetRows.map((a) => (
              <button type="button" key={a.id} className={`bc-pop-opt${link.assetId === a.id ? " sel" : ""}`} onClick={() => { onPickAsset({ assetId: a.id }); close(); }}>
                <span className="bc-pop-opt-name">Add to <Hl text={a.name} q={q} /></span>
                <span className="bc-pop-opt-sub">Existing asset · {a.asset_tag}{a.lifecycle === "draft" ? " · Draft" : ""}</span>
              </button>
            ))}
            {newRows.map((c) => (
              <button type="button" key={c.key} className={`bc-pop-opt${link.assetCategory === c.key ? " sel" : ""}`} onClick={() => { onPickAsset({ assetCategory: c.key }); close(); }}>
                <span className="bc-pop-opt-name">New asset · <Hl text={c.label} q={q} /></span>
                <span className="bc-pop-opt-sub">{c.typeLabel} · books to {c.acct}</span>
              </button>
            ))}
          </div>
          {(onGoToItems || onGoToAssets) && (
            <div className="bc-pop-foot">
              Not listed?{" "}
              {onGoToItems && <button type="button" onClick={onGoToItems}>New item</button>}
              {onGoToItems && onGoToAssets && " · "}
              {onGoToAssets && <button type="button" onClick={onGoToAssets}>Asset Register</button>}
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
