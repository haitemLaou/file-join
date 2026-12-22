/* workspace-state.js – unified document, studio & page state model with Undo/Redo */
const workspace = {
  active: false,
  format: "pdf",          // "pdf" | "txt" | "xlsx" | "csv" | "docx" | "zip"
  filename: "merged.pdf",
  viewMode: "document",   // "document" | "grid"
  zoom: 1.0,              // Document view zoom (0.35 .. 3.0)
  gridThumbW: 196,        // Grid card width in px (136 .. 280)

  // Studio Navigation & Panels
  activeTopTab: "all",    // "all" | "edit" | "convert" | "esign"
  leftPanelOpen: true,
  rightDrawer: null,      // null | "comments" | "bookmarks" | "pages"
  activeTool: "hand",     // "hand" | "edit-text" | "add-text" | "comment" | "markup" | "ink" | "insert-image" | "redact" | "link" | "crop" | "form-field" | "esign"
  toolMode: "view",       // Legacy sync: "view" | "edit-text"
  textSubTool: "select",  // "select" | "add"
  granularity: "line",    // "line" | "word" | "char"

  // Quick Tool Options
  markupType: "highlight", // "highlight" | "underline" | "strikethrough"
  inkWidth: 2.5,
  inkOpacity: 0.92,
  activeColor: "#2563EB",
  highlightColor: "#FDE047",
  activeEsignSymbol: "text", // "text" | "cross" | "check" | "dot" | "oval" | "line"
  pendingSignatureStamp: null,

  // View & Zoom Settings
  viewSettings: {
    layout: "single",        // "single" | "two"
    showCover: false,
    continuousScroll: true,
    readMode: false
  },

  // Pages Drawer & Selection
  pagesDrawerThumbW: 152,
  selectedPageIds: [],
  activePageId: null,
  selectedItem: null,     // { kind: "addedBox"|"hit"|"markup"|"ink"|"comment"|"image"|"signature"|"stamp"|"redaction"|"link"|"formField", pageId, id }

  // Default / current formatting controls for Text Editor
  style: {
    fontFamily: "Helvetica",
    fontSize: 14,
    bold: false,
    italic: false,
    color: "#111827",
    bgColor: "#ffffff"
  },

  // Document-wide Settings (Undoable)
  documentSettings: {
    headerFooter: null,
    watermark: null,
    metadata: null,
    flattenOnExport: false
  },
  customBookmarks: [],

  // Unified page array & immutable source registry
  sources: new Map(),     // sourceId -> { id, kind, name, pdfBytes, pdfJsDoc, imgBytes, imgType, imgBitmap, widthPt, heightPt }
  pages: [],              // PageModel[]

  // Caches (not stored in undo snapshots)
  extractedTextCache: new Map(),
  pageRenderCache: new Map(),
  detectedFormFieldsCache: new Map(),
  outlineCache: null,

  // Search State
  search: {
    query: "",
    matches: [],          // [{ pageId, pageIndex, x, y, w, h, text }]
    activeMatchIdx: -1
  },

  // Non-PDF merged data & editable content
  nonPdf: null,
  nonPdfDirty: false,

  // Undo / Redo stacks
  history: [],
  future: [],
  _lastCoalesceKey: null,
  _lastCoalesceTime: 0,

  // Popover insertion target index
  pendingInsertAt: null
};

function createEmptyAnnotations() {
  return {
    markups: [],
    inks: [],
    comments: [],
    images: [],
    signatures: [],
    stamps: [],
    redactions: [],
    links: [],
    formFields: []
  };
}

