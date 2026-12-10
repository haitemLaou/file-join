/* workspace-state.js – unified document & page state model with Undo/Redo */
const workspace = {
  active: false,
  format: "pdf",          // "pdf" | "txt" | "xlsx" | "csv" | "docx" | "zip"
  filename: "merged.pdf",
  viewMode: "grid",       // "grid" | "document"
  zoom: 1.0,              // Document view zoom (0.5 .. 2.5)
  gridThumbW: 196,        // Grid card width in px (136 .. 280)
  toolMode: "view",       // "view" | "edit-text"
  textSubTool: "select",  // "select" | "add"
  granularity: "line",    // "line" | "word" | "char"
  activePageId: null,
  selectedItem: null,     // { kind: "addedBox" | "patch" | "hit", pageId, id }

  // Default / current formatting controls for Text Editor toolbar
  style: {
    fontFamily: "Helvetica",
    fontSize: 14,
    bold: false,
    italic: false,
    color: "#111827",
    bgColor: "#ffffff"
  },

  // Unified page array & immutable source registry
  sources: new Map(),     // sourceId -> { id, kind, name, pdfBytes, pdfJsDoc, imgBytes, imgType, imgUrl, widthPt, heightPt }
  pages: [],              // PageModel[]

  // Caches keyed by `${sourceId}:${pageIndex}` (not stored in undo snapshots)
  extractedTextCache: new Map(), // key -> { lines: [...] }
  pageRenderCache: new Map(),    // `${key}:${scale}` -> HTMLCanvasElement

  // Non-PDF merged data & editable content
  nonPdf: null,           // { format, blob, info, textContent, sheets, activeSheet, docxBlocks, zipEntries, mimeType }

  // Undo / Redo stacks
  history: [],
  future: [],
  _lastCoalesceKey: null,
  _lastCoalesceTime: 0,

  // Popover insertion target index
  pendingInsertAt: null
};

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
  workspace.nonPdf = null;
  workspace.history = [];
  workspace.future = [];
  workspace.activePageId = null;
  workspace.selectedItem = null;
  workspace.toolMode = "view";
  workspace.textSubTool = "select";
  workspace.granularity = "line";
  workspace._lastCoalesceKey = null;
  workspace._lastCoalesceTime = 0;
  workspace.pendingInsertAt = null;
}

function captureSnapshot() {
  return {
    pages: deepClone(workspace.pages),
    nonPdfText: workspace.nonPdf && typeof workspace.nonPdf.textContent === "string"
      ? workspace.nonPdf.textContent
      : null,
    activePageId: workspace.activePageId
  };
}

function restoreSnapshot(snap) {
  workspace.pages = deepClone(snap.pages);
  if (workspace.nonPdf && snap.nonPdfText !== null) {
    workspace.nonPdf.textContent = snap.nonPdfText;
  }
  if (snap.activePageId && workspace.pages.some(p => p.id === snap.activePageId)) {
    workspace.activePageId = snap.activePageId;
  } else {
    workspace.activePageId = workspace.pages[0]?.id || null;
  }
  workspace.selectedItem = null;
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
    textEdits: { patchedItems: [], addedBoxes: [] }
  };
}

function insertBlankPageAt(index) {
  const at = clamp(index, 0, workspace.pages.length);
  // Match adjacent page size if available, else A4 portrait
  const ref = workspace.pages[at - 1] || workspace.pages[at];
  const w = ref ? ref.widthPt : 595.28;
  const h = ref ? ref.heightPt : 841.89;
  pushHistory();
  const page = makeBlankPageModel(w, h);
  workspace.pages.splice(at, 0, page);
  workspace.activePageId = page.id;
  return page;
}

function insertPagesAt(index, newPageModels) {
  if (!newPageModels.length) return;
  const at = clamp(index, 0, workspace.pages.length);
  pushHistory();
  workspace.pages.splice(at, 0, ...newPageModels);
  workspace.activePageId = newPageModels[0].id;
}

function deletePageById(pageId) {
  const idx = workspace.pages.findIndex(p => p.id === pageId);
  if (idx === -1) return false;
  pushHistory();
  workspace.pages.splice(idx, 1);
  if (workspace.activePageId === pageId) {
    workspace.activePageId = workspace.pages[Math.min(idx, workspace.pages.length - 1)]?.id || null;
  }
  if (workspace.selectedItem && workspace.selectedItem.pageId === pageId) {
    workspace.selectedItem = null;
  }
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

function getPageById(pageId) {
  return workspace.pages.find(p => p.id === pageId) || null;
}

function pageHasEdits(page) {
  if (!page || !page.textEdits) return false;
  return (page.textEdits.patchedItems && page.textEdits.patchedItems.length > 0) ||
         (page.textEdits.addedBoxes && page.textEdits.addedBoxes.length > 0);
}
