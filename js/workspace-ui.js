/* workspace-ui.js – Document Studio Workspace UI (Grid View, Document View, Non-PDF Preview, Insert Popover) */

let _wsDragPageId = null;

function enterWorkspace(format, filename) {
  workspace.active = true;
  workspace.format = format;
  workspace.filename = filename;
  workspace.toolMode = "view";
  workspace.textSubTool = "select";
  workspace.selectedItem = null;
  workspace.history = [];
  workspace.future = [];

  $("#staging-view").classList.add("hide");
  $("#stage-status").classList.add("hide");
  $("#workspace-view").classList.remove("hide");

  $$(".ws-only").forEach(el => el.classList.remove("hide"));
  $("#ws-fn").value = filename;

  const isPdf = format === "pdf";
  $("#ws-view-switch").classList.toggle("hide", !isPdf);
  $("#ws-zoom-sep").classList.toggle("hide", !isPdf);
  $("#ws-zoom-bar").classList.toggle("hide", !isPdf);
  $("#ws-subbar").classList.toggle("hide", !isPdf);

  if (isPdf) {
    workspace.viewMode = "grid";
    workspace.activePageId = workspace.pages[0]?.id || null;
  }

  updateHistoryButtons();
  renderWorkspace();
}

function exitWorkspaceToStaging() {
  closeActiveInlineEditor();
  closeInsertPopover();
  resetWorkspaceState();

  $("#workspace-view").classList.add("hide");
  $("#ws-subbar").classList.add("hide");
  $$(".ws-only").forEach(el => el.classList.add("hide"));
  $("#staging-view").classList.remove("hide");
  $("#stage-status").classList.remove("hide");
}

function refreshWorkspaceMeta() {
  if (!workspace.active) return;
  if (workspace.format === "pdf") {
    const n = workspace.pages.length;
    const editedCount = workspace.pages.filter(pageHasEdits).length;
    const meta = `${n} page${n === 1 ? "" : "s"}${editedCount ? ` · ${editedCount} edited` : ""}`;
    $("#ws-doc-meta").textContent = meta;

    const dlBtn = $("#ws-download");
    if (dlBtn) dlBtn.disabled = n === 0;

    const activeIdx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
    $("#ws-page-counter").textContent = n ? `Page ${activeIdx + 1} of ${n}` : "0 pages";
    $("#ws-prev-page").disabled = activeIdx <= 0;
    $("#ws-next-page").disabled = activeIdx >= n - 1;
    $("#ws-reverse").disabled = n < 2;
  }
}

function updateZoomUI() {
  const readout = $("#ws-zoom-reset");
  if (!readout) return;
  if (workspace.viewMode === "document") {
    readout.textContent = `${Math.round(workspace.zoom * 100)}%`;
  } else {
    readout.textContent = `${Math.round((workspace.gridThumbW / 196) * 100)}%`;
  }
}

function syncViewAndToolButtons() {
  const isDoc = workspace.viewMode === "document";
  $("#ws-view-grid").classList.toggle("active", !isDoc);
  $("#ws-view-grid").setAttribute("aria-selected", String(!isDoc));
  $("#ws-view-doc").classList.toggle("active", isDoc);
  $("#ws-view-doc").setAttribute("aria-selected", String(isDoc));

  $("#ws-page-nav").classList.toggle("hide", !isDoc);
  $("#ws-zoom-fit").classList.toggle("hide", !isDoc);

  const editing = workspace.toolMode === "edit-text";
  $("#ws-edit-toggle").setAttribute("aria-pressed", String(editing));
  $("#text-toolbar").classList.toggle("hide", !editing);

  $("#tt-mode-select").classList.toggle("active", workspace.textSubTool === "select");
  $("#tt-mode-add").classList.toggle("active", workspace.textSubTool === "add");
  $("#tt-granularity-group").classList.toggle("hide", workspace.textSubTool !== "select");
  $$("#tt-granularity .seg-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.gran === workspace.granularity);
  });

  updateZoomUI();
}

