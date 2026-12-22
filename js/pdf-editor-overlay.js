/* pdf-editor-overlay.js – Character-Level Rich-Text PDF Editor, Dotted Blocks & Floating Mini-Toolbar */

let _activeInlineEditor = null; // { pageId, cleanup, onDeleteKey, onStyleChange }
let _charDragState = null;      // { pageId, lineId, startIdx, endIdx }
let _richSelectionState = null; // { targetType: "addedBox"|"inlinePatch", id, rootEl, start, end, collapsed }
let _pendingCaretStyle = null;  // { id, offset, style }
let _selectionListenerAttached = false;
let _pendingEmptyBox = null;    // { pageId, boxId, preSnap }
let _suppressNextInteractClick = false;

function resetPendingTextBoxState() {
  _pendingEmptyBox = null;
  _pendingCaretStyle = null;
  _richSelectionState = null;
  _suppressNextInteractClick = false;
}

function _isAddedBoxModelEmpty(box) {
  if (!box) return true;
  const mode = box.displayMode || "text";
  if (mode === "check" || mode === "cross") return false;
  const raw = typeof box.text === "string" && box.text.length
    ? box.text
    : getRunsPlainText(getBoxRuns(box));
  return String(raw || "").replace(/[\s\u200B-\u200D\uFEFF]+/g, "").length === 0;
}

function isTextBoxEmpty(el) {
  if (!el) return true;
  if (el.nodeType !== 1) {
    if (typeof el.textContent === "string") {
      return el.textContent.replace(/[\s\u200B-\u200D\uFEFF]+/g, "").length === 0;
    }
    return _isAddedBoxModelEmpty(el);
  }

  if (el.classList?.contains("added-text-box")) {
    if (el.querySelector(".added-box-symbol")) return false;
    const combInp = el.querySelector(".comb-input-hidden");
    if (combInp) {
      return String(combInp.value || "").replace(/[\s\u200B-\u200D\uFEFF]+/g, "").length === 0;
    }
    const contentEl = el.querySelector(".added-box-content");
    return contentEl ? isTextBoxEmpty(contentEl) : true;
  }

  const clone = el.cloneNode(true);
  clone.querySelectorAll("br").forEach(br => br.remove());
  clone.querySelectorAll("span").forEach(sp => {
    const cleaned = (sp.textContent || "").replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
    if (!cleaned.length) sp.remove();
  });
  return (clone.textContent || "").replace(/[\s\u200B-\u200D\uFEFF]+/g, "").length === 0;
}

function _registerPendingEmptyBox(pageId, boxId, preSnap) {
  _pendingEmptyBox = { pageId, boxId, preSnap };
}

function _commitPendingEmptyBoxHistory(boxId, coalesceKey = null) {
  if (!_pendingEmptyBox || _pendingEmptyBox.boxId !== boxId) {
    pushHistory(coalesceKey);
    return;
  }
  const { preSnap } = _pendingEmptyBox;
  _pendingEmptyBox = null;
  const now = Date.now();
  workspace._lastCoalesceKey = coalesceKey;
  workspace._lastCoalesceTime = now;
  workspace.history.push(preSnap);
  if (workspace.history.length > 80) workspace.history.shift();
  workspace.future = [];
  updateHistoryButtons();
}

function discardEmptyAddedBoxes({ excludeBoxId = null, syncUI = true } = {}) {
  if (!workspace || !Array.isArray(workspace.pages)) return 0;
  let removed = 0;

  for (const pg of workspace.pages) {
    const boxes = pg?.textEdits?.addedBoxes;
    if (!Array.isArray(boxes) || !boxes.length) continue;

    const keep = [];
    for (const box of boxes) {
      if (excludeBoxId && box.id === excludeBoxId) {
        keep.push(box);
        continue;
      }
      const boxEl = document.querySelector(`.added-text-box[data-box-id="${box.id}"]`);
      const empty = boxEl ? isTextBoxEmpty(boxEl) : _isAddedBoxModelEmpty(box);
      if (empty) {
        removed++;
        if (boxEl) boxEl.remove();
        if (workspace.selectedItem?.kind === "addedBox" && workspace.selectedItem.id === box.id) {
          workspace.selectedItem = null;
        }
        if (_pendingCaretStyle?.id === box.id) _pendingCaretStyle = null;
        if (_richSelectionState?.targetType === "addedBox" && _richSelectionState.id === box.id) {
          _richSelectionState = null;
        }
        if (_pendingEmptyBox?.boxId === box.id) _pendingEmptyBox = null;
      } else {
        keep.push(box);
      }
    }
    if (keep.length !== boxes.length) {
      pg.textEdits.addedBoxes = keep;
    }
  }

  if (removed > 0 && syncUI) {
    refreshSelectionUI();
    updateHistoryButtons();
    refreshWorkspaceMeta();
  }
  return removed;
}

function ensureRichSelectionListener() {
  if (_selectionListenerAttached) return;
  _selectionListenerAttached = true;
  document.addEventListener("selectionchange", () => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const node = sel.anchorNode;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    const richRoot = el && el.closest(".added-box-content, .inline-pdf-richtext");
    if (!richRoot) return;

    const offsets = getContentEditableSelectionOffsets(richRoot);
    const boxEl = richRoot.closest(".added-text-box");
    if (boxEl) {
      const id = boxEl.dataset.boxId;
      _richSelectionState = { targetType: "addedBox", id, rootEl: richRoot, ...offsets };
      if (_pendingCaretStyle && (_pendingCaretStyle.id !== id || !offsets.collapsed || _pendingCaretStyle.offset !== offsets.start)) {
        _pendingCaretStyle = null;
      }
      if (typeof richRoot._syncToolbar === "function") richRoot._syncToolbar();
      return;
    }

    const inlineWrap = richRoot.closest(".inline-pdf-editor");
    if (inlineWrap) {
      const id = inlineWrap.dataset.patchKey || "inline";
      _richSelectionState = { targetType: "inlinePatch", id, rootEl: richRoot, ...offsets };
      if (_pendingCaretStyle && (_pendingCaretStyle.id !== id || !offsets.collapsed || _pendingCaretStyle.offset !== offsets.start)) {
        _pendingCaretStyle = null;
      }
      if (typeof richRoot._syncToolbar === "function") richRoot._syncToolbar();
    }
  });
}

function closeActiveInlineEditor() {
  if (_activeInlineEditor && typeof _activeInlineEditor.cleanup === "function") {
    _activeInlineEditor.cleanup();
  }
  _activeInlineEditor = null;
}

function commitActiveRichTextBox() {
  const activeApply = document.querySelector(".inline-floating-bar [data-act='apply']");
  if (activeApply) activeApply.click();
  if (_richSelectionState?.targetType === "addedBox" && _richSelectionState.rootEl) {
    const boxEl = _richSelectionState.rootEl.closest(".added-text-box");
    const pageShell = boxEl?.closest(".doc-page-shell");
    const page = pageShell ? getPageById(pageShell.dataset.pageId) : null;
    const box = page?.textEdits?.addedBoxes?.find(b => b.id === _richSelectionState.id);
    if (box && !isTextBoxEmpty(_richSelectionState.rootEl)) {
      const parsed = parseContentEditableToRuns(_richSelectionState.rootEl, box);
      syncBoxRunsMetadata(box, parsed);
    }
  }
  discardEmptyAddedBoxes({ syncUI: false });
}

/* =========================================================
   Rich-Text DOM <-> Runs Serialization & Selection Offsets
   ========================================================= */
function applyStyleToRunSpan(span, run, zoom) {
  const fs = (run.fontSize || 14) * zoom;
  span.dataset.bold = run.bold ? "1" : "0";
  span.dataset.italic = run.italic ? "1" : "0";
  span.dataset.color = run.color || "#111827";
  span.dataset.font = run.fontFamily || "Helvetica";
  span.dataset.size = String(run.fontSize || 14);
  span.style.font = buildCssFont(run.fontFamily, fs, run.bold, run.italic);
  span.style.lineHeight = "1.25";
  span.style.color = run.color || "#111827";
}

function renderRunsIntoRichElement(containerEl, runs, fallbackStyle, zoom) {
  containerEl.innerHTML = "";
  const normRuns = mergeAdjacentRuns(runs, fallbackStyle);
  const plain = getRunsPlainText(normRuns);
  if (!plain.length) return;

  for (const r of normRuns) {
    const parts = r.text.split("\n");
    parts.forEach((part, idx) => {
      if (idx > 0) {
        const br = document.createElement("br");
        br.dataset.nl = "1";
        containerEl.appendChild(br);
      }
      if (part.length > 0) {
        const span = document.createElement("span");
        applyStyleToRunSpan(span, r, zoom);
        span.textContent = part;
        containerEl.appendChild(span);
      }
    });
  }

  if (plain.endsWith("\n")) {
    const tail = document.createElement("br");
    tail.dataset.tail = "1";
    containerEl.appendChild(tail);
  }
}

function _readStyleFromElement(el, inherited) {
  if (!el || el.nodeType !== 1) return inherited;
  if (el.dataset && el.dataset.font) {
    return {
      bold: el.dataset.bold === "1",
      italic: el.dataset.italic === "1",
      color: el.dataset.color || inherited.color,
      fontFamily: el.dataset.font || inherited.fontFamily,
      fontSize: Number(el.dataset.size) || inherited.fontSize
    };
  }
  const tag = el.tagName;
  let next = { ...inherited };
  if (tag === "B" || tag === "STRONG") next.bold = true;
  if (tag === "I" || tag === "EM") next.italic = true;
  if (el.style) {
    if (el.style.fontWeight === "bold" || Number(el.style.fontWeight) >= 600) next.bold = true;
    if (el.style.fontStyle === "italic") next.italic = true;
  }
  return next;
}

function parseContentEditableToRuns(rootEl, fallbackStyle) {
  const base = normalizeRun({ text: "" }, fallbackStyle);
  const out = [];

  const walk = (node, curStyle, isRoot = false) => {
    if (node.nodeType === 3) {
      const val = (node.nodeValue || "").replace(/\r/g, "");
      if (val.length) out.push({ ...curStyle, text: val });
      return;
    }
    if (node.nodeType !== 1) return;

    if (node.tagName === "BR") {
      if (node.dataset && node.dataset.tail === "1") return;
      out.push({ ...curStyle, text: "\n" });
      return;
    }

    const nextStyle = isRoot ? curStyle : _readStyleFromElement(node, curStyle);
    const isBlock = !isRoot && (node.tagName === "DIV" || node.tagName === "P");
    if (isBlock && out.length > 0 && !getRunsPlainText(out).endsWith("\n")) {
      out.push({ ...curStyle, text: "\n" });
    }
    for (const ch of [...node.childNodes]) {
      walk(ch, nextStyle, false);
    }
  };

  walk(rootEl, base, true);
  return mergeAdjacentRuns(out, base);
}

function _collectLinearSegments(rootEl) {
  const segs = [];
  let len = 0;

  const walk = node => {
    if (node.nodeType === 3) {
      const v = node.nodeValue || "";
      segs.push({ kind: "text", node, start: len, end: len + v.length });
      len += v.length;
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === "BR") {
      if (node.dataset && node.dataset.tail === "1") return;
      segs.push({ kind: "br", node, start: len, end: len + 1 });
      len += 1;
      return;
    }
    for (const ch of [...node.childNodes]) walk(ch);
  };

  walk(rootEl);
  return { segs, totalLen: len };
}

function _resolveDomBoundaryOffset(rootEl, targetNode, targetOffset) {
  const { segs, totalLen } = _collectLinearSegments(rootEl);
  if (targetNode === rootEl) {
    let count = 0;
    const kids = [...rootEl.childNodes];
    for (let i = 0; i < Math.min(targetOffset, kids.length); i++) {
      const sub = _collectLinearSegments(kids[i]);
      count += sub.totalLen;
    }
    return clamp(count, 0, totalLen);
  }
  for (const s of segs) {
    if (s.node === targetNode) {
      return clamp(s.start + targetOffset, 0, totalLen);
    }
  }
  if (targetNode && targetNode.nodeType === 1) {
    let count = 0;
    const kids = [...targetNode.childNodes];
    // Find start offset of targetNode in rootEl
    let before = 0;
    let found = false;
    const walkPrefix = n => {
      if (found) return;
      if (n === targetNode) { found = true; return; }
      if (n.nodeType === 3) { before += (n.nodeValue || "").length; return; }
      if (n.nodeType === 1) {
        if (n.tagName === "BR") { if (!(n.dataset && n.dataset.tail === "1")) before += 1; return; }
        for (const c of [...n.childNodes]) {
          if (found) break;
          walkPrefix(c);
        }
      }
    };
    walkPrefix(rootEl);
    for (let i = 0; i < Math.min(targetOffset, kids.length); i++) {
      before += _collectLinearSegments(kids[i]).totalLen;
    }
    count = before;
    return clamp(count, 0, totalLen);
  }
  return totalLen;
}

