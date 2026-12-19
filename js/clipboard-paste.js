/* clipboard-paste.js – Global Ctrl+V screenshot paste for Staging Queue and Document Studio Workspace */

let _pasteBackdropEl = null;
let _pasteModalState = null;
let _pasteKeyHandler = null;
let _pastePrevFocus = null;

function isPasteChoiceModalOpen() {
  return Boolean(_pasteBackdropEl && !_pasteBackdropEl.classList.contains("hide"));
}

function _isAnyBlockingModalOpen() {
  if (typeof isConfirmDialogOpen === "function" && isConfirmDialogOpen()) return true;
  if (isPasteChoiceModalOpen()) return true;
  if (typeof isFolderPreviewOpen === "function" && isFolderPreviewOpen()) return true;
  const studioBackdrop = $("#studio-modal-backdrop");
  if (studioBackdrop && !studioBackdrop.classList.contains("hide")) return true;
  const busyOv = $("#busy-overlay");
  if (busyOv && !busyOv.classList.contains("hide")) return true;
  return false;
}

function _isEditableFocusTarget(el) {
  if (!el) return false;
  const nonText = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"]);
  if (el.tagName === "INPUT") {
    return !nonText.has((el.type || "text").toLowerCase());
  }
  if (el.tagName === "TEXTAREA") return true;
  if (el.isContentEditable || el.closest?.("[contenteditable='true']")) return true;
  return false;
}

function _formatScreenshotTimestamp(date = new Date()) {
  const p2 = n => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}_${p2(date.getHours())}-${p2(date.getMinutes())}-${p2(date.getSeconds())}`;
}

function _mimeToImageExt(mimeType) {
  const lower = String(mimeType || "").toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return { ext: "jpg", mime: "image/jpeg" };
  if (lower.includes("webp")) return { ext: "webp", mime: "image/webp" };
  if (lower.includes("png")) return { ext: "png", mime: "image/png" };
  return { ext: "png", mime: "image/png", needsPngConvert: true };
}

function _dedupeScreenshotFilename(baseName, ext) {
  const usedNames = new Set([
    ...(typeof files !== "undefined" ? files.map(f => f.name.toLowerCase()) : []),
    ...(workspace.pages || []).map(p => String(p.sourceName || "").toLowerCase()),
    ...((workspace.nonPdf?.zipEntries || []).map(z => String(z.name || "").toLowerCase()))
  ]);
  let candidate = `${baseName}.${ext}`;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${baseName}_${suffix}.${ext}`;
    suffix++;
  }
  return candidate;
}

async function _normalizeClipboardImageFile(rawBlob, mimeType) {
  const info = _mimeToImageExt(mimeType || rawBlob.type);
  const stamp = _formatScreenshotTimestamp(new Date());
  const filename = _dedupeScreenshotFilename(`Screenshot_${stamp}`, info.ext);

  if (info.needsPngConvert) {
    const bm = await createImageBitmap(rawBlob);
    const canvas = document.createElement("canvas");
    canvas.width = bm.width;
    canvas.height = bm.height;
    canvas.getContext("2d").drawImage(bm, 0, 0);
    if (typeof bm.close === "function") bm.close();
    const pngBlob = await new Promise(r => canvas.toBlob(r, "image/png"));
    return new File([pngBlob], filename, { type: "image/png", lastModified: Date.now() });
  }

  return new File([rawBlob], filename, { type: info.mime, lastModified: Date.now() });
}

