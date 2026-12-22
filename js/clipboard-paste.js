/* clipboard-paste.js – Global Ctrl+V / Win+V universal image paste for Staging Queue and Document Studio Workspace */

let _pasteBackdropEl = null;
let _pasteModalState = null;
let _pasteKeyHandler = null;
let _pastePrevFocus = null;

const _CLIPBOARD_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif|ico|tiff?)$/i;
const _CLIPBOARD_EXT_TO_MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  ico: "image/x-icon",
  tif: "image/tiff",
  tiff: "image/tiff"
};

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

function _isPdfContentEditableTarget(el) {
  if (!el || !el.closest) return false;
  return Boolean(el.closest(".added-box-content, .inline-pdf-richtext"));
}

function _isImageMime(mimeType) {
  return String(mimeType || "").trim().toLowerCase().startsWith("image/");
}

function _hasImageExtension(filename) {
  return _CLIPBOARD_IMAGE_EXT_RE.test(String(filename || "").trim());
}

function _extToImageMime(filename) {
  const ext = (String(filename || "").trim().split(".").pop() || "").toLowerCase();
  return _CLIPBOARD_EXT_TO_MIME[ext] || "";
}

function _isGenericClipboardImageName(filename) {
  const n = String(filename || "").trim().toLowerCase();
  return !n || n === "blob" || /^image(\.[a-z0-9]+)?$/.test(n);
}

function _formatImageTimestamp(date = new Date()) {
  const p2 = n => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}_${p2(date.getHours())}-${p2(date.getMinutes())}-${p2(date.getSeconds())}`;
}

async function _detectClipboardImageFormat(rawBlob, hintMime, hintName) {
  const header = new Uint8Array(await rawBlob.slice(0, 16).arrayBuffer());
  const isPng = header.length >= 4 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4E && header[3] === 0x47;
  const isJpg = header.length >= 3 && header[0] === 0xFF && header[1] === 0xD8 && header[2] === 0xFF;

  if (isPng) {
    return { ext: "png", mime: "image/png", needsPngConvert: false };
  }
  if (isJpg) {
    const origExt = (String(hintName || "").split(".").pop() || "").toLowerCase();
    return { ext: origExt === "jpeg" ? "jpeg" : "jpg", mime: "image/jpeg", needsPngConvert: false };
  }

  const lowerMime = String(hintMime || rawBlob.type || "").toLowerCase();
  const lowerName = String(hintName || "").toLowerCase();
  const isSvg = lowerMime.includes("svg") || lowerName.endsWith(".svg");
  return { ext: "png", mime: "image/png", needsPngConvert: true, isSvg };
}

function _dedupeImageFilename(baseName, ext, extraUsedNames = null) {
  const usedNames = new Set([
    ...(typeof files !== "undefined" ? files.map(f => f.name.toLowerCase()) : []),
    ...(workspace.pages || []).map(p => String(p.sourceName || "").toLowerCase()),
    ...((workspace.nonPdf?.zipEntries || []).map(z => String(z.name || "").toLowerCase())),
    ...(extraUsedNames ? [...extraUsedNames] : [])
  ]);
  let candidate = `${baseName}.${ext}`;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${baseName}_${suffix}.${ext}`;
    suffix++;
  }
  return candidate;
}

