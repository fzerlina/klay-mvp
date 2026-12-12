import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAssets } from "../state/AssetsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import { useBills } from "../state/BillsContext";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useDimensions } from "../state/DimensionsContext";
import {
  TYPE_LABELS, TYPE_ORDER, METHOD_LABELS, METHOD_ORDER, RATE_METHODS,
  DURATION_UNIT_LABELS, COMPUTATION_LABELS, COMPUTATION_HINTS, COMPUTATION_ORDER,
  methodBuildsSchedule, durationInMonths, depreciableValue,
  BOOK_STATUS_BY_TYPE, BOOK_STATUS_LEDGER, BOOK_STATUS_SHORT, bookStatusesForType, bookStatusLabel,
  operationalStatesForType, OPERATIONAL_META, operationalApplies,
  HOLD_REASONS, DISPOSAL_REASONS, assetAccounts,
  FISCAL_GROUPS, FISCAL_METHOD_LABELS, FISCAL_PERIOD_LABELS, fiscalGroupsForType, fiscalApplies,
  fiscalMethodsForGroup, fiscalRate, assetGlDims, DIM_ROLES,
} from "../lib/fixedAssets";
import { ASSET_CATEGORIES, ASSET_ACCOUNT_ROWS_BY_TYPE, categoriesForType } from "../data/seed/fixedAssets";
import { formatDateEn } from "../lib/format";
import {
  MdFormPage, MdCard, MdGrid, MdField, MdAffixInput, MdActionBar, MdBanner, MdRowBox, MdAccount,
  MdIcon, mdIdr,
} from "../components/MasterData";
import { AssetToast, useAssetToast } from "./AssetsPage";
import "./assets.css";

// ── Create New Asset / Edit Asset ───────────────────────────────────────────
// Production Figma "Master Data" › Create New Asset (12 Dec 2026): one page of
// section cards — Import From Bill, Identity, Value & Acquisition, Status,
// Depreciation/Amortization Method & Schedule, Fiscal Configuration, General
// Ledger Account Set — with Cancel / Save as a Draft / Save Asset. Edit is the
// same page, opened from the asset (production's Edit Asset is a full page
// too), so this component takes `editAsset` and the detail page renders it in
// place; /assets/new renders it bare. No new route is needed.
//
// Creation stays ungated, as before: Save Asset lands the asset Active.
// Where it lands on the BOOK axis is still a choice — under construction, or
// in service from a named date — and only the second builds a schedule. The
// in-service date, not the acquisition date, is what starts it.
//
// In edit, schedule-defining fields freeze once a period has posted
// (scheduleLocked) and a book-status change is picked as a DESTINATION that
// opens its own dated event (in-service date, hold reason, disposal proceeds)
// — the prototype's rule, kept: no book status changes without an event, and
// no event lands in a closed period. Production's "Record Book Status
// Changes" flow does this in the Edit page too.

const DIM_LABEL = { dept: "Department", loc: "Location" };
const blankFiscal = { group: "", method: "straight_line", board_period: "monthly", start_date: "", useful_life: "", annual_rate: "", initial_accumulated: "", initial_remaining_life: "" };
const num = (v) => (v === "" || v == null ? "" : String(v));
const digits = (v) => String(v).replace(/[^0-9]/g, "");
const decimal = (v) => String(v).replace(",", ".").replace(/[^0-9.]/g, "");
const fmtThousands = (v) => (v === "" || v == null ? "" : Number(v).toLocaleString("id-ID"));

function initialForm(asset, defaults) {
  if (!asset) {
    return {
      asset_tag: "", name: "", type: "fixed_asset", category: "", serial_no: "", subsidiary: defaults.entity,
      location: "", po_id: "", description: "",
      first_value: "", acquisition_date: "", salvage_value: "",
      book_status: "in_service", service_date: "", operational_status: "in_use",
      method: defaults.method, rate: "", duration_value: "", duration_unit: "months", computation: "constant_period",
      fiscal: { ...blankFiscal }, gl_dims: null, bills: [],
    };
  }
  const f = asset.fiscal || {};
  return {
    asset_tag: asset.asset_tag, name: asset.name || "", type: asset.type, category: asset.category || "",
    serial_no: asset.serial_no || "", subsidiary: asset.subsidiary || defaults.entity,
    location: asset.location || "", po_id: asset.po_id || "", description: asset.description || "",
    first_value: num(asset.first_value), acquisition_date: asset.acquisition_date || "", salvage_value: num(asset.salvage_value || ""),
    book_status: asset.book_status, service_date: asset.service_date || "", operational_status: asset.operational_status || "",
    method: asset.method, rate: num(asset.rate), duration_value: num(asset.duration_value), duration_unit: asset.duration_unit, computation: asset.computation,
    fiscal: { ...blankFiscal, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v == null ? "" : v])) },
    gl_dims: asset.gl_dims || null, bills: [],
    // Book-status event (edit only). book_to is a destination, never a value.
    book_to: "", book_date: "", book_reason: "", book_note: "", proceeds: "", customer: "", fair_value: "",
  };
}