async function _measureImageDimensions(file) {
  try {
    const bm = await createImageBitmap(file);
    const dims = { width: bm.width || 1, height: bm.height || 1 };
    if (typeof bm.close === "function") bm.close();
    return dims;
  } catch {
    const url = URL.createObjectURL(file);
    try {
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth || 1, height: img.naturalHeight || 1 });
        img.onerror = reject;
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

async function _screenshotFileToPngDataUrl(file) {
  const bm = await createImageBitmap(file);
  const maxDim = 2400;
  const s = Math.min(1, maxDim / Math.max(1, bm.width, bm.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bm.width * s));
  c.height = Math.max(1, Math.round(bm.height * s));
  c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
  if (typeof bm.close === "function") bm.close();
  return c.toDataURL("image/png");
}

function _ensurePasteChoiceModalDom() {
  if (_pasteBackdropEl && document.body.contains(_pasteBackdropEl)) {
    return _pasteBackdropEl;
  }
  const backdrop = document.createElement("div");
  backdrop.id = "paste-choice-backdrop";
  backdrop.className = "paste-choice-backdrop hide";
  backdrop.setAttribute("role", "presentation");
  backdrop.innerHTML = `
    <div class="paste-choice-modal" id="paste-choice-modal" role="dialog" aria-modal="true" aria-labelledby="pc-modal-title">
      <div class="studio-modal-head">
        <div class="row" style="gap:8px">
          <span class="pc-head-ico">${iconSvg("clipboard", 16)}</span>
          <h3 id="pc-modal-title">Paste Screenshot</h3>
        </div>
        <button type="button" class="btn-icon btn-xs" id="pc-close-btn" aria-label="Close modal">
          ${iconSvg("x", 16)}
        </button>
      </div>
      <div class="studio-modal-body" id="pc-modal-body"></div>
      <div class="studio-modal-foot" id="pc-modal-foot"></div>
    </div>
  `;
  document.body.appendChild(backdrop);

  backdrop.addEventListener("click", e => {
    if (e.target === backdrop) closePasteChoiceModal();
  });
  backdrop.querySelector("#pc-close-btn").addEventListener("click", closePasteChoiceModal);

  _pasteBackdropEl = backdrop;
  return backdrop;
}

function closePasteChoiceModal() {
  if (_pasteModalState?.previewUrl) {
    try { URL.revokeObjectURL(_pasteModalState.previewUrl); } catch {}
  }
  _pasteModalState = null;

  if (_pasteKeyHandler) {
    window.removeEventListener("keydown", _pasteKeyHandler, true);
    _pasteKeyHandler = null;
  }

  if (_pasteBackdropEl) {
    _pasteBackdropEl.classList.add("hide");
    const bodyEl = _pasteBackdropEl.querySelector("#pc-modal-body");
    const footEl = _pasteBackdropEl.querySelector("#pc-modal-foot");
    if (bodyEl) bodyEl.innerHTML = "";
    if (footEl) footEl.innerHTML = "";
  }

  const prevFocus = _pastePrevFocus;
  _pastePrevFocus = null;
  if (prevFocus && typeof prevFocus.focus === "function" && document.contains(prevFocus)) {
    try { prevFocus.focus({ preventScroll: true }); } catch {
      try { prevFocus.focus(); } catch {}
    }
  }
}

function _attachPasteModalKeyboardTrap(backdrop) {
  if (_pasteKeyHandler) {
    window.removeEventListener("keydown", _pasteKeyHandler, true);
  }
  _pasteKeyHandler = e => {
    if (!isPasteChoiceModalOpen()) return;
    if (typeof isConfirmDialogOpen === "function" && isConfirmDialogOpen()) return;

    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      closePasteChoiceModal();
      return;
    }

    if (e.key === "Enter") {
      const act = document.activeElement;
      if (act && act.id !== "pc-cancel-btn" && act.id !== "pc-close-btn" && act.tagName !== "SELECT" && act.tagName !== "BUTTON") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (_pasteModalState?.choice === "zip") {
          backdrop.querySelector("#pc-zip-append-btn")?.click();
        } else if (_pasteModalState?.choice === "nonpdf") {
          backdrop.querySelector("#pc-bundle-zip-btn")?.click();
        } else {
          _executePdfPasteChoice();
        }
        return;
      }
    }

    if (e.key === "Tab") {
      const modal = backdrop.querySelector("#paste-choice-modal");
      const focusables = [...modal.querySelectorAll(
        'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )].filter(el => el.offsetParent !== null);
      if (!focusables.length) return;
      const idx = focusables.indexOf(document.activeElement);
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.shiftKey) {
        const prev = idx <= 0 ? focusables[focusables.length - 1] : focusables[idx - 1];
        prev.focus();
      } else {
        const next = idx === -1 || idx >= focusables.length - 1 ? focusables[0] : focusables[idx + 1];
        next.focus();
      }
    }
  };
  window.addEventListener("keydown", _pasteKeyHandler, true);
}

