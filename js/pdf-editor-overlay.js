/* pdf-editor-overlay.js – Interactive PDF Text Editor (Add Text Boxes + Line/Word/Letter Edit & Delete) */

let _activeInlineEditor = null; // { pageId, cleanup }
let _charDragState = null;      // { pageId, lineId, startIdx, endIdx }

function closeActiveInlineEditor() {
  if (_activeInlineEditor && typeof _activeInlineEditor.cleanup === "function") {
    _activeInlineEditor.cleanup();
  }
  _activeInlineEditor = null;
}

/**
 * Compute current interactive lines/words/chars for a page by merging extracted PDF text
 * with any already-applied patches in pageModel.textEdits.patchedItems.
 */
function buildEffectiveLines(pageModel, extractedLines) {
  const patches = (pageModel.textEdits && pageModel.textEdits.patchedItems) || [];
  const mCtx = getMeasureCtx();
  const result = [];

  for (const ln of extractedLines) {
    const linePatch = patches.find(p => p.targetType === "line" && p.itemKey === ln.lineId);

    if (linePatch) {
      if (!linePatch.newText) continue; // Entire line was deleted

      // Rebuild words & chars dynamically for the patched line text
      mCtx.font = buildCssFont(linePatch.fontFamily, linePatch.fontSize, linePatch.bold, linePatch.italic);
      const chars = [];
      let curX = linePatch.x;
      const topY = linePatch.baselineY - linePatch.fontSize * 0.86;
      const h = linePatch.fontSize * 1.18;

      for (let i = 0; i < linePatch.newText.length; i++) {
        const ch = linePatch.newText[i];
        const cw = Math.max(2, mCtx.measureText(ch).width);
        chars.push({
          char: ch,
          index: i,
          x: curX,
          y: topY,
          w: cw,
          h,
          baselineY: linePatch.baselineY,
          fontSize: linePatch.fontSize
        });
        curX += cw;
      }

      const words = tokenizeCharsIntoWords(chars);
      const totalW = Math.max(8, curX - linePatch.x);
      result.push({
        ...ln,
        text: linePatch.newText,
        x: linePatch.x,
        y: topY,
        w: totalW,
        h,
        maskRect: {
          x: Math.min(ln.maskRect.x, linePatch.x - 1.5),
          y: Math.min(ln.maskRect.y, topY - 1),
          w: Math.max(ln.maskRect.w, totalW + 3),
          h: Math.max(ln.maskRect.h, h + 2)
        },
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

    // No line-level patch: check word/char patches on this line
    const deletedCharIndices = new Set();
    const charPatches = patches.filter(p => p.itemKey && p.itemKey.startsWith(ln.lineId + ":"));

    // Map char overrides / deletions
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
      if (wPatch && !wPatch.newText) continue; // deleted word

      // Also skip word if ALL its chars were deleted
      let anyLeft = false;
      for (let ci = wd.startIdx; ci <= wd.endIdx; ci++) {
        if (!deletedCharIndices.has(ci)) { anyLeft = true; break; }
      }
      if (!anyLeft) continue;

      activeWords.push({
        ...wd,
        text: wPatch ? wPatch.newText : wd.text,
        patchId: wPatch ? wPatch.id : null
      });
    }

    result.push({
      ...ln,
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
 * Render the visual masks, patched text, and added text boxes onto a page's edits layer.
 */
function renderPageEditsVisualLayer(editsLayer, pageModel, zoom) {
  editsLayer.innerHTML = "";
  const edits = pageModel.textEdits || { patchedItems: [], addedBoxes: [] };

  // 1. Patched existing PDF text (mask + replacement text)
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

    if (patch.newText) {
      const span = document.createElement("div");
      span.className = "pdf-patch-text";
      const fs = (patch.fontSize || 12) * zoom;
      const topY = (patch.baselineY - (patch.fontSize || 12) * 0.86) * zoom;
      span.style.left = `${patch.x * zoom}px`;
      span.style.top = `${topY}px`;
      span.style.font = buildCssFont(patch.fontFamily, fs, patch.bold, patch.italic);
      span.style.color = patch.color || "#111827";
      span.textContent = patch.newText;
      editsLayer.appendChild(span);
    }
  }

  // 2. Added text boxes (only non-interactive display here when NOT in edit-text mode)
  if (workspace.toolMode !== "edit-text") {
    for (const box of (edits.addedBoxes || [])) {
      const el = document.createElement("div");
      el.className = "added-text-box";
      el.style.left = `${box.x * zoom}px`;
      el.style.top = `${box.y * zoom}px`;
      el.style.width = `${box.width * zoom}px`;
      el.style.minHeight = `${box.height * zoom}px`;
      el.style.padding = `${4 * zoom}px`;
      const content = document.createElement("div");
      content.className = "added-box-content";
      content.style.font = buildCssFont(box.fontFamily, (box.fontSize || 14) * zoom, box.bold, box.italic);
      content.style.color = box.color || "#111827";
      content.textContent = box.text || "";
      el.appendChild(content);
      editsLayer.appendChild(el);
    }
  }
}

/**
 * Populate interactive hitboxes and draggable/resizable added text boxes for Edit Text mode.
 */
async function renderPageInteractiveLayer(interactLayer, editsLayer, pageModel, zoom) {
  const gen = String((Number(interactLayer.dataset.renderGen || 0)) + 1);
  interactLayer.dataset.renderGen = gen;

  if (workspace.toolMode !== "edit-text") {
    interactLayer.innerHTML = "";
    return;
  }

  const baseCanvas = await renderPageBaseCanvas(pageModel, 1.5);
  let effLines = [];
  if (workspace.textSubTool === "select" && pageModel.kind === "pdf") {
    const rawLines = await extractPageTextModel(pageModel);
    effLines = buildEffectiveLines(pageModel, rawLines);
  }

  // Abort if a newer render superseded this async pass
  if (interactLayer.dataset.renderGen !== gen) return;
  interactLayer.innerHTML = "";

  // 1. Existing PDF text hits (when in "select" sub-tool on PDF pages)
  if (workspace.textSubTool === "select" && pageModel.kind === "pdf") {
    for (const ln of effLines) {
      if (workspace.granularity === "line") {
        const hit = createHitElement(ln.maskRect, zoom, ln.text);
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
          hit.classList.add("char-hit");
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

  // 2. Interactive Added Text Boxes (always interactive in edit-text mode)
  const boxes = (pageModel.textEdits && pageModel.textEdits.addedBoxes) || [];
  for (const box of boxes) {
    const boxEl = buildInteractiveAddedBox(box, pageModel, editsLayer, zoom);
    interactLayer.appendChild(boxEl);
  }

  // 3. Clicking empty page area in "add" mode (or double-clicking empty area in "select" mode) creates a new text box
  interactLayer.onclick = e => {
    if (e.target !== interactLayer) return;
    closeActiveInlineEditor();
    if (workspace.textSubTool === "add") {
      const rect = interactLayer.getBoundingClientRect();
      const ptX = clamp((e.clientX - rect.left) / zoom, 4, Math.max(4, pageModel.widthPt - 120));
      const ptY = clamp((e.clientY - rect.top) / zoom, 4, Math.max(4, pageModel.heightPt - 32));
      createNewAddedBox(pageModel, ptX, ptY, interactLayer, editsLayer, zoom);
    } else {
      workspace.selectedItem = null;
      refreshSelectionUI();
    }
  };

  interactLayer.ondblclick = e => {
    if (e.target !== interactLayer) return;
    if (workspace.textSubTool === "select") {
      const rect = interactLayer.getBoundingClientRect();
      const ptX = clamp((e.clientX - rect.left) / zoom, 4, Math.max(4, pageModel.widthPt - 120));
      const ptY = clamp((e.clientY - rect.top) / zoom, 4, Math.max(4, pageModel.heightPt - 32));
      createNewAddedBox(pageModel, ptX, ptY, interactLayer, editsLayer, zoom);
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
  hit.title = label ? `Click to edit or delete: "${label}"` : "Edit text";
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
   Inline Editing & Deletion for Existing PDF Text
   ========================================================= */
function syncToolbarToStyle(st, showBg = false) {
  workspace.style.fontFamily = st.fontFamily || "Helvetica";
  workspace.style.fontSize = Math.round(st.fontSize || 14);
  workspace.style.bold = !!st.bold;
  workspace.style.italic = !!st.italic;
  workspace.style.color = st.color || "#111827";
  if (st.bgColor) workspace.style.bgColor = st.bgColor;

  $("#tt-font").value = workspace.style.fontFamily;
  $("#tt-size").value = workspace.style.fontSize;
  $("#tt-bold").setAttribute("aria-pressed", String(workspace.style.bold));
  $("#tt-italic").setAttribute("aria-pressed", String(workspace.style.italic));
  $("#tt-color").value = workspace.style.color;
  $("#tt-color-bar").style.background = workspace.style.color;

  const bgWrap = $("#tt-bg-wrap");
  bgWrap.classList.toggle("hide", !showBg);
  if (showBg) {
    $("#tt-bg").value = workspace.style.bgColor;
    $("#tt-bg-bar").style.background = workspace.style.bgColor;
  }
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

function openLineInlineEditor(interactLayer, editsLayer, pageModel, ln, zoom) {
  closeActiveInlineEditor();
  workspace.activePageId = pageModel.id;
  workspace.selectedItem = { kind: "hit", pageId: pageModel.id, id: ln.lineId, targetType: "line" };
  syncToolbarToStyle(ln, true);
  $("#tt-delete").disabled = false;

  const wrap = document.createElement("div");
  wrap.className = "inline-pdf-editor";
  wrap.style.left = `${ln.x * zoom}px`;
  wrap.style.top = `${ln.y * zoom}px`;

  const bar = document.createElement("div");
  bar.className = "inline-floating-bar";
  bar.innerHTML = `
    <button type="button" data-act="apply" title="Apply text edit (Enter)">Apply</button>
    <button type="button" class="del-btn" data-act="delete" title="Delete entire line">Delete Line</button>
    <button type="button" data-act="cancel" title="Cancel (Esc)">Cancel</button>`;

  const inp = document.createElement("input");
  inp.type = "text";
  inp.className = "inline-pdf-input";
  inp.value = ln.text;
  inp.style.width = `${Math.max(110, ln.w * zoom + 28)}px`;
  inp.style.height = `${Math.max(18, ln.h * zoom + 2)}px`;
  inp.style.font = buildCssFont(ln.fontFamily, ln.fontSize * zoom, ln.bold, ln.italic);
  inp.style.color = ln.color;
  inp.style.backgroundColor = ln.bgColor;

  wrap.appendChild(bar);
  wrap.appendChild(inp);
  interactLayer.appendChild(wrap);

  const commit = (newVal) => {
    const cleaned = newVal;
    if (cleaned === ln.text && !ln.isPatchedLine &&
        workspace.style.fontFamily === ln.fontFamily &&
        workspace.style.color === ln.color &&
        workspace.style.bgColor === ln.bgColor &&
        workspace.style.bold === ln.bold &&
        workspace.style.italic === ln.italic) {
      closeActiveInlineEditor();
      return;
    }
    const mCtx = getMeasureCtx();
    const st = workspace.style;
    mCtx.font = buildCssFont(st.fontFamily, st.fontSize, st.bold, st.italic);
    const newW = Math.max(ln.maskRect.w, mCtx.measureText(cleaned).width + 6);
    applyOrUpdatePatch(pageModel, "line", ln.lineId, {
      originalText: ln.text,
      newText: cleaned,
      maskRect: {
        x: ln.maskRect.x,
        y: ln.maskRect.y,
        w: ln.isPatchedLine ? Math.max(ln.maskRect.w, newW) : ln.maskRect.w,
        h: ln.maskRect.h
      },
      baselineY: ln.baselineY,
      x: ln.x,
      fontSize: st.fontSize,
      fontFamily: st.fontFamily,
      bold: st.bold,
      italic: st.italic,
      color: st.color,
      bgColor: st.bgColor
    });
    closeActiveInlineEditor();
    workspace.selectedItem = null;
    refreshDocumentPageOverlays(pageModel);
    updateHistoryButtons();
    refreshWorkspaceMeta();
  };

  bar.addEventListener("click", e => {
    e.stopPropagation();
    const act = e.target.closest("button")?.dataset.act;
    if (act === "apply") commit(inp.value);
    else if (act === "delete") commit("");
    else if (act === "cancel") closeActiveInlineEditor();
  });

  inp.addEventListener("click", e => e.stopPropagation());
  inp.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); commit(inp.value); }
    else if (e.key === "Escape") { e.preventDefault(); closeActiveInlineEditor(); }
  });

  _activeInlineEditor = {
    pageId: pageModel.id,
    onDeleteKey: () => commit(""),
    onStyleChange: () => {
      const st = workspace.style;
      inp.style.font = buildCssFont(st.fontFamily, st.fontSize * zoom, st.bold, st.italic);
      inp.style.color = st.color;
      inp.style.backgroundColor = st.bgColor;
    },
    cleanup: () => {
      wrap.remove();
      $("#tt-bg-wrap").classList.add("hide");
      if (workspace.selectedItem?.kind === "hit") {
        workspace.selectedItem = null;
        $("#tt-delete").disabled = true;
      }
    }
  };

  setTimeout(() => { inp.focus(); inp.select(); }, 0);
}

function openWordInlineEditor(interactLayer, editsLayer, pageModel, ln, wd, rect, baseCanvas, zoom) {
  closeActiveInlineEditor();
  const sampled = sampleRegionColors(baseCanvas, 1.5, rect);
  const wordStyle = { ...ln, bgColor: sampled.bgColor, color: sampled.color };
  workspace.activePageId = pageModel.id;
  const hitKey = `${ln.lineId}:w:${wd.wordIdx}`;
  workspace.selectedItem = { kind: "hit", pageId: pageModel.id, id: hitKey, targetType: "word" };
  syncToolbarToStyle(wordStyle, true);
  $("#tt-delete").disabled = false;

  const wrap = document.createElement("div");
  wrap.className = "inline-pdf-editor";
  wrap.style.left = `${wd.x * zoom}px`;
  wrap.style.top = `${wd.y * zoom}px`;

  const bar = document.createElement("div");
  bar.className = "inline-floating-bar";
  bar.innerHTML = `
    <button type="button" data-act="apply">Apply</button>
    <button type="button" class="del-btn" data-act="delete">Delete Word</button>
    <button type="button" data-act="cancel">Cancel</button>`;

  const inp = document.createElement("input");
  inp.type = "text";
  inp.className = "inline-pdf-input";
  inp.value = wd.text;
  inp.style.width = `${Math.max(68, wd.w * zoom + 20)}px`;
  inp.style.height = `${Math.max(18, wd.h * zoom + 2)}px`;
  inp.style.font = buildCssFont(ln.fontFamily, ln.fontSize * zoom, ln.bold, ln.italic);
  inp.style.color = wordStyle.color;
  inp.style.backgroundColor = wordStyle.bgColor;

  wrap.appendChild(bar);
  wrap.appendChild(inp);
  interactLayer.appendChild(wrap);

  const commit = (newWordText) => {
    if (newWordText === wd.text && !wd.patchId) {
      closeActiveInlineEditor();
      return;
    }
    const st = workspace.style;
    const mCtx = getMeasureCtx();
    mCtx.font = buildCssFont(st.fontFamily, st.fontSize, st.bold, st.italic);
    const nextWd = ln.words.find(w => w.wordIdx > wd.wordIdx);
    const availW = nextWd ? (nextWd.x - wd.x - 2) : Infinity;
    const neededW = mCtx.measureText(newWordText).width;

    // If patched at line-level already OR replacement word is wider than available gap, promote cleanly to a full line edit
    if (ln.isPatchedLine || (newWordText && neededW > Math.max(wd.w + 4, availW))) {
      const updatedLineText = ln.words
        .map(w => (w.wordIdx === wd.wordIdx ? newWordText : w.text))
        .filter(Boolean)
        .join(" ");
      applyOrUpdatePatch(pageModel, "line", ln.lineId, {
        originalText: ln.text,
        newText: updatedLineText,
        maskRect: ln.maskRect,
        baselineY: ln.baselineY,
        x: ln.x,
        fontSize: st.fontSize,
        fontFamily: st.fontFamily,
        bold: st.bold,
        italic: st.italic,
        color: st.color,
        bgColor: st.bgColor
      });
    } else {
      applyOrUpdatePatch(pageModel, "word", hitKey, {
        originalText: wd.text,
        newText: newWordText,
        maskRect: rect,
        baselineY: ln.baselineY,
        x: wd.x,
        fontSize: st.fontSize,
        fontFamily: st.fontFamily,
        bold: st.bold,
        italic: st.italic,
        color: st.color,
        bgColor: st.bgColor
      });
    }

    closeActiveInlineEditor();
    workspace.selectedItem = null;
    refreshDocumentPageOverlays(pageModel);
    updateHistoryButtons();
    refreshWorkspaceMeta();
  };

  bar.addEventListener("click", e => {
    e.stopPropagation();
    const act = e.target.closest("button")?.dataset.act;
    if (act === "apply") commit(inp.value);
    else if (act === "delete") commit("");
    else if (act === "cancel") closeActiveInlineEditor();
  });

  inp.addEventListener("click", e => e.stopPropagation());
  inp.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); commit(inp.value); }
    else if (e.key === "Escape") { e.preventDefault(); closeActiveInlineEditor(); }
  });

  _activeInlineEditor = {
    pageId: pageModel.id,
    onDeleteKey: () => commit(""),
    onStyleChange: () => {
      const st = workspace.style;
      inp.style.font = buildCssFont(st.fontFamily, st.fontSize * zoom, st.bold, st.italic);
      inp.style.color = st.color;
      inp.style.backgroundColor = st.bgColor;
    },
    cleanup: () => {
      wrap.remove();
      $("#tt-bg-wrap").classList.add("hide");
      if (workspace.selectedItem?.kind === "hit") {
        workspace.selectedItem = null;
        $("#tt-delete").disabled = true;
      }
    }
  };

  setTimeout(() => { inp.focus(); inp.select(); }, 0);
}

function openCharRangeInlineEditor(interactLayer, editsLayer, pageModel, ln, startIdx, endIdx, baseCanvas, zoom) {
  closeActiveInlineEditor();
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
  syncToolbarToStyle(charStyle, true);
  $("#tt-delete").disabled = false;

  const wrap = document.createElement("div");
  wrap.className = "inline-pdf-editor";
  wrap.style.left = `${rect.x * zoom}px`;
  wrap.style.top = `${rect.y * zoom}px`;

  const bar = document.createElement("div");
  bar.className = "inline-floating-bar";
  bar.innerHTML = `
    <button type="button" data-act="apply">Replace</button>
    <button type="button" class="del-btn" data-act="delete">Delete Letter${sliceChars.length > 1 ? "s" : ""}</button>
    <button type="button" data-act="cancel">Cancel</button>`;

  const inp = document.createElement("input");
  inp.type = "text";
  inp.className = "inline-pdf-input";
  inp.value = origSlice;
  inp.style.width = `${Math.max(46, rect.w * zoom + 16)}px`;
  inp.style.height = `${Math.max(18, rect.h * zoom + 2)}px`;
  inp.style.font = buildCssFont(ln.fontFamily, ln.fontSize * zoom, ln.bold, ln.italic);
  inp.style.color = charStyle.color;
  inp.style.backgroundColor = charStyle.bgColor;

  wrap.appendChild(bar);
  wrap.appendChild(inp);
  interactLayer.appendChild(wrap);

  const commit = (newText) => {
    if (newText === origSlice) {
      closeActiveInlineEditor();
      return;
    }
    const st = workspace.style;
    const mCtx = getMeasureCtx();
    mCtx.font = buildCssFont(st.fontFamily, st.fontSize, st.bold, st.italic);
    const newW = mCtx.measureText(newText).width;

    // If line was already line-patched OR user inserted extra letters wider than the original char slice, update the full line cleanly
    if (ln.isPatchedLine || (newText.length > 0 && newW > rect.w + 2)) {
      const before = ln.chars.filter(c => c.index < startIdx).map(c => c.char).join("");
      const after = ln.chars.filter(c => c.index > endIdx).map(c => c.char).join("");
      applyOrUpdatePatch(pageModel, "line", ln.lineId, {
        originalText: ln.text,
        newText: before + newText + after,
        maskRect: ln.maskRect,
        baselineY: ln.baselineY,
        x: ln.x,
        fontSize: st.fontSize,
        fontFamily: st.fontFamily,
        bold: st.bold,
        italic: st.italic,
        color: st.color,
        bgColor: st.bgColor
      });
    } else {
      applyOrUpdatePatch(pageModel, "char", hitKey, {
        originalText: origSlice,
        newText,
        maskRect: rect,
        baselineY: ln.baselineY,
        x: rect.x,
        fontSize: st.fontSize,
        fontFamily: st.fontFamily,
        bold: st.bold,
        italic: st.italic,
        color: st.color,
        bgColor: st.bgColor
      });
    }

    closeActiveInlineEditor();
    workspace.selectedItem = null;
    refreshDocumentPageOverlays(pageModel);
    updateHistoryButtons();
    refreshWorkspaceMeta();
  };

  bar.addEventListener("click", e => {
    e.stopPropagation();
    const act = e.target.closest("button")?.dataset.act;
    if (act === "apply") commit(inp.value);
    else if (act === "delete") commit("");
    else if (act === "cancel") closeActiveInlineEditor();
  });

  inp.addEventListener("click", e => e.stopPropagation());
  inp.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); commit(inp.value); }
    else if (e.key === "Escape") { e.preventDefault(); closeActiveInlineEditor(); }
  });

  _activeInlineEditor = {
    pageId: pageModel.id,
    onDeleteKey: () => commit(""),
    onStyleChange: () => {
      const st = workspace.style;
      inp.style.font = buildCssFont(st.fontFamily, st.fontSize * zoom, st.bold, st.italic);
      inp.style.color = st.color;
      inp.style.backgroundColor = st.bgColor;
    },
    cleanup: () => {
      wrap.remove();
      $("#tt-bg-wrap").classList.add("hide");
      interactLayer.querySelectorAll(".char-hit.selected-hit").forEach(el => el.classList.remove("selected-hit"));
      if (workspace.selectedItem?.kind === "hit") {
        workspace.selectedItem = null;
        $("#tt-delete").disabled = true;
      }
    }
  };

  setTimeout(() => { inp.focus(); inp.select(); }, 0);
}

