/* pdf-text-engine.js – pdf.js rendering, text layer extraction (Line/Word/Letter), and color sampling */
let _pdfWorkerInit = false;
let _measureCanvas = null;

async function ensurePdfJsWorker() {
  if (_pdfWorkerInit || typeof pdfjsLib === "undefined") return;
  _pdfWorkerInit = true;
  const cdnWorker = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  try {
    if (typeof location !== "undefined" && location.protocol.startsWith("http")) {
      const res = await fetch(cdnWorker);
      if (res.ok) {
        const blob = new Blob([await res.text()], { type: "application/javascript" });
        pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
        return;
      }
    }
  } catch {}
  pdfjsLib.GlobalWorkerOptions.workerSrc = cdnWorker;
}

function getMeasureCtx() {
  if (!_measureCanvas) _measureCanvas = document.createElement("canvas");
  return _measureCanvas.getContext("2d");
}

function buildCssFont(fontFamily, fontSize, bold, italic) {
  const fam = fontFamily === "Times"
    ? '"Times New Roman", Times, Georgia, serif'
    : fontFamily === "Courier"
      ? '"Courier New", Courier, monospace'
      : 'Helvetica, Arial, sans-serif';
  return `${italic ? "italic " : ""}${bold ? "bold " : ""}${fontSize}px ${fam}`;
}

function inferFontMeta(page, item, styles) {
  const st = (styles && item.fontName && styles[item.fontName]) || {};
  let rawName = item.fontName || "";
  try {
    if (page && page.commonObjs && item.fontName && page.commonObjs.has(item.fontName)) {
      const fo = page.commonObjs.get(item.fontName);
      if (fo && fo.name) rawName += " " + fo.name;
    }
  } catch {}

  const lower = rawName.toLowerCase();
  const stFam = (st.fontFamily || "").toLowerCase();

  let fontFamily = "Helvetica";
  if (/courier|mono|consola|menlo|fixed/i.test(lower) || stFam.includes("mono")) {
    fontFamily = "Courier";
  } else if (/times|serif|garamond|georgia|cambria|palatino/i.test(lower) || (stFam.includes("serif") && !stFam.includes("sans"))) {
    fontFamily = "Times";
  }

  const bold = /bold|black|heavy|semibold|demi|\bbd\b/i.test(lower);
  const italic = /italic|oblique|slant|\bit\b/i.test(lower);
  return { fontFamily, bold, italic };
}

/**
 * Render a unified PageModel's base content (unmodified PDF page, image, or blank sheet)
 * onto an offscreen/cached canvas at the requested renderScale.
 */
async function renderPageBaseCanvas(pageModel, renderScale = 1.5) {
  const key = pageModel.kind === "pdf"
    ? `${pageModel.sourceId}:${pageModel.originalPageIndex}:${renderScale.toFixed(2)}`
    : pageModel.kind === "img"
      ? `${pageModel.sourceId}:img:${renderScale.toFixed(2)}`
      : `blank:${Math.round(pageModel.widthPt)}x${Math.round(pageModel.heightPt)}:${renderScale.toFixed(2)}`;

  if (workspace.pageRenderCache.has(key)) {
    return workspace.pageRenderCache.get(key);
  }

  const canvas = document.createElement("canvas");
  const wPx = Math.max(1, Math.round(pageModel.widthPt * renderScale));
  const hPx = Math.max(1, Math.round(pageModel.heightPt * renderScale));
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, wPx, hPx);

  if (pageModel.kind === "pdf") {
    const src = workspace.sources.get(pageModel.sourceId);
    if (src && src.pdfJsDoc) {
      const pdfPage = await src.pdfJsDoc.getPage(pageModel.originalPageIndex + 1);
      const vp = pdfPage.getViewport({ scale: renderScale });
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    }
  } else if (pageModel.kind === "img") {
    const src = workspace.sources.get(pageModel.sourceId);
    if (src && src.imgBitmap) {
      const m = 24 * renderScale;
      const availW = wPx - 2 * m;
      const availH = hPx - 2 * m;
      const s = Math.min(availW / src.imgBitmap.width, availH / src.imgBitmap.height);
      const dw = src.imgBitmap.width * s;
      const dh = src.imgBitmap.height * s;
      ctx.drawImage(src.imgBitmap, (wPx - dw) / 2, (hPx - dh) / 2, dw, dh);
    }
  }

  // Keep cache bounded reasonably
  if (workspace.pageRenderCache.size > 90) {
    const firstKey = workspace.pageRenderCache.keys().next().value;
    workspace.pageRenderCache.delete(firstKey);
  }
  workspace.pageRenderCache.set(key, canvas);
  return canvas;
}