function getContentEditableSelectionOffsets(rootEl) {
  const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
  if (!sel || !sel.rangeCount || !rootEl.contains(sel.anchorNode)) {
    const len = _collectLinearSegments(rootEl).totalLen;
    return { start: len, end: len, collapsed: true, inside: false };
  }
  const range = sel.getRangeAt(0);
  const a = _resolveDomBoundaryOffset(rootEl, range.startContainer, range.startOffset);
  const b = _resolveDomBoundaryOffset(rootEl, range.endContainer, range.endOffset);
  const start = Math.min(a, b);
  const end = Math.max(a, b);
  return { start, end, collapsed: start === end, inside: true };
}

function _mapCharOffsetToDomPoint(rootEl, charOffset) {
  const { segs, totalLen } = _collectLinearSegments(rootEl);
  const target = clamp(charOffset, 0, totalLen);
  if (!segs.length) return { node: rootEl, offset: 0 };

  for (const s of segs) {
    if (s.kind === "text" && target >= s.start && target <= s.end) {
      return { node: s.node, offset: target - s.start };
    }
    if (s.kind === "br") {
      if (target === s.start) {
        const idx = [...s.node.parentNode.childNodes].indexOf(s.node);
        return { node: s.node.parentNode, offset: idx };
      }
      if (target === s.end) {
        const nextIdx = [...s.node.parentNode.childNodes].indexOf(s.node) + 1;
        return { node: s.node.parentNode, offset: nextIdx };
      }
    }
  }
  const last = segs[segs.length - 1];
  if (last.kind === "text") return { node: last.node, offset: last.node.nodeValue.length };
  return { node: rootEl, offset: rootEl.childNodes.length };
}

function setContentEditableSelectionOffsets(rootEl, start, end) {
  const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
  if (!sel) return;
  const p1 = _mapCharOffsetToDomPoint(rootEl, start);
  const p2 = _mapCharOffsetToDomPoint(rootEl, end);
  const range = document.createRange();
  range.setStart(p1.node, p1.offset);
  range.setEnd(p2.node, p2.offset);
  sel.removeAllRanges();
  sel.addRange(range);
}

/* =========================================================
   Existing PDF Line/Word/Char Extraction & Patch Merging
   ========================================================= */
function buildEffectiveLines(pageModel, extractedLines) {
  const patches = (pageModel.textEdits && pageModel.textEdits.patchedItems) || [];
  const mCtx = getMeasureCtx();
  const result = [];

  for (const ln of extractedLines) {
    const linePatch = patches.find(p => p.targetType === "line" && p.itemKey === ln.lineId);

    if (linePatch) {
      const runs = getPatchRuns(linePatch);
      const plainText = getRunsPlainText(runs);
      if (!plainText) continue;

      const chars = [];
      let curX = linePatch.x;
      const maxFs = Math.max(...runs.map(r => r.fontSize || 12), linePatch.fontSize || 12);
      const topY = linePatch.baselineY - maxFs * 0.86;
      const h = maxFs * 1.18;

      for (const run of runs) {
        mCtx.font = buildCssFont(run.fontFamily, run.fontSize, run.bold, run.italic);
        for (let i = 0; i < run.text.length; i++) {
          const ch = run.text[i];
          const cw = Math.max(2, mCtx.measureText(ch).width);
          chars.push({
            char: ch,
            index: chars.length,
            x: curX,
            y: topY,
            w: cw,
            h,
            baselineY: linePatch.baselineY,
            fontSize: run.fontSize
          });
          curX += cw;
        }
      }

      const words = tokenizeCharsIntoWords(chars);
      const totalW = Math.max(8, curX - linePatch.x);
      result.push({
        ...ln,
        text: plainText,
        runs,
        x: linePatch.x,
        y: topY,
        w: totalW,
        h,
        hitRect: { x: linePatch.x - 1.5, y: topY - 1, w: totalW + 3, h: h + 2 },
        maskRect: linePatch.maskRect,
        baselineY: linePatch.baselineY,
        fontSize: linePatch.fontSize,
        fontFamily: linePatch.fontFamily,
        bold: linePatch.bold,
        italic: linePatch.italic,
        bgColor: linePatch.bgColor,
        color: linePatch.color,
        chars,
        words,
        isPatchedLine: true,
        existingPatchId: linePatch.id
      });
      continue;
    }

    const deletedCharIndices = new Set();
    const charPatches = patches.filter(p => p.itemKey && p.itemKey.startsWith(ln.lineId + ":"));
    const activeChars = [];
    const activeWords = [];

    for (const cp of charPatches) {
      if (cp.targetType === "word") {
        const wIdx = Number(cp.itemKey.split(":w:")[1]);
        const word = ln.words[wIdx];
        if (word && !cp.newText) {
          for (let ci = word.startIdx; ci <= word.endIdx; ci++) deletedCharIndices.add(ci);
        }
      } else if (cp.targetType === "char") {
        const range = cp.itemKey.split(":c:")[1].split("-").map(Number);
        if (!cp.newText) {
          for (let ci = range[0]; ci <= range[1]; ci++) deletedCharIndices.add(ci);
        }
      }
    }

    for (const ch of ln.chars) {
      if (deletedCharIndices.has(ch.index)) continue;
      const singlePatch = patches.find(
        p => p.targetType === "char" && p.itemKey === `${ln.lineId}:c:${ch.index}-${ch.index}`
      );
      activeChars.push({
        ...ch,
        char: singlePatch ? singlePatch.newText : ch.char,
        patchId: singlePatch ? singlePatch.id : null
      });
    }

    for (const wd of ln.words) {
      const wPatch = patches.find(p => p.targetType === "word" && p.itemKey === `${ln.lineId}:w:${wd.wordIdx}`);
      if (wPatch && !wPatch.newText) continue;

      let anyLeft = false;
      for (let ci = wd.startIdx; ci <= wd.endIdx; ci++) {
        if (!deletedCharIndices.has(ci)) { anyLeft = true; break; }
      }
      if (!anyLeft) continue;

      activeWords.push({
        ...wd,
        text: wPatch ? wPatch.newText : wd.text,
        runs: wPatch ? getPatchRuns(wPatch) : null,
        patchId: wPatch ? wPatch.id : null
      });
    }

    result.push({
      ...ln,
      hitRect: ln.maskRect,
      chars: activeChars,
      words: activeWords
    });
  }

  return result;
}

