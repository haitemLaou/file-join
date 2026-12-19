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
    "Header & Footer",
    `
      <div class="row" style="gap:6px">
        <span class="sub" style="font-weight:600">Insert token into last focused field:</span>
        <button type="button" class="btn-outline btn-xs hf-tok" data-tok="{{page}}">{{page}}</button>
        <button type="button" class="btn-outline btn-xs hf-tok" data-tok="{{total}}">{{total}}</button>
        <button type="button" class="btn-outline btn-xs hf-tok" data-tok="{{date}}">{{date}}</button>
        <button type="button" class="btn-outline btn-xs hf-tok" data-tok="{{filename}}">{{filename}}</button>
      </div>
      <div class="lp-section-label">Header Text</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
        <div><label>Left</label><input type="text" class="hf-inp" id="hf-hl" value="${esc(cur.headerLeft)}"></div>
        <div><label>Center</label><input type="text" class="hf-inp" id="hf-hc" value="${esc(cur.headerCenter)}"></div>
        <div><label>Right</label><input type="text" class="hf-inp" id="hf-hr" value="${esc(cur.headerRight)}"></div>
      </div>
      <div class="lp-section-label">Footer Text</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
        <div><label>Left</label><input type="text" class="hf-inp" id="hf-fl" value="${esc(cur.footerLeft)}"></div>
        <div><label>Center</label><input type="text" class="hf-inp" id="hf-fc" value="${esc(cur.footerCenter)}"></div>
        <div><label>Right</label><input type="text" class="hf-inp" id="hf-fr" value="${esc(cur.footerRight)}"></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:8px">
        <div>
          <label>Font</label>
          <select id="hf-font">
            <option value="Helvetica" ${cur.fontFamily === "Helvetica" ? "selected" : ""}>Helvetica</option>
            <option value="Times" ${cur.fontFamily === "Times" ? "selected" : ""}>Times</option>
            <option value="Courier" ${cur.fontFamily === "Courier" ? "selected" : ""}>Courier</option>
          </select>
        </div>
        <div><label>Size (pt)</label><input type="number" id="hf-size" min="7" max="24" value="${cur.fontSize}"></div>
        <div><label>Margin (pt)</label><input type="number" id="hf-margin" min="10" max="72" value="${cur.margin}"></div>
        <div><label>Color</label><input type="color" id="hf-color" value="${cur.color}" style="width:100%;height:34px;border:1px solid var(--border);border-radius:8px;padding:2px"></div>
      </div>
      <div class="field" style="margin:0">
        <label for="hf-range">Page range (e.g. all, 1-3, 5)</label>
        <input type="text" id="hf-range" value="${esc(cur.pageRange || "all")}">
      </div>
    `,
    `
      ${workspace.documentSettings.headerFooter ? `<button type="button" class="btn-danger-ghost" id="hf-remove">Remove</button>` : ""}
      <button type="button" class="btn-outline" id="hf-cancel">Cancel</button>
      <button type="button" class="btn-blue" id="hf-apply">Apply Header &amp; Footer</button>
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
        title: "Remove header & footer?",
        message: "Header and footer text will be removed from all pages. You can still restore it with Undo (Ctrl+Z).",
        confirmText: "Remove",
        cancelText: "Cancel",
        variant: "danger",
        icon: "trash-2"
      });
      if (!ok) return;
      pushHistory();
      workspace.documentSettings.headerFooter = null;
      closeStudioModal();
      updateHistoryButtons();
      refreshAllDocOverlays();
      showWorkspaceUndoToast("Header & footer removed");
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
    toast(hasAny ? "Applied header & footer" : "Header & footer cleared");
  };
}

/* =========================================================
   Watermark Modal
   ========================================================= */
function openWatermarkModal() {
  const cur = workspace.documentSettings.watermark || {
    mode: "text",
    text: "CONFIDENTIAL",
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
    "Add Watermark",
    `
      <div class="segmented" id="wm-mode-seg" style="align-self:flex-start">
        <button type="button" class="seg-btn ${cur.mode === "text" ? "active" : ""}" data-wmmode="text">Text Watermark</button>
        <button type="button" class="seg-btn ${cur.mode === "image" ? "active" : ""}" data-wmmode="image">Image Watermark</button>
      </div>
      <div id="wm-text-fields" class="${cur.mode === "image" ? "hide" : ""}">
        <div class="field">
          <label for="wm-text">Watermark text</label>
          <input type="text" id="wm-text" value="${esc(cur.text || "CONFIDENTIAL")}">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
          <div><label>Size (pt)</label><input type="number" id="wm-size" min="16" max="140" value="${cur.fontSize || 52}"></div>
          <div>
            <label>Font</label>
            <select id="wm-font">
              <option value="Helvetica" ${cur.fontFamily === "Helvetica" ? "selected" : ""}>Helvetica</option>
              <option value="Times" ${cur.fontFamily === "Times" ? "selected" : ""}>Times</option>
              <option value="Courier" ${cur.fontFamily === "Courier" ? "selected" : ""}>Courier</option>
            </select>
          </div>
          <div><label>Color</label><input type="color" id="wm-color" value="${cur.color || "#DC2626"}" style="width:100%;height:34px;border:1px solid var(--border);border-radius:8px;padding:2px"></div>
        </div>
      </div>
      <div id="wm-img-fields" class="${cur.mode === "image" ? "" : "hide"}">
        <div class="row">
          <button type="button" class="btn-outline btn-sm" id="wm-pick-img">${iconSvg("upload", 14)} Choose PNG / JPG</button>
          <span class="sub" id="wm-img-status">${tempImgUrl ? "Image loaded" : "No image selected"}</span>
        </div>
        <div class="field" style="margin-top:8px">
          <label>Image width (% of page): <span id="wm-imgscale-lbl">${cur.imageScale || 42}%</span></label>
          <input type="range" id="wm-imgscale" min="12" max="90" value="${cur.imageScale || 42}" style="width:100%">
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div>
          <label>Opacity: <span id="wm-op-lbl">${Math.round((cur.opacity || 0.25) * 100)}%</span></label>
          <input type="range" id="wm-opacity" min="5" max="100" value="${Math.round((cur.opacity || 0.25) * 100)}" style="width:100%">
        </div>
        <div>
          <label>Rotation angle: <span id="wm-ang-lbl">${cur.angle ?? -35}°</span></label>
          <input type="range" id="wm-angle" min="-45" max="45" value="${cur.angle ?? -35}" style="width:100%">
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div>
          <label>Placement</label>
          <select id="wm-place">
            <option value="center" ${cur.placement !== "tile" ? "selected" : ""}>Centered</option>
            <option value="tile" ${cur.placement === "tile" ? "selected" : ""}>Tiled across page</option>
          </select>
        </div>
        <div>
          <label>Page range</label>
          <input type="text" id="wm-range" value="${esc(cur.pageRange || "all")}" placeholder="all, 1-3, 5">
        </div>
      </div>
    `,
    `
      ${workspace.documentSettings.watermark ? `<button type="button" class="btn-danger-ghost" id="wm-remove">Remove</button>` : ""}
      <button type="button" class="btn-outline" id="wm-cancel">Cancel</button>
      <button type="button" class="btn-blue" id="wm-apply">Apply Watermark</button>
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
        title: "Remove watermark?",
        message: "The watermark overlay will be removed from the document. You can still restore it with Undo (Ctrl+Z).",
        confirmText: "Remove",
        cancelText: "Cancel",
        variant: "danger",
        icon: "trash-2"
      });
      if (!ok) return;
      pushHistory();
      workspace.documentSettings.watermark = null;
      closeStudioModal();
      updateHistoryButtons();
      refreshAllDocOverlays();
      showWorkspaceUndoToast("Watermark removed");
    };
  }
  $("#wm-apply").onclick = () => {
    if (mode === "image" && !tempImgUrl) {
      toast("Please upload a watermark image first", "err");
      return;
    }
    pushHistory();
    workspace.documentSettings.watermark = {
      mode,
      text: $("#wm-text").value || "CONFIDENTIAL",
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
    toast("Watermark applied");
  };
}