async function _blobToLosslessPngBlob(rawBlob) {
  let bm = null;
  try {
    bm = await createImageBitmap(rawBlob);
    if (bm && bm.width > 0 && bm.height > 0) {
      const canvas = document.createElement("canvas");
      canvas.width = bm.width;
      canvas.height = bm.height;
      canvas.getContext("2d").drawImage(bm, 0, 0);
      const pngBlob = await new Promise(r => canvas.toBlob(r, "image/png"));
      if (pngBlob) return pngBlob;
    }
  } catch {} finally {
    if (bm && typeof bm.close === "function") {
      try { bm.close(); } catch {}
    }
  }

  const url = URL.createObjectURL(rawBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Unsupported or unreadable image format"));
      el.src = url;
    });
    const w = Math.max(1, img.naturalWidth || img.width || 800);
    const h = Math.max(1, img.naturalHeight || img.height || 600);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    const pngBlob = await new Promise(r => canvas.toBlob(r, "image/png"));
    if (!pngBlob) throw new Error("Failed to encode image as PNG");
    return pngBlob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function _normalizeClipboardImageFile(rawBlob, mimeType, originalName = "", fromExplorer = false, extraUsedNames = null) {
  const info = await _detectClipboardImageFormat(rawBlob, mimeType, originalName);
  const preserveName = fromExplorer && originalName && !_isGenericClipboardImageName(originalName);
  const baseName = preserveName
    ? (String(originalName).replace(/\.[^.]+$/, "").trim() || `Pasted_Image_${_formatImageTimestamp(new Date())}`)
    : `Pasted_Image_${_formatImageTimestamp(new Date())}`;

  const filename = _dedupeImageFilename(baseName, info.ext, extraUsedNames);
  if (extraUsedNames) extraUsedNames.add(filename.toLowerCase());

  if (info.needsPngConvert) {
    let sourceBlob = rawBlob;
    if (info.isSvg && (!sourceBlob.type || !sourceBlob.type.includes("svg"))) {
      sourceBlob = new Blob([rawBlob], { type: "image/svg+xml" });
    }
    const pngBlob = await _blobToLosslessPngBlob(sourceBlob);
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
          <h3 id="pc-modal-title">Paste Image</h3>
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
async function _handleStagingImagePaste(fileOrFiles) {
  const list = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  if (!list.length) return;
  const prevCount = typeof files !== "undefined" ? files.length : 0;
  await addFiles(list);
  const addedItems = typeof files !== "undefined" ? files.slice(prevCount) : [];
  addedItems.forEach((added, idx) => {
    const card = document.querySelector(`.card[data-id="${added.id}"]`);
    if (card) {
      card.classList.add("card-just-pasted");
      if (idx === addedItems.length - 1) {
        card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      setTimeout(() => card.classList.remove("card-just-pasted"), 1800);
    }
  });
  if (list.length === 1) {
    toast(t("toasts.screenshotPastedQueue", { name: list[0].name }));
  } else {
    toast(t("toasts.imagesPastedQueue", { count: list.length }));
  }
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
  const closeBtn = backdrop.querySelector("#pc-close-btn");
  if (closeBtn) closeBtn.setAttribute("aria-label", t("pasteModal.closeAria"));

  titleEl.textContent = t("pasteModal.titlePdf");
  _pastePrevFocus = document.activeElement;
  _pasteModalState = { file, dims, previewUrl, choice: "page" };

  const pageOptionsHtml = workspace.pages.map((pg, idx) => {
    const selAttr = pg.id === (workspace.activePageId || workspace.pages[0]?.id) ? "selected" : "";
    return `<option value="${esc(pg.id)}" ${selAttr}>${esc(t("pasteModal.pageOption", { num: idx + 1, name: pg.sourceName || t("workspace.blankLabel") }))}</option>`;
  }).join("");

  bodyEl.innerHTML = `
    <div class="pc-preview-strip">
      <div class="pc-thumb-box">
        <img src="${esc(previewUrl)}" alt="${esc(t("pasteModal.titleNonPdf"))}">
      </div>
      <div class="pc-preview-meta">
        <div class="pc-meta-badges">
          <span class="pc-dim-pill">${esc(t("pasteModal.dimensions", { width: dims.width, height: dims.height }))}</span>
          <span class="pc-size-pill">${fmtSize(file.size)}</span>
        </div>
        <div class="pc-name-row">
          <label for="pc-name-inp">${esc(t("pasteModal.labelName"))}</label>
          <input type="text" id="pc-name-inp" value="${esc(file.name)}" spellcheck="false" dir="auto">
        </div>
      </div>
    </div>

    <div class="pc-cards-grid" id="pc-cards">
      <div class="paste-choice-card selected" data-pc-choice="page">
        <div class="pc-card-head">
          <input type="radio" name="pc-mode" value="page" checked aria-label="${esc(t("pasteModal.addPageTitle"))}">
          <span class="pc-card-ico">${iconSvg("file-plus", 16)}</span>
          <div>
            <div class="pop-item-title">${esc(t("pasteModal.addPageTitle"))}</div>
            <div class="pop-item-sub">${esc(t("pasteModal.addPageDesc"))}</div>
          </div>
        </div>
        <div class="pc-card-opts" id="pc-opts-page">
          <div class="pc-opt-grid">
            <div>
              <label for="pc-pos-mode">${esc(t("pasteModal.insertPos"))}</label>
              <select id="pc-pos-mode">
                <option value="after" selected>${esc(t("pasteModal.posAfter", { page: afterPos }))}</option>
                <option value="before">${esc(t("pasteModal.posBefore", { page: activePageNum }))}</option>
                <option value="start">${esc(t("pasteModal.posStart"))}</option>
                <option value="end">${esc(t("pasteModal.posEnd", { page: totalPages + 1 }))}</option>
                <option value="custom">${esc(t("pasteModal.posCustom"))}</option>
              </select>
            </div>
            <div>
              <label for="pc-page-size">${esc(t("pasteModal.pageSizeFit"))}</label>
              <select id="pc-page-size">
                <option value="match" selected>${esc(t("pasteModal.sizeMatch"))}</option>
                <option value="a4-portrait">${esc(t("pasteModal.sizeA4Portrait"))}</option>
                <option value="a4-landscape">${esc(t("pasteModal.sizeA4Landscape"))}</option>
                <option value="exact">${esc(t("pasteModal.sizeExact"))}</option>
              </select>
            </div>
          </div>
          <div class="pc-custom-pos-row hide" id="pc-custom-pos-row">
            <label for="pc-custom-pos">${esc(t("pasteModal.targetPosRange", { max: totalPages + 1 }))}</label>
            <input type="number" id="pc-custom-pos" min="1" max="${totalPages + 1}" value="${afterPos}">
          </div>
        </div>
      </div>

      <div class="paste-choice-card ${totalPages === 0 ? "disabled" : ""}" data-pc-choice="overlay">
        <div class="pc-card-head">
          <input type="radio" name="pc-mode" value="overlay" ${totalPages === 0 ? "disabled" : ""} aria-label="${esc(t("pasteModal.insertImgTitle"))}">
          <span class="pc-card-ico">${iconSvg("image", 16)}</span>
          <div>
            <div class="pop-item-title">${esc(t("pasteModal.insertImgTitle"))}</div>
            <div class="pop-item-sub">${esc(t("pasteModal.insertImgDesc"))}</div>
          </div>
        </div>
        <div class="pc-card-opts hide" id="pc-opts-overlay">
          <div class="pc-opt-grid">
            <div>
              <label for="pc-target-page">${esc(t("pasteModal.targetPage"))}</label>
              <select id="pc-target-page" ${totalPages === 0 ? "disabled" : ""}>${pageOptionsHtml}</select>
            </div>
            <div>
              <label for="pc-placement">${esc(t("pasteModal.placement"))}</label>
              <select id="pc-placement">
                <option value="center" selected>${esc(t("pasteModal.placeCenter"))}</option>
                <option value="top">${esc(t("pasteModal.placeTop"))}</option>
                <option value="bottom">${esc(t("pasteModal.placeBottom"))}</option>
                <option value="top-right">${esc(t("pasteModal.placeTopRight"))}</option>
              </select>
            </div>
          </div>
          <div class="pc-width-row">
            <label for="pc-width-range">${esc(t("pasteModal.initialWidth"))}</label>
            <div class="pc-slider-wrap">
              <input type="range" id="pc-width-range" min="25" max="100" value="50">
              <div class="pc-num-unit">
                <input type="number" id="pc-width-num" min="25" max="100" value="50" aria-label="${esc(t("pasteModal.widthPctAria"))}">
                <span>%</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  footEl.innerHTML = `
    <button type="button" class="btn-outline" id="pc-cancel-btn">${esc(t("pasteModal.cancel"))}</button>
    <button type="button" class="btn-primary" id="pc-confirm-btn">${iconSvg("file-plus", 15)} <span>${esc(t("pasteModal.insertPageBtn"))}</span></button>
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
        ? `${iconSvg("file-plus", 15)} <span>${esc(t("pasteModal.insertPageBtn"))}</span>`
        : `${iconSvg("image", 15)} <span>${esc(t("pasteModal.placeImageBtn"))}</span>`;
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
  const customName = ($("#pc-name-inp")?.value || file.name || "Pasted_Image.png").trim();

  if (choice === "page") {
    const totalPages = workspace.pages.length;
    const activeIdx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
    const posMode = $("#pc-pos-mode")?.value || "after";
    const customPos = $("#pc-custom-pos")?.value;
    const sizeMode = $("#pc-page-size")?.value || "match";
    const insertIdx = _computePageInsertIndex(posMode, customPos, totalPages, activeIdx);
    const refPage = getPageById(workspace.activePageId) || workspace.pages[0] || null;

    closePasteChoiceModal();
    showBusy(t("workspace.busyAddingScreenshotTitle"), t("workspace.busyAddingScreenshotSub", { name: customName }), 0.3);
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
      toast(t("toasts.screenshotAddedPage", { page: insertIdx + 1 }));
    } catch (err) {
      hideBusy();
      toast(t("toasts.addPageFailed", { err: err.message || err }), "err", 4200);
    }
    return;
  }

  // Choice 2: Insert as an Image on a Page
  const targetPageId = $("#pc-target-page")?.value || workspace.activePageId || workspace.pages[0]?.id;
  const targetPg = getPageById(targetPageId) || workspace.pages[0];
  if (!targetPg) {
    closePasteChoiceModal();
    toast(t("toasts.noTargetPage"), "err");
    return;
  }

  const placement = $("#pc-placement")?.value || "center";
  const widthPct = clamp(Number($("#pc-width-num")?.value || $("#pc-width-range")?.value) || 50, 25, 100);

  closePasteChoiceModal();
  showBusy(t("workspace.busyPlacingScreenshotTitle"), t("workspace.busyPlacingScreenshotSub"), 0.3);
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
    toast(t("toasts.screenshotPlaced", { page: pageNum }));
  } catch (err) {
    hideBusy();
    toast(t("toasts.placeScreenshotFailed", { err: err.message || err }), "err", 4200);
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
  const closeBtn = backdrop.querySelector("#pc-close-btn");
  if (closeBtn) closeBtn.setAttribute("aria-label", t("pasteModal.closeAria"));

  titleEl.textContent = isZip ? t("pasteModal.titleZip") : t("pasteModal.titleNonPdf");
  _pastePrevFocus = document.activeElement;
  _pasteModalState = { file, dims, previewUrl, choice: isZip ? "zip" : "nonpdf" };

  bodyEl.innerHTML = `
    <div class="pc-preview-strip">
      <div class="pc-thumb-box">
        <img src="${esc(previewUrl)}" alt="${esc(t("pasteModal.titleNonPdf"))}">
      </div>
      <div class="pc-preview-meta">
        <div class="pc-meta-badges">
          <span class="pc-dim-pill">${esc(t("pasteModal.dimensions", { width: dims.width, height: dims.height }))}</span>
          <span class="pc-size-pill">${fmtSize(file.size)}</span>
        </div>
        <div class="pc-name-row">
          <label for="pc-name-inp">${esc(t("pasteModal.archiveFilename"))}</label>
          <input type="text" id="pc-name-inp" value="${esc(file.name)}" spellcheck="false" dir="auto">
        </div>
      </div>
    </div>
    <div class="pc-nonpdf-card">
      ${isZip
        ? esc(t("pasteModal.zipPrompt", { count: workspace.nonPdf?.zipEntries?.length || 0 }))
        : esc(t("pasteModal.nonPdfPrompt", { format: workspace.format.toUpperCase() }))}
    </div>
  `;

  footEl.innerHTML = isZip
    ? `
      <button type="button" class="btn-outline" id="pc-cancel-btn">${esc(t("pasteModal.cancel"))}</button>
      <button type="button" class="btn-primary" id="pc-zip-append-btn">${iconSvg("plus", 15)} <span>${esc(t("pasteModal.addToZipBtn"))}</span></button>
    `
    : `
      <button type="button" class="btn-outline" id="pc-cancel-btn">${esc(t("pasteModal.cancel"))}</button>
      <button type="button" class="btn-outline" id="pc-queue-add-btn">${esc(t("pasteModal.addToQueueBtn"))}</button>
      <button type="button" class="btn-primary" id="pc-bundle-zip-btn">${esc(t("pasteModal.bundleZipBtn"))}</button>
    `;

  $("#pc-cancel-btn").onclick = closePasteChoiceModal;

  if (isZip) {
    $("#pc-zip-append-btn").onclick = async () => {
      const rawName = ($("#pc-name-inp")?.value || file.name || "Pasted_Image.png").trim();
      const ext = file.name.split(".").pop() || "png";
      const entryName = cleanName(rawName, ext);
      closePasteChoiceModal();

      showBusy(t("workspace.busyUpdatingZipTitle"), t("workspace.busyAddingEntrySub", { name: entryName }), 0.35);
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
        workspace.nonPdf.info = t("toasts.verifiedZipInfo", { count: workspace.nonPdf.zipEntries.length });
        workspace.nonPdfDirty = true;
        updateHistoryButtons();
        hideBusy();
        renderNonPdfView();
        toast(t("toasts.screenshotAddedZip", { name: uniqueName }));
      } catch (err) {
        hideBusy();
        toast(t("toasts.zipUpdateFailed", { err: err.message || err }), "err", 4200);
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
      toast(t("toasts.screenshotAddedQueue", { name: renamedFile.name }));
    };

    $("#pc-bundle-zip-btn").onclick = async () => {
      const rawName = ($("#pc-name-inp")?.value || file.name).trim();
      const ext = file.name.split(".").pop() || "png";
      const imgEntryName = cleanName(rawName, ext);
      closePasteChoiceModal();

      showBusy(t("workspace.busyCreatingZipTitle"), t("workspace.busyPackagingSub", { name: imgEntryName }), 0.35);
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
          info: t("toasts.verifiedZipInfo", { count: zipEntries.length }),
          zipEntries
        };
        workspace.nonPdfDirty = true;
        workspace.history = [];
        workspace.future = [];
        $("#ws-fn").value = zipName;
        updateHistoryButtons();
        hideBusy();
        renderWorkspace();
        toast(t("toasts.screenshotBundledZip", { name: finalImgName, zipName }));
      } catch (err) {
        hideBusy();
        toast(t("toasts.zipBundleFailed", { err: err.message || err }), "err", 4200);
      }
    };
  }

  backdrop.classList.remove("hide");
  _attachPasteModalKeyboardTrap(backdrop);
  (backdrop.querySelector("#pc-zip-append-btn") || backdrop.querySelector("#pc-bundle-zip-btn"))?.focus();
}