function tokenizeCharsIntoWords(chars) {
  const words = [];
  let cur = null;
  chars.forEach((ch, idx) => {
    if (!/\s/.test(ch.char)) {
      if (!cur) {
        cur = {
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
        cur.text += ch.char;
        cur.endIdx = idx;
        cur.endX = Math.max(cur.endX, ch.x + ch.w);
        cur.y = Math.min(cur.y, ch.y);
        cur.bottomY = Math.max(cur.bottomY, ch.y + ch.h);
      }
    } else if (cur) {
      cur.w = Math.max(2, cur.endX - cur.x);
      cur.h = Math.max(4, cur.bottomY - cur.y);
      words.push(cur);
      cur = null;
    }
  });
  if (cur) {
    cur.w = Math.max(2, cur.endX - cur.x);
    cur.h = Math.max(4, cur.bottomY - cur.y);
    words.push(cur);
  }
  return words;
}

/**
 * Render the visual masks, mixed-style patched text, and static added text boxes onto a page's edits layer.
 */
function renderPageEditsVisualLayer(editsLayer, pageModel, zoom) {
  editsLayer.innerHTML = "";
  const edits = pageModel.textEdits || { patchedItems: [], addedBoxes: [] };

  // 1. Patched existing PDF text (mask + mixed-style replacement runs)
  for (const patch of (edits.patchedItems || [])) {
    if (patch.maskRect && patch.maskRect.w > 0 && patch.maskRect.h > 0) {
      const mask = document.createElement("div");
      mask.className = "pdf-mask-patch";
      mask.style.left = `${patch.maskRect.x * zoom}px`;
      mask.style.top = `${patch.maskRect.y * zoom}px`;
      mask.style.width = `${patch.maskRect.w * zoom}px`;
      mask.style.height = `${patch.maskRect.h * zoom}px`;
      mask.style.backgroundColor = patch.bgColor || "#ffffff";
      editsLayer.appendChild(mask);
    }

    const runs = getPatchRuns(patch);
    const plain = getRunsPlainText(runs);
    if (plain) {
      const lineWrap = document.createElement("div");
      lineWrap.className = "pdf-patch-text";
      const maxFs = Math.max(...runs.map(r => r.fontSize || 12), patch.fontSize || 12);
      const topY = (patch.baselineY - maxFs * 0.86) * zoom;
      lineWrap.style.left = `${patch.x * zoom}px`;
      lineWrap.style.top = `${topY}px`;
      for (const r of runs) {
        const sp = document.createElement("span");
        applyStyleToRunSpan(sp, r, zoom);
        sp.textContent = r.text;
        lineWrap.appendChild(sp);
      }
      editsLayer.appendChild(lineWrap);
    }
  }

  // 2. Added text boxes (only static display here when NOT interactive on interactLayer)
  const boxesInteractive = isAddedBoxesInteractive();
  if (!boxesInteractive) {
    for (const box of (edits.addedBoxes || [])) {
      const el = document.createElement("div");
      el.className = "added-text-box";
      el.style.left = `${box.x * zoom}px`;
      el.style.top = `${box.y * zoom}px`;
      el.style.width = `${box.width * zoom}px`;
      el.style.minHeight = `${box.height * zoom}px`;
      el.style.padding = `${4 * zoom}px`;
      renderAddedBoxDisplayDom(el, box, zoom);
      editsLayer.appendChild(el);
    }
  }
}

function isAddedBoxesInteractive() {
  return ["hand", "edit-text", "add-text", "esign"].includes(workspace.activeTool);
}

function getCombStyledChars(box) {
  const runs = getBoxRuns(box);
  const out = [];
  for (const r of runs) {
    for (const ch of r.text.replace(/\n/g, " ")) {
      out.push({ char: ch, ...r });
    }
  }
  return out;
}

function renderAddedBoxDisplayDom(containerEl, box, zoom) {
  const mode = box.displayMode || "text";
  if (mode === "check" || mode === "cross") {
    const sym = document.createElement("div");
    sym.className = "added-box-symbol";
    sym.innerHTML = renderStampSymbolSvg(mode, box.color || "#111827");
    containerEl.appendChild(sym);
    return;
  }

  if (mode === "comb") {
    const combWrap = document.createElement("div");
    combWrap.className = "added-box-comb";
    const styledChars = getCombStyledChars(box);
    const fs = (box.fontSize || 14) * zoom;
    const step = ((box.fontSize || 14) * 0.72 + (box.letterSpacing || 6)) * zoom;
    const cellCount = Math.max(styledChars.length, Math.floor((box.width * zoom - 8) / Math.max(10, step)));
    for (let i = 0; i < cellCount; i++) {
      const sc = styledChars[i];
      const cell = document.createElement("span");
      cell.style.display = "inline-flex";
      cell.style.alignItems = "center";
      cell.style.justifyContent = "center";
      cell.style.width = `${step}px`;
      cell.style.height = `${Math.max(16, fs * 1.25)}px`;
      cell.style.borderBottom = "1px solid rgba(37, 99, 235, 0.35)";
      cell.style.borderRight = "1px dashed rgba(37, 99, 235, 0.25)";
      if (sc) {
        cell.style.font = buildCssFont(sc.fontFamily, (sc.fontSize || 14) * zoom, sc.bold, sc.italic);
        cell.style.color = sc.color || "#111827";
        cell.textContent = sc.char;
      }
      combWrap.appendChild(cell);
    }
    containerEl.appendChild(combWrap);
    return;
  }

  const content = document.createElement("div");
  content.className = "added-box-content";
  content.dir = "auto";
  if (box.letterSpacing) content.style.letterSpacing = `${box.letterSpacing * zoom}px`;
  renderRunsIntoRichElement(content, getBoxRuns(box), box, zoom);
  containerEl.appendChild(content);
}

/**
 * Populate interactive hitboxes (subtle dotted bounding boxes) & draggable/resizable rich-text boxes.
 */
async function renderPageInteractiveLayer(interactLayer, editsLayer, pageModel, zoom) {
  ensureRichSelectionListener();
  const gen = String((Number(interactLayer.dataset.renderGen || 0)) + 1);
  interactLayer.dataset.renderGen = gen;

  const isEditText = workspace.activeTool === "edit-text";
  const isAddText = workspace.activeTool === "add-text";
  const boxesInteractive = isAddedBoxesInteractive();

  if (!isEditText && !isAddText && !boxesInteractive) {
    interactLayer.innerHTML = "";
    return;
  }

  const baseCanvas = isEditText ? await renderPageBaseCanvas(pageModel, 1.5) : null;
  let effLines = [];
  if (isEditText && pageModel.kind === "pdf") {
    const rawLines = await extractPageTextModel(pageModel);
    effLines = buildEffectiveLines(pageModel, rawLines);
  }

  if (interactLayer.dataset.renderGen !== gen) return;
  interactLayer.innerHTML = "";

  interactLayer.style.pointerEvents = (isEditText || isAddText) ? "auto" : "none";

  // 1. Subtle dotted bounding boxes around detected PDF text blocks in Edit Text mode
  if (isEditText && pageModel.kind === "pdf") {
    for (const ln of effLines) {
      if (workspace.granularity === "line") {
        const hit = createHitElement(ln.hitRect || ln.maskRect, zoom, ln.text);
        hit.classList.add("edit-dotted");
        if (ln.isPatchedLine) hit.classList.add("patched-hit");
        if (workspace.selectedItem?.kind === "hit" && workspace.selectedItem.id === ln.lineId && workspace.selectedItem.pageId === pageModel.id) {
          hit.classList.add("selected-hit");
        }
        hit.addEventListener("click", e => {
          e.stopPropagation();
          openLineInlineEditor(interactLayer, editsLayer, pageModel, ln, zoom);
        });
        interactLayer.appendChild(hit);
      } else if (workspace.granularity === "word") {
        for (const wd of ln.words) {
          const rect = {
            x: Math.max(0, wd.x - 0.8),
            y: Math.max(0, wd.y - 0.5),
            w: wd.w + 1.6,
            h: wd.h + 1
          };
          const hit = createHitElement(rect, zoom, wd.text);
          hit.classList.add("edit-dotted");
          if (wd.patchId) hit.classList.add("patched-hit");
          const hitId = `${ln.lineId}:w:${wd.wordIdx}`;
          if (workspace.selectedItem?.kind === "hit" && workspace.selectedItem.id === hitId && workspace.selectedItem.pageId === pageModel.id) {
            hit.classList.add("selected-hit");
          }
          hit.addEventListener("click", e => {
            e.stopPropagation();
            openWordInlineEditor(interactLayer, editsLayer, pageModel, ln, wd, rect, baseCanvas, zoom);
          });
          interactLayer.appendChild(hit);
        }
      } else if (workspace.granularity === "char") {
        for (const ch of ln.chars) {
          if (ch.char === " ") continue;
          const rect = { x: ch.x, y: Math.max(0, ch.y - 0.5), w: Math.max(2, ch.w), h: ch.h + 1 };
          const hit = createHitElement(rect, zoom, ch.char);
          hit.classList.add("char-hit", "edit-dotted");
          if (ch.patchId) hit.classList.add("patched-hit");
          hit.dataset.lineId = ln.lineId;
          hit.dataset.charIdx = String(ch.index);

          hit.addEventListener("mousedown", e => {
            e.stopPropagation();
            e.preventDefault();
            _charDragState = {
              pageId: pageModel.id,
              lineId: ln.lineId,
              startIdx: ch.index,
              endIdx: ch.index
            };
            highlightCharDragSelection(interactLayer, ln.lineId, ch.index, ch.index);

            const onMove = mv => {
              const el = document.elementFromPoint(mv.clientX, mv.clientY);
              const targetHit = el && el.closest(".char-hit");
              if (targetHit && targetHit.dataset.lineId === ln.lineId) {
                _charDragState.endIdx = Number(targetHit.dataset.charIdx);
                highlightCharDragSelection(interactLayer, ln.lineId, _charDragState.startIdx, _charDragState.endIdx);
              }
            };
            const onUp = () => {
              window.removeEventListener("mousemove", onMove);
              window.removeEventListener("mouseup", onUp);
              if (!_charDragState) return;
              const s = Math.min(_charDragState.startIdx, _charDragState.endIdx);
              const en = Math.max(_charDragState.startIdx, _charDragState.endIdx);
              _charDragState = null;
              openCharRangeInlineEditor(interactLayer, editsLayer, pageModel, ln, s, en, baseCanvas, zoom);
            };
            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
          });

          interactLayer.appendChild(hit);
        }
      }
    }
  }

  // 2. Interactive Rich-Text Added Boxes
  const boxes = (pageModel.textEdits && pageModel.textEdits.addedBoxes) || [];
  for (const box of boxes) {
    const boxEl = buildInteractiveAddedBox(box, pageModel, editsLayer, zoom);
    interactLayer.appendChild(boxEl);
  }

  // 3. Clicking empty space in Edit Text OR Add Text mode creates a new text box
  interactLayer.onclick = e => {
    if (e.target !== interactLayer) return;
    if (_suppressNextInteractClick) {
      _suppressNextInteractClick = false;
      return;
    }
    closeActiveInlineEditor();
    commitActiveRichTextBox();
    if (isEditText || isAddText) {
      const rect = interactLayer.getBoundingClientRect();
      const ptX = clamp((e.clientX - rect.left) / zoom, 4, Math.max(4, pageModel.widthPt - 120));
      const ptY = clamp((e.clientY - rect.top) / zoom, 4, Math.max(4, pageModel.heightPt - 32));
      createNewAddedBox(pageModel, ptX, ptY, interactLayer, editsLayer, zoom);
    } else {
      workspace.selectedItem = null;
      refreshSelectionUI();
      refreshWorkspaceMeta();
    }
  };
}

function createHitElement(rect, zoom, label) {
  const hit = document.createElement("div");
  hit.className = "pdf-text-hit";
  hit.style.left = `${rect.x * zoom}px`;
  hit.style.top = `${rect.y * zoom}px`;
  hit.style.width = `${Math.max(4, rect.w * zoom)}px`;
  hit.style.height = `${Math.max(8, rect.h * zoom)}px`;
  hit.dataset.hitText = label || "";
  hit.title = label ? t("edit.hitTitle", { text: label }) : t("edit.hitTitleFallback");
  return hit;
}

function highlightCharDragSelection(interactLayer, lineId, a, b) {
  const min = Math.min(a, b);
  const max = Math.max(a, b);
  interactLayer.querySelectorAll(".char-hit").forEach(el => {
    const idx = Number(el.dataset.charIdx);
    const sel = el.dataset.lineId === lineId && idx >= min && idx <= max;
    el.classList.toggle("selected-hit", sel);
  });
}

/* =========================================================
   Inline Rich-Text Editing for Existing PDF Text (Line / Word / Char)
   ========================================================= */
function syncToolbarToStyle(st) {
  workspace.style.fontFamily = st.fontFamily || "Helvetica";
  workspace.style.fontSize = Math.round(st.fontSize || 14);
  workspace.style.bold = !!st.bold;
  workspace.style.italic = !!st.italic;
  workspace.style.color = st.color || "#111827";
  if (st.bgColor) workspace.style.bgColor = st.bgColor;
}

function applyOrUpdatePatch(pageModel, targetType, itemKey, patchData) {
  pushHistory();
  if (!pageModel.textEdits) pageModel.textEdits = { patchedItems: [], addedBoxes: [] };
  const arr = pageModel.textEdits.patchedItems;
  const idx = arr.findIndex(p => p.targetType === targetType && p.itemKey === itemKey);
  if (idx >= 0) {
    arr[idx] = { ...arr[idx], ...patchData };
    return arr[idx];
  }
  const created = { id: nextId("patch"), targetType, itemKey, ...patchData };
  arr.push(created);
  return created;
}

function buildRichInlineEditor({
  patchKey, initialRuns, fallbackStyle, initialBgColor, showBg,
  minWidthPx, heightPx, zoom, deleteLabel,
  onCommit, onCancel, onMoveState, wrap, pageModel
}) {
  let runs = mergeAdjacentRuns(initialRuns, fallbackStyle);
  let bgColor = initialBgColor || "#ffffff";
  let savedRange = { start: 0, end: getRunsPlainText(runs).length };

  const editorEl = document.createElement("div");
  editorEl.className = "inline-pdf-richtext";
  editorEl.contentEditable = "true";
  editorEl.dir = "auto";
  editorEl.spellcheck = false;
  editorEl.style.minWidth = `${minWidthPx}px`;
  editorEl.style.minHeight = `${heightPx}px`;
  editorEl.style.backgroundColor = bgColor;
  renderRunsIntoRichElement(editorEl, runs, fallbackStyle, zoom);

  const bar = document.createElement("div");
  bar.className = "inline-floating-bar";
  bar.innerHTML = `
    <select data-st="font" style="width:auto;height:24px;padding:0 4px;font-size:11px;background:#1F2937;color:#fff;border-color:#374151;border-radius:4px">
      <option value="Helvetica">Helvetica</option>
      <option value="Times">Times</option>
      <option value="Courier">Courier</option>
    </select>
    <button type="button" data-st="sz-dn" title="${esc(t("edit.decreaseSize"))}">A-</button>
    <span data-st="sz-lbl" style="font-size:11px;padding:0 3px">${Math.round(fallbackStyle.fontSize)}pt</span>
    <button type="button" data-st="sz-up" title="${esc(t("edit.increaseSize"))}">A+</button>
    <button type="button" data-st="bold" title="${esc(t("edit.boldTitle"))}"><b>B</b></button>
    <button type="button" data-st="italic" title="${esc(t("edit.italicTitle"))}"><i>I</i></button>
    <input type="color" data-st="color" value="${fallbackStyle.color}" title="${esc(t("edit.textColorTitle"))}" style="width:22px;height:22px;padding:0;border:0;background:transparent;cursor:pointer">
    ${showBg ? `<input type="color" data-st="bg" value="${bgColor}" title="${esc(t("edit.bgColorTitle"))}" style="width:22px;height:22px;padding:0;border:0;background:transparent;cursor:pointer">` : ""}
    <button type="button" data-act="move" title="${esc(t("edit.dragRepositionTitle"))}">${esc(t("edit.move"))}</button>
    <button type="button" data-act="apply" style="background:var(--ok)">${esc(t("edit.apply"))}</button>
    <button type="button" class="del-btn" data-act="delete">${esc(deleteLabel)}</button>
    <button type="button" data-act="cancel">${esc(t("edit.cancel"))}</button>
  `;

  const refreshBarIndicators = () => {
    const off = getContentEditableSelectionOffsets(editorEl);
    if (off.inside) savedRange = { start: off.start, end: off.end };
    let sum;
    if (_pendingCaretStyle && _pendingCaretStyle.id === patchKey && off.collapsed && _pendingCaretStyle.offset === off.start) {
      sum = { ..._pendingCaretStyle.style, mixedFont: false, mixedSize: false, mixedColor: false };
    } else {
      sum = getSelectionRunSummary(runs, savedRange.start, savedRange.end, fallbackStyle);
    }
    bar.querySelector("[data-st='font']").value = sum.fontFamily;
    bar.querySelector("[data-st='sz-lbl']").textContent = sum.mixedSize ? t("edit.mixLabel") : `${Math.round(sum.fontSize)}pt`;
    bar.querySelector("[data-st='bold']").style.background = sum.bold ? "var(--blue)" : "";
    bar.querySelector("[data-st='italic']").style.background = sum.italic ? "var(--blue)" : "";
    bar.querySelector("[data-st='color']").value = sum.color;
    syncToolbarToStyle({ ...sum, bgColor });
  };
  editorEl._syncToolbar = refreshBarIndicators;

  const applyAction = (action, restoreSelection = true) => {
    const live = getContentEditableSelectionOffsets(editorEl);
    const s = live.inside ? live.start : savedRange.start;
    const e = live.inside ? live.end : savedRange.end;
    const totalLen = getRunsPlainText(runs).length;

    if (s < e) {
      runs = applyStyleToRunRange(runs, s, e, action, fallbackStyle);
      renderRunsIntoRichElement(editorEl, runs, fallbackStyle, zoom);
      savedRange = { start: s, end: e };
      if (restoreSelection) setContentEditableSelectionOffsets(editorEl, s, e);
    } else {
      const base = (_pendingCaretStyle && _pendingCaretStyle.id === patchKey && _pendingCaretStyle.offset === s)
        ? _pendingCaretStyle.style
        : getSelectionRunSummary(runs, s, s, fallbackStyle);
      const next = { ...base };
      if (action.type === "toggleBold") next.bold = !base.bold;
      else if (action.type === "toggleItalic") next.italic = !base.italic;
      else if (action.type === "stepSize") next.fontSize = clamp(base.fontSize + action.delta, 6, 96);
      else if (action.type === "set") Object.assign(next, action.props);

      if (totalLen === 0) {
        Object.assign(fallbackStyle, next);
      }
      _pendingCaretStyle = { id: patchKey, offset: s, style: normalizeRun({ ...next, text: "" }, fallbackStyle) };
      if (restoreSelection) setContentEditableSelectionOffsets(editorEl, s, s);
    }
    refreshBarIndicators();
  };

  bar.addEventListener("mousedown", e => {
    e.stopPropagation();
    const off = getContentEditableSelectionOffsets(editorEl);
    if (off.inside) savedRange = { start: off.start, end: off.end };
    if (!e.target.closest("select, input")) e.preventDefault();
  });

  bar.querySelector("[data-st='font']").onchange = e => {
    applyAction({ type: "set", props: { fontFamily: e.target.value } }, true);
  };
  bar.querySelector("[data-st='color']").oninput = e => {
    applyAction({ type: "set", props: { color: e.target.value } }, false);
  };
  const bgInp = bar.querySelector("[data-st='bg']");
  if (bgInp) {
    bgInp.oninput = e => {
      bgColor = e.target.value;
      editorEl.style.backgroundColor = bgColor;
      workspace.style.bgColor = bgColor;
    };
  }

  bar.addEventListener("click", e => {
    e.stopPropagation();
    const btn = e.target.closest("button");
    if (!btn) return;
    const stAct = btn.dataset.st;
    const act = btn.dataset.act;
    if (stAct === "sz-dn") applyAction({ type: "stepSize", delta: -2 }, true);
    else if (stAct === "sz-up") applyAction({ type: "stepSize", delta: 2 }, true);
    else if (stAct === "bold") applyAction({ type: "toggleBold" }, true);
    else if (stAct === "italic") applyAction({ type: "toggleItalic" }, true);
    else if (act === "apply") onCommit(runs, bgColor);
    else if (act === "delete") {
      requestConfirmDeleteInlineText(() => onCommit([], bgColor));
    }
    else if (act === "cancel") onCancel();
  });

  attachInlineMoveBehavior(bar.querySelector("[data-act='move']"), wrap, onMoveState, pageModel, zoom);

  editorEl.addEventListener("beforeinput", e => {
    if (e.inputType === "insertText" && e.data && !e.isComposing && _pendingCaretStyle && _pendingCaretStyle.id === patchKey) {
      e.preventDefault();
      const off = getContentEditableSelectionOffsets(editorEl);
      const s = off.inside ? off.start : savedRange.start;
      const en = off.inside ? off.end : savedRange.end;
      runs = spliceRunsAt(runs, s, en, e.data, _pendingCaretStyle.style, fallbackStyle);
      renderRunsIntoRichElement(editorEl, runs, fallbackStyle, zoom);
      const nextPos = s + e.data.length;
      _pendingCaretStyle.offset = nextPos;
      savedRange = { start: nextPos, end: nextPos };
      setContentEditableSelectionOffsets(editorEl, nextPos, nextPos);
      refreshBarIndicators();
    }
  });

  editorEl.addEventListener("input", () => {
    runs = parseContentEditableToRuns(editorEl, fallbackStyle);
    const off = getContentEditableSelectionOffsets(editorEl);
    if (off.inside) savedRange = { start: off.start, end: off.end };
    refreshBarIndicators();
  });

  editorEl.addEventListener("paste", e => {
    e.preventDefault();
    const txt = (e.clipboardData?.getData("text/plain") || "").replace(/[\r\n]+/g, " ");
    if (!txt) return;
    const off = getContentEditableSelectionOffsets(editorEl);
    const s = off.inside ? off.start : savedRange.start;
    const en = off.inside ? off.end : savedRange.end;
    const st = (_pendingCaretStyle && _pendingCaretStyle.id === patchKey)
      ? _pendingCaretStyle.style
      : getSelectionRunSummary(runs, s, en, fallbackStyle);
    runs = spliceRunsAt(runs, s, en, txt, st, fallbackStyle);
    renderRunsIntoRichElement(editorEl, runs, fallbackStyle, zoom);
    const nextPos = s + txt.length;
    savedRange = { start: nextPos, end: nextPos };
    setContentEditableSelectionOffsets(editorEl, nextPos, nextPos);
    refreshBarIndicators();
  });

  editorEl.addEventListener("click", e => e.stopPropagation());
  editorEl.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); onCommit(runs, bgColor); }
    else if (e.key === "Escape") { e.preventDefault(); onCancel(); }
  });

  wrap.appendChild(bar);
  wrap.appendChild(editorEl);
  refreshBarIndicators();

  return {
    editorEl,
    applyExternalStyle: (prop, val) => {
      if (prop === "bgColor") {
        bgColor = val;
        editorEl.style.backgroundColor = bgColor;
        return;
      }
      applyAction({ type: "set", props: { [prop]: val } }, false);
    },
    focusSelectAll: () => {
      editorEl.focus();
      const total = getRunsPlainText(runs).length;
      savedRange = { start: 0, end: total };
      setContentEditableSelectionOffsets(editorEl, 0, total);
      refreshBarIndicators();
    }
  };
}

