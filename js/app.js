/* app.js – event wiring, keyboard shortcuts, and bootstrap */
hydrateIcons();

/* =========================================================
   Pre-Merge Staging Event Wiring
   ========================================================= */
$("#pick").onclick = () => { insertAt = null; $("#inp").click(); };
$("#inp").onchange = e => { addFiles(e.target.files, insertAt); e.target.value = ""; insertAt = null; };

const dz = $("#drop");
["dragenter", "dragover"].forEach(t =>
  dz.addEventListener(t, e => {
    if ([...e.dataTransfer.types].includes("Files")) {
      e.preventDefault();
      dz.classList.add("over");
    }
  })
);
["dragleave", "drop"].forEach(t => dz.addEventListener(t, () => dz.classList.remove("over")));
dz.addEventListener("drop", e => { e.preventDefault(); addFiles(e.dataTransfer.files, null); });

window.addEventListener("dragover", e => e.preventDefault());
window.addEventListener("drop", e => {
  e.preventDefault();
  // Allow dropping PDF/Image files directly onto the PDF workspace to append pages
  if (workspace.active && workspace.format === "pdf" && e.dataTransfer?.files?.length) {
    importFilesIntoWorkspace(e.dataTransfer.files, workspace.pages.length);
  }
});

$("#rev").onclick = () => { files.reverse(); pending = {}; showErr([]); refresh(); };
$("#clr").onclick = () => {
  files.forEach(f => f.url && URL.revokeObjectURL(f.url));
  files = [];
  pending = {};
  custom = false;
  showErr([]);
  refresh();
};

$("#fmt").onchange = fmtChanged;
$("#fn").oninput = () => { custom = true; };
$("#rst").onclick = () => { custom = false; $("#fn").value = suggest(); };
$("#merge-btn").onclick = mergeIntoWorkspace;

const L = $("#list");
L.addEventListener("click", e => {
  const t = e.target.closest("button");
  if (!t) return;
  const d = t.dataset;
  if (d.up !== undefined) move(+d.up, +d.up - 1);
  else if (d.dn !== undefined) move(+d.dn, +d.dn + 1);
  else if (d.del) {
    const i = files.findIndex(f => f.id == d.del);
    if (i >= 0) {
      const [f] = files.splice(i, 1);
      f.url && URL.revokeObjectURL(f.url);
    }
    pending = {};
    showErr([]);
    refresh();
  } else if (d.at !== undefined) {
    insertAt = +d.at;
    $("#inp").click();
  }
});

L.addEventListener("change", e => {
  const r = e.target.dataset.rk;
  if (r) {
    pending[r] = e.target.value;
    applyRanks();
  }
});

L.addEventListener("dragstart", e => {
  const c = e.target.closest(".card");
  if (!c) return;
  dragId = c.dataset.id;
  c.classList.add("drag");
  e.dataTransfer.setData("text/plain", dragId);
});
L.addEventListener("dragend", () => { dragId = null; render(); });
L.addEventListener("dragover", e => { if (dragId) e.preventDefault(); });
L.addEventListener("drop", e => {
  if (!dragId) return;
  e.preventDefault();
  e.stopPropagation();
  const c = e.target.closest(".card");
  if (!c) return;
  const i = files.findIndex(f => f.id == dragId);
  const j = files.findIndex(f => f.id == c.dataset.id);
  dragId = null;
  move(i, j);
});

/* =========================================================
   Post-Merge Workspace Event Wiring
   ========================================================= */
$("#ws-back").onclick = () => {
  if (workspace.history.length > 0 && !confirm("Return to the file queue? Workspace edits will be cleared.")) {
    return;
  }
  exitWorkspaceToStaging();
};

$("#ws-fn").oninput = e => {
  workspace.filename = e.target.value;
};

$("#ws-download").onclick = exportWorkspaceDocument;

$("#ws-view-grid").onclick = () => {
  if (workspace.viewMode === "grid") return;
  workspace.viewMode = "grid";
  renderWorkspace();
};

$("#ws-view-doc").onclick = () => {
  if (workspace.viewMode === "document") return;
  workspace.viewMode = "document";
  renderWorkspace();
};

$("#ws-undo").onclick = () => {
  if (undoWorkspace()) renderWorkspace();
};