async function refreshAllDocOverlays() {
  if (!workspace.active || workspace.format !== "pdf" || workspace.viewMode !== "document") return;
  closeActiveInlineEditor();
  syncViewAndToolButtons();
  refreshWorkspaceMeta();
  for (const pg of workspace.pages) {
    const shell = document.querySelector(`.doc-page-shell[data-page-id="${pg.id}"]`);
    if (!shell) continue;
    shell.classList.toggle("tool-add-text", workspace.toolMode === "edit-text" && workspace.textSubTool === "add");
    const editsLayer = shell.querySelector(".page-edits-layer");
    const interactLayer = shell.querySelector(".page-interact-layer");
    if (interactLayer) interactLayer.classList.toggle("hide", workspace.toolMode !== "edit-text");
    if (editsLayer) renderPageEditsVisualLayer(editsLayer, pg, workspace.zoom);
    if (interactLayer && workspace.toolMode === "edit-text") {
      await renderPageInteractiveLayer(interactLayer, editsLayer, pg, workspace.zoom);
    }
  }
  refreshSelectionUI();
}

async function renderWorkspace() {
  if (!workspace.active) return;
  closeActiveInlineEditor();
  closeInsertPopover();

  $("#pdf-grid-view").classList.add("hide");
  $("#pdf-doc-view").classList.add("hide");
  $("#nonpdf-view").classList.add("hide");

  if (workspace.format === "pdf") {
    syncViewAndToolButtons();
    refreshWorkspaceMeta();
    if (workspace.viewMode === "grid") {
      $("#pdf-grid-view").classList.remove("hide");
      await renderPdfGridView();
    } else {
      $("#pdf-doc-view").classList.remove("hide");
      await renderPdfDocumentView();
    }
  } else {
    $("#nonpdf-view").classList.remove("hide");
    $("#ws-download").disabled = false;
    renderNonPdfView();
  }
}

/* =========================================================
   PDF Grid View (Organize Pages + Drag & Drop + Inline +)
   ========================================================= */
async function renderPdfGridView() {
  const stage = $("#pdf-grid-view");
  stage.innerHTML = "";

  if (!workspace.pages.length) {
    stage.innerHTML = `
      <div class="ws-empty">
        <div class="drop-icon-wrap">${iconSvg("file-plus", 26)}</div>
        <h3>No pages in document</h3>
        <p>Insert a blank page, import a PDF or image, or click Undo to restore removed pages.</p>
        <div class="row" style="justify-content:center">
          <button class="btn-primary" id="empty-add-blank">${iconSvg("file-plus", 15)} Add Blank Page</button>
          <button class="btn-outline" id="empty-add-file">${iconSvg("upload", 15)} Import File</button>
        </div>
      </div>`;
    $("#empty-add-blank").onclick = () => { insertBlankPageAt(0); renderWorkspace(); updateHistoryButtons(); };
    $("#empty-add-file").onclick = () => { workspace.pendingInsertAt = 0; $("#ws-import-inp").click(); };
    return;
  }

  const flow = document.createElement("div");
  flow.className = "grid-flow";
  flow.style.setProperty("--card-w", `${workspace.gridThumbW}px`);

  // Leading + slot (before first page)
  flow.appendChild(createGridInsertSlot(0));

  for (let i = 0; i < workspace.pages.length; i++) {
    const pg = workspace.pages[i];
    const card = createGridPageCard(pg, i);
    flow.appendChild(card);
    // Inline + slot after every page (between adjacent pages & after last page)
    flow.appendChild(createGridInsertSlot(i + 1));
  }

  stage.appendChild(flow);

  // Render thumbnails asynchronously without blocking layout
  for (let i = 0; i < workspace.pages.length; i++) {
    const pg = workspace.pages[i];
    const canvas = flow.querySelector(`canvas[data-thumb-id="${pg.id}"]`);
    if (canvas) renderGridThumbnail(canvas, pg);
  }
}

function createGridInsertSlot(index) {
  const slot = document.createElement("div");
  slot.className = "grid-insert-slot";
  slot.dataset.insertAt = String(index);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "insert-plus-btn";
  btn.title = index === 0
    ? "Insert page or file before page 1"
    : index === workspace.pages.length
      ? "Insert page or file at end"
      : `Insert page or file between page ${index} and ${index + 1}`;
  btn.setAttribute("aria-label", btn.title);
  btn.innerHTML = iconSvg("plus", 15);
  btn.addEventListener("click", e => {
    e.stopPropagation();
    openInsertPopover(btn, index);
  });

  slot.appendChild(btn);
  return slot;
}

