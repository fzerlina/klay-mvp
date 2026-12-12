// Shows a file the user uploaded — a PDF in the browser's own viewer, an image
// inline, anything else as a name with an "Open the file" link. Used where a PO
// came in as an uploaded PDF instead of Klay's PO template (12 Dec 2026).
// `file` is { name, size, type, url }; the url is an object URL, so it lasts
// for the browser session only (prototype — the product stores the file).

const FileIco = (
  <svg viewBox="0 0 24 24" aria-hidden><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6"/></svg>
);

const kb = (n) => `${Math.max(1, Math.round((n || 0) / 1024)).toLocaleString("id-ID")} KB`;

export default function UploadedFileView({ file, emptyText = "Upload the PDF to see it here." }) {
  if (!file) {
    return <div className="ufv-empty">{FileIco}<div>{emptyText}</div></div>;
  }
  const type = file.type || "";
  const isPdf = type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  const isImg = type.startsWith("image/") || /\.(png|jpe?g|gif|webp)$/i.test(file.name || "");
  if (!file.url) {
    return (
      <div className="ufv-empty">
        {FileIco}
        <div className="ufv-empty-name">{file.name}</div>
        <div>The uploaded file's pages show here in the product.</div>
      </div>
    );
  }
  return (
    <div className="ufv">
      <div className="ufv-meta">
        <span>{file.name}{file.size ? ` · ${kb(file.size)}` : ""}</span>
        <a href={file.url} target="_blank" rel="noreferrer">Open in a new tab</a>
      </div>
      {isPdf && <iframe className="ufv-frame" src={file.url} title={file.name} />}
      {isImg && <img className="ufv-img" src={file.url} alt={file.name} />}
      {!isPdf && !isImg && <div className="ufv-empty"><div className="ufv-empty-name">{file.name}</div><div>No preview for this file type.</div></div>}
    </div>
  );
}
