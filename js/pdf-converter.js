/* pdf-converter.js – Composite Page Renderer & Client-Side Export (JPG/PNG/ZIP, DOCX, XLSX, TXT/HTML/RTF) */

let _selectedConvertFormat = "img"; // "img" | "docx" | "xlsx" | "other"
let _convertOpts = {
  imgFmt: "png",
  dpi: 150,
  jpgQuality: 0.9,
  docxMode: "text",   // "text" | "images"
  otherFmt: "txt"     // "txt" | "html" | "rtf"
};

function renderConvertLeftPanelHtml() {
  const f = _selectedConvertFormat;
  return `
    <div>
      <div class="lp-section-label">${esc(t("convert.exportTo"))}</div>
      <div class="lp-list" id="conv-cards">
        <!-- 1. Image Format -->
        <div class="convert-card ${f === "img" ? "selected" : ""}" data-conv="img">
          <div class="convert-card-head">
            <input type="radio" name="conv-fmt" value="img" ${f === "img" ? "checked" : ""}>
            <span class="ico-slot" data-icon="image" data-size="16"></span>
            <div>
              <div class="pop-item-title">${esc(t("convert.imageTitle"))}</div>
              <div class="pop-item-sub">${esc(workspace.pages.length > 1 ? t("convert.imageSubZip") : t("convert.imageSubSingle"))}</div>
            </div>
          </div>
          ${f === "img" ? `
            <div class="convert-card-sub">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                <div>
                  <label>${esc(t("convert.format"))}</label>
                  <select id="conv-img-fmt">
                    <option value="png" ${_convertOpts.imgFmt === "png" ? "selected" : ""}>PNG</option>
                    <option value="jpeg" ${_convertOpts.imgFmt === "jpeg" ? "selected" : ""}>JPEG</option>
                  </select>
                </div>
                <div>
                  <label>${esc(t("convert.resolution"))}</label>
                  <select id="conv-img-dpi">
                    <option value="72" ${_convertOpts.dpi === 72 ? "selected" : ""}>${esc(t("convert.dpiValue", { dpi: 72 }))}</option>
                    <option value="150" ${_convertOpts.dpi === 150 ? "selected" : ""}>${esc(t("convert.dpiValue", { dpi: 150 }))}</option>
                    <option value="300" ${_convertOpts.dpi === 300 ? "selected" : ""}>${esc(t("convert.dpiValue", { dpi: 300 }))}</option>
                  </select>
                </div>
              </div>
              ${_convertOpts.imgFmt === "jpeg" ? `
                <div>
                  <label id="conv-jpg-lbl">${esc(t("convert.jpegQuality", { pct: Math.round(_convertOpts.jpgQuality * 100) }))}</label>
                  <input type="range" id="conv-jpg-q" min="40" max="100" value="${Math.round(_convertOpts.jpgQuality * 100)}" style="width:100%">
                </div>
              ` : ""}
            </div>
          ` : ""}
        </div>

        <!-- 2. Microsoft Word -->
        <div class="convert-card ${f === "docx" ? "selected" : ""}" data-conv="docx">
          <div class="convert-card-head">
            <input type="radio" name="conv-fmt" value="docx" ${f === "docx" ? "checked" : ""}>
            <span class="ico-slot" data-icon="file-text" data-size="16"></span>
            <div>
              <div class="pop-item-title">${esc(t("convert.docxTitle"))}</div>
              <div class="pop-item-sub">${esc(t("convert.docxSub"))}</div>
            </div>
          </div>
          ${f === "docx" ? `
            <div class="convert-card-sub">
              <label>${esc(t("convert.convMode"))}</label>
              <select id="conv-docx-mode">
                <option value="text" ${_convertOpts.docxMode === "text" ? "selected" : ""}>${esc(t("convert.docxModeText"))}</option>
                <option value="images" ${_convertOpts.docxMode === "images" ? "selected" : ""}>${esc(t("convert.docxModeImages"))}</option>
              </select>
            </div>
          ` : ""}
        </div>

        <!-- 3. Microsoft Excel -->
        <div class="convert-card ${f === "xlsx" ? "selected" : ""}" data-conv="xlsx">
          <div class="convert-card-head">
            <input type="radio" name="conv-fmt" value="xlsx" ${f === "xlsx" ? "checked" : ""}>
            <span class="ico-slot" data-icon="file-spreadsheet" data-size="16"></span>
            <div>
              <div class="pop-item-title">${esc(t("convert.xlsxTitle"))}</div>
              <div class="pop-item-sub">${esc(t("convert.xlsxSub"))}</div>
            </div>
          </div>
        </div>

        <!-- 4. Other formats -->
        <div class="convert-card ${f === "other" ? "selected" : ""}" data-conv="other">
          <div class="convert-card-head">
            <input type="radio" name="conv-fmt" value="other" ${f === "other" ? "checked" : ""}>
            <span class="ico-slot" data-icon="heading" data-size="16"></span>
            <div>
              <div class="pop-item-title">${esc(t("convert.otherTitle"))}</div>
              <div class="pop-item-sub">${esc(t("convert.otherSub"))}</div>
            </div>
          </div>
          ${f === "other" ? `
            <div class="convert-card-sub">
              <label>${esc(t("convert.targetFormat"))}</label>
              <select id="conv-other-fmt">
                <option value="txt" ${_convertOpts.otherFmt === "txt" ? "selected" : ""}>${esc(t("convert.fmtTxt"))}</option>
                <option value="html" ${_convertOpts.otherFmt === "html" ? "selected" : ""}>${esc(t("convert.fmtHtml"))}</option>
                <option value="rtf" ${_convertOpts.otherFmt === "rtf" ? "selected" : ""}>${esc(t("convert.fmtRtf"))}</option>
              </select>
            </div>
          ` : ""}
        </div>
      </div>

      <button type="button" class="btn-primary lp-full-btn" id="conv-run-btn" style="justify-content:center;margin-top:10px">
        ${iconSvg("download", 15)}
        <span>${esc(t("convert.convertBtn"))}</span>
      </button>
    </div>

    <div>
      <div class="lp-section-label">${esc(t("convert.otherOptions"))}</div>
      <div class="lp-list">
        <button type="button" class="lp-item-btn" id="conv-import-pdf">
          <span class="lp-item-ico">${iconSvg("file-plus", 15)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">${esc(t("convert.convertToPdf"))}</span>
            <span class="lp-item-sub">${esc(t("convert.convertToPdfSub"))}</span>
          </span>
        </button>
        <button type="button" class="lp-item-btn" id="conv-compress-pdf">
          <span class="lp-item-ico">${iconSvg("minimize-2", 15)}</span>
          <span class="lp-item-text">
            <span class="lp-item-title">${esc(t("convert.compressPdf"))}</span>
            <span class="lp-item-sub">${esc(t("convert.compressPdfSub"))}</span>
          </span>
        </button>
      </div>
    </div>
  `;
}