function ensurePageModel(pg) {
  if (!pg) return pg;
  if (typeof pg.rotation !== "number") pg.rotation = 0;
  if (pg.cropBox === undefined) pg.cropBox = null;
  if (!pg.textEdits) pg.textEdits = { patchedItems: [], addedBoxes: [] };
  if (!Array.isArray(pg.textEdits.patchedItems)) pg.textEdits.patchedItems = [];
  if (!Array.isArray(pg.textEdits.addedBoxes)) pg.textEdits.addedBoxes = [];
  for (const box of pg.textEdits.addedBoxes) {
    if (!Array.isArray(box.runs)) {
      box.runs = box.text ? [normalizeRun({ text: box.text }, box)] : [];
    } else {
      box.runs = mergeAdjacentRuns(box.runs, box);
      box.text = getRunsPlainText(box.runs);
    }
  }
  for (const patch of pg.textEdits.patchedItems) {
    if (!Array.isArray(patch.runs)) {
      patch.runs = patch.newText ? [normalizeRun({ text: patch.newText }, patch)] : [];
    } else {
      patch.runs = mergeAdjacentRuns(patch.runs, patch);
      patch.newText = getRunsPlainText(patch.runs);
    }
  }
  if (!pg.annotations) pg.annotations = createEmptyAnnotations();
  const empty = createEmptyAnnotations();
  for (const k of Object.keys(empty)) {
    if (!Array.isArray(pg.annotations[k])) pg.annotations[k] = [];
  }
  return pg;
}

function getEffectivePageSize(pg) {
  if (!pg) return { widthPt: 595.28, heightPt: 841.89, offsetX: 0, offsetY: 0 };
  if (pg.cropBox && pg.cropBox.w > 8 && pg.cropBox.h > 8) {
    return {
      widthPt: pg.cropBox.w,
      heightPt: pg.cropBox.h,
      offsetX: pg.cropBox.x,
      offsetY: pg.cropBox.y
    };
  }
  return { widthPt: pg.widthPt, heightPt: pg.heightPt, offsetX: 0, offsetY: 0 };
}

function resetWorkspaceState() {
  for (const src of workspace.sources.values()) {
    if (src.imgUrl) URL.revokeObjectURL(src.imgUrl);
    if (src.pdfJsDoc && typeof src.pdfJsDoc.destroy === "function") {
      try { src.pdfJsDoc.destroy(); } catch {}
    }
  }
  workspace.active = false;
  workspace.sources.clear();
  workspace.pages = [];
  workspace.extractedTextCache.clear();
  workspace.pageRenderCache.clear();
  workspace.detectedFormFieldsCache.clear();
  workspace.outlineCache = null;
  workspace.nonPdf = null;
  workspace.nonPdfDirty = false;
  workspace.history = [];
  workspace.future = [];
  workspace.activePageId = null;
  workspace.selectedPageIds = [];
  workspace.selectedItem = null;
  workspace.toolMode = "view";
  workspace.activeTool = "hand";
  workspace.activeTopTab = "all";
  workspace.leftPanelOpen = true;
  workspace.rightDrawer = null;
  workspace.textSubTool = "select";
  workspace.granularity = "line";
  workspace.pendingSignatureStamp = null;
  workspace.search = { query: "", matches: [], activeMatchIdx: -1 };
  workspace.documentSettings = { headerFooter: null, watermark: null, metadata: null, flattenOnExport: false };
  workspace.customBookmarks = [];
  workspace.viewSettings = { layout: "single", showCover: false, continuousScroll: true, readMode: false };
  workspace._lastCoalesceKey = null;
  workspace._lastCoalesceTime = 0;
  workspace.pendingInsertAt = null;
  if (typeof resetPendingTextBoxState === "function") resetPendingTextBoxState();
  if (typeof resetWorkspaceTargetCache === "function") resetWorkspaceTargetCache();
}

function captureSnapshot() {
  return {
    pages: deepClone(workspace.pages),
    nonPdfText: workspace.nonPdf && typeof workspace.nonPdf.textContent === "string"
      ? workspace.nonPdf.textContent
      : null,
    nonPdfZip: workspace.nonPdf && workspace.nonPdf.format === "zip"
      ? {
          blob: workspace.nonPdf.blob,
          info: workspace.nonPdf.info,
          zipEntries: deepClone(workspace.nonPdf.zipEntries || [])
        }
      : null,
    activePageId: workspace.activePageId,
    documentSettings: deepClone(workspace.documentSettings),
    customBookmarks: deepClone(workspace.customBookmarks)
  };
}