function attachInlineMoveBehavior(moveBtn, wrap, stateObj, pageModel, zoom) {
  moveBtn.style.cursor = "grab";
  moveBtn.addEventListener("mousedown", e => {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY;
    const ox = stateObj.x, oy = stateObj.y, ob = stateObj.baselineY;
    const onMove = mv => {
      const dx = (mv.clientX - sx) / zoom;
      const dy = (mv.clientY - sy) / zoom;
      stateObj.x = clamp(ox + dx, 0, pageModel.widthPt - 20);
      stateObj.y = clamp(oy + dy, 0, pageModel.heightPt - 12);
      stateObj.baselineY = ob + (stateObj.y - oy);
      stateObj.moved = true;
      wrap.style.left = `${stateObj.x * zoom}px`;
      wrap.style.top = `${stateObj.y * zoom}px`;
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
}

function openLineInlineEditor(interactLayer, editsLayer, pageModel, ln, zoom) {
  closeActiveInlineEditor();
  discardEmptyAddedBoxes({ syncUI: false });
  ensureRichSelectionListener();
  workspace.activePageId = pageModel.id;
  workspace.selectedItem = { kind: "hit", pageId: pageModel.id, id: ln.lineId, targetType: "line" };
  syncToolbarToStyle(ln);

  const posState = { x: ln.x, y: ln.y, baselineY: ln.baselineY, moved: false };
  const wrap = document.createElement("div");
  wrap.className = "inline-pdf-editor";
  wrap.dataset.patchKey = ln.lineId;
  wrap.style.left = `${ln.x * zoom}px`;
  wrap.style.top = `${ln.y * zoom}px`;

  const initialRuns = ln.runs && ln.runs.length
    ? ln.runs
    : [normalizeRun({ text: ln.text }, ln)];

  const commit = (newRuns, newBg) => {
    const cleanedRuns = mergeAdjacentRuns(newRuns, ln);
    const plain = getRunsPlainText(cleanedRuns);
    const singleSame = cleanedRuns.length === 1 && runsEqualStyle(cleanedRuns[0], normalizeRun({ text: ln.text }, ln));
    if (!posState.moved && plain === ln.text && !ln.isPatchedLine && singleSame && newBg === ln.bgColor) {
      closeActiveInlineEditor();
      return;
    }
    const base = cleanedRuns[0] || normalizeRun({ text: "" }, ln);
    applyOrUpdatePatch(pageModel, "line", ln.lineId, {
      originalText: ln.text,
      newText: plain,
      runs: cleanedRuns,
      maskRect: ln.maskRect,
      baselineY: posState.baselineY,
      x: posState.x,
      fontSize: base.fontSize,
      fontFamily: base.fontFamily,
      bold: base.bold,
      italic: base.italic,
      color: base.color,
      bgColor: newBg
    });
    closeActiveInlineEditor();
    workspace.selectedItem = null;
    refreshDocumentPageOverlays(pageModel);
    updateHistoryButtons();
    refreshWorkspaceMeta();
  };

  const rich = buildRichInlineEditor({
    patchKey: ln.lineId,
    initialRuns,
    fallbackStyle: normalizeRun({ text: "" }, ln),
    initialBgColor: ln.bgColor,
    showBg: true,
    minWidthPx: Math.max(120, ln.w * zoom + 32),
    heightPx: Math.max(18, ln.h * zoom + 2),
    zoom,
    deleteLabel: t("edit.deleteLine"),
    onCommit: commit,
    onCancel: () => closeActiveInlineEditor(),
    onMoveState: posState,
    wrap,
    pageModel
  });

  interactLayer.appendChild(wrap);

  _activeInlineEditor = {
    pageId: pageModel.id,
    onDeleteKey: () => commit([], ln.bgColor),
    onStyleChange: (prop, val) => rich.applyExternalStyle(prop, val),
    cleanup: () => {
      wrap.remove();
      if (_pendingCaretStyle?.id === ln.lineId) _pendingCaretStyle = null;
      if (workspace.selectedItem?.kind === "hit") workspace.selectedItem = null;
    }
  };
  setTimeout(() => rich.focusSelectAll(), 0);
}

function openWordInlineEditor(interactLayer, editsLayer, pageModel, ln, wd, rect, baseCanvas, zoom) {
  closeActiveInlineEditor();
  discardEmptyAddedBoxes({ syncUI: false });
  ensureRichSelectionListener();
  const sampled = sampleRegionColors(baseCanvas, 1.5, rect);
  const wordStyle = { ...ln, bgColor: sampled.bgColor, color: sampled.color };
  workspace.activePageId = pageModel.id;
  const hitKey = `${ln.lineId}:w:${wd.wordIdx}`;
  workspace.selectedItem = { kind: "hit", pageId: pageModel.id, id: hitKey, targetType: "word" };
  syncToolbarToStyle(wordStyle);

  const posState = { x: wd.x, y: wd.y, baselineY: ln.baselineY, moved: false };
  const wrap = document.createElement("div");
  wrap.className = "inline-pdf-editor";
  wrap.dataset.patchKey = hitKey;
  wrap.style.left = `${wd.x * zoom}px`;
  wrap.style.top = `${wd.y * zoom}px`;

  const initialRuns = wd.runs && wd.runs.length
    ? wd.runs
    : [normalizeRun({ text: wd.text }, wordStyle)];

  const commit = (newRuns, newBg) => {
    const cleanedRuns = mergeAdjacentRuns(newRuns, wordStyle);
    const newWordText = getRunsPlainText(cleanedRuns);
    const singleSame = cleanedRuns.length === 1 && runsEqualStyle(cleanedRuns[0], normalizeRun({ text: wd.text }, wordStyle));
    if (!posState.moved && newWordText === wd.text && !wd.patchId && singleSame && newBg === wordStyle.bgColor) {
      closeActiveInlineEditor();
      return;
    }
    const base = cleanedRuns[0] || normalizeRun({ text: "" }, wordStyle);
    const mCtx = getMeasureCtx();
    let neededW = 0;
    for (const r of cleanedRuns) {
      mCtx.font = buildCssFont(r.fontFamily, r.fontSize, r.bold, r.italic);
      neededW += mCtx.measureText(r.text).width;
    }
    const nextWd = ln.words.find(w => w.wordIdx > wd.wordIdx);
    const availW = nextWd ? (nextWd.x - wd.x - 2) : Infinity;

    if (!posState.moved && (ln.isPatchedLine || (newWordText && neededW > Math.max(wd.w + 4, availW)))) {
      const rebuiltLineRuns = [];
      ln.words.forEach((w, idx) => {
        if (idx > 0) rebuiltLineRuns.push(normalizeRun({ text: " " }, ln));
        if (w.wordIdx === wd.wordIdx) {
          rebuiltLineRuns.push(...cleanedRuns);
        } else if (w.runs && w.runs.length) {
          rebuiltLineRuns.push(...w.runs);
        } else {
          rebuiltLineRuns.push(normalizeRun({ text: w.text }, ln));
        }
      });
      const mergedLine = mergeAdjacentRuns(rebuiltLineRuns, ln);
      applyOrUpdatePatch(pageModel, "line", ln.lineId, {
        originalText: ln.text,
        newText: getRunsPlainText(mergedLine),
        runs: mergedLine,
        maskRect: ln.maskRect,
        baselineY: ln.baselineY,
        x: ln.x,
        fontSize: base.fontSize,
        fontFamily: base.fontFamily,
        bold: base.bold,
        italic: base.italic,
        color: base.color,
        bgColor: newBg
      });
    } else {
      applyOrUpdatePatch(pageModel, "word", hitKey, {
        originalText: wd.text,
        newText: newWordText,
        runs: cleanedRuns,
        maskRect: rect,
        baselineY: posState.baselineY,
        x: posState.x,
        fontSize: base.fontSize,
        fontFamily: base.fontFamily,
        bold: base.bold,
        italic: base.italic,
        color: base.color,
        bgColor: newBg
      });
    }

    closeActiveInlineEditor();
    workspace.selectedItem = null;
    refreshDocumentPageOverlays(pageModel);
    updateHistoryButtons();
    refreshWorkspaceMeta();
  };

  const rich = buildRichInlineEditor({
    patchKey: hitKey,
    initialRuns,
    fallbackStyle: normalizeRun({ text: "" }, wordStyle),
    initialBgColor: wordStyle.bgColor,
    showBg: true,
    minWidthPx: Math.max(68, wd.w * zoom + 20),
    heightPx: Math.max(18, wd.h * zoom + 2),
    zoom,
    deleteLabel: t("edit.deleteWord"),
    onCommit: commit,
    onCancel: () => closeActiveInlineEditor(),
    onMoveState: posState,
    wrap,
    pageModel
  });

  interactLayer.appendChild(wrap);

  _activeInlineEditor = {
    pageId: pageModel.id,
    onDeleteKey: () => commit([], wordStyle.bgColor),
    onStyleChange: (prop, val) => rich.applyExternalStyle(prop, val),
    cleanup: () => {
      wrap.remove();
      if (_pendingCaretStyle?.id === hitKey) _pendingCaretStyle = null;
      if (workspace.selectedItem?.kind === "hit") workspace.selectedItem = null;
    }
  };
  setTimeout(() => rich.focusSelectAll(), 0);
}

function openCharRangeInlineEditor(interactLayer, editsLayer, pageModel, ln, startIdx, endIdx, baseCanvas, zoom) {
  closeActiveInlineEditor();
  discardEmptyAddedBoxes({ syncUI: false });
  ensureRichSelectionListener();
  const sliceChars = ln.chars.filter(c => c.index >= startIdx && c.index <= endIdx);
  if (!sliceChars.length) return;

  const first = sliceChars[0];
  const last = sliceChars[sliceChars.length - 1];
  const origSlice = sliceChars.map(c => c.char).join("");
  const rect = {
    x: first.x,
    y: Math.max(0, Math.min(...sliceChars.map(c => c.y)) - 0.5),
    w: Math.max(2, (last.x + last.w) - first.x),
    h: Math.max(...sliceChars.map(c => c.h)) + 1
  };
  const sampled = sampleRegionColors(baseCanvas, 1.5, rect);
  const charStyle = { ...ln, bgColor: sampled.bgColor, color: sampled.color };

  workspace.activePageId = pageModel.id;
  const hitKey = `${ln.lineId}:c:${startIdx}-${endIdx}`;
  workspace.selectedItem = { kind: "hit", pageId: pageModel.id, id: hitKey, targetType: "char" };
  syncToolbarToStyle(charStyle);

  const posState = { x: rect.x, y: rect.y, baselineY: ln.baselineY, moved: false };
  const wrap = document.createElement("div");
  wrap.className = "inline-pdf-editor";
  wrap.dataset.patchKey = hitKey;
  wrap.style.left = `${rect.x * zoom}px`;
  wrap.style.top = `${rect.y * zoom}px`;

  const commit = (newRuns, newBg) => {
    const cleanedRuns = mergeAdjacentRuns(newRuns, charStyle);
    const newText = getRunsPlainText(cleanedRuns);
    const singleSame = cleanedRuns.length === 1 && runsEqualStyle(cleanedRuns[0], normalizeRun({ text: origSlice }, charStyle));
    if (!posState.moved && newText === origSlice && singleSame && newBg === charStyle.bgColor) {
      closeActiveInlineEditor();
      return;
    }
    const base = cleanedRuns[0] || normalizeRun({ text: "" }, charStyle);
    const mCtx = getMeasureCtx();
    let newW = 0;
    for (const r of cleanedRuns) {
      mCtx.font = buildCssFont(r.fontFamily, r.fontSize, r.bold, r.italic);
      newW += mCtx.measureText(r.text).width;
    }

    if (!posState.moved && (ln.isPatchedLine || (newText.length > 0 && newW > rect.w + 2))) {
      const before = ln.chars.filter(c => c.index < startIdx).map(c => c.char).join("");
      const after = ln.chars.filter(c => c.index > endIdx).map(c => c.char).join("");
      const mergedLine = mergeAdjacentRuns([
        ...(before ? [normalizeRun({ text: before }, ln)] : []),
        ...cleanedRuns,
        ...(after ? [normalizeRun({ text: after }, ln)] : [])
      ], ln);
      applyOrUpdatePatch(pageModel, "line", ln.lineId, {
        originalText: ln.text,
        newText: getRunsPlainText(mergedLine),
        runs: mergedLine,
        maskRect: ln.maskRect,
        baselineY: ln.baselineY,
        x: ln.x,
        fontSize: base.fontSize,
        fontFamily: base.fontFamily,
        bold: base.bold,
        italic: base.italic,
        color: base.color,
        bgColor: newBg
      });
    } else {
      applyOrUpdatePatch(pageModel, "char", hitKey, {
        originalText: origSlice,
        newText,
        runs: cleanedRuns,
        maskRect: rect,
        baselineY: posState.baselineY,
        x: posState.x,
        fontSize: base.fontSize,
        fontFamily: base.fontFamily,
        bold: base.bold,
        italic: base.italic,
        color: base.color,
        bgColor: newBg
      });
    }

    closeActiveInlineEditor();
    workspace.selectedItem = null;
    refreshDocumentPageOverlays(pageModel);
    updateHistoryButtons();
    refreshWorkspaceMeta();
  };

  const rich = buildRichInlineEditor({
    patchKey: hitKey,
    initialRuns: [normalizeRun({ text: origSlice }, charStyle)],
    fallbackStyle: normalizeRun({ text: "" }, charStyle),
    initialBgColor: charStyle.bgColor,
    showBg: true,
    minWidthPx: Math.max(46, rect.w * zoom + 16),
    heightPx: Math.max(18, rect.h * zoom + 2),
    zoom,
    deleteLabel: sliceChars.length > 1 ? t("edit.deleteLetters") : t("edit.deleteLetter"),
    onCommit: commit,
    onCancel: () => closeActiveInlineEditor(),
    onMoveState: posState,
    wrap,
    pageModel
  });

  interactLayer.appendChild(wrap);

  _activeInlineEditor = {
    pageId: pageModel.id,
    onDeleteKey: () => commit([], charStyle.bgColor),
    onStyleChange: (prop, val) => rich.applyExternalStyle(prop, val),
    cleanup: () => {
      wrap.remove();
      if (_pendingCaretStyle?.id === hitKey) _pendingCaretStyle = null;
      interactLayer.querySelectorAll(".char-hit.selected-hit").forEach(el => el.classList.remove("selected-hit"));
      if (workspace.selectedItem?.kind === "hit") workspace.selectedItem = null;
    }
  };
  setTimeout(() => rich.focusSelectAll(), 0);
}

/* =========================================================
   Added Draggable & Resizable Rich-Text Boxes + Floating Mini-Toolbar
   ========================================================= */
function createNewAddedBox(pageModel, xPt, yPt, interactLayer, editsLayer, zoom) {
  ensurePageModel(pageModel);
  discardEmptyAddedBoxes({ syncUI: false });
  const preSnap = captureSnapshot();
  const st = workspace.style;
  const box = {
    id: nextId("box"),
    x: xPt,
    y: yPt,
    width: Math.min(200, Math.max(96, pageModel.widthPt - xPt - 12)),
    height: Math.max(28, Math.round(st.fontSize * 1.6) + 10),
    text: "",
    runs: [],
    fontSize: st.fontSize,
    fontFamily: st.fontFamily,
    bold: st.bold,
    italic: st.italic,
    color: workspace.activeColor || st.color || "#111827",
    displayMode: "text",
    letterSpacing: 0
  };
  pageModel.textEdits.addedBoxes.push(box);
  _registerPendingEmptyBox(pageModel.id, box.id, preSnap);
  workspace.activePageId = pageModel.id;
  workspace.selectedItem = { kind: "addedBox", pageId: pageModel.id, id: box.id };

  const boxEl = buildInteractiveAddedBox(box, pageModel, editsLayer, zoom);
  interactLayer.appendChild(boxEl);
  refreshSelectionUI();
  updateHistoryButtons();
  refreshWorkspaceMeta();

  const content = boxEl.querySelector(".added-box-content");
  if (content) {
    try { content.focus({ preventScroll: true }); } catch { content.focus(); }
    setContentEditableSelectionOffsets(content, 0, 0);
    _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, start: 0, end: 0, collapsed: true };
  }
}

function buildTextMiniToolbar(box, pageModel, boxEl, zoom) {
  const bar = document.createElement("div");
  bar.className = "text-mini-toolbar" + (box.y * zoom < 58 ? " flip-below" : "");
  const curMode = box.displayMode || "text";
  const curSpacing = Number(box.letterSpacing || 0);
  const runs = getBoxRuns(box);
  const initSummary = getSelectionRunSummary(runs, 0, getRunsPlainText(runs).length, box);

  bar.innerHTML = `
    <button type="button" class="tmt-btn" data-act="sz-dn" title="${esc(t("edit.decreaseSize"))}">A<sup style="font-size:9px">-</sup></button>
    <span class="tmt-size-badge" data-act="sz-badge">${initSummary.mixedSize ? esc(t("edit.mixLabel")) : Math.round(initSummary.fontSize)}</span>
    <button type="button" class="tmt-btn" data-act="sz-up" title="${esc(t("edit.increaseSize"))}">A<sup style="font-size:9px">+</sup></button>
    <span class="tmt-sep"></span>
    <select class="tmt-select" data-act="font" title="${esc(t("edit.fontFamilyTitle"))}">
      <option value="Helvetica" ${initSummary.fontFamily === "Helvetica" ? "selected" : ""}>Helvetica</option>
      <option value="Times" ${initSummary.fontFamily === "Times" ? "selected" : ""}>Times</option>
      <option value="Courier" ${initSummary.fontFamily === "Courier" ? "selected" : ""}>Courier</option>
    </select>
    <button type="button" class="tmt-btn ${initSummary.bold ? "active" : ""}" data-act="bold" title="${esc(t("edit.boldTitle"))}"><b>B</b></button>
    <button type="button" class="tmt-btn ${initSummary.italic ? "active" : ""}" data-act="italic" title="${esc(t("edit.italicTitle"))}"><i>I</i></button>
    <label class="tmt-color-dot" title="${esc(t("edit.textBoxColorTitle"))}" style="background:${initSummary.color || "#111827"}">
      <input type="color" data-act="color" value="${initSummary.color || "#111827"}">
    </label>
    <span class="tmt-sep"></span>
    <div style="position:relative">
      <button type="button" class="tmt-btn ${curSpacing > 0 ? "active" : ""}" data-act="spacing-btn" title="${esc(t("edit.letterSpacingTitle"))}">VA↔</button>
      <div class="tmt-popover hide" data-pop="spacing">
        <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:700">
          <span>${esc(t("edit.letterSpacing"))}</span>
          <span data-sp-lbl>${curSpacing} pt</span>
        </div>
        <input type="range" min="0" max="28" step="0.5" value="${curSpacing}" data-act="spacing-range" style="width:100%;accent-color:var(--blue)">
      </div>
    </div>
    <div style="position:relative">
      <button type="button" class="tmt-btn ${curMode !== "text" ? "active" : ""}" data-act="switch-btn" title="${esc(t("edit.switchModeTitle"))}">
        ${iconSvg("repeat", 13)}
      </button>
      <div class="tmt-popover hide" data-pop="switch" style="min-width:140px;padding:4px">
        <button type="button" class="popover-item ${curMode === "text" ? "active" : ""}" data-mode="text"><span style="width:16px;font-weight:700">Aa</span> ${esc(t("edit.modeStandardText"))}</button>
        <button type="button" class="popover-item ${curMode === "check" ? "active" : ""}" data-mode="check"><span style="width:16px;font-weight:700">✓</span> ${esc(t("edit.modeCheckmark"))}</button>
        <button type="button" class="popover-item ${curMode === "cross" ? "active" : ""}" data-mode="cross"><span style="width:16px;font-weight:700">✕</span> ${esc(t("edit.modeCross"))}</button>
        <button type="button" class="popover-item ${curMode === "comb" ? "active" : ""}" data-mode="comb"><span style="width:16px;font-weight:700">▦</span> ${esc(t("edit.modeComb"))}</button>
      </div>
    </div>
    <span class="tmt-sep"></span>
    <button type="button" class="tmt-btn danger" data-act="delete" title="${esc(t("edit.deleteTextBoxTitle"))}">${iconSvg("trash-2", 13)}</button>
  `;

  const spPop = bar.querySelector("[data-pop='spacing']");
  const swPop = bar.querySelector("[data-pop='switch']");

  const syncMiniToolbarIndicators = () => {
    const content = boxEl.querySelector(".added-box-content");
    const boxRuns = getBoxRuns(box);
    if (!content) {
      // Symbol or comb mode
      const sum = getSelectionRunSummary(boxRuns, 0, getRunsPlainText(boxRuns).length, box);
      bar.querySelector("[data-act='font']").value = sum.fontFamily;
      bar.querySelector("[data-act='sz-badge']").textContent = sum.mixedSize ? t("edit.mixLabel") : String(Math.round(sum.fontSize));
      bar.querySelector("[data-act='bold']").classList.toggle("active", sum.bold);
      bar.querySelector("[data-act='italic']").classList.toggle("active", sum.italic);
      bar.querySelector("[data-act='color']").value = sum.color;
      bar.querySelector(".tmt-color-dot").style.background = sum.color;
      return;
    }

    const off = getContentEditableSelectionOffsets(content);
    let s = 0, e = getRunsPlainText(boxRuns).length;
    if (off.inside) {
      s = off.start;
      e = off.end;
      _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, start: s, end: e, collapsed: off.collapsed };
    } else if (_richSelectionState?.targetType === "addedBox" && _richSelectionState.id === box.id) {
      s = _richSelectionState.start;
      e = _richSelectionState.end;
    }

    let sum;
    if (_pendingCaretStyle && _pendingCaretStyle.id === box.id && s === e && _pendingCaretStyle.offset === s) {
      sum = { ..._pendingCaretStyle.style, mixedSize: false, mixedFont: false, mixedColor: false };
    } else {
      sum = getSelectionRunSummary(boxRuns, s, e, box);
    }

    bar.querySelector("[data-act='font']").value = sum.fontFamily;
    bar.querySelector("[data-act='sz-badge']").textContent = sum.mixedSize ? t("edit.mixLabel") : String(Math.round(sum.fontSize));
    bar.querySelector("[data-act='bold']").classList.toggle("active", sum.bold);
    bar.querySelector("[data-act='italic']").classList.toggle("active", sum.italic);
    bar.querySelector("[data-act='color']").value = sum.color;
    bar.querySelector(".tmt-color-dot").style.background = sum.color;
    syncToolbarToStyle(sum);
  };
  boxEl._syncMiniToolbar = syncMiniToolbarIndicators;

  const applyRichActionToBox = (action, historyKey, restoreSelection = true) => {
    const mode = box.displayMode || "text";
    if (mode === "check" || mode === "cross") {
      if (action.type === "set" && action.props.color) {
        pushHistory(historyKey);
        box.color = action.props.color;
        const sym = boxEl.querySelector(".added-box-symbol");
        if (sym) sym.innerHTML = renderStampSymbolSvg(mode, box.color);
        bar.querySelector(".tmt-color-dot").style.background = box.color;
        updateHistoryButtons();
      }
      return;
    }

    if (mode === "comb") {
      const boxRuns = getBoxRuns(box);
      const len = getRunsPlainText(boxRuns).length;
      if (len > 0) {
        pushHistory(historyKey);
        const next = applyStyleToRunRange(boxRuns, 0, len, action, box);
        syncBoxRunsMetadata(box, next);
      } else {
        const next = applyStyleToRunRange([normalizeRun({ text: " " }, box)], 0, 1, action, box);
        if (next[0]) Object.assign(box, { ...next[0], text: "", runs: [] });
      }
      updateHistoryButtons();
      refreshDocumentPageOverlays(pageModel);
      return;
    }

    const content = boxEl.querySelector(".added-box-content");
    if (!content) return;
    const live = getContentEditableSelectionOffsets(content);
    let s, e;
    if (live.inside) {
      s = live.start;
      e = live.end;
      _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, start: s, end: e, collapsed: live.collapsed };
    } else if (_richSelectionState?.targetType === "addedBox" && _richSelectionState.id === box.id) {
      s = _richSelectionState.start;
      e = _richSelectionState.end;
    } else {
      const total = getRunsPlainText(getBoxRuns(box)).length;
      s = 0;
      e = total;
    }

    const boxRuns = getBoxRuns(box);
    const totalLen = getRunsPlainText(boxRuns).length;

    if (s < e) {
      pushHistory(historyKey);
      const nextRuns = applyStyleToRunRange(boxRuns, s, e, action, box);
      syncBoxRunsMetadata(box, nextRuns);
      renderRunsIntoRichElement(content, nextRuns, box, zoom);
      _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, start: s, end: e, collapsed: false };
      if (restoreSelection) setContentEditableSelectionOffsets(content, s, e);

      const measuredH = Math.ceil(content.scrollHeight / zoom) + 8;
      if (measuredH > box.height) {
        box.height = clamp(measuredH, 24, pageModel.heightPt - box.y);
        boxEl.style.minHeight = `${box.height * zoom}px`;
      }
      updateHistoryButtons();
      refreshWorkspaceMeta();
    } else {
      // Collapsed caret (or empty box): set typing style for next characters!
      const base = (_pendingCaretStyle && _pendingCaretStyle.id === box.id && _pendingCaretStyle.offset === s)
        ? _pendingCaretStyle.style
        : getSelectionRunSummary(boxRuns, s, s, box);
      const next = { ...base };
      if (action.type === "toggleBold") next.bold = !base.bold;
      else if (action.type === "toggleItalic") next.italic = !base.italic;
      else if (action.type === "stepSize") next.fontSize = clamp(base.fontSize + action.delta, 6, 96);
      else if (action.type === "set") Object.assign(next, action.props);

      if (totalLen === 0) {
        box.bold = next.bold;
        box.italic = next.italic;
        box.fontFamily = next.fontFamily;
        box.fontSize = next.fontSize;
        box.color = next.color;
        content.style.font = buildCssFont(box.fontFamily, (box.fontSize || 14) * zoom, box.bold, box.italic);
        content.style.color = box.color || "#111827";
        const minH = Math.max(28, Math.round((box.fontSize || 14) * 1.6) + 10);
        if (box.height < minH) {
          box.height = clamp(minH, 24, pageModel.heightPt - box.y);
          boxEl.style.minHeight = `${box.height * zoom}px`;
        }
      }
      _pendingCaretStyle = { id: box.id, offset: s, style: normalizeRun({ ...next, text: "" }, box) };
      if (restoreSelection) {
        try { content.focus({ preventScroll: true }); } catch { content.focus(); }
        setContentEditableSelectionOffsets(content, s, s);
      }
    }
    syncMiniToolbarIndicators();
  };
  boxEl._applyRichAction = applyRichActionToBox;

  bar.addEventListener("mousedown", e => {
    e.stopPropagation();
    const content = boxEl.querySelector(".added-box-content");
    if (content) {
      const off = getContentEditableSelectionOffsets(content);
      if (off.inside) {
        _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, ...off };
      }
    }
    // Keep selection intact when clicking toolbar buttons; allow native interaction on select/color/range
    if (!e.target.closest("select, input")) {
      e.preventDefault();
    }
  });

  bar.addEventListener("click", e => {
    e.stopPropagation();
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === "sz-dn") {
      applyRichActionToBox({ type: "stepSize", delta: -2 }, "rich_sz_" + box.id, true);
    } else if (act === "sz-up") {
      applyRichActionToBox({ type: "stepSize", delta: 2 }, "rich_sz_" + box.id, true);
    } else if (act === "bold") {
      applyRichActionToBox({ type: "toggleBold" }, null, true);
    } else if (act === "italic") {
      applyRichActionToBox({ type: "toggleItalic" }, null, true);
    } else if (act === "spacing-btn") {
      swPop.classList.add("hide");
      spPop.classList.toggle("hide");
    } else if (act === "switch-btn") {
      spPop.classList.add("hide");
      swPop.classList.toggle("hide");
    } else if (act === "delete") {
      workspace.selectedItem = { kind: "addedBox", pageId: pageModel.id, id: box.id };
      requestDeleteSelectedElement();
    }
  });

  bar.querySelector("[data-act='font']").onchange = e => {
    applyRichActionToBox({ type: "set", props: { fontFamily: e.target.value } }, null, true);
  };

  bar.querySelector("[data-act='color']").oninput = e => {
    applyRichActionToBox({ type: "set", props: { color: e.target.value } }, "rich_col_" + box.id, false);
  };

  bar.querySelector("[data-act='color']").onchange = e => {
    const content = boxEl.querySelector(".added-box-content");
    const off = content ? getContentEditableSelectionOffsets(content) : { inside: false };
    const s = off.inside ? off.start : (_richSelectionState?.id === box.id ? _richSelectionState.start : 0);
    const en = off.inside ? off.end : (_richSelectionState?.id === box.id ? _richSelectionState.end : 0);
    const curSum = getSelectionRunSummary(getBoxRuns(box), s, en, box);
    if (curSum.color.toLowerCase() !== e.target.value.toLowerCase() || curSum.mixedColor) {
      applyRichActionToBox({ type: "set", props: { color: e.target.value } }, "rich_col_" + box.id, true);
    } else if (content) {
      try { content.focus({ preventScroll: true }); } catch { content.focus(); }
      setContentEditableSelectionOffsets(content, s, en);
    }
  };

  bar.querySelector("[data-act='spacing-range']").oninput = e => {
    if (!_isAddedBoxModelEmpty(box)) pushHistory("sp_" + box.id);
    box.letterSpacing = Number(e.target.value) || 0;
    bar.querySelector("[data-sp-lbl]").textContent = `${box.letterSpacing} pt`;
    bar.querySelector("[data-act='spacing-btn']").classList.toggle("active", box.letterSpacing > 0);
    const content = boxEl.querySelector(".added-box-content");
    if (content) content.style.letterSpacing = box.letterSpacing ? `${box.letterSpacing * zoom}px` : "";
    if (box.displayMode === "comb") refreshDocumentPageOverlays(pageModel);
    updateHistoryButtons();
  };

  swPop.querySelectorAll("[data-mode]").forEach(mBtn => {
    mBtn.onclick = () => {
      const nextMode = mBtn.dataset.mode;
      if (nextMode === "check" || nextMode === "cross") {
        _commitPendingEmptyBoxHistory(box.id);
      } else if (!_isAddedBoxModelEmpty(box)) {
        pushHistory();
      }
      box.displayMode = nextMode;
      if ((nextMode === "check" || nextMode === "cross") && box.width > 48) {
        box.width = 24;
        box.height = 24;
      } else if (nextMode === "text" && box.width < 60) {
        box.width = 140;
        box.height = 28;
      } else if (nextMode === "comb") {
        if (!box.letterSpacing) box.letterSpacing = 8;
        if (box.width < 120) box.width = 180;
      }
      updateHistoryButtons();
      refreshDocumentPageOverlays(pageModel);
    };
  });

  return bar;
}

