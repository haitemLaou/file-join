/* pdf-merger.js – PDF/Image ingestion, text-to-PDF conversion, and full studio pdf-lib export compilation */

async function ingestFilesAsPdfSources(fileEntries, onProgress = () => {}) {
  await ensurePdfJsWorker();
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const newPages = [];
  let idx = 0;

  for (const entry of fileEntries) {
    onProgress(idx++ / Math.max(1, fileEntries.length), t("workspace.busyLoadingFile", { name: entry.name }));
    await tick();

    if (entry.kind === "pdf") {
      const ab = await entry.file.arrayBuffer();
      const rawBytes = new Uint8Array(ab);
      const pdfBytes = rawBytes.slice();
      const pdfJsDoc = await pdfjsLib.getDocument({ data: rawBytes.slice() }).promise;
      const srcId = nextId("src");
      const pageCount = pdfJsDoc.numPages;

      workspace.sources.set(srcId, {
        id: srcId,
        kind: "pdf",
        name: entry.name,
        pdfBytes,
        pdfJsDoc
      });

      for (let p = 0; p < pageCount; p++) {
        const pdfPage = await pdfJsDoc.getPage(p + 1);
        const vp = pdfPage.getViewport({ scale: 1 });
        newPages.push(ensurePageModel({
          id: nextId("pg"),
          sourceId: srcId,
          originalPageIndex: p,
          kind: "pdf",
          sourceName: pageCount > 1 ? `${entry.name} · p.${p + 1}` : entry.name,
          widthPt: vp.width,
          heightPt: vp.height,
          rotation: 0,
          cropBox: null,
          textEdits: { patchedItems: [], addedBoxes: [] },
          annotations: createEmptyAnnotations()
        }));
      }
    } else if (entry.kind === "img") {
      let imgBytes;
      let imgType = entry.img;
      let bm;
      if (imgType === "webp") {
        bm = await createImageBitmap(entry.file);
        const c = document.createElement("canvas");
        c.width = bm.width;
        c.height = bm.height;
        c.getContext("2d").drawImage(bm, 0, 0);
        imgBytes = new Uint8Array(await new Promise(r => c.toBlob(r, "image/png")).then(b => b.arrayBuffer()));
        imgType = "png";
      } else {
        imgBytes = new Uint8Array(await entry.file.arrayBuffer());
        bm = await createImageBitmap(entry.file);
      }

      const land = bm.width > bm.height;
      const W = land ? 841.89 : 595.28;
      const H = land ? 595.28 : 841.89;
      const srcId = nextId("src");

      workspace.sources.set(srcId, {
        id: srcId,
        kind: "img",
        name: entry.name,
        imgBytes,
        imgType,
        imgBitmap: bm,
        widthPt: W,
        heightPt: H
      });

      newPages.push(ensurePageModel({
        id: nextId("pg"),
        sourceId: srcId,
        originalPageIndex: 0,
        kind: "img",
        sourceName: entry.name,
        widthPt: W,
        heightPt: H,
        rotation: 0,
        cropBox: null,
        textEdits: { patchedItems: [], addedBoxes: [] },
        annotations: createEmptyAnnotations()
      }));
    } else if (entry.kind === "txt" || entry.kind === "csv") {
      const text = await decode(entry);
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const fontSize = 11;
      const lineH = 15;
      const W = 595.28;
      const H = 841.89;
      const margin = 48;
      const maxW = W - 2 * margin;
      const wrappedLines = wrapPdfText(text, font, fontSize, maxW);

      let page = doc.addPage([W, H]);
      let y = H - margin;
      for (const ln of wrappedLines) {
        if (y < margin + lineH) {
          page = doc.addPage([W, H]);
          y = H - margin;
        }
        const safe = safePdfText(ln, font);
        if (safe) page.drawText(safe, { x: margin, y, size: fontSize, font, color: rgb(0.07, 0.09, 0.15) });
        y -= lineH;
      }

      const pdfBytes = new Uint8Array(await doc.save());
      const pdfJsDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
      const srcId = nextId("src");

      workspace.sources.set(srcId, {
        id: srcId,
        kind: "pdf",
        name: entry.name,
        pdfBytes,
        pdfJsDoc
      });

      for (let p = 0; p < pdfJsDoc.numPages; p++) {
        const pdfPage = await pdfJsDoc.getPage(p + 1);
        const vp = pdfPage.getViewport({ scale: 1 });
        newPages.push(ensurePageModel({
          id: nextId("pg"),
          sourceId: srcId,
          originalPageIndex: p,
          kind: "pdf",
          sourceName: pdfJsDoc.numPages > 1 ? `${entry.name} · p.${p + 1}` : entry.name,
          widthPt: vp.width,
          heightPt: vp.height,
          rotation: 0,
          cropBox: null,
          textEdits: { patchedItems: [], addedBoxes: [] },
          annotations: createEmptyAnnotations()
        }));
      }
    }
  }

  onProgress(1, t("workspace.busyReady"));
  return newPages;
}

