/* pdf-watermark-hf.js – Headers/Footers, Watermarks, Protect/Metadata, Compress, Extract & Combine Modals */

function openStudioModal(title, bodyHtml, footHtml = "") {
  const backdrop = $("#studio-modal-backdrop");
  const modalEl = $("#studio-modal");
  const closeBtn = $("#studio-modal-close");
  const titleEl = $("#studio-modal-title");
  const bodyEl = $("#studio-modal-body");
  const footEl = $("#studio-modal-foot");
  if (!backdrop) return;
  if (modalEl) modalEl.classList.remove("folder-modal-wide");
  if (closeBtn) closeBtn.onclick = closeStudioModal;
  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  if (footHtml) {
    footEl.innerHTML = footHtml;
    footEl.classList.remove("hide");
  } else {
    footEl.innerHTML = "";
    footEl.classList.add("hide");
  }
  backdrop.classList.remove("hide");
  hydrateIcons();
}

function closeStudioModal() {
  if (typeof closeFolderFilePreview === "function") {
    closeFolderFilePreview();
  }
  if (typeof activeFolderModalState !== "undefined" && activeFolderModalState) {
    revokeUnselectedModalUrls(activeFolderModalState.items);
    activeFolderModalState = null;
  }
  const backdrop = $("#studio-modal-backdrop");
  const modalEl = $("#studio-modal");
  if (modalEl) modalEl.classList.remove("folder-modal-wide");
  if (backdrop) backdrop.classList.add("hide");
}

function parsePageRange(rangeStr, totalPages) {
  const raw = String(rangeStr || "").trim();
  const set = new Set();
  if (!raw || raw.toLowerCase() === "all") {
    for (let i = 1; i <= totalPages; i++) set.add(i);
    return set;
  }
  const parts = raw.split(",");
  for (const part of parts) {
    const p = part.trim();
    if (!p) continue;
    const m = p.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = clamp(Number(m[1]), 1, totalPages);
      const b = clamp(Number(m[2]), 1, totalPages);
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let i = lo; i <= hi; i++) set.add(i);
    } else if (/^\d+$/.test(p)) {
      const num = Number(p);
      if (num >= 1 && num <= totalPages) set.add(num);
    }
  }
  return set;
}

function resolveHfTokens(template, pageNum, totalPages) {
  if (!template) return "";
  const today = new Date().toLocaleDateString();
  const docName = (workspace.filename || "document.pdf").replace(/\.pdf$/i, "");
  return String(template)
    .replace(/\{\{\s*page\s*\}\}/gi, String(pageNum))
    .replace(/\{\{\s*total\s*\}\}/gi, String(totalPages))
    .replace(/\{\{\s*date\s*\}\}/gi, today)
    .replace(/\{\{\s*filename\s*\}\}/gi, docName);
}

function renderPageHeaderFooterLayer(hfLayer, pgModel, pageIndex, totalPages, zoom) {
  hfLayer.innerHTML = "";
  const hf = workspace.documentSettings.headerFooter;
  if (!hf) return;

  const pageNum = pageIndex + 1;
  const matched = parsePageRange(hf.pageRange, totalPages);
  if (!matched.has(pageNum)) return;

  const eff = getEffectivePageSize(pgModel);
  const margin = (Number(hf.margin) || 24) * zoom;
  const fs = (Number(hf.fontSize) || 10) * zoom;
  const font = buildCssFont(hf.fontFamily || "Helvetica", fs, false, false);
  const color = hf.color || "#475569";

  const makeSlot = (text, topPx, bottomPx, align) => {
    const resolved = resolveHfTokens(text, pageNum, totalPages);
    if (!resolved) return;
    const div = document.createElement("div");
    div.style.position = "absolute";
    div.style.left = `${(eff.offsetX + (Number(hf.margin) || 24)) * zoom}px`;
    div.style.width = `${Math.max(20, (eff.widthPt - 2 * (Number(hf.margin) || 24)) * zoom)}px`;
    if (topPx !== null) div.style.top = `${eff.offsetY * zoom + topPx}px`;
    if (bottomPx !== null) div.style.top = `${(eff.offsetY + eff.heightPt) * zoom - bottomPx - fs * 1.2}px`;
    div.style.textAlign = align;
    div.style.font = font;
    div.style.color = color;
    div.style.whiteSpace = "nowrap";
    div.style.overflow = "hidden";
    div.style.textOverflow = "ellipsis";
    div.textContent = resolved;
    hfLayer.appendChild(div);
  };

  makeSlot(hf.headerLeft, margin, null, "left");
  makeSlot(hf.headerCenter, margin, null, "center");
  makeSlot(hf.headerRight, margin, null, "right");
  makeSlot(hf.footerLeft, null, margin, "left");
  makeSlot(hf.footerCenter, null, margin, "center");
  makeSlot(hf.footerRight, null, margin, "right");
}

