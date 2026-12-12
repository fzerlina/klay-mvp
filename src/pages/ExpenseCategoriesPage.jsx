import { useMemo } from "react";
import SettingsHeader from "../components/SettingsHeader";
import { useRequests } from "../state/RequestsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { getActiveAccounts } from "../data/seed/coa";
import "./modules.css";
import "./invoices-ledger.css";
import "./settings-pages.css";
import "./bill-create.css";
import "./requests.css";

// Settings → Accounting → Expense Categories (12 Dec 2026 draft —
// docs/research/purchase-expense-request §7). Requesters pick a category on an
// expense request, never an account; Finance maps each category to the
// account its journal line goes to, flags what may be PPh 21 income, and sets
// the amount from which a receipt is required. Changes apply to journals
// written from now on.

export default function ExpenseCategoriesPage() {
  const { categories, setCategories } = useRequests();
  const { hasCapability } = useCurrentUser();
  const canEdit = hasCapability("settings.posting_rules.manage") || hasCapability("gl.approve");
  const accounts = useMemo(() => getActiveAccounts().filter((a) => a.type === "expense" || a.code.startsWith("1-1")), []);
  const patch = (key, p) => setCategories((cs) => cs.map((c) => (c.key === key ? { ...c, ...p } : c)));
  const add = () => setCategories((cs) => [...cs, { key: `c${Date.now()}`, name: "", account: "6-2500", pph21: false, receiptAbove: 0, active: true }]);

  return (
    <div className="lg-page">
      <div className="lg-scroll-container">
        <SettingsHeader
          title="Expense Categories"
          intro="What people pick when they claim an expense. Each category books to one account; requesters never see account codes."
        />
        <div className="rq-cat-body">
          <p className="rq-cat-note">
            Draft for review — the list, the PPh 21 flag and the receipt rule follow the benchmark (Expensify, Mekari Expense, Jurnal).
            Mileage, per diem and spending limits per category are out of the MVP.
          </p>
          <div className="rq-cat-card">
            <table className="rq-cat-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Books to account</th>
                  <th title="May count as the employee's income for PPh 21 (e.g. fuel for a personal car). Finance gets a reminder before posting.">PPh 21 check</th>
                  <th className="r">Receipt from (IDR)</th>
                  <th>In use</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.key} className={c.active ? "" : "off"}>
                    <td><input type="text" className="bc-input" value={c.name} placeholder="Category name" disabled={!canEdit} onChange={(e) => patch(c.key, { name: e.target.value })} aria-label="Category name" /></td>
                    <td>
                      <div className="bc-native-sel">
                        <select className="bc-input" value={c.account} disabled={!canEdit} onChange={(e) => patch(c.key, { account: e.target.value })} aria-label={`${c.name} account`}>
                          {accounts.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
                        </select>
                      </div>
                    </td>
                    <td><input type="checkbox" checked={c.pph21} disabled={!canEdit} onChange={(e) => patch(c.key, { pph21: e.target.checked })} aria-label={`${c.name} PPh 21 check`} /></td>
                    <td><input type="text" inputMode="numeric" className="bc-input rq-num" value={Number(c.receiptAbove || 0).toLocaleString("id-ID")} disabled={!canEdit}
                      onChange={(e) => patch(c.key, { receiptAbove: Number(e.target.value.replace(/\D/g, "")) || 0 })} aria-label={`${c.name} receipt required from`} /></td>
                    <td><input type="checkbox" checked={c.active} disabled={!canEdit} onChange={(e) => patch(c.key, { active: e.target.checked })} aria-label={`${c.name} in use`} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="rq-cat-foot">
              <span className="rq-muted">Receipt from 0 means a receipt is always required. A category out of use stays on past requests.</span>
              {canEdit && <button type="button" className="bc-btn outline" onClick={add}>Add category</button>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