function wireConvertLeftPanelEvents() {
  const cards = $("#conv-cards");
  if (cards) {
    cards.addEventListener("click", e => {
      if (e.target.closest("select, input[type='range'], label")) return;
      const card = e.target.closest("[data-conv]");
      if (!card) return;
      if (_selectedConvertFormat !== card.dataset.conv) {
        _selectedConvertFormat = card.dataset.conv;
        renderLeftPanel();
      }
    });
  }

  const imgFmt = $("#conv-img-fmt");
  if (imgFmt) imgFmt.onchange = e => { _convertOpts.imgFmt = e.target.value; renderLeftPanel(); };
  const imgDpi = $("#conv-img-dpi");
  if (imgDpi) imgDpi.onchange = e => { _convertOpts.dpi = Number(e.target.value) || 150; };
  const jpgQ = $("#conv-jpg-q");
  if (jpgQ) jpgQ.oninput = e => {
    _convertOpts.jpgQuality = clamp(Number(e.target.value) / 100, 0.4, 1);
    const lbl = $("#conv-jpg-lbl");
    if (lbl) lbl.textContent = t("convert.jpegQuality", { pct: Math.round(_convertOpts.jpgQuality * 100) });
  };
  const docxMode = $("#conv-docx-mode");
  if (docxMode) docxMode.onchange = e => { _convertOpts.docxMode = e.target.value; };
  const otherFmt = $("#conv-other-fmt");
  if (otherFmt) otherFmt.onchange = e => { _convertOpts.otherFmt = e.target.value; };

  const runBtn = $("#conv-run-btn");
  if (runBtn) runBtn.onclick = runWorkspaceConversion;

  const impBtn = $("#conv-import-pdf");
  if (impBtn) impBtn.onclick = () => {
    workspace.pendingInsertAt = workspace.pages.length;
    $("#ws-import-inp").click();
  };
  const cmpBtn = $("#conv-compress-pdf");
  if (cmpBtn) cmpBtn.onclick = openCompressModal;
}

/* =========================================================
   Unified Composite Canvas Renderer (Base + Edits + Annotations + Crop + HF + Watermark)
   ========================================================= */
