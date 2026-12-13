import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { REQUESTS, employeePayeeOf } from "../data/seed/requests";
import { TODAY } from "../lib/clock";
import { isoLocal } from "../lib/purchaseOrders";
import { approvedEntry, withEvent } from "../lib/journalLifecycle";
import { useApprovalWorkflows } from "./ApprovalWorkflowsContext";
import { useJournalEntries } from "./JournalEntriesContext";
import {
  DEFAULT_EXPENSE_CATEGORIES, expenseJournal, nextRequestNo, requiredRequestApprovals,
} from "../lib/requests";

// Purchase & Expense Requests (12 Dec 2026 draft — lib/requests.js has the
// rules). Prototype: in memory. Every transition writes its own audit event.
//
// An EXPENSE request that clears its approval bands writes its journal here
// (status "pending"). Finance is the last approval stage: Finance's approval
// posts the journal (from the request, or from the journal entry); sending it
// back voids the journal and returns the request to the requester.

const RequestsContext = createContext(null);
const today = () => isoLocal(TODAY);
const ev = (type, action, by, note) => ({ type, action, by, at: today(), ...(note ? { note } : {}) });

export function RequestsProvider({ children }) {
  const [requests, setRequests] = useState(() => REQUESTS);
  const [categories, setCategories] = useState(() => DEFAULT_EXPENSE_CATEGORIES);
  const { workflows } = useApprovalWorkflows();
  const { entries, addJournalEntry, updateJournalEntry, peekNextJeNumber } = useJournalEntries();

  const lastJe = useRef(0);
  const patch = useCallback((id, fn) => setRequests((prev) => prev.map((r) => (r.id === id ? fn(r) : r))), []);
  // Transitions that can approve (and so write a journal) work out the next
  // state from the current list first, then commit it — the journal is never
  // written from inside a state updater (StrictMode runs those twice).
  const commit = useCallback((next) => setRequests((prev) => prev.map((r) => (r.id === next.id ? next : r))), []);

  // The approved state. An expense request writes its journal now.
  const approvedState = useCallback((req, by, note) => {
    if (req.type !== "expense") {
      return { ...req, status: "approved", approvedAt: today(), audit: [...(req.audit || []), ev("approved", note || "Approved — to order", by)] };
    }
    // Several approvals in one click (bulk approve) each get their own number.
    const peek = peekNextJeNumber();
    const n = Math.max(parseInt(peek.split("-").pop(), 10), lastJe.current + 1);
    lastJe.current = n;
    const jeNumber = `${peek.split("-").slice(0, 2).join("-")}-${String(n).padStart(4, "0")}`;
    addJournalEntry(expenseJournal(req, { jeNumber, date: today(), categories, payee: employeePayeeOf(req.requester.id) }));
    return {
      ...req, status: "approved", approvedAt: today(), jeNumber,
      audit: [...(req.audit || []), ev("approved", `${note || "Approved"} — journal ${jeNumber} waits for Finance's approval`, by)],
    };
  }, [addJournalEntry, peekNextJeNumber, categories]);

  // Submitting works out the approvers once, from the workflow in force, and
  // keeps them on the request with the reasons.
  const submitState = useCallback((req, by) => {
    const r = requiredRequestApprovals(req, workflows);
    const round = (req.round || 0) + 1;
    const base = { ...req, round, approvals: [], sentBack: null, requiredReasons: r.reasons, approvalOrder: r.order, approverNames: r.approvers, required: r.approvers.length };
    if (r.count === 0) {
      const withSubmit = { ...base, audit: [...(req.audit || []), ev("submitted", "Submitted", by)] };
      return approvedState(withSubmit, by, r.selfOnly ? "Approved on submit — only the requester is on the workflow" : "Approved on submit — no approval workflow");
    }
    return {
      ...base, status: "pending",
      audit: [...(req.audit || []), ev("submitted", `Submitted for approval — ${r.approvers.join(r.order === "in" ? " → " : ", ")}`, by)],
    };
  }, [workflows, approvedState]);

  const createRequest = useCallback((draft, { user, submit }) => {
    const id = `req-${String(requests.length + 1).padStart(4, "0")}`;
    const base = {
      ...draft, id,
      no: nextRequestNo(requests, draft.type, today()),
      status: "draft", date: today(),
      requester: { id: user.id, name: user.name },
      approvals: [], round: 0,
      audit: [ev("created", "Request created", user.name)],
    };
    const created = submit ? submitState(base, user.name) : base;
    setRequests((prev) => [created, ...prev]);
    return created;
  }, [requests, submitState]);

  const saveRequest = useCallback((id, next, { by, submit }) => {
    const r = requests.find((x) => x.id === id);
    if (!r) return null;
    const saved = { ...r, ...next, audit: [...(r.audit || []), ev("edited", "Draft saved", by)] };
    const out = submit ? submitState(saved, by) : saved;
    commit(out);
    return out;
  }, [requests, submitState, commit]);

  const submitRequest = useCallback((id, by) => {
    const r = requests.find((x) => x.id === id);
    if (r) commit(submitState(r, by));
  }, [requests, submitState, commit]);

  const approveRequest = useCallback((id, by) => {
    const r = requests.find((x) => x.id === id);
    if (!r) return;
    const approvals = [...(r.approvals || []), { by, at: today(), round: r.round }];
    const signed = approvals.filter((a) => a.round === r.round);
    const done = signed.length >= (r.required || 0);
    const left = (r.approverNames || []).filter((n) => !signed.some((a) => a.by === n));
    commit(done ? approvedState({ ...r, approvals }, by, signed.length > 1 ? `Approved (${signed.length} of ${r.required})` : "Approved") : {
      ...r, approvals,
      audit: [...(r.audit || []), ev("approved", `Approved (${signed.length} of ${r.required})${r.approvalOrder === "in" && left[0] ? ` — next: ${left[0]}` : ""}`, by)],
    });
  }, [requests, approvedState, commit]);

  // Send back: the requester edits and resubmits; approval starts again.
  const sendBackRequest = useCallback((id, by, note) => patch(id, (r) => ({
    ...r, status: "draft", sentBack: { by, at: today(), note },
    audit: [...(r.audit || []), ev("sentBack", "Sent back for changes", by, note)],
  })), [patch]);

  const rejectRequest = useCallback((id, by, note) => patch(id, (r) => ({
    ...r, status: "rejected", rejection: { by, at: today(), note },
    audit: [...(r.audit || []), ev("rejected", "Rejected", by, note)],
  })), [patch]);

  const cancelRequest = useCallback((id, by, reason) => patch(id, (r) => ({
    ...r, status: "cancelled", cancelReason: reason,
    audit: [...(r.audit || []), ev("cancelled", "Cancelled", by, reason)],
  })), [patch]);

  // Purchase: nothing more to order (part ordered, or not needed any more).
  const closeRequest = useCallback((id, by, reason) => patch(id, (r) => ({
    ...r, status: "closed", closeReason: reason,
    audit: [...(r.audit || []), ev("closed", "Closed — nothing more to order", by, reason)],
  })), [patch]);
  const reopenRequest = useCallback((id, by) => patch(id, (r) => ({
    ...r, status: "approved", closeReason: null,
    audit: [...(r.audit || []), ev("reopened", "Reopened", by)],
  })), [patch]);

  // Purchase: a PO was raised from it — logged on the request.
  const logPoRaised = useCallback((id, by, poNo, note) => patch(id, (r) => ({
    ...r, audit: [...(r.audit || []), ev("po", `PO ${poNo} raised from this request`, by, note)],
  })), [patch]);

  // Expense: Finance's approval — the last stage — posts the journal.
  const postExpenseJournal = useCallback((id, by) => {
    const req = requests.find((r) => r.id === id);
    if (!req?.jeNumber) return;
    updateJournalEntry(req.jeNumber, (je) => approvedEntry(je, { by, today: today(), self: false }));
    patch(id, (r) => ({
      ...r,
      audit: [...(r.audit || []), ev("posted", `Approved by Finance — journal ${r.jeNumber} posted, ${r.paidBy === "petty" ? "paid from petty cash" : "on the Payment list"}`, by)],
    }));
  }, [requests, updateJournalEntry, patch]);

  // Expense: Finance sends it back before posting (wrong category, receipt
  // unreadable…). The journal is voided; the request goes back to the
  // requester as a draft.
  const returnExpense = useCallback((id, by, note) => {
    const req = requests.find((r) => r.id === id);
    if (req?.jeNumber) updateJournalEntry(req.jeNumber, (je) => withEvent({ ...je, status: "void" }, "voided — expense request sent back", by, note));
    patch(id, (r) => ({
      ...r, status: "draft", jeNumber: null, sentBack: { by, at: today(), note },
      audit: [...(r.audit || []), ev("sentBack", `Sent back by Finance — journal ${r.jeNumber} voided`, by, note)],
    }));
  }, [requests, updateJournalEntry, patch]);

  const requestById = useCallback((id) => requests.find((r) => r.id === id) || null, [requests]);
  const jeFor = useCallback((req) => (req?.jeNumber ? entries.find((e) => e.je_number === req.jeNumber) || null : null), [entries]);

  const value = useMemo(() => ({
    requests, requestById, jeFor, categories, setCategories,
    createRequest, saveRequest, submitRequest, approveRequest, sendBackRequest, rejectRequest, cancelRequest,
    closeRequest, reopenRequest, logPoRaised, postExpenseJournal, returnExpense,
  }), [requests, requestById, jeFor, categories, createRequest, saveRequest, submitRequest, approveRequest, sendBackRequest, rejectRequest, cancelRequest,
    closeRequest, reopenRequest, logPoRaised, postExpenseJournal, returnExpense]);

  return <RequestsContext.Provider value={value}>{children}</RequestsContext.Provider>;
}

export function useRequests() {
  const ctx = useContext(RequestsContext);
  if (!ctx) throw new Error("useRequests must be used inside <RequestsProvider>");
  return ctx;
}