$("#ws-redo").onclick = () => {
  if (redoWorkspace()) renderWorkspace();
};

$("#ws-zoom-in").onclick = () => {
  if (workspace.viewMode === "document") {
    workspace.zoom = clamp(Math.round((workspace.zoom + 0.15) * 100) / 100, 0.5, 2.5);
    renderWorkspace();
  } else {
    workspace.gridThumbW = clamp(workspace.gridThumbW + 24, 136, 280);
    const flow = $(".grid-flow");
    if (flow) flow.style.setProperty("--card-w", `${workspace.gridThumbW}px`);
    updateZoomUI();
  }
};

$("#ws-zoom-out").onclick = () => {
  if (workspace.viewMode === "document") {
    workspace.zoom = clamp(Math.round((workspace.zoom - 0.15) * 100) / 100, 0.5, 2.5);
    renderWorkspace();
  } else {
    workspace.gridThumbW = clamp(workspace.gridThumbW - 24, 136, 280);
    const flow = $(".grid-flow");
    if (flow) flow.style.setProperty("--card-w", `${workspace.gridThumbW}px`);
    updateZoomUI();
  }
};

$("#ws-zoom-reset").onclick = () => {
  if (workspace.viewMode === "document") {
    workspace.zoom = 1.0;
    renderWorkspace();
  } else {
    workspace.gridThumbW = 196;
    const flow = $(".grid-flow");
    if (flow) flow.style.setProperty("--card-w", "196px");
    updateZoomUI();
  }
};

$("#ws-zoom-fit").onclick = () => {
  if (workspace.viewMode !== "document" || !workspace.pages.length) return;
  const availW = Math.max(320, $("#workspace-view").clientWidth - 72);
  const maxPageW = Math.max(...workspace.pages.map(p => p.widthPt));
  workspace.zoom = clamp(Math.round((availW / maxPageW) * 100) / 100, 0.5, 2.2);
  renderWorkspace();
};

$("#ws-add").onclick = e => {
  e.stopPropagation();
  openInsertPopover($("#ws-add"), workspace.pages.length);
};

$("#ws-reverse").onclick = () => {
  if (reverseWorkspacePages()) {
    updateHistoryButtons();
    renderWorkspace();
    toast("Reversed page order");
  }
};

$("#ws-edit-toggle").onclick = async () => {
  if (workspace.toolMode === "edit-text") {
    workspace.toolMode = "view";
    workspace.selectedItem = null;
    await refreshAllDocOverlays();
    return;
  }
  workspace.toolMode = "edit-text";
  if (workspace.viewMode !== "document") {
    workspace.viewMode = "document";
    await renderWorkspace();
  } else {
    await refreshAllDocOverlays();
  }
};

$("#tt-done").onclick = async () => {
  closeActiveInlineEditor();
  workspace.toolMode = "view";
  workspace.selectedItem = null;
  await refreshAllDocOverlays();
};

$("#ws-prev-page").onclick = () => stepDocumentPage(-1);
$("#ws-next-page").onclick = () => stepDocumentPage(1);

