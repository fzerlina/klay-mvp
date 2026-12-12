// What a payables line (request, PO, bill) links to in Master Data (12 Dec
// 2026): an Item (Item Master) or an Asset (Asset Register). An asset line is
// either a NEW asset of a category — registered as a Draft when the bill is
// submitted — or more cost on an EXISTING asset (an upgrade, an addition), which
// attaches the bill to it. A line links to one thing at most; plain account
// lines link to nothing.
//
// Line fields: itemId | assetId | assetCategory (mutually exclusive).
import { ASSET_CATEGORIES } from "../data/seed/fixedAssets";
import { TYPE_LABELS } from "./fixedAssets";

/** Asset categories a line can open a new asset in, with the account it books to. */
export const ASSET_LINE_CATEGORIES = Object.entries(ASSET_CATEGORIES).map(([key, c]) => ({
  key, label: c.label, type: c.type, typeLabel: TYPE_LABELS[c.type] || "Asset", acct: c.accounts?.asset || "",
}));

export const assetCategoryLabel = (key) => ASSET_CATEGORIES[key]?.label || key || "";

/** The balance-sheet account an asset line books to: its category's asset account. */
export function assetAccountFor({ assetCategory, asset } = {}) {
  const key = assetCategory || asset?.category;
  return ASSET_CATEGORIES[key]?.accounts?.asset || "";
}

/** Assets a bill can still add cost to: not inactive, not disposed. */
export function linkableAssets(assets = []) {
  return assets.filter((a) => (a.lifecycle || "active") !== "inactive" && a.book_status !== "disposed");
}

/** Patches that set one link and clear the others. */
export const itemLink = (item) => ({ itemId: item.id, assetId: undefined, assetCategory: undefined });
export const assetLink = ({ assetId, assetCategory }) => ({ itemId: undefined, assetId: assetId || undefined, assetCategory: assetId ? undefined : assetCategory });
export const noLink = { itemId: undefined, assetId: undefined, assetCategory: undefined };

/** Short label for the line's link, e.g. "Item · RAW-0001", "New asset · Vehicle", "Adds to FA-0002". */
export function lineLinkLabel(line, { itemById, assetById } = {}) {
  if (line?.itemId) {
    const it = itemById?.(line.itemId);
    return it ? `Item · ${it.sku}` : "Item";
  }
  if (line?.assetId) {
    const a = assetById?.(line.assetId);
    return a ? `Adds to ${a.asset_tag}` : "Asset";
  }
  if (line?.assetCategory) return `New asset · ${assetCategoryLabel(line.assetCategory)}`;
  return "";
}

/** Where the link opens in Master Data. */
export function lineLinkPath(line) {
  if (line?.itemId) return `/items/${line.itemId}`;
  if (line?.assetId) return `/assets/${line.assetId}`;
  return null;
}

/** Copy a source line's link onto a new line (request → PO → bill). */
export const carryLink = (l = {}) => ({
  ...(l.itemId ? { itemId: l.itemId } : {}),
  ...(l.assetId ? { assetId: l.assetId } : {}),
  ...(l.assetCategory ? { assetCategory: l.assetCategory } : {}),
});