/* =========================================================
   Global Window Paste Listener (Ctrl+V & Win+V Universal Image Paste)
   ========================================================= */
function _extractClipboardImageSpecs(clipboardData) {
  if (!clipboardData) return { specs: [], plainText: "", htmlStr: "", hasSeparateText: false };

  const plainText = clipboardData.getData?.("text/plain") || "";
  const htmlStr = clipboardData.getData?.("text/html") || "";
  const trimmedPlain = plainText.trim();
  const specs = [];
  const seenFileRefs = new Set();
  const seenNameSizes = new Set();

  // 1. clipboardData.items (screenshots, Win+V history picks, browser "Copy image", Office apps)
  const items = [...(clipboardData.items || [])];
  for (const item of items) {
    if (!item || item.kind !== "file" || !_isImageMime(item.type)) continue;
    const f = typeof item.getAsFile === "function" ? item.getAsFile() : null;
    if (!f || f.size <= 0) continue;
    seenFileRefs.add(f);
    seenNameSizes.add(`${f.name || ""}|${f.size}`);
    specs.push({
      kind: "blob",
      blob: f,
      mime: item.type || f.type,
      name: f.name || "",
      fromExplorer: Boolean(f.name && !_isGenericClipboardImageName(f.name))
    });
  }

  // 2. clipboardData.files (Windows Explorer file copy — including empty file.type)
  const rawFiles = Array.from(clipboardData.files || []);
  for (const f of rawFiles) {
    if (!f || f.size <= 0) continue;
    if (!_isImageMime(f.type) && !_hasImageExtension(f.name)) continue;
    const key = `${f.name || ""}|${f.size}`;
    if (seenFileRefs.has(f) || seenNameSizes.has(key)) {
      const existing = specs.find(s => s.blob === f || `${s.name}|${s.blob.size}` === key);
      if (existing && f.name && !_isGenericClipboardImageName(f.name)) {
        existing.fromExplorer = true;
        existing.name = f.name;
      }
      continue;
    }
    seenFileRefs.add(f);
    seenNameSizes.add(key);
    specs.push({
      kind: "blob",
      blob: f,
      mime: f.type || _extToImageMime(f.name) || "",
      name: f.name || "",
      fromExplorer: true
    });
  }

  let htmlHasText = false;
  let singleImgSrc = "";
  let singleImgAlt = "";

  if (htmlStr && /<img\b/i.test(htmlStr)) {
    try {
      const doc = new DOMParser().parseFromString(htmlStr, "text/html");
      const imgs = [...doc.querySelectorAll("img[src]")];
      const htmlText = (doc.body?.textContent || "").replace(/\s+/g, " ").trim();
      htmlHasText = htmlText.length > 0;

      if (imgs.length === 1) {
        singleImgSrc = (imgs[0].getAttribute("src") || "").trim();
        singleImgAlt = (imgs[0].getAttribute("alt") || "").trim();
      }

      // 3. HTML fallback when no binary file is present in items or files
      if (specs.length === 0) {
        for (const imgEl of imgs) {
          const src = (imgEl.getAttribute("src") || "").trim();
          if (!src) continue;
          const alt = (imgEl.getAttribute("alt") || "").trim();
          if (/^data:image\//i.test(src)) {
            const hasParagraph = (trimmedPlain.length > 0 && trimmedPlain !== src && trimmedPlain !== alt) || htmlText.length > 0;
            if (!hasParagraph) specs.push({ kind: "dataUrl", src });
            break;
          }
          if (/^https?:\/\//i.test(src)) {
            const hasParagraph = (trimmedPlain.length > 0 && trimmedPlain !== src && trimmedPlain !== alt) || htmlText.length > 0;
            if (!hasParagraph) specs.push({ kind: "remoteUrl", src });
            break;
          }
        }
      }
    } catch {}
  }

  const hasSeparateText = trimmedPlain.length > 0 &&
    trimmedPlain !== singleImgSrc &&
    (!singleImgAlt || trimmedPlain !== singleImgAlt || htmlHasText);

  return { specs, plainText, htmlStr, hasSeparateText, htmlHasText };
}