function renderPageWatermarkLayer(wmLayer, pgModel, pageIndex, totalPages, zoom) {
  wmLayer.innerHTML = "";
  const wm = workspace.documentSettings.watermark;
  if (!wm) return;

  const pageNum = pageIndex + 1;
  const matched = parsePageRange(wm.pageRange, totalPages);
  if (!matched.has(pageNum)) return;

  const eff = getEffectivePageSize(pgModel);
  const box = document.createElement("div");
  box.style.position = "absolute";
  box.style.left = `${eff.offsetX * zoom}px`;
  box.style.top = `${eff.offsetY * zoom}px`;
  box.style.width = `${eff.widthPt * zoom}px`;
  box.style.height = `${eff.heightPt * zoom}px`;
  box.style.overflow = "hidden";
  box.style.pointerEvents = "none";
  box.style.opacity = String(clamp(Number(wm.opacity) || 0.22, 0.05, 1));

  const angle = Number(wm.angle ?? -35);

  const createStampEl = () => {
    if (wm.mode === "image" && wm.imageDataUrl) {
      const img = document.createElement("img");
      img.src = wm.imageDataUrl;
      const scaleW = clamp(Number(wm.imageScale) || 40, 10, 95) / 100;
      img.style.width = `${eff.widthPt * scaleW * zoom}px`;
      img.style.height = "auto";
      img.style.transform = `rotate(${angle}deg)`;
      img.style.userSelect = "none";
      return img;
    }
    const span = document.createElement("div");
    const fs = (Number(wm.fontSize) || 48) * zoom;
    span.style.font = buildCssFont(wm.fontFamily || "Helvetica", fs, true, false);
    span.style.color = wm.color || "#64748B";
    span.style.whiteSpace = "nowrap";
    span.style.transform = `rotate(${angle}deg)`;
    span.style.userSelect = "none";
    span.textContent = wm.text || "CONFIDENTIAL";
    return span;
  };

  if (wm.placement === "tile") {
    box.style.display = "grid";
    box.style.gridTemplateColumns = "repeat(2, 1fr)";
    box.style.gridTemplateRows = "repeat(3, 1fr)";
    box.style.placeItems = "center";
    for (let i = 0; i < 6; i++) box.appendChild(createStampEl());
  } else {
    box.style.display = "flex";
    box.style.alignItems = "center";
    box.style.justifyContent = "center";
    box.appendChild(createStampEl());
  }

  wmLayer.appendChild(box);
}

/* =========================================================
   Header & Footer Modal
   ========================================================= */
