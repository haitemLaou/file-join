/* output-generator.js – formats, ZIP, Merge-to-Workspace transition, and final Download / Export */

function formats() {
  const activeFiles = getSelectedFiles();
  const k = new Set(activeFiles.map(f => f.kind));
  const all = a => activeFiles.length && [...k].every(x => a.includes(x));
  const o = [];
  if (all(["pdf", "img"])) o.push(["pdf", t("queue.fmtPdf")]);
  if (all(["txt", "csv"])) o.push(["txt", t("queue.fmtTxt")]);
  if (all(["xls", "csv"])) o.push(["xlsx", t("queue.fmtXlsx")]);
  if (all(["csv"])) o.push(["csv", t("queue.fmtCsv")]);
  if (all(["docx"])) o.push(["docx", t("queue.fmtDocx")]);
  if (activeFiles.length) o.push(["zip", t("queue.fmtZip")]);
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
  const blob = await z.generateAsync({ type: "blob" }, m => P(m.percent / 100, t("workspace.busyCompressing")));
  const loaded = await JSZip.loadAsync(blob);
  return {
    blob,
    zipEntries,
    info: t("toasts.verifiedZipInfo", { count: Object.keys(loaded.files).length })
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
  showBusy(t("workspace.busyMergingTitle"), t("workspace.busyMergingSub", { fmt: fmt.toUpperCase() }), 0);

  try {
    await tick();

    if (fmt === "pdf") {
      const pages = await ingestFilesAsPdfSources(activeFiles, (p, sub) => updateBusy(p, sub));
      workspace.pages = pages;
      hideBusy();
      enterWorkspace("pdf", outName);
      const unit = pages.length === 1 ? t("confirm.pageUnitOne") : t("confirm.pageUnitOther");
      toast(t("toasts.mergedPagesIntoStudio", { count: pages.length, unit }));
      return;
    }

    if (fmt === "txt") {
      const r = await mergeText((p, sub) => updateBusy(p, sub));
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
      toast(t("toasts.mergedTxtReady"));
      return;
    }

    if (fmt === "csv") {
      const r = await mergeSheets((p, sub) => updateBusy(p, sub), "csv");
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
      toast(t("toasts.mergedCsvReady"));
      return;
    }

    if (fmt === "xlsx") {
      const r = await mergeSheets((p, sub) => updateBusy(p, sub), "xlsx");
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
      toast(t("toasts.mergedXlsxReady"));
      return;
    }

    if (fmt === "docx") {
      const r = await mergeDocx((p, sub) => updateBusy(p, sub));
      const docxBlocks = await extractDocxPreviewBlocks(r.blob);
      workspace.nonPdf = {
        format: "docx",
        blob: r.blob,
        info: r.info,
        docxBlocks
      };
      hideBusy();
      enterWorkspace("docx", outName);
      toast(t("toasts.mergedDocxReady"));
      return;
    }

    if (fmt === "zip") {
      const r = await mergeZip((p, sub) => updateBusy(p, sub));
      workspace.nonPdf = {
        format: "zip",
        blob: r.blob,
        info: r.info,
        zipEntries: r.zipEntries
      };
      hideBusy();
      enterWorkspace("zip", outName);
      toast(t("toasts.mergedZipReady"));
    }
  } catch (e) {
    hideBusy();
    showErr([t("toasts.mergeFailedErr", { err: e.message || e })]);
    toast(e.message || t("toasts.mergeFailedToast"), "err");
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

  showBusy(t("workspace.busyCompilingTitle"), t("workspace.busyCompilingSub", { name: finalName }), 0);

  try {
    await tick();
    let finalBlob;
    let infoMsg = "";

    if (workspace.format === "pdf") {
      const res = await compileWorkspacePdf((p, sub) => updateBusy(p, sub));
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
    toast(t("toasts.exportedFile", { name: finalName, size: fmtSize(finalBlob.size), info: infoMsg }));
  } catch (e) {
    hideBusy();
    toast(t("toasts.exportErr", { err: e.message || e }), "err", 4500);
  }
}