/**
 * Sample median background color around the perimeter of rect (in scale-1 PDF pts)
 * and dominant text ink color inside rect.
 */
function sampleRegionColors(canvas, renderScale, rect) {
  if (!canvas || !canvas.width || !canvas.height) {
    return { bgColor: "#ffffff", color: "#111827" };
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const pad = Math.max(2, Math.round(2 * renderScale));
  const x0 = clamp(Math.floor(rect.x * renderScale) - pad, 0, canvas.width - 1);
  const y0 = clamp(Math.floor(rect.y * renderScale) - pad, 0, canvas.height - 1);
  const x1 = clamp(Math.ceil((rect.x + rect.w) * renderScale) + pad, 1, canvas.width);
  const y1 = clamp(Math.ceil((rect.y + rect.h) * renderScale) + pad, 1, canvas.height);

  const rw = Math.max(1, x1 - x0);
  const rh = Math.max(1, y1 - y0);
  let data;
  try {
    data = ctx.getImageData(x0, y0, rw, rh).data;
  } catch {
    return { bgColor: "#ffffff", color: "#111827" };
  }

  const rs = [], gs = [], bs = [];
  const pushPx = (px, py) => {
    const idx = (py * rw + px) * 4;
    rs.push(data[idx]);
    gs.push(data[idx + 1]);
    bs.push(data[idx + 2]);
  };

  // Sample outer perimeter ring (top & bottom rows, left & right cols)
  const stepX = Math.max(1, Math.floor(rw / 24));
  const stepY = Math.max(1, Math.floor(rh / 12));
  for (let x = 0; x < rw; x += stepX) {
    pushPx(x, 0);
    if (rh > 1) pushPx(x, rh - 1);
  }
  for (let y = 0; y < rh; y += stepY) {
    pushPx(0, y);
    if (rw > 1) pushPx(rw - 1, y);
  }

  const median = arr => {
    if (!arr.length) return 255;
    const s = arr.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };

  const bgR = median(rs);
  const bgG = median(gs);
  const bgB = median(bs);
  const bgColor = rgbToHex(bgR, bgG, bgB);

  // Sample interior to find ink pixel furthest in color distance from bg
  let bestDist = 0;
  let inkR = bgR > 128 ? 17 : 255;
  let inkG = bgG > 128 ? 24 : 255;
  let inkB = bgB > 128 ? 39 : 255;

  const ix0 = Math.min(rw - 1, pad);
  const iy0 = Math.min(rh - 1, pad);
  const ix1 = Math.max(ix0 + 1, rw - pad);
  const iy1 = Math.max(iy0 + 1, rh - pad);
  const iStepX = Math.max(1, Math.floor((ix1 - ix0) / 36));
  const iStepY = Math.max(1, Math.floor((iy1 - iy0) / 14));

  for (let y = iy0; y < iy1; y += iStepY) {
    for (let x = ix0; x < ix1; x += iStepX) {
      const idx = (y * rw + x) * 4;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      const dist = dr * dr + dg * dg + db * db;
      if (dist > bestDist) {
        bestDist = dist;
        inkR = data[idx];
        inkG = data[idx + 1];
        inkB = data[idx + 2];
      }
    }
  }

  // Only adopt sampled ink color if significantly distinct from bgColor
  const inkColor = bestDist > 1800 ? rgbToHex(inkR, inkG, inkB) : (bgR > 128 ? "#111827" : "#ffffff");
  return { bgColor, color: inkColor };
}

/**
 * Extract visual lines, words, and individual characters for a PDF page
 * in scale-1 top-left viewport coordinates (PDF points).
 */
async function extractPageTextModel(pageModel) {
  if (pageModel.kind !== "pdf" || !pageModel.sourceId) return [];
  const cacheKey = `${pageModel.sourceId}:${pageModel.originalPageIndex}`;
  if (workspace.extractedTextCache.has(cacheKey)) {
    return workspace.extractedTextCache.get(cacheKey);
  }

  const src = workspace.sources.get(pageModel.sourceId);
  if (!src || !src.pdfJsDoc) return [];

  const pdfPage = await src.pdfJsDoc.getPage(pageModel.originalPageIndex + 1);
  const vp1 = pdfPage.getViewport({ scale: 1 });
  const baseCanvas = await renderPageBaseCanvas(pageModel, 1.5);
  const textContent = await pdfPage.getTextContent();
  const styles = textContent.styles || {};
  const mCtx = getMeasureCtx();

  // Map raw pdf.js items to normalized viewport scale-1 tokens
  const tokens = [];
  for (const item of textContent.items) {
    if (!item || typeof item.str !== "string" || item.str.length === 0) continue;
    // Skip pure whitespace items unless they occupy significant width inside a line
    const tx = pdfjsLib.Util.transform(vp1.transform, item.transform);
    const fontSize = Math.max(4, Math.hypot(tx[2], tx[3]) || item.height || Math.hypot(tx[0], tx[1]) || 12);
    const angle = Math.atan2(tx[1], tx[0]);
    const baselineX = tx[4];
    const baselineY = tx[5];

    // Ignore rotated vertical watermark fragments for horizontal clustering unless handled cleanly
    const isHorizontal = Math.abs(angle) < 0.35;
    if (!isHorizontal) continue;

    const width = Math.max(
      item.width || 0,
      item.str.trim() ? fontSize * 0.35 * item.str.length : 0
    );
    if (width <= 0 && !item.str.trim()) continue;

    const meta = inferFontMeta(pdfPage, item, styles);
    tokens.push({
      str: item.str,
      x: baselineX,
      endX: baselineX + width,
      w: width,
      baselineY,
      y: baselineY - fontSize * 0.86,
      h: fontSize * 1.18,
      fontSize,
      ...meta
    });
  }

  // Sort top-to-bottom, then left-to-right
  tokens.sort((a, b) => {
    const dy = a.baselineY - b.baselineY;
    if (Math.abs(dy) > 2.5) return dy;
    return a.x - b.x;
  });

  // Group tokens into visual lines (respecting column gaps!)
  const rawLines = [];
  for (const tok of tokens) {
    if (!tok.str.trim() && tok.w < 1) continue;
    let targetLine = null;
    for (let i = rawLines.length - 1; i >= 0; i--) {
      const ln = rawLines[i];
      if (Math.abs(tok.baselineY - ln.baselineY) > Math.max(2.5, ln.fontSize * 0.38)) {
        if (tok.baselineY - ln.baselineY > 20) break;
        continue;
      }
      if (Math.abs(tok.fontSize - ln.fontSize) > Math.max(4, ln.fontSize * 0.45)) continue;
      const gap = tok.x - ln.endX;
      // Same line if overlapping slightly or within ~1.6em horizontal gap
      if (gap >= -ln.fontSize * 0.6 && gap <= Math.max(14, ln.fontSize * 1.65)) {
        targetLine = ln;
        break;
      }
    }

    if (!targetLine) {
      rawLines.push({
        tokens: [tok],
        baselineY: tok.baselineY,
        x: tok.x,
        endX: tok.endX,
        y: tok.y,
        bottomY: tok.y + tok.h,
        fontSize: tok.fontSize,
        fontFamily: tok.fontFamily,
        bold: tok.bold,
        italic: tok.italic
      });
    } else {
      targetLine.tokens.push(tok);
      targetLine.x = Math.min(targetLine.x, tok.x);
      targetLine.endX = Math.max(targetLine.endX, tok.endX);
      targetLine.y = Math.min(targetLine.y, tok.y);
      targetLine.bottomY = Math.max(targetLine.bottomY, tok.y + tok.h);
    }
  }

  // Convert each clustered line into full Line + Chars + Words model
  const lines = [];
  rawLines.forEach((ln, lineIdx) => {
    ln.tokens.sort((a, b) => a.x - b.x);
    let fullText = "";
    const chars = [];

    for (let t = 0; t < ln.tokens.length; t++) {
      const tok = ln.tokens[t];
      if (t > 0) {
        const prev = ln.tokens[t - 1];
        const gap = tok.x - prev.endX;
        const needsSpace =
          gap > Math.max(1.5, ln.fontSize * 0.2) &&
          !fullText.endsWith(" ") &&
          !tok.str.startsWith(" ");
        if (needsSpace) {
          chars.push({
            char: " ",
            index: fullText.length,
            x: prev.endX,
            y: ln.y,
            w: gap,
            h: ln.bottomY - ln.y,
            baselineY: ln.baselineY,
            fontSize: ln.fontSize
          });
          fullText += " ";
        }
      }

      // Compute proportional character boxes across tok.w
      mCtx.font = buildCssFont(tok.fontFamily, tok.fontSize, tok.bold, tok.italic);
      const cum = [0];
      for (let c = 1; c <= tok.str.length; c++) {
        cum.push(mCtx.measureText(tok.str.slice(0, c)).width);
      }
      const totalM = cum[tok.str.length] || tok.w || 1;
      const scaleW = tok.w / totalM;

      for (let c = 0; c < tok.str.length; c++) {
        const cx = tok.x + cum[c] * scaleW;
        const cw = Math.max(1.5, (cum[c + 1] - cum[c]) * scaleW);
        chars.push({
          char: tok.str[c],
          index: fullText.length,
          x: cx,
          y: tok.y,
          w: cw,
          h: tok.h,
          baselineY: tok.baselineY,
          fontSize: tok.fontSize
        });
        fullText += tok.str[c];
      }
    }

    const trimmed = fullText.trim();
    if (!trimmed) return;

    // Trim leading/trailing pure space chars from bounds
    let firstNonSpace = 0;
    while (firstNonSpace < chars.length && chars[firstNonSpace].char === " ") firstNonSpace++;
    let lastNonSpace = chars.length - 1;
    while (lastNonSpace >= 0 && chars[lastNonSpace].char === " ") lastNonSpace--;
    if (firstNonSpace > lastNonSpace) return;

    const activeChars = chars.slice(firstNonSpace, lastNonSpace + 1).map((ch, idx) => ({
      ...ch,
      index: idx
    }));
    const lineText = activeChars.map(c => c.char).join("");
    const lineX = activeChars[0].x;
    const lineEndX = activeChars[activeChars.length - 1].x + activeChars[activeChars.length - 1].w;
    const lineW = Math.max(4, lineEndX - lineX);
    const lineH = Math.max(6, ln.bottomY - ln.y);

    // Tokenize words with exact character-derived boxes
    const words = [];
    let curWord = null;
    activeChars.forEach((ch, idx) => {
      if (!/\s/.test(ch.char)) {
        if (!curWord) {
          curWord = {
            wordIdx: words.length,
            text: ch.char,
            startIdx: idx,
            endIdx: idx,
            x: ch.x,
            y: ch.y,
            endX: ch.x + ch.w,
            bottomY: ch.y + ch.h
          };
        } else {
          curWord.text += ch.char;
          curWord.endIdx = idx;
          curWord.endX = Math.max(curWord.endX, ch.x + ch.w);
          curWord.y = Math.min(curWord.y, ch.y);
          curWord.bottomY = Math.max(curWord.bottomY, ch.y + ch.h);
        }
      } else if (curWord) {
        curWord.w = Math.max(2, curWord.endX - curWord.x);
        curWord.h = Math.max(4, curWord.bottomY - curWord.y);
        words.push(curWord);
        curWord = null;
      }
    });
    if (curWord) {
      curWord.w = Math.max(2, curWord.endX - curWord.x);
      curWord.h = Math.max(4, curWord.bottomY - curWord.y);
      words.push(curWord);
    }

    const maskRect = {
      x: Math.max(0, lineX - 1.5),
      y: Math.max(0, ln.y - 1),
      w: lineW + 3,
      h: lineH + 2
    };
    const sampled = sampleRegionColors(baseCanvas, 1.5, maskRect);

    lines.push({
      lineId: `ln_${lineIdx}`,
      text: lineText,
      x: lineX,
      y: ln.y,
      w: lineW,
      h: lineH,
      maskRect,
      baselineY: ln.baselineY,
      fontSize: Math.round(ln.fontSize * 10) / 10,
      fontFamily: ln.fontFamily,
      bold: ln.bold,
      italic: ln.italic,
      bgColor: sampled.bgColor,
      color: sampled.color,
      chars: activeChars,
      words
    });
  });

  workspace.extractedTextCache.set(cacheKey, lines);
  return lines;
}