function buildInteractiveAddedBox(box, pageModel, editsLayer, zoom) {
  const el = document.createElement("div");
  const isSelected = workspace.selectedItem?.kind === "addedBox" && workspace.selectedItem.id === box.id;
  const isCleanIdle = workspace.activeTool === "hand" && !isSelected;
  el.className = "added-text-box interactive" + (isSelected ? " selected" : "") + (isCleanIdle ? " clean-idle" : "");
  el.dataset.boxId = box.id;
  el.style.left = `${box.x * zoom}px`;
  el.style.top = `${box.y * zoom}px`;
  el.style.width = `${box.width * zoom}px`;
  el.style.minHeight = `${box.height * zoom}px`;
  el.style.padding = `${4 * zoom}px`;
  el.style.pointerEvents = "auto";

  const handle = document.createElement("div");
  handle.className = "added-box-drag-handle";
  handle.innerHTML = `${iconSvg("move", 10)} <span>${esc(t("edit.move"))}</span>`;
  el.appendChild(handle);

  const mode = box.displayMode || "text";
  let contentEl = null;

  if (mode === "check" || mode === "cross") {
    const sym = document.createElement("div");
    sym.className = "added-box-symbol";
    sym.innerHTML = renderStampSymbolSvg(mode, box.color || "#111827");
    el.appendChild(sym);
  } else if (mode === "comb") {
    const combWrap = document.createElement("div");
    combWrap.className = "added-box-comb";
    const styledChars = getCombStyledChars(box);
    const fs = (box.fontSize || 14) * zoom;
    const step = ((box.fontSize || 14) * 0.72 + (box.letterSpacing || 6)) * zoom;
    const cellCount = Math.max(styledChars.length + 1, Math.floor((box.width * zoom - 8) / Math.max(10, step)));
    const grid = document.createElement("div");
    grid.style.display = "flex";
    grid.style.pointerEvents = "none";
    for (let i = 0; i < cellCount; i++) {
      const sc = styledChars[i];
      const cell = document.createElement("span");
      cell.style.display = "inline-flex";
      cell.style.alignItems = "center";
      cell.style.justifyContent = "center";
      cell.style.width = `${step}px`;
      cell.style.height = `${Math.max(16, fs * 1.25)}px`;
      cell.style.border = "1px solid rgba(37, 99, 235, 0.35)";
      cell.style.marginRight = "-1px";
      if (sc) {
        cell.style.font = buildCssFont(sc.fontFamily, (sc.fontSize || 14) * zoom, sc.bold, sc.italic);
        cell.style.color = sc.color || "#111827";
        cell.textContent = sc.char;
      }
      grid.appendChild(cell);
    }
    const combInp = document.createElement("input");
    combInp.type = "text";
    combInp.dir = "auto";
    combInp.className = "comb-input-hidden";
    combInp.value = box.text || "";
    combInp.style.position = "absolute";
    combInp.style.inset = "0";
    combInp.style.opacity = "0.02";
    combInp.addEventListener("input", () => {
      const newVal = combInp.value;
      if (newVal.replace(/[\s\u200B-\u200D\uFEFF]+/g, "").length > 0) {
        _commitPendingEmptyBoxHistory(box.id, "box_type_" + box.id);
      } else if (!_pendingEmptyBox || _pendingEmptyBox.boxId !== box.id) {
        pushHistory("box_type_" + box.id);
      }
      const oldRuns = getBoxRuns(box);
      const tailStyle = oldRuns[oldRuns.length - 1] || box;
      const nextRuns = [];
      let pos = 0;
      for (const r of oldRuns) {
        if (pos >= newVal.length) break;
        const take = Math.min(r.text.length, newVal.length - pos);
        nextRuns.push({ ...r, text: newVal.slice(pos, pos + take) });
        pos += take;
      }
      if (pos < newVal.length) {
        nextRuns.push(normalizeRun({ text: newVal.slice(pos) }, tailStyle));
      }
      syncBoxRunsMetadata(box, nextRuns);
      const scArr = getCombStyledChars(box);
      const spans = grid.querySelectorAll("span");
      spans.forEach((sp, i) => {
        const sc = scArr[i];
        sp.textContent = sc ? sc.char : "";
        if (sc) {
          sp.style.font = buildCssFont(sc.fontFamily, (sc.fontSize || 14) * zoom, sc.bold, sc.italic);
          sp.style.color = sc.color || "#111827";
        }
      });
      updateHistoryButtons();
    });
    combInp.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        if (isTextBoxEmpty(el)) {
          discardEmptyAddedBoxes({ syncUI: true });
        } else {
          combInp.blur();
        }
      }
    });
    combWrap.appendChild(grid);
    combWrap.appendChild(combInp);
    el.appendChild(combWrap);
    contentEl = combInp;
  } else {
    const content = document.createElement("div");
    content.className = "added-box-content";
    content.contentEditable = "true";
    content.dir = "auto";
    content.spellcheck = false;
    content.setAttribute("data-placeholder", t("edit.typeTextPlaceholder"));
    content.style.font = buildCssFont(box.fontFamily, (box.fontSize || 14) * zoom, box.bold, box.italic);
    content.style.color = box.color || "#111827";
    if (box.letterSpacing) content.style.letterSpacing = `${box.letterSpacing * zoom}px`;

    renderRunsIntoRichElement(content, getBoxRuns(box), box, zoom);

    content._syncToolbar = () => {
      if (typeof el._syncMiniToolbar === "function") el._syncMiniToolbar();
    };

    // Handle Enter key cleanly as a "\n" run break (avoids browser <div>/<p> wrapping)
    content.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        if (isTextBoxEmpty(el)) {
          discardEmptyAddedBoxes({ syncUI: true });
        } else {
          content.blur();
        }
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const off = getContentEditableSelectionOffsets(content);
        const s = off.inside ? off.start : getRunsPlainText(getBoxRuns(box)).length;
        const en = off.inside ? off.end : s;
        const curStyle = (_pendingCaretStyle && _pendingCaretStyle.id === box.id && _pendingCaretStyle.offset === s)
          ? _pendingCaretStyle.style
          : getSelectionRunSummary(getBoxRuns(box), s, en, box);
        _commitPendingEmptyBoxHistory(box.id, "box_type_" + box.id);
        const nextRuns = spliceRunsAt(getBoxRuns(box), s, en, "\n", curStyle, box);
        syncBoxRunsMetadata(box, nextRuns);
        renderRunsIntoRichElement(content, nextRuns, box, zoom);
        const nextPos = s + 1;
        if (_pendingCaretStyle && _pendingCaretStyle.id === box.id) _pendingCaretStyle.offset = nextPos;
        _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, start: nextPos, end: nextPos, collapsed: true };
        setContentEditableSelectionOffsets(content, nextPos, nextPos);
        const measuredH = Math.ceil(content.scrollHeight / zoom) + 8;
        if (measuredH > box.height) {
          box.height = clamp(measuredH, 24, pageModel.heightPt - box.y);
          el.style.minHeight = `${box.height * zoom}px`;
        }
        updateHistoryButtons();
        refreshWorkspaceMeta();
        return;
      }
      // Keyboard shortcuts Ctrl+B / Ctrl+I inside rich-text box
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "b") {
          e.preventDefault();
          if (typeof el._applyRichAction === "function") el._applyRichAction({ type: "toggleBold" }, null, true);
        } else if (k === "i") {
          e.preventDefault();
          if (typeof el._applyRichAction === "function") el._applyRichAction({ type: "toggleItalic" }, null, true);
        }
      }
    });

    // Apply pending caret typing style on insertText
    content.addEventListener("beforeinput", e => {
      if (e.inputType === "insertText" && e.data && !e.isComposing && _pendingCaretStyle && _pendingCaretStyle.id === box.id) {
        e.preventDefault();
        const off = getContentEditableSelectionOffsets(content);
        const s = off.inside ? off.start : getRunsPlainText(getBoxRuns(box)).length;
        const en = off.inside ? off.end : s;
        if (e.data.replace(/[\s\u200B-\u200D\uFEFF]+/g, "").length > 0 || !_isAddedBoxModelEmpty(box)) {
          _commitPendingEmptyBoxHistory(box.id, "box_type_" + box.id);
        }
        const nextRuns = spliceRunsAt(getBoxRuns(box), s, en, e.data, _pendingCaretStyle.style, box);
        syncBoxRunsMetadata(box, nextRuns);
        renderRunsIntoRichElement(content, nextRuns, box, zoom);
        const nextPos = s + e.data.length;
        _pendingCaretStyle.offset = nextPos;
        _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, start: nextPos, end: nextPos, collapsed: true };
        setContentEditableSelectionOffsets(content, nextPos, nextPos);
        const measuredH = Math.ceil(content.scrollHeight / zoom) + 8;
        if (measuredH > box.height) {
          box.height = clamp(measuredH, 24, pageModel.heightPt - box.y);
          el.style.minHeight = `${box.height * zoom}px`;
        }
        updateHistoryButtons();
        refreshWorkspaceMeta();
        if (typeof el._syncMiniToolbar === "function") el._syncMiniToolbar();
      }
    });

    content.addEventListener("input", () => {
      const hasRawChars = (content.textContent || "").replace(/[\u200B-\u200D\uFEFF]+/g, "").length > 0;
      if (!hasRawChars && !content.querySelector("br[data-nl='1']") && isTextBoxEmpty(content)) {
        if (content.innerHTML !== "") content.innerHTML = "";
        box.runs = [];
        box.text = "";
        _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, start: 0, end: 0, collapsed: true };
        updateHistoryButtons();
        refreshWorkspaceMeta();
        if (typeof el._syncMiniToolbar === "function") el._syncMiniToolbar();
        return;
      }
      if (!isTextBoxEmpty(content) || !_pendingEmptyBox || _pendingEmptyBox.boxId !== box.id) {
        _commitPendingEmptyBoxHistory(box.id, "box_type_" + box.id);
      }
      const parsed = parseContentEditableToRuns(content, box);
      syncBoxRunsMetadata(box, parsed);
      const off = getContentEditableSelectionOffsets(content);
      if (off.inside) {
        _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, ...off };
      }
      const measuredH = Math.ceil(content.scrollHeight / zoom) + 8;
      if (measuredH > box.height) {
        box.height = clamp(measuredH, 24, pageModel.heightPt - box.y);
        el.style.minHeight = `${box.height * zoom}px`;
      }
      updateHistoryButtons();
      refreshWorkspaceMeta();
      if (typeof el._syncMiniToolbar === "function") el._syncMiniToolbar();
    });

    content.addEventListener("paste", e => {
      e.preventDefault();
      const raw = (e.clipboardData?.getData("text/plain") || "").replace(/\r/g, "");
      if (!raw) return;
      const off = getContentEditableSelectionOffsets(content);
      const s = off.inside ? off.start : getRunsPlainText(getBoxRuns(box)).length;
      const en = off.inside ? off.end : s;
      const st = (_pendingCaretStyle && _pendingCaretStyle.id === box.id)
        ? _pendingCaretStyle.style
        : getSelectionRunSummary(getBoxRuns(box), s, en, box);
      if (raw.replace(/[\s\u200B-\u200D\uFEFF]+/g, "").length > 0 || !_isAddedBoxModelEmpty(box)) {
        _commitPendingEmptyBoxHistory(box.id, "box_type_" + box.id);
      }
      const nextRuns = spliceRunsAt(getBoxRuns(box), s, en, raw, st, box);
      syncBoxRunsMetadata(box, nextRuns);
      renderRunsIntoRichElement(content, nextRuns, box, zoom);
      const nextPos = s + raw.length;
      _richSelectionState = { targetType: "addedBox", id: box.id, rootEl: content, start: nextPos, end: nextPos, collapsed: true };
      setContentEditableSelectionOffsets(content, nextPos, nextPos);
      const measuredH = Math.ceil(content.scrollHeight / zoom) + 8;
      if (measuredH > box.height) {
        box.height = clamp(measuredH, 24, pageModel.heightPt - box.y);
        el.style.minHeight = `${box.height * zoom}px`;
      }
      updateHistoryButtons();
      refreshWorkspaceMeta();
      if (typeof el._syncMiniToolbar === "function") el._syncMiniToolbar();
    });

    el.appendChild(content);
    contentEl = content;
  }

  ["nw", "n", "ne", "e", "se", "s", "sw", "w"].forEach(d => {
    const rh = document.createElement("div");
    rh.className = `resize-handle rh-${d}`;
    rh.dataset.dir = d;
    el.appendChild(rh);
  });

  if (isSelected) {
    el.appendChild(buildTextMiniToolbar(box, pageModel, el, zoom));
  }

  const selectThis = () => {
    if (workspace.selectedItem?.kind === "addedBox" && workspace.selectedItem.id === box.id) return;
    closeActiveInlineEditor();
    discardEmptyAddedBoxes({ excludeBoxId: box.id, syncUI: false });
    workspace.activePageId = pageModel.id;
    workspace.selectedItem = { kind: "addedBox", pageId: pageModel.id, id: box.id };
    syncToolbarToStyle(box);
    refreshDocumentPageOverlays(pageModel).then(() => {
      const boxDom = document.querySelector(`.added-text-box[data-box-id="${box.id}"] .added-box-content, .added-text-box[data-box-id="${box.id}"] .comb-input-hidden`);
      if (boxDom) boxDom.focus();
    });
  };

  el.addEventListener("mousedown", e => {
    if (e.target.closest(".text-mini-toolbar")) return;
    e.stopPropagation();
    selectThis();

    const rh = e.target.closest(".resize-handle");
    if (rh) {
      e.preventDefault();
      const dir = rh.dataset.dir;
      const sx = e.clientX, sy = e.clientY;
      const orig = { x: box.x, y: box.y, w: box.width, h: box.height };
      const preSnap = captureSnapshot();
      let changed = false;
      let draggedPx = false;

      const onMove = mv => {
        if (Math.abs(mv.clientX - sx) > 3 || Math.abs(mv.clientY - sy) > 3) draggedPx = true;
        const dx = (mv.clientX - sx) / zoom;
        const dy = (mv.clientY - sy) / zoom;
        changed = true;
        const minS = (mode === "check" || mode === "cross") ? 14 : 40;
        if (dir.includes("e")) box.width = clamp(orig.w + dx, minS, pageModel.widthPt - orig.x);
        if (dir.includes("s")) box.height = clamp(orig.h + dy, 16, pageModel.heightPt - orig.y);
        if (dir.includes("w")) {
          const nw = clamp(orig.w - dx, minS, orig.x + orig.w);
          box.x = clamp(orig.x + (orig.w - nw), 0, orig.x + orig.w - minS);
          box.width = nw;
        }
        if (dir.includes("n")) {
          const nh = clamp(orig.h - dy, 16, orig.y + orig.h);
          box.y = clamp(orig.y + (orig.h - nh), 0, orig.y + orig.h - 16);
          box.height = nh;
        }
        el.style.left = `${box.x * zoom}px`;
        el.style.top = `${box.y * zoom}px`;
        el.style.width = `${box.width * zoom}px`;
        el.style.minHeight = `${box.height * zoom}px`;
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (draggedPx) {
          _suppressNextInteractClick = true;
          setTimeout(() => { _suppressNextInteractClick = false; }, 0);
        }
        if (changed && (!_pendingEmptyBox || _pendingEmptyBox.boxId !== box.id)) {
          workspace.history.push(preSnap);
          workspace.future = [];
          updateHistoryButtons();
        }
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      return;
    }

    if (e.target === handle || handle.contains(e.target) || e.target === el || mode === "check" || mode === "cross") {
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY;
      const origX = box.x, origY = box.y;
      const preSnap = captureSnapshot();
      let moved = false;
      let draggedPx = false;

      const onMove = mv => {
        if (Math.abs(mv.clientX - sx) > 3 || Math.abs(mv.clientY - sy) > 3) draggedPx = true;
        const dx = (mv.clientX - sx) / zoom;
        const dy = (mv.clientY - sy) / zoom;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moved = true;
        box.x = clamp(origX + dx, 0, Math.max(0, pageModel.widthPt - box.width));
        box.y = clamp(origY + dy, 0, Math.max(0, pageModel.heightPt - box.height));
        el.style.left = `${box.x * zoom}px`;
        el.style.top = `${box.y * zoom}px`;
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (draggedPx) {
          _suppressNextInteractClick = true;
          setTimeout(() => { _suppressNextInteractClick = false; }, 0);
        }
        if (moved && (!_pendingEmptyBox || _pendingEmptyBox.boxId !== box.id)) {
          workspace.history.push(preSnap);
          workspace.future = [];
          updateHistoryButtons();
        }
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    }
  });

  if (contentEl) {
    contentEl.addEventListener("focus", () => {
      if (workspace.selectedItem?.id !== box.id) selectThis();
      else if (typeof el._syncMiniToolbar === "function") el._syncMiniToolbar();
    });
  }

  return el;
}

function getElementDeleteMeta(kind) {
  const keyMap = {
    addedBox:  { title: "confirm.deleteTextTitle",      msg: "confirm.deleteTextMsg",      toast: "toasts.textDeleted" },
    hit:       { title: "confirm.deleteTextTitle",      msg: "confirm.deleteTextMsg",      toast: "toasts.textDeleted" },
    image:     { title: "confirm.deleteImageTitle",     msg: "confirm.deleteImageMsg",     toast: "toasts.imageDeleted" },
    signature: { title: "confirm.deleteSignatureTitle", msg: "confirm.deleteSignatureMsg", toast: "toasts.signatureDeleted" },
    stamp:     { title: "confirm.deleteStampTitle",     msg: "confirm.deleteStampMsg",     toast: "toasts.stampDeleted" },
    redaction: { title: "confirm.deleteRedactionTitle", msg: "confirm.deleteRedactionMsg", toast: "toasts.redactionDeleted" },
    link:      { title: "confirm.deleteLinkTitle",      msg: "confirm.deleteLinkMsg",      toast: "toasts.linkDeleted" },
    comment:   { title: "confirm.deleteCommentTitle",   msg: "confirm.deleteCommentMsg",   toast: "toasts.commentDeleted" },
    ink:       { title: "confirm.deleteInkTitle",       msg: "confirm.deleteInkMsg",       toast: "toasts.inkDeleted" },
    markup:    { title: "confirm.deleteMarkupTitle",    msg: "confirm.deleteMarkupMsg",    toast: "toasts.markupDeleted" },
    formField: { title: "confirm.deleteFormFieldTitle", msg: "confirm.deleteFormFieldMsg", toast: "toasts.formFieldDeleted" }
  };
  const keys = keyMap[kind] || { title: "confirm.deleteElementTitle", msg: "confirm.deleteElementMsg", toast: "toasts.elementDeleted" };
  return {
    title: t(keys.title),
    msg: t(keys.msg),
    toast: t(keys.toast)
  };
}

async function requestConfirmDeleteInlineText(onConfirmed) {
  const meta = getElementDeleteMeta("hit");
  const confirmed = await showConfirmDialog({
    title: meta.title,
    message: meta.msg,
    confirmText: t("confirm.delete"),
    cancelText: t("confirm.cancel"),
    variant: "danger",
    icon: "trash-2"
  });
  if (!confirmed) return false;
  if (typeof onConfirmed === "function") onConfirmed();
  if (typeof showWorkspaceUndoToast === "function") showWorkspaceUndoToast(meta.toast);
  return true;
}

async function requestDeleteSelectedElement() {
  const sel = workspace.selectedItem;
  if (!sel) return false;

  if (sel.kind === "addedBox") {
    const page = getPageById(sel.pageId);
    const box = page?.textEdits?.addedBoxes?.find(b => b.id === sel.id);
    const boxEl = document.querySelector(`.added-text-box[data-box-id="${sel.id}"]`);
    if (box && (boxEl ? isTextBoxEmpty(boxEl) : _isAddedBoxModelEmpty(box))) {
      discardEmptyAddedBoxes({ syncUI: true });
      return true;
    }
  }

  const meta = getElementDeleteMeta(sel.kind);

  if (sel.kind === "hit" && _activeInlineEditor && typeof _activeInlineEditor.onDeleteKey === "function") {
    return requestConfirmDeleteInlineText(() => _activeInlineEditor.onDeleteKey());
  }

  const confirmed = await showConfirmDialog({
    title: meta.title,
    message: meta.msg,
    confirmText: t("confirm.delete"),
    cancelText: t("confirm.cancel"),
    variant: "danger",
    icon: "trash-2"
  });
  if (!confirmed) return false;

  workspace.selectedItem = sel;
  if (deleteSelectedTextElement()) {
    if (typeof showWorkspaceUndoToast === "function") showWorkspaceUndoToast(meta.toast);
    return true;
  }
  return false;
}

function deleteSelectedTextElement() {
  if (!workspace.selectedItem) return false;
  if (_activeInlineEditor && typeof _activeInlineEditor.onDeleteKey === "function" && workspace.selectedItem.kind === "hit") {
    _activeInlineEditor.onDeleteKey();
    return true;
  }
  if (workspace.selectedItem.kind === "addedBox") {
    const page = getPageById(workspace.selectedItem.pageId);
    if (!page || !page.textEdits) return false;
    const idx = page.textEdits.addedBoxes.findIndex(b => b.id === workspace.selectedItem.id);
    if (idx === -1) return false;
    pushHistory();
    page.textEdits.addedBoxes.splice(idx, 1);
    if (_pendingCaretStyle?.id === workspace.selectedItem.id) _pendingCaretStyle = null;
    workspace.selectedItem = null;
    refreshDocumentPageOverlays(page);
    refreshSelectionUI();
    updateHistoryButtons();
    refreshWorkspaceMeta();
    return true;
  }
  return deleteSelectedAnnotation();
}

function updateSelectedTextStyle(prop, value) {
  workspace.style[prop] = value;

  if (_activeInlineEditor && typeof _activeInlineEditor.onStyleChange === "function" && workspace.selectedItem?.kind === "hit") {
    _activeInlineEditor.onStyleChange(prop, value);
    return;
  }

  if (workspace.selectedItem?.kind === "addedBox") {
    const boxEl = document.querySelector(`.added-text-box[data-box-id="${workspace.selectedItem.id}"]`);
    if (boxEl && typeof boxEl._applyRichAction === "function") {
      boxEl._applyRichAction({ type: "set", props: { [prop]: value } }, "style_" + workspace.selectedItem.id + "_" + prop, false);
      return;
    }
    const page = getPageById(workspace.selectedItem.pageId);
    const box = page?.textEdits?.addedBoxes?.find(b => b.id === workspace.selectedItem.id);
    if (box) {
      const runs = getBoxRuns(box);
      const len = getRunsPlainText(runs).length;
      if (len > 0) {
        pushHistory("style_" + box.id + "_" + prop);
        syncBoxRunsMetadata(box, applyStyleToRunRange(runs, 0, len, { type: "set", props: { [prop]: value } }, box));
      } else {
        box[prop] = value;
      }
      refreshDocumentPageOverlays(page);
      updateHistoryButtons();
    }
  }
}

function refreshSelectionUI() {
  $$(".added-text-box.selected").forEach(el => el.classList.remove("selected"));
  $$(".added-text-box .text-mini-toolbar").forEach(tb => {
    const owner = tb.closest(".added-text-box");
    if (!owner || workspace.selectedItem?.kind !== "addedBox" || owner.dataset.boxId !== workspace.selectedItem.id) {
      tb.remove();
    }
  });
  if (workspace.selectedItem?.kind === "addedBox") {
    const el = document.querySelector(`.added-text-box[data-box-id="${workspace.selectedItem.id}"]`);
    if (el) el.classList.add("selected");
  }
}

async function refreshDocumentPageOverlays(pageModel) {
  const shell = document.querySelector(`.doc-page-shell[data-page-id="${pageModel.id}"]`);
  if (!shell) return;
  const pageIdx = Math.max(0, workspace.pages.findIndex(p => p.id === pageModel.id));
  const editsLayer = shell.querySelector(".page-edits-layer");
  const annotLayer = shell.querySelector(".page-annotations-layer");
  const wmLayer = shell.querySelector(".page-watermark-layer");
  const hfLayer = shell.querySelector(".page-hf-layer");
  const interactLayer = shell.querySelector(".page-interact-layer");

  if (editsLayer) renderPageEditsVisualLayer(editsLayer, pageModel, workspace.zoom);
  if (annotLayer) renderPageAnnotationsLayer(annotLayer, pageModel, workspace.zoom);
  if (wmLayer) renderPageWatermarkLayer(wmLayer, pageModel, pageIdx, workspace.pages.length, workspace.zoom);
  if (hfLayer) renderPageHeaderFooterLayer(hfLayer, pageModel, pageIdx, workspace.pages.length, workspace.zoom);
  if (interactLayer) await renderPageInteractiveLayer(interactLayer, editsLayer, pageModel, workspace.zoom);
  renderAnnotationToolSurface(shell, pageModel, workspace.zoom);
  await renderEsignOverlayForPage(shell, pageModel, workspace.zoom);
  renderCropOverlayForPage(shell, pageModel, workspace.zoom);
  renderAllSearchMatchOverlays();
  refreshSelectionUI();
}