/* =========================================================
   Protect / Flatten / Metadata Modal
   ========================================================= */
function openProtectModal() {
  const md = workspace.documentSettings.metadata || { title: "", author: "", subject: "", keywords: "", stripExisting: false };
  const flatten = !!workspace.documentSettings.flattenOnExport;

  openStudioModal(
    "Protect & Document Properties",
    `
      <div class="lp-section-label">Visual &amp; Content Protection</div>
      <div class="row" style="justify-content:space-between;padding:8px 10px;border:1px solid var(--border);border-radius:10px">
        <div>
          <div class="pop-item-title">Watermark Overlay</div>
          <div class="pop-item-sub">${workspace.documentSettings.watermark ? "Active watermark configured" : "No watermark active"}</div>
        </div>
        <button type="button" class="btn-outline btn-sm" id="prot-open-wm">Configure</button>
      </div>
      <label class="vp-toggle-row" style="border:1px solid var(--border);border-radius:10px;padding:10px">
        <div>
          <div class="pop-item-title">Flatten &amp; Lock on Export</div>
          <div class="pop-item-sub">Bakes text, edits, redactions &amp; signatures into locked page layers so elements cannot be moved or extracted.</div>
        </div>
        <input type="checkbox" id="prot-flatten" ${flatten ? "checked" : ""}>
      </label>
      <div class="lp-section-label">Document Metadata</div>
      <label class="vp-toggle-row" style="padding:2px 0">
        <span>Strip original PDF metadata (Creator / Producer)</span>
        <input type="checkbox" id="prot-strip" ${md.stripExisting ? "checked" : ""}>
      </label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div><label>Title</label><input type="text" id="prot-title" value="${esc(md.title || "")}"></div>
        <div><label>Author</label><input type="text" id="prot-author" value="${esc(md.author || "")}"></div>
        <div><label>Subject</label><input type="text" id="prot-subject" value="${esc(md.subject || "")}"></div>
        <div><label>Keywords</label><input type="text" id="prot-keywords" value="${esc(md.keywords || "")}"></div>
      </div>
    `,
    `
      <button type="button" class="btn-outline" id="prot-cancel">Cancel</button>
      <button type="button" class="btn-blue" id="prot-save">Save Protection Settings</button>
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
    toast("Updated protection & metadata settings");
  };
}

/* =========================================================
   Client-Side Compress PDF Modal
   ========================================================= */
async function openCompressModal() {
  if (!workspace.pages.length) {
    toast("No pages to compress", "err");
    return;
  }

  const presets = {
    low: { label: "Low Compression (High Quality)", dpi: 150, quality: 0.88, desc: "150 DPI · Crisp readability" },
    medium: { label: "Medium Compression (Recommended)", dpi: 110, quality: 0.72, desc: "110 DPI · Balanced size & clarity" },
    high: { label: "High Compression (Smallest File)", dpi: 80, quality: 0.50, desc: "80 DPI · Maximum size reduction" }
  };

  openStudioModal(
    "Compress PDF (Client-Side)",
    `
      <div class="sub">Re-renders pages at optimized DPI &amp; JPEG quality via PDF.js and rebuilds cleanly with pdf-lib.</div>
      <div class="lp-list" id="cmp-presets">
        ${Object.entries(presets).map(([k, p]) => `
          <label class="convert-card ${k === "medium" ? "selected" : ""}" data-preset="${k}">
            <div class="convert-card-head">
              <input type="radio" name="cmp-lvl" value="${k}" ${k === "medium" ? "checked" : ""}>
              <div>
                <div class="pop-item-title">${p.label}</div>
                <div class="pop-item-sub">${p.desc}</div>
              </div>
            </div>
          </label>
        `).join("")}
      </div>
      <div style="background:var(--surface-sub);border:1px solid var(--border);border-radius:10px;padding:12px;display:flex;justify-content:space-between;align-items:center">
        <div>
          <div class="sub">Current estimated size</div>
          <div style="font-weight:700;font-size:15px" id="cmp-before">Calculating…</div>
        </div>
        <div style="font-size:18px;color:var(--muted)">→</div>
        <div style="text-align:right">
          <div class="sub">Estimated compressed</div>
          <div style="font-weight:700;font-size:15px;color:var(--ok)" id="cmp-after">Calculating…</div>
        </div>
      </div>
    `,
    `
      <button type="button" class="btn-outline" id="cmp-cancel">Cancel</button>
      <button type="button" class="btn-outline" id="cmp-apply-ws">Apply to Workspace</button>
      <button type="button" class="btn-primary" id="cmp-download">Download Compressed</button>
    `
  );

  let selectedLevel = "medium";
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
      if ($("#cmp-before")) $("#cmp-before").textContent = "Ready";
      if ($("#cmp-after")) $("#cmp-after").textContent = "Varies by content";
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

  const buildCompressedPdfBytes = async () => {
    const p = presets[selectedLevel];
    const scale = p.dpi / 72;
    const { PDFDocument } = PDFLib;
    const doc = await PDFDocument.create();
    for (let i = 0; i < workspace.pages.length; i++) {
      updateBusy(i / workspace.pages.length, `Compressing page ${i + 1} of ${workspace.pages.length}`);
      await tick();
      const pg = workspace.pages[i];
      const eff = getEffectivePageSize(pg);
      const canvas = await renderCompositePageCanvas(pg, i, workspace.pages.length, scale);
      const jpgBuf = await new Promise(r => canvas.toBlob(b => b.arrayBuffer().then(r), "image/jpeg", p.quality));
      const emb = await doc.embedJpg(new Uint8Array(jpgBuf));
      const outPage = doc.addPage([eff.widthPt, eff.heightPt]);
      outPage.drawImage(emb, { x: 0, y: 0, width: eff.widthPt, height: eff.heightPt });
    }
    return new Uint8Array(await doc.save());
  };

  $("#cmp-cancel").onclick = closeStudioModal;
  $("#cmp-download").onclick = async () => {
    closeStudioModal();
    showBusy("Compressing PDF…", "Rendering optimized pages", 0);
    try {
      const bytes = await buildCompressedPdfBytes();
      const outName = cleanName(($("#ws-fn").value || workspace.filename).replace(/\.pdf$/i, "") + "_compressed", "pdf");
      const blob = new Blob([bytes], { type: "application/pdf" });
      hideBusy();
      await triggerDownload(outName, blob);
      toast(`Downloaded ${outName} (${fmtSize(blob.size)})`);
    } catch (err) {
      hideBusy();
      toast(`Compression failed: ${err.message || err}`, "err");
    }
  };

  $("#cmp-apply-ws").onclick = async () => {
    closeStudioModal();
    showBusy("Applying compression…", "Updating workspace pages", 0);
    try {
      const bytes = await buildCompressedPdfBytes();
      const fakeFile = new File([bytes], workspace.filename || "compressed.pdf", { type: "application/pdf" });
      const newPages = await ingestFilesAsPdfSources([{ id: ++uid, file: fakeFile, name: fakeFile.name, size: fakeFile.size, kind: "pdf" }]);
      pushHistory();
      workspace.pages = newPages;
      workspace.documentSettings.headerFooter = null;
      workspace.documentSettings.watermark = null;
      workspace.activePageId = newPages[0]?.id || null;
      updateHistoryButtons();
      hideBusy();
      await renderWorkspace();
      toast(`Compressed workspace document (${fmtSize(bytes.length)})`);
    } catch (err) {
      hideBusy();
      toast(`Compression failed: ${err.message || err}`, "err");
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
    "Extract Pages",
    `
      <div class="field">
        <label for="ext-range">Pages to extract (1–${workspace.pages.length}, e.g. 1, 3-5)</label>
        <input type="text" id="ext-range" value="${esc(initialRange)}">
      </div>
      <label class="vp-toggle-row" style="padding:4px 0">
        <span>Delete extracted pages from current document</span>
        <input type="checkbox" id="ext-del-after">
      </label>
    `,
    `
      <button type="button" class="btn-outline" id="ext-cancel">Cancel</button>
      <button type="button" class="btn-primary" id="ext-run">Extract &amp; Download PDF</button>
    `
  );

  $("#ext-cancel").onclick = closeStudioModal;
  $("#ext-run").onclick = async () => {
    const matched = parsePageRange($("#ext-range").value, workspace.pages.length);
    if (!matched.size) {
      toast("Enter at least one valid page number", "err");
      return;
    }
    const indices = [...matched].sort((a, b) => a - b).map(n => n - 1);
    const deleteAfter = $("#ext-del-after").checked;
    if (deleteAfter && indices.length >= workspace.pages.length) {
      toast("Cannot delete all pages — at least 1 page must remain", "err");
      return;
    }
    if (deleteAfter) {
      const ok = await showConfirmDialog({
        title: `Extract and delete ${indices.length} ${indices.length === 1 ? "page" : "pages"}?`,
        message: `The extracted ${indices.length === 1 ? "page" : "pages"} will be downloaded and removed from the current document. You can still restore them with Undo (Ctrl+Z).`,
        confirmText: "Extract & Delete",
        cancelText: "Cancel",
        variant: "danger",
        icon: "trash-2"
      });
      if (!ok) return;
    }
    closeStudioModal();

    showBusy("Extracting pages…", `Building PDF (${indices.length} page${indices.length === 1 ? "" : "s"})`, 0);
    try {
      const res = await compileWorkspacePdf((p, t) => updateBusy(p, t), indices);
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
        showWorkspaceUndoToast(`Extracted & deleted ${indices.length} page${indices.length === 1 ? "" : "s"}`);
      } else {
        toast(`Extracted ${indices.length} page${indices.length === 1 ? "" : "s"} (${fmtSize(res.blob.size)})`);
      }
    } catch (err) {
      hideBusy();
      toast(`Extract failed: ${err.message || err}`, "err");
    }
  };
}

/* =========================================================
   Combine Files / Import Modal
   ========================================================= */
function openCombineFilesModal() {
  openStudioModal(
    "Combine Files",
    `
      <p class="sub" style="margin:0">Append or insert additional PDFs, images, or text documents into your current studio document, or return to the pre-merge file queue.</p>
      <div class="lp-list">
        <button type="button" class="lp-item-btn" id="cmb-append-now" style="border-color:var(--border)">
          <span class="lp-item-ico">${iconSvg("file-plus", 16)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">Append / Insert Files Here</span>
            <span class="lp-item-sub">Import PDF, PNG, JPG, WEBP, or TXT/MD pages directly into this document</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn" id="cmb-append-folder" style="border-color:var(--border)">
          <span class="lp-item-ico">${iconSvg("folder-plus", 16)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">Import Folder Here</span>
            <span class="lp-item-sub">Browse a folder and pick all files or a group to insert</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn" id="cmb-go-staging" style="border-color:var(--border)">
          <span class="lp-item-ico">${iconSvg("arrow-left", 16)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">Return to Staging Queue</span>
            <span class="lp-item-sub">Re-arrange all source files (including XLSX, DOCX, CSV, ZIP)</span>
          </span>
        </button>
      </div>
    `,
    `<button type="button" class="btn-outline" id="cmb-close">Cancel</button>`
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
