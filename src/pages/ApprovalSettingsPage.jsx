import { Link } from "react-router-dom";
import SettingsHeader from "../components/SettingsHeader";
import { WORKFLOW_MODULES, isSetUp } from "../lib/approvalWorkflow";
import { useApprovalWorkflows } from "../state/ApprovalWorkflowsContext";
import { ModuleIcon } from "./ApprovalWorkflowPage";
import "./modules.css";
import "./invoices-ledger.css";
import "./settings-pages.css";
import "./approval-workflow.css";
import "../components/company-settings.css";

// Settings → Approval Workflow (hub). Matches the built product (Figma
// "Settings › Approval Workflow", Dec 2026): one card per module, grouped into
// Transactions and Records. A card opens the module's workflow; until it has
// approvers it reads "Not Set Up" and links "Set up".

const GROUPS = [
  { key: "transactions", label: "Transactions" },
  { key: "records", label: "Records" },
];

export default function ApprovalSettingsPage() {
  const { workflows } = useApprovalWorkflows();
  return (
    <div className="lg-page">
      <div className="lg-scroll-container">
        <SettingsHeader
          title="Approval Workflow"
          intro="Choose who approves transactions and master data before they’re used. Open a module to set it up."
        />
        <div className="awh-body">
          {GROUPS.map((g) => (
            <section key={g.key} className="awh-group">
              <h2 className="awh-group-title">{g.label}</h2>
              <div className="awh-grid">
                {WORKFLOW_MODULES.filter((m) => m.group === g.key).map((m) => {
                  const ready = isSetUp(workflows[m.key]);
                  return (
                    <Link key={m.key} to={`/approval/${m.key}`} className="awh-card">
                      <span className="awh-tile"><ModuleIcon kind={m.icon} /></span>
                      <span className="awh-card-body">
                        <span className="awh-card-top">
                          <span className="awh-card-title">{m.title}</span>
                          {!ready && <span className="awf-badge warn">Not Set Up</span>}
                        </span>
                        <span className="awh-card-desc">{m.desc}</span>
                        <span className="awh-card-link">
                          {ready ? "View set up" : "Set up"}
                          <svg viewBox="0 0 24 24" aria-hidden><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></svg>
                        </span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