function openHeaderFooterModal() {
  const cur = workspace.documentSettings.headerFooter || {
    headerLeft: "",
    headerCenter: "",
    headerRight: "",
    footerLeft: "",
    footerCenter: "Page {{page}} of {{total}}",
    footerRight: "",
    fontFamily: "Helvetica",
    fontSize: 10,
    margin: 24,
    color: "#475569",
    pageRange: "all"
  };

  openStudioModal(
    t("edit.hfModalTitle"),
    `
      <div class="row" style="gap:6px">
        <span class="sub" style="font-weight:600">${esc(t("edit.hfTokenHint"))}</span>
        <button type="button" class="btn-outline btn-xs hf-tok" data-tok="{{page}}">{{page}}</button>
        <button type="button" class="btn-outline btn-xs hf-tok" data-tok="{{total}}">{{total}}</button>
        <button type="button" class="btn-outline btn-xs hf-tok" data-tok="{{date}}">{{date}}</button>
        <button type="button" class="btn-outline btn-xs hf-tok" data-tok="{{filename}}">{{filename}}</button>
      </div>
      <div class="lp-section-label">${esc(t("edit.hfHeaderText"))}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
        <div><label>${esc(t("edit.hfLeft"))}</label><input type="text" class="hf-inp" id="hf-hl" value="${esc(cur.headerLeft)}" dir="auto"></div>
        <div><label>${esc(t("edit.hfCenter"))}</label><input type="text" class="hf-inp" id="hf-hc" value="${esc(cur.headerCenter)}" dir="auto"></div>
        <div><label>${esc(t("edit.hfRight"))}</label><input type="text" class="hf-inp" id="hf-hr" value="${esc(cur.headerRight)}" dir="auto"></div>
      </div>
      <div class="lp-section-label">${esc(t("edit.hfFooterText"))}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
        <div><label>${esc(t("edit.hfLeft"))}</label><input type="text" class="hf-inp" id="hf-fl" value="${esc(cur.footerLeft)}" dir="auto"></div>
        <div><label>${esc(t("edit.hfCenter"))}</label><input type="text" class="hf-inp" id="hf-fc" value="${esc(cur.footerCenter)}" dir="auto"></div>
        <div><label>${esc(t("edit.hfRight"))}</label><input type="text" class="hf-inp" id="hf-fr" value="${esc(cur.footerRight)}" dir="auto"></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:8px">
        <div>
          <label>${esc(t("edit.hfFont"))}</label>
          <select id="hf-font">
            <option value="Helvetica" ${cur.fontFamily === "Helvetica" ? "selected" : ""}>Helvetica</option>
            <option value="Times" ${cur.fontFamily === "Times" ? "selected" : ""}>Times</option>
            <option value="Courier" ${cur.fontFamily === "Courier" ? "selected" : ""}>Courier</option>
          </select>
        </div>
        <div><label>${esc(t("edit.hfSizePt"))}</label><input type="number" id="hf-size" min="7" max="24" value="${cur.fontSize}"></div>
        <div><label>${esc(t("edit.hfMarginPt"))}</label><input type="number" id="hf-margin" min="10" max="72" value="${cur.margin}"></div>
        <div><label>${esc(t("edit.hfColor"))}</label><input type="color" id="hf-color" value="${cur.color}" style="width:100%;height:34px;border:1px solid var(--border);border-radius:8px;padding:2px"></div>
      </div>
      <div class="field" style="margin:0">
        <label for="hf-range">${esc(t("edit.hfPageRange"))}</label>
        <input type="text" id="hf-range" value="${esc(cur.pageRange || "all")}" dir="ltr">
      </div>
    `,
    `
      ${workspace.documentSettings.headerFooter ? `<button type="button" class="btn-danger-ghost" id="hf-remove">${esc(t("confirm.remove"))}</button>` : ""}
      <button type="button" class="btn-outline" id="hf-cancel">${esc(t("edit.cancel"))}</button>
      <button type="button" class="btn-blue" id="hf-apply">${esc(t("edit.hfApply"))}</button>
    `
  );

  let lastInput = $("#hf-fc");
  $$(".hf-inp").forEach(inp => inp.addEventListener("focus", () => { lastInput = inp; }));
  $$(".hf-tok").forEach(btn => {
    btn.addEventListener("click", () => {
      if (!lastInput) return;
      const start = lastInput.selectionStart ?? lastInput.value.length;
      const end = lastInput.selectionEnd ?? lastInput.value.length;
      lastInput.value = lastInput.value.slice(0, start) + btn.dataset.tok + lastInput.value.slice(end);
      lastInput.focus();
    });
  });

  $("#hf-cancel").onclick = closeStudioModal;
  const remBtn = $("#hf-remove");
  if (remBtn) {
    remBtn.onclick = async () => {
      const ok = await showConfirmDialog({
        title: t("confirm.removeHfTitle"),
        message: t("confirm.removeHfMsg"),
        confirmText: t("confirm.remove"),
        cancelText: t("confirm.cancel"),
        variant: "danger",
        icon: "trash-2"
      });
      if (!ok) return;
      pushHistory();
      workspace.documentSettings.headerFooter = null;
      closeStudioModal();
      updateHistoryButtons();
      refreshAllDocOverlays();
      showWorkspaceUndoToast(t("toasts.hfRemoved"));
    };
  }
  $("#hf-apply").onclick = () => {
    const next = {
      headerLeft: $("#hf-hl").value,
      headerCenter: $("#hf-hc").value,
      headerRight: $("#hf-hr").value,
      footerLeft: $("#hf-fl").value,
      footerCenter: $("#hf-fc").value,
      footerRight: $("#hf-fr").value,
      fontFamily: $("#hf-font").value,
      fontSize: clamp(Number($("#hf-size").value) || 10, 7, 24),
      margin: clamp(Number($("#hf-margin").value) || 24, 10, 72),
      color: $("#hf-color").value || "#475569",
      pageRange: $("#hf-range").value.trim() || "all"
    };
    const hasAny = [next.headerLeft, next.headerCenter, next.headerRight, next.footerLeft, next.footerCenter, next.footerRight].some(s => s.trim());
    pushHistory();
    workspace.documentSettings.headerFooter = hasAny ? next : null;
    closeStudioModal();
    updateHistoryButtons();
    refreshAllDocOverlays();
    toast(hasAny ? t("toasts.hfApplied") : t("toasts.hfCleared"));
  };
}

/* =========================================================
   Watermark Modal
   ========================================================= */
