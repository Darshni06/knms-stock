import { useState, useRef } from "react";
import * as XLSX from "xlsx";
import { T } from "../utils/theme";
import { bulkImportItems } from "../firebase/services";

// ─── Parse the Excel import format ───────────────────────────────────────────
// Expected columns: SI No | Name | Details | Material Count
//   then for each class: {Class} Available | {Class} Broken / Missing | {Class} Paint/Varnish | {Class} Purchase
//
// Returns: { rows, errors, classes }
function parseImportSheet(workbook, classes) {
  const sheetName = workbook.SheetNames[0];
  const ws        = workbook.Sheets[sheetName];
  const raw       = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  if (raw.length < 2) return { rows: [], errors: ["Sheet is empty."], classes: [] };

  // Find header row — it's the row that contains "Name" or "Items"
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(raw.length, 5); i++) {
    const rowStr = raw[i].join(" ").toLowerCase();
    if (rowStr.includes("name") || rowStr.includes("items")) {
      headerRowIdx = i;
      break;
    }
  }
  if (headerRowIdx === -1) headerRowIdx = 0;

  const headers = raw[headerRowIdx].map(h => String(h).trim());

  // Find column indices for core fields
  const nameIdx    = headers.findIndex(h => /^(name|items?)$/i.test(h));
  const detailsIdx = headers.findIndex(h => /detail|description/i.test(h));
  const countIdx   = headers.findIndex(h => /material.?count|total.?avail|count/i.test(h));

  if (nameIdx === -1) return { rows: [], errors: ['Could not find a "Name" column.'], classes: [] };

  // Find per-class column groups
  // Pattern: "{Class} Available", "{Class} Broken / Missing", "{Class} Paint/Varnish", "{Class} Purchase"
  const classColMap = {}; // { classId: { available, broken, paint, purchase } }
  const detectedClasses = [];

  headers.forEach((h, i) => {
    // Try to match "{CLASS} Available" or "{CLASS} Broken / Missing" etc.
    const availMatch   = h.match(/^(.+?)\s+Available$/i);
    const brokenMatch  = h.match(/^(.+?)\s+(Broken\s*\/?\s*Missing|Broken|Missing)$/i);
    const paintMatch   = h.match(/^(.+?)\s+(Paint\s*\/?\s*Varnish|Paint|Varnish)$/i);
    const purchMatch   = h.match(/^(.+?)\s+(Purchase|Purchase\s*Needed)$/i);

    const tryClass = (m) => {
      if (!m) return;
      const cls = m[1].trim();
      // validate it looks like a class (PP-1, P-1, Store-PP, KK, etc.)
      if (!/^(PP-\d+|P-\d+|Store-PP|Store-P|KK)$/i.test(cls)) return;
      if (!classColMap[cls]) {
        classColMap[cls] = { available: -1, broken: -1, paint: -1, purchase: -1 };
        detectedClasses.push(cls);
      }
      return cls;
    };

    const c1 = tryClass(availMatch);  if (c1) classColMap[c1].available = i;
    const c2 = tryClass(brokenMatch); if (c2) classColMap[c2].broken    = i;
    const c3 = tryClass(paintMatch);  if (c3) classColMap[c3].paint     = i;
    const c4 = tryClass(purchMatch);  if (c4) classColMap[c4].purchase  = i;
  });

  // If no classes detected from header, fall back to using passed classes list and looking for
  // any columns matching class name patterns
  const usedClasses = detectedClasses.length > 0
    ? detectedClasses
    : (classes || []);

  const errors = [];
  const rows   = [];

  for (let i = headerRowIdx + 1; i < raw.length; i++) {
    const row  = raw[i];
    const name = String(row[nameIdx] || "").trim();
    if (!name || /^s\.?no\.?$/i.test(name)) continue; // skip empty / header repeat

    const details       = detailsIdx !== -1 ? String(row[detailsIdx] || "").trim() : "";
    const rawCount      = countIdx   !== -1 ? String(row[countIdx]   || "").trim() : "";
    const materialCount = rawCount ? (isNaN(rawCount) ? null : Number(rawCount)) : null;

    const classStatuses = {};
    for (const cls of usedClasses) {
      const colMap  = classColMap[cls] || {};
      const avail   = colMap.available !== undefined && colMap.available !== -1 ? row[colMap.available] : "";
      const broken  = colMap.broken    !== undefined && colMap.broken    !== -1 ? row[colMap.broken]    : "";
      const paint   = colMap.paint     !== undefined && colMap.paint     !== -1 ? row[colMap.paint]     : "";
      const purch   = colMap.purchase  !== undefined && colMap.purchase  !== -1 ? row[colMap.purchase]  : "";

      const toNum = v => {
        const n = Number(String(v).trim());
        return isNaN(n) ? 0 : n;
      };

      // Only add entry if at least one field has a value
      const hasData = avail !== "" || broken !== "" || paint !== "" || purch !== "";
      if (hasData) {
        classStatuses[cls] = {
          allocated:  avail !== "" ? (isNaN(Number(avail)) ? null : Number(avail)) : null,
          flagCounts: {
            broken:   toNum(broken),
            missing:  0,  // "Broken/Missing" column maps to broken (combined)
            paint:    toNum(paint),
            purchase: toNum(purch),
            repair:   0,
          },
        };
      }
    }

    rows.push({ name, details, materialCount, classStatuses });
  }

  return { rows, errors, classes: usedClasses };
}