/* =========================================================
   Added Draggable & Resizable Text Boxes
   ========================================================= */
function createNewAddedBox(pageModel, xPt, yPt, interactLayer, editsLayer, zoom) {
  pushHistory();
  if (!pageModel.textEdits) pageModel.textEdits = { patchedItems: [], addedBoxes: [] };
  const st = workspace.style;
  const box = {
    id: nextId("box"),
    x: xPt,
    y: yPt,
    width: Math.min(200, Math.max(90, pageModel.widthPt - xPt - 12)),
    height: Math.max(28, Math.round(st.fontSize * 1.6) + 10),
    text: "",
    fontSize: st.fontSize,
    fontFamily: st.fontFamily,
    bold: st.bold,
    italic: st.italic,
    color: st.color
  };
  pageModel.textEdits.addedBoxes.push(box);
  workspace.activePageId = pageModel.id;
  workspace.selectedItem = { kind: "addedBox", pageId: pageModel.id, id: box.id };

  const boxEl = buildInteractiveAddedBox(box, pageModel, editsLayer, zoom);
  interactLayer.appendChild(boxEl);
  refreshSelectionUI();
  updateHistoryButtons();
  refreshWorkspaceMeta();

  const content = boxEl.querySelector(".added-box-content");
  if (content) {
    setTimeout(() => content.focus(), 0);
  }
}