function openWatermarkModal() {
  const defaultWmText = t("edit.wmDefaultText");
  const cur = workspace.documentSettings.watermark || {
    mode: "text",
    text: defaultWmText,
    imageDataUrl: null,
    imageType: "png",
    imageScale: 42,
    opacity: 0.25,
    fontSize: 52,
    fontFamily: "Helvetica",
    angle: -35,
    color: "#DC2626",
    placement: "center",
    pageRange: "all"
  };
  let tempImgUrl = cur.imageDataUrl;
  let tempImgType = cur.imageType || "png";

  openStudioModal(
    t("edit.wmModalTitle"),
    `
      <div class="segmented" id="wm-mode-seg" style="align-self:flex-start">
        <button type="button" class="seg-btn ${cur.mode === "text" ? "active" : ""}" data-wmmode="text">${esc(t("edit.wmTextMode"))}</button>
        <button type="button" class="seg-btn ${cur.mode === "image" ? "active" : ""}" data-wmmode="image">${esc(t("edit.wmImageMode"))}</button>
      </div>
      <div id="wm-text-fields" class="${cur.mode === "image" ? "hide" : ""}">
        <div class="field">
          <label for="wm-text">${esc(t("edit.wmTextLabel"))}</label>
          <input type="text" id="wm-text" value="${esc(cur.text || defaultWmText)}" dir="auto">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
          <div><label>${esc(t("edit.hfSizePt"))}</label><input type="number" id="wm-size" min="16" max="140" value="${cur.fontSize || 52}"></div>
          <div>
            <label>${esc(t("edit.hfFont"))}</label>
            <select id="wm-font">
              <option value="Helvetica" ${cur.fontFamily === "Helvetica" ? "selected" : ""}>Helvetica</option>
              <option value="Times" ${cur.fontFamily === "Times" ? "selected" : ""}>Times</option>
              <option value="Courier" ${cur.fontFamily === "Courier" ? "selected" : ""}>Courier</option>
            </select>
          </div>
          <div><label>${esc(t("edit.hfColor"))}</label><input type="color" id="wm-color" value="${cur.color || "#DC2626"}" style="width:100%;height:34px;border:1px solid var(--border);border-radius:8px;padding:2px"></div>
        </div>
      </div>
      <div id="wm-img-fields" class="${cur.mode === "image" ? "" : "hide"}">
        <div class="row">
          <button type="button" class="btn-outline btn-sm" id="wm-pick-img">${iconSvg("upload", 14)} ${esc(t("edit.wmChooseImg"))}</button>
          <span class="sub" id="wm-img-status">${esc(tempImgUrl ? t("edit.wmImgLoaded") : t("edit.wmNoImg"))}</span>
        </div>
        <div class="field" style="margin-top:8px">
          <label>${esc(t("edit.wmImgWidth"))} <span id="wm-imgscale-lbl">${cur.imageScale || 42}%</span></label>
          <input type="range" id="wm-imgscale" min="12" max="90" value="${cur.imageScale || 42}" style="width:100%">
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div>
          <label>${esc(t("edit.wmOpacity"))} <span id="wm-op-lbl">${Math.round((cur.opacity || 0.25) * 100)}%</span></label>
          <input type="range" id="wm-opacity" min="5" max="100" value="${Math.round((cur.opacity || 0.25) * 100)}" style="width:100%">
        </div>
        <div>
          <label>${esc(t("edit.wmAngle"))} <span id="wm-ang-lbl">${cur.angle ?? -35}°</span></label>
          <input type="range" id="wm-angle" min="-45" max="45" value="${cur.angle ?? -35}" style="width:100%">
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div>
          <label>${esc(t("edit.wmPlacement"))}</label>
          <select id="wm-place">
            <option value="center" ${cur.placement !== "tile" ? "selected" : ""}>${esc(t("edit.wmCentered"))}</option>
            <option value="tile" ${cur.placement === "tile" ? "selected" : ""}>${esc(t("edit.wmTiled"))}</option>
          </select>
        </div>
        <div>
          <label>${esc(t("edit.wmPageRange"))}</label>
          <input type="text" id="wm-range" value="${esc(cur.pageRange || "all")}" placeholder="all, 1-3, 5" dir="ltr">
        </div>
      </div>
    `,
    `
      ${workspace.documentSettings.watermark ? `<button type="button" class="btn-danger-ghost" id="wm-remove">${esc(t("confirm.remove"))}</button>` : ""}
      <button type="button" class="btn-outline" id="wm-cancel">${esc(t("edit.cancel"))}</button>
      <button type="button" class="btn-blue" id="wm-apply">${esc(t("edit.wmApply"))}</button>
    `
  );

  let mode = cur.mode || "text";
  $("#wm-mode-seg").addEventListener("click", e => {
    const b = e.target.closest("[data-wmmode]");
    if (!b) return;
    mode = b.dataset.wmmode;
    $$("#wm-mode-seg .seg-btn").forEach(x => x.classList.toggle("active", x === b));
    $("#wm-text-fields").classList.toggle("hide", mode !== "text");
    $("#wm-img-fields").classList.toggle("hide", mode !== "image");
  });

  $("#wm-opacity").oninput = e => { $("#wm-op-lbl").textContent = `${e.target.value}%`; };
  $("#wm-angle").oninput = e => { $("#wm-ang-lbl").textContent = `${e.target.value}°`; };
  $("#wm-imgscale").oninput = e => { $("#wm-imgscale-lbl").textContent = `${e.target.value}%`; };

  $("#wm-pick-img").onclick = () => {
    const inp = $("#ws-wm-img-inp");
    inp.onchange = async ev => {
      const f = ev.target.files?.[0];
      if (!f) return;
      tempImgUrl = await fileToNormalizedPngDataUrl(f);
      tempImgType = "png";
      $("#wm-img-status").textContent = f.name;
      ev.target.value = "";
    };
    inp.click();
  };

  $("#wm-cancel").onclick = closeStudioModal;
  const remBtn = $("#wm-remove");
  if (remBtn) {
    remBtn.onclick = async () => {
      const ok = await showConfirmDialog({
        title: t("confirm.removeWmTitle"),
        message: t("confirm.removeWmMsg"),
        confirmText: t("confirm.remove"),
        cancelText: t("confirm.cancel"),
        variant: "danger",
        icon: "trash-2"
      });
      if (!ok) return;
      pushHistory();
      workspace.documentSettings.watermark = null;
      closeStudioModal();
      updateHistoryButtons();
      refreshAllDocOverlays();
      showWorkspaceUndoToast(t("toasts.wmRemoved"));
    };
  }
  $("#wm-apply").onclick = () => {
    if (mode === "image" && !tempImgUrl) {
      toast(t("toasts.wmPickImgFirst"), "err");
      return;
    }
    pushHistory();
    workspace.documentSettings.watermark = {
      mode,
      text: $("#wm-text").value || t("edit.wmDefaultText"),
      imageDataUrl: tempImgUrl,
      imageType: tempImgType,
      imageScale: clamp(Number($("#wm-imgscale").value) || 42, 10, 95),
      opacity: clamp(Number($("#wm-opacity").value) / 100, 0.05, 1),
      fontSize: clamp(Number($("#wm-size").value) || 52, 16, 140),
      fontFamily: $("#wm-font").value,
      angle: clamp(Number($("#wm-angle").value), -45, 45),
      color: $("#wm-color").value || "#DC2626",
      placement: $("#wm-place").value,
      pageRange: $("#wm-range").value.trim() || "all"
    };
    closeStudioModal();
    updateHistoryButtons();
    refreshAllDocOverlays();
    toast(t("toasts.wmApplied"));
  };
}

