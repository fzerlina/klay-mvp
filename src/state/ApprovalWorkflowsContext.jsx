import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { diffWorkflows, seedAudit, seedWorkflows } from "../lib/approvalWorkflow";
import { useSettingsAudit } from "./SettingsAuditContext";

// The saved approval workflow per module (Settings → Approval Workflow) and
// each module's own audit trail. The editor keeps its draft locally and only
// writes here on Save, so every other screen reads the policy in force.

const ApprovalWorkflowsContext = createContext(null);

export function ApprovalWorkflowsProvider({ children }) {
  const [workflows, setWorkflows] = useState(seedWorkflows);
  const [audit, setAudit] = useState(seedAudit);
  const { log } = useSettingsAudit();

  // Returns the audit lines written, so the caller can tell whether anything
  // actually changed.
  const saveWorkflow = useCallback((moduleKey, next, by, moduleTitle) => {
    const lines = diffWorkflows(workflows[moduleKey], next);
    const at = new Date().toISOString();
    setWorkflows((prev) => ({ ...prev, [moduleKey]: next }));
    if (lines.length) {
      setAudit((prev) => ({
        ...prev,
        [moduleKey]: [...lines.map((text) => ({ text, by, at })), ...(prev[moduleKey] || [])],
      }));
      for (const text of lines) log("Approval Workflow", moduleTitle, text);
    }
    return lines;
  }, [workflows, log]);

  const value = useMemo(() => ({ workflows, audit, saveWorkflow }), [workflows, audit, saveWorkflow]);
  return <ApprovalWorkflowsContext.Provider value={value}>{children}</ApprovalWorkflowsContext.Provider>;
}

export function useApprovalWorkflows() {
  const ctx = useContext(ApprovalWorkflowsContext);
  if (!ctx) throw new Error("useApprovalWorkflows must be used inside <ApprovalWorkflowsProvider>");
  return ctx;
}