function loadImageFromDataUrl(url) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = url;
  });
}

async function renderCompositePageCanvas(pgModel, pageIndex, totalPages, scale = 1.5) {
  ensurePageModel(pgModel);
  const baseCanvas = await renderPageBaseCanvas(pgModel, scale);
  const fullCanvas = document.createElement("canvas");
  fullCanvas.width = baseCanvas.width;
  fullCanvas.height = baseCanvas.height;
  const ctx = fullCanvas.getContext("2d");
  ctx.drawImage(baseCanvas, 0, 0);

  // 1. Text patches (mixed-style runs)
  for (const patch of pgModel.textEdits.patchedItems) {
    if (patch.maskRect) {
      ctx.fillStyle = patch.bgColor || "#ffffff";
      ctx.fillRect(
        patch.maskRect.x * scale,
        patch.maskRect.y * scale,
        patch.maskRect.w * scale,
        patch.maskRect.h * scale
      );
    }
    let curX = patch.x * scale;
    for (const r of getPatchRuns(patch)) {
      if (!r.text) continue;
      ctx.fillStyle = r.color || "#111827";
      ctx.font = buildCssFont(r.fontFamily, (r.fontSize || 12) * scale, r.bold, r.italic);
      ctx.fillText(r.text, curX, patch.baselineY * scale);
      curX += ctx.measureText(r.text).width;
    }
  }

  // 2. Added text boxes (Mixed-style runs, Check/Cross/Comb modes, Letter Spacing)
  for (const box of pgModel.textEdits.addedBoxes) {
    const mode = box.displayMode || "text";
    if (mode === "check") {
      drawCanvasCheck(ctx, box.x * scale, box.y * scale, box.width * scale, box.height * scale, box.color || "#111827");
      continue;
    }
    if (mode === "cross") {
      drawCanvasCross(ctx, box.x * scale, box.y * scale, box.width * scale, box.height * scale, box.color || "#111827");
      continue;
    }
    const boxRuns = getBoxRuns(box);
    const plain = getRunsPlainText(boxRuns);
    if (!plain) continue;

    if (mode === "comb") {
      const baseFs = (box.fontSize || 14) * scale;
      const step = ((box.fontSize || 14) * 0.72 + (box.letterSpacing || 6)) * scale;
      let cx = (box.x + 4) * scale;
      const cy = (box.y + 4 + (box.fontSize || 14) * 0.88) * scale;
      for (const r of boxRuns) {
        ctx.fillStyle = r.color || "#111827";
        ctx.font = buildCssFont(r.fontFamily, (r.fontSize || 14) * scale, r.bold, r.italic);
        for (const ch of r.text.replace(/\n/g, " ")) {
          ctx.fillText(ch, cx, cy);
          cx += step;
        }
      }
    } else {
      const pad = 4;
      const maxW = Math.max(16, ((box.width || 160) - pad * 2) * scale);
      const ls = Number(box.letterSpacing || 0);
      const scaledRuns = boxRuns.map(r => ({ ...r, fontSize: (r.fontSize || 14) * scale }));
      const laidOut = layoutRichTextRuns(
        scaledRuns,
        maxW,
        (txt, r) => {
          ctx.font = buildCssFont(r.fontFamily, r.fontSize, r.bold, r.italic);
          return ctx.measureText(txt).width;
        },
        ls * scale,
        (box.fontSize || 14) * scale
      );
      let curYOffset = 0;
      for (const line of laidOut) {
        const cy = (box.y + pad) * scale + curYOffset + line.baselineOffset;
        for (const seg of line.segments) {
          ctx.fillStyle = seg.color || "#111827";
          ctx.font = buildCssFont(seg.fontFamily, seg.fontSize, seg.bold, seg.italic);
          if (ls > 0) {
            let cx = (box.x + pad) * scale + seg.x;
            for (const ch of seg.text) {
              ctx.fillText(ch, cx, cy);
              cx += ctx.measureText(ch).width + ls * scale;
            }
          } else {
            ctx.fillText(seg.text, (box.x + pad) * scale + seg.x, cy);
          }
        }
        curYOffset += line.lineHeight;
      }
    }
  }

  const an = pgModel.annotations;

  // 3. Markups
  for (const m of an.markups) {
    for (const r of (m.rects || [])) {
      ctx.save();
      if (m.type === "highlight") {
        ctx.globalAlpha = m.opacity ?? 0.38;
        ctx.globalCompositeOperation = "multiply";
        ctx.fillStyle = m.color || "#FDE047";
        ctx.fillRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
      } else if (m.type === "underline") {
        ctx.strokeStyle = m.color || "#2563EB";
        ctx.lineWidth = Math.max(1.5, 2 * scale);
        ctx.beginPath();
        ctx.moveTo(r.x * scale, (r.y + r.h) * scale);
        ctx.lineTo((r.x + r.w) * scale, (r.y + r.h) * scale);
        ctx.stroke();
      } else if (m.type === "strikethrough") {
        ctx.strokeStyle = m.color || "#DC2626";
        ctx.lineWidth = Math.max(1.5, 2 * scale);
        ctx.beginPath();
        ctx.moveTo(r.x * scale, (r.y + r.h * 0.5) * scale);
        ctx.lineTo((r.x + r.w) * scale, (r.y + r.h * 0.5) * scale);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 4. Freehand Ink Strokes
  for (const ink of an.inks) {
    const pts = ink.points || [];
    if (!pts.length) continue;
    ctx.save();
    ctx.strokeStyle = ink.color || "#2563EB";
    ctx.lineWidth = (ink.width || 2.5) * scale;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = ink.opacity ?? 0.95;
    ctx.beginPath();
    ctx.moveTo(pts[0].x * scale, pts[0].y * scale);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = ((pts[i].x + pts[i + 1].x) / 2) * scale;
      const my = ((pts[i].y + pts[i + 1].y) / 2) * scale;
      ctx.quadraticCurveTo(pts[i].x * scale, pts[i].y * scale, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * scale, last.y * scale);
    ctx.stroke();
    ctx.restore();
  }

  // 5. Inserted Images & Signatures
  for (const im of [...an.images, ...an.signatures]) {
    if (!im.dataUrl) continue;
    try {
      const imgObj = await loadImageFromDataUrl(im.dataUrl);
      const x = im.x * scale;
      const y = im.y * scale;
      const w = im.width * scale;
      const h = im.height * scale;
      ctx.save();
      if (im.rotation) {
        ctx.translate(x + w / 2, y + h / 2);
        ctx.rotate((im.rotation * Math.PI) / 180);
        ctx.drawImage(imgObj, -w / 2, -h / 2, w, h);
      } else {
        ctx.drawImage(imgObj, x, y, w, h);
      }
      ctx.restore();
    } catch {}
  }

  // 6. E-Sign Vector Stamps
  for (const st of an.stamps) {
    const x = st.x * scale, y = st.y * scale, w = st.width * scale, h = st.height * scale;
    const c = st.color || "#111827";
    if (st.symbol === "check") drawCanvasCheck(ctx, x, y, w, h, c);
    else if (st.symbol === "cross") drawCanvasCross(ctx, x, y, w, h, c);
    else if (st.symbol === "dot") {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else if (st.symbol === "oval") {
      ctx.strokeStyle = c;
      ctx.lineWidth = Math.max(1.5, 2.2 * scale);
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h / 2, w * 0.46, h * 0.44, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (st.symbol === "line") {
      ctx.strokeStyle = c;
      ctx.lineWidth = Math.max(1.5, 2.5 * scale);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x + 2, y + h / 2);
      ctx.lineTo(x + w - 2, y + h / 2);
      ctx.stroke();
    }
  }

  // 7. Fillable Form Fields
  for (const ff of an.formFields) {
    if (!ff.value) continue;
    ctx.fillStyle = ff.color || "#111827";
    ctx.font = buildCssFont("Helvetica", (ff.fontSize || 11) * scale, false, false);
    ctx.fillText(ff.value, (ff.x + 4) * scale, (ff.y + ff.h * 0.72) * scale);
  }

  // 8. Redactions (Opaque solid black)
  for (const rd of an.redactions) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(rd.x * scale, rd.y * scale, rd.w * scale, rd.h * scale);
  }

  // 9. Apply CropBox slice before drawing Page Watermark & Header/Footer
  let outCanvas = fullCanvas;
  const eff = getEffectivePageSize(pgModel);
  if (pgModel.cropBox && pgModel.cropBox.w > 8 && pgModel.cropBox.h > 8) {
    outCanvas = document.createElement("canvas");
    outCanvas.width = Math.max(1, Math.round(eff.widthPt * scale));
    outCanvas.height = Math.max(1, Math.round(eff.heightPt * scale));
    outCanvas.getContext("2d").drawImage(
      fullCanvas,
      eff.offsetX * scale, eff.offsetY * scale, eff.widthPt * scale, eff.heightPt * scale,
      0, 0, outCanvas.width, outCanvas.height
    );
  }
  const oCtx = outCanvas.getContext("2d");

  // 10. Watermark
  const wm = workspace.documentSettings.watermark;
  if (wm && parsePageRange(wm.pageRange, totalPages).has(pageIndex + 1)) {
    oCtx.save();
    oCtx.globalAlpha = clamp(Number(wm.opacity) || 0.22, 0.05, 1);
    const rad = ((Number(wm.angle ?? -35)) * Math.PI) / 180;
    const positions = wm.placement === "tile"
      ? [
          [0.25, 0.22], [0.75, 0.22],
          [0.25, 0.52], [0.75, 0.52],
          [0.25, 0.82], [0.75, 0.82]
        ]
      : [[0.5, 0.5]];

    let wmImg = null;
    if (wm.mode === "image" && wm.imageDataUrl) {
      try { wmImg = await loadImageFromDataUrl(wm.imageDataUrl); } catch {}
    }

    for (const [px, py] of positions) {
      oCtx.save();
      oCtx.translate(outCanvas.width * px, outCanvas.height * py);
      oCtx.rotate(rad);
      if (wmImg) {
        const w = outCanvas.width * (clamp(Number(wm.imageScale) || 40, 10, 95) / 100);
        const h = w * (wmImg.height / Math.max(1, wmImg.width));
        oCtx.drawImage(wmImg, -w / 2, -h / 2, w, h);
      } else {
        const fs = (Number(wm.fontSize) || 48) * scale;
        oCtx.font = buildCssFont(wm.fontFamily || "Helvetica", fs, true, false);
        oCtx.fillStyle = wm.color || "#DC2626";
        oCtx.textAlign = "center";
        oCtx.textBaseline = "middle";
        oCtx.fillText(wm.text || "CONFIDENTIAL", 0, 0);
      }
      oCtx.restore();
    }
    oCtx.restore();
  }

  // 11. Header & Footer
  const hf = workspace.documentSettings.headerFooter;
  if (hf && parsePageRange(hf.pageRange, totalPages).has(pageIndex + 1)) {
    const margin = (Number(hf.margin) || 24) * scale;
    const fs = (Number(hf.fontSize) || 10) * scale;
    oCtx.save();
    oCtx.font = buildCssFont(hf.fontFamily || "Helvetica", fs, false, false);
    oCtx.fillStyle = hf.color || "#475569";

    const drawSlot = (tpl, yPos, align) => {
      const txt = resolveHfTokens(tpl, pageIndex + 1, totalPages);
      if (!txt) return;
      oCtx.textAlign = align;
      const xPos = align === "left" ? margin : align === "right" ? outCanvas.width - margin : outCanvas.width / 2;
      oCtx.fillText(txt, xPos, yPos);
    };

    drawSlot(hf.headerLeft, margin + fs * 0.85, "left");
    drawSlot(hf.headerCenter, margin + fs * 0.85, "center");
    drawSlot(hf.headerRight, margin + fs * 0.85, "right");
    drawSlot(hf.footerLeft, outCanvas.height - margin, "left");
    drawSlot(hf.footerCenter, outCanvas.height - margin, "center");
    drawSlot(hf.footerRight, outCanvas.height - margin, "right");
    oCtx.restore();
  }

  return outCanvas;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const paras = String(text || "").split("\n");
  const out = [];
  for (const para of paras) {
    if (!para) { out.push(""); continue; }
    const words = para.split(/( +)/);
    let cur = "";
    for (const tok of words) {
      const cand = cur + tok;
      if (ctx.measureText(cand).width <= maxWidth || !cur) {
        if (ctx.measureText(cand).width <= maxWidth) {
          cur = cand;
        } else {
          for (const ch of tok) {
            if (cur && ctx.measureText(cur + ch).width > maxWidth) {
              out.push(cur);
              cur = ch;
            } else {
              cur += ch;
            }
          }
        }
      } else {
        out.push(cur.replace(/ +$/, ""));
        cur = tok.replace(/^ +/, "");
      }
    }
    out.push(cur);
  }
  return out;
}

function drawCanvasCheck(ctx, x, y, w, h, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.8, Math.min(w, h) * 0.14);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x + w * 0.18, y + h * 0.52);
  ctx.lineTo(x + w * 0.42, y + h * 0.76);
  ctx.lineTo(x + w * 0.84, y + h * 0.24);
  ctx.stroke();
  ctx.restore();
}

function drawCanvasCross(ctx, x, y, w, h, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.8, Math.min(w, h) * 0.14);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x + w * 0.22, y + h * 0.22);
  ctx.lineTo(x + w * 0.78, y + h * 0.78);
  ctx.moveTo(x + w * 0.78, y + h * 0.22);
  ctx.lineTo(x + w * 0.22, y + h * 0.78);
  ctx.stroke();
  ctx.restore();
}

