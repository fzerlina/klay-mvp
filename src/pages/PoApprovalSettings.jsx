import { useMemo, useState } from "react";
import { ROLE_CAPS, ROLES, USERS } from "../data/seed/roles";
import { MAX_APPROVALS, bandCeiling } from "../lib/approvalPolicy";
import { PO_ADD_RULES, PO_MODE_LABEL, requiredPoApprovals } from "../lib/purchaseOrders";
import { formatRupiahExact } from "../lib/format";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useVendors } from "../state/VendorsContext";

// Settings → Approval → Purchase orders (8 Dec 2026).
//
// The PO policy: its own amount bands and add-only rules (same engine as
// payments, lib/approvalPolicy.js), who can approve, and the "PO required"
// rule for bills — Off / Warn / Required, from an amount, with exempt vendors.
// Nobody else in the market has a warn-only mode or vendor exemptions
// (docs/research/purchase-order §3.6).

const fmt = (n) => formatRupiahExact(n);
const digits = (s) => Number(String(s).replace(/[^\d]/g, "")) || 0;
const CHOICES = [0, 1, 2];

function bandLabel(bands, i) {
  const ceiling = bandCeiling(bands, i);
  if (i === 0) return `Up to ${fmt(ceiling)}`;
  if (ceiling == null) return `Above ${fmt(bands[i].from)}`;
  return `${fmt(bands[i].from)} – ${fmt(ceiling)}`;
}

const MODE_HELP = {
  off: "Bills don't need a PO. Use this while the team is still getting used to raising POs.",
  warn: "A bill without a PO gets a “No PO” flag that whoever reviews the bill has to acknowledge. Nothing is blocked.",
  required: "A bill without a PO can still be uploaded and drafted — OCR keeps working — but can't be submitted for approval until a PO is linked. Someone who can approve POs can override it with a reason, which is logged on the bill.",
};

