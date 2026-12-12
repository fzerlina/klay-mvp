import { useMemo, useState, Fragment } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useAssets, VER_FIELD_LABEL } from "../state/AssetsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useBills } from "../state/BillsContext";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useVendors } from "../state/VendorsContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import {
  TYPE_LABELS, METHOD_LABELS, DURATION_UNIT_LABELS, COMPUTATION_LABELS,
  BOOK_STATUS_LEDGER, LIFECYCLE_META, OPERATIONAL_META, operationalApplies,
  BOOK_EVENT_LABELS, statusConflicts, assetAccounts, journalLines, bookEventLines, disposalGainLoss,
  nextPeriod, categoryLabel, methodBuildsSchedule, durationInMonths, depreciableValue,
  FISCAL_GROUPS, FISCAL_METHOD_LABELS, FISCAL_PERIOD_LABELS, fiscalApplies, fiscalRate,
  buildFiscalSchedule, assetGlDims, DIM_ROLES,
} from "../lib/fixedAssets";
import { ASSET_ACCOUNT_ROWS_BY_TYPE, assetById as seedAssetById } from "../data/seed/fixedAssets";
import { DIM_BY_KEY } from "../data/seed/dimensions";
import { formatDateEn } from "../lib/format";
import {
  MdDetailPage, MdVersion, MdKpis, MdCard, MdKvGrid, MdKv, MdAccount, MdActionBar, MdBanner, MdTimeline,
  MdModal, MdEmpty, MdLifecyclePill, MdPill, MdIcon, MdRowBox, mdIdr,
} from "../components/MasterData";
import AssetCreatePage from "./AssetCreatePage";
import {
  BookStatusPill, boardWord, periodLabel, ExportBoardModal, MakeInactiveModal, AssetToast, useAssetToast,
} from "./AssetsPage";
import "./assets.css";

// ── Asset Register — detail ─────────────────────────────────────────────────
// Route /assets/:id, rebuilt to the production Figma "Master Data" › Asset
// Register Detail Page (12 Dec 2026): back link, Asset ID, name, tabs
// Overview · Depreciation/Amortization Board · Fiscal Board · Bill Attached ·
// Versions · Audit Trail, the version on the right, four KPI cards, and the
// Status / Identity / Schedule Parameters / Fiscal Configuration / General
// Ledger Account Set cards. The action bar follows the state: Make Inactive ·
// Revise Original Value · Edit on an active asset, Reactivate · Edit on an
// inactive one, Edit on a draft. Edit opens the full-page form in place
// (?edit=1), as production's Edit Asset does — no extra route.
//
// NOTHING ON THIS PAGE IS APPROVAL-GATED. What keeps that safe is
// `scheduleLocked`: method, duration, computation, rate, in-service date, type
// and accounts freeze once a period has posted (the lock icons), and Versions
// and the Audit Trail record the rest.
//
// Kept from the prototype, which production lacks: the status-conflict
// banners (floor vs books), the Book Events card with the journal each event
// moved, the Value Revisions and Disposal cards, and expanding a posted board
// row to see its debit and credit.

const OP_TONE = { in_use: "success", idle: "neutral", under_repair: "warning", in_transit: "info", awaiting_disposal: "warning", missing: "danger" };
const idNum = (n, d = 2) => (n == null || n === "" ? null : Number(n).toLocaleString("id-ID", { maximumFractionDigits: d }));
const longDate = (iso) => {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" });
};

function Dims({ dims }) {
  const entries = Object.entries(dims || {}).filter(([, v]) => v);
  if (!entries.length) return null;
  return (
    <div className="as-dims">
      {entries.map(([k, v]) => <span key={k} className="as-dim">{DIM_BY_KEY[k]?.label || k}: <b>{v}</b></span>)}
    </div>
  );
}

