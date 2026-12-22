/* pdf-view-controls.js – View & Zoom Settings Popover, Find Text & Tools (Ctrl+F), Print & Color Popover */

function getStudioToolCatalog() {
  return [
    { id: "edit-text", label: t("viewSettings.catEditText"), sub: t("viewSettings.catEditTextSub"), icon: "pen-line", run: () => switchToEditTextTool() },
    { id: "add-text", label: t("viewSettings.catAddText"), sub: t("viewSettings.catAddTextSub"), icon: "type", run: () => setActiveStudioTool("add-text") },
    { id: "organize", label: t("viewSettings.catOrganize"), sub: t("viewSettings.catOrganizeSub"), icon: "layout-grid", run: () => openGridOrganizerView() },
    { id: "combine", label: t("viewSettings.catCombine"), sub: t("viewSettings.catCombineSub"), icon: "layers", run: () => openCombineFilesModal() },
    { id: "compress", label: t("viewSettings.catCompress"), sub: t("viewSettings.catCompressSub"), icon: "minimize-2", run: () => openCompressModal() },
    { id: "redact", label: t("viewSettings.catRedact"), sub: t("viewSettings.catRedactSub"), icon: "eye-off", run: () => setActiveStudioTool("redact") },
    { id: "watermark", label: t("viewSettings.catWatermark"), sub: t("viewSettings.catWatermarkSub"), icon: "droplet", run: () => openWatermarkModal() },
    { id: "hf", label: t("viewSettings.catHf"), sub: t("viewSettings.catHfSub"), icon: "heading", run: () => openHeaderFooterModal() },
    { id: "protect", label: t("viewSettings.catProtect"), sub: t("viewSettings.catProtectSub"), icon: "shield", run: () => openProtectModal() },
    { id: "crop", label: t("viewSettings.catCrop"), sub: t("viewSettings.catCropSub"), icon: "crop", run: () => startCropActivePage() },
    { id: "rotate", label: t("viewSettings.catRotate"), sub: t("viewSettings.catRotateSub"), icon: "rotate-cw", run: () => rotateActiveWorkspacePage(90) },
    { id: "extract", label: t("viewSettings.catExtract"), sub: t("viewSettings.catExtractSub"), icon: "scissors", run: () => openExtractPagesModal() },
    { id: "link", label: t("viewSettings.catLink"), sub: t("viewSettings.catLinkSub"), icon: "link", run: () => setActiveStudioTool("link") },
    { id: "form", label: t("viewSettings.catForm"), sub: t("viewSettings.catFormSub"), icon: "form-input", run: () => setActiveStudioTool("form-field") },
    { id: "image", label: t("viewSettings.catImage"), sub: t("viewSettings.catImageSub"), icon: "image", run: () => triggerInsertImageAnnotation() },
    { id: "esign", label: t("viewSettings.catEsign"), sub: t("viewSettings.catEsignSub"), icon: "stamp", run: () => { setTopStudioTab("esign"); setActiveStudioTool("esign"); } },
    { id: "sig", label: t("viewSettings.catSig"), sub: t("viewSettings.catSigSub"), icon: "pen-tool", run: () => openSignatureCreatorModal("signature") },
    { id: "highlight", label: t("viewSettings.catHighlight"), sub: t("viewSettings.catHighlightSub"), icon: "highlighter", run: () => { workspace.markupType = "highlight"; setActiveStudioTool("markup"); } },
    { id: "ink", label: t("viewSettings.catInk"), sub: t("viewSettings.catInkSub"), icon: "pen-tool", run: () => setActiveStudioTool("ink") },
    { id: "comment", label: t("viewSettings.catComment"), sub: t("viewSettings.catCommentSub"), icon: "message-square", run: () => setActiveStudioTool("comment") },
    { id: "conv-img", label: t("viewSettings.catConvImg"), sub: t("viewSettings.catConvImgSub"), icon: "image", run: () => { _selectedConvertFormat = "img"; setTopStudioTab("convert"); } },
    { id: "conv-docx", label: t("viewSettings.catConvDocx"), sub: t("viewSettings.catConvDocxSub"), icon: "file-text", run: () => { _selectedConvertFormat = "docx"; setTopStudioTab("convert"); } },
    { id: "conv-xlsx", label: t("viewSettings.catConvXlsx"), sub: t("viewSettings.catConvXlsxSub"), icon: "file-spreadsheet", run: () => { _selectedConvertFormat = "xlsx"; setTopStudioTab("convert"); } },
    { id: "print", label: t("viewSettings.catPrint"), sub: t("viewSettings.catPrintSub"), icon: "printer", run: () => printWorkspaceDocument() }
  ];
}