// Production "Import From Bill" › Select a bill: pick a bill line, and its
// description, amount, date and PO prefill the form.
function BillPicker({ onPick, onClose, exclude = [] }) {
  const { bills } = useBills();
  const [q, setQ] = useState("");
  const lines = useMemo(() => {
    const out = [];
    for (const b of bills) {
      if (b.approval === "draft" || b.approval === "rejected") continue;
      (b.items || []).forEach((it, i) => {
        if (exclude.includes(`${b.id}|${i + 1}`)) return;
        out.push({ bill: b, line: it, line_no: i + 1 });
      });
    }
    const s = q.trim().toLowerCase();
    return (s ? out.filter(({ bill, line }) => [bill.id, bill.invNo, bill.vendorName, line.desc].some((v) => String(v || "").toLowerCase().includes(s))) : out)
      .sort((a, b) => String(b.bill.date).localeCompare(String(a.bill.date)))
      .slice(0, 60);
  }, [bills, q, exclude]);
  return createPortal(
    <div className="md-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="md-modal" role="dialog" aria-label="Select a bill" style={{ width: 620 }}>
        <h2>Select a bill</h2>
        <p>Pick the bill line this asset was bought on. Its description, amount, date and purchase order fill the form; you can change them after.</p>
        <label className="md-search" style={{ width: "100%" }}>
          <MdIcon name="search" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bill, vendor or line" aria-label="Search bill, vendor or line" />
        </label>
        <div className="as-bill-pick">
          {lines.length === 0 && <div className="md-hint" style={{ padding: 12 }}>No approved bill line matches.</div>}
          {lines.map(({ bill, line, line_no }) => (
            <button key={`${bill.id}-${line_no}`} type="button" className="as-bill-opt" onClick={() => onPick({ bill, line, line_no })}>
              <span><b>{line.desc}</b></span>
              <span className="num">{mdIdr(line.subtotal)}</span>
              <span className="as-sub">{bill.invNo || bill.id} · {bill.vendorName} · {formatDateEn(bill.date)} · line {line_no}</span>
              <span className="as-sub" style={{ textAlign: "right" }}>{line.acct ? `${line.acct} ${line.acctName || ""}` : ""}</span>
            </button>
          ))}
        </div>
        <div className="md-modal-ft"><button type="button" className="md-btn outline neutral" onClick={onClose}>Cancel</button></div>
      </div>
    </div>,
    document.body,
  );
}