function restoreSnapshot(snap) {
  workspace.pages = deepClone(snap.pages).map(ensurePageModel);
  if (workspace.nonPdf && snap.nonPdfText !== null) {
    workspace.nonPdf.textContent = snap.nonPdfText;
  }
  if (workspace.nonPdf && snap.nonPdfZip && workspace.nonPdf.format === "zip") {
    workspace.nonPdf.blob = snap.nonPdfZip.blob;
    workspace.nonPdf.info = snap.nonPdfZip.info;
    workspace.nonPdf.zipEntries = deepClone(snap.nonPdfZip.zipEntries || []);
  }
  if (snap.documentSettings) {
    workspace.documentSettings = deepClone(snap.documentSettings);
  }
  if (Array.isArray(snap.customBookmarks)) {
    workspace.customBookmarks = deepClone(snap.customBookmarks);
  }
  if (snap.activePageId && workspace.pages.some(p => p.id === snap.activePageId)) {
    workspace.activePageId = snap.activePageId;
  } else {
    workspace.activePageId = workspace.pages[0]?.id || null;
  }
  workspace.selectedPageIds = workspace.selectedPageIds.filter(id => workspace.pages.some(p => p.id === id));
  workspace.selectedItem = null;
  if (typeof resetPendingTextBoxState === "function") resetPendingTextBoxState();
}

function isWorkspaceDirty() {
  if (!workspace.active) return false;
  if (workspace.history.length > 0) return true;
  if (workspace.nonPdfDirty) return true;
  if (workspace.pages.some(pageHasEdits)) return true;
  const ds = workspace.documentSettings || {};
  if (ds.headerFooter || ds.watermark || ds.metadata || ds.flattenOnExport) return true;
  if (Array.isArray(workspace.customBookmarks) && workspace.customBookmarks.length > 0) return true;
  if (typeof _activeInlineEditor !== "undefined" && _activeInlineEditor) return true;
  return false;
}

function pushHistory(coalesceKey = null) {
  const now = Date.now();
  if (coalesceKey && workspace._lastCoalesceKey === coalesceKey && (now - workspace._lastCoalesceTime) < 1500) {
    workspace._lastCoalesceTime = now;
    return;
  }
  workspace._lastCoalesceKey = coalesceKey;
  workspace._lastCoalesceTime = now;
  workspace.history.push(captureSnapshot());
  if (workspace.history.length > 80) workspace.history.shift();
  workspace.future = [];
  updateHistoryButtons();
}

function undoWorkspace() {
  if (!workspace.history.length) return false;
  workspace.future.push(captureSnapshot());
  const snap = workspace.history.pop();
  restoreSnapshot(snap);
  workspace._lastCoalesceKey = null;
  updateHistoryButtons();
  return true;
}

function redoWorkspace() {
  if (!workspace.future.length) return false;
  workspace.history.push(captureSnapshot());
  const snap = workspace.future.pop();
  restoreSnapshot(snap);
  workspace._lastCoalesceKey = null;
  updateHistoryButtons();
  return true;
}

function updateHistoryButtons() {
  const u = $("#ws-undo");
  const r = $("#ws-redo");
  if (u) u.disabled = workspace.history.length === 0;
  if (r) r.disabled = workspace.future.length === 0;
  if (workspace.active && typeof scheduleWorkspaceTargetEvaluation === "function") {
    scheduleWorkspaceTargetEvaluation(false);
  }
}

/* =========================================================
   Page Manipulation Operations (Synchronized with Undo/Redo)
   ========================================================= */
function makeBlankPageModel(widthPt = 595.28, heightPt = 841.89) {
  return {
    id: nextId("pg"),
    sourceId: null,
    originalPageIndex: null,
    kind: "blank",
    sourceName: "Blank Page",
    widthPt,
    heightPt,
    rotation: 0,
    cropBox: null,
    textEdits: { patchedItems: [], addedBoxes: [] },
    annotations: createEmptyAnnotations()
  };
}