/* =========================================================
   Bottom-Right View & Zoom Settings Popover
   ========================================================= */
function toggleViewSettingsPopover(anchorEl) {
  const pop = $("#view-settings-popover");
  if (!pop) return;
  if (!pop.classList.contains("hide")) {
    pop.classList.add("hide");
    return;
  }
  renderViewSettingsPopover();
  pop.classList.remove("hide");

  const r = anchorEl.getBoundingClientRect();
  const pw = 268;
  const ph = Math.min(460, pop.offsetHeight || 420);
  const isRtl = document.documentElement.dir === "rtl";
  const left = clamp(isRtl ? r.right + 8 : r.left - pw - 8, 10, window.innerWidth - pw - 10);
  const top = clamp(r.bottom - ph, 10, window.innerHeight - ph - 10);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function renderViewSettingsPopover() {
  const pop = $("#view-settings-popover");
  if (!pop) return;
  const vs = workspace.viewSettings;
  const isFs = !!document.fullscreenElement;

  pop.innerHTML = `
    <div class="vp-section">
      <div class="popover-title">${esc(t("viewSettings.pageLayout"))}</div>
      <button type="button" class="popover-item ${vs.layout === "single" ? "active" : ""}" data-vact="layout-single">
        ${iconSvg("square", 14)}
        <div class="pop-item-title">${esc(t("viewSettings.singlePage"))}</div>
      </button>
      <button type="button" class="popover-item ${vs.layout === "two" ? "active" : ""}" data-vact="layout-two">
        ${iconSvg("columns-2", 14)}
        <div class="pop-item-title">${esc(t("viewSettings.twoPage"))}</div>
      </button>
      <label class="vp-toggle-row ${vs.layout !== "two" ? "muted" : ""}">
        <span>${esc(t("viewSettings.showCover"))}</span>
        <input type="checkbox" id="vp-cover-chk" ${vs.showCover ? "checked" : ""} ${vs.layout !== "two" ? "disabled" : ""}>
      </label>
    </div>

    <div class="vp-section">
      <div class="popover-title">${esc(t("viewSettings.scrolling"))}</div>
      <label class="vp-toggle-row">
        <span>${esc(t("viewSettings.enableScrolling"))}</span>
        <input type="checkbox" id="vp-scroll-chk" ${vs.continuousScroll ? "checked" : ""}>
      </label>
    </div>

    <div class="vp-section">
      <div class="popover-title">${esc(t("viewSettings.zoomPresets"))}</div>
      <button type="button" class="popover-item" data-vact="zoom-100">
        ${iconSvg("maximize-2", 14)}
        <div class="pop-item-title">${esc(t("viewSettings.actualSize"))}</div>
      </button>
      <button type="button" class="popover-item" data-vact="zoom-page">
        ${iconSvg("square", 14)}
        <div class="pop-item-title">${esc(t("viewSettings.zoomPage"))}</div>
      </button>
      <button type="button" class="popover-item" data-vact="zoom-width">
        ${iconSvg("move", 14)}
        <div class="pop-item-title">${esc(t("viewSettings.fitWidth"))}</div>
      </button>
      <button type="button" class="popover-item" data-vact="zoom-height">
        ${iconSvg("arrow-up-down", 14)}
        <div class="pop-item-title">${esc(t("viewSettings.fitHeight"))}</div>
      </button>
      <button type="button" class="popover-item" data-vact="zoom-content">
        ${iconSvg("crop", 14)}
        <div class="pop-item-title">${esc(t("viewSettings.fitContent"))}</div>
      </button>
    </div>

    <div class="vp-section">
      <div class="popover-title">${esc(t("viewSettings.immersiveModes"))}</div>
      <button type="button" class="popover-item ${vs.readMode ? "active" : ""}" data-vact="read-mode">
        ${iconSvg("book-open", 14)}
        <div class="pop-item-title">${esc(vs.readMode ? t("viewSettings.exitReadMode") : t("viewSettings.readMode"))}</div>
      </button>
      <button type="button" class="popover-item ${isFs ? "active" : ""}" data-vact="fullscreen">
        ${iconSvg("maximize", 14)}
        <div class="pop-item-title">${esc(isFs ? t("viewSettings.exitFullscreen") : t("viewSettings.fullscreen"))}</div>
      </button>
    </div>
  `;

  pop.querySelectorAll("[data-vact]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.vact;
      if (act === "layout-single") {
        vs.layout = "single";
        await ensureDocumentAndRender();
        renderViewSettingsPopover();
      } else if (act === "layout-two") {
        vs.layout = "two";
        await ensureDocumentAndRender();
        renderViewSettingsPopover();
      } else if (act === "zoom-100") {
        workspace.zoom = 1.0;
        pop.classList.add("hide");
        await ensureDocumentAndRender();
      } else if (act === "zoom-page") {
        await applyZoomPreset("page");
        pop.classList.add("hide");
      } else if (act === "zoom-width") {
        await applyZoomPreset("width");
        pop.classList.add("hide");
      } else if (act === "zoom-height") {
        await applyZoomPreset("height");
        pop.classList.add("hide");
      } else if (act === "zoom-content") {
        await applyZoomPreset("content");
        pop.classList.add("hide");
      } else if (act === "read-mode") {
        pop.classList.add("hide");
        toggleReadMode(!vs.readMode);
      } else if (act === "fullscreen") {
        pop.classList.add("hide");
        toggleFullscreenMode();
      }
    });
  });

  const coverChk = $("#vp-cover-chk");
  if (coverChk) {
    coverChk.onchange = async e => {
      vs.showCover = e.target.checked;
      await ensureDocumentAndRender();
    };
  }
  const scrollChk = $("#vp-scroll-chk");
  if (scrollChk) {
    scrollChk.onchange = async e => {
      vs.continuousScroll = e.target.checked;
      await ensureDocumentAndRender();
    };
  }
}