/* =========================================================
   Protect / Flatten / Metadata Modal
   ========================================================= */
function openProtectModal() {
  const md = workspace.documentSettings.metadata || { title: "", author: "", subject: "", keywords: "", stripExisting: false };
  const flatten = !!workspace.documentSettings.flattenOnExport;

  openStudioModal(
    t("edit.protModalTitle"),
    `
      <div class="lp-section-label">${esc(t("edit.protVisualSection"))}</div>
      <div class="row" style="justify-content:space-between;padding:8px 10px;border:1px solid var(--border);border-radius:10px">
        <div>
          <div class="pop-item-title">${esc(t("edit.protWatermarkOverlay"))}</div>
          <div class="pop-item-sub">${esc(workspace.documentSettings.watermark ? t("edit.protWmActive") : t("edit.protWmNone"))}</div>
        </div>
        <button type="button" class="btn-outline btn-sm" id="prot-open-wm">${esc(t("edit.protConfigure"))}</button>
      </div>
      <label class="vp-toggle-row" style="border:1px solid var(--border);border-radius:10px;padding:10px">
        <div>
          <div class="pop-item-title">${esc(t("edit.protFlattenTitle"))}</div>
          <div class="pop-item-sub">${esc(t("edit.protFlattenSub"))}</div>
        </div>
        <input type="checkbox" id="prot-flatten" ${flatten ? "checked" : ""}>
      </label>
      <div class="lp-section-label">${esc(t("edit.protMetadataSection"))}</div>
      <label class="vp-toggle-row" style="padding:2px 0">
        <span>${esc(t("edit.protStripMeta"))}</span>
        <input type="checkbox" id="prot-strip" ${md.stripExisting ? "checked" : ""}>
      </label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div><label>${esc(t("edit.protTitle"))}</label><input type="text" id="prot-title" value="${esc(md.title || "")}" dir="auto"></div>
        <div><label>${esc(t("edit.protAuthor"))}</label><input type="text" id="prot-author" value="${esc(md.author || "")}" dir="auto"></div>
        <div><label>${esc(t("edit.protSubject"))}</label><input type="text" id="prot-subject" value="${esc(md.subject || "")}" dir="auto"></div>
        <div><label>${esc(t("edit.protKeywords"))}</label><input type="text" id="prot-keywords" value="${esc(md.keywords || "")}" dir="auto"></div>
      </div>
    `,
    `
      <button type="button" class="btn-outline" id="prot-cancel">${esc(t("edit.cancel"))}</button>
      <button type="button" class="btn-blue" id="prot-save">${esc(t("edit.protSave"))}</button>
    `
  );

  $("#prot-open-wm").onclick = () => { closeStudioModal(); openWatermarkModal(); };
  $("#prot-cancel").onclick = closeStudioModal;
  $("#prot-save").onclick = () => {
    pushHistory();
    workspace.documentSettings.flattenOnExport = $("#prot-flatten").checked;
    workspace.documentSettings.metadata = {
      stripExisting: $("#prot-strip").checked,
      title: $("#prot-title").value.trim(),
      author: $("#prot-author").value.trim(),
      subject: $("#prot-subject").value.trim(),
      keywords: $("#prot-keywords").value.trim()
    };
    closeStudioModal();
    updateHistoryButtons();
    toast(t("toasts.protUpdated"));
  };
}