function createGridPageCard(pg, index) {
  const card = document.createElement("div");
  card.className = "page-card";
  if (workspace.activePageId === pg.id) card.classList.add("selected");
  card.draggable = true;
  card.dataset.pageId = pg.id;
  card.dataset.index = String(index);

  const edited = pageHasEdits(pg);
  card.innerHTML = `
    <div class="page-card-actions">
      <button type="button" class="card-act-btn card-act-open" title="Open & edit this page" aria-label="Open page">
        ${iconSvg("pen-line", 13)}
      </button>
      <button type="button" class="card-act-btn card-act-del" title="Remove page" aria-label="Remove page">
        ${iconSvg("trash-2", 13)}
      </button>
    </div>
    <div class="page-thumb-box">
      <div class="page-thumb-sheet" style="aspect-ratio:${(pg.widthPt / pg.heightPt).toFixed(3)}">
        <canvas class="page-thumb-canvas" data-thumb-id="${pg.id}"></canvas>
      </div>
    </div>
    <div class="page-card-foot">
      <span class="page-num-badge">${index + 1}</span>
      <span class="page-src-label" title="${esc(pg.sourceName)}">${esc(pg.sourceName)}</span>
      ${edited ? `<span class="page-edited-dot">Edited</span>` : ""}
    </div>`;

  // Click card to select; double-click or open button to jump into Document View at this page
  card.addEventListener("click", e => {
    if (e.target.closest("button")) return;
    workspace.activePageId = pg.id;
    $$(".page-card.selected").forEach(c => c.classList.remove("selected"));
    card.classList.add("selected");
    refreshWorkspaceMeta();
  });

  card.addEventListener("dblclick", e => {
    if (e.target.closest("button")) return;
    openPageInDocumentView(pg.id);
  });

  card.querySelector(".card-act-open").addEventListener("click", e => {
    e.stopPropagation();
    openPageInDocumentView(pg.id, true);
  });

  card.querySelector(".card-act-del").addEventListener("click", e => {
    e.stopPropagation();
    deletePageById(pg.id);
    updateHistoryButtons();
    renderWorkspace();
  });

  // Drag & drop reordering
  card.addEventListener("dragstart", e => {
    _wsDragPageId = pg.id;
    card.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", pg.id);
  });

  card.addEventListener("dragend", () => {
    _wsDragPageId = null;
    $$(".page-card").forEach(c => c.classList.remove("dragging", "drag-over-before", "drag-over-after"));
  });

  card.addEventListener("dragover", e => {
    if (!_wsDragPageId || _wsDragPageId === pg.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = card.getBoundingClientRect();
    const after = (e.clientX - rect.left) > rect.width / 2;
    card.classList.toggle("drag-over-after", after);
    card.classList.toggle("drag-over-before", !after);
  });

  card.addEventListener("dragleave", () => {
    card.classList.remove("drag-over-before", "drag-over-after");
  });

  card.addEventListener("drop", e => {
    if (!_wsDragPageId || _wsDragPageId === pg.id) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = card.getBoundingClientRect();
    const after = (e.clientX - rect.left) > rect.width / 2;
    const fromIdx = workspace.pages.findIndex(p => p.id === _wsDragPageId);
    let toIdx = workspace.pages.findIndex(p => p.id === pg.id);
    if (fromIdx === -1 || toIdx === -1) return;
    if (after && fromIdx > toIdx) toIdx += 1;
    if (!after && fromIdx < toIdx) toIdx -= 1;
    _wsDragPageId = null;
    if (movePage(fromIdx, clamp(toIdx, 0, workspace.pages.length - 1))) {
      updateHistoryButtons();
      renderWorkspace();
    }
  });

  return card;
}

async function renderGridThumbnail(canvas, pg) {
  const thumbScale = 0.45;
  const baseCanvas = await renderPageBaseCanvas(pg, thumbScale);
  canvas.width = baseCanvas.width;
  canvas.height = baseCanvas.height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(baseCanvas, 0, 0);

  // Draw preview of text edits & added text boxes onto thumbnail
  const edits = pg.textEdits || { patchedItems: [], addedBoxes: [] };
  for (const patch of (edits.patchedItems || [])) {
    if (patch.maskRect) {
      ctx.fillStyle = patch.bgColor || "#ffffff";
      ctx.fillRect(
        patch.maskRect.x * thumbScale,
        patch.maskRect.y * thumbScale,
        patch.maskRect.w * thumbScale,
        patch.maskRect.h * thumbScale
      );
    }
    if (patch.newText) {
      ctx.fillStyle = patch.color || "#111827";
      ctx.font = buildCssFont(patch.fontFamily, (patch.fontSize || 12) * thumbScale, patch.bold, patch.italic);
      ctx.fillText(patch.newText, patch.x * thumbScale, patch.baselineY * thumbScale);
    }
  }

  for (const box of (edits.addedBoxes || [])) {
    if (!box.text) continue;
    ctx.fillStyle = box.color || "#111827";
    const fs = (box.fontSize || 14) * thumbScale;
    ctx.font = buildCssFont(box.fontFamily, fs, box.bold, box.italic);
    const lines = String(box.text).split("\n");
    lines.forEach((line, idx) => {
      ctx.fillText(line, (box.x + 4) * thumbScale, (box.y + 4 + (box.fontSize || 14) * 0.88 + idx * (box.fontSize || 14) * 1.25) * thumbScale);
    });
  }

  if (pg.kind === "blank" && !pageHasEdits(pg)) {
    const parent = canvas.parentElement;
    if (parent && !parent.querySelector(".blank-thumb-label")) {
      const lbl = document.createElement("span");
      lbl.className = "blank-thumb-label";
      lbl.style.position = "absolute";
      lbl.textContent = "Blank";
      parent.appendChild(lbl);
    }
  }
}

async function openPageInDocumentView(pageId, enableEditText = false) {
  workspace.activePageId = pageId;
  workspace.viewMode = "document";
  if (enableEditText) workspace.toolMode = "edit-text";
  await renderWorkspace();
  const target = document.querySelector(`.doc-page-wrapper[data-page-id="${pageId}"]`);
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* =========================================================
   PDF Document View (Continuous Canvas + Edit Text Mode)
   ========================================================= */
async function renderPdfDocumentView() {
  const stage = $("#pdf-doc-view");
  stage.innerHTML = "";

  if (!workspace.pages.length) {
    stage.innerHTML = `
      <div class="ws-empty">
        <div class="drop-icon-wrap">${iconSvg("file-plus", 26)}</div>
        <h3>No pages in document</h3>
        <p>Add a blank page or import a file to continue editing.</p>
        <div class="row" style="justify-content:center">
          <button class="btn-primary" id="doc-empty-blank">${iconSvg("file-plus", 15)} Add Blank Page</button>
          <button class="btn-outline" id="doc-empty-file">${iconSvg("upload", 15)} Import File</button>
        </div>
      </div>`;
    $("#doc-empty-blank").onclick = () => { insertBlankPageAt(0); renderWorkspace(); updateHistoryButtons(); };
    $("#doc-empty-file").onclick = () => { workspace.pendingInsertAt = 0; $("#ws-import-inp").click(); };
    return;
  }

  stage.appendChild(createDocInsertDivider(0));

  for (let i = 0; i < workspace.pages.length; i++) {
    const pg = workspace.pages[i];
    const wrapper = createDocPageWrapper(pg, i);
    stage.appendChild(wrapper);
    stage.appendChild(createDocInsertDivider(i + 1));
  }

  // Render high-DPI canvases and interactive overlays sequentially
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  for (let i = 0; i < workspace.pages.length; i++) {
    const pg = workspace.pages[i];
    const shell = stage.querySelector(`.doc-page-shell[data-page-id="${pg.id}"]`);
    if (!shell) continue;

    const canvas = shell.querySelector(".doc-page-canvas");
    const renderScale = workspace.zoom * dpr;
    const baseCanvas = await renderPageBaseCanvas(pg, renderScale);
    canvas.width = baseCanvas.width;
    canvas.height = baseCanvas.height;
    canvas.getContext("2d").drawImage(baseCanvas, 0, 0);

    const editsLayer = shell.querySelector(".page-edits-layer");
    const interactLayer = shell.querySelector(".page-interact-layer");
    renderPageEditsVisualLayer(editsLayer, pg, workspace.zoom);
    await renderPageInteractiveLayer(interactLayer, editsLayer, pg, workspace.zoom);
  }
}

function createDocInsertDivider(index) {
  const div = document.createElement("div");
  div.className = "doc-insert-divider";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "doc-insert-pill";
  btn.innerHTML = `${iconSvg("plus", 12)} Insert here`;
  btn.addEventListener("click", e => {
    e.stopPropagation();
    openInsertPopover(btn, index);
  });
  div.appendChild(btn);
  return div;
}

function createDocPageWrapper(pg, index) {
  const wrap = document.createElement("div");
  wrap.className = "doc-page-wrapper";
  wrap.dataset.pageId = pg.id;

  const wPx = Math.round(pg.widthPt * workspace.zoom);
  const hPx = Math.round(pg.heightPt * workspace.zoom);

  const header = document.createElement("div");
  header.className = "doc-page-header";
  header.style.maxWidth = `${wPx}px`;
  header.innerHTML = `
    <div class="doc-page-header-left">
      <span class="page-num-badge">${index + 1}</span>
      <span>${esc(pg.sourceName)}</span>
      ${pageHasEdits(pg) ? `<span class="page-edited-dot">Edited</span>` : ""}
    </div>
    <div class="row">
      <button type="button" class="btn-danger-ghost btn-xs doc-del-page" title="Remove page ${index + 1}">
        ${iconSvg("trash-2", 13)} Remove
      </button>
    </div>`;

  header.querySelector(".doc-del-page").addEventListener("click", () => {
    deletePageById(pg.id);
    updateHistoryButtons();
    renderWorkspace();
  });

  const shell = document.createElement("div");
  shell.className = "doc-page-shell";
  if (workspace.toolMode === "edit-text" && workspace.textSubTool === "add") {
    shell.classList.add("tool-add-text");
  }
  shell.dataset.pageId = pg.id;
  shell.style.width = `${wPx}px`;
  shell.style.height = `${hPx}px`;

  const canvas = document.createElement("canvas");
  canvas.className = "doc-page-canvas";

  const editsLayer = document.createElement("div");
  editsLayer.className = "page-edits-layer";

  const interactLayer = document.createElement("div");
  interactLayer.className = "page-interact-layer";
  if (workspace.toolMode !== "edit-text") interactLayer.classList.add("hide");

  shell.appendChild(canvas);
  shell.appendChild(editsLayer);
  shell.appendChild(interactLayer);

  shell.addEventListener("mousedown", () => {
    workspace.activePageId = pg.id;
    refreshWorkspaceMeta();
  });

  wrap.appendChild(header);
  wrap.appendChild(shell);
  return wrap;
}

/* =========================================================
   Insert Popover (+ Button & Add Button Menu)
   ========================================================= */
function openInsertPopover(anchorEl, index) {
  const pop = $("#insert-popover");
  workspace.pendingInsertAt = index;
  $("#ins-pos-label").textContent = String(index + 1);
  pop.classList.remove("hide");

  const r = anchorEl.getBoundingClientRect();
  const pw = 244;
  const ph = 152;
  let left = r.left + r.width / 2 - pw / 2;
  let top = r.bottom + 8;
  left = clamp(left, 10, window.innerWidth - pw - 10);
  if (top + ph > window.innerHeight - 10) top = Math.max(10, r.top - ph - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  $$(".insert-plus-btn.active").forEach(b => b.classList.remove("active"));
  if (anchorEl.classList.contains("insert-plus-btn")) anchorEl.classList.add("active");
}

function closeInsertPopover() {
  const pop = $("#insert-popover");
  if (pop) pop.classList.add("hide");
  $$(".insert-plus-btn.active").forEach(b => b.classList.remove("active"));
}

/* =========================================================
   Non-PDF Workspace Preview & Editor (TXT, CSV, XLSX, DOCX, ZIP)
   ========================================================= */
function renderNonPdfView() {
  const stage = $("#nonpdf-view");
  const np = workspace.nonPdf;
  if (!np) return;

  if (np.format === "txt" || np.format === "csv") {
    const isCsv = np.format === "csv";
    const mode = np.csvPreviewMode || "edit";
    const linesCount = (np.textContent || "").split("\n").length;

    stage.innerHTML = `
      <div class="studio-sheet">
        <div class="studio-sheet-head">
          <div class="studio-sheet-title">
            <span class="chip ${isCsv ? "chip-xls" : "chip-txt"}">${np.format.toUpperCase()}</span>
            <span>Merged ${isCsv ? "CSV Table" : "Text Document"}</span>
            <span class="sub">· ${linesCount} lines · ${fmtSize(new Blob([np.textContent || ""]).size)}</span>
          </div>
          ${isCsv ? `
            <div class="segmented segmented-sm">
              <button class="seg-btn ${mode === "edit" ? "active" : ""}" id="csv-mode-edit">Edit Raw CSV</button>
              <button class="seg-btn ${mode === "table" ? "active" : ""}" id="csv-mode-table">Table Preview</button>
            </div>` : `<span class="sub">Edit merged text below before downloading</span>`}
        </div>
        <div id="nonpdf-body"></div>
      </div>`;

    const body = $("#nonpdf-body");
    if (isCsv && mode === "table") {
      const wb = XLSX.read(np.textContent || "", { type: "string" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
      body.innerHTML = renderTableHtml(rows);
    } else {
      const ta = document.createElement("textarea");
      ta.className = "studio-text-editor";
      ta.value = np.textContent || "";
      ta.addEventListener("input", () => {
        pushHistory("nonpdf_text");
        np.textContent = ta.value;
        updateHistoryButtons();
      });
      body.appendChild(ta);
    }

    if (isCsv) {
      $("#csv-mode-edit").onclick = () => { np.csvPreviewMode = "edit"; renderNonPdfView(); };
      $("#csv-mode-table").onclick = () => { np.csvPreviewMode = "table"; renderNonPdfView(); };
    }
    return;
  }

  if (np.format === "xlsx") {
    const sheets = np.sheets || [];
    const active = clamp(np.activeSheet || 0, 0, Math.max(0, sheets.length - 1));
    const cur = sheets[active];

    stage.innerHTML = `
      <div class="studio-sheet">
        <div class="studio-sheet-head">
          <div class="studio-sheet-title">
            <span class="chip chip-xls">XLSX</span>
            <span>Merged Excel Workbook</span>
            <span class="sub">· ${sheets.length} worksheet(s) · ${esc(np.info || "")}</span>
          </div>
          <span class="sub">Inspect sheets below, then click Download / Export</span>
        </div>
        <div class="sheet-tabs" id="xlsx-tabs">
          ${sheets.map((s, idx) => `<button class="sheet-tab ${idx === active ? "active" : ""}" data-sheet-idx="${idx}">${esc(s.name)}</button>`).join("")}
        </div>
        <div id="xlsx-body">${cur ? renderTableHtml(cur.rows) : `<div class="empty-queue">Empty sheet</div>`}</div>
      </div>`;

    $("#xlsx-tabs").addEventListener("click", e => {
      const btn = e.target.closest("[data-sheet-idx]");
      if (!btn) return;
      np.activeSheet = Number(btn.dataset.sheetIdx);
      renderNonPdfView();
    });
    return;
  }

  if (np.format === "docx") {
    const blocks = np.docxBlocks || [];
    stage.innerHTML = `
      <div class="studio-sheet">
        <div class="studio-sheet-head">
          <div class="studio-sheet-title">
            <span class="chip chip-doc">DOCX</span>
            <span>Merged Word Document Preview</span>
            <span class="sub">· ${esc(np.info || "")}</span>
          </div>
          <span class="sub">${fmtSize(np.blob.size)}</span>
        </div>
        <div class="docx-preview-body">
          ${blocks.length
            ? blocks.map(b => b.type === "break"
              ? `<hr class="docx-break">`
              : `<p class="docx-para">${esc(b.text)}</p>`).join("")
            : `<p class="sub">No readable paragraph text extracted; package verified and ready for download.</p>`}
        </div>
      </div>`;
    return;
  }

  if (np.format === "zip") {
    const entries = np.zipEntries || [];
    stage.innerHTML = `
      <div class="studio-sheet">
        <div class="studio-sheet-head">
          <div class="studio-sheet-title">
            <span class="chip chip-zip">ZIP</span>
            <span>Archive Package Manifest</span>
            <span class="sub">· ${entries.length} entries · ${fmtSize(np.blob.size)}</span>
          </div>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th>#</th><th>Archive Filename</th><th>Original Size</th></tr></thead>
            <tbody>
              ${entries.map((en, i) => `<tr><td>${i + 1}</td><td>${esc(en.name)}</td><td>${fmtSize(en.size)}</td></tr>`).join("")}
            </tbody>
          </table>
        </div>
      </div>`;
  }
}

function renderTableHtml(rows) {
  if (!rows || !rows.length) {
    return `<div class="empty-queue">No rows in worksheet.</div>`;
  }
  const maxRows = Math.min(rows.length, 300);
  const maxCols = Math.max(...rows.slice(0, maxRows).map(r => r.length), 1);
  const header = rows[0] || [];
  const bodyRows = rows.slice(1, maxRows);

  return `
    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>${Array.from({ length: maxCols }, (_, c) => `<th>${esc(header[c] ?? `Col ${c + 1}`)}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${bodyRows.map(r => `<tr>${Array.from({ length: maxCols }, (_, c) => `<td title="${esc(r[c] ?? "")}">${esc(r[c] ?? "")}</td>`).join("")}</tr>`).join("")}
        </tbody>
      </table>
      ${rows.length > maxRows ? `<div class="sub" style="padding:10px 14px">Showing first ${maxRows} of ${rows.length} rows. Full workbook is preserved in download.</div>` : ""}
    </div>`;
}