function insertBlankPageAt(index) {
  const at = clamp(index, 0, workspace.pages.length);
  const ref = workspace.pages[at - 1] || workspace.pages[at];
  const refSz = ref ? getEffectivePageSize(ref) : { widthPt: 595.28, heightPt: 841.89 };
  pushHistory();
  const page = makeBlankPageModel(refSz.widthPt, refSz.heightPt);
  workspace.pages.splice(at, 0, page);
  workspace.activePageId = page.id;
  return page;
}

function insertPagesAt(index, newPageModels) {
  if (!newPageModels.length) return;
  const at = clamp(index, 0, workspace.pages.length);
  pushHistory();
  const normalized = newPageModels.map(ensurePageModel);
  workspace.pages.splice(at, 0, ...normalized);
  workspace.activePageId = normalized[0].id;
}

function deletePageById(pageId) {
  const idx = workspace.pages.findIndex(p => p.id === pageId);
  if (idx === -1) return false;
  pushHistory();
  workspace.pages.splice(idx, 1);
  workspace.selectedPageIds = workspace.selectedPageIds.filter(id => id !== pageId);
  if (workspace.activePageId === pageId) {
    workspace.activePageId = workspace.pages[Math.min(idx, workspace.pages.length - 1)]?.id || null;
  }
  if (workspace.selectedItem && workspace.selectedItem.pageId === pageId) {
    workspace.selectedItem = null;
  }
  return true;
}

function deleteSelectedPages(pageIds) {
  const idSet = new Set(pageIds);
  if (!idSet.size) return false;
  const remaining = workspace.pages.filter(p => !idSet.has(p.id));
  if (remaining.length === workspace.pages.length) return false;
  pushHistory();
  workspace.pages = remaining;
  workspace.selectedPageIds = [];
  if (!workspace.pages.some(p => p.id === workspace.activePageId)) {
    workspace.activePageId = workspace.pages[0]?.id || null;
  }
  workspace.selectedItem = null;
  return true;
}

function movePage(fromIdx, toIdx) {
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= workspace.pages.length || toIdx >= workspace.pages.length) {
    return false;
  }
  pushHistory();
  const [pg] = workspace.pages.splice(fromIdx, 1);
  workspace.pages.splice(toIdx, 0, pg);
  return true;
}

function reverseWorkspacePages() {
  if (workspace.pages.length < 2) return false;
  pushHistory();
  workspace.pages.reverse();
  return true;
}

function _rotPoint(x, y, W, H, step90) {
  if (step90 === 90) return { x: H - y, y: x };
  if (step90 === 270) return { x: y, y: W - x };
  if (step90 === 180) return { x: W - x, y: H - y };
  return { x, y };
}

function _rotRect(r, W, H, step90) {
  if (!r) return r;
  if (step90 === 90) return { x: H - (r.y + r.h), y: r.x, w: r.h, h: r.w };
  if (step90 === 270) return { x: r.y, y: W - (r.x + r.w), w: r.h, h: r.w };
  if (step90 === 180) return { x: W - (r.x + r.w), y: H - (r.y + r.h), w: r.w, h: r.h };
  return { ...r };
}

