// Invoice template setup — saved once per template in Settings → Invoice
// templates, used by every manual invoice made from that template
// (Linear P-TRA-29, MVP scope as of 7 Dec 2026):
//
// - Which fields show: on/off per field. Locked fields are always on.
// - Labels can be renamed, in Bahasa and English.
// - Order is fixed (the order of INVOICE_FIELDS). No reordering.
// - Each template (Goods / Services / Simple) keeps its own setup.
//
// A small shared store (useSyncExternalStore) kept in localStorage so the
// prototype remembers the setup across reloads. The backend owns this later.

import { useSyncExternalStore } from "react";
import { INVOICE_FIELDS, INVOICE_SECTIONS, INVOICE_TEMPLATES, getTemplate } from "../data/seed/invoiceTemplates";

export const TEMPLATE_SETTINGS_PATH = "/settings/invoice-templates";

const STORAGE_KEY = "klay.invoiceTemplateSetup.v1";

// The KLAY default for one template: its layout's fields on, no renamed labels.
export function defaultSetup(templateId) {
  const t = getTemplate(templateId);
  const on = new Set(Object.values(t.layout).flat());
  return {
    fields: Object.fromEntries(Object.keys(INVOICE_FIELDS).map((k) => [k, on.has(k) || !!INVOICE_FIELDS[k].locked])),
    labels: {},
  };
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return Object.fromEntries(INVOICE_TEMPLATES.map((t) => {
      const base = defaultSetup(t.id);
      const saved = raw[t.id];
      if (!saved) return [t.id, base];
      return [t.id, {
        fields: { ...base.fields, ...saved.fields },
        labels: { ...saved.labels },
        savedAt: saved.savedAt,
      }];
    }));
  } catch {
    return Object.fromEntries(INVOICE_TEMPLATES.map((t) => [t.id, defaultSetup(t.id)]));
  }
}

let state = load();
const listeners = new Set();

function emit() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}

export function saveSetup(templateId, setup) {
  state = { ...state, [templateId]: { ...setup, savedAt: new Date().toISOString() } };
  emit();
}

export function resetSetup(templateId) {
  state = { ...state, [templateId]: defaultSetup(templateId) };
  emit();
}

// The create page links to Settings in a new tab: pick up a save made there.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY) return;
    state = load();
    listeners.forEach((l) => l());
  });
}

function subscribe(l) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useTemplateSetups() {
  return useSyncExternalStore(subscribe, () => state);
}

export function useTemplateSetup(templateId) {
  return useTemplateSetups()[templateId] || defaultSetup(templateId);
}

// The fields that print, per section, in the fixed order.
export function layoutFromSetup(setup) {
  return Object.fromEntries(INVOICE_SECTIONS.map((s) => [
    s.key,
    Object.keys(INVOICE_FIELDS).filter((k) => INVOICE_FIELDS[k].section === s.key && (INVOICE_FIELDS[k].locked || setup.fields[k])),
  ]));
}

// A label after renaming; blank means the KLAY default.
export function setupLabel(setup, key, lang) {
  const custom = setup?.labels?.[key]?.[lang];
  if (custom && custom.trim()) return custom.trim();
  const f = INVOICE_FIELDS[key];
  return lang === "id" ? f.id : f.en;
}

export function setupDiffersFromDefault(templateId, setup) {
  const base = defaultSetup(templateId);
  const fieldsDiffer = Object.keys(base.fields).some((k) => !!base.fields[k] !== !!setup.fields[k]);
  const labelsDiffer = Object.values(setup.labels || {}).some((l) => (l?.id || "").trim() || (l?.en || "").trim());
  return fieldsDiffer || labelsDiffer;
}

export function sameSetup(a, b) {
  const keys = Object.keys(INVOICE_FIELDS);
  return keys.every((k) => !!a.fields[k] === !!b.fields[k]
    && (a.labels[k]?.id || "").trim() === (b.labels[k]?.id || "").trim()
    && (a.labels[k]?.en || "").trim() === (b.labels[k]?.en || "").trim());
}