function buildInteractiveAddedBox(box, pageModel, editsLayer, zoom) {
  const el = document.createElement("div");
  el.className = "added-text-box";
  el.dataset.boxId = box.id;
  if (workspace.selectedItem?.kind === "addedBox" && workspace.selectedItem.id === box.id) {
    el.classList.add("selected");
  }

  const applyBoxStyle = () => {
    el.style.left = `${box.x * zoom}px`;
    el.style.top = `${box.y * zoom}px`;
    el.style.width = `${box.width * zoom}px`;
    el.style.minHeight = `${box.height * zoom}px`;
    el.style.padding = `${4 * zoom}px`;
    content.style.font = buildCssFont(box.fontFamily, (box.fontSize || 14) * zoom, box.bold, box.italic);
    content.style.color = box.color || "#111827";
  };

  const handle = document.createElement("div");
  handle.className = "added-box-drag-handle";
  handle.innerHTML = `${iconSvg("move", 10)} <span>Move</span>`;

  const content = document.createElement("div");
  content.className = "added-box-content";
  content.contentEditable = "true";
  content.spellcheck = false;
  content.textContent = box.text || "";
  content.setAttribute("data-placeholder", "Type text…");

  el.appendChild(handle);
  el.appendChild(content);

  const dirs = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  dirs.forEach(d => {
    const rh = document.createElement("div");
    rh.className = `resize-handle rh-${d}`;
    rh.dataset.dir = d;
    el.appendChild(rh);
  });

  applyBoxStyle();

  const selectThis = () => {
    closeActiveInlineEditor();
    workspace.activePageId = pageModel.id;
    workspace.selectedItem = { kind: "addedBox", pageId: pageModel.id, id: box.id };
    syncToolbarToStyle(box, false);
    refreshSelectionUI();
  };

  el.addEventListener("mousedown", e => {
    e.stopPropagation();
    selectThis();

    // Check resize handle
    const rh = e.target.closest(".resize-handle");
    if (rh) {
      e.preventDefault();
      const dir = rh.dataset.dir;
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { x: box.x, y: box.y, w: box.width, h: box.height };
      const preSnap = captureSnapshot();
      let changed = false;

      const onMove = mv => {
        const dx = (mv.clientX - startX) / zoom;
        const dy = (mv.clientY - startY) / zoom;
        changed = true;
        if (dir.includes("e")) box.width = clamp(orig.w + dx, 40, pageModel.widthPt - orig.x);
        if (dir.includes("s")) box.height = clamp(orig.h + dy, 22, pageModel.heightPt - orig.y);
        if (dir.includes("w")) {
          const nw = clamp(orig.w - dx, 40, orig.x + orig.w);
          box.x = clamp(orig.x + (orig.w - nw), 0, orig.x + orig.w - 40);
          box.width = nw;
        }
        if (dir.includes("n")) {
          const nh = clamp(orig.h - dy, 22, orig.y + orig.h);
          box.y = clamp(orig.y + (orig.h - nh), 0, orig.y + orig.h - 22);
          box.height = nh;
        }
        applyBoxStyle();
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (changed) {
          workspace.history.push(preSnap);
          workspace.future = [];
          updateHistoryButtons();
        }
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      return;
    }

    // Drag move when grabbing handle or box border (not inside text)
    if (e.target === handle || handle.contains(e.target) || e.target === el) {
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = box.x;
      const origY = box.y;
      const preSnap = captureSnapshot();
      let moved = false;

      const onMove = mv => {
        const dx = (mv.clientX - startX) / zoom;
        const dy = (mv.clientY - startY) / zoom;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moved = true;
        box.x = clamp(origX + dx, 0, Math.max(0, pageModel.widthPt - box.width));
        box.y = clamp(origY + dy, 0, Math.max(0, pageModel.heightPt - box.height));
        applyBoxStyle();
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (moved) {
          workspace.history.push(preSnap);
          workspace.future = [];
          updateHistoryButtons();
        }
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    }
  });

  content.addEventListener("focus", () => {
    selectThis();
  });

  content.addEventListener("input", () => {
    pushHistory("box_type_" + box.id);
    // Normalize innerText cleanly without breaking newlines
    box.text = content.innerText.replace(/\r/g, "");
    const measuredH = Math.ceil(content.scrollHeight / zoom) + 8;
    if (measuredH > box.height) {
      box.height = clamp(measuredH, 24, pageModel.heightPt - box.y);
      el.style.minHeight = `${box.height * zoom}px`;
    }
    updateHistoryButtons();
    refreshWorkspaceMeta();
  });

  content.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Escape") {
      content.blur();
    }
  });

  return el;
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
    workspace.selectedItem = null;
    refreshDocumentPageOverlays(page);
    refreshSelectionUI();
    updateHistoryButtons();
    refreshWorkspaceMeta();
    return true;
  }
  return false;
}