function _apply90RotationToPage(pg, deltaDeg) {
  ensurePageModel(pg);
  const norm = ((deltaDeg % 360) + 360) % 360;
  if (norm === 0) return;

  const steps = norm / 90;
  for (let s = 0; s < steps; s++) {
    const W = pg.widthPt;
    const H = pg.heightPt;
    pg.rotation = (pg.rotation + 90) % 360;
    pg.widthPt = H;
    pg.heightPt = W;

    if (pg.cropBox) pg.cropBox = _rotRect(pg.cropBox, W, H, 90);

    for (const patch of pg.textEdits.patchedItems) {
      if (patch.maskRect) patch.maskRect = _rotRect(patch.maskRect, W, H, 90);
      const pt = _rotPoint(patch.x, patch.baselineY, W, H, 90);
      patch.x = pt.x;
      patch.baselineY = pt.y;
    }
    for (const box of pg.textEdits.addedBoxes) {
      const rr = _rotRect({ x: box.x, y: box.y, w: box.width, h: box.height }, W, H, 90);
      box.x = rr.x;
      box.y = rr.y;
    }
    const an = pg.annotations;
    for (const m of an.markups) {
      m.rects = (m.rects || []).map(r => _rotRect(r, W, H, 90));
    }
    for (const ink of an.inks) {
      ink.points = (ink.points || []).map(p => _rotPoint(p.x, p.y, W, H, 90));
    }
    for (const c of an.comments) {
      const pt = _rotPoint(c.x, c.y, W, H, 90);
      c.x = pt.x;
      c.y = pt.y;
    }
    for (const im of an.images) {
      const cx = im.x + im.width / 2;
      const cy = im.y + im.height / 2;
      const nCenter = _rotPoint(cx, cy, W, H, 90);
      im.x = nCenter.x - im.width / 2;
      im.y = nCenter.y - im.height / 2;
      im.rotation = ((im.rotation || 0) + 90) % 360;
    }
    for (const sg of an.signatures) {
      const cx = sg.x + sg.width / 2;
      const cy = sg.y + sg.height / 2;
      const nCenter = _rotPoint(cx, cy, W, H, 90);
      sg.x = nCenter.x - sg.width / 2;
      sg.y = nCenter.y - sg.height / 2;
    }
    for (const st of an.stamps) {
      const rr = _rotRect({ x: st.x, y: st.y, w: st.width, h: st.height }, W, H, 90);
      st.x = rr.x; st.y = rr.y; st.width = rr.w; st.height = rr.h;
    }
    for (const rd of an.redactions) {
      const rr = _rotRect(rd, W, H, 90);
      Object.assign(rd, rr);
    }
    for (const lk of an.links) {
      const rr = _rotRect(lk, W, H, 90);
      Object.assign(lk, rr);
    }
    for (const ff of an.formFields) {
      const rr = _rotRect(ff, W, H, 90);
      Object.assign(ff, rr);
    }
  }
}

function rotatePageById(pageId, deltaDeg = 90) {
  const pg = getPageById(pageId);
  if (!pg) return false;
  pushHistory();
  _apply90RotationToPage(pg, deltaDeg);
  return true;
}

function rotateSelectedPages(pageIds, deltaDeg = 90) {
  const targets = pageIds.map(getPageById).filter(Boolean);
  if (!targets.length) return false;
  pushHistory();
  for (const pg of targets) _apply90RotationToPage(pg, deltaDeg);
  return true;
}

function setPageCropBox(pageId, cropBox) {
  const pg = getPageById(pageId);
  if (!pg) return false;
  pushHistory();
  pg.cropBox = cropBox ? {
    x: Math.round(cropBox.x * 100) / 100,
    y: Math.round(cropBox.y * 100) / 100,
    w: Math.round(cropBox.w * 100) / 100,
    h: Math.round(cropBox.h * 100) / 100
  } : null;
  return true;
}

function getPageById(pageId) {
  return workspace.pages.find(p => p.id === pageId) || null;
}

function pageHasEdits(pg) {
  if (!pg) return false;
  ensurePageModel(pg);
  if (pg.rotation || pg.cropBox) return true;
  const hasRealAddedBox = pg.textEdits.addedBoxes.some(b =>
    b.displayMode === "check" ||
    b.displayMode === "cross" ||
    String(b.text || "").replace(/[\s\u200B-\u200D\uFEFF]+/g, "").length > 0
  );
  if (pg.textEdits.patchedItems.length > 0 || hasRealAddedBox) return true;
  const an = pg.annotations;
  return Object.values(an).some(arr => Array.isArray(arr) && arr.length > 0);
}

/* =========================================================
   Character-Level Rich-Text Runs Model & Layout Helpers
   ========================================================= */
