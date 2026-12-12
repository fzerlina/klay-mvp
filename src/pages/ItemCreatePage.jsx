import { useCallback, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useItems } from "../state/ItemsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useInventorySubledger } from "../state/InventorySubledgerContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import { useModuleSettings } from "../state/ModuleSettingsContext";
import { useStockJournal } from "../components/RecordMovementModal";
import { ITEM_CATEGORY_TAXES, ITEM_TYPES, ITEM_TYPE_ORDER, ITEM_UOM_LABELS, UNIT_KIND_LABELS } from "../data/seed/items";
import { COMPANY } from "../data/seed/company";
import { DEFTAX_LABELS } from "../data/labels";
import { itemAccounts, unitLock } from "../lib/itemMaster";
import {
  MdFormPage, MdCard, MdGrid, MdField, MdAffixInput, MdActionBar, MdBanner, MdGlAccountSet, MdIcon, mdIdr,
} from "../components/MasterData";
import "./items.css";

// ── Create New Item / Edit Item ──────────────────────────────────────────────
// Matches the production Figma "Create New Item" (Master Data › Item Master,
// 12 Dec 2026): Identity, Units of Measure (+ unit conversion), Price & Tax
// Default, Opening Stock by warehouse, and the read-only General Ledger
// Account Set from the category. Action bar: Cancel · Save as a Draft · Save
// Item. Edit reuses the same form with production's "Changes apply to all
// locations" banner and the existing opening stock read-only.
//
// OPENING STOCK IS NOT A FIELD ON THE ITEM. Each warehouse line is handed to
// the Inventory Sub-Ledger as an opening-balance MOVEMENT at the unit cost
// given, and one draft journal entry (Dr Inventory / Cr Retained Earnings)
// follows. A Draft holds no stock, so its lines wait on the record
// (`opening_draft`) until the item is saved.

const SKU_TYPE_PREFIX = { service: "SVC", non_stocked: "NST" };
const SKU_CAT_PREFIX = { raw_material: "RAW", finished_goods: "FIN", supplies: "SUP", packaging: "PKG", service: "SVC" };
const DESC_MAX = 1000;
const num = (v) => (v === "" || v == null ? null : Number(v));
const blankLine = () => ({ loc: "", qty: "", unit_cost: "" });

/** Turn opening lines into sub-ledger movements + one draft JE. Shared with
 *  Item Detail, which records a Draft's waiting lines when it is saved. */
export function useRecordOpening() {
  const { recordOpening } = useInventorySubledger();
  const draftJournal = useStockJournal();
  return useCallback((item, lines, by) => {
    const clean = lines.filter((l) => (l.loc || "").trim());
    if (!clean.length) return null;
    const rows = clean.filter((l) => Number(l.qty) > 0)
      .map((l) => ({ unit: Number(l.qty), value: Number(l.qty) * Math.round(Number(l.unit_cost) || 0), action: "opening", loc: l.loc.trim() }));
    const je = rows.length ? draftJournal(item, rows, `Opening stock — ${item.name}`) : null;
    recordOpening(item, clean, { je_number: je, by });
    return je;
  }, [recordOpening, draftJournal]);
}

export default function ItemCreatePage() {
  const { id } = useParams();
  const { itemById } = useItems();
  const navigate = useNavigate();
  // Edit mode when routed as /items/:id/edit (route not wired yet; Item
  // Detail opens the same form at /items/:id?edit=1).
  const item = id ? itemById(id) : null;
  if (id && !item) {
    return (
      <MdFormPage backLabel="Back to items" onBack={() => navigate("/items")} title="Item not found">
        <MdCard><p className="it-muted">This item doesn’t exist or was deleted.</p></MdCard>
      </MdFormPage>
    );
  }
  return <ItemForm item={item} />;
}

/** The create / edit form. `item` = edit mode. `onDone(savedItem)` overrides
 *  the default navigation (Item Detail passes it to leave edit mode). */