// ─── ImportItemsModal ─────────────────────────────────────────────────────────
export function ImportItemsModal({ catId, catName, onClose, onDone }) {
  const inputRef = useRef();

  const defaultMonth = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };

  const [parsed,    setParsed]    = useState(null);  // { rows, errors, classes }
  const [month,     setMonth]     = useState(defaultMonth());
  const [importing, setImporting] = useState(false);
  const [done,      setDone]      = useState(false);
  const [fileErr,   setFileErr]   = useState("");
  const [progress,  setProgress]  = useState("");

  const handleFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setFileErr(""); setParsed(null); setDone(false);

    const isXlsx = file.name.endsWith(".xlsx") || file.name.endsWith(".xls");
    if (!isXlsx) { setFileErr("Please upload a .xlsx or .xls file."); return; }

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb     = XLSX.read(ev.target.result, { type: "array" });
        const result = parseImportSheet(wb, null);
        if (result.rows.length === 0) {
          setFileErr(result.errors[0] || "No data rows found in the file.");
          return;
        }
        setParsed(result);
      } catch (err) {
        setFileErr("Could not read file: " + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleImport = async () => {
    if (!parsed || !parsed.rows.length) return;
    setImporting(true);
    setProgress("Importing items and class data…");
    try {
      await bulkImportItems(catId, parsed.rows, month);
      setProgress("");
      setDone(true);
      onDone && onDone(parsed.rows.length);
    } catch (err) {
      setFileErr("Import failed: " + err.message);
      setProgress("");
    }
    setImporting(false);
  };

  // Count total class-status entries
  const totalStatusEntries = parsed
    ? parsed.rows.reduce((acc, r) => acc + Object.keys(r.classStatuses || {}).length, 0)
    : 0;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ width: 620, maxHeight: "90vh", display: "flex", flexDirection: "column" }}
           onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, flexShrink: 0 }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 700, color: T.slate }}>📥 Import Items from Excel</div>
            <div style={{ fontSize: 12, color: T.muted, marginTop: 3 }}>Category: <strong>{catName}</strong></div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 22, cursor: "pointer", color: T.muted }}>×</button>
        </div>

        <div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: 16, flex: 1, paddingRight: 2 }}>

          {/* Format guide */}
          <div style={{ background: "#F8FCFC", border: `1px solid ${T.border}`, borderRadius: 10, padding: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 12, color: T.teal2, marginBottom: 8, textTransform: "uppercase", letterSpacing: .5 }}>
              Required File Format — .xlsx
            </div>
            <div style={{ fontFamily: "DM Mono, monospace", fontSize: 11, color: T.slate, background: "white", borderRadius: 7, padding: "10px 13px", border: `1px solid ${T.border}`, lineHeight: 2, overflowX: "auto", whiteSpace: "nowrap" }}>
              <span style={{ color: T.teal2, fontWeight: 700 }}>SI No | Name | Details | Material Count | PP-1 Available | PP-1 Broken / Missing | PP-1 Paint/Varnish | PP-1 Purchase | PP-2 Available | …</span>
              <br />
              <span style={{ color: T.muted }}>1 | Pink Tower | 10 cubes | 10 | 9 | | | | 9 | 1 | | | …</span>
            </div>
            <div style={{ marginTop: 10, fontSize: 12, color: T.muted, display: "flex", flexDirection: "column", gap: 3 }}>
              <div>• <strong>Name</strong> and <strong>Details</strong> and <strong>Material Count</strong> columns are the first fixed columns.</div>
              <div>• Then repeat for each class: <strong>{"{Class}"} Available</strong> | <strong>{"{Class}"} Broken / Missing</strong> | <strong>{"{Class}"} Paint/Varnish</strong> | <strong>{"{Class}"} Purchase</strong></div>
              <div>• Class names must be exactly: <strong>PP-1, PP-2, … PP-10, Store-PP, KK</strong> (or P-1…P-9, Store-P)</div>
              <div style={{ color: T.peach, fontWeight: 600, marginTop: 4 }}>⚠ Use the same column header format as the template provided.</div>
            </div>
          </div>

          {/* Month */}
          <div>
            <label className="form-label">📅 Month for this import</label>
            <input type="month" className="form-input" style={{ width: 180, marginTop: 6 }}
              value={month} onChange={e => setMonth(e.target.value)} />
            <div style={{ fontSize: 11, color: T.muted, marginTop: 4 }}>
              All class status entries will be tagged with this month in the reports.
            </div>
          </div>

          {/* Upload zone */}
          <div>
            <label className="form-label">Upload Excel File</label>
            <div
              style={{
                border: `2px dashed ${fileErr ? "#FEB2B2" : T.border}`,
                borderRadius: 10, padding: "22px 16px", textAlign: "center",
                background: fileErr ? "#FFF5F5" : "#FAFCFC", cursor: "pointer", transition: "all .15s"
              }}
              onClick={() => inputRef.current?.click()}
              onDragOver={e => e.preventDefault()}
              onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) handleFile({ target: { files: [f] } }); }}
            >
              <div style={{ fontSize: 28, marginBottom: 8 }}>📊</div>
              <div style={{ fontWeight: 600, fontSize: 13, color: T.slate, marginBottom: 4 }}>Click to choose or drag & drop your Excel file</div>
              <div style={{ fontSize: 11, color: T.muted }}>Only .xlsx / .xls files accepted</div>
              <input ref={inputRef} type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={handleFile} />
            </div>
            {fileErr && <div style={{ marginTop: 8, fontSize: 12, color: "#C53030" }}>⚠ {fileErr}</div>}
          </div>

          {/* Preview */}
          {parsed && !done && (
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: T.slate }}>
                  Preview — {parsed.rows.length} item{parsed.rows.length !== 1 ? "s" : ""}
                  {parsed.classes.length > 0 && (
                    <span style={{ color: T.teal2, marginLeft: 10 }}>• {parsed.classes.length} classes detected</span>
                  )}
                  {totalStatusEntries > 0 && (
                    <span style={{ color: "#5A67D8", marginLeft: 10 }}>• {totalStatusEntries} class-status entries</span>
                  )}
                </div>
              </div>

              {parsed.errors.length > 0 && (
                <div style={{ background: "rgba(232,135,106,.08)", borderRadius: 8, padding: "8px 12px", marginBottom: 10 }}>
                  {parsed.errors.map((e, i) => <div key={i} style={{ fontSize: 11, color: T.peach }}>{e}</div>)}
                </div>
              )}

              {/* Detected classes chips */}
              {parsed.classes.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                  <span style={{ fontSize: 11, color: T.muted, alignSelf: "center" }}>Classes found:</span>
                  {parsed.classes.map(cls => (
                    <span key={cls} style={{ background: "rgba(44,181,168,.12)", color: T.teal2, borderRadius: 6, padding: "2px 8px", fontWeight: 700, fontSize: 11 }}>{cls}</span>
                  ))}
                </div>
              )}

              <div style={{ maxHeight: 220, overflowY: "auto", border: `1px solid ${T.border}`, borderRadius: 9 }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: "#F5FAFA" }}>
                      {["#", "Name", "Details", "Count", "Classes w/ Data"].map(h => (
                        <th key={h} style={{ padding: "7px 10px", textAlign: "left", fontWeight: 700, color: T.muted, fontSize: 11, textTransform: "uppercase", letterSpacing: .4, borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap" }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.rows.map((row, i) => {
                      const classCount = Object.keys(row.classStatuses || {}).length;
                      return (
                        <tr key={i} style={{ borderBottom: `1px solid #F0F7F6`, background: i % 2 === 0 ? "white" : "#FBFDFD" }}>
                          <td style={{ padding: "6px 10px", color: T.muted, fontFamily: "DM Mono, monospace" }}>{i + 1}</td>
                          <td style={{ padding: "6px 10px", fontWeight: 600, color: T.slate }}>{row.name}</td>
                          <td style={{ padding: "6px 10px", color: T.muted, maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.details || "—"}</td>
                          <td style={{ padding: "6px 10px", fontFamily: "DM Mono, monospace", color: row.materialCount != null ? "#5A67D8" : T.muted }}>
                            {row.materialCount != null ? row.materialCount : "—"}
                          </td>
                          <td style={{ padding: "6px 10px" }}>
                            {classCount > 0 ? (
                              <span style={{ background: "rgba(44,181,168,.12)", color: T.teal2, borderRadius: 5, padding: "2px 7px", fontWeight: 700, fontSize: 11 }}>
                                {classCount} class{classCount !== 1 ? "es" : ""}
                              </span>
                            ) : (
                              <span style={{ color: T.muted, fontSize: 11 }}>none</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Done */}
          {done && (
            <div style={{ background: "#F0FFF4", border: "1px solid #9AE6B4", borderRadius: 10, padding: "14px 18px", textAlign: "center" }}>
              <div style={{ fontSize: 24, marginBottom: 6 }}>✅</div>
              <div style={{ fontWeight: 700, fontSize: 14, color: "#276749" }}>
                {parsed?.rows.length} item{parsed?.rows.length !== 1 ? "s" : ""} imported into {catName}
              </div>
              <div style={{ fontSize: 12, color: "#276749", marginTop: 4 }}>
                {totalStatusEntries} class-status entries recorded for {month}
              </div>
            </div>
          )}
        </div>

        {/* Progress */}
        {progress && (
          <div style={{ padding: "10px 0 4px", fontSize: 12, color: T.teal2, fontWeight: 600 }}>{progress}</div>
        )}

        {/* Actions */}
        <div style={{ display: "flex", gap: 10, paddingTop: 14, flexShrink: 0 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose}>{done ? "Close" : "Cancel"}</button>
          {!done && (
            <button className="btn btn-primary" style={{ flex: 2, justifyContent: "center" }}
              onClick={handleImport} disabled={!parsed || !parsed.rows.length || importing}>
              {importing ? "Importing…" : `Import ${parsed ? parsed.rows.length : 0} Items`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}