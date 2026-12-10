/* pdf-merger.js – PDF/Image source ingestion, text-to-PDF conversion, and pdf-lib export compilation */

/**
 * Ingest an array of file entries ({ file, name, kind, img, ext }) into workspace.sources
 * and return an array of unified PageModels ready to insert into workspace.pages.
 */
async function ingestFilesAsPdfSources(fileEntries, onProgress = () => {}) {
  await ensurePdfJsWorker();
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const newPages = [];
  let idx = 0;

  for (const entry of fileEntries) {
    onProgress(idx++ / Math.max(1, fileEntries.length), `Loading ${entry.name}`);
    await tick();

    if (entry.kind === "pdf") {
      const ab = await entry.file.arrayBuffer();
      const rawBytes = new Uint8Array(ab);
      const pdfBytes = rawBytes.slice(); // keep pristine copy for pdf-lib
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
        newPages.push({
          id: nextId("pg"),
          sourceId: srcId,
          originalPageIndex: p,
          kind: "pdf",
          sourceName: pageCount > 1 ? `${entry.name} · p.${p + 1}` : entry.name,
          widthPt: vp.width,
          heightPt: vp.height,
          textEdits: { patchedItems: [], addedBoxes: [] }
        });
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

      newPages.push({
        id: nextId("pg"),
        sourceId: srcId,
        originalPageIndex: 0,
        kind: "img",
        sourceName: entry.name,
        widthPt: W,
        heightPt: H,
        textEdits: { patchedItems: [], addedBoxes: [] }
      });
    } else if (entry.kind === "txt" || entry.kind === "csv") {
      // Allow importing plain text/markdown/csv directly into PDF workspace as clean A4 pages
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
        newPages.push({
          id: nextId("pg"),
          sourceId: srcId,
          originalPageIndex: p,
          kind: "pdf",
          sourceName: pdfJsDoc.numPages > 1 ? `${entry.name} · p.${p + 1}` : entry.name,
          widthPt: vp.width,
          heightPt: vp.height,
          textEdits: { patchedItems: [], addedBoxes: [] }
        });
      }
    }
  }

  onProgress(1, "Ready");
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
          // Hard-break token longer than box width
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

/**
 * Compile all unified workspace.pages (order, blank/inserted pages, image pages,
 * patched existing PDF text masks/replacements, and added text boxes) into a final PDF Blob.
 */
