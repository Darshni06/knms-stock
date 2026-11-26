import { useState, useEffect, useCallback } from "react";
import { T, FLAG_META, CLASSES } from "../../utils/theme";
import { PageHeader, Spinner, EmptyState } from "../../components/UI";
import {
  getAllIssues, getIssuesForClass,
  getAllLogsForExport, resetClassData, resetAllData,
  getMonthlyAnalysisData,
} from "../../firebase/services";

// ─── CSV export helpers ───────────────────────────────────────────────────────
function buildAndDownload(rows, filename) {
  const csv = rows
    .map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function exportIssuesCSV(issues, classLabel, monthLabel) {
  const headers = ["Month","Category","Item","Material Count","Class","Allocated",
    "🔴 Broken","⚠️ Missing","🎨 Paint/Varnish","🛒 Purchase","🔧 Repair","Total Issues","Notes"];
  const rows = issues.map(i => {
    const fc = i.flagCounts || {};
    const b  = fc.broken   ?? (i.flags?.broken   ? 1 : 0);
    const m  = fc.missing  ?? (i.flags?.missing  ? 1 : 0);
    const p  = fc.paint    ?? (i.flags?.paint    ? 1 : 0);
    const u  = fc.purchase ?? (i.flags?.purchase ? 1 : 0);
    const r  = fc.repair   ?? (i.flags?.repair   ? 1 : 0);
    return [monthLabel, i.category, i.item, i.materialCount ?? "", i.classId,
      i.allocated ?? "", b||"", m||"", p||"", u||"", r||"", (b+m+p+u+r)||"", i.notes||""];
  });
  buildAndDownload([headers, ...rows], `KNMS-Issues-${classLabel}-${monthLabel.replace(/ /g,"-")}.csv`);
}

function exportFullCSV(logs, classLabel, monthLabel) {
  const headers = ["Month","Category","Item","Material Count","Class","Allocated",
    "🔴 Broken","⚠️ Missing","🎨 Paint/Varnish","🛒 Purchase","🔧 Repair","Total Issues","Notes","Status"];
  const rows = logs.map(i => {
    const fc    = i.flagCounts || {};
    const b     = fc.broken   ?? (i.flags?.broken   ? 1 : 0);
    const m     = fc.missing  ?? (i.flags?.missing  ? 1 : 0);
    const p     = fc.paint    ?? (i.flags?.paint    ? 1 : 0);
    const u     = fc.purchase ?? (i.flags?.purchase ? 1 : 0);
    const r     = fc.repair   ?? (i.flags?.repair   ? 1 : 0);
    const total = b+m+p+u+r;
    return [i.month || monthLabel, i.category, i.item, i.materialCount ?? "", i.classId,
      i.allocated ?? "", b||"", m||"", p||"", u||"", r||"", total||"", i.notes||"", total>0?"Has Issues":"OK"];
  });
  buildAndDownload([headers, ...rows], `KNMS-FullLog-${classLabel}-${monthLabel.replace(/ /g,"-")}.csv`);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const MONTH_NAMES = ["January","February","March","April","May","June",
  "July","August","September","October","November","December"];

function fmtMonth(yyyymm) {
  if (!yyyymm || yyyymm === "No Month") return "No Month";
  const [yr, mo] = yyyymm.split("-");
  return `${MONTH_NAMES[Number(mo) - 1] || mo} ${yr}`;
}

function sortMonths(months) {
  return [...months].sort((a, b) => {
    if (a === "No Month") return 1;
    if (b === "No Month") return -1;
    return a.localeCompare(b);
  });
}

// ─── Reset Modal ─────────────────────────────────────────────────────────────
function ResetModal({ onClose, onConfirm, resetting, visibleClasses }) {
  const [targetClass, setTargetClass] = useState("ALL");
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ width: 460 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#C53030" }}>🔄 Reset Teacher Data</div>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 22, cursor: "pointer", color: "#7A8FA6" }}>×</button>
        </div>
        <div style={{ fontSize: 13, color: "#7A8FA6", marginBottom: 22 }}>
          Permanently deletes all logged entries (counts, flags, notes). Categories and items are NOT affected.
        </div>
        <div style={{ marginBottom: 20 }}>
          <label className="form-label">Reset for which class?</label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            <div onClick={() => setTargetClass("ALL")} style={{
              padding: "9px 16px", borderRadius: 9, cursor: "pointer", fontWeight: 700, fontSize: 13,
              border: `2px solid ${targetClass === "ALL" ? "#C53030" : "#E2E8F0"}`,
              background: targetClass === "ALL" ? "#FFF5F5" : "white",
              color: targetClass === "ALL" ? "#C53030" : "#7A8FA6", transition: "all .14s",
            }}>🗑️ All Classes</div>
            {visibleClasses.map(cls => (
              <div key={cls} onClick={() => setTargetClass(cls)} style={{
                padding: "9px 14px", borderRadius: 9, cursor: "pointer", fontWeight: 600, fontSize: 13,
                border: `2px solid ${targetClass === cls ? "#C53030" : "#E2E8F0"}`,
                background: targetClass === cls ? "#FFF5F5" : "white",
                color: targetClass === cls ? "#C53030" : "#7A8FA6", transition: "all .14s",
              }}>{cls}</div>
            ))}
          </div>
        </div>
        <div style={{ background: "#FFF5F5", border: "1.5px solid #FEB2B2", borderRadius: 10, padding: "12px 16px", marginBottom: 20 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: "#C53030", marginBottom: 4 }}>⚠️ You are about to reset:</div>
          <div style={{ fontSize: 13, color: "#742A2A" }}>
            {targetClass === "ALL"
              ? "All entries across ALL classes will be permanently deleted."
              : `All entries for ${targetClass} will be permanently deleted.`}
          </div>
          <div style={{ fontSize: 12, color: "#C53030", marginTop: 6, fontStyle: "italic" }}>
            💡 Export the data first if you need a record.
          </div>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose}>Cancel</button>
          <button onClick={() => onConfirm(targetClass)} disabled={resetting} style={{
            flex: 2, border: "none", borderRadius: 10, padding: "10px 18px",
            background: "#C53030", color: "white", fontFamily: "Sora",
            fontSize: 13, fontWeight: 700, cursor: resetting ? "not-allowed" : "pointer",
            opacity: resetting ? .7 : 1,
          }}>
            {resetting ? "Resetting…" : `Reset ${targetClass === "ALL" ? "All Classes" : targetClass}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Export Modal ─────────────────────────────────────────────────────────────
function ExportModal({ onClose, visibleClasses, dept }) {
  const defaultMonth = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };
  const [month,       setMonth]       = useState(defaultMonth());
  const [exportClass, setExportClass] = useState("ALL");
  const [exportType,  setExportType]  = useState("issues");
  const [exporting,   setExporting]   = useState(false);
  const [done,        setDone]        = useState(false);

  const [yr, mo] = month.split("-");
  const monthLabel = new Date(Number(yr), Number(mo) - 1).toLocaleString("default", { month: "long", year: "numeric" });

  const handleExport = async () => {
    setExporting(true);
    const classLabel  = exportClass === "ALL" ? `AllClasses-${dept}` : exportClass;
    const deptClasses = exportClass === "ALL" ? visibleClasses : null;
    if (exportType === "issues") {
      const data = exportClass === "ALL"
        ? await getAllIssues(visibleClasses)
        : await getIssuesForClass(exportClass);
      exportIssuesCSV(data, classLabel, monthLabel);
    } else {
      const data = await getAllLogsForExport(
        exportClass === "ALL" ? null : exportClass,
        deptClasses
      );
      exportFullCSV(data, classLabel, monthLabel);
    }
    setExporting(false);
    setDone(true);
    setTimeout(() => setDone(false), 2500);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ width: 480 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: T.slate }}>📥 Export Data — {dept} Dept</div>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 22, cursor: "pointer", color: "#7A8FA6" }}>×</button>
        </div>
        <div style={{ fontSize: 13, color: "#7A8FA6", marginBottom: 20 }}>Downloads as .csv — opens in Excel.</div>

        <div style={{ marginBottom: 16 }}>
          <label className="form-label">Month</label>
          <input type="month" className="form-input" style={{ width: 180, marginTop: 6 }}
            value={month} onChange={e => setMonth(e.target.value)} />
        </div>

        <div style={{ marginBottom: 16 }}>
          <label className="form-label">What to export</label>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            {[
              { value: "issues", label: "Issues Only", desc: "Only items with flags/issues", icon: "⚠️" },
              { value: "full",   label: "Full Log",    desc: "All entries including OK items", icon: "📋" },
            ].map(opt => (
              <div key={opt.value} onClick={() => setExportType(opt.value)} style={{
                flex: 1, padding: "12px 14px", borderRadius: 10, cursor: "pointer",
                border: `2px solid ${exportType === opt.value ? T.teal : "#E2E8F0"}`,
                background: exportType === opt.value ? "rgba(44,181,168,.06)" : "white",
                transition: "all .14s",
              }}>
                <div style={{ fontSize: 18, marginBottom: 4 }}>{opt.icon}</div>
                <div style={{ fontWeight: 700, fontSize: 13, color: exportType === opt.value ? T.teal2 : T.slate }}>{opt.label}</div>
                <div style={{ fontSize: 11, color: "#7A8FA6", marginTop: 2 }}>{opt.desc}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ marginBottom: 22 }}>
          <label className="form-label">Class</label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
            <div onClick={() => setExportClass("ALL")} style={{
              padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 12,
              border: `2px solid ${exportClass === "ALL" ? T.teal : "#E2E8F0"}`,
              background: exportClass === "ALL" ? "rgba(44,181,168,.08)" : "white",
              color: exportClass === "ALL" ? T.teal2 : "#7A8FA6", transition: "all .14s",
            }}>All Classes</div>
            {visibleClasses.map(cls => (
              <div key={cls} onClick={() => setExportClass(cls)} style={{
                padding: "7px 12px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12,
                border: `2px solid ${exportClass === cls ? T.teal : "#E2E8F0"}`,
                background: exportClass === cls ? "rgba(44,181,168,.08)" : "white",
                color: exportClass === cls ? T.teal2 : "#7A8FA6", transition: "all .14s",
              }}>{cls}</div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", gap: 10 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose}>Cancel</button>
          <button onClick={handleExport} disabled={exporting} className="btn btn-primary" style={{ flex: 2, justifyContent: "center" }}>
            {done ? "✅ Downloaded!" : exporting ? "Preparing…" : "📥 Download CSV"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Month-wise Analysis View ─────────────────────────────────────────────────
function MonthAnalysisView({ data, visibleClasses }) {
  // data: { [month]: { [classId]: { [catName]: { [itemName]: { allocated, flagCounts, notes } } } } }
  const months = sortMonths(Object.keys(data));
  const [selMonth, setSelMonth] = useState(months[months.length - 1] || "");
  const [selClass, setSelClass] = useState("ALL");

  if (months.length === 0) return (
    <EmptyState icon="📊" title="No month-wise data yet"
      subtitle="When teachers log data with a month selected, it will appear here." />
  );

  const monthData = data[selMonth] || {};
  // Build class list from data for this month (intersect with visibleClasses)
  const classesInMonth = visibleClasses.filter(c => monthData[c]);

  // Which classes to show
  const showClasses = selClass === "ALL" ? classesInMonth : classesInMonth.filter(c => c === selClass);

  // Gather all categories for this month
  const catNames = new Set();
  Object.values(monthData).forEach(byClass =>
    Object.keys(byClass).forEach(cat => catNames.add(cat))
  );
  const categories = [...catNames];

  if (showClasses.length === 0) return (
    <EmptyState icon="📋" title={`No data for ${fmtMonth(selMonth)}`}
      subtitle={selClass !== "ALL" ? `${selClass} has no entries this month.` : "No classes have entries for this month."} />
  );

  return (
    <div>
      {/* Month tabs */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
        {months.map(m => (
          <button key={m} onClick={() => setSelMonth(m)} style={{
            padding: "7px 16px", borderRadius: 20, border: `1.5px solid ${selMonth === m ? T.teal : T.border}`,
            background: selMonth === m ? "rgba(44,181,168,.1)" : "white",
            color: selMonth === m ? T.teal2 : T.muted,
            fontFamily: "Sora", fontSize: 12, fontWeight: selMonth === m ? 700 : 500,
            cursor: "pointer", transition: "all .14s",
          }}>
            {fmtMonth(m)}
            <span style={{ marginLeft: 6, background: selMonth === m ? T.teal : "#E2E8F0", color: selMonth === m ? "white" : T.muted, borderRadius: 10, padding: "1px 7px", fontSize: 10, fontWeight: 700 }}>
              {Object.keys(data[m] || {}).length}
            </span>
          </button>
        ))}
      </div>

      {/* Class filter */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 20, alignItems: "center" }}>
        <span style={{ fontSize: 11, color: T.muted, fontWeight: 600, textTransform: "uppercase", letterSpacing: .4 }}>Class:</span>
        <div onClick={() => setSelClass("ALL")} style={{
          padding: "5px 12px", borderRadius: 7, cursor: "pointer", fontWeight: 700, fontSize: 12,
          border: `1.5px solid ${selClass === "ALL" ? T.teal : T.border}`,
          background: selClass === "ALL" ? "rgba(44,181,168,.1)" : "white",
          color: selClass === "ALL" ? T.teal2 : T.muted,
        }}>All</div>
        {classesInMonth.map(cls => (
          <div key={cls} onClick={() => setSelClass(cls)} style={{
            padding: "5px 11px", borderRadius: 7, cursor: "pointer", fontWeight: 600, fontSize: 12,
            border: `1.5px solid ${selClass === cls ? T.teal : T.border}`,
            background: selClass === cls ? "rgba(44,181,168,.1)" : "white",
            color: selClass === cls ? T.teal2 : T.muted,
          }}>{cls}</div>
        ))}
      </div>

      {/* Per-category month-wise table */}
      {categories.map(catName => {
        // Collect all items for this category across selected classes
        const itemSet = new Set();
        showClasses.forEach(cls => {
          const catData = monthData[cls]?.[catName] || {};
          Object.keys(catData).forEach(item => itemSet.add(item));
        });
        const items = [...itemSet];
        if (items.length === 0) return null;

        return (
          <div key={catName} className="card" style={{ marginBottom: 20, overflow: "hidden" }}>
            {/* Category header */}
            <div style={{ padding: "12px 20px", background: "#F8FCFC", borderBottom: `1px solid ${T.border}`, display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 15, color: T.slate }}>{catName}</span>
              <span style={{ fontSize: 11, color: T.muted, marginLeft: "auto" }}>{fmtMonth(selMonth)}</span>
            </div>

            {/* Table */}
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ background: "#F5FAFA" }}>
                    <th style={thStyle}>Item</th>
                    {showClasses.map(cls => (
                      <th key={cls} colSpan={2} style={{ ...thStyle, textAlign: "center", background: "rgba(44,181,168,.06)", borderLeft: `2px solid rgba(44,181,168,.2)` }}>
                        {cls}
                      </th>
                    ))}
                  </tr>
                  <tr style={{ background: "#FAFCFC" }}>
                    <th style={thStyle}></th>
                    {showClasses.map(cls => (
                      <>
                        <th key={`${cls}-avail`}  style={{ ...thStyle, fontSize: 10, color: "#276749" }}>Available</th>
                        <th key={`${cls}-issues`} style={{ ...thStyle, fontSize: 10, color: "#C53030" }}>Issues</th>
                      </>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((itemName, idx) => {
                    return (
                      <tr key={itemName} style={{ background: idx % 2 === 0 ? "white" : "#FBFDFD", borderBottom: `1px solid #F0F7F6` }}>
                        <td style={{ padding: "8px 14px", fontWeight: 600, color: T.slate, minWidth: 160 }}>{itemName}</td>
                        {showClasses.map(cls => {
                          const entry     = monthData[cls]?.[catName]?.[itemName];
                          const allocated = entry?.allocated ?? "—";
                          const fc        = entry?.flagCounts || {};
                          const totalIssues = (fc.broken||0)+(fc.missing||0)+(fc.paint||0)+(fc.purchase||0)+(fc.repair||0);
                          // Also check boolean flags if no counts
                          const flags = entry?.flags || {};
                          const hasFlags = Object.values(flags).some(v => v);
                          return (
                            <>
                              <td key={`${cls}-a`} style={{ padding: "8px 10px", textAlign: "center", fontFamily: "DM Mono, monospace", fontWeight: 700, color: allocated !== "—" ? "#276749" : T.muted, borderLeft: `2px solid rgba(44,181,168,.2)` }}>
                                {allocated !== "—" ? allocated : entry ? "—" : ""}
                              </td>
                              <td key={`${cls}-i`} style={{ padding: "8px 10px", textAlign: "center" }}>
                                {totalIssues > 0 ? (
                                  <span style={{ background: "rgba(197,48,48,.1)", color: "#C53030", borderRadius: 5, padding: "2px 7px", fontFamily: "DM Mono, monospace", fontWeight: 700, fontSize: 11 }}>
                                    {totalIssues}
                                  </span>
                                ) : hasFlags ? (
                                  <span style={{ color: T.peach, fontSize: 11 }}>⚠️</span>
                                ) : entry ? (
                                  <span style={{ color: "#48BB78", fontSize: 11 }}>✓</span>
                                ) : null}
                              </td>
                            </>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const thStyle = {
  padding: "8px 10px", textAlign: "left", fontWeight: 700,
  color: T.muted, fontSize: 11, textTransform: "uppercase",
  letterSpacing: .4, borderBottom: `1px solid ${T.border}`,
  whiteSpace: "nowrap",
};

// ─── Issues View (original) ───────────────────────────────────────────────────
function IssuesView({ issues, visibleClasses, classFilter, flagFilter, setFlagFilter }) {
  const [classF, setClassF] = useState("all");

  const filtered = issues.filter(issue => {
    if (flagFilter !== "all") {
      const flagOn = issue.flags?.[flagFilter];
      const cntOn  = issue.flagCounts?.[flagFilter] != null && issue.flagCounts[flagFilter] > 0;
      if (!flagOn && !cntOn) return false;
    }
    if (!classFilter && classF !== "all" && issue.classId !== classF) return false;
    return true;
  });

  const grouped = {};
  filtered.forEach(issue => {
    if (!grouped[issue.category]) grouped[issue.category] = { icon: issue.categoryIcon, issues: [] };
    grouped[issue.category].issues.push(issue);
  });

  const flagTotals = Object.fromEntries(
    Object.keys(FLAG_META).map(k => [k,
      filtered.reduce((acc, i) => {
        const cnt = i.flagCounts?.[k];
        if (cnt != null && cnt > 0) return acc + cnt;
        if (cnt == null && i.flags?.[k]) return acc + 1;
        return acc;
      }, 0)
    ])
  );

  return (
    <div>
      {/* Filters row */}
      <div style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap", alignItems: "center" }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[{ value: "all", label: "All Issues" },
            ...Object.entries(FLAG_META).map(([k, m]) => ({ value: k, label: `${m.icon} ${m.label}` }))
          ].map(f => (
            <button key={f.value} onClick={() => setFlagFilter(f.value)} style={{
              padding: "6px 13px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer",
              border: `1.5px solid ${flagFilter === f.value ? T.teal : T.border}`,
              background: flagFilter === f.value ? "rgba(44,181,168,.1)" : "white",
              color: flagFilter === f.value ? T.teal2 : T.muted,
              fontFamily: "Sora", transition: "all .14s",
            }}>{f.label}</button>
          ))}
        </div>
        {!classFilter && (
          <select className="form-select" style={{ width: "auto", minWidth: 120 }}
            value={classF} onChange={e => setClassF(e.target.value)}>
            <option value="all">All Classes</option>
            {visibleClasses.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
      </div>

      {/* Summary chips */}
      {filtered.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 24 }}>
          {Object.entries(FLAG_META).map(([key, meta]) => {
            const total = flagTotals[key];
            if (!total) return null;
            return (
              <span key={key} className="chip" style={{ background: meta.bg, color: meta.color, fontSize: 12, padding: "5px 14px" }}>
                {meta.icon} {meta.label}:&nbsp;<strong style={{ fontFamily: "DM Mono, monospace" }}>{total}</strong>
              </span>
            );
          })}
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState icon="✅" title="No issues found" subtitle="All materials are in good condition!" />
      ) : (
        Object.entries(grouped).map(([catName, { icon, issues: catIssues }]) => (
          <div key={catName} className="card" style={{ marginBottom: 16, overflow: "hidden" }}>
            <div style={{ padding: "14px 20px", background: "#F8FCFC", borderBottom: `1px solid ${T.border}`, display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 20 }}>{icon}</span>
              <span style={{ fontWeight: 700, fontSize: 15, color: T.slate }}>{catName}</span>
              <span className="chip" style={{ background: "rgba(232,135,106,.12)", color: T.peach, marginLeft: "auto" }}>
                {catIssues.length} item{catIssues.length !== 1 ? "s" : ""}
              </span>
            </div>
            <div style={{ padding: "0 20px" }}>
              {catIssues.map((issue, idx) => {
                const activeCounts = Object.entries(issue.flagCounts || {}).filter(([, v]) => v != null && v > 0);
                const activeFlags  = Object.entries(issue.flags || {}).filter(([, v]) => v);
                return (
                  <div key={idx} className="issue-row">
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 600, fontSize: 14, color: T.slate }}>{issue.item}</span>
                        <span style={{ background: "rgba(44,181,168,.12)", color: T.teal2, borderRadius: 6, padding: "1px 8px", fontWeight: 700, fontSize: 11 }}>{issue.classId}</span>
                        {issue.month && <span style={{ fontSize: 11, color: T.muted, background: "#F0F7FF", borderRadius: 5, padding: "1px 7px" }}>📅 {fmtMonth(issue.month)}</span>}
                        {issue.materialCount != null && (
                          <span style={{ fontSize: 11, color: "#5A67D8", background: "rgba(90,103,216,.08)", borderRadius: 5, padding: "1px 7px", fontFamily: "DM Mono, monospace", fontWeight: 700 }}>×{issue.materialCount}</span>
                        )}
                        {issue.allocated != null && (
                          <span style={{ fontSize: 11, color: T.muted, background: "#F0FAF9", borderRadius: 5, padding: "1px 7px", fontFamily: "DM Mono, monospace" }}>allocated: {issue.allocated}</span>
                        )}
                      </div>
                      {activeCounts.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
                          {activeCounts.map(([k, v]) => (
                            <span key={k} className="chip" style={{ background: FLAG_META[k].bg, color: FLAG_META[k].color, fontSize: 12, padding: "4px 10px" }}>
                              {FLAG_META[k].icon} {FLAG_META[k].label}:&nbsp;<strong style={{ fontFamily: "DM Mono, monospace" }}>{v}</strong>
                            </span>
                          ))}
                        </div>
                      )}
                      {activeCounts.length === 0 && activeFlags.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                          {activeFlags.map(([k]) => (
                            <span key={k} className="chip" style={{ background: FLAG_META[k].bg, color: FLAG_META[k].color }}>
                              {FLAG_META[k].icon} {FLAG_META[k].label}
                            </span>
                          ))}
                        </div>
                      )}
                      {issue.notes && (
                        <div style={{ marginTop: 6, fontSize: 12, color: T.slateM, fontStyle: "italic" }}>"{issue.notes}"</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

// ─── Reports Page ─────────────────────────────────────────────────────────────
export default function ReportsPage({ role, classFilter, classes: classesProp, dept = "PP" }) {
  const isAdmin        = role === "admin";
  const visibleClasses = classesProp || CLASSES;

  // View mode: "issues" (original flag view) or "analysis" (month-wise)
  const [viewMode,   setViewMode]   = useState("issues");
  const [issues,     setIssues]     = useState([]);
  const [monthData,  setMonthData]  = useState({});
  const [loading,    setLoading]    = useState(true);
  const [flagFilter, setFlagFilter] = useState("all");

  const [showExport, setShowExport] = useState(false);
  const [showReset,  setShowReset]  = useState(false);
  const [resetting,  setResetting]  = useState(false);
  const [resetDone,  setResetDone]  = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (viewMode === "issues") {
        const data = classFilter
          ? await getIssuesForClass(classFilter)
          : await getAllIssues(visibleClasses);
        setIssues(data);
      } else {
        const data = await getMonthlyAnalysisData(visibleClasses);
        setMonthData(data);
      }
    } catch (e) {
      console.error("loadData error:", e);
      setIssues([]);
      setMonthData({});
    }
    setLoading(false);
  }, [viewMode, dept, classFilter]);    // eslint-disable-line

  useEffect(() => { loadData(); }, [loadData]);

  const handleReset = async (targetClass) => {
    setResetting(true);
    try {
      if (targetClass === "ALL") {
        await resetAllData(visibleClasses);
      } else {
        await resetClassData(targetClass);
      }
      setResetDone(targetClass === "ALL" ? "All classes reset!" : `${targetClass} reset!`);
      setTimeout(() => setResetDone(""), 3000);
      await loadData();
    } catch (e) {
      console.error("Reset error:", e);
    }
    setResetting(false);
    setShowReset(false);
  };

  const issueCount = issues.filter(i => {
    if (flagFilter === "all") return true;
    return (i.flags?.[flagFilter] || (i.flagCounts?.[flagFilter] ?? 0) > 0);
  }).length;

  return (
    <div className="page-enter">
      <PageHeader
        eyebrow={isAdmin ? `Admin — ${dept} Department` : "Teacher View"}
        title="Reports & Analysis"
        subtitle={viewMode === "issues"
          ? `${issueCount} item${issueCount !== 1 ? "s" : ""} with issues`
          : `Month-wise data for ${dept} Department`}
        action={isAdmin && (
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-primary" onClick={() => setShowExport(true)}>📥 Export</button>
            <button onClick={() => setShowReset(true)} style={{
              border: "1.5px solid #FEB2B2", borderRadius: 10, padding: "9px 16px",
              background: "white", color: "#C53030", fontFamily: "Sora",
              fontSize: 13, fontWeight: 600, cursor: "pointer",
              display: "flex", alignItems: "center", gap: 6, transition: "all .15s",
            }}
              onMouseEnter={e => e.currentTarget.style.background = "#FFF5F5"}
              onMouseLeave={e => e.currentTarget.style.background = "white"}
            >🔄 Reset</button>
          </div>
        )}
      />

      {/* Reset success banner */}
      {resetDone && (
        <div style={{ background: "#F0FFF4", border: "1px solid #9AE6B4", borderRadius: 10, padding: "10px 16px", marginBottom: 16, fontSize: 13, color: "#276749", fontWeight: 600 }}>
          ✅ {resetDone} All entries have been cleared.
        </div>
      )}

      {/* View mode toggle */}
      <div style={{ display: "flex", gap: 0, marginBottom: 24, border: `1.5px solid ${T.border}`, borderRadius: 10, overflow: "hidden", width: "fit-content" }}>
        {[
          { value: "issues",   label: "⚠️ Issues View",    desc: "Items with flags" },
          { value: "analysis", label: "📊 Month Analysis", desc: "Month-wise breakdown" },
        ].map((opt, i) => (
          <button key={opt.value} onClick={() => setViewMode(opt.value)} style={{
            padding: "10px 20px", border: "none", cursor: "pointer", fontFamily: "Sora", fontSize: 13, fontWeight: 600,
            borderRight: i === 0 ? `1.5px solid ${T.border}` : "none",
            background: viewMode === opt.value ? T.teal : "white",
            color: viewMode === opt.value ? "white" : T.muted,
            transition: "all .15s",
          }}>{opt.label}</button>
        ))}
      </div>

      {loading ? (
        <Spinner />
      ) : viewMode === "issues" ? (
        <IssuesView
          issues={issues}
          visibleClasses={visibleClasses}
          classFilter={classFilter}
          flagFilter={flagFilter}
          setFlagFilter={setFlagFilter}
        />
      ) : (
        <MonthAnalysisView
          data={monthData}
          visibleClasses={visibleClasses}
        />
      )}

      {showExport && (
        <ExportModal
          onClose={() => setShowExport(false)}
          visibleClasses={visibleClasses}
          dept={dept}
        />
      )}
      {showReset && (
        <ResetModal
          onClose={() => setShowReset(false)}
          onConfirm={handleReset}
          resetting={resetting}
          visibleClasses={visibleClasses}
        />
      )}
    </div>
  );
}