/* =========================================================
   Context A: Staging View Paste
   ========================================================= */
async function _handleStagingScreenshotPaste(file) {
  await addFiles([file]);
  const added = files[files.length - 1];
  if (added) {
    const card = document.querySelector(`.card[data-id="${added.id}"]`);
    if (card) {
      card.classList.add("card-just-pasted");
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      setTimeout(() => card.classList.remove("card-just-pasted"), 1800);
    }
  }
  toast(`Screenshot pasted to queue (${file.name})`);
}

/* =========================================================
   Context B1: PDF Workspace Choice Modal
   ========================================================= */
async function _openPdfPasteChoiceModal(file) {
  const dims = await _measureImageDimensions(file);
  const previewUrl = URL.createObjectURL(file);
  const totalPages = workspace.pages.length;
  const activeIdx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
  const activePageNum = totalPages ? activeIdx + 1 : 1;
  const afterPos = totalPages ? Math.min(totalPages + 1, activePageNum + 1) : 1;

  const backdrop = _ensurePasteChoiceModalDom();
  const titleEl = backdrop.querySelector("#pc-modal-title");
  const bodyEl = backdrop.querySelector("#pc-modal-body");
  const footEl = backdrop.querySelector("#pc-modal-foot");

  titleEl.textContent = "Paste Screenshot into PDF";
  _pastePrevFocus = document.activeElement;
  _pasteModalState = { file, dims, previewUrl, choice: totalPages ? "page" : "page" };

  const pageOptionsHtml = workspace.pages.map((pg, idx) => {
    const selAttr = pg.id === (workspace.activePageId || workspace.pages[0]?.id) ? "selected" : "";
    return `<option value="${esc(pg.id)}" ${selAttr}>Page ${idx + 1} — ${esc(pg.sourceName || "Page")}</option>`;
  }).join("");

  bodyEl.innerHTML = `
    <div class="pc-preview-strip">
      <div class="pc-thumb-box">
        <img src="${esc(previewUrl)}" alt="Pasted screenshot preview">
      </div>
      <div class="pc-preview-meta">
        <div class="pc-meta-badges">
          <span class="pc-dim-pill">${dims.width} × ${dims.height} px</span>
          <span class="pc-size-pill">${fmtSize(file.size)}</span>
        </div>
        <div class="pc-name-row">
          <label for="pc-name-inp">Label / Name</label>
          <input type="text" id="pc-name-inp" value="${esc(file.name)}" spellcheck="false">
        </div>
      </div>
    </div>

    <div class="pc-cards-grid" id="pc-cards">
      <div class="paste-choice-card selected" data-pc-choice="page">
        <div class="pc-card-head">
          <input type="radio" name="pc-mode" value="page" checked aria-label="Add as a New Page">
          <span class="pc-card-ico">${iconSvg("file-plus", 16)}</span>
          <div>
            <div class="pop-item-title">Add as a New Page</div>
            <div class="pop-item-sub">Turn this screenshot into its own full PDF page.</div>
          </div>
        </div>
        <div class="pc-card-opts" id="pc-opts-page">
          <div class="pc-opt-grid">
            <div>
              <label for="pc-pos-mode">Insert position</label>
              <select id="pc-pos-mode">
                <option value="after" selected>After current page (Page ${afterPos})</option>
                <option value="before">Before current page (Page ${activePageNum})</option>
                <option value="start">At the beginning (Page 1)</option>
                <option value="end">At the end (Page ${totalPages + 1})</option>
                <option value="custom">Custom position…</option>
              </select>
            </div>
            <div>
              <label for="pc-page-size">Page size &amp; fit</label>
              <select id="pc-page-size">
                <option value="match" selected>Match document page size</option>
                <option value="a4-portrait">A4 Portrait</option>
                <option value="a4-landscape">A4 Landscape</option>
                <option value="exact">Exact image dimensions (zero whitespace)</option>
              </select>
            </div>
          </div>
          <div class="pc-custom-pos-row hide" id="pc-custom-pos-row">
            <label for="pc-custom-pos">Target page position (1 to ${totalPages + 1})</label>
            <input type="number" id="pc-custom-pos" min="1" max="${totalPages + 1}" value="${afterPos}">
          </div>
        </div>
      </div>

      <div class="paste-choice-card ${totalPages === 0 ? "disabled" : ""}" data-pc-choice="overlay">
        <div class="pc-card-head">
          <input type="radio" name="pc-mode" value="overlay" ${totalPages === 0 ? "disabled" : ""} aria-label="Insert as an Image on a Page">
          <span class="pc-card-ico">${iconSvg("image", 16)}</span>
          <div>
            <div class="pop-item-title">Insert as an Image on a Page</div>
            <div class="pop-item-sub">Place this screenshot on top of an existing page as a movable, resizable image.</div>
          </div>
        </div>
        <div class="pc-card-opts hide" id="pc-opts-overlay">
          <div class="pc-opt-grid">
            <div>
              <label for="pc-target-page">Target page</label>
              <select id="pc-target-page" ${totalPages === 0 ? "disabled" : ""}>${pageOptionsHtml}</select>
            </div>
            <div>
              <label for="pc-placement">Placement</label>
              <select id="pc-placement">
                <option value="center" selected>Center of page</option>
                <option value="top">Top</option>
                <option value="bottom">Bottom</option>
                <option value="top-right">Top-Right</option>
              </select>
            </div>
          </div>
          <div class="pc-width-row">
            <label for="pc-width-range">Initial width (% of page width)</label>
            <div class="pc-slider-wrap">
              <input type="range" id="pc-width-range" min="25" max="100" value="50">
              <div class="pc-num-unit">
                <input type="number" id="pc-width-num" min="25" max="100" value="50" aria-label="Width percentage">
                <span>%</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  footEl.innerHTML = `
    <button type="button" class="btn-outline" id="pc-cancel-btn">Cancel</button>
    <button type="button" class="btn-primary" id="pc-confirm-btn">${iconSvg("file-plus", 15)} <span>Insert Page</span></button>
  `;

  const syncChoiceUI = choice => {
    _pasteModalState.choice = choice;
    backdrop.querySelectorAll(".paste-choice-card").forEach(card => {
      const match = card.dataset.pcChoice === choice;
      card.classList.toggle("selected", match);
      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = match;
    });
    $("#pc-opts-page")?.classList.toggle("hide", choice !== "page");
    $("#pc-opts-overlay")?.classList.toggle("hide", choice !== "overlay");
    const confirmBtn = $("#pc-confirm-btn");
    if (confirmBtn) {
      confirmBtn.innerHTML = choice === "page"
        ? `${iconSvg("file-plus", 15)} <span>Insert Page</span>`
        : `${iconSvg("image", 15)} <span>Place Image</span>`;
    }
  };

  backdrop.querySelectorAll(".paste-choice-card").forEach(card => {
    card.addEventListener("click", e => {
      if (card.classList.contains("disabled")) return;
      if (e.target.closest("select, input[type='number'], input[type='range'], label") && !e.target.closest(".pc-card-head")) {
        if (_pasteModalState.choice !== card.dataset.pcChoice) {
          syncChoiceUI(card.dataset.pcChoice);
        }
        return;
      }
      syncChoiceUI(card.dataset.pcChoice);
    });
  });

  const posModeSel = $("#pc-pos-mode");
  if (posModeSel) {
    posModeSel.onchange = () => {
      $("#pc-custom-pos-row")?.classList.toggle("hide", posModeSel.value !== "custom");
    };
  }

  const wRange = $("#pc-width-range");
  const wNum = $("#pc-width-num");
  if (wRange && wNum) {
    wRange.oninput = () => { wNum.value = wRange.value; };
    wNum.oninput = () => {
      const val = clamp(Number(wNum.value) || 50, 25, 100);
      wRange.value = String(val);
    };
    wNum.onblur = () => {
      const val = clamp(Number(wNum.value) || 50, 25, 100);
      wNum.value = String(val);
      wRange.value = String(val);
    };
  }

  $("#pc-cancel-btn").onclick = closePasteChoiceModal;
  $("#pc-confirm-btn").onclick = () => _executePdfPasteChoice();

  backdrop.classList.remove("hide");
  _attachPasteModalKeyboardTrap(backdrop);
  $("#pc-confirm-btn")?.focus();
}

function _computePageInsertIndex(posMode, customVal, totalPages, activeIdx) {
  if (totalPages === 0) return 0;
  if (posMode === "before") return clamp(activeIdx, 0, totalPages);
  if (posMode === "start") return 0;
  if (posMode === "end") return totalPages;
  if (posMode === "custom") {
    const oneBased = clamp(Math.round(Number(customVal) || 1), 1, totalPages + 1);
    return oneBased - 1;
  }
  // Default: after current page
  return clamp(activeIdx + 1, 0, totalPages);
}

function _scrollToWorkspacePage(pageId, focusSelectedAnnot = false) {
  requestAnimationFrame(() => {
    if (focusSelectedAnnot) {
      const annotEl = document.querySelector(`.doc-page-shell[data-page-id="${pageId}"] .annot-box.selected`);
      if (annotEl) {
        annotEl.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
    }
    const docWrap = document.querySelector(`.doc-page-wrapper[data-page-id="${pageId}"]`);
    if (docWrap) docWrap.scrollIntoView({ behavior: "smooth", block: "start" });
    const gridCard = document.querySelector(`.page-card[data-page-id="${pageId}"]`);
    if (gridCard) gridCard.scrollIntoView({ behavior: "smooth", block: "center" });
    const drawerItem = document.querySelector(`.drawer-page-item[data-page-id="${pageId}"]`);
    if (drawerItem) drawerItem.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

async function _executePdfPasteChoice() {
  if (!_pasteModalState) return;
  const { file, dims, choice } = _pasteModalState;
  const customName = ($("#pc-name-inp")?.value || file.name || "Screenshot.png").trim();

  if (choice === "page") {
    const totalPages = workspace.pages.length;
    const activeIdx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
    const posMode = $("#pc-pos-mode")?.value || "after";
    const customPos = $("#pc-custom-pos")?.value;
    const sizeMode = $("#pc-page-size")?.value || "match";
    const insertIdx = _computePageInsertIndex(posMode, customPos, totalPages, activeIdx);
    const refPage = getPageById(workspace.activePageId) || workspace.pages[0] || null;

    closePasteChoiceModal();
    showBusy("Adding screenshot page…", `Converting ${customName} to PDF page`, 0.3);
    try {
      const newPage = await createPdfPageFromImageFile(file, {
        sizeMode,
        name: customName,
        refPage
      });
      insertPagesAt(insertIdx, [newPage]);
      updateHistoryButtons();
      if (workspace.activeTopTab === "edit") renderLeftPanel();
      hideBusy();
      await renderWorkspace();
      _scrollToWorkspacePage(newPage.id, false);
      toast(`Added screenshot as Page ${insertIdx + 1}`);
    } catch (err) {
      hideBusy();
      toast(`Failed to add screenshot page: ${err.message || err}`, "err", 4200);
    }
    return;
  }

  // Choice 2: Insert as an Image on a Page
  const targetPageId = $("#pc-target-page")?.value || workspace.activePageId || workspace.pages[0]?.id;
  const targetPg = getPageById(targetPageId) || workspace.pages[0];
  if (!targetPg) {
    closePasteChoiceModal();
    toast("No target page available", "err");
    return;
  }

  const placement = $("#pc-placement")?.value || "center";
  const widthPct = clamp(Number($("#pc-width-num")?.value || $("#pc-width-range")?.value) || 50, 25, 100);

  closePasteChoiceModal();
  showBusy("Placing screenshot…", "Preparing image overlay", 0.3);
  try {
    ensurePageModel(targetPg);
    const dataUrl = await _screenshotFileToPngDataUrl(file);
    const eff = getEffectivePageSize(targetPg);
    const aspect = dims.height / Math.max(1, dims.width);

    let w = eff.widthPt * (widthPct / 100);
    let h = w * aspect;
    if (h > eff.heightPt) {
      const fitScale = eff.heightPt / Math.max(1, h);
      h = eff.heightPt;
      w = w * fitScale;
    }

    const padX = Math.min(20, Math.max(0, (eff.widthPt - w) / 2));
    const padY = Math.min(20, Math.max(0, (eff.heightPt - h) / 2));
    let x = eff.offsetX + (eff.widthPt - w) / 2;
    let y = eff.offsetY + (eff.heightPt - h) / 2;

    if (placement === "top") {
      x = eff.offsetX + (eff.widthPt - w) / 2;
      y = eff.offsetY + padY;
    } else if (placement === "bottom") {
      x = eff.offsetX + (eff.widthPt - w) / 2;
      y = eff.offsetY + eff.heightPt - h - padY;
    } else if (placement === "top-right") {
      x = eff.offsetX + eff.widthPt - w - padX;
      y = eff.offsetY + padY;
    }

    x = clamp(x, 0, Math.max(0, targetPg.widthPt - w));
    y = clamp(y, 0, Math.max(0, targetPg.heightPt - h));

    pushHistory();
    const im = {
      id: nextId("im"),
      dataUrl,
      imgType: "png",
      name: customName,
      x,
      y,
      width: w,
      height: h,
      rotation: 0
    };
    targetPg.annotations.images.push(im);

    if (workspace.viewMode !== "document") workspace.viewMode = "document";
    workspace.activePageId = targetPg.id;
    workspace.activeTool = "hand";
    workspace.selectedItem = { kind: "image", pageId: targetPg.id, id: im.id };

    updateHistoryButtons();
    syncQuickToolsUI();
    if (workspace.activeTopTab === "edit") renderLeftPanel();
    hideBusy();
    await renderWorkspace();
    _scrollToWorkspacePage(targetPg.id, true);
    const pageNum = Math.max(1, workspace.pages.findIndex(p => p.id === targetPg.id) + 1);
    toast(`Placed screenshot on Page ${pageNum} — drag or resize anytime`);
  } catch (err) {
    hideBusy();
    toast(`Failed to place screenshot: ${err.message || err}`, "err", 4200);
  }
}

/* =========================================================
   Context B2: Non-PDF Workspace Fallback
   ========================================================= */
async function _openNonPdfPasteFallbackModal(file) {
  const dims = await _measureImageDimensions(file);
  const previewUrl = URL.createObjectURL(file);
  const isZip = workspace.format === "zip";

  const backdrop = _ensurePasteChoiceModalDom();
  const titleEl = backdrop.querySelector("#pc-modal-title");
  const bodyEl = backdrop.querySelector("#pc-modal-body");
  const footEl = backdrop.querySelector("#pc-modal-foot");

  titleEl.textContent = isZip ? "Add Screenshot to ZIP Bundle" : "Paste Screenshot";
  _pastePrevFocus = document.activeElement;
  _pasteModalState = { file, dims, previewUrl, choice: isZip ? "zip" : "nonpdf" };

  bodyEl.innerHTML = `
    <div class="pc-preview-strip">
      <div class="pc-thumb-box">
        <img src="${esc(previewUrl)}" alt="Pasted screenshot preview">
      </div>
      <div class="pc-preview-meta">
        <div class="pc-meta-badges">
          <span class="pc-dim-pill">${dims.width} × ${dims.height} px</span>
          <span class="pc-size-pill">${fmtSize(file.size)}</span>
        </div>
        <div class="pc-name-row">
          <label for="pc-name-inp">Archive Filename</label>
          <input type="text" id="pc-name-inp" value="${esc(file.name)}" spellcheck="false">
        </div>
      </div>
    </div>
    <div class="pc-nonpdf-card">
      ${isZip
        ? `Append this screenshot directly to your active <strong>ZIP bundle</strong> (${workspace.nonPdf?.zipEntries?.length || 0} current entries)?`
        : `The current workspace is in <strong>${esc(workspace.format.toUpperCase())}</strong> format, which cannot directly embed raw screenshots. You can bundle the current output + this screenshot into a ZIP archive, or add the screenshot to the staging queue.`}
    </div>
  `;

  footEl.innerHTML = isZip
    ? `
      <button type="button" class="btn-outline" id="pc-cancel-btn">Cancel</button>
      <button type="button" class="btn-primary" id="pc-zip-append-btn">${iconSvg("plus", 15)} <span>Add to ZIP Bundle</span></button>
    `
    : `
      <button type="button" class="btn-outline" id="pc-cancel-btn">Cancel</button>
      <button type="button" class="btn-outline" id="pc-queue-add-btn">Add to Staging Queue</button>
      <button type="button" class="btn-primary" id="pc-bundle-zip-btn">Bundle in ZIP</button>
    `;

  $("#pc-cancel-btn").onclick = closePasteChoiceModal;

  if (isZip) {
    $("#pc-zip-append-btn").onclick = async () => {
      const rawName = ($("#pc-name-inp")?.value || file.name || "Screenshot.png").trim();
      const ext = file.name.split(".").pop() || "png";
      const entryName = cleanName(rawName, ext);
      closePasteChoiceModal();

      showBusy("Updating ZIP bundle…", `Adding ${entryName}`, 0.35);
      try {
        const zip = await JSZip.loadAsync(workspace.nonPdf.blob);
        let uniqueName = entryName;
        let n = 2;
        while (zip.file(uniqueName)) {
          const base = entryName.replace(/\.[^.]+$/, "");
          uniqueName = `${base}_${n}.${ext}`;
          n++;
        }
        pushHistory();
        zip.file(uniqueName, file);
        const newBlob = await zip.generateAsync({ type: "blob" });
        workspace.nonPdf.blob = newBlob;
        workspace.nonPdf.zipEntries = [...(workspace.nonPdf.zipEntries || []), { name: uniqueName, size: file.size }];
        workspace.nonPdf.info = `Verified: ${workspace.nonPdf.zipEntries.length} entries`;
        workspace.nonPdfDirty = true;
        updateHistoryButtons();
        hideBusy();
        renderNonPdfView();
        toast(`Added ${uniqueName} to ZIP bundle`);
      } catch (err) {
        hideBusy();
        toast(`Failed to update ZIP: ${err.message || err}`, "err", 4200);
      }
    };
  } else {
    $("#pc-queue-add-btn").onclick = async () => {
      const rawName = ($("#pc-name-inp")?.value || file.name).trim();
      const ext = file.name.split(".").pop() || "png";
      const finalName = cleanName(rawName, ext);
      const renamedFile = finalName === file.name
        ? file
        : new File([file], finalName, { type: file.type, lastModified: file.lastModified });
      closePasteChoiceModal();
      await addFiles([renamedFile]);
      toast(`Added ${renamedFile.name} to staging queue`);
    };

    $("#pc-bundle-zip-btn").onclick = async () => {
      const rawName = ($("#pc-name-inp")?.value || file.name).trim();
      const ext = file.name.split(".").pop() || "png";
      const imgEntryName = cleanName(rawName, ext);
      closePasteChoiceModal();

      showBusy("Creating ZIP bundle…", `Packaging ${imgEntryName}`, 0.35);
      try {
        const curExt = workspace.format === "txt" ? outExt("txt") : workspace.format;
        const curFileName = cleanName($("#ws-fn").value || workspace.filename, curExt);
        const curBlob = (workspace.format === "txt" || workspace.format === "csv")
          ? new Blob([workspace.nonPdf?.textContent || ""], { type: workspace.nonPdf?.mimeType || "text/plain;charset=utf-8" })
          : workspace.nonPdf?.blob;

        const z = new JSZip();
        const zipEntries = [];
        if (curBlob) {
          z.file(curFileName, curBlob);
          zipEntries.push({ name: curFileName, size: curBlob.size });
        }
        const finalImgName = curFileName.toLowerCase() === imgEntryName.toLowerCase()
          ? `pasted_${imgEntryName}`
          : imgEntryName;
        z.file(finalImgName, file);
        zipEntries.push({ name: finalImgName, size: file.size });

        const zipBlob = await z.generateAsync({ type: "blob" });
        const zipName = cleanName((workspace.filename || "bundle").replace(/\.[^.]+$/, ""), "zip");

        workspace.format = "zip";
        workspace.filename = zipName;
        workspace.nonPdf = {
          format: "zip",
          blob: zipBlob,
          info: `Verified: ${zipEntries.length} entries`,
          zipEntries
        };
        workspace.nonPdfDirty = true;
        workspace.history = [];
        workspace.future = [];
        $("#ws-fn").value = zipName;
        updateHistoryButtons();
        hideBusy();
        renderWorkspace();
        toast(`Bundled ${finalImgName} into ${zipName}`);
      } catch (err) {
        hideBusy();
        toast(`ZIP bundle failed: ${err.message || err}`, "err", 4200);
      }
    };
  }

  backdrop.classList.remove("hide");
  _attachPasteModalKeyboardTrap(backdrop);
  (backdrop.querySelector("#pc-zip-append-btn") || backdrop.querySelector("#pc-bundle-zip-btn"))?.focus();
}

/* =========================================================
   Global Window Paste Listener
   ========================================================= */
function _findClipboardImageItem(clipboardData) {
  if (!clipboardData) return null;
  const items = [...(clipboardData.items || [])];
  for (const item of items) {
    if (item && item.type && item.type.startsWith("image/")) {
      const f = typeof item.getAsFile === "function" ? item.getAsFile() : null;
      if (f && f.size > 0) return { blob: f, mime: item.type };
    }
  }
  const rawFiles = [...(clipboardData.files || [])];
  for (const f of rawFiles) {
    if (f && f.type && f.type.startsWith("image/") && f.size > 0) {
      return { blob: f, mime: f.type };
    }
  }
  return null;
}

window.addEventListener("paste", async e => {
  const imgEntry = _findClipboardImageItem(e.clipboardData);
  if (!imgEntry) return; // No image in clipboard -> preserve normal text pasting everywhere

  // If user is actively typing in an input/contenteditable and clipboard also carries plain text, let normal text paste run
  const isTyping = _isEditableFocusTarget(document.activeElement) || _isEditableFocusTarget(e.target);
  const plainText = e.clipboardData?.getData?.("text/plain") || "";
  if (isTyping && plainText.length > 0) return;

  if (_isAnyBlockingModalOpen()) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  e.preventDefault();
  e.stopPropagation();

  try {
    const file = await _normalizeClipboardImageFile(imgEntry.blob, imgEntry.mime);
    if (!workspace.active) {
      const staging = $("#staging-view");
      if (staging && !staging.classList.contains("hide")) {
        await _handleStagingScreenshotPaste(file);
      }
      return;
    }

    if (workspace.format === "pdf") {
      await _openPdfPasteChoiceModal(file);
    } else {
      await _openNonPdfPasteFallbackModal(file);
    }
  } catch (err) {
    toast(`Paste screenshot failed: ${err.message || err}`, "err", 4200);
  }
}, true);