export default function AssetCreatePage({ editAsset = null, onCancel, onSaved }) {
  const navigate = useNavigate();
  const isEdit = Boolean(editAsset);
  const {
    assets: allAssets, addAsset, updateAsset, addBill, activateDraft, read, setOperationalStatus,
    placeInService, holdForSale, returnToService, disposeAsset,
    scheduleLocked, categoryChangeGuard, bookStatusTransitions, operationalEditable,
  } = useAssets();
  const { user } = useCurrentUser();
  const { assetDepreciationMethod } = useAccountingSettings();
  const { bills } = useBills();
  const { pos } = usePurchaseOrders();
  const { valuesOf } = useDimensions();
  const entities = valuesOf("ic");
  const locations = valuesOf("loc");
  const departments = valuesOf("dept");

  const [f, setF] = useState(() => initialForm(editAsset, { entity: entities[0] || "PT Induk", method: assetDepreciationMethod || "straight_line" }));
  const [tried, setTried] = useState(false);
  const [picking, setPicking] = useState(false);
  const [toast, flash] = useAssetToast();
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const setFiscal = (patch) => setF((x) => ({ ...x, fiscal: { ...x.fiscal, ...patch } }));

  const lock = isEdit ? scheduleLocked(editAsset) : { locked: false };
  const catLock = isEdit ? categoryChangeGuard(editAsset) : { blocked: false };
  const transitions = isEdit ? bookStatusTransitions(editAsset) : [];
  const opEditable = isEdit ? operationalEditable(editAsset) : { blocked: false };
  const r = isEdit ? read(editAsset) : null;
  const isDraft = isEdit && editAsset.lifecycle === "draft";

  // Type scopes category, book status, operational states and fiscal groups,
  // so a type change drops whatever the new type cannot hold.
  const categoryOptions = categoriesForType(f.type);
  const category = categoryOptions.some((c) => c.key === f.category) ? f.category : "";
  const bookOptions = bookStatusesForType(f.type).filter((k) => ["under_construction", "in_service"].includes(k));
  const bookStatus = bookOptions.includes(f.book_status) ? f.book_status : "in_service";
  const landsInService = isEdit && !isDraft ? Boolean(editAsset.service_date) : bookStatus === "in_service";
  const opStates = operationalStatesForType(f.type);
  const operational = opStates.includes(f.operational_status) ? f.operational_status : isEdit ? "" : opStates[0] || "";
  const needsRate = RATE_METHODS.includes(f.method);
  const needsSchedule = methodBuildsSchedule(f.method);
  const months = durationInMonths({ duration_value: f.duration_value, duration_unit: f.duration_unit });
  const fiscalGroups = fiscalGroupsForType(f.type);
  const hasFiscal = fiscalApplies(f.type);
  const fiscalMethods = f.fiscal.group ? fiscalMethodsForGroup(f.fiscal.group) : ["straight_line", "declining_balance"];
  const word = f.type === "fixed_asset" ? "Depreciation" : "Amortization";
  const dims = f.gl_dims || assetGlDims({ location: f.location, department: editAsset?.department || "" });

  const accountRows = useMemo(() => {
    if (!category) return [];
    const keys = new Set((ASSET_ACCOUNT_ROWS_BY_TYPE[f.type] || []).map(([k]) => k));
    return assetAccounts({ category }).filter((a) => keys.has(a.key));
  }, [category, f.type]);

  // ── Validation (shown after the first Save attempt, production style) ──
  const errors = {};
  if (!f.name.trim()) errors.name = "Enter the asset name.";
  if (!category) errors.category = "Select a category.";
  if (!(Number(f.first_value) > 0)) errors.first_value = "Enter the original value.";
  if (!f.acquisition_date) errors.acquisition_date = "Enter the acquisition date.";
  if (Number(f.salvage_value || 0) >= Number(f.first_value || 0) && Number(f.first_value) > 0) errors.salvage_value = "Salvage value must be below the original value.";
  if (needsSchedule && !(Number(f.duration_value) > 0)) errors.duration_value = "Enter the duration.";
  if (needsRate && !(Number(f.rate) > 0)) errors.rate = "Enter the rate per period.";
  if (!isEdit && landsInService && !f.service_date) errors.service_date = "Enter the in-service date — the schedule starts here.";
  if (isDraft && bookStatus === "in_service" && !f.service_date) errors.service_date = "Enter the in-service date — the schedule starts here.";
  // Required when an asset is created or a draft is saved as one; an older
  // record without a fiscal group can still be edited.
  if (hasFiscal && !f.fiscal.group && (!isEdit || isDraft)) errors.fiscal_group = "Select the fiscal group.";
  if (!isEdit && f.asset_tag.trim() && allAssets.some((a) => a.asset_tag === f.asset_tag.trim())) errors.asset_tag = "This Asset ID is already used.";
  const err = (k) => (tried ? errors[k] : undefined);

  function pickBill({ bill, line, line_no }) {
    const entry = { bill_id: bill.id, line_no, desc: line.desc, date: bill.date, amount: line.subtotal };
    if (isEdit) { set({ bills: [...f.bills, entry] }); setPicking(false); return; }
    // A bill line's GL account tells us the category, when one carries it.
    const catKey = Object.entries(ASSET_CATEGORIES).find(([, c]) => c.accounts?.asset === line.acct)?.[0];
    const po = pos.find((p) => p.poNo === bill.poNo);
    set({
      bills: [entry],
      name: f.name || line.desc,
      first_value: f.first_value || String(line.subtotal || ""),
      acquisition_date: f.acquisition_date || bill.date,
      po_id: f.po_id || po?.id || "",
      ...(catKey && !f.category ? { category: catKey, type: ASSET_CATEGORIES[catKey].type } : {}),
    });
    setPicking(false);
  }

  // "Register as asset" on Bill Detail lands here with ?bill=…&line=… — the
  // same prefill as picking that line in Import From Bill.
  const [params] = useSearchParams();
  useEffect(() => {
    if (isEdit) return;
    const bill = bills.find((b) => b.id === params.get("bill"));
    const lineNo = Number(params.get("line")) || 0;
    const line = bill?.items?.[lineNo - 1];
    if (line) pickBill({ bill, line, line_no: lineNo });
    const cat = params.get("category") || line?.assetCategory;
    if (cat && ASSET_CATEGORIES[cat]) setF((p) => ({ ...p, category: cat, type: ASSET_CATEGORIES[cat].type }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pickGroup(group) {
    const g = FISCAL_GROUPS[group];
    const method = fiscalMethodsForGroup(group).includes(f.fiscal.method) ? f.fiscal.method : "straight_line";
    setFiscal({
      group, method,
      useful_life: g ? String(g.years) : "",
      annual_rate: g ? String(fiscalRate(group, method)) : "",
      start_date: f.fiscal.start_date || f.service_date || "",
    });
  }

  function fiscalPayload() {
    if (!hasFiscal || !f.fiscal.group) return null;
    const x = f.fiscal;
    const n = (v) => (v === "" || v == null ? null : Number(v));
    return {
      group: x.group, method: x.method, board_period: x.board_period, start_date: x.start_date || null,
      useful_life: n(x.useful_life), annual_rate: n(x.annual_rate),
      initial_accumulated: n(x.initial_accumulated), initial_remaining_life: n(x.initial_remaining_life),
    };
  }

  const leave = () => (onCancel ? onCancel() : navigate("/assets"));

  function saveCreate(asDraft) {
    setTried(true);
    if (asDraft ? !f.name.trim() : Object.keys(errors).length) {
      flash("Check the highlighted fields", asDraft ? "A draft needs at least a name." : "Some required fields are missing.", "danger");
      return;
    }
    const sourceBill = f.bills[0];
    const asset = addAsset({
      asset_tag: f.asset_tag.trim(), lifecycle: asDraft ? "draft" : "active",
      name: f.name.trim(), description: f.description.trim(), category, serial_no: f.serial_no.trim(),
      type: f.type, subsidiary: f.subsidiary, location: f.location, po_id: f.po_id || null,
      first_value: Number(f.first_value) || 0, salvage_value: Number(f.salvage_value) || 0,
      acquisition_date: f.acquisition_date || undefined,
      book_status: bookStatus, service_date: landsInService ? f.service_date || null : null,
      operational_status: operational || null,
      method: f.method, rate: needsRate ? Number(f.rate) : null,
      duration_value: Number(f.duration_value), duration_unit: f.duration_unit, computation: f.computation,
      fiscal: fiscalPayload(), gl_dims: f.gl_dims,
      bills: f.bills, source_bill_id: sourceBill?.bill_id || null,
      actor: user.name,
    });
    flash(asDraft ? "Draft saved" : "Asset created", `${asset.name} — ${asDraft ? "saved as a draft" : BOOK_STATUS_BY_TYPE[f.type]?.[bookStatus] || bookStatus}.`);
    setTimeout(() => navigate(`/assets/${asset.id}`), 600);
  }

  // One Save, applied in a deliberate order: fields, then the ground truth,
  // then the ledger. Anything that fails stops the rest and keeps the page
  // open with the reason, so a half-applied save is never silently accepted.
  function saveEdit(activate) {
    setTried(true);
    const blocking = Object.entries(errors).filter(([k]) => !(lock.locked && ["first_value", "acquisition_date", "salvage_value", "duration_value", "rate"].includes(k)));
    if ((activate || !isDraft) && blocking.length) { flash("Check the highlighted fields", blocking[0][1], "danger"); return; }
    if (isDraft && !activate && !f.name.trim()) { flash("Check the highlighted fields", "A draft needs at least a name.", "danger"); return; }
    const done = [];
    const base = {
      name: f.name.trim(), description: f.description.trim(), category, serial_no: f.serial_no.trim(),
      subsidiary: f.subsidiary, location: f.location, po_id: f.po_id || null,
      fiscal: fiscalPayload(), gl_dims: f.gl_dims ?? editAsset.gl_dims ?? null,
    };
    const payload = lock.locked ? base : {
      ...base, type: f.type,
      first_value: Number(f.first_value) || 0, salvage_value: Number(f.salvage_value) || 0,
      acquisition_date: f.acquisition_date, method: f.method,
      rate: needsRate && f.rate !== "" ? Number(f.rate) : null,
      duration_value: Number(f.duration_value) || 1, duration_unit: f.duration_unit, computation: f.computation,
      // The in-service date is only a field while nothing has posted and the
      // asset is already in service (or still a draft); otherwise it is set
      // by the Place in service event below.
      ...(isDraft ? { book_status: bookStatus, service_date: bookStatus === "in_service" ? f.service_date || null : null } : {}),
      ...(!isDraft && editAsset.book_status === "in_service" ? { service_date: f.service_date || null } : {}),
    };
    const res = updateAsset(editAsset.id, payload, { actor: user.name });
    if (res?.error) { flash("Couldn't save", res.error, "danger"); return; }
    if (res?.changed?.length) done.push("details");

    for (const b of f.bills) addBill(editAsset.id, b);
    if (f.bills.length) done.push(f.bills.length === 1 ? "bill attached" : "bills attached");

    const opNext = operational || null;
    if (operationalApplies(f.type) && !opEditable.blocked && opNext !== (editAsset.operational_status || null)) {
      const r1 = setOperationalStatus(editAsset.id, { status: opNext, actor: user.name });
      if (!r1?.ok) { flash("Couldn't save", r1.error, "danger"); return; }
      done.push("operational status");
    }

    if (f.book_to) {
      const t = transitions.find((x) => x.to === f.book_to);
      if (t && ["service", "dispose"].includes(t.action) && !f.book_date) {
        flash("Check the highlighted fields", t.action === "service" ? "Enter the in-service date." : "Enter the disposal date.", "danger");
        return;
      }
      const fns = {
        service: () => placeInService(editAsset.id, { date: f.book_date, note: f.book_note, actor: user.name }),
        hold: () => holdForSale(editAsset.id, { reason: f.book_reason || HOLD_REASONS[0], note: f.book_note, fairValue: f.fair_value, actor: user.name }),
        return: () => returnToService(editAsset.id, { note: f.book_note, actor: user.name }),
        dispose: () => disposeAsset(editAsset.id, {
          date: f.book_date, reason: f.book_reason || DISPOSAL_REASONS[0],
          proceeds: Number(f.proceeds) || 0, customer: f.customer, actor: user.name,
        }),
      };
      const r2 = t && fns[t.action] ? fns[t.action]() : { ok: false, error: "That book status is not reachable from here." };
      if (!r2?.ok) { flash("Couldn't change the book status", r2.error, "danger"); return; }
      done.push("book status");
    }

    if (activate) {
      const r3 = activateDraft(editAsset.id, { actor: user.name });
      if (!r3?.ok) { flash("Couldn't save the draft as an asset", r3.error, "danger"); return; }
      done.push("saved as asset");
    }
    onSaved?.(done.length ? `Saved — ${done.join(", ")}` : "No changes");
  }

  // ── Fields ──
  const frozen = isEdit && lock.locked;
  const frozenTitle = frozen ? lock.reason : undefined;
  const idr = (v) => fmtThousands(v);
  const poOptions = pos.filter((p) => p.status !== "cancelled" || p.id === f.po_id);
  const attachedBills = isEdit ? (editAsset.bills || []) : [];
  const billOf = (id) => bills.find((b) => b.id === id);
  const bookTarget = transitions.find((x) => x.to === f.book_to);

  const title = isEdit ? (isDraft ? `Edit Draft — ${editAsset.name}` : editAsset.name) : "Create New Asset";
  const actionBar = (
    <MdActionBar note={isEdit && frozen ? "Schedule parameters are frozen — postings exist. Identity, fiscal and dimensions stay editable." : null}>
      <button type="button" className="md-btn outline neutral lg" onClick={leave}><MdIcon name="x" /> Cancel</button>
      {!isEdit && <button type="button" className="md-btn outline lg" onClick={() => saveCreate(true)}><MdIcon name="save" /> Save as a Draft</button>}
      {isDraft && <button type="button" className="md-btn outline lg" onClick={() => saveEdit(false)}><MdIcon name="save" /> Save Draft</button>}
      {!isEdit && <button type="button" className="md-btn primary lg" onClick={() => saveCreate(false)}><MdIcon name="checkCircle" /> Save Asset</button>}
      {isEdit && <button type="button" className="md-btn primary lg" onClick={() => saveEdit(isDraft)}><MdIcon name="checkCircle" /> {isDraft ? "Save Asset" : "Save Changes"}</button>}
    </MdActionBar>
  );

  return (
    <MdFormPage backLabel="Back to asset register" onBack={leave} title={title} actionBar={actionBar}>
      {/* Import From Bill — the payables link. Production shows it on create;
          on edit it lists what is attached and can attach a capital addition. */}
      <MdCard title={isEdit ? "Bill Attached" : "Import From Bill"}>
        {attachedBills.map((b, i) => {
          const bill = billOf(b.bill_id);
          return (
            <MdRowBox key={`a${i}`} icon="bill" side={<span className="as-mono">{mdIdr(b.amount)}</span>}>
              <b>{bill?.invNo || b.bill_id}</b><span className="sep" />{bill?.vendorName || "Not in Payables"}<span className="sep" />{b.desc}
            </MdRowBox>
          );
        })}
        {f.bills.map((b, i) => {
          const bill = billOf(b.bill_id);
          return (
            <MdRowBox key={`n${i}`} icon="bill" side={<>
              <span className="as-mono">{mdIdr(b.amount)}</span>
              <button type="button" className="md-x" aria-label="Remove bill" onClick={() => set({ bills: f.bills.filter((_, j) => j !== i) })}><MdIcon name="x" /></button>
            </>}>
              <b>{bill?.invNo || b.bill_id}</b><span className="sep" />{bill?.vendorName}<span className="sep" />{b.desc} · line {b.line_no}
            </MdRowBox>
          );
        })}
        {(isEdit || f.bills.length === 0) && (
          <button type="button" className="md-link" style={{ marginTop: attachedBills.length || f.bills.length ? 10 : 0 }} onClick={() => setPicking(true)}>
            <MdIcon name="plus" /> {isEdit ? "Attach another bill" : "Select a bill"}
          </button>
        )}
        {isEdit && f.bills.length > 0 && (
          <div className="md-hint" style={{ marginTop: 8 }}>Attaching a bill records it on the asset. The cost itself only changes through Revise Original Value.</div>
        )}
      </MdCard>

      <MdCard title="Identity">
        <MdGrid>
          <MdField label="Asset ID" optional={!isEdit} hint={isEdit ? undefined : "Leave blank to auto-generate"} error={err("asset_tag")} htmlFor="as-f-tag">
            <input id="as-f-tag" className="md-input mono" value={f.asset_tag} disabled={isEdit} placeholder="000" onChange={(e) => set({ asset_tag: e.target.value })} />
          </MdField>
          <MdField label="Asset Name" error={err("name")} htmlFor="as-f-name">
            <input id="as-f-name" className={`md-input${err("name") ? " invalid" : ""}`} value={f.name} placeholder="Input asset name" onChange={(e) => set({ name: e.target.value })} />
          </MdField>
          <MdField label="Type" help="Asset depreciates; Prepaid and Intangible amortise. Sets the categories, statuses and GL account set below." htmlFor="as-f-type">
            <select id="as-f-type" className="md-select" value={f.type} disabled={frozen} title={frozenTitle} onChange={(e) => set({ type: e.target.value })}>
              {TYPE_ORDER.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
            </select>
          </MdField>
          <MdField label="Category" help="Resolves the GL account set. The list depends on the type." error={err("category")} hint={catLock.blocked ? catLock.reason : undefined} htmlFor="as-f-cat">
            <select id="as-f-cat" className={`md-select${err("category") ? " invalid" : ""}`} value={category} disabled={catLock.blocked} onChange={(e) => set({ category: e.target.value })}>
              <option value="">Select category</option>
              {categoryOptions.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </MdField>
          <MdField label="Serial Number" optional htmlFor="as-f-serial">
            <input id="as-f-serial" className="md-input mono" value={f.serial_no} placeholder="000" onChange={(e) => set({ serial_no: e.target.value })} />
          </MdField>
          <MdField label="Entity Scope" help="The legal entity whose books carry this asset." htmlFor="as-f-entity">
            <select id="as-f-entity" className="md-select" value={f.subsidiary} onChange={(e) => set({ subsidiary: e.target.value })}>
              {[...new Set([f.subsidiary, ...entities])].filter(Boolean).map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </MdField>
          <MdField label="Location" optional htmlFor="as-f-loc">
            <select id="as-f-loc" className="md-select" value={f.location} onChange={(e) => set({ location: e.target.value })}>
              <option value="">Select location</option>
              {[...new Set([f.location, ...locations])].filter(Boolean).map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </MdField>
          <MdField label="Purchase Order" optional htmlFor="as-f-po">
            <select id="as-f-po" className="md-select" value={f.po_id} onChange={(e) => set({ po_id: e.target.value })}>
              <option value="">No purchase order</option>
              {poOptions.map((p) => <option key={p.id} value={p.id}>{p.poNo} · {formatDateEn(p.date)}</option>)}
            </select>
          </MdField>
          <MdField label="Description" optional span counter={`${f.description.length}/1000`} htmlFor="as-f-desc">
            <textarea id="as-f-desc" className="md-textarea" maxLength={1000} value={f.description} placeholder="Put a description..." onChange={(e) => set({ description: e.target.value })} />
          </MdField>
        </MdGrid>
      </MdCard>

      <MdCard title="Value & Acquisition">
        {frozen && <div style={{ marginBottom: 14 }}><MdBanner icon="lock">{lock.reason} Use Revise Original Value on the asset to change its cost.</MdBanner></div>}
        <MdGrid>
          <MdField label="Original Value" error={err("first_value")}>
            <MdAffixInput prefix="IDR" inputMode="numeric" placeholder="000" disabled={frozen} value={idr(f.first_value)} onChange={(e) => set({ first_value: digits(e.target.value) })} aria-label="Original value" />
          </MdField>
          <MdField label="Acquisition Date" hint="When the cost was incurred. This is not what starts the schedule." error={err("acquisition_date")} htmlFor="as-f-acq">
            <input id="as-f-acq" type="date" className="md-input" disabled={frozen} value={f.acquisition_date} onChange={(e) => set({ acquisition_date: e.target.value })} />
          </MdField>
          <MdField label="Salvage Value" optional help="What it is expected to be worth at the end of its life. Only the difference is released." error={err("salvage_value")}>
            <MdAffixInput prefix="IDR" inputMode="numeric" placeholder="000" disabled={frozen} value={idr(f.salvage_value)} onChange={(e) => set({ salvage_value: digits(e.target.value) })} aria-label="Salvage value" />
          </MdField>
          <MdField label={`${f.type === "fixed_asset" ? "Depreciable" : "Amortizable"} Value`} help="Original value less salvage. This is what the schedule spreads.">
            <MdAffixInput prefix="IDR" readOnly disabled value={Number(f.first_value) > 0 ? fmtThousands(depreciableValue(f.first_value, f.salvage_value)) : ""} placeholder="000" aria-label="Depreciable value" />
          </MdField>
        </MdGrid>
      </MdCard>

      <MdCard title={isEdit && !isDraft ? "Book Status" : "Status"}>
        <MdGrid>
          {isEdit && !isDraft ? (
            <>
              <MdField label="Book Status" help="Picking a new status opens the dated event it needs; nothing changes until you save." htmlFor="as-f-book">
                <select id="as-f-book" className="md-select" value={f.book_to} disabled={transitions.length === 0} onChange={(e) => set({ book_to: e.target.value, book_date: "", book_reason: "" })}>
                  <option value="">{bookStatusLabel(editAsset)} (current)</option>
                  {transitions.map((t) => (
                    <option key={t.to} value={t.to} disabled={t.blocked} title={t.blocked ? t.reason : undefined}>
                      Change to {editAsset.type === "fixed_asset" ? BOOK_STATUS_SHORT[t.to] : t.label}{t.blocked ? " — not available" : ""}
                    </option>
                  ))}
                </select>
              </MdField>
              <MdField label="In Service Date" help="The schedule starts here, not at acquisition." htmlFor="as-f-svc">
                <input id="as-f-svc" type="date" className="md-input" value={f.service_date}
                  disabled={frozen || editAsset.book_status !== "in_service"} title={frozenTitle}
                  onChange={(e) => set({ service_date: e.target.value })} />
              </MdField>
              <div className="md-span-all">
                <MdBanner>
                  <b>{bookTarget ? `${bookTarget.label}.` : `${bookStatusLabel(editAsset)}.`}</b> {BOOK_STATUS_LEDGER[bookTarget ? bookTarget.to : editAsset.book_status]}
                </MdBanner>
              </div>
              {transitions.some((t) => t.blocked) && !f.book_to && (
                <div className="md-span-all md-hint">
                  {transitions.filter((t) => t.blocked).map((t) => <div key={t.to}>{t.label}: {t.reason}</div>)}
                </div>
              )}
              {bookTarget && (
                <div className="md-span-all as-event">
                  {bookTarget.action === "service" && (
                    <MdField label="In Service Date" hint="Must fall in an open period. This date starts the schedule." htmlFor="as-f-evdate">
                      <input id="as-f-evdate" type="date" className="md-input" value={f.book_date} onChange={(e) => set({ book_date: e.target.value })} />
                    </MdField>
                  )}
                  {bookTarget.action === "hold" && (
                    <MdGrid>
                      <MdField label="Reason" htmlFor="as-f-hold">
                        <select id="as-f-hold" className="md-select" value={f.book_reason || HOLD_REASONS[0]} onChange={(e) => set({ book_reason: e.target.value })}>
                          {HOLD_REASONS.map((x) => <option key={x} value={x}>{x}</option>)}
                        </select>
                      </MdField>
                      <MdField label="Fair Value Less Costs to Sell" hint={`Carrying amount ${mdIdr(r?.book_value)}. Held at the lower of the two; a lower fair value is booked as a loss.`}>
                        <MdAffixInput prefix="IDR" inputMode="numeric" placeholder="000" value={idr(f.fair_value)} onChange={(e) => set({ fair_value: digits(e.target.value) })} aria-label="Fair value less costs to sell" />
                      </MdField>
                    </MdGrid>
                  )}
                  {bookTarget.action === "dispose" && (
                    <MdGrid>
                      <MdField label="Disposed Date" hint="Must fall in an open period." htmlFor="as-f-dispdate">
                        <input id="as-f-dispdate" type="date" className="md-input" value={f.book_date} onChange={(e) => set({ book_date: e.target.value })} />
                      </MdField>
                      <MdField label="Disposed Reason" htmlFor="as-f-dispreason">
                        <select id="as-f-dispreason" className="md-select" value={f.book_reason || DISPOSAL_REASONS[0]} onChange={(e) => set({ book_reason: e.target.value })}>
                          {DISPOSAL_REASONS.map((x) => <option key={x} value={x}>{x}</option>)}
                        </select>
                      </MdField>
                      <MdField label="Proceeds" optional hint="0 if scrapped. Gain or loss is booked against book value.">
                        <MdAffixInput prefix="IDR" inputMode="numeric" placeholder="000" value={idr(f.proceeds)} onChange={(e) => set({ proceeds: digits(e.target.value) })} aria-label="Proceeds" />
                      </MdField>
                      <MdField label="Customer" optional htmlFor="as-f-cust">
                        <input id="as-f-cust" className="md-input" value={f.customer} onChange={(e) => set({ customer: e.target.value })} placeholder="If sold" />
                      </MdField>
                    </MdGrid>
                  )}
                  <MdField label="Note" optional htmlFor="as-f-evnote">
                    <input id="as-f-evnote" className="md-input" value={f.book_note} onChange={(e) => set({ book_note: e.target.value })} />
                  </MdField>
                </div>
              )}
            </>
          ) : (
            <>
              <MdField label="Book Status" help="Where the asset lands on the books. Only In service builds a schedule." htmlFor="as-f-book">
                <select id="as-f-book" className="md-select" value={bookStatus} onChange={(e) => set({ book_status: e.target.value })}>
                  {bookOptions.map((k) => <option key={k} value={k}>{BOOK_STATUS_BY_TYPE[f.type]?.[k] || k}</option>)}
                </select>
              </MdField>
              <MdField label="In Service Date" help="The date it became available for use — the schedule starts here." error={err("service_date")} htmlFor="as-f-svc">
                <input id="as-f-svc" type="date" className="md-input" value={f.service_date} disabled={bookStatus !== "in_service"} onChange={(e) => set({ service_date: e.target.value })} />
              </MdField>
              <div className="md-span-all">
                <MdBanner>
                  {bookStatus === "in_service"
                    ? <><b>Depreciation/amortization is running.</b> The asset is in use, so a charge is posted each period from its in service date, reducing the book value over the schedule.</>
                    : <><b>No schedule yet.</b> {BOOK_STATUS_LEDGER[bookStatus]} Nothing depreciates until it is placed in service with a date.</>}
                </MdBanner>
              </div>
            </>
          )}
          <MdField label="Operational Status" help="What is happening on the ground. No ledger effect — it never changes what a period charges." hint={opEditable.blocked && isEdit ? opEditable.reason : undefined} htmlFor="as-f-op">
            {operationalApplies(f.type) ? (
              <select id="as-f-op" className="md-select" value={operational} disabled={opEditable.blocked} onChange={(e) => set({ operational_status: e.target.value })}>
                {isEdit && <option value="">Not set</option>}
                {opStates.map((k) => <option key={k} value={k}>{OPERATIONAL_META[k].label}</option>)}
              </select>
            ) : (
              <input id="as-f-op" className="md-input" disabled value="Not applicable — a prepaid is not on a floor" />
            )}
          </MdField>
        </MdGrid>
      </MdCard>

      <MdCard title={<>{word === "Depreciation" ? "Depreciation" : "Amortization"} Method &amp; Schedule</>}>
        <MdGrid>
          <MdField label="Method" htmlFor="as-f-method">
            <select id="as-f-method" className="md-select" value={f.method} disabled={frozen} title={frozenTitle} onChange={(e) => set({ method: e.target.value })}>
              {METHOD_ORDER.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
            </select>
          </MdField>
          {needsRate ? (
            <MdField label="Rate per Period" help="Applied to the remaining book value each period, e.g. 0.25." error={err("rate")} htmlFor="as-f-rate">
              <input id="as-f-rate" className="md-input mono" inputMode="decimal" disabled={frozen} value={f.rate} placeholder="0.25" onChange={(e) => set({ rate: decimal(e.target.value) })} />
            </MdField>
          ) : <div />}
          {needsSchedule ? (
            <>
              <MdField label="Duration" error={err("duration_value")} hint={f.duration_unit === "years" ? `Converted to ${months || 0} months — every schedule charges monthly.` : "One charge at each month end."}>
                <div className="as-inline">
                  <input className="md-input mono" inputMode="numeric" disabled={frozen} value={f.duration_value} placeholder="000" onChange={(e) => set({ duration_value: digits(e.target.value) })} aria-label="Duration" />
                  <select className="md-select" disabled={frozen} value={f.duration_unit} onChange={(e) => set({ duration_unit: e.target.value })} aria-label="Duration unit">
                    {Object.entries(DURATION_UNIT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
              </MdField>
              <MdField label="Computation" hint={COMPUTATION_HINTS[f.computation]} htmlFor="as-f-comp">
                <select id="as-f-comp" className="md-select" disabled={frozen} value={f.computation} onChange={(e) => set({ computation: e.target.value })}>
                  {COMPUTATION_ORDER.map((c) => <option key={c} value={c}>{COMPUTATION_LABELS[c]}</option>)}
                </select>
              </MdField>
            </>
          ) : (
            <div className="md-span-all">
              <MdBanner>Not depreciated — an indefinite-life intangible sits at cost until an impairment test moves it, so duration and computation do not apply.</MdBanner>
            </div>
          )}
        </MdGrid>
      </MdCard>

      <MdCard title="Fiscal Configuration">
        {!hasFiscal ? (
          <MdBanner>A prepaid has no PMK fiscal group — it is deducted over the period it covers, so there is no fiscal board to configure.</MdBanner>
        ) : (
          <MdGrid>
            <MdField label="Fiscal Group (PMK)" help="The statutory group sets the fiscal useful life and rate (UU PPh Pasal 11, PMK 72/2023)." error={err("fiscal_group")} htmlFor="as-f-fgroup">
              <select id="as-f-fgroup" className={`md-select${err("fiscal_group") ? " invalid" : ""}`} value={f.fiscal.group} onChange={(e) => pickGroup(e.target.value)}>
                <option value="">Select fiscal group</option>
                {fiscalGroups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
              </select>
            </MdField>
            <MdField label="Fiscal Method" help="Buildings are straight line only." htmlFor="as-f-fmethod">
              <select id="as-f-fmethod" className="md-select" value={f.fiscal.method} disabled={!f.fiscal.group}
                onChange={(e) => setFiscal({ method: e.target.value, annual_rate: f.fiscal.group ? String(fiscalRate(f.fiscal.group, e.target.value)) : "" })}>
                {fiscalMethods.map((m) => <option key={m} value={m}>{FISCAL_METHOD_LABELS[m]}</option>)}
              </select>
            </MdField>
            <MdField label="Board Period" help="How the Fiscal Board lists the charge — per month or per tax year." htmlFor="as-f-fperiod">
              <select id="as-f-fperiod" className="md-select" value={f.fiscal.board_period} onChange={(e) => setFiscal({ board_period: e.target.value })}>
                {Object.entries(FISCAL_PERIOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </MdField>
            <MdField label="Fiscal Start Date" help="The month fiscal depreciation starts. Defaults to the in service date." htmlFor="as-f-fstart">
              <input id="as-f-fstart" type="date" className="md-input" value={f.fiscal.start_date} onChange={(e) => setFiscal({ start_date: e.target.value })} />
            </MdField>
            <MdField label="Fiscal Useful Life" help="Years, from the fiscal group." htmlFor="as-f-flife">
              <input id="as-f-flife" className="md-input mono" inputMode="numeric" value={f.fiscal.useful_life} placeholder="000" onChange={(e) => setFiscal({ useful_life: digits(e.target.value) })} />
            </MdField>
            <MdField label="Fiscal Annual Rate" help="Percent per year, from the fiscal group and method.">
              <div className="as-rate">
                <input className="md-input mono" inputMode="decimal" value={f.fiscal.annual_rate} placeholder="000" onChange={(e) => setFiscal({ annual_rate: decimal(e.target.value) })} aria-label="Fiscal annual rate" />
                <span className="as-pct">%</span>
              </div>
            </MdField>
            <MdField label="Initial Fiscal Accumulated" optional help="For an asset moved from another system: the fiscal depreciation already claimed at the fiscal start date.">
              <MdAffixInput prefix="IDR" inputMode="numeric" placeholder="000" value={idr(f.fiscal.initial_accumulated)} onChange={(e) => setFiscal({ initial_accumulated: digits(e.target.value) })} aria-label="Initial fiscal accumulated" />
            </MdField>
            <MdField label="Initial Remaining Life (Years)" optional help="With an opening balance: the fiscal life still to run from the fiscal start date." htmlFor="as-f-frem">
              <input id="as-f-frem" className="md-input mono" inputMode="decimal" value={f.fiscal.initial_remaining_life} placeholder="000" onChange={(e) => setFiscal({ initial_remaining_life: decimal(e.target.value) })} />
            </MdField>
          </MdGrid>
        )}
      </MdCard>

      <MdCard title="General Ledger Account Set">
        {!category ? (
          <div className="md-hint" style={{ fontSize: 12 }}>Pick a Category and Book Status to see its GL account mapping.</div>
        ) : (
          <>
            {isEdit && <div style={{ marginBottom: 12 }}><MdBanner>Changing a dimension here applies to future journals only. Posted journals keep their original dimensions.</MdBanner></div>}
            <table className="md-mini-table">
              <thead><tr><th>Purpose</th><th style={{ width: "52%" }}>Account</th></tr></thead>
              <tbody>
                {accountRows.map((a) => (
                  <tr key={a.key}>
                    <td>{a.label}</td>
                    <td>
                      <MdAccount code={a.code} name={a.name} />
                      {DIM_ROLES.includes(a.key) && a.code && (
                        <div className="as-dims">
                          {["dept", "loc"].map((k) => (
                            <select key={k} className="md-select as-dim-sel" value={dims[a.key]?.[k] || ""} aria-label={`${a.label} ${DIM_LABEL[k]}`}
                              onChange={(e) => {
                                const next = { ...dims, [a.key]: { ...(dims[a.key] || {}), [k]: e.target.value } };
                                if (!e.target.value) delete next[a.key][k];
                                set({ gl_dims: next });
                              }}>
                              <option value="">{DIM_LABEL[k]}: none</option>
                              {(k === "dept" ? departments : locations).map((v) => <option key={v} value={v}>{DIM_LABEL[k]}: {v}</option>)}
                            </select>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="md-card-note">
              These accounts come from the asset&apos;s category, not the asset itself. Edit them in{" "}
              <button type="button" onClick={() => navigate(`/settings/fixed-assets${f.type === "fixed_asset" ? "" : `/${f.type}`}`)}>Asset Register Category Settings</button>.
              Dimensions are set here, per line, for this asset.
            </div>
          </>
        )}
      </MdCard>

      {picking && (
        <BillPicker onClose={() => setPicking(false)} onPick={pickBill}
          exclude={[...attachedBills, ...f.bills].map((b) => `${b.bill_id}|${b.line_no}`)} />
      )}
      <AssetToast toast={toast} />
    </MdFormPage>
  );
}