// Revise Original Value — kept from the prototype: it has something to say
// before it commits (the new per-period charge, the posted total and the end
// date that do not move).
function ReviseModal({ asset, onClose, onConfirm, previewValueRevision }) {
  const [newValue, setNewValue] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const preview = newValue ? previewValueRevision(asset, newValue) : null;
  const submit = () => {
    setError("");
    const res = onConfirm({ newValue, reason, note });
    if (res && !res.ok) { setError(res.error); return; }
    onClose();
  };
  return (
    <MdModal title="Revise Original Value" onClose={onClose} actions={<>
      <button type="button" className="md-btn outline neutral" onClick={onClose}>Cancel</button>
      <button type="button" className="md-btn primary" disabled={!newValue || !reason.trim()} onClick={submit}>Revise</button>
    </>}>
      <p>The effective period is always the next open one — posted charges never move. Refused below what has already been released.</p>
      <div className="as-modal-fld">
        <label className="md-label" htmlFor="as-rev-val">New Original Value</label>
        <div className="md-affix">
          <span className="md-affix-pre">IDR</span>
          <input id="as-rev-val" inputMode="numeric" value={newValue ? Number(newValue).toLocaleString("id-ID") : ""} placeholder="000" onChange={(e) => setNewValue(e.target.value.replace(/[^0-9]/g, ""))} />
        </div>
        <span className="md-hint">Currently {mdIdr(asset.value_revisions.slice(-1)[0]?.new_value ?? asset.first_value)}.</span>
      </div>
      {preview && (
        <div style={{ marginTop: 12 }}>
          <MdBanner>
            Effective <b>{periodLabel(nextPeriod(preview.last_posted_period || preview.first_period || ""))}</b>. New per-period charge{" "}
            <b>{mdIdr(preview.next_charge)}</b>. Posted total through {periodLabel(preview.last_posted_period)} stays{" "}
            <b>{mdIdr(preview.accumulated)}</b>. End date stays <b>{periodLabel(preview.final_period)}</b>.
          </MdBanner>
        </div>
      )}
      <div className="as-modal-fld">
        <label className="md-label" htmlFor="as-rev-reason">Reason</label>
        <input id="as-rev-reason" className="md-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Freight billed separately after the original invoice" />
      </div>
      <div className="as-modal-fld">
        <label className="md-label" htmlFor="as-rev-note">Note <span className="opt" style={{ fontWeight: 400, fontSize: 11, color: "var(--color-text-tertiary)" }}>optional</span></label>
        <textarea id="as-rev-note" className="md-textarea" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {error && <div className="md-err" style={{ marginTop: 8 }}>{error}</div>}
    </MdModal>
  );
}