function normalizeRun(run, fallback = {}) {
  return {
    text: String(run?.text ?? ""),
    bold: Boolean(run?.bold !== undefined ? run.bold : fallback.bold),
    italic: Boolean(run?.italic !== undefined ? run.italic : fallback.italic),
    color: String(run?.color || fallback.color || "#111827"),
    fontFamily: String(run?.fontFamily || fallback.fontFamily || "Helvetica"),
    fontSize: clamp(Number(run?.fontSize ?? fallback.fontSize) || 14, 6, 96)
  };
}

function runsEqualStyle(a, b) {
  if (!a || !b) return false;
  return Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    String(a.color || "#111827").toLowerCase() === String(b.color || "#111827").toLowerCase() &&
    String(a.fontFamily || "Helvetica") === String(b.fontFamily || "Helvetica") &&
    Number(a.fontSize || 14) === Number(b.fontSize || 14);
}

function mergeAdjacentRuns(runs, fallback = {}) {
  const out = [];
  for (const r of (runs || [])) {
    const nr = normalizeRun(r, fallback);
    if (!nr.text.length) continue;
    const prev = out[out.length - 1];
    if (prev && runsEqualStyle(prev, nr)) {
      prev.text += nr.text;
    } else {
      out.push(nr);
    }
  }
  return out;
}

function getRunsPlainText(runs) {
  return (runs || []).map(r => r.text || "").join("");
}

function getBoxRuns(box) {
  if (!box) return [];
  if (Array.isArray(box.runs) && box.runs.length) {
    return mergeAdjacentRuns(box.runs, box);
  }
  if (box.text) {
    return [normalizeRun({ text: box.text }, box)];
  }
  return [];
}

function getPatchRuns(patch) {
  if (!patch) return [];
  if (Array.isArray(patch.runs) && patch.runs.length) {
    return mergeAdjacentRuns(patch.runs, patch);
  }
  if (patch.newText) {
    return [normalizeRun({ text: patch.newText }, patch)];
  }
  return [];
}

function syncBoxRunsMetadata(box, runs) {
  const merged = mergeAdjacentRuns(runs, box);
  box.runs = merged;
  box.text = getRunsPlainText(merged);
  if (merged.length > 0) {
    box.fontFamily = merged[0].fontFamily;
    box.fontSize = merged[0].fontSize;
    box.bold = merged[0].bold;
    box.italic = merged[0].italic;
    box.color = merged[0].color;
  }
  return merged;
}

function syncPatchRunsMetadata(patch, runs) {
  const merged = mergeAdjacentRuns(runs, patch);
  patch.runs = merged;
  patch.newText = getRunsPlainText(merged);
  if (merged.length > 0) {
    patch.fontFamily = merged[0].fontFamily;
    patch.fontSize = merged[0].fontSize;
    patch.bold = merged[0].bold;
    patch.italic = merged[0].italic;
    patch.color = merged[0].color;
  }
  return merged;
}

function _splitRunsAtBoundaries(runs, start, end) {
  const pieces = [];
  let cursor = 0;
  for (const r of (runs || [])) {
    const len = (r.text || "").length;
    if (!len) continue;
    const rStart = cursor;
    const rEnd = cursor + len;
    cursor = rEnd;

    if (rEnd <= start || rStart >= end) {
      pieces.push({ ...r, inRange: false });
      continue;
    }
    if (rStart < start) {
      pieces.push({ ...r, text: r.text.slice(0, start - rStart), inRange: false });
    }
    const midFrom = Math.max(0, start - rStart);
    const midTo = Math.min(len, end - rStart);
    if (midTo > midFrom) {
      pieces.push({ ...r, text: r.text.slice(midFrom, midTo), inRange: true });
    }
    if (rEnd > end) {
      pieces.push({ ...r, text: r.text.slice(end - rStart), inRange: false });
    }
  }
  return pieces;
}