/* =========================================================
   Conversion Dispatcher & Format Builders
   ========================================================= */
async function runWorkspaceConversion() {
  if (!workspace.pages.length) {
    toast(t("toasts.noPagesConvert"), "err");
    return;
  }
  const baseName = ($("#ws-fn").value || workspace.filename || "document").replace(/\.pdf$/i, "");
  showBusy(t("workspace.busyConvertingTitle"), t("workspace.busyConvertingSub"), 0);

  try {
    if (_selectedConvertFormat === "img") {
      await convertWorkspaceToImages(baseName);
    } else if (_selectedConvertFormat === "docx") {
      await convertWorkspaceToDocx(baseName);
    } else if (_selectedConvertFormat === "xlsx") {
      await convertWorkspaceToXlsx(baseName);
    } else {
      await convertWorkspaceToOther(baseName);
    }
    hideBusy();
  } catch (err) {
    hideBusy();
    toast(t("toasts.convFailed", { err: err.message || err }), "err", 4200);
  }
}

async function convertWorkspaceToImages(baseName) {
  const fmt = _convertOpts.imgFmt === "jpeg" ? "jpeg" : "png";
  const mime = fmt === "jpeg" ? "image/jpeg" : "image/png";
  const ext = fmt === "jpeg" ? "jpg" : "png";
  const scale = (_convertOpts.dpi || 150) / 72;
  const q = _convertOpts.jpgQuality || 0.9;
  const total = workspace.pages.length;

  if (total === 1) {
    updateBusy(0.4, t("workspace.busyRenderingPage", { cur: 1 }));
    const canvas = await renderCompositePageCanvas(workspace.pages[0], 0, 1, scale);
    const blob = await new Promise(r => canvas.toBlob(r, mime, q));
    const fname = cleanName(baseName, ext);
    await triggerDownload(fname, blob);
    toast(t("toasts.exportedSize", { name: fname, size: fmtSize(blob.size) }));
    return;
  }

  const zip = new JSZip();
  const pad = String(total).length;
  for (let i = 0; i < total; i++) {
    updateBusy(i / total, t("workspace.busyRenderingPageOf", { cur: i + 1, total }));
    await tick();
    const canvas = await renderCompositePageCanvas(workspace.pages[i], i, total, scale);
    const blob = await new Promise(r => canvas.toBlob(r, mime, q));
    zip.file(`${baseName}_page_${String(i + 1).padStart(pad, "0")}.${ext}`, blob);
  }
  updateBusy(0.95, t("workspace.busyPackagingZip"));
  const zipBlob = await zip.generateAsync({ type: "blob" });
  const zipName = cleanName(`${baseName}_images`, "zip");
  await triggerDownload(zipName, zipBlob);
  toast(t("toasts.exportedImagesZip", { count: total, ext: ext.toUpperCase(), zipName }));
}

