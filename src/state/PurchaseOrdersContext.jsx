import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { PURCHASE_ORDERS } from "../data/seed/purchaseOrders";
import { TODAY } from "../lib/clock";
import { useApprovalWorkflows } from "./ApprovalWorkflowsContext";
import {
  DEFAULT_PO_REQUIREMENT, isoLocal, nextPoNumber, poTotals, reapprovalReasons, requiredPoApprovals,
} from "../lib/purchaseOrders";
import { DEFAULT_MATCH_TOLERANCE } from "../lib/poMatching";

// Purchase orders and the "PO required" rule for bills (Settings → General
// Settings → Purchase orders). Who approves a PO is read from Settings →
// Approval Workflow → Purchase Orders. Prototype: in memory.
//
// Every transition writes its own audit event, so the detail page's trail is
// the record's history rather than something reconstructed from fields.

const PurchaseOrdersContext = createContext(null);
const today = () => isoLocal(TODAY);
const ev = (type, action, by, note) => ({ type, action, by, at: today(), ...(note ? { note } : {}) });

export function PurchaseOrdersProvider({ children }) {
  const [pos, setPos] = useState(() => PURCHASE_ORDERS);
  // The saved PO workflow — what a PO submitted now is held to.
  const policy = useApprovalWorkflows().workflows.purchase_order;
  const [requirement, setRequirement] = useState(DEFAULT_PO_REQUIREMENT);
  // PO–Invoice Matching: how far above the PO a bill may go before someone
  // has to accept the difference (General Settings → Purchase orders).
  const [matchTolerance, setMatchTolerance] = useState(DEFAULT_MATCH_TOLERANCE);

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
        ...po, status: "open", required: 0, requiredReasons: req.reasons, approverNames: [], approvals: [], round, approvedAt: today(), rejection: null,
        audit: [...(po.audit || []), ev("approved", req.fromRequest ? `Approved on submit — ${req.reasons[0].text.replace(/ — approved on submit$/, "")}` : "Approved on submit — no approval workflow for POs", by)],
      };
    }
    // Whoever raised the PO never signs it, even when the workflow names them
    // — they're skipped, and the reasons say so. (Whoever edited an approved
    // PO is kept out of that round by canSignPo.)
    const names = req.approvers.map((p) => p.name);
    const approverNames = names.filter((n) => n !== po.createdBy);
    const reasons = approverNames.length < names.length
      ? [...req.reasons, { key: "self", text: `${names.filter((n) => !approverNames.includes(n)).join(", ")} raised it, so they don't approve it` }]
      : req.reasons;
    return {
      ...po, status: "pending", required: Math.max(1, approverNames.length), requiredReasons: reasons,
      approverNames, approvalOrder: req.order, approvals: [], round, rejection: null,
      audit: [...(po.audit || []), ev("submitted", `Submitted for approval — ${approverNames.length ? approverNames.join(req.order === "in" ? " → " : ", ") : "anyone who can approve POs"}`, by)],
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
    const left = (po.approverNames || []).filter((n) => !approvals.some((a) => a.round === po.round && a.by === n));
    return {
      ...po,
      approvals,
      ...(done ? { status: "open", approvedAt: today(), previous: undefined } : {}),
      audit: [...(po.audit || []), ev("approved", done ? "Approved" : `Approved (${approvals.filter((a) => a.round === po.round).length} of ${po.required})${po.approvalOrder === "in" && left[0] ? ` — next: ${left[0]}` : ""}`, by)],
    };
  }), [patch]);

  const rejectPo = useCallback((id, by, note) => patch(id, (po) => ({
    ...po,
    status: "draft",
    rejection: { by, at: today(), note },
    audit: [...(po.audit || []), ev("rejected", "Rejected — back to draft", by, note)],
  })), [patch]);

  // Close short per line (12 Dec 2026): `closes` is [{ lineId, qty, amount }]
  // — what's left on each line, worked out by the page from its bills. It's
  // saved on the line with the reason; the ordered qty stays as it is.
  const closeLines = useCallback((id, closes, by, reason) => patch(id, (po) => {
    const byLine = Object.fromEntries(closes.map((c) => [c.lineId, c]));
    const names = po.lines.filter((l) => byLine[l.id]).map((l) => l.desc);
    return {
      ...po,
      lines: po.lines.map((l) => (byLine[l.id] ? { ...l, closed: { qty: byLine[l.id].qty, amount: byLine[l.id].amount, reason, by, at: today() } } : l)),
      audit: [...(po.audit || []), ev("closed", `Closed short — ${names.join(", ")}`, by, reason)],
    };
  }), [patch]);

  // Reopen one line, or every closed line when no lineId is given.
  const reopenLines = useCallback((id, by, lineId) => patch(id, (po) => {
    const hit = (l) => l.closed && (!lineId || l.id === lineId);
    const names = po.lines.filter(hit).map((l) => l.desc);
    return {
      ...po,
      status: po.status === "closed" ? "open" : po.status, closeReason: null,
      lines: po.lines.map((l) => (hit(l) ? { ...l, closed: undefined } : l)),
      audit: [...(po.audit || []), ev("reopened", `Reopened — ${names.join(", ") || "PO"}`, by)],
    };
  }), [patch]);

  const cancelPo = useCallback((id, by, reason) => patch(id, (po) => ({
    ...po, status: "cancelled", cancelReason: reason,
    audit: [...(po.audit || []), ev("cancelled", "Cancelled — nothing was billed", by, reason)],
  })), [patch]);

  const poById = useCallback((id) => pos.find((p) => p.id === id) || null, [pos]);
  const poByNo = useCallback((no) => pos.find((p) => p.poNo === no) || null, [pos]);

  const value = useMemo(() => ({
    pos, poById, poByNo, createPo, savePo, submitPo, approvePo, rejectPo, closeLines, reopenLines, cancelPo,
    policy, requirement, setRequirement, matchTolerance, setMatchTolerance,
  }), [pos, poById, poByNo, createPo, savePo, submitPo, approvePo, rejectPo, closeLines, reopenLines, cancelPo, policy, requirement, matchTolerance]);

  return <PurchaseOrdersContext.Provider value={value}>{children}</PurchaseOrdersContext.Provider>;
}

export function usePurchaseOrders() {
  const ctx = useContext(PurchaseOrdersContext);
  if (!ctx) throw new Error("usePurchaseOrders must be used inside <PurchaseOrdersProvider>");
  return ctx;
}