async function ensureDocumentAndRender() {
  if (workspace.viewMode !== "document") workspace.viewMode = "document";
  await renderWorkspace();
}

async function applyZoomPreset(preset) {
  if (!workspace.pages.length) return;
  const stage = $("#studio-stage-scroll");
  const availW = Math.max(300, (stage?.clientWidth || window.innerWidth - 340) - 140);
  const availH = Math.max(300, (stage?.clientHeight || window.innerHeight - 80) - 90);
  const activePg = getPageById(workspace.activePageId) || workspace.pages[0];
  const eff = getEffectivePageSize(activePg);
  const spreadFactor = workspace.viewSettings.layout === "two" ? 2.05 : 1;

  if (preset === "width") {
    workspace.zoom = clamp(Math.round((availW / (eff.widthPt * spreadFactor)) * 100) / 100, 0.35, 3.0);
  } else if (preset === "height") {
    workspace.zoom = clamp(Math.round((availH / eff.heightPt) * 100) / 100, 0.35, 3.0);
  } else if (preset === "page") {
    const zw = availW / (eff.widthPt * spreadFactor);
    const zh = availH / eff.heightPt;
    workspace.zoom = clamp(Math.round(Math.min(zw, zh) * 100) / 100, 0.35, 3.0);
  } else if (preset === "content") {
    const idx = Math.max(0, workspace.pages.findIndex(p => p.id === activePg.id));
    const c = await renderCompositePageCanvas(activePg, idx, workspace.pages.length, 0.5);
    const ctx = c.getContext("2d");
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let minX = c.width, maxX = 0;
    for (let y = 0; y < c.height; y += 2) {
      for (let x = 0; x < c.width; x += 2) {
        const i = (y * c.width + x) * 4;
        if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    const contentW = maxX > minX ? ((maxX - minX) / 0.5) + 32 : eff.widthPt * 0.85;
    workspace.zoom = clamp(Math.round((availW / (contentW * spreadFactor)) * 100) / 100, 0.35, 3.0);
  }

  await ensureDocumentAndRender();
}

function toggleReadMode(enable) {
  workspace.viewSettings.readMode = enable;
  document.body.classList.toggle("read-mode", enable);
  const pill = $("#read-mode-pill");
  if (pill) pill.classList.toggle("hide", !enable);
  syncReadModeLabel();
}

function syncReadModeLabel() {
  const lbl = $("#read-page-label");
  if (!lbl) return;
  const idx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
  lbl.textContent = workspace.pages.length ? `${idx + 1} / ${workspace.pages.length}` : "0 / 0";
}

function toggleFullscreenMode() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

/* =========================================================
   Active Color Swatch Popover
   ========================================================= */
function openColorSwatchPopover(anchorEl) {
  const pop = $("#color-popover");
  if (!pop) return;
  if (!pop.classList.contains("hide")) {
    pop.classList.add("hide");
    return;
  }

  const isHighlight = workspace.activeTool === "markup" && workspace.markupType === "highlight";
  const curColor = isHighlight ? workspace.highlightColor : workspace.activeColor;
  const palette = isHighlight
    ? ["#FDE047", "#86EFAC", "#93C5FD", "#F9A8D4", "#FDBA74"]
    : ["#111827", "#2563EB", "#DC2626", "#059669", "#D97706", "#7C3AED", "#0EA5E9", "#DB2777", "#475569", "#FFFFFF"];

  pop.innerHTML = `
    <div class="popover-title">${esc(isHighlight ? t("edit.highlightColorTitle") : t("edit.activeColorTitle"))}</div>
    <div class="color-grid">
      ${palette.map(c => `<button type="button" class="color-chip-btn ${c.toLowerCase() === curColor.toLowerCase() ? "active" : ""}" data-col="${c}" style="background:${c}"></button>`).join("")}
    </div>
    <div class="row" style="justify-content:space-between">
      <span class="sub">${esc(t("edit.customColor"))}</span>
      <input type="color" id="pop-custom-color" value="${curColor}" style="width:60px;height:28px;border:1px solid var(--border);border-radius:6px;padding:1px">
    </div>
  `;

  pop.classList.remove("hide");
  const r = anchorEl.getBoundingClientRect();
  const isRtl = document.documentElement.dir === "rtl";
  const popW = 210;
  pop.style.left = `${clamp(isRtl ? r.left - popW - 10 : r.right + 10, 10, window.innerWidth - popW - 14)}px`;
  pop.style.top = `${clamp(r.top - 90, 10, window.innerHeight - 180)}px`;

  const applyCol = hex => {
    if (isHighlight) workspace.highlightColor = hex;
    else {
      workspace.activeColor = hex;
      workspace.style.color = hex;
    }
    syncQuickToolsUI();
    applyColorToSelectedAnnotation(hex);
  };

  const restoreSelectedBoxFocus = () => {
    if (workspace.selectedItem?.kind !== "addedBox") return;
    const boxContent = document.querySelector(`.added-text-box[data-box-id="${workspace.selectedItem.id}"] .added-box-content`);
    if (boxContent) {
      try { boxContent.focus({ preventScroll: true }); } catch { boxContent.focus(); }
    }
  };

  pop.querySelectorAll("[data-col]").forEach(btn => {
    btn.onclick = () => {
      applyCol(btn.dataset.col);
      pop.classList.add("hide");
      restoreSelectedBoxFocus();
    };
  });
  $("#pop-custom-color").oninput = e => applyCol(e.target.value);
  $("#pop-custom-color").onchange = e => {
    applyCol(e.target.value);
    restoreSelectedBoxFocus();
  };
}

function applyColorToSelectedAnnotation(hex) {
  const sel = workspace.selectedItem;
  if (!sel) return;
  const pg = getPageById(sel.pageId);
  if (!pg) return;
  ensurePageModel(pg);

  if (sel.kind === "addedBox") {
    updateSelectedTextStyle("color", hex);
    return;
  }
  const map = { markup: "markups", ink: "inks", comment: "comments", stamp: "stamps", formField: "formFields" };
  const key = map[sel.kind];
  if (!key) return;
  const item = pg.annotations[key]?.find(x => x.id === sel.id);
  if (!item) return;
  pushHistory("col_" + item.id);
  item.color = hex;
  updateHistoryButtons();
  refreshDocumentPageOverlays(pg);
}

/* =========================================================
   Find Text & Tools (Ctrl+F)
   ========================================================= */
async function handleStudioSearchInput(query) {
  workspace.search.query = query;
  const trimmed = query.trim();
  const wrap = $("#studio-search-wrap");
  const nav = $("#studio-search-nav");
  const dd = $("#studio-search-dropdown");

  if (wrap) wrap.classList.toggle("has-query", !!trimmed);

  if (!trimmed) {
    workspace.search.matches = [];
    workspace.search.activeMatchIdx = -1;
    if (nav) nav.classList.add("hide");
    if (dd) dd.classList.add("hide");
    renderAllSearchMatchOverlays();
    return;
  }

  // 1. Filter Studio Tools
  const qLower = trimmed.toLowerCase();
  const matchedTools = getStudioToolCatalog().filter(tool =>
    tool.label.toLowerCase().includes(qLower) || tool.sub.toLowerCase().includes(qLower)
  ).slice(0, 6);

  if (dd) {
    if (matchedTools.length) {
      dd.innerHTML = `
        <div class="search-dd-label">${esc(t("workspace.searchToolsHeading"))}</div>
        ${matchedTools.map(tool => `
          <button type="button" class="search-dd-item" data-tool-id="${tool.id}">
            ${iconSvg(tool.icon, 14)}
            <div>
              <div class="pop-item-title">${esc(tool.label)}</div>
              <div class="pop-item-sub">${esc(tool.sub)}</div>
            </div>
          </button>
        `).join("")}
      `;
      dd.classList.remove("hide");
      dd.querySelectorAll("[data-tool-id]").forEach(btn => {
        btn.onclick = () => {
          const found = matchedTools.find(x => x.id === btn.dataset.toolId);
          dd.classList.add("hide");
          if (found) found.run();
        };
      });
    } else {
      dd.classList.add("hide");
    }
  }

  // 2. Search PDF Text + Added Text Boxes across all pages
  const matches = [];
  for (let pIdx = 0; pIdx < workspace.pages.length; pIdx++) {
    const pg = workspace.pages[pIdx];
    if (pg.kind === "pdf") {
      const rawLines = await extractPageTextModel(pg);
      const effLines = buildEffectiveLines(pg, rawLines);
      for (const ln of effLines) {
        const lineStr = ln.chars.map(c => c.char).join("");
        const lowerStr = lineStr.toLowerCase();
        let pos = 0;
        while ((pos = lowerStr.indexOf(qLower, pos)) !== -1) {
          const slice = ln.chars.slice(pos, pos + trimmed.length);
          if (slice.length) {
            const sx = slice[0].x;
            const ex = slice[slice.length - 1].x + slice[slice.length - 1].w;
            const sy = Math.min(...slice.map(c => c.y));
            const sh = Math.max(...slice.map(c => c.h));
            matches.push({ pageId: pg.id, pageIndex: pIdx, x: sx, y: sy, w: Math.max(4, ex - sx), h: sh, text: lineStr.slice(pos, pos + trimmed.length) });
          }
          pos += Math.max(1, trimmed.length);
        }
      }
    }
    for (const box of (pg.textEdits?.addedBoxes || [])) {
      const plain = getRunsPlainText(getBoxRuns(box));
      if (plain.toLowerCase().includes(qLower)) {
        matches.push({ pageId: pg.id, pageIndex: pIdx, x: box.x, y: box.y, w: box.width, h: box.height, text: plain });
      }
    }
  }

  // Guard against stale async completion
  if (workspace.search.query !== query) return;

  workspace.search.matches = matches;
  workspace.search.activeMatchIdx = matches.length ? 0 : -1;
  if (nav) nav.classList.remove("hide");
  updateSearchCountUI();
  renderAllSearchMatchOverlays();
  if (matches.length) focusSearchMatch(0);
}

function updateSearchCountUI() {
  const el = $("#studio-search-count");
  if (!el) return;
  const total = workspace.search.matches.length;
  const cur = total && workspace.search.activeMatchIdx >= 0 ? workspace.search.activeMatchIdx + 1 : 0;
  el.textContent = `${cur}/${total}`;
}

async function stepSearchMatch(delta) {
  const total = workspace.search.matches.length;
  if (!total) return;
  workspace.search.activeMatchIdx = (workspace.search.activeMatchIdx + delta + total) % total;
  updateSearchCountUI();
  await focusSearchMatch(workspace.search.activeMatchIdx);
}

async function focusSearchMatch(idx) {
  const m = workspace.search.matches[idx];
  if (!m) return;
  if (workspace.viewMode !== "document") {
    workspace.viewMode = "document";
    await renderWorkspace();
  }
  if (!workspace.viewSettings.continuousScroll && workspace.activePageId !== m.pageId) {
    workspace.activePageId = m.pageId;
    await renderWorkspace();
  }
  renderAllSearchMatchOverlays();
  const activeBox = document.querySelector(".search-match-box.active-match");
  if (activeBox) {
    activeBox.scrollIntoView({ behavior: "smooth", block: "center" });
  } else {
    await jumpToPageNumber(m.pageIndex + 1);
  }
}

function renderAllSearchMatchOverlays() {
  $$(".page-search-layer").forEach(layer => {
    const shell = layer.closest(".doc-page-shell");
    const pageId = shell?.dataset.pageId;
    layer.innerHTML = "";
    if (!pageId || !workspace.search.matches.length) return;
    workspace.search.matches.forEach((m, idx) => {
      if (m.pageId !== pageId) return;
      const box = document.createElement("div");
      box.className = "search-match-box" + (idx === workspace.search.activeMatchIdx ? " active-match" : "");
      box.style.left = `${m.x * workspace.zoom}px`;
      box.style.top = `${m.y * workspace.zoom}px`;
      box.style.width = `${m.w * workspace.zoom}px`;
      box.style.height = `${m.h * workspace.zoom}px`;
      layer.appendChild(box);
    });
  });
}

function clearStudioSearch() {
  const inp = $("#studio-search-inp");
  if (inp) inp.value = "";
  handleStudioSearchInput("");
}

/* =========================================================
   Page Jump & Print Document
   ========================================================= */
async function jumpToPageNumber(pageNum) {
  if (!workspace.pages.length) return;
  const idx = clamp(Number(pageNum) - 1, 0, workspace.pages.length - 1);
  const pg = workspace.pages[idx];
  if (!pg) return;
  workspace.activePageId = pg.id;
  refreshWorkspaceMeta();
  syncReadModeLabel();

  if (workspace.viewMode === "document" && !workspace.viewSettings.continuousScroll) {
    await renderPdfDocumentView();
  } else if (workspace.viewMode === "document") {
    $$(".doc-page-shell.active-page-ring").forEach(s => s.classList.remove("active-page-ring"));
    const el = document.querySelector(`.doc-page-wrapper[data-page-id="${pg.id}"]`);
    const shell = el?.querySelector(".doc-page-shell");
    if (shell) shell.classList.add("active-page-ring");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  syncRightRailButtons();
}

async function printWorkspaceDocument() {
  if (!workspace.active) return;
  if (typeof commitActiveRichTextBox === "function") commitActiveRichTextBox();
  if (workspace.format !== "pdf") {
    window.print();
    return;
  }
  if (!workspace.pages.length) {
    toast(t("toasts.noPagesPrint"), "err");
    return;
  }
  const printStage = $("#print-stage");
  showBusy(t("workspace.busyPrintTitle"), t("workspace.busyPrintRendering"), 0);
  try {
    printStage.innerHTML = "";
    const total = workspace.pages.length;
    for (let i = 0; i < total; i++) {
      updateBusy(i / total, t("workspace.busyPrintPage", { cur: i + 1, total }));
      await tick();
      const canvas = await renderCompositePageCanvas(workspace.pages[i], i, total, 2.0);
      const img = document.createElement("img");
      img.className = "print-page-img";
      img.src = canvas.toDataURL("image/png");
      printStage.appendChild(img);
    }
    hideBusy();
    await tick();
    window.print();
  } catch (err) {
    hideBusy();
    toast(t("toasts.printFailed", { err: err.message || err }), "err");
  }
}