async function getEffectivePageLinesForExport(pgModel) {
  ensurePageModel(pgModel);
  const rawLines = pgModel.kind === "pdf" ? await extractPageTextModel(pgModel) : [];
  const effLines = pgModel.kind === "pdf" ? buildEffectiveLines(pgModel, rawLines) : [];
  const items = [];

  for (const ln of effLines) {
    // Skip lines covered by a redaction
    const redacted = pgModel.annotations.redactions.some(rd =>
      ln.x + ln.w / 2 >= rd.x && ln.x + ln.w / 2 <= rd.x + rd.w &&
      ln.y + ln.h / 2 >= rd.y && ln.y + ln.h / 2 <= rd.y + rd.h
    );
    if (redacted) continue;
    const txt = ln.words.length ? ln.words.map(w => w.text).join(" ") : ln.text;
    if (txt.trim()) {
      items.push({ text: txt, x: ln.x, y: ln.y, baselineY: ln.baselineY, fontSize: ln.fontSize });
    }
  }
  for (const box of pgModel.textEdits.addedBoxes) {
    if (box.displayMode === "check" || box.displayMode === "cross") continue;
    const plain = getRunsPlainText(getBoxRuns(box));
    if (plain.trim()) {
      items.push({ text: plain.trim(), x: box.x, y: box.y, baselineY: box.y + (box.fontSize || 14), fontSize: box.fontSize || 14 });
    }
  }
  items.sort((a, b) => Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x);
  return items;
}