function spliceRunsAt(runs, start, end, insertText, insertStyle, fallback = {}) {
  const normRuns = mergeAdjacentRuns(runs, fallback);
  const totalLen = getRunsPlainText(normRuns).length;
  const s = clamp(start, 0, totalLen);
  const e = clamp(end, s, totalLen);
  const pieces = _splitRunsAtBoundaries(normRuns, s, e);

  const result = [];
  let inserted = false;
  const insRun = insertText ? normalizeRun({ ...insertStyle, text: insertText }, fallback) : null;

  for (const p of pieces) {
    if (p.inRange) {
      if (!inserted && insRun) {
        result.push(insRun);
        inserted = true;
      }
      continue;
    }
    const { inRange, ...clean } = p;
    result.push(clean);
  }
  if (!inserted && insRun) {
    // Insert at exact boundary position s
    const prefixPieces = _splitRunsAtBoundaries(normRuns, s, s);
    const out = [];
    let pos = 0;
    let placed = false;
    for (const p of prefixPieces) {
      const { inRange, ...clean } = p;
      if (!placed && pos === s) {
        out.push(insRun);
        placed = true;
      }
      out.push(clean);
      pos += clean.text.length;
    }
    if (!placed) out.push(insRun);
    return mergeAdjacentRuns(out, fallback);
  }
  return mergeAdjacentRuns(result, fallback);
}

function applyStyleToRunRange(runs, start, end, action, fallback = {}) {
  const normRuns = mergeAdjacentRuns(runs, fallback);
  const totalLen = getRunsPlainText(normRuns).length;
  const s = clamp(start, 0, totalLen);
  const e = clamp(end, s, totalLen);
  if (s >= e) return normRuns;

  const pieces = _splitRunsAtBoundaries(normRuns, s, e);
  const selected = pieces.filter(p => p.inRange && p.text.replace(/\n/g, "").length > 0);
  const targetSegments = selected.length ? selected : pieces.filter(p => p.inRange);

  let nextBool = null;
  if (action.type === "toggleBold") {
    nextBool = !targetSegments.every(p => p.bold);
  } else if (action.type === "toggleItalic") {
    nextBool = !targetSegments.every(p => p.italic);
  }

  const out = pieces.map(p => {
    const { inRange, ...clean } = p;
    if (!inRange) return clean;
    if (action.type === "toggleBold") return { ...clean, bold: nextBool };
    if (action.type === "toggleItalic") return { ...clean, italic: nextBool };
    if (action.type === "stepSize") return { ...clean, fontSize: clamp((clean.fontSize || 14) + action.delta, 6, 96) };
    if (action.type === "set") return normalizeRun({ ...clean, ...action.props }, fallback);
    return clean;
  });

  return mergeAdjacentRuns(out, fallback);
}

function getSelectionRunSummary(runs, start, end, fallback = {}) {
  const normRuns = mergeAdjacentRuns(runs, fallback);
  const base = normalizeRun({ text: "" }, fallback);
  if (!normRuns.length) {
    return { ...base, mixedSize: false, mixedFont: false, mixedColor: false };
  }
  const totalLen = getRunsPlainText(normRuns).length;
  const s = clamp(start, 0, totalLen);
  const e = clamp(end, s, totalLen);

  let activeSegs = [];
  if (s === e) {
    // Collapsed caret: inspect character just before caret (or first char if caret at 0)
    const probe = s > 0 ? s - 1 : 0;
    let cur = 0;
    for (const r of normRuns) {
      const next = cur + r.text.length;
      if (probe >= cur && probe < next) {
        activeSegs = [r];
        break;
      }
      cur = next;
    }
    if (!activeSegs.length) activeSegs = [normRuns[normRuns.length - 1]];
  } else {
    const pieces = _splitRunsAtBoundaries(normRuns, s, e).filter(p => p.inRange);
    const nonNl = pieces.filter(p => p.text.replace(/\n/g, "").length > 0);
    activeSegs = nonNl.length ? nonNl : pieces;
  }

  if (!activeSegs.length) activeSegs = [base];
  const first = activeSegs[0];
  const allBold = activeSegs.every(r => !!r.bold);
  const allItalic = activeSegs.every(r => !!r.italic);
  const mixedFont = activeSegs.some(r => r.fontFamily !== first.fontFamily);
  const mixedSize = activeSegs.some(r => r.fontSize !== first.fontSize);
  const mixedColor = activeSegs.some(r => r.color.toLowerCase() !== first.color.toLowerCase());

  return {
    bold: allBold,
    italic: allItalic,
    fontFamily: first.fontFamily,
    fontSize: first.fontSize,
    color: first.color,
    mixedFont,
    mixedSize,
    mixedColor
  };
}

