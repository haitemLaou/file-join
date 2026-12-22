/* pdf-esign.js – Fill & Sign, Quick Symbols, Signature/Initials Creator (Draw/Type/Upload + localStorage), Smart Form Detection */

const ESIGN_SIG_STORAGE = "filejoin_esign_signatures_v1";
const ESIGN_INIT_STORAGE = "filejoin_esign_initials_v1";

function loadSavedEsignList(kind) {
  const key = kind === "initials" ? ESIGN_INIT_STORAGE : ESIGN_SIG_STORAGE;
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveEsignList(kind, list) {
  const key = kind === "initials" ? ESIGN_INIT_STORAGE : ESIGN_SIG_STORAGE;
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {}
}

function renderEsignLeftPanelHtml() {
  const sigs = loadSavedEsignList("signature");
  const inits = loadSavedEsignList("initials");
  const sym = workspace.activeEsignSymbol || "text";
  const pendingSigId = workspace.pendingSignatureStamp?.id || null;

  const symDefs = [
    { id: "text", label: "A", title: t("esign.symTextTitle") },
    { id: "cross", label: "✕", title: t("esign.symCrossTitle") },
    { id: "check", label: "✓", title: t("esign.symCheckTitle") },
    { id: "dot", label: "•", title: t("esign.symDotTitle") },
    { id: "oval", label: "○", title: t("esign.symOvalTitle") },
    { id: "line", label: "—", title: t("esign.symLineTitle") }
  ];

  return `
    <div>
      <div class="lp-section-label">${esc(t("esign.fillSignTitle"))}</div>
      <div class="esign-symbol-bar" id="esign-sym-bar">
        ${symDefs.map(s => `
          <button type="button" class="esign-sym-btn ${!pendingSigId && sym === s.id ? "active" : ""}" data-esym="${s.id}" title="${esc(s.title)}">
            ${s.label}
          </button>
        `).join("")}
      </div>
      <div class="sub" style="margin-top:6px">
        ${esc(pendingSigId ? t("esign.hintPendingSig") : t("esign.hintDefault"))}
      </div>
    </div>

    <div>
      <div class="lp-section-label">${esc(t("esign.signatures"))}</div>
      <div class="lp-list">
        ${sigs.map(sg => `
          <div class="sig-card ${pendingSigId === sg.id ? "active" : ""}" data-sig-id="${sg.id}" data-sig-kind="signature" title="${esc(t("esign.clickPlaceSig"))}">
            <img class="sig-preview-img" src="${sg.dataUrl}" alt="${esc(t("esign.signatureWord"))}">
            <button type="button" class="btn-icon btn-xs sig-del-btn" data-del-sig="${sg.id}" data-del-kind="signature" title="${esc(t("esign.deleteSigTitle"))}">
              ${iconSvg("x", 13)}
            </button>
          </div>
        `).join("")}
        <button type="button" class="btn-outline lp-full-btn" id="esign-add-sig">
          ${iconSvg("plus", 15)}
          <span>${esc(t("esign.addSignature"))}</span>
        </button>
      </div>
    </div>

    <div>
      <div class="lp-section-label">${esc(t("esign.initials"))}</div>
      <div class="lp-list">
        ${inits.map(sg => `
          <div class="sig-card ${pendingSigId === sg.id ? "active" : ""}" data-sig-id="${sg.id}" data-sig-kind="initials" title="${esc(t("esign.clickPlaceInit"))}">
            <img class="sig-preview-img" src="${sg.dataUrl}" alt="${esc(t("esign.initialsWord"))}">
            <button type="button" class="btn-icon btn-xs sig-del-btn" data-del-sig="${sg.id}" data-del-kind="initials" title="${esc(t("esign.deleteInitTitle"))}">
              ${iconSvg("x", 13)}
            </button>
          </div>
        `).join("")}
        <button type="button" class="btn-outline lp-full-btn" id="esign-add-init">
          ${iconSvg("plus", 15)}
          <span>${esc(t("esign.addInitials"))}</span>
        </button>
      </div>
    </div>

    <div>
      <div class="lp-section-label">${esc(t("esign.smartFormTitle"))}</div>
      <div class="sub">${esc(t("esign.smartFormSub"))}</div>
    </div>
  `;
}

function wireEsignLeftPanelEvents() {
  const bar = $("#esign-sym-bar");
  if (bar) {
    bar.addEventListener("click", e => {
      const btn = e.target.closest("[data-esym]");
      if (!btn) return;
      workspace.activeEsignSymbol = btn.dataset.esym;
      workspace.pendingSignatureStamp = null;
      workspace.activeTool = "esign";
      renderLeftPanel();
      syncQuickToolsUI();
      refreshAllDocOverlays();
    });
  }

  $$(".sig-card[data-sig-id]").forEach(card => {
    card.addEventListener("click", e => {
      if (e.target.closest(".sig-del-btn")) return;
      const kind = card.dataset.sigKind;
      const list = loadSavedEsignList(kind);
      const found = list.find(s => s.id === card.dataset.sigId);
      if (!found) return;
      workspace.pendingSignatureStamp = { ...found, kind };
      workspace.activeTool = "esign";
      renderLeftPanel();
      syncQuickToolsUI();
      refreshAllDocOverlays();
      toast(t("toasts.clickPagePlaceKind", {
        kind: kind === "initials" ? t("esign.initialsLower") : t("esign.signatureLower")
      }));
    });
  });

  $$(".sig-del-btn").forEach(btn => {
    btn.addEventListener("click", async e => {
      e.stopPropagation();
      const kind = btn.dataset.delKind;
      const id = btn.dataset.delSig;
      const isInit = kind === "initials";
      const confirmed = await showConfirmDialog({
        title: isInit ? t("confirm.deleteSavedInitTitle") : t("confirm.deleteSavedSigTitle"),
        message: isInit ? t("confirm.deleteSavedInitMsg") : t("confirm.deleteSavedSigMsg"),
        confirmText: t("confirm.delete"),
        cancelText: t("confirm.cancel"),
        variant: "danger",
        icon: "trash-2"
      });
      if (!confirmed) return;

      const curList = loadSavedEsignList(kind);
      const removedIdx = curList.findIndex(s => s.id === id);
      if (removedIdx === -1) return;
      const removedItem = curList[removedIdx];
      const next = curList.filter(s => s.id !== id);
      saveEsignList(kind, next);
      if (workspace.pendingSignatureStamp?.id === id) workspace.pendingSignatureStamp = null;
      renderLeftPanel();

      toast(t(isInit ? "toasts.deletedSavedInit" : "toasts.deletedSavedSig"), "ok", 5000, {
        label: t("confirm.undoBtn"),
        onClick: () => {
          const restored = loadSavedEsignList(kind);
          if (!restored.some(s => s.id === removedItem.id)) {
            restored.splice(clamp(removedIdx, 0, restored.length), 0, removedItem);
            saveEsignList(kind, restored.slice(0, 12));
          }
          renderLeftPanel();
          toast(t(isInit ? "toasts.restoredSavedInit" : "toasts.restoredSavedSig"), "ok", 2200);
        }
      });
    });
  });

  const addSig = $("#esign-add-sig");
  if (addSig) addSig.onclick = () => openSignatureCreatorModal("signature");
  const addInit = $("#esign-add-init");
  if (addInit) addInit.onclick = () => openSignatureCreatorModal("initials");
}

/* =========================================================
   Signature & Initials Creator Modal (Draw / Type / Upload)
   ========================================================= */
function openSignatureCreatorModal(kind = "signature") {
  const isInit = kind === "initials";
  const label = isInit ? t("esign.initialsWord") : t("esign.signatureWord");
  const labelLower = isInit ? t("esign.initialsLower") : t("esign.signatureLower");

  const fontChoices = [
    { id: "script1", css: 'italic 36px "Brush Script MT", "Segoe Script", "Apple Chancery", cursive', name: "Brush Script" },
    { id: "script2", css: 'italic 32px "Lucida Handwriting", "Comic Sans MS", cursive', name: "Handwriting" },
    { id: "serif", css: 'italic 32px "Georgia", "Times New Roman", serif', name: "Classic Serif" },
    { id: "mono", css: '600 28px "Courier New", monospace', name: "Typewriter" }
  ];

  openStudioModal(
    t("esign.createTitle", { label }),
    `
      <div class="segmented" id="sig-tab-seg" style="align-self:flex-start">
        <button type="button" class="seg-btn active" data-sigtab="draw">${esc(t("esign.tabDraw"))}</button>
        <button type="button" class="seg-btn" data-sigtab="type">${esc(t("esign.tabType"))}</button>
        <button type="button" class="seg-btn" data-sigtab="upload">${esc(t("esign.tabUpload"))}</button>
      </div>

      <div class="row" style="justify-content:space-between">
        <div class="row" id="sig-ink-colors">
          <span class="sub" style="font-weight:600">${esc(t("esign.inkLabel"))}</span>
          ${["#111827", "#1E3A8A", "#2563EB", "#B91C1C"].map((c, idx) => `
            <button type="button" class="color-chip-btn ${idx === 0 ? "active" : ""}" data-ink="${c}" style="width:22px;height:22px;background:${c}"></button>
          `).join("")}
        </div>
        <button type="button" class="btn-outline btn-xs" id="sig-clear-btn">${esc(t("esign.clear"))}</button>
      </div>

      <!-- Tab 1: Draw -->
      <div id="sig-pane-draw">
        <canvas class="sig-pad-canvas" id="sig-draw-canvas" width="460" height="170"></canvas>
        <div class="sub" style="margin-top:4px">${esc(t("esign.drawHint"))}</div>
      </div>

      <!-- Tab 2: Type -->
      <div id="sig-pane-type" class="hide">
        <div class="field">
          <label for="sig-type-inp">${esc(t("esign.typeLabel", { label: labelLower }))}</label>
          <input type="text" id="sig-type-inp" value="${isInit ? "JD" : "Alex Morgan"}" placeholder="${esc(t("esign.typePlaceholder"))}" dir="auto">
        </div>
        <div class="lp-list" id="sig-font-list">
          ${fontChoices.map((fc, i) => `
            <button type="button" class="sig-font-choice ${i === 0 ? "selected" : ""}" data-fidx="${i}" style="font:${fc.css}">
              ${isInit ? "JD" : "Alex Morgan"}
            </button>
          `).join("")}
        </div>
      </div>

      <!-- Tab 3: Upload -->
      <div id="sig-pane-upload" class="hide">
        <div class="row">
          <button type="button" class="btn-outline" id="sig-up-btn">${iconSvg("upload", 15)} ${esc(t("esign.chooseFileBtn"))}</button>
          <span class="sub" id="sig-up-name">${esc(t("esign.noFileSelected"))}</span>
        </div>
        <label class="vp-toggle-row" style="padding:6px 0">
          <span>${esc(t("esign.removeWhiteBg"))}</span>
          <input type="checkbox" id="sig-remove-bg" checked>
        </label>
        <div id="sig-up-preview-wrap" class="hide" style="border:1px solid var(--border);border-radius:8px;padding:10px;background:#fff;text-align:center">
          <img id="sig-up-preview" style="max-height:110px;max-width:100%" alt="${esc(t("esign.signatureWord"))}">
        </div>
      </div>
    `,
    `
      <button type="button" class="btn-outline" id="sig-cancel">${esc(t("edit.cancel"))}</button>
      <button type="button" class="btn-blue" id="sig-save">${esc(t("esign.saveAndUse", { label }))}</button>
    `
  );

  let activeTab = "draw";
  let inkColor = "#111827";
  let selectedFontIdx = 0;
  let uploadedRawCanvas = null;
  let hasDrawn = false;

  const canvas = $("#sig-draw-canvas");
  const ctx = canvas.getContext("2d");
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 2.8;
  ctx.strokeStyle = inkColor;

  let drawing = false;
  let lastPt = null;
  const getCanvasPt = ev => {
    const r = canvas.getBoundingClientRect();
    const scaleX = canvas.width / r.width;
    const scaleY = canvas.height / r.height;
    const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return { x: (clientX - r.left) * scaleX, y: (clientY - r.top) * scaleY };
  };

  const startDraw = ev => {
    ev.preventDefault();
    drawing = true;
    hasDrawn = true;
    lastPt = getCanvasPt(ev);
    ctx.strokeStyle = inkColor;
    ctx.beginPath();
    ctx.arc(lastPt.x, lastPt.y, 1.4, 0, Math.PI * 2);
    ctx.fillStyle = inkColor;
    ctx.fill();
  };
  const moveDraw = ev => {
    if (!drawing) return;
    ev.preventDefault();
    const pt = getCanvasPt(ev);
    ctx.beginPath();
    ctx.moveTo(lastPt.x, lastPt.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPt = pt;
  };
  const endDraw = () => { drawing = false; };

  canvas.addEventListener("mousedown", startDraw);
  window.addEventListener("mousemove", moveDraw);
  window.addEventListener("mouseup", endDraw);
  canvas.addEventListener("touchstart", startDraw, { passive: false });
  canvas.addEventListener("touchmove", moveDraw, { passive: false });
  canvas.addEventListener("touchend", endDraw);

  const cleanupModal = () => {
    window.removeEventListener("mousemove", moveDraw);
    window.removeEventListener("mouseup", endDraw);
    $("#studio-modal-close").onclick = closeStudioModal;
    closeStudioModal();
  };

  $("#sig-tab-seg").addEventListener("click", e => {
    const b = e.target.closest("[data-sigtab]");
    if (!b) return;
    activeTab = b.dataset.sigtab;
    $$("#sig-tab-seg .seg-btn").forEach(x => x.classList.toggle("active", x === b));
    $("#sig-pane-draw").classList.toggle("hide", activeTab !== "draw");
    $("#sig-pane-type").classList.toggle("hide", activeTab !== "type");
    $("#sig-pane-upload").classList.toggle("hide", activeTab !== "upload");
    $("#sig-clear-btn").classList.toggle("hide", activeTab !== "draw");
  });

  $("#sig-ink-colors").addEventListener("click", e => {
    const b = e.target.closest("[data-ink]");
    if (!b) return;
    inkColor = b.dataset.ink;
    $$("#sig-ink-colors .color-chip-btn").forEach(x => x.classList.toggle("active", x === b));
    $$("#sig-font-list .sig-font-choice").forEach(x => { x.style.color = inkColor; });
  });

  $("#sig-clear-btn").onclick = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasDrawn = false;
  };

  $("#sig-type-inp").addEventListener("input", e => {
    const txt = e.target.value || (isInit ? "JD" : t("esign.signatureWord"));
    $$("#sig-font-list .sig-font-choice").forEach(b => { b.textContent = txt; });
  });

  $("#sig-font-list").addEventListener("click", e => {
    const b = e.target.closest("[data-fidx]");
    if (!b) return;
    selectedFontIdx = Number(b.dataset.fidx);
    $$("#sig-font-list .sig-font-choice").forEach(x => x.classList.toggle("selected", x === b));
  });

  const refreshUploadPreview = () => {
    if (!uploadedRawCanvas) return;
    const processed = $("#sig-remove-bg").checked
      ? removeNearWhiteFromCanvas(uploadedRawCanvas)
      : uploadedRawCanvas;
    $("#sig-up-preview").src = processed.toDataURL("image/png");
    $("#sig-up-preview-wrap").classList.remove("hide");
  };

  $("#sig-remove-bg").onchange = refreshUploadPreview;

  $("#sig-up-btn").onclick = () => {
    const inp = $("#ws-sig-img-inp");
    inp.onchange = async ev => {
      const f = ev.target.files?.[0];
      ev.target.value = "";
      if (!f) return;
      const bm = await createImageBitmap(f);
      const c = document.createElement("canvas");
      const s = Math.min(1, 700 / Math.max(bm.width, bm.height));
      c.width = Math.max(1, Math.round(bm.width * s));
      c.height = Math.max(1, Math.round(bm.height * s));
      c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
      uploadedRawCanvas = c;
      $("#sig-up-name").textContent = f.name;
      refreshUploadPreview();
    };
    inp.click();
  };

  $("#sig-cancel").onclick = cleanupModal;
  $("#studio-modal-close").onclick = cleanupModal;

  $("#sig-save").onclick = () => {
    let finalDataUrl = null;
    let ratio = 2.4;

    if (activeTab === "draw") {
      if (!hasDrawn) {
        toast(t("toasts.drawSigFirst"), "err");
        return;
      }
      const trimmed = trimCanvasTransparency(canvas);
      finalDataUrl = trimmed.toDataURL("image/png");
      ratio = trimmed.width / Math.max(1, trimmed.height);
    } else if (activeTab === "type") {
      const text = $("#sig-type-inp").value.trim();
      if (!text) {
        toast(t("toasts.typeSigFirst"), "err");
        return;
      }
      const fc = fontChoices[selectedFontIdx] || fontChoices[0];
      const tc = document.createElement("canvas");
      tc.width = 640;
      tc.height = 160;
      const tctx = tc.getContext("2d");
      tctx.font = fc.css.replace(/\d+px/, "64px");
      tctx.fillStyle = inkColor;
      tctx.textBaseline = "middle";
      tctx.fillText(text, 20, 80);
      const trimmed = trimCanvasTransparency(tc);
      finalDataUrl = trimmed.toDataURL("image/png");
      ratio = trimmed.width / Math.max(1, trimmed.height);
    } else {
      if (!uploadedRawCanvas) {
        toast(t("toasts.uploadSigFirst"), "err");
        return;
      }
      const processed = $("#sig-remove-bg").checked
        ? removeNearWhiteFromCanvas(uploadedRawCanvas)
        : uploadedRawCanvas;
      const trimmed = trimCanvasTransparency(processed);
      finalDataUrl = trimmed.toDataURL("image/png");
      ratio = trimmed.width / Math.max(1, trimmed.height);
    }

    const list = loadSavedEsignList(kind);
    const entry = {
      id: nextId("sig"),
      dataUrl: finalDataUrl,
      aspect: clamp(ratio, 0.4, 8)
    };
    list.unshift(entry);
    saveEsignList(kind, list.slice(0, 12));

    workspace.pendingSignatureStamp = { ...entry, kind };
    workspace.activeTool = "esign";
    cleanupModal();
    renderLeftPanel();
    syncQuickToolsUI();
    refreshAllDocOverlays();
    toast(t("toasts.savedSigPlace", { label: labelLower }));
  };
}

function removeNearWhiteFromCanvas(srcCanvas) {
  const c = document.createElement("canvas");
  c.width = srcCanvas.width;
  c.height = srcCanvas.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(srcCanvas, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] > 215 && d[i + 1] > 215 && d[i + 2] > 215) {
      d[i + 3] = 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function trimCanvasTransparency(srcCanvas) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const ctx = srcCanvas.getContext("2d");
  const d = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return srcCanvas;
  const pad = 8;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);
  const out = document.createElement("canvas");
  out.width = Math.max(1, sw);
  out.height = Math.max(1, sh);
  out.getContext("2d").drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

/* =========================================================
   E-Sign Page Surface & Smart Form/Table Field Hints
   ========================================================= */
async function renderEsignOverlayForPage(shell, pageModel, zoom) {
  const vp = shell.querySelector(".doc-page-viewport") || shell;
  let fieldsLayer = vp.querySelector(".page-esign-fields-layer");
  if (!fieldsLayer) {
    fieldsLayer = document.createElement("div");
    fieldsLayer.className = "page-esign-fields-layer";
    vp.appendChild(fieldsLayer);
  }
  fieldsLayer.style.zIndex = "11";
  fieldsLayer.innerHTML = "";

  let esignSurf = vp.querySelector(".page-esign-surface");
  if (esignSurf) esignSurf.remove();

  const isEsignActive = workspace.activeTool === "esign" || workspace.activeTopTab === "esign";
  if (!isEsignActive) return;

  // Render Smart Detected Form/Table Field Hints
  if (pageModel.kind === "pdf") {
    const detected = await detectWritableFormFields(pageModel);
    // Re-check mode in case user switched away while awaiting
    if (workspace.activeTool !== "esign" && workspace.activeTopTab !== "esign") return;

    for (const f of detected) {
      const box = document.createElement("div");
      box.className = "esign-detected-field";
      box.style.left = `${f.x * zoom}px`;
      box.style.top = `${f.y * zoom}px`;
      box.style.width = `${f.w * zoom}px`;
      box.style.height = `${f.h * zoom}px`;
      box.title = t("esign.detectedFieldTitle");
      box.addEventListener("click", e => {
        e.stopPropagation();
        if (workspace.pendingSignatureStamp) {
          placeSignatureAtPoint(pageModel, f.x + f.w / 2, f.y + f.h / 2);
          return;
        }
        createTextBoxInRegion(pageModel, f.x, f.y, f.w, f.h);
      });
      fieldsLayer.appendChild(box);
    }
  }

  // Only create click-to-stamp/type capture surface when E-Sign tool is engaged
  if (workspace.activeTool !== "esign") return;

  esignSurf = document.createElement("div");
  esignSurf.className = "page-esign-surface";
  esignSurf.style.position = "absolute";
  esignSurf.style.inset = "0";
  esignSurf.style.zIndex = "7";
  esignSurf.style.cursor = workspace.pendingSignatureStamp ? "copy" : "crosshair";
  vp.appendChild(esignSurf);

  esignSurf.addEventListener("click", e => {
    e.stopPropagation();
    const r = esignSurf.getBoundingClientRect();
    const ptX = clamp((e.clientX - r.left) / zoom, 4, pageModel.widthPt - 12);
    const ptY = clamp((e.clientY - r.top) / zoom, 4, pageModel.heightPt - 12);

    if (workspace.pendingSignatureStamp) {
      placeSignatureAtPoint(pageModel, ptX, ptY);
      return;
    }

    const sym = workspace.activeEsignSymbol || "text";
    if (sym === "text") {
      createTextBoxInRegion(pageModel, ptX, Math.max(4, ptY - 10), 150, 24);
      return;
    }

    ensurePageModel(pageModel);
    pushHistory();
    const defs = {
      check: { w: 20, h: 20 },
      cross: { w: 18, h: 18 },
      dot: { w: 14, h: 14 },
      oval: { w: 54, h: 26 },
      line: { w: 80, h: 10 }
    };
    const dim = defs[sym] || { w: 22, h: 22 };
    const stamp = {
      id: nextId("st"),
      symbol: sym,
      x: clamp(ptX - dim.w / 2, 0, Math.max(0, pageModel.widthPt - dim.w)),
      y: clamp(ptY - dim.h / 2, 0, Math.max(0, pageModel.heightPt - dim.h)),
      width: dim.w,
      height: dim.h,
      color: workspace.activeColor || "#111827"
    };
    pageModel.annotations.stamps.push(stamp);
    workspace.selectedItem = { kind: "stamp", pageId: pageModel.id, id: stamp.id };
    updateHistoryButtons();
    refreshDocumentPageOverlays(pageModel);
    refreshWorkspaceMeta();
  });
}

function placeSignatureAtPoint(pageModel, cx, cy) {
  const pending = workspace.pendingSignatureStamp;
  if (!pending) return;
  ensurePageModel(pageModel);
  pushHistory();
  const baseH = pending.kind === "initials" ? 36 : 48;
  const w = clamp(baseH * (pending.aspect || 2.2), 36, Math.min(240, pageModel.widthPt - 16));
  const h = w / (pending.aspect || 2.2);
  const sg = {
    id: nextId("sg"),
    dataUrl: pending.dataUrl,
    kind: pending.kind || "signature",
    x: clamp(cx - w / 2, 4, Math.max(4, pageModel.widthPt - w - 4)),
    y: clamp(cy - h / 2, 4, Math.max(4, pageModel.heightPt - h - 4)),
    width: w,
    height: h
  };
  pageModel.annotations.signatures.push(sg);
  workspace.pendingSignatureStamp = null;
  workspace.activeTool = "hand";
  workspace.selectedItem = { kind: "signature", pageId: pageModel.id, id: sg.id };
  renderLeftPanel();
  syncQuickToolsUI();
  updateHistoryButtons();
  refreshAllDocOverlays();
  refreshWorkspaceMeta();
  toast(t("toasts.sigPlaced"));
}

function createTextBoxInRegion(pageModel, x, y, w, h) {
  ensurePageModel(pageModel);
  if (typeof discardEmptyAddedBoxes === "function") discardEmptyAddedBoxes({ syncUI: false });
  const preSnap = captureSnapshot();
  const box = {
    id: nextId("box"),
    x: clamp(x, 2, Math.max(2, pageModel.widthPt - 60)),
    y: clamp(y, 2, Math.max(2, pageModel.heightPt - 24)),
    width: clamp(w, 60, pageModel.widthPt - x),
    height: clamp(h, 22, 120),
    text: "",
    runs: [],
    fontSize: 12,
    fontFamily: "Helvetica",
    bold: false,
    italic: false,
    color: workspace.activeColor || "#111827",
    displayMode: "text",
    letterSpacing: 0
  };
  pageModel.textEdits.addedBoxes.push(box);
  if (typeof _registerPendingEmptyBox === "function") _registerPendingEmptyBox(pageModel.id, box.id, preSnap);
  workspace.activePageId = pageModel.id;
  workspace.activeTool = "add-text";
  workspace.toolMode = "edit-text";
  workspace.textSubTool = "add";
  workspace.selectedItem = { kind: "addedBox", pageId: pageModel.id, id: box.id };
  syncQuickToolsUI();
  updateHistoryButtons();
  refreshAllDocOverlays().then(() => {
    const content = document.querySelector(`.added-text-box[data-box-id="${box.id}"] .added-box-content`);
    if (content) {
      try { content.focus({ preventScroll: true }); } catch { content.focus(); }
    }
  });
  refreshWorkspaceMeta();
}