/* =========================================================
   Client-Side Compress PDF Helpers & Modal
   ========================================================= */
async function buildCompressedPdfBytesFromPreset(dpi, quality, onProgress = () => {}) {
  const scale = (Number(dpi) || 110) / 72;
  const q = clamp(Number(quality) || 0.72, 0.2, 0.98);
  const { PDFDocument } = PDFLib;
  const doc = await PDFDocument.create();
  for (let i = 0; i < workspace.pages.length; i++) {
    onProgress(i / Math.max(1, workspace.pages.length), t("workspace.busyCompressingPage", { cur: i + 1, total: workspace.pages.length }));
    await tick();
    const pg = workspace.pages[i];
    const eff = getEffectivePageSize(pg);
    const canvas = await renderCompositePageCanvas(pg, i, workspace.pages.length, scale);
    const jpgBuf = await new Promise(r => canvas.toBlob(b => b.arrayBuffer().then(r), "image/jpeg", q));
    const emb = await doc.embedJpg(new Uint8Array(jpgBuf));
    const outPage = doc.addPage([eff.widthPt, eff.heightPt]);
    outPage.drawImage(emb, { x: 0, y: 0, width: eff.widthPt, height: eff.heightPt });
  }
  return new Uint8Array(await doc.save());
}

async function applyCompressedPdfBytesToWorkspace(bytes) {
  const fakeFile = new File([bytes], workspace.filename || "compressed.pdf", { type: "application/pdf" });
  const newPages = await ingestFilesAsPdfSources([{ id: ++uid, file: fakeFile, name: fakeFile.name, size: fakeFile.size, kind: "pdf" }]);
  pushHistory();
  workspace.pages = newPages;
  workspace.documentSettings.headerFooter = null;
  workspace.documentSettings.watermark = null;
  workspace.activePageId = newPages[0]?.id || null;
  updateHistoryButtons();
}