function getStandardFontEnum(fontFamily, bold, italic) {
  const { StandardFonts } = PDFLib;
  if (fontFamily === "Times") {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (fontFamily === "Courier") {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

function safePdfText(str, font) {
  if (!str) return "";
  const normalized = String(str)
    .replace(/\u00a0|\u202f/g, " ")
    .replace(/\t/g, "  ")
    .replace(/→/g, "->")
    .replace(/←/g, "<-")
    .replace(/✓|✔/g, "v")
    .replace(/\r/g, "");
  try {
    font.encodeText(normalized);
    return normalized;
  } catch {
    let out = "";
    for (const ch of normalized) {
      try {
        font.encodeText(ch);
        out += ch;
      } catch {
        out += "?";
      }
    }
    return out;
  }
}

function wrapPdfText(text, font, fontSize, maxWidth) {
  const paras = String(text || "").split("\n");
  const lines = [];
  for (const para of paras) {
    if (!para) {
      lines.push("");
      continue;
    }
    const words = para.split(/( +)/);
    let cur = "";
    for (const token of words) {
      const cand = cur + token;
      const safeCand = safePdfText(cand, font);
      if (font.widthOfTextAtSize(safeCand, fontSize) <= maxWidth || !cur) {
        if (font.widthOfTextAtSize(safeCand, fontSize) <= maxWidth) {
          cur = cand;
        } else {
          for (const ch of token) {
            const c2 = cur + ch;
            if (cur && font.widthOfTextAtSize(safePdfText(c2, font), fontSize) > maxWidth) {
              lines.push(cur);
              cur = ch;
            } else {
              cur = c2;
            }
          }
        }
      } else {
        lines.push(cur.replace(/ +$/, ""));
        cur = token.replace(/^ +/, "");
      }
    }
    lines.push(cur);
  }
  return lines;
}

function dataUrlToUint8Array(dataUrl) {
  const comma = dataUrl.indexOf(",");
  const b64 = dataUrl.slice(comma + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function appendPdfAnnotation(outDoc, outPage, annotDictObj) {
  const { PDFName } = PDFLib;
  const ref = outDoc.context.register(outDoc.context.obj(annotDictObj));
  let annots = outPage.node.lookup(PDFName.of("Annots"));
  if (!annots) {
    annots = outDoc.context.obj([]);
    outPage.node.set(PDFName.of("Annots"), annots);
  }
  if (typeof annots.push === "function") annots.push(ref);
}

/**
 * Compile workspace pages (or subsetIndices) with ALL visual edits, annotations, rotations,
 * crops, signatures, stamps, redactions, watermarks, headers/footers, form fields & links into a PDF Blob.
 */
async function compileWorkspacePdf(onProgress = () => {}, subsetIndices = null) {
  const { PDFDocument, rgb, degrees, LineCapStyle, PDFString } = PDFLib;
  if (!workspace.pages.length) {
    throw new Error("Document has no pages to export.");
  }

  const targetIndices = Array.isArray(subsetIndices) && subsetIndices.length
    ? subsetIndices
    : workspace.pages.map((_, idx) => idx);

  const outDoc = await PDFDocument.create();
  const flattenMode = !!workspace.documentSettings.flattenOnExport && !subsetIndices;

  if (flattenMode) {
    for (let k = 0; k < targetIndices.length; k++) {
      const pIdx = targetIndices[k];
      const pgModel = workspace.pages[pIdx];
      onProgress(k / targetIndices.length, t("workspace.busyFlatteningPage", { cur: k + 1, total: targetIndices.length }));
      await tick();
      const eff = getEffectivePageSize(pgModel);
      const canvas = await renderCompositePageCanvas(pgModel, pIdx, workspace.pages.length, 2.0);
      const pngBytes = new Uint8Array(await new Promise(r => canvas.toBlob(b => b.arrayBuffer().then(r), "image/png")));
      const emb = await outDoc.embedPng(pngBytes);
      const outPage = outDoc.addPage([eff.widthPt, eff.heightPt]);
      outPage.drawImage(emb, { x: 0, y: 0, width: eff.widthPt, height: eff.heightPt });
    }
    applyDocumentMetadataToPdf(outDoc);
    const flatBytes = await outDoc.save();
    return {
      blob: new Blob([flatBytes], { type: "application/pdf" }),
      info: t("toasts.verifiedFlattenedInfo", { count: targetIndices.length })
    };
  }

  const loadedSrcDocs = new Map();
  const fontCache = new Map();
  const imgEmbedCache = new Map();
  const deferredInternalLinks = [];
  let formFieldCounter = 0;

  const getFont = async (family, bold, italic) => {
    const key = `${family || "Helvetica"}:${!!bold}:${!!italic}`;
    if (!fontCache.has(key)) {
      fontCache.set(key, await outDoc.embedFont(getStandardFontEnum(family, bold, italic)));
    }
    return fontCache.get(key);
  };

  const getEmbeddedDataUrlImage = async dataUrl => {
    if (imgEmbedCache.has(dataUrl)) return imgEmbedCache.get(dataUrl);
    const bytes = dataUrlToUint8Array(dataUrl);
    const isJpg = /^data:image\/jpe?g/i.test(dataUrl);
    const emb = isJpg ? await outDoc.embedJpg(bytes) : await outDoc.embedPng(bytes);
    imgEmbedCache.set(dataUrl, emb);
    return emb;
  };

  for (let k = 0; k < targetIndices.length; k++) {
    const pIdx = targetIndices[k];
    const pgModel = ensurePageModel(workspace.pages[pIdx]);
    onProgress(k / targetIndices.length, t("workspace.busyCompilingPage", { cur: k + 1, total: targetIndices.length }));
    await tick();

    let outPage;
    let vp1 = null;

    if (pgModel.kind === "pdf") {
      const src = workspace.sources.get(pgModel.sourceId);
      if (!src) throw new Error(`Missing source for page ${pIdx + 1}`);
      if (!loadedSrcDocs.has(src.id)) {
        loadedSrcDocs.set(src.id, await PDFDocument.load(src.pdfBytes));
      }
      const srcPdfDoc = loadedSrcDocs.get(src.id);
      const srcPage = srcPdfDoc.getPage(pgModel.originalPageIndex);
      const rot = ((pgModel.rotation || 0) % 360 + 360) % 360;

      if (rot === 0) {
        const [copied] = await outDoc.copyPages(srcPdfDoc, [pgModel.originalPageIndex]);
        outPage = outDoc.addPage(copied);
        if (src.pdfJsDoc) {
          const pdfJsPage = await src.pdfJsDoc.getPage(pgModel.originalPageIndex + 1);
          vp1 = pdfJsPage.getViewport({ scale: 1 });
        }
      } else {
        // Embed rotated PDF page onto a fresh upright page so all overlays, AcroForm & CropBox stay upright
        let embeddedOk = false;
        try {
          const emb = await outDoc.embedPage(srcPage);
          const pdfJsPage = src.pdfJsDoc ? await src.pdfJsDoc.getPage(pgModel.originalPageIndex + 1) : null;
          const origRot = pdfJsPage ? (pdfJsPage.rotate || 0) : 0;
          const totalRot = (origRot + rot) % 360;
          outPage = outDoc.addPage([pgModel.widthPt, pgModel.heightPt]);
          if (totalRot === 0) {
            outPage.drawPage(emb, { x: 0, y: 0 });
          } else if (totalRot === 90) {
            outPage.drawPage(emb, { x: 0, y: pgModel.heightPt, rotate: degrees(-90) });
          } else if (totalRot === 180) {
            outPage.drawPage(emb, { x: pgModel.widthPt, y: pgModel.heightPt, rotate: degrees(180) });
          } else if (totalRot === 270) {
            outPage.drawPage(emb, { x: pgModel.widthPt, y: 0, rotate: degrees(90) });
          }
          vp1 = null;
          embeddedOk = true;
        } catch {
          embeddedOk = false;
        }
        if (!embeddedOk) {
          const [copied] = await outDoc.copyPages(srcPdfDoc, [pgModel.originalPageIndex]);
          outPage = outDoc.addPage(copied);
          const origRot = outPage.getRotation().angle || 0;
          const totalRot = (origRot + rot) % 360;
          outPage.setRotation(degrees(totalRot));
          if (src.pdfJsDoc) {
            const pdfJsPage = await src.pdfJsDoc.getPage(pgModel.originalPageIndex + 1);
            vp1 = pdfJsPage.getViewport({ scale: 1, rotation: totalRot });
          }
        }
      }
    } else if (pgModel.kind === "img") {
      const src = workspace.sources.get(pgModel.sourceId);
      if (!src) throw new Error(`Missing image source for page ${pIdx + 1}`);
      const im = src.imgType === "png"
        ? await outDoc.embedPng(src.imgBytes)
        : await outDoc.embedJpg(src.imgBytes);
      const W = pgModel.widthPt;
      const H = pgModel.heightPt;
      const rot = ((pgModel.rotation || 0) % 360 + 360) % 360;
      const m = 24;
      const unrotW = (rot === 90 || rot === 270) ? H : W;
      const unrotH = (rot === 90 || rot === 270) ? W : H;
      const s = Math.min((unrotW - 2 * m) / im.width, (unrotH - 2 * m) / im.height);
      const dw = im.width * s;
      const dh = im.height * s;

      outPage = outDoc.addPage([W, H]);
      if (rot === 0) {
        outPage.drawImage(im, { x: (W - dw) / 2, y: (H - dh) / 2, width: dw, height: dh });
      } else if (rot === 90) {
        outPage.drawImage(im, { x: (W - dh) / 2, y: (H + dw) / 2, width: dw, height: dh, rotate: degrees(-90) });
      } else if (rot === 180) {
        outPage.drawImage(im, { x: (W + dw) / 2, y: (H + dh) / 2, width: dw, height: dh, rotate: degrees(180) });
      } else if (rot === 270) {
        outPage.drawImage(im, { x: (W + dh) / 2, y: (H - dw) / 2, width: dw, height: dh, rotate: degrees(90) });
      }
    } else {
      outPage = outDoc.addPage([pgModel.widthPt || 595.28, pgModel.heightPt || 841.89]);
    }

    const pageH = pgModel.heightPt || outPage.getSize().height;

    const toPdfPoint = (vx, vy) => {
      if (!vp1) return [vx, pageH - vy];
      return vp1.convertToPdfPoint(vx, vy);
    };

    const toPdfRect = (vx, vy, vw, vh) => {
      if (!vp1) {
        return { x: vx, y: pageH - vy - vh, width: vw, height: vh };
      }
      const c1 = vp1.convertToPdfPoint(vx, vy);
      const c2 = vp1.convertToPdfPoint(vx + vw, vy);
      const c3 = vp1.convertToPdfPoint(vx, vy + vh);
      const c4 = vp1.convertToPdfPoint(vx + vw, vy + vh);
      const xs = [c1[0], c2[0], c3[0], c4[0]];
      const ys = [c1[1], c2[1], c3[1], c4[1]];
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    };

    const toPdfTextOrigin = (vx, baselineY) => {
      if (!vp1) {
        return { x: vx, y: pageH - baselineY, angleDeg: 0 };
      }
      const p0 = vp1.convertToPdfPoint(vx, baselineY);
      const p1 = vp1.convertToPdfPoint(vx + 10, baselineY);
      const angleDeg = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI;
      return { x: p0[0], y: p0[1], angleDeg };
    };

    const drawViewportLine = (x1, y1, x2, y2, thickness, colorHex, opacity = 1) => {
      const p1 = toPdfPoint(x1, y1);
      const p2 = toPdfPoint(x2, y2);
      const c = hexToRgb01(colorHex);
      outPage.drawLine({
        start: { x: p1[0], y: p1[1] },
        end: { x: p2[0], y: p2[1] },
        thickness,
        color: rgb(c.r, c.g, c.b),
        opacity,
        lineCap: LineCapStyle.Round
      });
    };

    const drawImageInViewport = (im, vx, vy, vw, vh, extraRotDeg = 0, opacity = 1) => {
      const cx = vx + vw / 2;
      const cy = vy + vh / 2;
      const rad = (extraRotDeg * Math.PI) / 180;
      const rotPt = (dx, dy) => [
        cx + dx * Math.cos(rad) - dy * Math.sin(rad),
        cy + dx * Math.sin(rad) + dy * Math.cos(rad)
      ];
      const [blX, blY] = rotPt(-vw / 2, vh / 2);
      const [brX, brY] = rotPt(vw / 2, vh / 2);
      const pBL = toPdfPoint(blX, blY);
      const pBR = toPdfPoint(brX, brY);
      const angleDeg = Math.atan2(pBR[1] - pBL[1], pBR[0] - pBL[0]) * 180 / Math.PI;
      const opts = { x: pBL[0], y: pBL[1], width: vw, height: vh, opacity };
      if (Math.abs(angleDeg) > 0.01) opts.rotate = degrees(angleDeg);
      outPage.drawImage(im, opts);
    };

    const edits = pgModel.textEdits || { patchedItems: [], addedBoxes: [] };
    const an = pgModel.annotations;

    // 1. Patched existing PDF text masks & mixed-style replacement runs
    for (const patch of (edits.patchedItems || [])) {
      const mr = patch.maskRect;
      if (mr && mr.w > 0 && mr.h > 0) {
        const bg = hexToRgb01(patch.bgColor || "#ffffff");
        const rect = toPdfRect(mr.x, mr.y, mr.w, mr.h);
        outPage.drawRectangle({ ...rect, color: rgb(bg.r, bg.g, bg.b) });
      }
      const patchRuns = getPatchRuns(patch);
      let curX = patch.x;
      for (const r of patchRuns) {
        if (!r.text) continue;
        const font = await getFont(r.fontFamily, r.bold, r.italic);
        const safe = safePdfText(r.text, font);
        if (safe) {
          const tc = hexToRgb01(r.color || "#111827");
          const origin = toPdfTextOrigin(curX, patch.baselineY);
          const opts = { x: origin.x, y: origin.y, size: r.fontSize || 12, font, color: rgb(tc.r, tc.g, tc.b) };
          if (Math.abs(origin.angleDeg) > 0.01) opts.rotate = degrees(origin.angleDeg);
          outPage.drawText(safe, opts);
          curX += font.widthOfTextAtSize(safe, r.fontSize || 12);
        }
      }
    }

    // 2. Added text boxes (Mixed-style runs, Checkmark, Cross, Comb boxes, Letter Spacing)
    for (const box of (edits.addedBoxes || [])) {
      const mode = box.displayMode || "text";
      if (mode === "check") {
        const thick = Math.max(1.6, Math.min(box.width, box.height) * 0.14);
        drawViewportLine(box.x + box.width * 0.18, box.y + box.height * 0.52, box.x + box.width * 0.42, box.y + box.height * 0.76, thick, box.color || "#111827");
        drawViewportLine(box.x + box.width * 0.42, box.y + box.height * 0.76, box.x + box.width * 0.84, box.y + box.height * 0.24, thick, box.color || "#111827");
        continue;
      }
      if (mode === "cross") {
        const thick = Math.max(1.6, Math.min(box.width, box.height) * 0.14);
        drawViewportLine(box.x + box.width * 0.22, box.y + box.height * 0.22, box.x + box.width * 0.78, box.y + box.height * 0.78, thick, box.color || "#111827");
        drawViewportLine(box.x + box.width * 0.78, box.y + box.height * 0.22, box.x + box.width * 0.22, box.y + box.height * 0.78, thick, box.color || "#111827");
        continue;
      }
      const boxRuns = getBoxRuns(box);
      const plainText = getRunsPlainText(boxRuns);
      if (!plainText || !plainText.trim()) continue;

      const runFonts = new Map();
      for (const r of boxRuns) {
        const fk = `${r.fontFamily}:${!!r.bold}:${!!r.italic}`;
        if (!runFonts.has(fk)) runFonts.set(fk, await getFont(r.fontFamily, r.bold, r.italic));
      }
      const getRunFont = r => runFonts.get(`${r.fontFamily}:${!!r.bold}:${!!r.italic}`);
      const pad = 4;

      if (mode === "comb") {
        const baseFs = Number(box.fontSize) || 14;
        const step = baseFs * 0.72 + (Number(box.letterSpacing) || 6);
        let curX = box.x + pad;
        const baselineY = box.y + pad + baseFs * 0.88;
        for (const r of boxRuns) {
          const font = getRunFont(r);
          const tc = hexToRgb01(r.color || "#111827");
          for (const ch of r.text.replace(/\n/g, " ")) {
            const safe = safePdfText(ch, font);
            if (safe.trim()) {
              const origin = toPdfTextOrigin(curX, baselineY);
              const opts = { x: origin.x, y: origin.y, size: r.fontSize || baseFs, font, color: rgb(tc.r, tc.g, tc.b) };
              if (Math.abs(origin.angleDeg) > 0.01) opts.rotate = degrees(origin.angleDeg);
              outPage.drawText(safe, opts);
            }
            curX += step;
          }
        }
      } else {
        const maxW = Math.max(16, (box.width || 160) - pad * 2);
        const ls = Number(box.letterSpacing || 0);
        const laidOut = layoutRichTextRuns(
          boxRuns,
          maxW,
          (txt, r) => {
            const f = getRunFont(r);
            return f.widthOfTextAtSize(safePdfText(txt, f), r.fontSize || 14);
          },
          ls,
          Number(box.fontSize) || 14
        );
        let curYOffset = 0;
        for (const line of laidOut) {
          const baselineY = box.y + pad + curYOffset + line.baselineOffset;
          for (const seg of line.segments) {
            const font = getRunFont(seg);
            const tc = hexToRgb01(seg.color || "#111827");
            const segFs = seg.fontSize || 14;
            if (ls > 0) {
              let cx = box.x + pad + seg.x;
              for (const ch of seg.text) {
                const safe = safePdfText(ch, font);
                if (safe.trim()) {
                  const origin = toPdfTextOrigin(cx, baselineY);
                  const opts = { x: origin.x, y: origin.y, size: segFs, font, color: rgb(tc.r, tc.g, tc.b) };
                  if (Math.abs(origin.angleDeg) > 0.01) opts.rotate = degrees(origin.angleDeg);
                  outPage.drawText(safe, opts);
                }
                cx += font.widthOfTextAtSize(safe || " ", segFs) + ls;
              }
            } else {
              const safe = safePdfText(seg.text, font);
              if (safe) {
                const origin = toPdfTextOrigin(box.x + pad + seg.x, baselineY);
                const opts = { x: origin.x, y: origin.y, size: segFs, font, color: rgb(tc.r, tc.g, tc.b) };
                if (Math.abs(origin.angleDeg) > 0.01) opts.rotate = degrees(origin.angleDeg);
                outPage.drawText(safe, opts);
              }
            }
          }
          curYOffset += line.lineHeight;
        }
      }
    }

    // 3. Markups (Highlight / Underline / Strikethrough)
    for (const m of an.markups) {
      for (const r of (m.rects || [])) {
        if (m.type === "highlight") {
          const c = hexToRgb01(m.color || "#FDE047");
          const rect = toPdfRect(r.x, r.y, r.w, r.h);
          outPage.drawRectangle({ ...rect, color: rgb(c.r, c.g, c.b), opacity: m.opacity ?? 0.35 });
        } else if (m.type === "underline") {
          drawViewportLine(r.x, r.y + r.h, r.x + r.w, r.y + r.h, 1.8, m.color || "#2563EB", 1);
        } else if (m.type === "strikethrough") {
          drawViewportLine(r.x, r.y + r.h * 0.5, r.x + r.w, r.y + r.h * 0.5, 1.8, m.color || "#DC2626", 1);
        }
      }
    }

    // 4. Freehand Ink Strokes
    for (const ink of an.inks) {
      const pts = ink.points || [];
      if (!pts.length) continue;
      if (pts.length === 1) {
        drawViewportLine(pts[0].x, pts[0].y, pts[0].x + 0.2, pts[0].y + 0.2, ink.width || 2.5, ink.color || "#2563EB", ink.opacity ?? 0.95);
        continue;
      }
      for (let pi = 0; pi < pts.length - 1; pi++) {
        drawViewportLine(pts[pi].x, pts[pi].y, pts[pi + 1].x, pts[pi + 1].y, ink.width || 2.5, ink.color || "#2563EB", ink.opacity ?? 0.95);
      }
    }

    // 5. Inserted Images & Signatures
    for (const im of [...an.images, ...an.signatures]) {
      if (!im.dataUrl) continue;
      try {
        const emb = await getEmbeddedDataUrlImage(im.dataUrl);
        drawImageInViewport(emb, im.x, im.y, im.width, im.height, im.rotation || 0, 1);
      } catch {}
    }

    // 6. E-Sign Vector Stamps
    for (const st of an.stamps) {
      const col = st.color || "#111827";
      const thick = Math.max(1.5, Math.min(st.width, st.height) * 0.14);
      if (st.symbol === "check") {
        drawViewportLine(st.x + st.width * 0.18, st.y + st.height * 0.52, st.x + st.width * 0.42, st.y + st.height * 0.76, thick, col);
        drawViewportLine(st.x + st.width * 0.42, st.y + st.height * 0.76, st.x + st.width * 0.84, st.y + st.height * 0.24, thick, col);
      } else if (st.symbol === "cross") {
        drawViewportLine(st.x + st.width * 0.22, st.y + st.height * 0.22, st.x + st.width * 0.78, st.y + st.height * 0.78, thick, col);
        drawViewportLine(st.x + st.width * 0.78, st.y + st.height * 0.22, st.x + st.width * 0.22, st.y + st.height * 0.78, thick, col);
      } else if (st.symbol === "dot") {
        const center = toPdfPoint(st.x + st.width / 2, st.y + st.height / 2);
        const c = hexToRgb01(col);
        outPage.drawCircle({ x: center[0], y: center[1], size: Math.min(st.width, st.height) * 0.34, color: rgb(c.r, c.g, c.b) });
      } else if (st.symbol === "oval") {
        const center = toPdfPoint(st.x + st.width / 2, st.y + st.height / 2);
        const c = hexToRgb01(col);
        outPage.drawEllipse({ x: center[0], y: center[1], xScale: st.width * 0.46, yScale: st.height * 0.44, borderColor: rgb(c.r, c.g, c.b), borderWidth: 2 });
      } else if (st.symbol === "line") {
        drawViewportLine(st.x + 2, st.y + st.height / 2, st.x + st.width - 2, st.y + st.height / 2, 2.2, col);
      }
    }

    // 7. Fillable AcroForm Text Fields
    if (an.formFields.length > 0) {
      const form = outDoc.getForm();
      const baseFont = await getFont("Helvetica", false, false);
      for (const ff of an.formFields) {
        const rect = toPdfRect(ff.x, ff.y, ff.w, ff.h);
        const fieldName = `${(ff.name || "Field").replace(/[^A-Za-z0-9_]/g, "_")}_${++formFieldCounter}`;
        const tf = form.createTextField(fieldName);
        if (ff.value) tf.setText(safePdfText(ff.value, baseFont));
        tf.addToPage(outPage, {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          borderWidth: 1,
          borderColor: rgb(0.58, 0.72, 0.96),
          backgroundColor: rgb(0.94, 0.97, 1)
        });
      }
    }

    // 8. Redactions (Opaque solid black rectangles permanently covering content)
    for (const rd of an.redactions) {
      const rect = toPdfRect(rd.x, rd.y, rd.w, rd.h);
      outPage.drawRectangle({ ...rect, color: rgb(0, 0, 0), opacity: 1 });
    }

    // 9. Page CropBox
    const eff = getEffectivePageSize(pgModel);
    if (pgModel.cropBox && pgModel.cropBox.w > 8 && pgModel.cropBox.h > 8) {
      const cropRect = toPdfRect(pgModel.cropBox.x, pgModel.cropBox.y, pgModel.cropBox.w, pgModel.cropBox.h);
      outPage.setCropBox(cropRect.x, cropRect.y, cropRect.width, cropRect.height);
    }

    // 10. Watermark (aligned to visible page crop box)
    const wm = workspace.documentSettings.watermark;
    if (wm && parsePageRange(wm.pageRange, workspace.pages.length).has(pIdx + 1)) {
      const op = clamp(Number(wm.opacity) || 0.22, 0.05, 1);
      const userAngle = Number(wm.angle ?? -35);
      const positions = wm.placement === "tile"
        ? [[0.25, 0.22], [0.75, 0.22], [0.25, 0.52], [0.75, 0.52], [0.25, 0.82], [0.75, 0.82]]
        : [[0.5, 0.5]];

      if (wm.mode === "image" && wm.imageDataUrl) {
        try {
          const emb = await getEmbeddedDataUrlImage(wm.imageDataUrl);
          const w = eff.widthPt * (clamp(Number(wm.imageScale) || 40, 10, 95) / 100);
          const h = w * (emb.height / Math.max(1, emb.width));
          for (const [px, py] of positions) {
            const cx = eff.offsetX + eff.widthPt * px;
            const cy = eff.offsetY + eff.heightPt * py;
            drawImageInViewport(emb, cx - w / 2, cy - h / 2, w, h, userAngle, op);
          }
        } catch {}
      } else {
        const font = await getFont(wm.fontFamily || "Helvetica", true, false);
        const fs = Number(wm.fontSize) || 48;
        const safe = safePdfText(wm.text || "CONFIDENTIAL", font);
        if (safe) {
          const tc = hexToRgb01(wm.color || "#DC2626");
          const tw = font.widthOfTextAtSize(safe, fs);
          for (const [px, py] of positions) {
            const cx = eff.offsetX + eff.widthPt * px;
            const cy = eff.offsetY + eff.heightPt * py;
            const rad = (userAngle * Math.PI) / 180;
            const startVx = cx - (tw / 2) * Math.cos(rad);
            const startVy = cy - (tw / 2) * Math.sin(rad) + fs * 0.32;
            const origin = toPdfTextOrigin(startVx, startVy);
            outPage.drawText(safe, {
              x: origin.x,
              y: origin.y,
              size: fs,
              font,
              color: rgb(tc.r, tc.g, tc.b),
              opacity: op,
              rotate: degrees(origin.angleDeg - userAngle)
            });
          }
        }
      }
    }

    // 11. Header & Footer
    const hf = workspace.documentSettings.headerFooter;
    if (hf && parsePageRange(hf.pageRange, workspace.pages.length).has(pIdx + 1)) {
      const font = await getFont(hf.fontFamily || "Helvetica", false, false);
      const fs = Number(hf.fontSize) || 10;
      const margin = Number(hf.margin) || 24;
      const tc = hexToRgb01(hf.color || "#475569");

      const drawHfSlot = (tpl, vyBase, align) => {
        const txt = safePdfText(resolveHfTokens(tpl, pIdx + 1, workspace.pages.length), font);
        if (!txt) return;
        const tw = font.widthOfTextAtSize(txt, fs);
        let vx = eff.offsetX + margin;
        if (align === "center") vx = eff.offsetX + (eff.widthPt - tw) / 2;
        else if (align === "right") vx = eff.offsetX + eff.widthPt - margin - tw;
        const origin = toPdfTextOrigin(vx, vyBase);
        const opts = { x: origin.x, y: origin.y, size: fs, font, color: rgb(tc.r, tc.g, tc.b) };
        if (Math.abs(origin.angleDeg) > 0.01) opts.rotate = degrees(origin.angleDeg);
        outPage.drawText(txt, opts);
      };

      const topY = eff.offsetY + margin + fs * 0.85;
      const botY = eff.offsetY + eff.heightPt - margin;
      drawHfSlot(hf.headerLeft, topY, "left");
      drawHfSlot(hf.headerCenter, topY, "center");
      drawHfSlot(hf.headerRight, topY, "right");
      drawHfSlot(hf.footerLeft, botY, "left");
      drawHfSlot(hf.footerCenter, botY, "center");
      drawHfSlot(hf.footerRight, botY, "right");
    }

    // 12. Link Annotations & Sticky Note Comments
    for (const lk of an.links) {
      const rect = toPdfRect(lk.x, lk.y, lk.w, lk.h);
      const rectArr = [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height];
      if (lk.linkType === "page") {
        deferredInternalLinks.push({
          outPage,
          rectArr,
          targetPageIdx: clamp((lk.targetPageNum || 1) - 1, 0, targetIndices.length - 1),
          showBorder: !!lk.showBorder
        });
      } else if (lk.url) {
        appendPdfAnnotation(outDoc, outPage, {
          Type: "Annot",
          Subtype: "Link",
          Rect: rectArr,
          Border: [0, 0, lk.showBorder ? 1 : 0],
          C: [0.15, 0.39, 0.92],
          A: {
            Type: "Action",
            S: "URI",
            URI: PDFString.of(lk.url)
          }
        });
      }
    }

    for (const cm of an.comments) {
      if (!cm.text) continue;
      const pt = toPdfPoint(cm.x, cm.y);
      appendPdfAnnotation(outDoc, outPage, {
        Type: "Annot",
        Subtype: "Text",
        Rect: [pt[0] - 10, pt[1] - 10, pt[0] + 10, pt[1] + 10],
        Contents: PDFString.of(cm.text),
        Name: "Comment",
        C: [0.96, 0.62, 0.04],
        Open: false
      });
    }
  }

  // Second pass: resolve internal GoTo page links
  for (const dl of deferredInternalLinks) {
    const targetRef = outDoc.getPage(dl.targetPageIdx).ref;
    appendPdfAnnotation(outDoc, dl.outPage, {
      Type: "Annot",
      Subtype: "Link",
      Rect: dl.rectArr,
      Border: [0, 0, dl.showBorder ? 1 : 0],
      C: [0.15, 0.39, 0.92],
      Dest: [targetRef, "Fit"]
    });
  }

  applyDocumentMetadataToPdf(outDoc);

  onProgress(0.95, t("workspace.busyFinalizingPdf"));
  const bytes = await outDoc.save();
  const chk = await PDFDocument.load(bytes);
  if (chk.getPageCount() !== targetIndices.length) {
    throw new Error(`Verification failed: expected ${targetIndices.length} pages, got ${chk.getPageCount()}`);
  }
  onProgress(1, t("workspace.busyDone"));
  return {
    blob: new Blob([bytes], { type: "application/pdf" }),
    info: t("toasts.verifiedPdfInfo", { count: targetIndices.length })
  };
}

function applyDocumentMetadataToPdf(outDoc) {
  const md = workspace.documentSettings.metadata;
  if (!md) return;
  if (md.stripExisting) {
    outDoc.setTitle("");
    outDoc.setAuthor("");
    outDoc.setSubject("");
    outDoc.setKeywords([]);
    outDoc.setCreator("");
    outDoc.setProducer("");
  }
  if (md.title) outDoc.setTitle(md.title);
  if (md.author) outDoc.setAuthor(md.author);
  if (md.subject) outDoc.setSubject(md.subject);
  if (md.keywords) outDoc.setKeywords(md.keywords.split(",").map(s => s.trim()).filter(Boolean));
}

async function mergePdf(P) {
  const pages = await ingestFilesAsPdfSources(getSelectedFiles(), P);
  workspace.pages = pages;
  return await compileWorkspacePdf(P);
}

/**
 * Convert an image File (e.g., pasted screenshot) into a standalone 1-page PDF source
 * using pdf-lib with configurable target page size & margin behavior.
 */
async function createPdfPageFromImageFile(file, options = {}) {
  await ensurePdfJsWorker();
  const { PDFDocument } = PDFLib;
  const sizeMode = options.sizeMode || "match"; // "match" | "a4-portrait" | "a4-landscape" | "exact"
  const displayName = String(options.name || file.name || "Pasted_Image.png").trim() || "Pasted_Image.png";

  const bytesRaw = new Uint8Array(await file.arrayBuffer());
  const isPngSig = bytesRaw.length >= 4 && bytesRaw[0] === 0x89 && bytesRaw[1] === 0x50 && bytesRaw[2] === 0x4E && bytesRaw[3] === 0x47;
  const isJpgSig = bytesRaw.length >= 3 && bytesRaw[0] === 0xFF && bytesRaw[1] === 0xD8 && bytesRaw[2] === 0xFF;

  const doc = await PDFDocument.create();
  let emb;
  if (isPngSig) {
    emb = await doc.embedPng(bytesRaw);
  } else if (isJpgSig) {
    emb = await doc.embedJpg(bytesRaw);
  } else {
    const bm = await createImageBitmap(file);
    const c = document.createElement("canvas");
    c.width = bm.width;
    c.height = bm.height;
    c.getContext("2d").drawImage(bm, 0, 0);
    if (typeof bm.close === "function") bm.close();
    const pngBytes = new Uint8Array(await new Promise(r => c.toBlob(r, "image/png")).then(b => b.arrayBuffer()));
    emb = await doc.embedPng(pngBytes);
  }

  let W, H, margin;
  if (sizeMode === "exact") {
    W = Math.max(1, emb.width);
    H = Math.max(1, emb.height);
    margin = 0;
  } else if (sizeMode === "a4-portrait") {
    W = 595.28;
    H = 841.89;
    margin = 24;
  } else if (sizeMode === "a4-landscape") {
    W = 841.89;
    H = 595.28;
    margin = 24;
  } else {
    const ref = options.refPage || getPageById(workspace.activePageId) || workspace.pages[0];
    const eff = ref ? getEffectivePageSize(ref) : { widthPt: 595.28, heightPt: 841.89 };
    W = eff.widthPt || 595.28;
    H = eff.heightPt || 841.89;
    margin = Math.min(24, W * 0.05, H * 0.05);
  }

  const page = doc.addPage([W, H]);
  if (margin === 0) {
    page.drawImage(emb, { x: 0, y: 0, width: W, height: H });
  } else {
    const availW = Math.max(1, W - 2 * margin);
    const availH = Math.max(1, H - 2 * margin);
    const scale = Math.min(availW / emb.width, availH / emb.height);
    const dw = emb.width * scale;
    const dh = emb.height * scale;
    page.drawImage(emb, {
      x: (W - dw) / 2,
      y: (H - dh) / 2,
      width: dw,
      height: dh
    });
  }

  const pdfBytes = new Uint8Array(await doc.save());
  const pdfJsDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
  const srcId = nextId("src");

  workspace.sources.set(srcId, {
    id: srcId,
    kind: "pdf",
    name: displayName,
    pdfBytes,
    pdfJsDoc
  });

  return ensurePageModel({
    id: nextId("pg"),
    sourceId: srcId,
    originalPageIndex: 0,
    kind: "pdf",
    sourceName: displayName,
    widthPt: W,
    heightPt: H,
    rotation: 0,
    cropBox: null,
    textEdits: { patchedItems: [], addedBoxes: [] },
    annotations: createEmptyAnnotations()
  });
}
