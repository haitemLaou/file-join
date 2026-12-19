/* workspace-ui.js – 4-Zone Adobe Acrobat Studio Shell, Left Tool Panels, Document View & Grid Organizer */

let _wsDragPageId = null;

function enterWorkspace(format, filename) {
  workspace.active = true;
  workspace.format = format;
  workspace.filename = filename;
  workspace.toolMode = "view";
  workspace.activeTool = "hand";
  workspace.activeTopTab = "all";
  workspace.leftPanelOpen = true;
  workspace.rightDrawer = null;
  workspace.textSubTool = "select";
  workspace.selectedItem = null;
  workspace.history = [];
  workspace.future = [];
  workspace.pages = workspace.pages.map(ensurePageModel);

  document.body.classList.add("workspace-active");
  $("#staging-view").classList.add("hide");
  $("#stage-status").classList.add("hide");
  $("#workspace-view").classList.remove("hide");

  $$(".ws-only").forEach(el => el.classList.remove("hide"));
  $("#ws-fn").value = filename;

  const isPdf = format === "pdf";
  $$(".ws-pdf-only").forEach(el => el.classList.toggle("hide", !isPdf));

  if (isPdf) {
    workspace.viewMode = "document";
    workspace.activePageId = workspace.pages[0]?.id || null;
    renderLeftPanel();
    syncQuickToolsUI();
    renderRightDrawer();
  }

  updateHistoryButtons();
  renderWorkspace();
}

function exitWorkspaceToStaging() {
  closeActiveInlineEditor();
  closeOpenCommentPopover();
  closeInsertPopover();
  closeStudioModal();
  if (typeof closePasteChoiceModal === "function") closePasteChoiceModal();
  if (workspace.viewSettings.readMode) toggleReadMode(false);
  resetWorkspaceState();

  document.body.classList.remove("workspace-active");
  $("#workspace-view").classList.add("hide");
  $$(".ws-only").forEach(el => el.classList.add("hide"));
  $("#staging-view").classList.remove("hide");
  $("#stage-status").classList.remove("hide");
}

async function requestExitWorkspaceToStaging() {
  if (typeof isWorkspaceDirty === "function" ? isWorkspaceDirty() : workspace.history.length > 0) {
    const ok = await showConfirmDialog({
      title: "Return to files?",
      message: "Return to files? Unsaved workspace edits will be lost.",
      confirmText: "Return to Files",
      cancelText: "Cancel",
      variant: "warning",
      icon: "alert-triangle"
    });
    if (!ok) return false;
  }
  exitWorkspaceToStaging();
  return true;
}

function showWorkspaceUndoToast(message, customUndoFn = null) {
  toast(message, "ok", 5000, {
    label: "Undo",
    onClick: async () => {
      if (typeof customUndoFn === "function") {
        await customUndoFn();
        return;
      }
      if (undoWorkspace()) {
        if (workspace.format === "pdf") renderLeftPanel();
        await renderWorkspace();
        toast("Restored deleted item", "ok", 2200);
      }
    }
  });
}

async function requestDeletePageById(pageId) {
  if (workspace.pages.length <= 1) {
    toast("Cannot delete the only remaining page", "err");
    return false;
  }
  const idx = workspace.pages.findIndex(p => p.id === pageId);
  if (idx === -1) return false;
  const pageNum = idx + 1;
  const pg = workspace.pages[idx];
  const hasEdits = pageHasEdits(pg);
  const confirmed = await showConfirmDialog({
    title: `Delete Page ${pageNum}?`,
    message: hasEdits
      ? `Page ${pageNum} and all edits on it will be removed. You can still restore it with Undo (Ctrl+Z).`
      : `Page ${pageNum} will be removed from this document. You can still restore it with Undo (Ctrl+Z).`,
    confirmText: "Delete",
    cancelText: "Cancel",
    variant: "danger",
    icon: "trash-2"
  });
  if (!confirmed) return false;
  if (workspace.pages.length <= 1) {
    toast("Cannot delete the only remaining page", "err");
    return false;
  }
  if (deletePageById(pageId)) {
    updateHistoryButtons();
    if (workspace.format === "pdf" && workspace.activeTopTab === "edit") renderLeftPanel();
    await renderWorkspace();
    showWorkspaceUndoToast(`Page ${pageNum} deleted`);
    return true;
  }
  return false;
}

async function requestDeleteSelectedPages(pageIds) {
  const existingSet = new Set(workspace.pages.map(p => p.id));
  const validIds = [...new Set(pageIds || [])].filter(id => existingSet.has(id));
  if (!validIds.length) return false;
  if (validIds.length === 1) {
    return requestDeletePageById(validIds[0]);
  }
  if (workspace.pages.length <= 1) {
    toast("Cannot delete the only remaining page", "err");
    return false;
  }
  if (workspace.pages.length - validIds.length < 1) {
    toast("Cannot delete all pages — at least 1 page must remain", "err");
    return false;
  }
  const count = validIds.length;
  const confirmed = await showConfirmDialog({
    title: `Delete ${count} selected pages?`,
    message: `${count} selected pages and all edits on them will be removed. You can still restore them with Undo (Ctrl+Z).`,
    confirmText: "Delete",
    cancelText: "Cancel",
    variant: "danger",
    icon: "trash-2"
  });
  if (!confirmed) return false;
  if (workspace.pages.length - validIds.length < 1) {
    toast("Cannot delete all pages — at least 1 page must remain", "err");
    return false;
  }
  if (deleteSelectedPages(validIds)) {
    updateHistoryButtons();
    if (workspace.format === "pdf" && workspace.activeTopTab === "edit") renderLeftPanel();
    await renderWorkspace();
    showWorkspaceUndoToast(`${count} pages deleted`);
    return true;
  }
  return false;
}