async function openCompressModal(options = {}) {
  if (!workspace.pages.length) {
    toast(t("toasts.noPagesCompress"), "err");
    return;
  }

  const presets = {
    low: { label: t("edit.cmpLowLabel"), dpi: 150, quality: 0.88, desc: t("edit.cmpLowDesc") },
    medium: { label: t("edit.cmpMedLabel"), dpi: 110, quality: 0.72, desc: t("edit.cmpMedDesc") },
    high: { label: t("edit.cmpHighLabel"), dpi: 80, quality: 0.50, desc: t("edit.cmpHighDesc") }
  };

  let initialPreset = options.defaultPreset && presets[options.defaultPreset] ? options.defaultPreset : "medium";
  if (options.targetBytes && workspace.pages.length) {
    initialPreset = "high";
  }

  openStudioModal(
    t("edit.cmpModalTitle"),
    `
      <div class="sub">${esc(t("edit.cmpDesc"))}</div>
      <div class="lp-list" id="cmp-presets">
        ${Object.entries(presets).map(([k, p]) => `
          <label class="convert-card ${k === initialPreset ? "selected" : ""}" data-preset="${k}">
            <div class="convert-card-head">
              <input type="radio" name="cmp-lvl" value="${k}" ${k === initialPreset ? "checked" : ""}>
              <div>
                <div class="pop-item-title">${esc(p.label)}</div>
                <div class="pop-item-sub">${esc(p.desc)}</div>
              </div>
            </div>
          </label>
        `).join("")}
      </div>
      <div style="background:var(--surface-sub);border:1px solid var(--border);border-radius:10px;padding:12px;display:flex;justify-content:space-between;align-items:center">
        <div>
          <div class="sub">${esc(t("edit.cmpBefore"))}</div>
          <div style="font-weight:700;font-size:15px" id="cmp-before">${esc(t("edit.cmpCalculating"))}</div>
        </div>
        <div class="rtl-flip-ico" style="font-size:18px;color:var(--muted)">→</div>
        <div style="text-align:end">
          <div class="sub">${esc(t("edit.cmpAfter"))}</div>
          <div style="font-weight:700;font-size:15px;color:var(--ok)" id="cmp-after">${esc(t("edit.cmpCalculating"))}</div>
        </div>
      </div>
    `,
    `
      <button type="button" class="btn-outline" id="cmp-cancel">${esc(t("edit.cancel"))}</button>
      <button type="button" class="btn-outline" id="cmp-apply-ws">${esc(t("edit.cmpApplyWs"))}</button>
      <button type="button" class="btn-primary" id="cmp-download">${esc(t("edit.cmpDownload"))}</button>
    `
  );

  let selectedLevel = initialPreset;
  let beforeBytes = 0;

  const estimateSizes = async () => {
    try {
      if (!beforeBytes) {
        const curRes = await compileWorkspacePdf(() => {});
        beforeBytes = curRes.blob.size;
      }
      if ($("#cmp-before")) $("#cmp-before").textContent = fmtSize(beforeBytes);
      const p = presets[selectedLevel];
      const samplePg = workspace.pages[0];
      const eff = getEffectivePageSize(samplePg);
      const scale = p.dpi / 72;
      const c = await renderCompositePageCanvas(samplePg, 0, workspace.pages.length, scale);
      const jpgBlob = await new Promise(r => c.toBlob(r, "image/jpeg", p.quality));
      const estTotal = Math.round((jpgBlob?.size || (eff.widthPt * eff.heightPt * 0.1)) * workspace.pages.length * 1.03);
      if ($("#cmp-after")) {
        const pct = beforeBytes > 0 ? Math.round(((beforeBytes - estTotal) / beforeBytes) * 100) : 0;
        $("#cmp-after").textContent = `${fmtSize(estTotal)}${pct > 0 ? ` (-${pct}%)` : ""}`;
      }
    } catch {
      if ($("#cmp-before")) $("#cmp-before").textContent = t("edit.cmpReady");
      if ($("#cmp-after")) $("#cmp-after").textContent = t("edit.cmpVaries");
    }
  };

  $("#cmp-presets").addEventListener("click", e => {
    const card = e.target.closest("[data-preset]");
    if (!card) return;
    selectedLevel = card.dataset.preset;
    $$("#cmp-presets .convert-card").forEach(c => c.classList.toggle("selected", c === card));
    card.querySelector("input").checked = true;
    estimateSizes();
  });

  estimateSizes();

  const buildCompressedPdfBytes = () => {
    const p = presets[selectedLevel];
    return buildCompressedPdfBytesFromPreset(p.dpi, p.quality, (pct, msg) => updateBusy(pct, msg));
  };

  $("#cmp-cancel").onclick = closeStudioModal;
  $("#cmp-download").onclick = async () => {
    closeStudioModal();
    showBusy(t("workspace.busyCompressingPdfTitle"), t("workspace.busyCompressingSub"), 0);
    try {
      const bytes = await buildCompressedPdfBytes();
      const outName = cleanName(($("#ws-fn").value || workspace.filename).replace(/\.pdf$/i, "") + "_compressed", "pdf");
      const blob = new Blob([bytes], { type: "application/pdf" });
      hideBusy();
      await triggerDownload(outName, blob);
      toast(t("toasts.downloadedFile", { name: outName, size: fmtSize(blob.size) }));
    } catch (err) {
      hideBusy();
      toast(t("toasts.compFailed", { err: err.message || err }), "err");
    }
  };

  $("#cmp-apply-ws").onclick = async () => {
    closeStudioModal();
    showBusy(t("workspace.busyApplyingCompTitle"), t("workspace.busyUpdatingPagesSub"), 0);
    try {
      const bytes = await buildCompressedPdfBytes();
      await applyCompressedPdfBytesToWorkspace(bytes);
      hideBusy();
      await renderWorkspace();
      toast(t("toasts.compressedWs", { size: fmtSize(bytes.length) }));
    } catch (err) {
      hideBusy();
      toast(t("toasts.compFailed", { err: err.message || err }), "err");
    }
  };
}

/* =========================================================
   Extract Page(s) Modal
   ========================================================= */
