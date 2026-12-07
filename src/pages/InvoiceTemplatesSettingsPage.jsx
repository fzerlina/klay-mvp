import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  INVOICE_SECTIONS, INVOICE_FIELDS, INVOICE_TEMPLATES, INVOICE_LANGUAGES,
  DEFAULT_LANGUAGE, getTemplate,
} from "../data/seed/invoiceTemplates";
import {
  useTemplateSetups, saveSetup, defaultSetup, layoutFromSetup, sameSetup, setupDiffersFromDefault,
} from "../lib/invoiceTemplateSetup";
import { INVOICE_SAMPLE } from "../lib/invoiceSample";
import InvoiceDocument from "../components/InvoiceDocument";
import SettingsHeader from "../components/SettingsHeader";
import { useSettingsAudit } from "../state/SettingsAuditContext";
import "./modules.css";
import "./invoices-ledger.css";
import "./settings-pages.css";
import "../components/company-settings.css";
import "./invoice-template.css";
import "./invoice-templates-settings.css";

// Settings → Invoice Templates (Linear P-TRA-29, MVP scope as of 7 Dec 2026).
//
// KLAY builds the templates (Goods, Services, Simple). Per template the
// company chooses which fields the PDF shows and can rename their labels, in
// Bahasa and English. Order is fixed. Every invoice made from a template uses
// what is saved here; the live preview shows the PDF as it will print.

const clone = (s) => ({ fields: { ...s.fields }, labels: Object.fromEntries(Object.entries(s.labels || {}).map(([k, v]) => [k, { ...v }])) });

const LockSvg = () => <svg viewBox="0 0 24 24" aria-hidden><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>;

// What changed, for the Settings audit trail.
function describeChanges(name, before, after) {
  const out = [];
  Object.keys(INVOICE_FIELDS).forEach((k) => {
    const f = INVOICE_FIELDS[k];
    if (!!before.fields[k] !== !!after.fields[k]) out.push(`${after.fields[k] ? "showed" : "hid"} ${f.en}`);
    ["id", "en"].forEach((l) => {
      const a = (before.labels[k]?.[l] || "").trim();
      const b = (after.labels[k]?.[l] || "").trim();
      if (a !== b) out.push(b ? `renamed ${f.en} (${l === "id" ? "Bahasa" : "English"}) to "${b}"` : `reset ${f.en} (${l === "id" ? "Bahasa" : "English"}) label`);
    });
  });
  return `${name} template: ${out.join("; ")}`;
}