export default function PoApprovalSettings({ record, showToast }) {
  const { policy, setPolicy, requirement, setRequirement } = usePurchaseOrders();
  const { vendors, vendorById } = useVendors();
  const [addExempt, setAddExempt] = useState("");

  const approvers = useMemo(() => USERS
    .filter((u) => u.status === "Active" && (u.roleKeys || []).some((k) => (ROLE_CAPS[k]?.purchasing || []).includes("approve")))
    .map((u) => ({ ...u, roleLabel: u.roleKeys.map((k) => ROLES.find((r) => r.key === k)?.name || k).join(" · ") })), []);

  const setBandFloor = (id, from) => setPolicy((p) => ({ ...p, bands: p.bands.map((b) => (b.id === id ? { ...b, from } : b)).sort((a, b) => a.from - b.from) }));
  const setBandApprovals = (id, approvals) => { setPolicy((p) => ({ ...p, bands: p.bands.map((b) => (b.id === id ? { ...b, approvals } : b)) })); record(`PO band approvals changed to ${approvals}`); };
  const toggleRule = (key) => setPolicy((p) => {
    const next = !p.rules[key];
    record(`PO rule "${PO_ADD_RULES.find((r) => r.key === key).label}" turned ${next ? "on" : "off"}`);
    return { ...p, rules: { ...p.rules, [key]: next } };
  });
  const setMode = (mode) => { setRequirement((r) => ({ ...r, mode })); record(`Bills without a PO: ${PO_MODE_LABEL[mode]}`); showToast(`Bills without a PO — ${PO_MODE_LABEL[mode]}`); };

  // Simulator
  const [amount, setAmount] = useState(71928000);
  const [ctx, setCtx] = useState({ isFirstPo: true, vendorUnapproved: false, hasAttachment: true });
  const result = requiredPoApprovals(amount, ctx, policy);

  return (
    <>
      <div className="apv-principle">
        <span className="apv-principle-k">A PO has its own approval.</span>
        <span>
          Worked out when it's submitted — the band from the PO total, then each rule that raises it, capped at{" "}
          <strong>{MAX_APPROVALS}</strong>. The person who raised the PO never approves it. When Purchase Requests ship, an
          approved request will be able to carry its PO through.
        </span>
      </div>

      <section className="apv-sec">
        <div className="apv-sec-head">
          <div>
            <h2 className="apv-sec-title">Amount bands</h2>
            <p className="apv-sec-sub">Read off the PO total, PPN included — what the company is committing to pay.</p>
          </div>
        </div>
        <div className="apv-band-table">
          <div className="apv-band-row head"><div>PO total</div><div>Band starts at</div><div>Approvals required</div><div /></div>
          {policy.bands.map((b, i) => (
            <div className="apv-band-row" key={b.id}>
              <div className="apv-band-label">{bandLabel(policy.bands, i)}</div>
              <div>
                {i === 0 ? <span className="apv-band-fixed">Rp 0</span> : (
                  <span className="apv-band-input">
                    <span className="apv-band-prefix">Rp</span>
                    <input inputMode="numeric" value={b.from.toLocaleString("id-ID")} onChange={(e) => setBandFloor(b.id, digits(e.target.value))} />
                  </span>
                )}
              </div>
              <div className="apv-band-choices">
                {CHOICES.map((n) => (
                  <button key={n} type="button" className={`apv-choice${b.approvals === n ? " on" : ""}`} onClick={() => setBandApprovals(b.id, n)}>{n === 0 ? "None" : n}</button>
                ))}
              </div>
              <div className="apv-band-act" />
            </div>
          ))}
        </div>
        {policy.bands[0].approvals === 0 && (
          <p className="apv-note">
            A PO below {fmt(policy.bands[1]?.from || 0)} is approved when it's submitted. It still goes on record with who raised it,
            and its bill still goes through bill approval.
          </p>
        )}
      </section>

      <section className="apv-sec">
        <div className="apv-sec-head">
          <div>
            <h2 className="apv-sec-title">Rules that add an approver</h2>
            <p className="apv-sec-sub">Facts Klay already knows when the PO is submitted. They only ever add.</p>
          </div>
        </div>
        <div className="apv-rules">
          {PO_ADD_RULES.map((r) => {
            const on = !!policy.rules[r.key];
            return (
              <div className={`apv-rule${on ? " on" : ""}`} key={r.key}>
                <div className="apv-rule-body">
                  <div className="apv-rule-top"><span className="apv-rule-label">{r.label}</span><span className="apv-rule-delta">+1</span></div>
                  <div className="apv-rule-hint">{r.hint}</div>
                  <div className="apv-rule-why">{r.why}</div>
                </div>
                <button type="button" role="switch" aria-checked={on} aria-label={r.label} className={`pp-switch${on ? " on" : ""}`} onClick={() => toggleRule(r.key)}>
                  <span className="pp-switch-knob" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <section className="apv-sec">
        <div className="apv-sec-head">
          <div>
            <h2 className="apv-sec-title">Who can approve</h2>
            <p className="apv-sec-sub">
              Everyone whose role has <em>Approve</em> on Purchasing (Users &amp; Roles). There are no per-person limits on POs in this
              version — the band decides how many sign, not who.
            </p>
          </div>
        </div>
        <div className="apv-rules">
          {approvers.slice(0, 6).map((u) => (
            <div className="apv-rule on" key={u.id}>
              <div className="apv-rule-body">
                <div className="apv-rule-top"><span className="apv-rule-label">{u.name}</span></div>
                <div className="apv-rule-hint">{u.roleLabel}</div>
              </div>
            </div>
          ))}
        </div>
        {approvers.length > 6 && <p className="apv-note">and {approvers.length - 6} more — see Users &amp; Roles.</p>}
      </section>

      <section className="apv-sec">
        <div className="apv-sec-head">
          <div>
            <h2 className="apv-sec-title">Bills without a PO</h2>
            <p className="apv-sec-sub">Whether a vendor bill has to be linked to a PO before it can go for approval.</p>
          </div>
        </div>
        <div className="apv-band-choices" role="radiogroup" aria-label="Bills without a PO">
          {["off", "warn", "required"].map((m) => (
            <button key={m} type="button" role="radio" aria-checked={requirement.mode === m} className={`apv-choice${requirement.mode === m ? " on" : ""}`} style={{ minWidth: 92 }} onClick={() => setMode(m)}>
              {PO_MODE_LABEL[m]}
            </button>
          ))}
        </div>
        <p className="apv-note">{MODE_HELP[requirement.mode]}</p>

        {requirement.mode !== "off" && (
          <div className="apv-band-table" style={{ marginTop: 12 }}>
            <div className="apv-band-row">
              <div className="apv-band-label">Applies to bills from</div>
              <div>
                <span className="apv-band-input">
                  <span className="apv-band-prefix">Rp</span>
                  <input inputMode="numeric" aria-label="Threshold" value={requirement.threshold.toLocaleString("id-ID")}
                    onChange={(e) => setRequirement((r) => ({ ...r, threshold: digits(e.target.value) }))}
                    onBlur={() => record(`Bills without a PO: applies from ${fmt(requirement.threshold)}`)} />
                </span>
              </div>
              <div className="apv-rule-hint">DPP, before tax. Smaller bills don't need a PO.</div>
              <div />
            </div>
            <div className="apv-band-row" style={{ alignItems: "flex-start" }}>
              <div className="apv-band-label">Vendors that never need a PO</div>
              <div style={{ gridColumn: "2 / span 2", display: "flex", flexDirection: "column", gap: 6 }}>
                {(requirement.exemptVendors || []).length === 0 && <span className="apv-rule-hint">None — every vendor needs a PO.</span>}
                {(requirement.exemptVendors || []).map((id) => (
                  <span key={id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span>{vendorById(id)?.name || id}</span>
                    <button type="button" className="apv-x" aria-label={`Remove ${vendorById(id)?.name || id}`} onClick={() => { setRequirement((r) => ({ ...r, exemptVendors: r.exemptVendors.filter((x) => x !== id) })); record(`PO exemption removed: ${vendorById(id)?.name || id}`); }}>×</button>
                  </span>
                ))}
                <span style={{ display: "flex", gap: 8 }}>
                  <select className="lg-filter-input" style={{ maxWidth: 320 }} value={addExempt} onChange={(e) => setAddExempt(e.target.value)}>
                    <option value="">Add a vendor — utilities, rent, insurance…</option>
                    {vendors.filter((v) => v.status === "active" && !(requirement.exemptVendors || []).includes(v.id)).sort((a, b) => a.name.localeCompare(b.name)).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                  <button type="button" className="apv-add" style={{ marginTop: 0 }} disabled={!addExempt} onClick={() => { setRequirement((r) => ({ ...r, exemptVendors: [...(r.exemptVendors || []), addExempt] })); record(`PO exemption added: ${vendorById(addExempt)?.name}`); setAddExempt(""); }}>+ Add</button>
                </span>
              </div>
              <div />
            </div>
          </div>
        )}
      </section>

      <section className="apv-sec apv-sim">
        <div className="apv-sec-head">
          <div>
            <h2 className="apv-sec-title">Try a PO</h2>
            <p className="apv-sec-sub">Runs the PO policy against a total — the same evaluation a PO gets when it's submitted.</p>
          </div>
        </div>
        <div className="apv-sim-grid">
          <div className="apv-sim-input">
            <label className="apv-sim-lbl">PO total</label>
            <span className="apv-band-input big">
              <span className="apv-band-prefix">Rp</span>
              <input inputMode="numeric" value={amount.toLocaleString("id-ID")} onChange={(e) => setAmount(digits(e.target.value))} />
            </span>
            <label className="apv-sim-lbl">Conditions</label>
            <div className="apv-sim-conds">
              {[["isFirstPo", "First PO to this vendor"], ["vendorUnapproved", "Vendor not yet approved"], ["noQuote", "No quote attached"]].map(([k, lbl]) => {
                const on = k === "noQuote" ? !ctx.hasAttachment : ctx[k];
                return (
                  <button key={k} type="button" className={`apv-cond${on ? " on" : ""}`}
                    onClick={() => setCtx((c) => (k === "noQuote" ? { ...c, hasAttachment: !c.hasAttachment } : { ...c, [k]: !c[k] }))}>
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="apv-sim-out">
            <div className="apv-sim-count">
              <span className="apv-sim-count-n">{result.count}</span>
              <span className="apv-sim-count-lbl">{result.count === 0 ? "approvals — approved on submit" : result.count === 1 ? "approval required" : "approvals required"}</span>
            </div>
            <div className="apv-sim-reasons">
              {result.reasons.map((r, i) => <div className={`apv-sim-reason${r.delta > 0 && i > 0 ? " add" : ""}`} key={r.key}>{r.text}</div>)}
              {result.capped && <div className="apv-sim-reason cap">{result.uncapped} would be required — capped at {MAX_APPROVALS}.</div>}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