function refreshWorkspaceMeta() {
  if (!workspace.active) return;
  if (workspace.format === "pdf") {
    const n = workspace.pages.length;
    const editedCount = workspace.pages.filter(pageHasEdits).length;
    const meta = `${n} page${n === 1 ? "" : "s"}${editedCount ? ` · ${editedCount} edited` : ""}`;
    const metaEl = $("#ws-doc-meta");
    if (metaEl) metaEl.textContent = meta;

    const dlBtn = $("#ws-download");
    if (dlBtn) dlBtn.disabled = n === 0;

    const activeIdx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
    const pageInp = $("#rail-page-input");
    const pageTot = $("#rail-page-total");
    if (pageInp) pageInp.value = n ? String(activeIdx + 1) : "0";
    if (pageTot) pageTot.textContent = `/ ${n}`;

    const prevBtn = $("#rail-prev-page");
    const nextBtn = $("#rail-next-page");
    if (prevBtn) prevBtn.disabled = activeIdx <= 0;
    if (nextBtn) nextBtn.disabled = activeIdx >= n - 1;

    const revBtn = $("#ws-reverse");
    if (revBtn) revBtn.disabled = n < 2;

    const edDelBtn = $("#ed-delete");
    if (edDelBtn) {
      const onlyOne = n <= 1;
      edDelBtn.disabled = onlyOne;
      edDelBtn.title = onlyOne ? "Cannot delete the only remaining page" : "Delete active page";
    }

    syncReadModeLabel();
    updateCommentsRailBadge();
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

/* =========================================================
   Top Mode Tabs & Left Collapsible Panel (Zone 2)
   ========================================================= */
function setTopStudioTab(tabName) {
  workspace.activeTopTab = tabName;
  workspace.leftPanelOpen = true;
  if (workspace.viewMode === "grid") {
    workspace.viewMode = "document";
  }
  if (tabName === "esign" && workspace.activeTool === "hand") {
    workspace.activeTool = "esign";
  } else if (tabName !== "esign" && workspace.activeTool === "esign") {
    workspace.activeTool = "hand";
    workspace.pendingSignatureStamp = null;
  }
  renderLeftPanel();
  syncQuickToolsUI();
  renderWorkspace();
}

function setLeftPanelOpen(isOpen) {
  workspace.leftPanelOpen = isOpen;
  syncStudioChrome();
}

function syncStudioChrome() {
  const isPdf = workspace.format === "pdf";
  const isGrid = workspace.viewMode === "grid";

  $$(".studio-tab").forEach(btn => {
    const active = !isGrid && btn.dataset.studioTab === workspace.activeTopTab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  const gridDoneBtn = $("#ws-grid-done-btn");
  if (gridDoneBtn) gridDoneBtn.classList.toggle("hide", !isPdf || !isGrid);

  const leftPanel = $("#left-tool-panel");
  const reopenBtn = $("#left-panel-reopen");
  const pill = $("#quick-tools-pill");
  const rail = $("#right-utility-rail");

  if (isPdf && !isGrid) {
    if (leftPanel) leftPanel.classList.toggle("collapsed", !workspace.leftPanelOpen);
    if (reopenBtn) reopenBtn.classList.toggle("hide", workspace.leftPanelOpen);
    if (pill) pill.classList.remove("hide");
    if (rail) rail.classList.remove("hide");
  } else {
    if (leftPanel) leftPanel.classList.add("collapsed");
    if (reopenBtn) reopenBtn.classList.add("hide");
    if (pill) pill.classList.add("hide");
    if (rail) rail.classList.add("hide");
  }
}

function renderLeftPanel() {
  const titleEl = $("#left-panel-title");
  const bodyEl = $("#left-panel-body");
  if (!titleEl || !bodyEl) return;

  const titles = {
    all: "All tools",
    edit: "Edit",
    convert: "Convert",
    esign: "E-Sign"
  };
  titleEl.textContent = titles[workspace.activeTopTab] || "Tools";

  if (workspace.activeTopTab === "all") {
    bodyEl.innerHTML = renderAllToolsLeftPanelHtml();
    wireAllToolsLeftPanelEvents();
  } else if (workspace.activeTopTab === "edit") {
    bodyEl.innerHTML = renderEditLeftPanelHtml();
    wireEditLeftPanelEvents();
  } else if (workspace.activeTopTab === "convert") {
    bodyEl.innerHTML = renderConvertLeftPanelHtml();
    wireConvertLeftPanelEvents();
  } else if (workspace.activeTopTab === "esign") {
    bodyEl.innerHTML = renderEsignLeftPanelHtml();
    wireEsignLeftPanelEvents();
  }
  hydrateIcons();
  syncStudioChrome();
}

function renderAllToolsLeftPanelHtml() {
  const items = [
    { id: "at-edit", icon: "pen-line", title: "Edit a PDF", sub: "Edit text, add images, links &amp; watermarks" },
    { id: "at-convert", icon: "file-spreadsheet", title: "Export / Convert PDF", sub: "Word, Excel, PNG/JPG, HTML, TXT, RTF" },
    { id: "at-combine", icon: "layers", title: "Combine files", sub: "Append pages or return to file queue" },
    { id: "at-organize", icon: "layout-grid", title: "Organize pages", sub: "Reorder, reverse, insert &amp; delete pages" },
    { id: "at-esign", icon: "stamp", title: "Fill &amp; E-Sign", sub: "Signatures, initials, symbols &amp; form fields" },
    { id: "at-redact", icon: "eye-off", title: "Redact a PDF", sub: "Permanently black out sensitive areas" },
    { id: "at-compress", icon: "minimize-2", title: "Compress a PDF", sub: "Reduce PDF size with quality presets" },
    { id: "at-protect", icon: "shield", title: "Protect / Watermark", sub: "Watermarks, flatten lock &amp; metadata" }
  ];
  return `
    <div class="lp-section-label">PDF Studio Tools</div>
    <div class="lp-list">
      ${items.map(it => `
        <button type="button" class="lp-item-btn" id="${it.id}">
          <span class="lp-item-ico">${iconSvg(it.icon, 16)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">${it.title}</span>
            <span class="lp-item-sub">${it.sub}</span>
          </span>
        </button>
      `).join("")}
    </div>
  `;
}

function wireAllToolsLeftPanelEvents() {
  $("#at-edit").onclick = () => {
    workspace.activeTopTab = "edit";
    workspace.leftPanelOpen = true;
    switchToEditTextTool();
  };
  $("#at-convert").onclick = () => setTopStudioTab("convert");
  $("#at-combine").onclick = () => openCombineFilesModal();
  $("#at-organize").onclick = () => openGridOrganizerView();
  $("#at-esign").onclick = () => {
    workspace.activeTopTab = "esign";
    workspace.leftPanelOpen = true;
    setActiveStudioTool("esign");
  };
  $("#at-redact").onclick = () => setActiveStudioTool("redact");
  $("#at-compress").onclick = () => openCompressModal();
  $("#at-protect").onclick = () => openProtectModal();
}

function renderEditLeftPanelHtml() {
  const t = workspace.activeTool;
  const hasPages = workspace.pages.length > 0;
  const canDeletePage = workspace.pages.length > 1;
  return `
    <div>
      <div class="lp-section-label">Active Page</div>
      <div class="edit-quick-row">
        <button type="button" class="edit-quick-btn" id="ed-rotate" ${!hasPages ? "disabled" : ""} title="Rotate active page 90° CW">
          ${iconSvg("rotate-cw", 15)}<span>Rotate</span>
        </button>
        <button type="button" class="edit-quick-btn ${t === "crop" ? "active" : ""}" id="ed-crop" ${!hasPages ? "disabled" : ""} title="Crop active page">
          ${iconSvg("crop", 15)}<span>Crop</span>
        </button>
        <button type="button" class="edit-quick-btn" id="ed-delete" ${!canDeletePage ? "disabled" : ""} title="${canDeletePage ? "Delete active page" : "Cannot delete the only remaining page"}">
          ${iconSvg("trash-2", 15)}<span>Delete</span>
        </button>
        <button type="button" class="edit-quick-btn" id="ed-extract" ${!hasPages ? "disabled" : ""} title="Extract pages as standalone PDF">
          ${iconSvg("scissors", 15)}<span>Extract</span>
        </button>
      </div>
      <button type="button" class="btn-outline lp-full-btn" id="ed-organize" style="margin-top:8px">
        ${iconSvg("layout-grid", 15)}
        <span>Organize pages</span>
      </button>
    </div>

    <div>
      <div class="lp-section-label">Add Content</div>
      <div class="lp-list">
        <button type="button" class="lp-item-btn ${t === "edit-text" ? "active" : ""}" id="ed-text">
          <span class="lp-item-ico">${iconSvg("type", 15)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">Text</span>
            <span class="lp-item-sub">Edit dotted text blocks or click empty space</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn" id="ed-image">
          <span class="lp-item-ico">${iconSvg("image", 15)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">Image</span>
            <span class="lp-item-sub">Insert, move, resize &amp; rotate PNG/JPG</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn" id="ed-hf">
          <span class="lp-item-ico">${iconSvg("heading", 15)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">Header and Footer</span>
            <span class="lp-item-sub">Page numbers, dates &amp; custom margins</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn" id="ed-wm">
          <span class="lp-item-ico">${iconSvg("droplet", 15)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">Watermark</span>
            <span class="lp-item-sub">Text or image overlay across pages</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn ${t === "link" ? "active" : ""}" id="ed-link">
          <span class="lp-item-ico">${iconSvg("link", 15)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">Link</span>
            <span class="lp-item-sub">Clickable external URL or page jump</span>
          </span>
        </button>
      </div>
    </div>

    <div>
      <div class="lp-section-label">Other Options</div>
      <div class="lp-list">
        <button type="button" class="lp-item-btn" id="ed-combine">
          <span class="lp-item-ico">${iconSvg("layers", 15)}</span>
          <span class="lp-item-text"><span class="lp-item-title">Combine files</span></span>
        </button>
        <button type="button" class="lp-item-btn ${t === "redact" ? "active" : ""}" id="ed-redact">
          <span class="lp-item-ico">${iconSvg("eye-off", 15)}</span>
          <span class="lp-item-text"><span class="lp-item-title">Redact a PDF</span></span>
        </button>
        <button type="button" class="lp-item-btn ${t === "form-field" ? "active" : ""}" id="ed-formfield">
          <span class="lp-item-ico">${iconSvg("form-input", 15)}</span>
          <span class="lp-item-text"><span class="lp-item-title">Fillable Text Fields</span></span>
        </button>
      </div>
    </div>
  `;
}

function wireEditLeftPanelEvents() {
  $("#ed-rotate").onclick = () => rotateActiveWorkspacePage(90);
  $("#ed-crop").onclick = () => startCropActivePage();
  $("#ed-delete").onclick = () => {
    const pg = getPageById(workspace.activePageId) || workspace.pages[0];
    if (pg) requestDeletePageById(pg.id);
  };
  $("#ed-extract").onclick = () => openExtractPagesModal();
  $("#ed-organize").onclick = () => openGridOrganizerView();
  $("#ed-text").onclick = () => switchToEditTextTool();
  $("#ed-image").onclick = () => triggerInsertImageAnnotation();
  $("#ed-hf").onclick = () => openHeaderFooterModal();
  $("#ed-wm").onclick = () => openWatermarkModal();
  $("#ed-link").onclick = () => setActiveStudioTool(workspace.activeTool === "link" ? "hand" : "link");
  $("#ed-combine").onclick = () => openCombineFilesModal();
  $("#ed-redact").onclick = () => setActiveStudioTool(workspace.activeTool === "redact" ? "hand" : "redact");
  $("#ed-formfield").onclick = () => setActiveStudioTool(workspace.activeTool === "form-field" ? "hand" : "form-field");
}

/* =========================================================
   Tool Activation, Quick-Tools Pill & Contextual Sub-bar
   ========================================================= */
function switchToEditTextTool() {
  workspace.activeTool = workspace.activeTool === "edit-text" ? "hand" : "edit-text";
  workspace.toolMode = workspace.activeTool === "edit-text" ? "edit-text" : "view";
  workspace.textSubTool = "select";
  if (workspace.viewMode !== "document") {
    workspace.viewMode = "document";
    renderLeftPanel();
    syncQuickToolsUI();
    renderWorkspace();
  } else {
    renderLeftPanel();
    syncQuickToolsUI();
    refreshAllDocOverlays();
  }
}

async function setActiveStudioTool(tool) {
  if (tool === "insert-image") {
    triggerInsertImageAnnotation();
    return;
  }
  if (tool === "esign-quick") {
    workspace.activeTopTab = "esign";
    workspace.leftPanelOpen = true;
    workspace.activeTool = "esign";
    if (workspace.viewMode !== "document") workspace.viewMode = "document";
    renderLeftPanel();
    syncQuickToolsUI();
    await renderWorkspace();
    return;
  }

  if (workspace.activeTool === "crop" && tool !== "crop") {
    _cropDraft = null;
  }

  workspace.activeTool = tool;
  workspace.toolMode = (tool === "edit-text" || tool === "add-text") ? "edit-text" : "view";
  workspace.textSubTool = tool === "add-text" ? "add" : "select";
  closeActiveInlineEditor();
  closeOpenCommentPopover();

  if (workspace.viewMode !== "document") {
    workspace.viewMode = "document";
    renderLeftPanel();
    syncQuickToolsUI();
    await renderWorkspace();
  } else {
    renderLeftPanel();
    syncQuickToolsUI();
    await refreshAllDocOverlays();
  }
}

function syncQuickToolsUI() {
  const t = workspace.activeTool;
  $$(".qtool-btn[data-qtool]").forEach(btn => {
    const qt = btn.dataset.qtool;
    const isAct = (qt === t) ||
      (qt === "add-text" && (t === "add-text" || t === "edit-text")) ||
      (qt === "esign-quick" && t === "esign");
    btn.classList.toggle("active", isAct);
  });

  const dot = $("#pill-color-dot");
  if (dot) {
    const isHl = t === "markup" && workspace.markupType === "highlight";
    dot.style.background = isHl ? workspace.highlightColor : workspace.activeColor;
  }

  renderCanvasToolSubbar();
}

function renderCanvasToolSubbar() {
  const bar = $("#canvas-tool-subbar");
  if (!bar) return;
  const t = workspace.activeTool;
  if (workspace.viewMode !== "document" || t === "hand") {
    bar.classList.add("hide");
    bar.innerHTML = "";
    return;
  }

  bar.classList.remove("hide");
  if (t === "edit-text") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Edit Text</span>
      <div class="segmented segmented-xs" id="sub-gran-seg">
        <button type="button" class="seg-btn ${workspace.granularity === "line" ? "active" : ""}" data-gran="line">Line</button>
        <button type="button" class="seg-btn ${workspace.granularity === "word" ? "active" : ""}" data-gran="word">Word</button>
        <button type="button" class="seg-btn ${workspace.granularity === "char" ? "active" : ""}" data-gran="char">Letter</button>
      </div>
      <span class="subbar-hint">Click dotted text to edit, or empty space to add text</span>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
    $("#sub-gran-seg").onclick = e => {
      const b = e.target.closest("[data-gran]");
      if (!b) return;
      workspace.granularity = b.dataset.gran;
      renderCanvasToolSubbar();
      refreshAllDocOverlays();
    };
  } else if (t === "add-text") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Add Text</span>
      <span class="subbar-hint">Click anywhere on a page to place a text box</span>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
  } else if (t === "markup") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Markup</span>
      <div class="segmented segmented-xs" id="sub-mk-seg">
        <button type="button" class="seg-btn ${workspace.markupType === "highlight" ? "active" : ""}" data-mk="highlight">Highlight</button>
        <button type="button" class="seg-btn ${workspace.markupType === "underline" ? "active" : ""}" data-mk="underline">Underline</button>
        <button type="button" class="seg-btn ${workspace.markupType === "strikethrough" ? "active" : ""}" data-mk="strikethrough">Strike</button>
      </div>
      <span class="subbar-hint">Drag across text or page</span>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
    $("#sub-mk-seg").onclick = e => {
      const b = e.target.closest("[data-mk]");
      if (!b) return;
      workspace.markupType = b.dataset.mk;
      syncQuickToolsUI();
    };
  } else if (t === "ink") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Ink Pen</span>
      <div class="segmented segmented-xs" id="sub-ink-w">
        ${[1.5, 3, 5, 8].map(w => `<button type="button" class="seg-btn ${workspace.inkWidth === w ? "active" : ""}" data-iw="${w}">${w}px</button>`).join("")}
      </div>
      <button type="button" class="btn-outline btn-xs" id="sub-ink-undo">Undo Stroke</button>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
    $("#sub-ink-w").onclick = e => {
      const b = e.target.closest("[data-iw]");
      if (!b) return;
      workspace.inkWidth = Number(b.dataset.iw);
      renderCanvasToolSubbar();
    };
    $("#sub-ink-undo").onclick = () => {
      if (undoWorkspace()) renderWorkspace();
    };
  } else if (t === "comment") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Add Comment</span>
      <span class="subbar-hint">Click anywhere on a page to pin a comment</span>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
  } else if (t === "redact") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Redact</span>
      <span class="subbar-hint">Drag rectangles over sensitive areas (opaque black on export)</span>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
  } else if (t === "link") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Add Link</span>
      <span class="subbar-hint">Drag a rectangle to link to a URL or page number</span>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
  } else if (t === "form-field") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Fillable Text Field</span>
      <span class="subbar-hint">Click or drag to place an AcroForm text input</span>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
  } else if (t === "esign") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Fill &amp; E-Sign</span>
      <span class="subbar-hint">${workspace.pendingSignatureStamp ? "Click page to place signature" : "Click blue form fields or stamp selected symbol"}</span>
      <button type="button" class="btn-primary-soft btn-xs" id="sub-done-btn">${iconSvg("check", 12)} Done</button>
    `;
  } else if (t === "crop") {
    bar.innerHTML = `
      <span class="subbar-pill-label">Crop Page</span>
      <button type="button" class="btn-blue btn-xs" id="sub-crop-apply">${iconSvg("check", 12)} Apply Crop</button>
      <button type="button" class="btn-outline btn-xs" id="sub-crop-reset">Reset</button>
      <button type="button" class="btn-ghost btn-xs" id="sub-crop-cancel">Cancel</button>
    `;
    $("#sub-crop-apply").onclick = applyActiveCrop;
    $("#sub-crop-reset").onclick = resetActiveCrop;
    $("#sub-crop-cancel").onclick = cancelActiveCrop;
  }

  const doneBtn = $("#sub-done-btn");
  if (doneBtn) {
    doneBtn.onclick = () => {
      workspace.pendingSignatureStamp = null;
      setActiveStudioTool("hand");
    };
  }
}

async function rotateActiveWorkspacePage(deltaDeg = 90) {
  const pg = getPageById(workspace.activePageId) || workspace.pages[0];
  if (!pg) return;
  if (rotatePageById(pg.id, deltaDeg)) {
    updateHistoryButtons();
    await renderWorkspace();
  }
}

/* =========================================================
   Main Workspace Rendering Coordinator
   ========================================================= */
async function refreshAllDocOverlays() {
  if (!workspace.active || workspace.format !== "pdf" || workspace.viewMode !== "document") return;
  closeActiveInlineEditor();
  syncStudioChrome();
  syncQuickToolsUI();
  refreshWorkspaceMeta();
  for (const pg of workspace.pages) {
    const shell = document.querySelector(`.doc-page-shell[data-page-id="${pg.id}"]`);
    if (!shell) continue;
    shell.classList.toggle("tool-crosshair", ["add-text", "markup", "ink", "redact", "link", "form-field", "esign"].includes(workspace.activeTool));
    await refreshDocumentPageOverlays(pg);
  }
}

async function renderWorkspace() {
  if (!workspace.active) return;
  closeActiveInlineEditor();
  closeOpenCommentPopover();
  closeInsertPopover();

  $("#pdf-grid-view").classList.add("hide");
  $("#pdf-doc-view").classList.add("hide");
  $("#nonpdf-view").classList.add("hide");

  if (workspace.format === "pdf") {
    syncStudioChrome();
    syncQuickToolsUI();
    updateZoomUI();
    refreshWorkspaceMeta();
    if (workspace.viewMode === "grid") {
      $("#pdf-grid-view").classList.remove("hide");
      await renderPdfGridView();
    } else {
      $("#pdf-doc-view").classList.remove("hide");
      await renderPdfDocumentView();
    }
    renderRightDrawer();
  } else {
    $("#nonpdf-view").classList.remove("hide");
    $("#ws-download").disabled = false;
    renderNonPdfView();
  }
}

/* =========================================================
   Full-Screen Grid Organizer (Organize Pages + Drag & Drop + Inline +)
   ========================================================= */
async function openGridOrganizerView() {
  if (workspace.format !== "pdf") return;
  workspace.viewMode = "grid";
  workspace.activeTool = "hand";
  _cropDraft = null;
  await renderWorkspace();
}

async function exitGridOrganizerView() {
  workspace.viewMode = "document";
  await renderWorkspace();
}

async function renderPdfGridView() {
  const stage = $("#pdf-grid-view");
  stage.innerHTML = "";

  const topbar = document.createElement("div");
  topbar.className = "grid-topbar";
  topbar.innerHTML = `
    <div class="row">
      <button type="button" class="btn-outline btn-sm" id="ws-add" title="Append blank page or import file">
        ${iconSvg("plus", 14)} <span>Add</span> ${iconSvg("chevron-down", 13)}
      </button>
      <button type="button" class="btn-outline btn-sm" id="ws-reverse" ${workspace.pages.length < 2 ? "disabled" : ""} title="Reverse entire page order">
        ${iconSvg("arrow-up-down", 14)} <span>Reverse Order</span>
      </button>
      <span class="doc-meta-pill" id="ws-doc-meta">${workspace.pages.length} page${workspace.pages.length === 1 ? "" : "s"}</span>
    </div>
    <div class="row">
      <span class="sub">Thumb size</span>
      <input type="range" id="grid-size-slider" min="136" max="280" value="${workspace.gridThumbW}" style="width:110px;accent-color:var(--brand)">
      <button type="button" class="btn-primary-soft btn-sm" id="grid-done-btn">
        ${iconSvg("book-open", 14)} <span>Done Organizing</span>
      </button>
    </div>
  `;
  stage.appendChild(topbar);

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
  $("#grid-size-slider").oninput = e => {
    workspace.gridThumbW = Number(e.target.value) || 196;
    const flow = $(".grid-flow");
    if (flow) flow.style.setProperty("--card-w", `${workspace.gridThumbW}px`);
    updateZoomUI();
  };
  $("#grid-done-btn").onclick = exitGridOrganizerView;

  if (!workspace.pages.length) {
    const emp = document.createElement("div");
    emp.className = "ws-empty";
    emp.innerHTML = `
      <div class="drop-icon-wrap">${iconSvg("file-plus", 26)}</div>
      <h3>No pages in document</h3>
      <p>Insert a blank page, import a PDF or image, or click Undo to restore removed pages.</p>
      <div class="row" style="justify-content:center">
        <button type="button" class="btn-primary" id="empty-add-blank">${iconSvg("file-plus", 15)} Add Blank Page</button>
        <button type="button" class="btn-outline" id="empty-add-file">${iconSvg("upload", 15)} Import File</button>
      </div>`;
    stage.appendChild(emp);
    $("#empty-add-blank").onclick = () => { insertBlankPageAt(0); renderWorkspace(); updateHistoryButtons(); };
    $("#empty-add-file").onclick = () => { workspace.pendingInsertAt = 0; $("#ws-import-inp").click(); };
    return;
  }

  const flow = document.createElement("div");
  flow.className = "grid-flow";
  flow.style.setProperty("--card-w", `${workspace.gridThumbW}px`);

  flow.appendChild(createGridInsertSlot(0));
  for (let i = 0; i < workspace.pages.length; i++) {
    const pg = workspace.pages[i];
    flow.appendChild(createGridPageCard(pg, i));
    flow.appendChild(createGridInsertSlot(i + 1));
  }
  stage.appendChild(flow);

  for (let i = 0; i < workspace.pages.length; i++) {
    const pg = workspace.pages[i];
    const canvas = flow.querySelector(`canvas[data-thumb-id="${pg.id}"]`);
    if (canvas) renderGridThumbnail(canvas, pg, i);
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
  ensurePageModel(pg);
  const eff = getEffectivePageSize(pg);
  const card = document.createElement("div");
  card.className = "page-card";
  if (workspace.activePageId === pg.id) card.classList.add("selected");
  card.draggable = true;
  card.dataset.pageId = pg.id;
  card.dataset.index = String(index);

  const edited = pageHasEdits(pg);
  const canDeletePage = workspace.pages.length > 1;
  card.innerHTML = `
    <div class="page-card-actions">
      <button type="button" class="card-act-btn card-act-open" title="Open &amp; edit this page" aria-label="Open page">
        ${iconSvg("pen-line", 13)}
      </button>
      <div class="row" style="gap:4px">
        <button type="button" class="card-act-btn card-act-rot" title="Rotate 90° CW" aria-label="Rotate page">
          ${iconSvg("rotate-cw", 13)}
        </button>
        <button type="button" class="card-act-btn card-act-del" ${!canDeletePage ? "disabled" : ""} title="${canDeletePage ? `Delete Page ${index + 1}` : "Cannot delete the only remaining page"}" aria-label="${canDeletePage ? `Delete Page ${index + 1}` : "Cannot delete the only remaining page"}">
          ${iconSvg("trash-2", 13)}
        </button>
      </div>
    </div>
    <div class="page-thumb-box">
      <div class="page-thumb-sheet" style="aspect-ratio:${(eff.widthPt / Math.max(1, eff.heightPt)).toFixed(3)}">
        <canvas class="page-thumb-canvas" data-thumb-id="${pg.id}"></canvas>
      </div>
    </div>
    <div class="page-card-foot">
      <span class="page-num-badge">${index + 1}</span>
      <span class="page-src-label" title="${esc(pg.sourceName)}">${esc(pg.sourceName)}</span>
      ${edited ? `<span class="page-edited-dot">Edited</span>` : ""}
    </div>`;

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

  card.querySelector(".card-act-rot").addEventListener("click", e => {
    e.stopPropagation();
    rotatePageById(pg.id, 90);
    updateHistoryButtons();
    renderWorkspace();
  });

  card.querySelector(".card-act-del").addEventListener("click", e => {
    e.stopPropagation();
    requestDeletePageById(pg.id);
  });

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

async function renderGridThumbnail(canvas, pg, idx) {
  const comp = await renderCompositePageCanvas(pg, idx, workspace.pages.length, 0.45);
  canvas.width = comp.width;
  canvas.height = comp.height;
  canvas.getContext("2d").drawImage(comp, 0, 0);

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
  if (enableEditText) {
    workspace.activeTopTab = "edit";
    workspace.activeTool = "edit-text";
    workspace.toolMode = "edit-text";
    renderLeftPanel();
  }
  await renderWorkspace();
  const target = document.querySelector(`.doc-page-wrapper[data-page-id="${pageId}"]`);
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* =========================================================
   PDF Document View (Single / Two-Page, Scroll / Paginated, Crop, All Layers)
   ========================================================= */
function computeDocumentSpreads() {
  const pages = workspace.pages;
  const vs = workspace.viewSettings;
  if (vs.layout !== "two") {
    return pages.map((pg, idx) => [{ pg, idx }]);
  }
  const spreads = [];
  let i = 0;
  if (vs.showCover && pages.length > 0) {
    spreads.push([{ pg: pages[0], idx: 0 }]);
    i = 1;
  }
  while (i < pages.length) {
    const row = [{ pg: pages[i], idx: i }];
    if (i + 1 < pages.length) row.push({ pg: pages[i + 1], idx: i + 1 });
    spreads.push(row);
    i += 2;
  }
  return spreads;
}

async function renderPdfDocumentView() {
  const stage = $("#pdf-doc-view");
  stage.innerHTML = "";
  const isTwo = workspace.viewSettings.layout === "two";
  stage.classList.toggle("two-page-mode", isTwo);

  if (!workspace.pages.length) {
    stage.innerHTML = `
      <div class="ws-empty">
        <div class="drop-icon-wrap">${iconSvg("file-plus", 26)}</div>
        <h3>No pages in document</h3>
        <p>Add a blank page or import a file to continue editing.</p>
        <div class="row" style="justify-content:center">
          <button type="button" class="btn-primary" id="doc-empty-blank">${iconSvg("file-plus", 15)} Add Blank Page</button>
          <button type="button" class="btn-outline" id="doc-empty-file">${iconSvg("upload", 15)} Import File</button>
        </div>
      </div>`;
    $("#doc-empty-blank").onclick = () => { insertBlankPageAt(0); renderWorkspace(); updateHistoryButtons(); };
    $("#doc-empty-file").onclick = () => { workspace.pendingInsertAt = 0; $("#ws-import-inp").click(); };
    return;
  }

  let spreads = computeDocumentSpreads();
  if (!workspace.viewSettings.continuousScroll) {
    const activeId = workspace.activePageId || workspace.pages[0].id;
    const found = spreads.find(sp => sp.some(item => item.pg.id === activeId)) || spreads[0];
    spreads = found ? [found] : [];
  }

  if (!isTwo && workspace.viewSettings.continuousScroll && spreads.length) {
    stage.appendChild(createDocInsertDivider(0));
  }

  const renderedEntries = [];
  for (const spread of spreads) {
    if (isTwo) {
      const row = document.createElement("div");
      row.className = "doc-spread-row";
      for (const item of spread) {
        row.appendChild(createDocPageWrapper(item.pg, item.idx));
        renderedEntries.push(item);
      }
      stage.appendChild(row);
    } else {
      const item = spread[0];
      stage.appendChild(createDocPageWrapper(item.pg, item.idx));
      renderedEntries.push(item);
      if (workspace.viewSettings.continuousScroll) {
        stage.appendChild(createDocInsertDivider(item.idx + 1));
      }
    }
  }

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  for (const item of renderedEntries) {
    const pg = item.pg;
    const shell = stage.querySelector(`.doc-page-shell[data-page-id="${pg.id}"]`);
    if (!shell) continue;

    const canvas = shell.querySelector(".doc-page-canvas");
    const renderScale = workspace.zoom * dpr;
    const baseCanvas = await renderPageBaseCanvas(pg, renderScale);
    canvas.width = baseCanvas.width;
    canvas.height = baseCanvas.height;
    canvas.getContext("2d").drawImage(baseCanvas, 0, 0);

    await refreshDocumentPageOverlays(pg);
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
  ensurePageModel(pg);
  const wrap = document.createElement("div");
  wrap.className = "doc-page-wrapper";
  wrap.dataset.pageId = pg.id;

  const isCroppingThis = workspace.activeTool === "crop" && _cropDraft && _cropDraft.pageId === pg.id;
  const eff = isCroppingThis
    ? { widthPt: pg.widthPt, heightPt: pg.heightPt, offsetX: 0, offsetY: 0 }
    : getEffectivePageSize(pg);

  const shellW = Math.round(eff.widthPt * workspace.zoom);
  const shellH = Math.round(eff.heightPt * workspace.zoom);
  const fullW = Math.round(pg.widthPt * workspace.zoom);
  const fullH = Math.round(pg.heightPt * workspace.zoom);

  const canDeletePage = workspace.pages.length > 1;
  const header = document.createElement("div");
  header.className = "doc-page-header";
  header.style.maxWidth = `${shellW}px`;
  header.innerHTML = `
    <div class="doc-page-header-left">
      <span class="page-num-badge">${index + 1}</span>
      <span>${esc(pg.sourceName)}</span>
      ${pageHasEdits(pg) ? `<span class="page-edited-dot">Edited</span>` : ""}
    </div>
    <div class="row">
      <button type="button" class="btn-ghost btn-xs doc-rot-page" title="Rotate page ${index + 1} CW">
        ${iconSvg("rotate-cw", 12)}
      </button>
      <button type="button" class="btn-danger-ghost btn-xs doc-del-page" ${!canDeletePage ? "disabled" : ""} title="${canDeletePage ? `Delete Page ${index + 1}` : "Cannot delete the only remaining page"}">
        ${iconSvg("trash-2", 12)} Remove
      </button>
    </div>`;

  header.querySelector(".doc-rot-page").addEventListener("click", () => {
    rotatePageById(pg.id, 90);
    updateHistoryButtons();
    renderWorkspace();
  });

  header.querySelector(".doc-del-page").addEventListener("click", () => {
    requestDeletePageById(pg.id);
  });

  const shell = document.createElement("div");
  shell.className = "doc-page-shell" + (workspace.activePageId === pg.id ? " active-page-ring" : "");
  if (["add-text", "markup", "ink", "redact", "link", "form-field", "esign"].includes(workspace.activeTool)) {
    shell.classList.add("tool-crosshair");
  }
  shell.dataset.pageId = pg.id;
  shell.style.width = `${shellW}px`;
  shell.style.height = `${shellH}px`;

  const vp = document.createElement("div");
  vp.className = "doc-page-viewport";
  vp.style.width = `${fullW}px`;
  vp.style.height = `${fullH}px`;
  vp.style.left = `${-Math.round(eff.offsetX * workspace.zoom)}px`;
  vp.style.top = `${-Math.round(eff.offsetY * workspace.zoom)}px`;

  const canvas = document.createElement("canvas");
  canvas.className = "doc-page-canvas";
  canvas.style.width = `${fullW}px`;
  canvas.style.height = `${fullH}px`;

  const editsLayer = document.createElement("div");
  editsLayer.className = "page-edits-layer";

  const annotLayer = document.createElement("div");
  annotLayer.className = "page-annotations-layer";

  const wmLayer = document.createElement("div");
  wmLayer.className = "page-watermark-layer";

  const hfLayer = document.createElement("div");
  hfLayer.className = "page-hf-layer";

  const searchLayer = document.createElement("div");
  searchLayer.className = "page-search-layer";

  const interactLayer = document.createElement("div");
  interactLayer.className = "page-interact-layer";

  vp.appendChild(canvas);
  vp.appendChild(editsLayer);
  vp.appendChild(annotLayer);
  vp.appendChild(wmLayer);
  vp.appendChild(hfLayer);
  vp.appendChild(searchLayer);
  vp.appendChild(interactLayer);
  shell.appendChild(vp);

  shell.addEventListener("mousedown", e => {
    workspace.activePageId = pg.id;
    $$(".doc-page-shell.active-page-ring").forEach(s => s.classList.remove("active-page-ring"));
    shell.classList.add("active-page-ring");
    refreshWorkspaceMeta();
    if (e.target === shell || e.target === vp || e.target === canvas) {
      closeOpenCommentPopover();
      if (workspace.selectedItem) {
        workspace.selectedItem = null;
        refreshAllDocOverlays();
      }
    }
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
   Non-PDF Workspace Preview & Editor (TXT, CSV, XLSX, DOCX, ZIP - Preserved)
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
              <button type="button" class="seg-btn ${mode === "edit" ? "active" : ""}" id="csv-mode-edit">Edit Raw CSV</button>
              <button type="button" class="seg-btn ${mode === "table" ? "active" : ""}" id="csv-mode-table">Table Preview</button>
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
          ${sheets.map((s, idx) => `<button type="button" class="sheet-tab ${idx === active ? "active" : ""}" data-sheet-idx="${idx}">${esc(s.name)}</button>`).join("")}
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
