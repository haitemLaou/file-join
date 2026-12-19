/* output-generator.js – formats, ZIP, Merge-to-Workspace transition, and final Download / Export */

function formats() {
  const activeFiles = getSelectedFiles();
  const k = new Set(activeFiles.map(f => f.kind));
  const all = a => activeFiles.length && [...k].every(x => a.includes(x));
  const o = [];
  if (all(["pdf", "img"])) o.push(["pdf", "PDF – merge PDFs & images"]);
  if (all(["txt", "csv"])) o.push(["txt", "Combined text file"]);
  if (all(["xls", "csv"])) o.push(["xlsx", "Excel workbook (.xlsx)"]);
  if (all(["csv"])) o.push(["csv", "Combined CSV"]);
  if (all(["docx"])) o.push(["docx", "Word document (.docx, basic merge)"]);
  if (activeFiles.length) o.push(["zip", "ZIP archive (originals untouched)"]);
  return o;
}

function outExt(f) {
  if (f !== "txt") return f;
  const e = new Set(getSelectedFiles().map(x => x.ext));
  return e.size === 1 && ["txt", "md", "csv"].includes([...e][0]) ? [...e][0] : "txt";
}

async function mergeZip(P) {
  const activeFiles = getSelectedFiles();
  const z = new JSZip();
  const pad = String(activeFiles.length).length;
  const zipEntries = [];
  activeFiles.forEach((f, i) => {
    const entryName = String(i + 1).padStart(pad, "0") + "_" + f.name;
    z.file(entryName, f.file);
    zipEntries.push({ name: entryName, size: f.size });
  });
  const blob = await z.generateAsync({ type: "blob" }, m => P(m.percent / 100, "Compressing"));
  const loaded = await JSZip.loadAsync(blob);
  return {
    blob,
    zipEntries,
    info: `Verified: ${Object.keys(loaded.files).length} entries`
  };
}

async function extractDocxPreviewBlocks(blob) {
  try {
    const z = await JSZip.loadAsync(blob);
    const xml = await z.file("word/document.xml").async("string");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const blocks = [];
    const paras = doc.getElementsByTagName("w:p");
    for (const p of paras) {
      const br = p.getElementsByTagName("w:br");
      let hasPageBreak = false;
      for (const b of br) {
        if (b.getAttribute("w:type") === "page") hasPageBreak = true;
      }
      if (hasPageBreak) blocks.push({ type: "break" });
      const texts = [...p.getElementsByTagName("w:t")].map(t => t.textContent).join("");
      if (texts.trim()) blocks.push({ type: "para", text: texts });
    }
    return blocks;
  } catch {
    return [];
  }
}

/**
 * Primary "Merge" action: merges files in memory and transitions into the interactive Workspace
 * without triggering an automatic download.
 */