function updateSelectedTextStyle(prop, value) {
  workspace.style[prop] = value;

  if (_activeInlineEditor && typeof _activeInlineEditor.onStyleChange === "function" && workspace.selectedItem?.kind === "hit") {
    _activeInlineEditor.onStyleChange();
    return;
  }

  if (workspace.selectedItem?.kind === "addedBox") {
    const page = getPageById(workspace.selectedItem.pageId);
    const box = page?.textEdits?.addedBoxes?.find(b => b.id === workspace.selectedItem.id);
    if (box) {
      pushHistory("style_" + box.id + "_" + prop);
      box[prop] = value;
      const boxEl = document.querySelector(`.added-text-box[data-box-id="${box.id}"]`);
      if (boxEl) {
        const content = boxEl.querySelector(".added-box-content");
        if (content) {
          content.style.font = buildCssFont(box.fontFamily, (box.fontSize || 14) * workspace.zoom, box.bold, box.italic);
          content.style.color = box.color || "#111827";
        }
      }
      updateHistoryButtons();
    }
  }
}

function refreshSelectionUI() {
  $$(".added-text-box.selected").forEach(el => el.classList.remove("selected"));
  if (workspace.selectedItem?.kind === "addedBox") {
    const el = document.querySelector(`.added-text-box[data-box-id="${workspace.selectedItem.id}"]`);
    if (el) el.classList.add("selected");
  }
  const delBtn = $("#tt-delete");
  if (delBtn) delBtn.disabled = !workspace.selectedItem;
}

async function refreshDocumentPageOverlays(pageModel) {
  const shell = document.querySelector(`.doc-page-shell[data-page-id="${pageModel.id}"]`);
  if (!shell) return;
  const editsLayer = shell.querySelector(".page-edits-layer");
  const interactLayer = shell.querySelector(".page-interact-layer");
  if (editsLayer) renderPageEditsVisualLayer(editsLayer, pageModel, workspace.zoom);
  if (interactLayer) await renderPageInteractiveLayer(interactLayer, editsLayer, pageModel, workspace.zoom);
  refreshSelectionUI();
}