async function convertWorkspaceToDocx(baseName) {
  const zip = new JSZip();
  const mode = _convertOpts.docxMode || "text";
  const xmlEsc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  let bodyXml = "";
  let extraRels = "";
  let hasImages = false;

  if (mode === "images") {
    hasImages = true;
    const total = workspace.pages.length;
    for (let i = 0; i < total; i++) {
      updateBusy(i / total, t("workspace.busySnapshotting", { cur: i + 1, total }));
      await tick();
      const pg = workspace.pages[i];
      const canvas = await renderCompositePageCanvas(pg, i, total, 1.5);
      const pngBytes = new Uint8Array(await new Promise(r => canvas.toBlob(b => b.arrayBuffer().then(r), "image/png")));
      const mediaName = `page_${i + 1}.png`;
      const relId = `rIdImg${i + 1}`;
      zip.file(`word/media/${mediaName}`, pngBytes);
      extraRels += `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mediaName}"/>`;

      const eff = getEffectivePageSize(pg);
      const maxWidthEmu = 5760000; // ~6.3 in
      const ratio = eff.heightPt / Math.max(1, eff.widthPt);
      const cx = maxWidthEmu;
      const cy = Math.round(cx * ratio);
      bodyXml += `
        <w:p>
          <w:r>
            <w:drawing>
              <wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
                <wp:extent cx="${cx}" cy="${cy}"/>
                <wp:docPr id="${i + 1}" name="Page ${i + 1}"/>
                <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
                  <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                    <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                      <pic:nvPicPr><pic:cNvPr id="${i + 1}" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr>
                      <pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
                      <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
                    </pic:pic>
                  </a:graphicData>
                </a:graphic>
              </wp:inline>
            </w:drawing>
          </w:r>
        </w:p>`;
      if (i < total - 1) bodyXml += `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
    }
  } else {
    const total = workspace.pages.length;
    for (let i = 0; i < total; i++) {
      updateBusy(i / total, t("workspace.busyExtractingText", { cur: i + 1, total }));
      await tick();
      const lines = await getEffectivePageLinesForExport(workspace.pages[i]);
      if (!lines.length) {
        bodyXml += `<w:p><w:r><w:t xml:space="preserve"> </w:t></w:r></w:p>`;
      } else {
        for (const ln of lines) {
          for (const sub of String(ln.text).split("\n")) {
            bodyXml += `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(sub)}</w:t></w:r></w:p>`;
          }
        }
      }
      if (i < total - 1) bodyXml += `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
    }
  }

  zip.file("[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
     <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
       <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
       <Default Extension="xml" ContentType="application/xml"/>
       ${hasImages ? `<Default Extension="png" ContentType="image/png"/>` : ""}
       <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
     </Types>`
  );
  zip.file("_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
     <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
       <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
     </Relationships>`
  );
  zip.file("word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
     <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
       ${extraRels}
     </Relationships>`
  );
  zip.file("word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
     <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
       <w:body>
         ${bodyXml}
         <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
       </w:body>
     </w:document>`
  );

  updateBusy(0.95, t("workspace.busyFinalizingDocx"));
  const blob = await zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  });
  const fname = cleanName(baseName, "docx");
  await triggerDownload(fname, blob);
  toast(t("toasts.exportedSize", { name: fname, size: fmtSize(blob.size) }));
}