function _decodeDataUrlToBlob(dataUrl) {
  const match = String(dataUrl).match(/^data:(image\/[^;,]+)((?:;[^,]*)*),(.*)$/i);
  if (!match) throw new Error("Invalid image data URI");
  const mime = match[1].toLowerCase();
  const params = match[2] || "";
  const payload = match[3] || "";
  if (/;base64/i.test(params)) {
    const cleanB64 = payload.replace(/\s+/g, "");
    const bin = atob(cleanB64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(payload)], { type: mime });
}

async function _fetchRemoteImageBlob(url) {
  let res;
  try {
    res = await fetch(url, { mode: "cors" });
  } catch (err) {
    const corsErr = new Error(err?.message || "Blocked by CORS");
    corsErr.isCors = true;
    throw corsErr;
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const blob = await res.blob();
  if (!blob || blob.size <= 0) {
    throw new Error("Empty image response");
  }
  return blob;
}

async function _resolveClipboardSpecsToFiles(specs) {
  const extraUsedNames = new Set();
  const normalized = [];
  for (const spec of specs) {
    if (spec.kind === "blob") {
      normalized.push(await _normalizeClipboardImageFile(spec.blob, spec.mime, spec.name, spec.fromExplorer, extraUsedNames));
    } else if (spec.kind === "dataUrl") {
      const blob = _decodeDataUrlToBlob(spec.src);
      normalized.push(await _normalizeClipboardImageFile(blob, blob.type, "", false, extraUsedNames));
    } else if (spec.kind === "remoteUrl") {
      const blob = await _fetchRemoteImageBlob(spec.src);
      normalized.push(await _normalizeClipboardImageFile(blob, blob.type, "", false, extraUsedNames));
    }
  }
  return normalized;
}

window.addEventListener("paste", async e => {
  const { specs, hasSeparateText, htmlHasText } = _extractClipboardImageSpecs(e.clipboardData);
  if (!specs.length) return; // No image in clipboard -> preserve normal text pasting everywhere

  const isPdfRichBox = _isPdfContentEditableTarget(document.activeElement) || _isPdfContentEditableTarget(e.target);
  const isTyping = _isEditableFocusTarget(document.activeElement) || _isEditableFocusTarget(e.target);
  const hasExplorerFiles = specs.some(s => s.fromExplorer);

  // If user is typing in an editable target and clipboard carries real copied text (e.g. Excel cells / web text), let normal text paste run
  if (isTyping && hasSeparateText && (!hasExplorerFiles || htmlHasText)) {
    return;
  }

  if (_isAnyBlockingModalOpen()) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  e.preventDefault();
  e.stopPropagation();

  const focusedAddedBoxEl = isPdfRichBox
    ? (document.activeElement?.closest?.(".added-text-box") || e.target?.closest?.(".added-text-box"))
    : null;

  try {
    const imageFiles = await _resolveClipboardSpecsToFiles(specs);
    if (!imageFiles.length) return;

    if (focusedAddedBoxEl && typeof isTextBoxEmpty === "function" && isTextBoxEmpty(focusedAddedBoxEl)) {
      if (typeof discardEmptyAddedBoxes === "function") discardEmptyAddedBoxes({ syncUI: true });
    }

    if (!workspace.active) {
      const staging = $("#staging-view");
      if (staging && !staging.classList.contains("hide")) {
        await _handleStagingImagePaste(imageFiles);
      }
      return;
    }

    if (workspace.format === "pdf") {
      await _openPdfPasteChoiceModal(imageFiles[0]);
    } else {
      await _openNonPdfPasteFallbackModal(imageFiles[0]);
    }
  } catch (err) {
    if (err && err.isCors) {
      toast(t("toasts.pasteImageCorsBlocked"), "err", 4800);
    } else {
      toast(t("toasts.pasteFailed", { err: err.message || err }), "err", 4200);
    }
  }
}, true);