export default function AssetDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const {
    assetById, read, reviseValue, previewValueRevision, deactivateAsset, reactivateAsset,
    scheduleLocked, deactivateGuard, categoryChangeGuard, closedThrough, changeLog, versionsOf,
  } = useAssets();
  const { user } = useCurrentUser();
  const { bills } = useBills();
  const { poById } = usePurchaseOrders();
  const { vendorById } = useVendors();
  const { entries } = useJournalEntries();
  const asset = assetById(id);

  // ?tab= opens a tab directly (e.g. a link straight to the Fiscal Board).
  const [tab, setTab] = useState(() => params.get("tab") || "overview");
  const [modal, setModal] = useState(null);
  const [year, setYear] = useState("all");
  const [fiscalYear, setFiscalYear] = useState("all");
  const [expanded, setExpanded] = useState(null);
  const [recomputed, setRecomputed] = useState(0);
  const [toast, flash] = useAssetToast();

  const r = asset ? read(asset) : null;
  // The posted journal for each period, from the journal register — matched
  // by schedule key, or by the memo the monthly entries carry.
  const jeByPeriod = useMemo(() => {
    if (!asset) return {};
    const kind = asset.type === "fixed_asset" ? "depreciation" : "amortisation";
    const memo = kind === "depreciation" ? "Monthly depreciation — " : "Monthly amortisation — ";
    const out = {};
    for (const je of entries) {
      if (je.status === "void" || je.status === "deleted") continue;
      if (je.schedule_key?.startsWith(`${kind}|`)) out[je.schedule_key.split("|")[1]] = je;
      else if (je.memo?.startsWith(memo)) {
        const [mon, yr] = je.memo.slice(memo.length).split(" ");
        const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(mon);
        if (m >= 0 && yr) out[`${yr}-${String(m + 1).padStart(2, "0")}`] = je;
      }
    }
    return out;
  }, [entries, asset?.type]); // eslint-disable-line react-hooks/exhaustive-deps
  const fiscalBoard = useMemo(() => (asset ? buildFiscalSchedule(asset) : { rows: [] }), [asset, recomputed]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!asset) {
    return (
      <MdDetailPage backLabel="Back to asset register" onBack={() => navigate("/assets")} title="Asset not found">
        <MdCard><MdEmpty icon="box" title="This asset doesn't exist" body="It may have been removed, or the link is wrong." /></MdCard>
      </MdDetailPage>
    );
  }

  if (params.get("edit") === "1") {
    return (
      <>
        <AssetCreatePage
          editAsset={asset}
          onCancel={() => setParams({}, { replace: true })}
          onSaved={(msg) => { setParams({}, { replace: true }); flash("Asset saved", msg); }}
        />
        <AssetToast toast={toast} />
      </>
    );
  }

  const word = boardWord(asset.type);
  const wordLower = word.toLowerCase();
  const lock = scheduleLocked(asset);
  const catLock = categoryChangeGuard(asset);
  const conflicts = statusConflicts(asset);
  const life = LIFECYCLE_META[asset.lifecycle] || LIFECYCLE_META.active;
  const isDraft = asset.lifecycle === "draft";
  const vlist = versionsOf(asset.id);
  const currentVersion = vlist[0]?.versionId;
  const po = asset.po_id ? poById(asset.po_id) : null;
  const billOf = (bid) => bills.find((b) => b.id === bid);
  const gainLoss = asset.disposal ? disposalGainLoss(r, asset.disposal.proceeds) : null;
  const deactivateCheck = deactivateGuard(asset);
  const canRevise = asset.lifecycle === "active" && asset.book_status !== "disposed" && r.posted_periods > 0;
  const reviseBlocked = asset.book_status === "disposed" ? "A disposed asset's value can't be revised."
    : asset.lifecycle !== "active" ? "Only an active asset's value can be revised."
      : "Nothing has posted yet, so there is no history to protect — use Edit to change the original value.";
  const dims = assetGlDims(asset);
  const accountKeys = new Set((ASSET_ACCOUNT_ROWS_BY_TYPE[asset.type] || []).map(([k]) => k));
  const accounts = assetAccounts(asset).filter((a) => accountKeys.has(a.key));
  const hasSchedule = !(r.not_in_service || r.not_depreciated || r.never_ran || isDraft);
  const currentValue = r.current_value ?? asset.first_value;

  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "board", label: `${word} Board` },
    { key: "fiscal", label: "Fiscal Board" },
    { key: "bills", label: "Bill Attached", count: asset.bills?.length || null },
    { key: "versions", label: "Versions" },
    { key: "audit", label: "Audit Trail" },
  ];

  function runRevise(payload) {
    const res = reviseValue(asset.id, { newValue: payload.newValue, reason: payload.reason, note: payload.note, actor: user.name });
    if (res?.ok) flash("Value revision recorded", `Effective ${periodLabel(res.revision.effective_period)}. Posted periods are unchanged.`);
    return res;
  }

  // ── Overview ──
  const kpis = [
    {
      label: "Original Value", value: mdIdr(currentValue),
      help: "The cost the schedule spreads. A revision changes it from the next open period.",
      hint: asset.value_revisions.length ? `First recognised at ${mdIdr(asset.first_value)}` : undefined,
    },
    {
      label: `Accumulated ${word}`, value: hasSchedule ? mdIdr(r.accumulated) : "-",
      help: `${word} posted through the last closed period (${periodLabel(closedThrough)}).`,
      hint: r.not_depreciated ? "Indefinite life — not amortised" : !hasSchedule ? "No schedule yet" : undefined,
    },
    { label: "Book Value", value: r.book_value == null ? "-" : mdIdr(r.book_value), help: "Original value less accumulated, from the schedule." },
    {
      label: "This Period's Expense", value: hasSchedule ? mdIdr(r.period_charge) : "-",
      help: "The charge posted in the last closed period.",
      hint: hasSchedule && r.last_posted_period ? periodLabel(r.last_posted_period) : undefined,
    },
  ];

  const statusRight = [
    <MdKv key="svc" label="In Service Date" locked={lock.locked} help="The schedule starts here, not at acquisition." value={longDate(asset.service_date)} />,
    asset.book_status === "held_for_sale" && <MdKv key="hfs" label="Held for Sale Since" locked value={periodLabel(asset.holds?.slice(-1)[0]?.from_period)} />,
    asset.book_status === "held_for_sale" && <MdKv key="hfr" label="Hold Reason" value={asset.holds?.slice(-1)[0]?.reason} />,
    asset.disposal && <MdKv key="dd" label="Disposed Date" locked value={longDate(asset.disposal.date)} />,
    asset.disposal && <MdKv key="dr" label="Disposed Reason" locked value={asset.disposal.reason} />,
    asset.lifecycle === "inactive" && <MdKv key="ir" label="Inactive Reason" value={asset.inactivation?.reason} />,
    <MdKv key="ver" label="Current Version" mono value={isDraft ? null : currentVersion} />,
  ].filter(Boolean);

  const fiscal = asset.fiscal;
  const fGroup = FISCAL_GROUPS[fiscal?.group];

  const overview = (
    <>
      {conflicts.map((c) => (
        <MdBanner key={c.key} tone={c.tier === "review" ? "warning" : "info"} icon="alert"><b>{c.title}.</b> {c.detail}</MdBanner>
      ))}
      {asset.lifecycle === "inactive" && (
        <MdBanner tone="warning">
          <b>Made inactive {asset.inactivation?.at ? formatDateEn(asset.inactivation.at) : ""}</b> — {asset.inactivation?.reason}.
          {asset.inactivation?.note ? ` ${asset.inactivation.note}` : ""} No value moved and no journal was written; Reactivate puts it back in the working register.
        </MdBanner>
      )}
      {isDraft && <MdBanner><b>This is a draft.</b> Nothing posts and no schedule exists until it is saved as an asset — open Edit and choose Save Asset.</MdBanner>}

      {!isDraft && <MdKpis items={kpis} />}

      <MdCard title="Status">
        <MdKvGrid
          left={<>
            <MdKv label="Lifecycle Status" help={life.hint}><MdLifecyclePill status={asset.lifecycle} /></MdKv>
            <MdKv label="Operational Status" help="What is happening on the ground. No ledger effect.">
              {!operationalApplies(asset.type) ? <span className="as-muted">Not applicable</span>
                : asset.operational_status ? <MdPill tone={OP_TONE[asset.operational_status] || "neutral"}>{OPERATIONAL_META[asset.operational_status]?.label}</MdPill> : null}
            </MdKv>
            <MdKv label="Book Status" help={isDraft ? "A draft has no book status yet." : BOOK_STATUS_LEDGER[asset.book_status]}>{isDraft ? null : <BookStatusPill asset={asset} />}</MdKv>
          </>}
          right={<>{statusRight}</>}
        />
      </MdCard>

      <MdCard title="Identity">
        <MdKvGrid
          left={<>
            <MdKv label="Asset ID" mono value={asset.asset_tag} />
            <MdKv label="Asset Name" value={asset.name} />
            <MdKv label="Type" locked={lock.locked} help="Asset depreciates; Prepaid and Intangible amortise." value={TYPE_LABELS[asset.type]} />
            <MdKv label="Category" locked={catLock.blocked} help={catLock.blocked ? catLock.reason : "Resolves the GL account set below."} value={asset.category ? categoryLabel(asset.category) : null} />
            <MdKv label="Serial Number" mono value={asset.serial_no} />
          </>}
          right={<>
            <MdKv label="Entity Scope" help="The legal entity whose books carry this asset." value={asset.subsidiary} />
            <MdKv label="Location" value={asset.location} />
            <MdKv label="Purchase Order">
              {po ? <button type="button" className="as-link as-mono" onClick={() => navigate(`/purchase-orders/${po.id}`)}>{po.poNo}</button> : asset.po_id || null}
            </MdKv>
            <MdKv label="Description" value={asset.description} />
          </>}
        />
      </MdCard>

      <MdCard title="Depreciation/Amortization Schedule Parameters">
        <MdKvGrid
          left={<>
            <MdKv label="Acquisition Date" locked={lock.locked} help="When the cost was incurred." value={longDate(asset.acquisition_date)} />
            <MdKv label="In Service Date" locked={lock.locked} help="The schedule starts here." value={longDate(asset.service_date)} />
            <MdKv label="Salvage Value" locked={lock.locked} help="Left on the books at the end of the life." mono value={mdIdr(asset.salvage_value || 0)} />
            <MdKv label={`${asset.type === "fixed_asset" ? "Depreciable" : "Amortizable"} Value`} locked={lock.locked} help="Original value less salvage — what the schedule spreads." mono value={mdIdr(depreciableValue(currentValue, asset.salvage_value))} />
          </>}
          right={<>
            <MdKv label="Method" locked={lock.locked} value={METHOD_LABELS[asset.method]} />
            {asset.rate != null && <MdKv label="Rate per Period" locked={lock.locked} mono value={idNum(asset.rate, 4)} />}
            {methodBuildsSchedule(asset.method) && (
              <>
                <MdKv label="Duration" locked={lock.locked} help={asset.duration_unit === "years" ? `${durationInMonths(asset)} months — every schedule charges monthly.` : undefined}
                  value={asset.duration_value ? `${asset.duration_value} ${DURATION_UNIT_LABELS[asset.duration_unit]}` : null} />
                <MdKv label="Computation" locked={lock.locked} value={COMPUTATION_LABELS[asset.computation]} />
              </>
            )}
          </>}
        />
        {lock.locked && <div className="md-card-note"><MdIcon name="lock" size="sm" /> {lock.reason}</div>}
      </MdCard>

      <MdCard title="Fiscal Configuration">
        {!fiscalApplies(asset.type) ? (
          <div className="md-hint" style={{ fontSize: 12 }}>A prepaid has no PMK fiscal group — it is deducted over the period it covers.</div>
        ) : (
          <MdKvGrid
            left={<>
              <MdKv label="Fiscal Group (PMK)" help="Sets the statutory useful life and rate." value={fGroup?.label} />
              <MdKv label="Method" help="Fiscal method — buildings are straight line only." value={fGroup ? FISCAL_METHOD_LABELS[fiscal.method] : null} />
              <MdKv label="Board Period" help="How the Fiscal Board lists the charge." value={fGroup ? FISCAL_PERIOD_LABELS[fiscal.board_period] : null} />
              <MdKv label="Fiscal Start Date" help="Defaults to the in service date." value={fGroup ? longDate(fiscal.start_date || asset.service_date) : null} />
            </>}
            right={<>
              <MdKv label="Fiscal Useful Life" help="Years." mono value={fGroup ? idNum(fiscal.useful_life || fGroup.years) : null} />
              <MdKv label="Fiscal Annual Rate" help="Percent per year." mono value={fGroup ? idNum(fiscal.annual_rate || fiscalRate(fiscal.group, fiscal.method)) : null} />
              <MdKv label="Initial Fiscal Accumulated" help="Opening fiscal depreciation, for an asset moved from another system." mono value={idNum(fiscal?.initial_accumulated, 0)} />
              <MdKv label="Initial Remaining Life (Years)" help="With an opening balance: the fiscal life still to run." mono value={idNum(fiscal?.initial_remaining_life)} />
            </>}
          />
        )}
      </MdCard>

      <MdCard title="General Ledger Account Set">
        {accounts.length === 0 || !asset.category ? (
          <div className="md-hint" style={{ fontSize: 12 }}>Pick a category to see its GL account mapping.</div>
        ) : (
          <table className="md-mini-table">
            <thead><tr><th>Purpose</th><th style={{ width: "48%" }}>Account</th></tr></thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.key}>
                  <td>{a.label}</td>
                  <td>
                    {a.code ? <MdAccount code={a.code} name={a.name} /> : <span className="as-muted">Not applicable</span>}
                    {a.code && DIM_ROLES.includes(a.key) && <Dims dims={dims[a.key]} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="md-card-note">
          These accounts come from the asset&apos;s category, not the asset itself. Edit them in{" "}
          <button type="button" onClick={() => navigate(`/settings/fixed-assets${asset.type === "fixed_asset" ? "" : `/${asset.type}`}`)}>Asset Register Category Settings</button>.
          Dimensions are set here, per line, for this asset.
        </div>
      </MdCard>

      {/* Michael's rule — a book-status change moves the ledger, an
          operational one does not — is only checkable if the screen shows
          the movement, so each book event carries its journal. */}
      {!isDraft && (
        <MdCard title="Book Events" sub="Every change of book status, with the journal it moved. The accounts are set in Settings › Fixed Assets › Book status.">
          <table className="md-mini-table">
            <thead><tr><th>Period</th><th>Event</th><th>Journal</th><th>Note</th></tr></thead>
            <tbody>
              {(asset.book_events || []).map((ev, i) => {
                const lines = bookEventLines(asset, ev, r);
                return (
                  <tr key={i}>
                    <td className="as-mono as-nowrap">{periodLabel(ev.period)}</td>
                    <td>{BOOK_EVENT_LABELS[ev.event] || ev.event}</td>
                    <td>
                      {lines.length === 0 ? <span className="as-muted">No journal</span> : lines.map((l, j) => (
                        <div key={j} style={l.side === "credit" ? { paddingLeft: 14 } : undefined}>
                          {l.side === "debit" ? "Dr" : "Cr"} <span className="as-mono">{l.account.code}</span> {l.account.name} · <span className="as-mono">{mdIdr(l.amount, { currency: "" })}</span>
                        </div>
                      ))}
                    </td>
                    <td className="as-muted">{ev.note || "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </MdCard>
      )}

      {asset.value_revisions.length > 0 && (
        <MdCard title="Value Revisions">
          <MdKvGrid
            left={<><MdKv label="First Recognised At" mono value={mdIdr(asset.first_value)} /><MdKv label="Carries Now" mono value={mdIdr(currentValue)} /></>}
            right={<>{asset.value_revisions.map((rev, i) => (
              <MdKv key={i} label={`Effective ${periodLabel(rev.effective_period)}`} value={<><span className="as-mono">{mdIdr(rev.new_value)}</span><span className="as-sub">{rev.reason || "-"}</span></>} />
            ))}</>}
          />
        </MdCard>
      )}

      {asset.disposal && (
        <MdCard title="Disposal">
          <MdKvGrid
            left={<>
              <MdKv label="Disposed Date" value={longDate(asset.disposal.date)} />
              <MdKv label="Disposed Reason" value={asset.disposal.reason} />
              <MdKv label="Customer" value={asset.disposal.customer} />
            </>}
            right={<>
              <MdKv label="Proceeds" mono value={mdIdr(asset.disposal.proceeds)} />
              <MdKv label="Gain / (Loss)" mono value={gainLoss == null ? null : mdIdr(gainLoss)} />
              <MdKv label="Document" mono value={asset.disposal.document_ref} />
            </>}
          />
        </MdCard>
      )}
    </>
  );

  // ── Depreciation / Amortization Board ──
  const schedule = r.schedule || [];
  const years = [...new Set(schedule.map((row) => row.period.slice(0, 4)))];
  const boardRows = year === "all" ? schedule : schedule.filter((row) => row.period.startsWith(year));
  const boardEmpty = isDraft ? { title: "No schedule for a draft", body: "Save the draft as an asset to build its schedule." }
    : r.not_depreciated ? { title: `This asset is not ${wordLower === "depreciation" ? "depreciated" : "amortised"}`, body: "It has an indefinite life, so there is no term to spread its cost over. It stays at cost until an impairment test moves it." }
      : r.never_ran ? { title: "This record never ran", body: "It was made inactive before it was placed in service, so nothing was ever charged." }
        : r.not_in_service ? { title: "No schedule exists yet", body: `This asset is not in service, so nothing is being released. A schedule is built the moment it is placed in service, from the in-service date.` }
          : schedule.length === 0 ? { title: "No schedule yet", body: "" } : null;

  const board = (
    <MdCard>
      <div className="as-board-head">
        <div>
          <h2>{word} Board</h2>
          <p>Commercial {wordLower} per period, with the journal posted to the general ledger.</p>
        </div>
        <div className="as-board-acts">
          <button type="button" className="md-btn outline" disabled={Boolean(boardEmpty)} onClick={() => setModal("export-board")}><MdIcon name="download" /> Export {word} Board</button>
        </div>
      </div>
      {boardEmpty ? <MdEmpty icon="file" title={boardEmpty.title} body={boardEmpty.body} /> : (
        <>
          <div className="as-board-tools">
            <select className="md-select" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Filter by year">
              <option value="all">All years</option>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <span className="md-hint">Posted through {periodLabel(closedThrough)}. Click a posted row for its debit and credit.</span>
          </div>
          <div className="as-board-wrap">
            <table className="md-mini-table">
              <thead>
                <tr>
                  <th>Period</th><th>Journal Entry</th><th className="num">Charge (IDR)</th><th className="num">Accumulated (IDR)</th>
                  <th className="num">Book Value (IDR)</th><th>Status</th><th style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {boardRows.map((row) => {
                  const posted = row.period <= closedThrough;
                  const je = posted ? jeByPeriod[row.period] : null;
                  const lines = posted ? journalLines(asset, row) : [];
                  const open = expanded === row.period;
                  return (
                    <Fragment key={row.period}>
                      <tr className={`${posted ? "" : "scheduled"}${row.held ? " held" : ""}${posted && lines.length ? " click" : ""}`}
                        onClick={() => posted && lines.length && setExpanded(open ? null : row.period)}>
                        <td className="as-nowrap">{periodLabel(row.period)}</td>
                        <td className="as-mono">{je ? je.je_number : <span className="as-muted">-</span>}</td>
                        <td className="num">{mdIdr(row.charge, { currency: "" })}</td>
                        <td className="num">{mdIdr(row.accumulated, { currency: "" })}</td>
                        <td className="num">{mdIdr(row.bookValue, { currency: "" })}</td>
                        <td className="as-nowrap">
                          {row.held ? <MdPill size="sm">Held for sale</MdPill> : <MdPill size="sm" tone={posted ? "success" : "info"}>{posted ? "Posted" : "Scheduled"}</MdPill>}
                          {row.revised && <span className="as-tags"><MdPill size="sm" tone="warning">Revised</MdPill></span>}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {je && (
                            <button type="button" className="as-icon-btn" title={`Open ${je.je_number}`} aria-label={`Open journal entry ${je.je_number}`} onClick={() => navigate(`/journal-entry/${je.je_number}`)}>
                              <MdIcon name="file" />
                            </button>
                          )}
                        </td>
                      </tr>
                      {open && lines.map((l, i) => (
                        <tr key={`${row.period}-j${i}`} className="je">
                          <td />
                          <td colSpan={3}>{l.debit ? <>Dr <span className="as-mono">{l.debit.code}</span> {l.debit.name}</> : "-"}</td>
                          <td colSpan={2}>{l.credit ? <>Cr <span className="as-mono">{l.credit.code}</span> {l.credit.name}</> : "-"}</td>
                          <td className="num">{mdIdr(l.amount, { currency: "" })}</td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </MdCard>
  );

  // ── Fiscal Board ──
  const fRows = fiscalBoard.rows || [];
  const fYears = [...new Set(fRows.map((x) => String(x.taxYear)))];
  const fShown = fiscalYear === "all" ? fRows : fRows.filter((x) => String(x.taxYear) === fiscalYear);
  const fiscalEmpty = {
    not_applicable: { title: "No fiscal board for a prepaid", body: "A prepaid is deducted over the period it covers, not depreciated by PMK group." },
    not_configured: { title: "No fiscal configuration yet", body: "Set the fiscal group (PMK) in Edit to build the fiscal board." },
    not_started: { title: "Fiscal depreciation hasn't started", body: isDraft ? "Save the draft as an asset first." : "It starts at the fiscal start date — set one, or place the asset in service." },
  }[fiscalBoard.reason];
  const fiscalPanel = (
    <MdCard>
      <div className="as-board-head">
        <div>
          <h2>Fiscal Board</h2>
          <p>Fiscal depreciation based on PMK asset groups, used for fiscal correction and tax filing.{fGroup ? ` ${fGroup.label}, ${FISCAL_METHOD_LABELS[fiscalBoard.method] || ""} ${idNum((fiscalBoard.rate || 0) * 100)}% a year.` : ""}</p>
        </div>
        <div className="as-board-acts">
          <button type="button" className="md-btn outline" disabled={!fRows.length} onClick={() => setModal("export-fiscal")}><MdIcon name="download" /> Export Fiscal Board</button>
          <button type="button" className="md-btn primary" disabled={!fGroup} onClick={() => { setRecomputed((n) => n + 1); flash("Fiscal board recomputed", "From the current fiscal configuration."); }}>
            <MdIcon name="restore" /> Recompute
          </button>
        </div>
      </div>
      {fiscalEmpty ? <MdEmpty icon="file" title={fiscalEmpty.title} body={fiscalEmpty.body} /> : (
        <>
          <div className="as-board-tools">
            <select className="md-select" value={fiscalYear} onChange={(e) => setFiscalYear(e.target.value)} aria-label="Filter by tax year">
              <option value="all">All tax years</option>
              {fYears.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <span className="md-hint">Fiscal only — nothing here posts to the general ledger.</span>
          </div>
          <div className="as-board-wrap">
            <table className="md-mini-table">
              <thead>
                <tr>
                  <th>Tax Year</th><th>{fiscal?.board_period === "yearly" ? "Last Month" : "Month"}</th><th>Period End</th>
                  <th className="num">Fiscal Depreciation (IDR)</th><th className="num">Cumulative Depreciation (IDR)</th><th className="num">Fiscal NBV (IDR)</th>
                </tr>
              </thead>
              <tbody>
                {fShown.map((x) => (
                  <tr key={x.period}>
                    <td>{x.taxYear}</td>
                    <td>{x.month}</td>
                    <td className="as-nowrap">{formatDateEn(x.periodEnd)}</td>
                    <td className="num">{mdIdr(x.charge, { currency: "" })}</td>
                    <td className="num">{mdIdr(x.accumulated, { currency: "" })}</td>
                    <td className="num">{mdIdr(x.nbv, { currency: "" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </MdCard>
  );

  // ── Bill Attached (the payables link) ──
  const attached = asset.bills || [];
  const billTotal = attached.reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const payTone = { paid: "success", unpaid: "warning", overdue: "danger" };
  const billsPanel = (
    <>
      {po && (
        <MdCard title="Purchase Order">
          <MdRowBox icon="file" side={<>
            <MdPill size="sm" tone={po.status === "open" ? "info" : po.status === "closed" ? "success" : "neutral"}>{po.status.charAt(0).toUpperCase() + po.status.slice(1)}</MdPill>
            <button type="button" className="md-btn outline sm" onClick={() => navigate(`/purchase-orders/${po.id}`)}>Open PO</button>
          </>}>
            <b className="as-mono">{po.poNo}</b><span className="sep" />{vendorById(po.vendor)?.name || po.vendor}<span className="sep" />{formatDateEn(po.date)}
          </MdRowBox>
        </MdCard>
      )}
      <MdCard title="Bill Attached" sub="Every AP bill that fed this asset's cost — the original purchase, plus any later capital additions. One asset can carry more than one bill.">
        {attached.length === 0 ? (
          <MdEmpty icon="bill" title="No bill attached" body="This asset wasn't capitalised from a bill. Attach one from Edit › Bill Attached." />
        ) : (
          <>
            <table className="md-mini-table">
              <thead>
                <tr><th>Bill No.</th><th>Vendor</th><th>Bill Date</th><th>Description</th><th className="num">Capitalised (IDR)</th><th>Status</th></tr>
              </thead>
              <tbody>
                {attached.map((b, i) => {
                  const bill = billOf(b.bill_id);
                  return (
                    <tr key={i} className={bill ? "click" : ""} onClick={() => bill && navigate(`/bills/${bill.id}`)}>
                      <td className="as-mono as-nowrap">
                        {bill ? <span className="as-link">{bill.invNo || bill.id}</span> : b.bill_id}
                        <span className="as-sub">{b.bill_id}{b.line_no ? ` · line ${b.line_no}` : ""}{asset.source_bill_id === b.bill_id && i === attached.findIndex((x) => x.bill_id === b.bill_id) ? " · source" : ""}</span>
                      </td>
                      <td>{bill?.vendorName || <span className="as-muted">Not in Payables</span>}</td>
                      <td className="as-nowrap">{formatDateEn(b.date || bill?.date)}</td>
                      <td>{b.desc}</td>
                      <td className="num">{mdIdr(b.amount, { currency: "" })}</td>
                      <td>{bill ? <MdPill size="sm" tone={payTone[bill.pay] || "neutral"}>{bill.approval === "review" ? "In review" : bill.pay.charAt(0).toUpperCase() + bill.pay.slice(1)}</MdPill> : <span className="as-muted">-</span>}</td>
                    </tr>
                  );
                })}
                <tr className="as-board-total">
                  <td colSpan={4}>Total capitalised from bills</td>
                  <td className="num">{mdIdr(billTotal, { currency: "" })}</td>
                  <td />
                </tr>
              </tbody>
            </table>
            {billTotal !== currentValue && (
              <div className="md-card-note">
                The asset carries {mdIdr(currentValue)}; the attached bills total {mdIdr(billTotal)}. A later bill is recorded here, and the cost changes only through Revise Original Value.
              </div>
            )}
          </>
        )}
      </MdCard>
    </>
  );

  // ── Versions + Audit Trail ──
  const versionsPanel = (
    <MdCard title="Versions" sub="Every change to a governed field freezes a snapshot. A schedule copies from a version, never from a live re-read — that is what keeps a posted period posted. The operational status is audited, not versioned: it cannot reach a financial figure.">
      <MdTimeline items={vlist.map((v, i) => ({
        key: v.versionId,
        tone: i === 0 ? "info" : "",
        title: <><span className="as-mono">{v.versionId}</span>{i === 0 && <span className="as-tags"><MdPill size="sm" tone="info">Current</MdPill></span>}</>,
        meta: `${v.origin === "created" ? "Created" : "Changed"} by ${v.by} · ${formatDateEn(v.at)}`,
        body: v.changedFields?.length ? `${v.changedFields.map((k) => VER_FIELD_LABEL[k] || k).join(", ")}${v.reason ? ` — ${v.reason}` : ""}` : v.reason || null,
      }))} />
    </MdCard>
  );
  const seed = seedAssetById(asset.id);
  const seedEvents = seed ? (seed.book_events || []).slice().reverse() : [];
  const auditItems = [
    ...(changeLog[asset.id] || []).map((e, i) => ({ key: `l${i}`, tone: "info", title: e.action, meta: `${formatDateEn(e.date)} · ${e.actor}`, body: e.detail })),
    ...seedEvents.map((ev, i) => ({ key: `s${i}`, title: BOOK_EVENT_LABELS[ev.event] || ev.event, meta: `${formatDateEn(ev.date)} · ${ev.by}`, body: ev.note || null })),
  ];
  const auditPanel = (
    <MdCard title="Audit Trail">
      <MdTimeline items={auditItems} />
    </MdCard>
  );

  // ── Action bar by state ──
  let actionBar;
  if (isDraft) {
    actionBar = (
      <MdActionBar note="Draft — nothing posts until it is saved as an asset.">
        <button type="button" className="md-btn primary lg" onClick={() => setParams({ edit: "1" })}><MdIcon name="edit" /> Edit</button>
      </MdActionBar>
    );
  } else if (asset.lifecycle === "inactive") {
    actionBar = (
      <MdActionBar>
        <button type="button" className="md-btn outline lg" onClick={() => {
          const res = reactivateAsset(asset.id, { actor: user.name });
          if (res?.ok) flash("Asset reactivated", `${asset.name} is back in the working register.`); else flash("Couldn't reactivate", res?.error, "danger");
        }}><MdIcon name="restore" /> Reactivate</button>
        <button type="button" className="md-btn primary lg" onClick={() => setParams({ edit: "1" })}><MdIcon name="edit" /> Edit</button>
      </MdActionBar>
    );
  } else {
    actionBar = (
      <MdActionBar>
        <button type="button" className="md-btn danger lg" disabled={deactivateCheck.blocked} title={deactivateCheck.blocked ? deactivateCheck.reason : undefined} onClick={() => setModal("inactive")}>
          <MdIcon name="ban" /> Make Inactive
        </button>
        <button type="button" className="md-btn outline lg" disabled={!canRevise} title={canRevise ? undefined : reviseBlocked} onClick={() => setModal("revise")}>
          <MdIcon name="file" /> Revise Original Value
        </button>
        <button type="button" className="md-btn primary lg" onClick={() => setParams({ edit: "1" })}><MdIcon name="edit" /> Edit</button>
      </MdActionBar>
    );
  }

  return (
    <MdDetailPage
      backLabel="Back to asset register"
      onBack={() => navigate("/assets")}
      code={asset.asset_tag}
      title={asset.name}
      titleExtra={asset.lifecycle !== "active" ? <MdLifecyclePill status={asset.lifecycle} /> : null}
      tabs={tabs}
      activeTab={tab}
      onTab={setTab}
      version={<MdVersion label={isDraft ? "-" : currentVersion} />}
      actionBar={actionBar}
    >
      {tab === "overview" && overview}
      {tab === "board" && board}
      {tab === "fiscal" && fiscalPanel}
      {tab === "bills" && billsPanel}
      {tab === "versions" && versionsPanel}
      {tab === "audit" && auditPanel}

      {modal === "revise" && <ReviseModal asset={asset} previewValueRevision={previewValueRevision} onClose={() => setModal(null)} onConfirm={runRevise} />}
      {modal === "inactive" && (
        <MakeInactiveModal asset={asset} onClose={() => setModal(null)} onConfirm={(reason) => {
          const res = deactivateAsset(asset.id, { reason, actor: user.name });
          if (res?.ok) flash("Asset inactivated", `${asset.name} is out of the working register.`);
          return res;
        }} />
      )}
      {modal === "export-board" && <ExportBoardModal kind="depreciation" assets={[asset]} onClose={() => setModal(null)} onDone={(m) => flash(m, "Your file is downloading.")} />}
      {modal === "export-fiscal" && <ExportBoardModal kind="fiscal" assets={[asset]} onClose={() => setModal(null)} onDone={(m) => flash(m, "Your file is downloading.")} />}
      <AssetToast toast={toast} />
    </MdDetailPage>
  );
}