function splitRunsIntoParagraphs(runs) {
  const paras = [[]];
  for (const r of (runs || [])) {
    const parts = String(r.text || "").split("\n");
    parts.forEach((part, idx) => {
      if (idx > 0) paras.push([]);
      if (part.length > 0) {
        paras[paras.length - 1].push({ ...r, text: part });
      }
    });
  }
  return paras;
}

/**
 * Word-wrap mixed-style runs across lines within maxWidth, computing per-line
 * maxFontSize, lineHeight, baselineOffset, and horizontal segment offsets.
 */
function layoutRichTextRuns(runs, maxWidth, measureSegmentFn, letterSpacing = 0, defaultFontSize = 14) {
  const paras = splitRunsIntoParagraphs(runs);
  const visualLines = [];
  const ls = Number(letterSpacing || 0);

  const measureToken = (text, styleRun) => {
    if (!text) return 0;
    const baseW = measureSegmentFn(text, styleRun);
    return ls > 0 ? baseW + text.length * ls : baseW;
  };

  for (const paraRuns of paras) {
    if (!paraRuns.length) {
      visualLines.push({
        segments: [],
        maxFontSize: defaultFontSize,
        lineHeight: defaultFontSize * 1.25,
        baselineOffset: defaultFontSize * 0.88
      });
      continue;
    }

    // Tokenize runs into space/word pieces preserving exact per-token style
    const tokens = [];
    for (const r of paraRuns) {
      const parts = r.text.split(/( +)/);
      for (const p of parts) {
        if (!p) continue;
        tokens.push({ ...r, text: p, isSpace: /^ +$/.test(p) });
      }
    }

    let curLine = [];
    let curW = 0;

    const flushLine = () => {
      while (curLine.length && curLine[curLine.length - 1].isSpace) {
        curLine.pop();
      }
      let x = 0;
      const positioned = curLine.map(seg => {
        const w = measureToken(seg.text, seg);
        const out = { ...seg, x, width: w };
        x += w;
        return out;
      });
      const maxFs = positioned.length ? Math.max(...positioned.map(s => s.fontSize)) : defaultFontSize;
      visualLines.push({
        segments: positioned,
        maxFontSize: maxFs,
        lineHeight: maxFs * 1.25,
        baselineOffset: maxFs * 0.88
      });
      curLine = [];
      curW = 0;
    };

    for (const tok of tokens) {
      const tokW = measureToken(tok.text, tok);
      if (curW + tokW <= maxWidth || curLine.length === 0) {
        if (curW + tokW <= maxWidth) {
          curLine.push(tok);
          curW += tokW;
        } else {
          // Single token wider than maxWidth: hard-break character-by-character
          for (const ch of tok.text) {
            const chTok = { ...tok, text: ch, isSpace: ch === " " };
            const chW = measureToken(ch, chTok);
            if (curLine.length > 0 && curW + chW > maxWidth) {
              flushLine();
            }
            curLine.push(chTok);
            curW += chW;
          }
        }
      } else {
        flushLine();
        if (!tok.isSpace) {
          if (tokW <= maxWidth) {
            curLine.push(tok);
            curW = tokW;
          } else {
            for (const ch of tok.text) {
              const chTok = { ...tok, text: ch, isSpace: ch === " " };
              const chW = measureToken(ch, chTok);
              if (curLine.length > 0 && curW + chW > maxWidth) {
                flushLine();
              }
              curLine.push(chTok);
              curW += chW;
            }
          }
        }
      }
    }
    flushLine();
  }

  return visualLines;
}
