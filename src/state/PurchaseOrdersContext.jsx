import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { PURCHASE_ORDERS } from "../data/seed/purchaseOrders";
import { TODAY } from "../lib/clock";
import {
  DEFAULT_PO_REQUIREMENT, defaultPoPolicy, isoLocal, nextPoNumber, poTotals, reapprovalReasons, requiredPoApprovals,
} from "../lib/purchaseOrders";

// Purchase orders, the PO approval policy and the "PO required" rule for
// bills (Settings → Approval → Purchase orders). Prototype: in memory.
//
// Every transition writes its own audit event, so the detail page's trail is
// the record's history rather than something reconstructed from fields.

const PurchaseOrdersContext = createContext(null);
const today = () => isoLocal(TODAY);
const ev = (type, action, by, note) => ({ type, action, by, at: today(), ...(note ? { note } : {}) });

export function PurchaseOrdersProvider({ children }) {
  const [pos, setPos] = useState(() => PURCHASE_ORDERS);
  const [policy, setPolicy] = useState(defaultPoPolicy);
  const [requirement, setRequirement] = useState(DEFAULT_PO_REQUIREMENT);

  const patch = useCallback((id, fn) => setPos((prev) => prev.map((p) => (p.id === id ? fn(p) : p))), []);

  // Submitting works out the requirement once, from the policy in force, and
  // keeps it on the PO with its reasons — what the approver is told is what
  // was decided at submit, not a re-run against a policy edited since.
  const submitState = useCallback((po, by, ctx) => {
    const { total } = poTotals(po);
    const req = requiredPoApprovals(total, ctx, policy);
    const round = (po.round || 0) + 1;
    if (req.count === 0) {
      return {
        ...po, status: "open", required: 0, requiredReasons: req.reasons, approvals: [], round, approvedAt: today(), rejection: null,
        audit: [...(po.audit || []), ev("approved", "Approved on submit — below the approval band", by)],
      };
    }
    return {
      ...po, status: "pending", required: req.count, requiredReasons: req.reasons, approvals: [], round, rejection: null,
      audit: [...(po.audit || []), ev("submitted", `Submitted for approval — needs ${req.count}`, by)],
    };
  }, [policy]);

  const createPo = useCallback((draft, { by, submit, ctx }) => {
    // Built from the current list (not inside the updater) so the caller gets
    // the record back to navigate to.
    const id = `po-${String(pos.length + 1).padStart(4, "0")}`;
    const base = {
      ...draft,
      id,
      poNo: draft.poNo || nextPoNumber(pos, draft.date),
      status: "draft",
      createdBy: by,
      approvals: [],
      required: 0,
      round: 0,
      audit: [ev("created", "PO created", by)],
    };
    const created = submit ? submitState(base, by, ctx) : base;
    setPos((prev) => [created, ...prev]);
    return created;
  }, [pos, submitState]);

  // Saving an edit. A draft just saves (or submits). An approved PO applies
  // the edit directly unless it can commit more money — then it goes back
  // to approval with the reasons on the record.
  const savePo = useCallback((id, next, { by, submit, ctx }) => {
    let result = { reapproval: [] };
    patch(id, (po) => {
      const merged = { ...po, ...next };
      if (po.status === "open") {
        const reasons = reapprovalReasons(po, merged);
        if (reasons.length) {
          result = { reapproval: reasons };
          const back = { ...merged, editedBy: by, previous: { lines: po.lines, vendor: po.vendor, total: poTotals(po).total } };
          const withEvent = { ...back, audit: [...(po.audit || []), ev("edited", "Edited after approval — back to approval", by, reasons.join(" · "))] };
          return submitState(withEvent, by, ctx);
        }
        return { ...merged, audit: [...(po.audit || []), ev("edited", "Edited — applied directly (no more money committed)", by)] };
      }
      const saved = { ...merged, audit: [...(po.audit || []), ev("edited", "Draft saved", by)] };
      return submit ? submitState(saved, by, ctx) : saved;
    });
    return result;
  }, [patch, submitState]);

  const submitPo = useCallback((id, by, ctx) => patch(id, (po) => submitState(po, by, ctx)), [patch, submitState]);

  const approvePo = useCallback((id, by) => patch(id, (po) => {
    const approvals = [...(po.approvals || []), { by, at: today(), round: po.round }];
    const done = approvals.filter((a) => a.round === po.round).length >= (po.required || 0);
    return {
      ...po,
      approvals,
      ...(done ? { status: "open", approvedAt: today(), previous: undefined } : {}),
      audit: [...(po.audit || []), ev("approved", done ? "Approved" : `Approved (${approvals.filter((a) => a.round === po.round).length} of ${po.required})`, by)],
    };
  }), [patch]);

  const rejectPo = useCallback((id, by, note) => patch(id, (po) => ({
    ...po,
    status: "draft",
    rejection: { by, at: today(), note },
    audit: [...(po.audit || []), ev("rejected", "Rejected — back to draft", by, note)],
  })), [patch]);

  const closePo = useCallback((id, by, reason) => patch(id, (po) => ({
    ...po, status: "closed", closeReason: reason,
    audit: [...(po.audit || []), ev("closed", "Closed — the unbilled rest won't be ordered", by, reason)],
  })), [patch]);

  const reopenPo = useCallback((id, by) => patch(id, (po) => ({
    ...po, status: "open", closeReason: null,
    audit: [...(po.audit || []), ev("reopened", "Reopened", by)],
  })), [patch]);

  const cancelPo = useCallback((id, by, reason) => patch(id, (po) => ({
    ...po, status: "cancelled", cancelReason: reason,
    audit: [...(po.audit || []), ev("cancelled", "Cancelled — nothing was billed", by, reason)],
  })), [patch]);

  const poById = useCallback((id) => pos.find((p) => p.id === id) || null, [pos]);
  const poByNo = useCallback((no) => pos.find((p) => p.poNo === no) || null, [pos]);

  const value = useMemo(() => ({
    pos, poById, poByNo, createPo, savePo, submitPo, approvePo, rejectPo, closePo, reopenPo, cancelPo,
    policy, setPolicy, requirement, setRequirement,
  }), [pos, poById, poByNo, createPo, savePo, submitPo, approvePo, rejectPo, closePo, reopenPo, cancelPo, policy, requirement]);

  return <PurchaseOrdersContext.Provider value={value}>{children}</PurchaseOrdersContext.Provider>;
}

export function usePurchaseOrders() {
  const ctx = useContext(PurchaseOrdersContext);
  if (!ctx) throw new Error("usePurchaseOrders must be used inside <PurchaseOrdersProvider>");
  return ctx;
}