async function mergeIntoWorkspace() {
  const activeFiles = getSelectedFiles();
  if (!activeFiles.length) return;
  const fmt = $("#fmt").value;
  const ext = outExt(fmt);
  const outName = cleanName($("#fn").value, ext);
  $("#fn").value = outName;

  resetWorkspaceState();
  showBusy("Merging files in memory…", `Preparing ${fmt.toUpperCase()} workspace`, 0);

  try {
    await tick();

    if (fmt === "pdf") {
      const pages = await ingestFilesAsPdfSources(activeFiles, (p, t) => updateBusy(p, t));
      workspace.pages = pages;
      hideBusy();
      enterWorkspace("pdf", outName);
      toast(`Merged ${pages.length} page${pages.length === 1 ? "" : "s"} into Document Studio`);
      return;
    }

    if (fmt === "txt") {
      const r = await mergeText((p, t) => updateBusy(p, t));
      const textContent = await r.blob.text();
      workspace.nonPdf = {
        format: "txt",
        blob: r.blob,
        info: r.info,
        textContent,
        mimeType: "text/plain;charset=utf-8"
      };
      hideBusy();
      enterWorkspace("txt", outName);
      toast("Text merged in memory — ready to review or edit");
      return;
    }

    if (fmt === "csv") {
      const r = await mergeSheets((p, t) => updateBusy(p, t), "csv");
      const textContent = await r.blob.text();
      workspace.nonPdf = {
        format: "csv",
        blob: r.blob,
        info: r.info,
        textContent,
        csvPreviewMode: "edit",
        mimeType: "text/csv;charset=utf-8"
      };
      hideBusy();
      enterWorkspace("csv", outName);
      toast("CSV merged in memory — ready to review or edit");
      return;
    }

    if (fmt === "xlsx") {
      const r = await mergeSheets((p, t) => updateBusy(p, t), "xlsx");
      const wb = XLSX.read(await r.blob.arrayBuffer(), { type: "array" });
      const sheets = wb.SheetNames.map(name => ({
        name,
        rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "" })
      }));
      workspace.nonPdf = {
        format: "xlsx",
        blob: r.blob,
        info: r.info,
        sheets,
        activeSheet: 0
      };
      hideBusy();
      enterWorkspace("xlsx", outName);
      toast("Workbook merged in memory — preview ready");
      return;
    }

    if (fmt === "docx") {
      const r = await mergeDocx((p, t) => updateBusy(p, t));
      const docxBlocks = await extractDocxPreviewBlocks(r.blob);
      workspace.nonPdf = {
        format: "docx",
        blob: r.blob,
        info: r.info,
        docxBlocks
      };
      hideBusy();
      enterWorkspace("docx", outName);
      toast("DOCX merged in memory — preview ready");
      return;
    }

    if (fmt === "zip") {
      const r = await mergeZip((p, t) => updateBusy(p, t));
      workspace.nonPdf = {
        format: "zip",
        blob: r.blob,
        info: r.info,
        zipEntries: r.zipEntries
      };
      hideBusy();
      enterWorkspace("zip", outName);
      toast("ZIP archive prepared — manifest ready");
    }
  } catch (e) {
    hideBusy();
    showErr([`Merge failed: ${e.message || e}. Your original files are untouched.`]);
    toast(e.message || "Merge failed", "err");
  }
}

/**
 * Final Export: compiles all page reorderings, insertions, deletions, and PDF text edits
 * (or edited non-PDF content) and triggers browser file download.
 */
async function exportWorkspaceDocument() {
  if (!workspace.active) return;

  // Commit any open inline PDF text editor or active rich-text box before compiling
  if (typeof commitActiveRichTextBox === "function") {
    commitActiveRichTextBox();
  } else {
    const activeApply = document.querySelector(".inline-floating-bar [data-act='apply']");
    if (activeApply) activeApply.click();
  }

  const ext = workspace.format === "txt" ? outExt("txt") : workspace.format;
  const rawName = $("#ws-fn").value || workspace.filename;
  const finalName = cleanName(rawName, ext);
  $("#ws-fn").value = finalName;
  workspace.filename = finalName;

  showBusy("Compiling document…", `Preparing ${finalName}`, 0);

  try {
    await tick();
    let finalBlob;
    let infoMsg = "";

    if (workspace.format === "pdf") {
      const res = await compileWorkspacePdf((p, t) => updateBusy(p, t));
      finalBlob = res.blob;
      infoMsg = res.info;
    } else if (workspace.format === "txt" || workspace.format === "csv") {
      finalBlob = new Blob([workspace.nonPdf.textContent || ""], { type: workspace.nonPdf.mimeType });
      infoMsg = fmtSize(finalBlob.size);
    } else {
      finalBlob = workspace.nonPdf.blob;
      infoMsg = workspace.nonPdf.info || fmtSize(finalBlob.size);
    }

    resultBlob = finalBlob;
    hideBusy();
    await triggerDownload(finalName, finalBlob);
    toast(`Exported ${finalName} (${fmtSize(finalBlob.size)}) — ${infoMsg}`);
  } catch (e) {
    hideBusy();
    toast(`Export error: ${e.message || e}`, "err", 4500);
  }
}