function stepDocumentPage(delta) {
  if (!workspace.pages.length) return;
  const idx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
  const nextIdx = clamp(idx + delta, 0, workspace.pages.length - 1);
  const pg = workspace.pages[nextIdx];
  workspace.activePageId = pg.id;
  refreshWorkspaceMeta();
  const el = document.querySelector(`.doc-page-wrapper[data-page-id="${pg.id}"]`);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* Contextual Text Editor Toolbar Events */
$("#tt-mode-select").onclick = () => {
  workspace.textSubTool = "select";
  refreshAllDocOverlays();
};

$("#tt-mode-add").onclick = () => {
  workspace.textSubTool = "add";
  refreshAllDocOverlays();
};

$("#tt-granularity").addEventListener("click", e => {
  const btn = e.target.closest("[data-gran]");
  if (!btn) return;
  workspace.granularity = btn.dataset.gran;
  refreshAllDocOverlays();
});

$("#tt-font").onchange = e => updateSelectedTextStyle("fontFamily", e.target.value);
$("#tt-size").oninput = e => updateSelectedTextStyle("fontSize", clamp(Number(e.target.value) || 14, 6, 96));
$("#tt-size").onchange = e => {
  const val = clamp(Number(e.target.value) || 14, 6, 96);
  e.target.value = val;
  updateSelectedTextStyle("fontSize", val);
};

$("#tt-bold").onclick = () => {
  const next = !workspace.style.bold;
  $("#tt-bold").setAttribute("aria-pressed", String(next));
  updateSelectedTextStyle("bold", next);
};

$("#tt-italic").onclick = () => {
  const next = !workspace.style.italic;
  $("#tt-italic").setAttribute("aria-pressed", String(next));
  updateSelectedTextStyle("italic", next);
};

$("#tt-color").oninput = e => {
  $("#tt-color-bar").style.background = e.target.value;
  updateSelectedTextStyle("color", e.target.value);
};

$("#tt-bg").oninput = e => {
  $("#tt-bg-bar").style.background = e.target.value;
  updateSelectedTextStyle("bgColor", e.target.value);
};

$("#tt-delete").onclick = () => deleteSelectedTextElement();

/* =========================================================
   Insert Popover & File Import Handlers
   ========================================================= */
$("#ins-blank-btn").onclick = () => {
  const idx = workspace.pendingInsertAt ?? workspace.pages.length;
  closeInsertPopover();
  insertBlankPageAt(idx);
  updateHistoryButtons();
  renderWorkspace();
  toast(`Inserted blank page at position ${idx + 1}`);
};

$("#ins-file-btn").onclick = () => {
  closeInsertPopover();
  $("#ws-import-inp").click();
};

$("#ws-import-inp").onchange = async e => {
  const idx = workspace.pendingInsertAt ?? workspace.pages.length;
  const picked = e.target.files;
  await importFilesIntoWorkspace(picked, idx);
  e.target.value = "";
};

async function importFilesIntoWorkspace(fileList, atIndex) {
  if (!fileList || !fileList.length) return;
  showBusy("Importing pages…", "Reading selected files", 0);
  try {
    const detected = [];
    const skipped = [];
    for (const f of [...fileList]) {
      const d = await detect(f);
      if (["pdf", "img", "txt", "csv"].includes(d.kind) && !d.bad) {
        detected.push({ id: ++uid, file: f, name: f.name, size: f.size, ...d });
      } else {
        skipped.push(`${f.name}: ${d.bad || "Unsupported for PDF insertion"}`);
      }
    }
    if (detected.length) {
      const newPages = await ingestFilesAsPdfSources(detected, (p, t) => updateBusy(p, t));
      insertPagesAt(atIndex, newPages);
      updateHistoryButtons();
      await renderWorkspace();
      toast(`Inserted ${newPages.length} page${newPages.length === 1 ? "" : "s"} at position ${clamp(atIndex, 0, workspace.pages.length) + 1}`);
    }
    if (skipped.length) {
      toast(skipped[0], "err", 4200);
    }
  } catch (err) {
    toast(`Import failed: ${err.message || err}`, "err", 4200);
  } finally {
    hideBusy();
  }
}

document.addEventListener("click", e => {
  const pop = $("#insert-popover");
  if (!pop.classList.contains("hide") && !pop.contains(e.target) && !e.target.closest("#ws-add") && !e.target.closest(".insert-plus-btn") && !e.target.closest(".doc-insert-pill")) {
    closeInsertPopover();
  }
});

/* Global Keyboard Shortcuts (Undo / Redo / Escape / Delete) */
document.addEventListener("keydown", e => {
  if (!workspace.active) return;

  const activeEl = document.activeElement;
  const isTyping = activeEl && (
    activeEl.tagName === "INPUT" ||
    activeEl.tagName === "TEXTAREA" ||
    activeEl.isContentEditable
  );

  if (e.key === "Escape") {
    closeInsertPopover();
    closeActiveInlineEditor();
    return;
  }

  // Undo / Redo shortcuts (skip inside native text inputs so standard input undo still works when editing a single field)
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !isTyping) {
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) {
      e.preventDefault();
      if (undoWorkspace()) renderWorkspace();
      return;
    }
    if (k === "y" || (k === "z" && e.shiftKey)) {
      e.preventDefault();
      if (redoWorkspace()) renderWorkspace();
      return;
    }
  }

  if ((e.key === "Delete" || e.key === "Backspace") && !isTyping && workspace.toolMode === "edit-text") {
    if (deleteSelectedTextElement()) {
      e.preventDefault();
    }
  }
});

refresh();