export function ItemForm({ item = null, onCancel, onDone }) {
  const navigate = useNavigate();
  const { items, addItem, updateItem } = useItems();
  const { user } = useCurrentUser();
  const { read } = useInventorySubledger();
  const { inventoryCostingMethod } = useAccountingSettings();
  const { itemCategories, units, locations } = useModuleSettings();
  const recordOpeningLines = useRecordOpening();
  const editing = Boolean(item);
  const isDraftItem = editing && (item.lifecycle || "active") === "draft";

  const st = editing ? read(item, inventoryCostingMethod) : null;
  const lock = editing ? unitLock(item, st) : { locked: false };

  const unitDef = useCallback((code) => units.find((u) => u.code === code) || null, [units]);
  const convFrom = (src) => (src?.secondary_unit
    ? { secondary: src.secondary_unit, type: src.conversion_type || src.unit_kind || "count", ratio: String(src.conversion_ratio ?? ""), precision: String(src.precision ?? 0) }
    : null);

  const [sku, setSku] = useState(item?.sku || "");
  const [name, setName] = useState(item?.name || "");
  const [category, setCategory] = useState(item?.category || "");
  const [itemType, setItemType] = useState(item?.item_type || "");
  const [description, setDescription] = useState(item?.description || "");
  const [primaryUnit, setPrimaryUnit] = useState(item?.primary_unit || "");
  const [unitKind, setUnitKind] = useState(item?.unit_kind || "");
  const [conv, setConv] = useState(() => convFrom(item));
  const [currency, setCurrency] = useState(item?.sales_currency || "IDR");
  const [salesPrice, setSalesPrice] = useState(item?.sales_price == null ? "" : String(item.sales_price));
  const [purchasePrice, setPurchasePrice] = useState(item?.purchase_price == null ? "" : String(item.purchase_price));
  const [costPrice, setCostPrice] = useState(item?.cost_price == null ? "" : String(item.cost_price));
  const [taxCode, setTaxCode] = useState(item?.tax_code || "");
  const [openLines, setOpenLines] = useState(() => (isDraftItem && item.opening_draft?.length
    ? item.opening_draft.map((l) => ({ loc: l.loc, qty: String(l.qty ?? ""), unit_cost: String(l.unit_cost ?? "") }))
    : []));
  const [tried, setTried] = useState(false);
  const [toast, setToast] = useState("");
  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 2400); };

  const isService = itemType === "service";
  const isStockedType = itemType === "stocked" || (!itemType && !editing);
  const unitsLocked = editing && lock.locked;

  // Picking a category starts the Tax Default from its purchase VAT (Settings
  // → Items); the item can still change it.
  const pickCategory = (key) => {
    setCategory(key);
    const vat = ITEM_CATEGORY_TAXES[key]?.purchase_vat;
    if (vat && !taxCode) setTaxCode(vat);
  };
  // Picking a primary unit brings its kind and its default conversion from
  // Settings → Items → Units; both stay editable.
  const pickUnit = (code) => {
    setPrimaryUnit(code);
    const d = unitDef(code);
    if (!d) return;
    setUnitKind(d.kind || "count");
    setConv(d.secondary ? { secondary: d.secondary, type: d.kind || "count", ratio: String(d.ratio ?? ""), precision: String(d.precision ?? 0) } : null);
  };

  const secondaryOptions = useMemo(() => {
    const codes = [...new Set([...units.map((u) => u.code), ...Object.keys(ITEM_UOM_LABELS)])];
    return codes.filter((c) => c !== primaryUnit);
  }, [units, primaryUnit]);
  const unitLabel = (c) => (c ? (units.find((u) => u.code === c)?.label || ITEM_UOM_LABELS[c] || c) : "");

  // Warehouses: the sub-locations from Settings → Items → Locations, offered
  // as suggestions — a new name is still accepted, as before.
  const warehouseNames = useMemo(() => {
    const out = [];
    const walk = (nodes) => nodes.forEach((n) => { if (n.children?.length) walk(n.children); else out.push(n.name); });
    walk(locations || []);
    return out;
  }, [locations]);
  const existingLocs = editing && st?.state === "known" ? st.by_location : [];
  const existingNames = new Set(existingLocs.map((l) => l.loc));

  const skuPreview = useMemo(() => {
    const prefix = SKU_TYPE_PREFIX[itemType] || SKU_CAT_PREFIX[category] || "ITM";
    const nums = items.filter((x) => String(x.sku || "").startsWith(`${prefix}-`))
      .map((x) => parseInt(String(x.sku).replace(/[^0-9]/g, ""), 10)).filter((v) => !Number.isNaN(v));
    return `${prefix}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, "0")}`;
  }, [items, itemType, category]);

  const accountRows = useMemo(() => (category
    ? itemAccounts({ category }).filter((a) => a.code).map((a) => ({ purpose: a.label, code: a.code, name: a.name }))
    : []), [category]);

  // A quantity with nowhere to sit, or no cost to carry it at, is refused
  // rather than guessed. Unit cost defaults to Cost Price, then Purchase Price.
  const defaultCost = num(costPrice) ?? num(purchasePrice);
  const lineCost = (l) => (l.unit_cost !== "" ? Number(l.unit_cost) : defaultCost);
  const setLine = (i, k, v) => setOpenLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const lineIssue = (l) => {
    if (!(Number(l.qty) > 0)) return null;
    if (!l.loc.trim()) return "Pick a warehouse.";
    if (existingNames.has(l.loc.trim())) return "This warehouse already has stock. Record a movement on the Stock tab instead.";
    if (!lineCost(l)) return "Enter a unit cost, or a Cost or Purchase Price to default to.";
    return null;
  };
  const openingIssue = isStockedType && openLines.some(lineIssue);
  const openingTotal = openLines.reduce((s, l) => s + (Number(l.qty) > 0 ? Number(l.qty) * (lineCost(l) || 0) : 0), 0);

  // Errors show after the first Save attempt. A draft only needs a name.
  const errs = {
    name: !name.trim() ? "Enter the item name." : null,
    category: !category ? "Pick a category." : null,
    itemType: !itemType ? "Pick an item type." : null,
    primaryUnit: !isService && !primaryUnit ? "Pick a primary unit." : null,
    unitKind: !isService && !unitKind ? "Pick the unit kind." : null,
    conv: conv && (!conv.secondary || !(Number(conv.ratio) > 0)) ? "A conversion needs a secondary unit and a ratio above 0." : null,
  };
  const err = (k) => (tried ? errs[k] : null);

  function unitModel() {
    if (isService) {
      return { primary_unit: null, unit_kind: null, secondary_unit: null, conversion_type: null, conversion_ratio: null, precision: 0 };
    }
    return {
      primary_unit: primaryUnit || null,
      unit_kind: unitKind || null,
      secondary_unit: conv?.secondary || null,
      conversion_type: conv ? (conv.type || unitKind || "count") : null,
      conversion_ratio: conv ? Number(conv.ratio) || null : null,
      precision: conv ? Number(conv.precision) || 0 : (unitKind === "measure" ? 2 : 0),
    };
  }
  const cleanLines = () => openLines
    .filter((l) => l.loc.trim())
    .map((l) => ({ loc: l.loc.trim(), qty: Number(l.qty) || 0, unit_cost: lineCost(l) || 0 }));

  function save(asDraft) {
    setTried(true);
    const required = asDraft ? ["name"] : ["name", "category", "itemType", "primaryUnit", "unitKind", "conv"];
    const missing = required.filter((k) => errs[k]);
    if (missing.length || (isStockedType && openingIssue)) {
      flash(missing.length ? errs[missing[0]] : "Check the opening stock lines.");
      return;
    }
    const by = user.name;
    const lines = isStockedType ? cleanLines() : [];

    if (!editing) {
      const created = addItem({
        sku: sku.trim(),
        name: name.trim(),
        description: description.trim(),
        item_type: itemType || "stocked",
        category: category || "supplies",
        ...unitModel(),
        tax_code: taxCode || undefined,
        sales_currency: currency,
        purchase_price: num(purchasePrice) ?? undefined,
        sales_price: num(salesPrice) ?? undefined,
        cost_price: num(costPrice) ?? undefined,
        lifecycle: asDraft ? "draft" : "active",
        opening_draft: asDraft ? lines : undefined,
        actor: by,
      });
      const je = !asDraft && lines.length ? recordOpeningLines(created, lines, by) : null;
      flash(asDraft ? `${created.name} saved as a draft` : `${created.name} created${je ? ` · opening stock drafted as ${je}` : ""}`);
      setTimeout(() => (onDone ? onDone(created) : navigate(`/items/${created.id}`)), 600);
      return;
    }

    // Edit: only what changed goes into the patch, so the version and the
    // audit trail name the real edits.
    const patch = {};
    const setIf = (k, v) => { if (JSON.stringify(item[k] ?? null) !== JSON.stringify(v ?? null)) patch[k] = v; };
    setIf("name", name.trim());
    setIf("description", description.trim());
    setIf("category", category);
    setIf("item_type", itemType);
    if (isDraftItem && sku.trim()) setIf("sku", sku.trim());
    if (!unitsLocked) Object.entries(unitModel()).forEach(([k, v]) => setIf(k, v));
    // Seeded items carry no currency; IDR is what they mean, so it's no edit.
    if ((item.sales_currency || "IDR") !== currency) patch.sales_currency = currency;
    setIf("sales_price", num(salesPrice));
    setIf("purchase_price", num(purchasePrice));
    setIf("cost_price", num(costPrice));
    setIf("tax_code", taxCode || null);

    const activating = isDraftItem && !asDraft;
    if (isDraftItem) {
      if (activating) { if (item.opening_draft) patch.opening_draft = null; patch.lifecycle = "active"; }
      else setIf("opening_draft", lines.length ? lines : null);
    }
    const { changed } = updateItem(item.id, patch, { actor: by });
    const next = { ...item, ...patch };
    let je = null;
    if (lines.length && (activating || (!isDraftItem && isStockedType))) je = recordOpeningLines(next, lines, by);
    flash(activating
      ? `${next.name} saved and active${je ? ` · opening stock drafted as ${je}` : ""}`
      : changed.length ? `Saved — ${changed.length} field${changed.length > 1 ? "s" : ""} changed${je ? ` · ${je} drafted` : ""}` : (je ? `Opening stock drafted as ${je}` : "No changes"));
    setTimeout(() => (onDone ? onDone(next) : navigate(`/items/${item.id}`)), 500);
  }

  const cancel = () => (onCancel ? onCancel() : navigate(editing ? `/items/${item.id}` : "/items"));

  return (
    <MdFormPage
      backLabel={editing ? "Back to item" : "Back to items"}
      onBack={cancel}
      title={editing ? item.name : (name.trim() || "Create New Item")}
      actionBar={(
        <MdActionBar note={editing ? "Documents already raised keep the values they copied." : "Fields without “optional” are needed to save the item."}>
          <button type="button" className="md-btn danger" onClick={cancel}><MdIcon name="x" /> Cancel</button>
          {(!editing || isDraftItem) && (
            <button type="button" className="md-btn outline" onClick={() => save(true)}><MdIcon name="save" /> Save as a Draft</button>
          )}
          <button type="button" className="md-btn primary" onClick={() => save(false)}>
            <MdIcon name="checkCircle" /> {editing && !isDraftItem ? "Save Changes" : "Save Item"}
          </button>
        </MdActionBar>
      )}
    >
      {editing && (
        <MdBanner>
          <b>Changes apply to all locations</b>
          <div>Editing this item’s master data updates it everywhere the item is used, across all locations.</div>
        </MdBanner>
      )}

      {/* ── Identity ─────────────────────────────────────────────── */}
      <MdCard title="Identity">
        <MdGrid>
          <MdField label="Item ID (SKU)" optional={!editing || isDraftItem} hint={editing && !isDraftItem ? "An Item ID never changes once the item is live." : `Leave blank to auto-generate (${skuPreview}).`}>
            <input className="md-input mono" value={sku} onChange={(e) => setSku(e.target.value)} placeholder={skuPreview}
              disabled={editing && !isDraftItem} />
          </MdField>
          <MdField label="Item Name" error={err("name")}>
            <input className={`md-input${err("name") ? " invalid" : ""}`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter item name" />
          </MdField>
          <MdField label="Category" help="Decides the item's General Ledger accounts and starting tax default." error={err("category")}>
            <select className={`md-select${err("category") ? " invalid" : ""}`} value={category} onChange={(e) => pickCategory(e.target.value)}>
              <option value="">Select category</option>
              {itemCategories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </MdField>
          <MdField label="Item Type" help={ITEM_TYPE_ORDER.map((t) => `${ITEM_TYPES[t].label}: ${ITEM_TYPES[t].desc}`).join(" ")} error={err("itemType")}
            hint={itemType ? ITEM_TYPES[itemType].desc : null}>
            <select className={`md-select${err("itemType") ? " invalid" : ""}`} value={itemType} onChange={(e) => setItemType(e.target.value)}
              disabled={editing && st?.has_stock && itemType === "stocked"}
              title={editing && st?.has_stock ? "This item holds stock, so it stays Stocked." : undefined}>
              <option value="">Select item type</option>
              {ITEM_TYPE_ORDER.map((t) => <option key={t} value={t}>{ITEM_TYPES[t].label}</option>)}
            </select>
          </MdField>
          <MdField label="Entity Scope" help="Items belong to the company you're working in.">
            <select className="md-select" disabled value="company"><option value="company">{COMPANY.legalName}</option></select>
          </MdField>
          <div />
          <MdField label="Description" optional span counter={`${description.length}/${DESC_MAX}`}>
            <textarea className="md-textarea" value={description} maxLength={DESC_MAX} onChange={(e) => setDescription(e.target.value)} placeholder="Put a description..." />
          </MdField>
        </MdGrid>
      </MdCard>

      {/* ── Units of Measure (a service has none) ────────────────── */}
      <MdCard title="Units of Measure">
        {isService ? (
          <p className="it-muted">A service has no unit of measure — it isn’t counted, stocked or converted.</p>
        ) : (
          <>
            {unitsLocked && <div style={{ marginBottom: 14 }}><MdBanner tone="warning" icon="lock">{lock.reason}</MdBanner></div>}
            <MdGrid>
              <MdField label="Primary Unit" help="The unit stock is counted and valued in." error={err("primaryUnit")}>
                <select className={`md-select${err("primaryUnit") ? " invalid" : ""}`} value={primaryUnit} onChange={(e) => pickUnit(e.target.value)} disabled={unitsLocked}>
                  <option value="">Select primary unit</option>
                  {units.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}
                  {primaryUnit && !unitDef(primaryUnit) && <option value={primaryUnit}>{unitLabel(primaryUnit)}</option>}
                </select>
              </MdField>
              <MdField label="Primary Unit Kind" help="Count: whole things only. Measure: decimals allowed, to the conversion precision." error={err("unitKind")}>
                <select className={`md-select${err("unitKind") ? " invalid" : ""}`} value={unitKind} onChange={(e) => setUnitKind(e.target.value)} disabled={unitsLocked}>
                  <option value="">Select primary unit kind</option>
                  {Object.entries(UNIT_KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </MdField>
            </MdGrid>
            {conv ? (
              <div className="md-subbox" style={{ marginTop: 14 }}>
                <div className="md-subbox-title it-subbox-title">
                  Unit Conversion
                  {!unitsLocked && (
                    <button type="button" className="md-x" aria-label="Remove unit conversion" onClick={() => setConv(null)}><MdIcon name="trash" /></button>
                  )}
                </div>
                <MdGrid>
                  <MdField label="Secondary Unit" help="The smaller unit the primary converts into, e.g. 1 box = 24 pcs.">
                    <select className="md-select" value={conv.secondary} onChange={(e) => setConv((c) => ({ ...c, secondary: e.target.value }))} disabled={unitsLocked}>
                      <option value="">Select secondary unit</option>
                      {secondaryOptions.map((c) => <option key={c} value={c}>{unitLabel(c)}</option>)}
                    </select>
                  </MdField>
                  <MdField label="Conversion Type" help="Count: a whole-number packaging relationship. Measure: a continuous quantity.">
                    <select className="md-select" value={conv.type} onChange={(e) => setConv((c) => ({ ...c, type: e.target.value }))} disabled={unitsLocked}>
                      {Object.entries(UNIT_KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </MdField>
                  <MdField label="Conversion Ratio" help="How many secondary units make one primary unit." error={err("conv")}
                    hint={conv.secondary && Number(conv.ratio) > 0 ? `1 ${unitLabel(primaryUnit) || "unit"} = ${Number(conv.ratio).toLocaleString("id-ID")} ${unitLabel(conv.secondary)}` : null}>
                    <input className="md-input mono" type="number" min="0" value={conv.ratio} onChange={(e) => setConv((c) => ({ ...c, ratio: e.target.value }))} disabled={unitsLocked} />
                  </MdField>
                  <MdField label="Conversion Precision" help="Decimal places a quantity may carry.">
                    <input className="md-input mono" type="number" min="0" max="6" value={conv.precision} onChange={(e) => setConv((c) => ({ ...c, precision: e.target.value }))} disabled={unitsLocked} />
                  </MdField>
                </MdGrid>
              </div>
            ) : !unitsLocked && (
              <button type="button" className="md-link it-add" onClick={() => setConv({ secondary: "", type: unitKind || "count", ratio: "", precision: unitKind === "measure" ? "2" : "0" })}>
                <MdIcon name="plus" size="sm" /> Add unit conversion
              </button>
            )}
            {!editing && (
              <p className="md-hint it-note">Units lock once the item holds stock: redefining “1 box = 24 pcs” later would change what every recorded box meant.</p>
            )}
          </>
        )}
      </MdCard>

      {/* ── Price & Tax Default ──────────────────────────────────── */}
      <MdCard title="Price & Tax Default">
        <MdGrid>
          <MdField label="Sales Price Currency">
            <select className="md-select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              <option value="IDR">IDR</option>
            </select>
          </MdField>
          <MdField label="Sales Price" optional help="Pre-fills an invoice line. Left blank, the item can't go on a sales document — it's never estimated from cost.">
            <MdAffixInput prefix={currency} type="number" min="0" value={salesPrice} onChange={(e) => setSalesPrice(e.target.value)} placeholder="000" />
          </MdField>
          <MdField label="Purchase Price" optional help="Pre-fills purchase order, bill and request lines. Reference only — it values no stock.">
            <MdAffixInput prefix="IDR" type="number" min="0" value={purchasePrice} onChange={(e) => setPurchasePrice(e.target.value)} placeholder="000" />
          </MdField>
          <MdField label="Cost Price" optional help="Reference cost. Pre-fills the unit cost of opening stock; stock is valued by the Inventory Sub-Ledger from recorded movements.">
            <MdAffixInput prefix="IDR" type="number" min="0" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} placeholder="000" />
          </MdField>
          <MdField label="Tax Default" optional help="Pre-fills the tax on a document line. The document keeps its own copy.">
            <select className="md-select" value={taxCode} onChange={(e) => setTaxCode(e.target.value)}>
              <option value="">Select tax default</option>
              {Object.entries(DEFTAX_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </MdField>
        </MdGrid>
      </MdCard>

      {/* ── Opening Stock (stocked items only) ───────────────────── */}
      {isStockedType && (
        <MdCard title="Opening Stock">
          {editing && existingLocs.length > 0 && (
            <>
              <div style={{ marginBottom: 12 }}>
                <MdBanner tone="warning" icon="info">
                  Stock can’t be edited directly. To change stock, <b>record movement</b> in the Stock tab.
                </MdBanner>
              </div>
              {existingLocs.map((l) => (
                <div className="md-subbox" key={l.loc}>
                  <div className="md-subbox-title">Opening Stock by Warehouse</div>
                  <MdGrid>
                    <MdField label="Warehouse"><input className="md-input" value={l.loc} disabled /></MdField>
                    <MdField label="On Hand"><input className="md-input mono" value={l.qty.toLocaleString("id-ID")} disabled /></MdField>
                    <MdField label="Unit Cost"><MdAffixInput prefix="IDR" value={l.qty ? mdIdr(l.value / l.qty, { currency: "" }) : "-"} disabled /></MdField>
                    <MdField label="Stock Value"><MdAffixInput prefix="IDR" value={mdIdr(l.value, { currency: "" })} disabled /></MdField>
                  </MdGrid>
                </div>
              ))}
            </>
          )}
          {openLines.map((l, i) => {
            const issue = tried ? lineIssue(l) : null;
            const cost = lineCost(l);
            return (
              <div className="md-subbox" key={i}>
                <div className="md-subbox-title it-subbox-title">
                  Opening Stock by Warehouse
                  <button type="button" className="md-x" aria-label="Remove warehouse" onClick={() => setOpenLines((ls) => ls.filter((_, j) => j !== i))}><MdIcon name="trash" /></button>
                </div>
                <MdGrid>
                  <MdField label="Warehouse" help="Where the stock sits. Pick one from Settings → Items → Locations, or type a new name." error={issue}>
                    <input className="md-input" list="it-warehouses" value={l.loc} onChange={(e) => setLine(i, "loc", e.target.value)} placeholder="Select warehouse" />
                  </MdField>
                  <MdField label="On Hand" help={`Opening quantity, in ${unitLabel(primaryUnit) || "the primary unit"}.`}>
                    <input className="md-input mono" type="number" min="0" value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} placeholder="0" />
                  </MdField>
                  <MdField label="Unit Cost" help="What each unit is carried at. Defaults to Cost Price, then Purchase Price.">
                    <MdAffixInput prefix="IDR" type="number" min="0" value={l.unit_cost} onChange={(e) => setLine(i, "unit_cost", e.target.value)} placeholder={defaultCost ? String(defaultCost) : "000"} />
                  </MdField>
                  <MdField label="Stock Value" help="On Hand × Unit Cost.">
                    <MdAffixInput prefix="IDR" value={Number(l.qty) > 0 && cost ? mdIdr(Number(l.qty) * cost, { currency: "" }) : ""} placeholder="000" disabled />
                  </MdField>
                </MdGrid>
              </div>
            );
          })}
          <datalist id="it-warehouses">
            {warehouseNames.filter((w) => !existingNames.has(w)).map((w) => <option key={w} value={w} />)}
          </datalist>
          <button type="button" className="md-link it-add" onClick={() => setOpenLines((ls) => [...ls, blankLine()])}>
            <MdIcon name="plus" size="sm" /> Add opening stock by warehouse
          </button>
          {openLines.length > 0 && (
            <p className="md-hint it-note">
              {isDraftItem || !editing
                ? "Saved as opening-balance movements in the Inventory Sub-Ledger when the item is saved (a draft keeps them waiting)"
                : "Recorded as opening-balance movements in the Inventory Sub-Ledger"}
              {openingTotal > 0 ? <> — <span className="mono">{mdIdr(openingTotal)}</span>, drafted as one journal entry (Dr Inventory / Cr Retained Earnings)</> : ""}.
              After that, stock only changes through recorded movements.
            </p>
          )}
        </MdCard>
      )}

      {/* ── General Ledger Account Set (read-only) ───────────────── */}
      <MdCard title="General Ledger Account Set">
        {category ? (
          <MdGlAccountSet
            rows={accountRows}
            note={<>These accounts come from the item’s category, not the item itself. Edit them in <Link to="/settings/items">Item Category Settings</Link>.</>}
          />
        ) : (
          <p className="it-muted">Pick a category to see the accounts this item books to.</p>
        )}
      </MdCard>

      {toast && <div className="toast show">{toast}</div>}
    </MdFormPage>
  );
}