async function compileWorkspacePdf(onProgress = () => {}) {
  const { PDFDocument, rgb, degrees } = PDFLib;
  if (!workspace.pages.length) {
    throw new Error("Document has no pages to export.");
  }

  const outDoc = await PDFDocument.create();
  const loadedSrcDocs = new Map();
  const fontCache = new Map();

  const getFont = async (family, bold, italic) => {
    const key = `${family || "Helvetica"}:${!!bold}:${!!italic}`;
    if (!fontCache.has(key)) {
      const f = await outDoc.embedFont(getStandardFontEnum(family, bold, italic));
      fontCache.set(key, f);
    }
    return fontCache.get(key);
  };

  for (let i = 0; i < workspace.pages.length; i++) {
    const pgModel = workspace.pages[i];
    onProgress(i / workspace.pages.length, `Compiling page ${i + 1} of ${workspace.pages.length}`);
    await tick();

    let outPage;
    let vp1 = null;

    if (pgModel.kind === "pdf") {
      const src = workspace.sources.get(pgModel.sourceId);
      if (!src) throw new Error(`Missing source for page ${i + 1}`);
      if (!loadedSrcDocs.has(src.id)) {
        loadedSrcDocs.set(src.id, await PDFDocument.load(src.pdfBytes));
      }
      const srcPdfDoc = loadedSrcDocs.get(src.id);
      const [copied] = await outDoc.copyPages(srcPdfDoc, [pgModel.originalPageIndex]);
      outPage = outDoc.addPage(copied);

      if (src.pdfJsDoc) {
        const pdfJsPage = await src.pdfJsDoc.getPage(pgModel.originalPageIndex + 1);
        vp1 = pdfJsPage.getViewport({ scale: 1 });
      }
    } else if (pgModel.kind === "img") {
      const src = workspace.sources.get(pgModel.sourceId);
      if (!src) throw new Error(`Missing image source for page ${i + 1}`);
      const im = src.imgType === "png"
        ? await outDoc.embedPng(src.imgBytes)
        : await outDoc.embedJpg(src.imgBytes);
      const W = pgModel.widthPt;
      const H = pgModel.heightPt;
      const m = 24;
      const s = Math.min((W - 2 * m) / im.width, (H - 2 * m) / im.height);
      outPage = outDoc.addPage([W, H]);
      outPage.drawImage(im, {
        x: (W - im.width * s) / 2,
        y: (H - im.height * s) / 2,
        width: im.width * s,
        height: im.height * s
      });
    } else {
      // Blank page
      outPage = outDoc.addPage([pgModel.widthPt || 595.28, pgModel.heightPt || 841.89]);
    }

    const pageH = pgModel.heightPt || outPage.getSize().height;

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

    const edits = pgModel.textEdits || { patchedItems: [], addedBoxes: [] };

    // 1. Apply patched existing PDF text masks & replacements
    for (const patch of (edits.patchedItems || [])) {
      const mr = patch.maskRect;
      if (mr && mr.w > 0 && mr.h > 0) {
        const bg = hexToRgb01(patch.bgColor || "#ffffff");
        const rect = toPdfRect(mr.x, mr.y, mr.w, mr.h);
        outPage.drawRectangle({
          ...rect,
          color: rgb(bg.r, bg.g, bg.b)
        });
      }
      if (patch.newText && patch.newText.length > 0) {
        const font = await getFont(patch.fontFamily, patch.bold, patch.italic);
        const safe = safePdfText(patch.newText, font);
        if (safe) {
          const tc = hexToRgb01(patch.color || "#111827");
          const origin = toPdfTextOrigin(patch.x, patch.baselineY);
          const opts = {
            x: origin.x,
            y: origin.y,
            size: patch.fontSize || 12,
            font,
            color: rgb(tc.r, tc.g, tc.b)
          };
          if (Math.abs(origin.angleDeg) > 0.01) opts.rotate = degrees(origin.angleDeg);
          outPage.drawText(safe, opts);
        }
      }
    }

    // 2. Apply added user text boxes
    for (const box of (edits.addedBoxes || [])) {
      if (!box.text || !box.text.trim()) continue;
      const font = await getFont(box.fontFamily, box.bold, box.italic);
      const fs = Number(box.fontSize) || 14;
      const pad = 4;
      const maxW = Math.max(16, (box.width || 160) - pad * 2);
      const lines = wrapPdfText(box.text, font, fs, maxW);
      const tc = hexToRgb01(box.color || "#111827");
      const lineStep = fs * 1.25;

      for (let li = 0; li < lines.length; li++) {
        const lineStr = safePdfText(lines[li], font);
        if (!lineStr) continue;
        const baselineY = box.y + pad + fs * 0.88 + li * lineStep;
        const origin = toPdfTextOrigin(box.x + pad, baselineY);
        const opts = {
          x: origin.x,
          y: origin.y,
          size: fs,
          font,
          color: rgb(tc.r, tc.g, tc.b)
        };
        if (Math.abs(origin.angleDeg) > 0.01) opts.rotate = degrees(origin.angleDeg);
        outPage.drawText(lineStr, opts);
      }
    }
  }

  onProgress(0.95, "Finalizing PDF bytes");
  const bytes = await outDoc.save();
  const chk = await PDFDocument.load(bytes);
  if (chk.getPageCount() !== workspace.pages.length) {
    throw new Error(`Verification failed: expected ${workspace.pages.length} pages, got ${chk.getPageCount()}`);
  }
  onProgress(1, "Done");
  return {
    blob: new Blob([bytes], { type: "application/pdf" }),
    info: `Verified: ${workspace.pages.length} pages`
  };
}

/* Preserve compatibility helper mergePdf(P) using staging files */
async function mergePdf(P) {
  const pages = await ingestFilesAsPdfSources(files, P);
  workspace.pages = pages;
  return await compileWorkspacePdf(P);
}