function openExtractPagesModal(defaultRange = null) {
  if (!workspace.pages.length) return;
  const activeIdx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
  const initialRange = defaultRange || String(activeIdx + 1);

  openStudioModal(
    t("edit.extModalTitle"),
    `
      <div class="field">
        <label for="ext-range">${esc(t("edit.extRangeLabel", { max: workspace.pages.length }))}</label>
        <input type="text" id="ext-range" value="${esc(initialRange)}" dir="ltr">
      </div>
      <label class="vp-toggle-row" style="padding:4px 0">
        <span>${esc(t("edit.extDeleteAfter"))}</span>
        <input type="checkbox" id="ext-del-after">
      </label>
    `,
    `
      <button type="button" class="btn-outline" id="ext-cancel">${esc(t("edit.cancel"))}</button>
      <button type="button" class="btn-primary" id="ext-run">${esc(t("edit.extRunBtn"))}</button>
    `
  );

  $("#ext-cancel").onclick = closeStudioModal;
  $("#ext-run").onclick = async () => {
    const matched = parsePageRange($("#ext-range").value, workspace.pages.length);
    if (!matched.size) {
      toast(t("toasts.enterValidPageNum"), "err");
      return;
    }
    const indices = [...matched].sort((a, b) => a - b).map(n => n - 1);
    const deleteAfter = $("#ext-del-after").checked;
    if (deleteAfter && indices.length >= workspace.pages.length) {
      toast(t("toasts.cannotDeleteAllPages"), "err");
      return;
    }
    const unit = indices.length === 1 ? t("confirm.pageUnitOne") : t("confirm.pageUnitOther");
    if (deleteAfter) {
      const ok = await showConfirmDialog({
        title: t("confirm.extractDeleteTitle", { count: indices.length, unit }),
        message: t("confirm.extractDeleteMsg"),
        confirmText: t("confirm.extractDelete"),
        cancelText: t("confirm.cancel"),
        variant: "danger",
        icon: "trash-2"
      });
      if (!ok) return;
    }
    closeStudioModal();

    showBusy(t("workspace.busyExtractingPagesTitle"), t("workspace.busyBuildingPdfSub", { count: indices.length, unit }), 0);
    try {
      const res = await compileWorkspacePdf((p, sub) => updateBusy(p, sub), indices);
      const base = (workspace.filename || "document").replace(/\.pdf$/i, "");
      const outName = cleanName(`${base}_pages_${indices.map(i => i + 1).join("-")}`, "pdf");
      if (deleteAfter) {
        const idsToDelete = indices.map(i => workspace.pages[i]?.id).filter(Boolean);
        deleteSelectedPages(idsToDelete);
        updateHistoryButtons();
        await renderWorkspace();
      }
      hideBusy();
      await triggerDownload(outName, res.blob);
      if (deleteAfter) {
        showWorkspaceUndoToast(t("toasts.extractedAndDeleted", { count: indices.length, unit }));
      } else {
        toast(t("toasts.extractedPages", { count: indices.length, unit, size: fmtSize(res.blob.size) }));
      }
    } catch (err) {
      hideBusy();
      toast(t("toasts.extractFailed", { err: err.message || err }), "err");
    }
  };
}

/* =========================================================
   Combine Files / Import Modal
   ========================================================= */
function openCombineFilesModal() {
  openStudioModal(
    t("edit.cmbModalTitle"),
    `
      <p class="sub" style="margin:0">${esc(t("edit.cmbDesc"))}</p>
      <div class="lp-list">
        <button type="button" class="lp-item-btn" id="cmb-append-now" style="border-color:var(--border)">
          <span class="lp-item-ico">${iconSvg("file-plus", 16)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">${esc(t("edit.cmbAppendFiles"))}</span>
            <span class="lp-item-sub">${esc(t("edit.cmbAppendFilesSub"))}</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn" id="cmb-append-folder" style="border-color:var(--border)">
          <span class="lp-item-ico">${iconSvg("folder-plus", 16)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">${esc(t("edit.cmbAppendFolder"))}</span>
            <span class="lp-item-sub">${esc(t("edit.cmbAppendFolderSub"))}</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn" id="cmb-go-staging" style="border-color:var(--border)">
          <span class="lp-item-ico">${iconSvg("arrow-left", 16)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">${esc(t("edit.cmbReturnStaging"))}</span>
            <span class="lp-item-sub">${esc(t("edit.cmbReturnStagingSub"))}</span>
          </span>
        </button>
      </div>
    `,
    `<button type="button" class="btn-outline" id="cmb-close">${esc(t("edit.cancel"))}</button>`
  );

  $("#cmb-close").onclick = closeStudioModal;
  $("#cmb-append-now").onclick = () => {
    closeStudioModal();
    workspace.pendingInsertAt = workspace.pages.length;
    $("#ws-import-inp").click();
  };
  $("#cmb-append-folder").onclick = () => {
    closeStudioModal();
    workspace.pendingInsertAt = workspace.pages.length;
    $("#ws-import-folder-inp").click();
  };
  $("#cmb-go-staging").onclick = () => {
    closeStudioModal();
    requestExitWorkspaceToStaging();
  };
}

async function fileToNormalizedPngDataUrl(file) {
  const bm = await createImageBitmap(file);
  const maxDim = 1600;
  const s = Math.min(1, maxDim / Math.max(bm.width, bm.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bm.width * s));
  c.height = Math.max(1, Math.round(bm.height * s));
  c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}