async function convertWorkspaceToXlsx(baseName) {
  const wb = XLSX.utils.book_new();
  const total = workspace.pages.length;

  for (let i = 0; i < total; i++) {
    updateBusy(i / total, t("workspace.busyDetectingTables", { cur: i + 1, total }));
    await tick();
    const pg = workspace.pages[i];
    const items = [];

    if (pg.kind === "pdf" && pg.sourceId) {
      const src = workspace.sources.get(pg.sourceId);
      if (src?.pdfJsDoc) {
        const pdfPage = await src.pdfJsDoc.getPage(pg.originalPageIndex + 1);
        const totalRot = ((pdfPage.rotate || 0) + (pg.rotation || 0)) % 360;
        const vp1 = pdfPage.getViewport({ scale: 1, rotation: totalRot });
        const tc = await pdfPage.getTextContent();
        for (const it of tc.items) {
          if (!it.str || !it.str.trim()) continue;
          const tx = pdfjsLib.Util.transform(vp1.transform, it.transform);
          items.push({ str: it.str.trim(), x: tx[4], y: tx[5], w: it.width || 20 });
        }
      }
    }
    for (const box of (pg.textEdits?.addedBoxes || [])) {
      if (box.text && box.text.trim()) {
        items.push({ str: box.text.trim(), x: box.x, y: box.y + (box.fontSize || 12), w: box.width });
      }
    }

    items.sort((a, b) => Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x);

    // Group into rows by Y proximity
    const rowsRaw = [];
    for (const it of items) {
      let row = rowsRaw.find(r => Math.abs(r.y - it.y) <= 5);
      if (!row) {
        row = { y: it.y, cells: [] };
        rowsRaw.push(row);
      }
      row.cells.push(it);
    }

    // Cluster distinct X column anchors across all rows
    const xAnchors = [];
    const allCells = rowsRaw.flatMap(r => r.cells).sort((a, b) => a.x - b.x);
    for (const c of allCells) {
      const found = xAnchors.find(ax => Math.abs(ax - c.x) <= 22);
      if (found === undefined) xAnchors.push(c.x);
    }
    xAnchors.sort((a, b) => a - b);

    const aoa = rowsRaw.map(r => {
      const outRow = Array(Math.max(1, xAnchors.length)).fill("");
      r.cells.sort((a, b) => a.x - b.x);
      for (const c of r.cells) {
        let bestCol = 0;
        let bestDist = Infinity;
        xAnchors.forEach((ax, idx) => {
          const d = Math.abs(ax - c.x);
          if (d < bestDist) { bestDist = d; bestCol = idx; }
        });
        outRow[bestCol] = outRow[bestCol] ? `${outRow[bestCol]} ${c.str}` : c.str;
      }
      return outRow;
    });

    const sheet = XLSX.utils.aoa_to_sheet(aoa.length ? aoa : [[t("convert.xlsxEmptyPage", { page: i + 1 })]]);
    XLSX.utils.book_append_sheet(wb, sheet, `Page_${i + 1}`);
  }

  updateBusy(0.95, t("workspace.busyBuildingXlsx"));
  const outBytes = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  const blob = new Blob([outBytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const fname = cleanName(baseName, "xlsx");
  await triggerDownload(fname, blob);
  toast(t("toasts.exportedFile", {
    name: fname,
    size: fmtSize(blob.size),
    info: t("toasts.verifiedSheetsInfo", { count: wb.SheetNames.length })
  }));
}

async function convertWorkspaceToOther(baseName) {
  const fmt = _convertOpts.otherFmt || "txt";
  const total = workspace.pages.length;
  const pageTexts = [];

  for (let i = 0; i < total; i++) {
    updateBusy(i / total, t("workspace.busyExtractingText", { cur: i + 1, total }));
    await tick();
    const lines = await getEffectivePageLinesForExport(workspace.pages[i]);
    pageTexts.push(lines.map(l => l.text).join("\n"));
  }

  let blob;
  if (fmt === "txt") {
    const out = pageTexts.map((txt, i) => `${t("convert.txtPageHeader", { page: i + 1 })}\n${txt}`).join("\n\n");
    blob = new Blob([out], { type: "text/plain;charset=utf-8" });
  } else if (fmt === "html") {
    const body = pageTexts.map((txt, i) => `
      <section class="page">
        <div class="page-num">${esc(t("convert.htmlPageNum", { page: i + 1 }))}</div>
        ${txt.split("\n").map(line => `<p>${esc(line || " ")}</p>`).join("\n")}
      </section>`).join("\n");
    const lang = typeof getLanguage === "function" ? getLanguage() : "en";
    const dir = lang === "ar" ? "rtl" : "ltr";
    const html = `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><title>${esc(baseName)}</title>
      <style>body{font-family:system-ui,-apple-system,sans-serif;background:#f4f5f7;color:#111827;margin:0;padding:32px}
      .page{max-width:780px;margin:0 auto 24px;background:#fff;padding:36px 44px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.08)}
      .page-num{font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:14px}
      p{margin:0 0 8px;line-height:1.55}</style></head><body>${body}</body></html>`;
    blob = new Blob([html], { type: "text/html;charset=utf-8" });
  } else {
    const rtfEsc = s => String(s).replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}")
      .replace(/[^\x00-\x7F]/g, ch => `\\u${ch.charCodeAt(0)}?`);
    const rtfBody = pageTexts.map((txt, i) =>
      (i > 0 ? "\\page " : "") + txt.split("\n").map(line => `${rtfEsc(line)}\\par`).join("\n")
    ).join("\n");
    const rtf = `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\\fs22\n${rtfBody}\n}`;
    blob = new Blob([rtf], { type: "application/rtf" });
  }

  const fname = cleanName(baseName, fmt);
  await triggerDownload(fname, blob);
  toast(t("toasts.exportedSize", { name: fname, size: fmtSize(blob.size) }));
}