export default function InvoiceTemplatesSettingsPage() {
  const [params, setParams] = useSearchParams();
  const saved = useTemplateSetups();
  const { log } = useSettingsAudit();

  const templateId = INVOICE_TEMPLATES.some((t) => t.id === params.get("template")) ? params.get("template") : INVOICE_TEMPLATES[0].id;
  const template = getTemplate(templateId);

  // Edits stay here per template until saved, so switching tabs keeps them.
  const [drafts, setDrafts] = useState({});
  const draft = drafts[templateId] || saved[templateId];
  const dirty = (id) => !!drafts[id] && !sameSetup(drafts[id], saved[id]);
  const anyDirty = INVOICE_TEMPLATES.some((t) => dirty(t.id));

  const [lang, setLang] = useState(DEFAULT_LANGUAGE);
  const [hover, setHover] = useState(null);
  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2400);
  }

  const layout = useMemo(() => layoutFromSetup(draft), [draft]);

  function edit(fn) {
    setDrafts((d) => {
      const next = clone(d[templateId] || saved[templateId]);
      fn(next);
      return { ...d, [templateId]: next };
    });
  }
  const toggle = (k) => edit((s) => { s.fields[k] = !s.fields[k]; });
  const rename = (k, l, v) => edit((s) => { s.labels[k] = { ...s.labels[k], [l]: v }; });

  function onSave() {
    const changed = INVOICE_TEMPLATES.filter((t) => dirty(t.id));
    changed.forEach((t) => {
      log("Invoice Templates", "Invoice Templates", describeChanges(t.name, saved[t.id], drafts[t.id]));
      saveSetup(t.id, drafts[t.id]);
    });
    setDrafts({});
    showToast(changed.length === 1 ? `${changed[0].name} template saved` : `${changed.length} templates saved`);
  }
  function onDiscard() {
    setDrafts({});
    showToast("Changes discarded");
  }
  function onResetDefault() {
    const base = defaultSetup(templateId);
    setDrafts((d) => ({ ...d, [templateId]: base }));
  }

  const isDefault = !setupDiffersFromDefault(templateId, draft);
  const shownCount = Object.keys(INVOICE_FIELDS).filter((k) => INVOICE_FIELDS[k].locked || draft.fields[k]).length;

  return (
    <div className="lg-page">
      <div className="lg-scroll-container its-scroll">
        <SettingsHeader
          title="Invoice Templates"
          intro="KLAY builds the invoice templates. For each one, choose which fields the PDF shows and what they're called. Every invoice made from a template uses what you save here. The order of fields is fixed."
        />

        <div className="its-body">
          {/* Editor (left) */}
          <div className="its-editor">
            <div className="its-tabs" role="tablist" aria-label="Templates">
              {INVOICE_TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={t.id === templateId}
                  className={`its-tab${t.id === templateId ? " active" : ""}`}
                  onClick={() => setParams({ template: t.id }, { replace: true })}
                >
                  <span className="its-tab-name">{t.name}</span>
                  <span className="its-tab-id">{t.nameId}</span>
                  {dirty(t.id) && <span className="its-tab-dot" title="Unsaved changes" />}
                </button>
              ))}
            </div>

            <div className="its-tpl-head">
              <div>
                <div className="its-tpl-desc">{template.description}</div>
                <div className="its-tpl-meta">
                  {shownCount} of {Object.keys(INVOICE_FIELDS).length} fields shown
                  {isDefault ? " · KLAY default" : " · customised"}
                </div>
              </div>
              {!isDefault && (
                <button type="button" className="itf-link" onClick={onResetDefault}>Reset to KLAY default</button>
              )}
            </div>

            {INVOICE_SECTIONS.map((sec) => {
              const keys = Object.keys(INVOICE_FIELDS).filter((k) => INVOICE_FIELDS[k].section === sec.key);
              return (
                <section key={sec.key} className="its-sec">
                  <div className="its-sec-head">
                    <span className="its-sec-title">{sec.label}</span>
                    <span className="its-col-lbl">Label in Bahasa</span>
                    <span className="its-col-lbl">Label in English</span>
                  </div>
                  {keys.map((k) => {
                    const f = INVOICE_FIELDS[k];
                    const on = f.locked || !!draft.fields[k];
                    return (
                      <div
                        key={k}
                        className={`its-row${on ? "" : " off"}`}
                        onMouseEnter={() => setHover(on ? k : null)}
                        onMouseLeave={() => setHover(null)}
                        onFocus={() => setHover(on ? k : null)}
                        onBlur={() => setHover(null)}
                      >
                        <div className="its-field">
                          {f.locked ? (
                            <span className="its-lock" title="Every invoice needs this field — always shown"><LockSvg /></span>
                          ) : (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={on}
                              aria-label={`Show ${f.en}`}
                              className={`pp-switch${on ? " on" : ""}`}
                              onClick={() => toggle(k)}
                            >
                              <span className="pp-switch-knob" />
                            </button>
                          )}
                          <span className="its-field-name">{f.en}</span>
                        </div>
                        {["id", "en"].map((l) => (
                          <input
                            key={l}
                            type="text"
                            className="its-label-input"
                            value={draft.labels[k]?.[l] || ""}
                            placeholder={l === "id" ? f.id : f.en}
                            disabled={!on}
                            maxLength={40}
                            aria-label={`${f.en} label in ${l === "id" ? "Bahasa" : "English"}`}
                            onChange={(e) => rename(k, l, e.target.value)}
                          />
                        ))}
                      </div>
                    );
                  })}
                </section>
              );
            })}
            <p className="its-foot-note">
              Leave a label blank to use KLAY's wording, shown in grey. Invoices already issued keep the fields and labels they were made with.
            </p>
          </div>

          {/* Live preview (right) */}
          <div className="its-preview">
            <div className="its-preview-bar">
              <span className="its-preview-lbl">Preview · sample invoice</span>
              <div className="itf-seg" role="radiogroup" aria-label="Preview language">
                {INVOICE_LANGUAGES.map((l) => (
                  <button
                    key={l.key}
                    type="button"
                    role="radio"
                    aria-checked={lang === l.key}
                    className={lang === l.key ? "active" : ""}
                    onClick={() => setLang(l.key)}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="its-preview-doc">
              <InvoiceDocument template={template} layout={layout} setup={draft} data={INVOICE_SAMPLE} lang={lang} highlight={hover} />
            </div>
          </div>
        </div>
      </div>

      {anyDirty && (
        <div className="its-savebar" role="region" aria-label="Unsaved changes">
          <span className="its-savebar-note">
            Unsaved changes in {INVOICE_TEMPLATES.filter((t) => dirty(t.id)).map((t) => t.name).join(", ")}
          </span>
          <div className="its-savebar-btns">
            <button type="button" className="drawer-btn ghost" onClick={onDiscard}>Discard</button>
            <button type="button" className="drawer-btn primary" onClick={onSave}>Save changes</button>
          </div>
        </div>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
