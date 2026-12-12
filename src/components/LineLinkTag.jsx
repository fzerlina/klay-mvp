// The little line under a payables line saying what it links to in Master
// Data — "Item · RAW-0001", "New asset · Vehicle", "Adds to FA-0002" — with a
// link to the record when it exists. Pairs with LineLinkPicker.
import { Link } from "react-router-dom";
import { useItems } from "../state/ItemsContext";
import { useAssets } from "../state/AssetsContext";
import { lineLinkLabel, lineLinkPath } from "../lib/lineLinks";
import "./line-link-picker.css";

export default function LineLinkTag({ line, note }) {
  const { itemById } = useItems();
  const { assetById } = useAssets();
  const label = lineLinkLabel(line, { itemById, assetById });
  if (!label) return null;
  const to = lineLinkPath(line);
  const isAsset = !!(line.assetId || line.assetCategory);
  return (
    <div className="llp-link">
      <span className={`llp-tag${isAsset ? " asset" : ""}`}>{isAsset ? "Asset" : "Item"}</span>
      {to ? <Link to={to} onClick={(e) => e.stopPropagation()}>{label.replace(/^Item · /, "")}</Link> : <span>{label}</span>}
      {note && <span>· {note}</span>}
    </div>
  );
}
