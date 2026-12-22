/* pdf-annotations.js – Markups, Freehand Ink, Comments, Images, Redactions, Links, Form Fields & Interactive Crop */

let _openCommentId = null;
let _cropDraft = null; // { pageId, x, y, w, h }

function closeOpenCommentPopover() {
  _openCommentId = null;
  $$(".comment-inline-popover").forEach(el => el.remove());
}

function buildSmoothInkSvgPath(points, zoom = 1) {
  if (!points || !points.length) return "";
  if (points.length === 1) {
    const p = points[0];
    return `M ${(p.x * zoom).toFixed(2)} ${(p.y * zoom).toFixed(2)} L ${((p.x + 0.1) * zoom).toFixed(2)} ${((p.y + 0.1) * zoom).toFixed(2)}`;
  }
  let d = `M ${(points[0].x * zoom).toFixed(2)} ${(points[0].y * zoom).toFixed(2)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const midX = ((points[i].x + points[i + 1].x) / 2) * zoom;
    const midY = ((points[i].y + points[i + 1].y) / 2) * zoom;
    d += ` Q ${(points[i].x * zoom).toFixed(2)} ${(points[i].y * zoom).toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${(last.x * zoom).toFixed(2)} ${(last.y * zoom).toFixed(2)}`;
  return d;
}

function selectAnnotationItem(kind, pageId, id) {
  closeActiveInlineEditor();
  closeOpenCommentPopover();
  if (typeof discardEmptyAddedBoxes === "function") discardEmptyAddedBoxes({ syncUI: false });
  workspace.activePageId = pageId;
  workspace.selectedItem = { kind, pageId, id };
  refreshWorkspaceMeta();
  const pg = getPageById(pageId);
  if (pg) refreshDocumentPageOverlays(pg);
}

function deleteSelectedAnnotation() {
  const sel = workspace.selectedItem;
  if (!sel) return false;
  const pg = getPageById(sel.pageId);
  if (!pg) return false;
  ensurePageModel(pg);

  const map = {
    markup: "markups",
    ink: "inks",
    comment: "comments",
    image: "images",
    signature: "signatures",
    stamp: "stamps",
    redaction: "redactions",
    link: "links",
    formField: "formFields"
  };
  const key = map[sel.kind];
  if (!key) return false;
  const arr = pg.annotations[key];
  const idx = arr.findIndex(item => item.id === sel.id);
  if (idx === -1) return false;

  pushHistory();
  arr.splice(idx, 1);
  if (sel.kind === "comment" && _openCommentId === sel.id) _openCommentId = null;
  workspace.selectedItem = null;
  updateHistoryButtons();
  refreshDocumentPageOverlays(pg);
  refreshWorkspaceMeta();
  refreshRightDrawerIfOpen();
  return true;
}

function renderPageAnnotationsLayer(annotLayer, pageModel, zoom) {
  ensurePageModel(pageModel);
  annotLayer.innerHTML = "";
  const an = pageModel.annotations;
  const sel = workspace.selectedItem;
  const isSelected = (kind, id) => sel && sel.pageId === pageModel.id && sel.kind === kind && sel.id === id;

  // 1. Markups (Highlight, Underline, Strikethrough)
  for (const m of an.markups) {
    for (const r of (m.rects || [])) {
      const el = document.createElement("div");
      el.className = "annot-markup-rect";
      el.style.left = `${r.x * zoom}px`;
      el.style.top = `${r.y * zoom}px`;
      el.style.width = `${Math.max(4, r.w * zoom)}px`;
      el.style.height = `${Math.max(4, r.h * zoom)}px`;

      if (m.type === "highlight") {
        el.style.backgroundColor = m.color || "#FDE047";
        el.style.opacity = String(m.opacity ?? 0.38);
        el.style.mixBlendMode = "multiply";
        el.style.borderRadius = "2px";
      } else if (m.type === "underline") {
        el.style.borderBottom = `${Math.max(1.5, 2 * zoom)}px solid ${m.color || "#2563EB"}`;
      } else if (m.type === "strikethrough") {
        const line = document.createElement("div");
        line.style.position = "absolute";
        line.style.left = "0";
        line.style.right = "0";
        line.style.top = "50%";
        line.style.height = `${Math.max(1.5, 2 * zoom)}px`;
        line.style.backgroundColor = m.color || "#DC2626";
        el.appendChild(line);
      }

      if (isSelected("markup", m.id)) {
        el.style.outline = "1.5px solid var(--blue)";
        const del = makeAnnotDeleteBtn(() => {
          workspace.selectedItem = { kind: "markup", pageId: pageModel.id, id: m.id };
          requestDeleteSelectedElement();
        });
        el.appendChild(del);
      }

      el.addEventListener("click", e => {
        e.stopPropagation();
        selectAnnotationItem("markup", pageModel.id, m.id);
      });
      annotLayer.appendChild(el);
    }
  }

  // 2. Redaction Boxes (Opaque Black)
  for (const rd of an.redactions) {
    const el = document.createElement("div");
    el.className = "annot-redaction-box" + (isSelected("redaction", rd.id) ? " selected" : "");
    el.style.left = `${rd.x * zoom}px`;
    el.style.top = `${rd.y * zoom}px`;
    el.style.width = `${Math.max(6, rd.w * zoom)}px`;
    el.style.height = `${Math.max(6, rd.h * zoom)}px`;
    el.title = t("edit.redactionTitle");

    if (isSelected("redaction", rd.id)) {
      el.appendChild(makeAnnotDeleteBtn(() => {
        workspace.selectedItem = { kind: "redaction", pageId: pageModel.id, id: rd.id };
        requestDeleteSelectedElement();
      }));
    }
    el.addEventListener("click", e => {
      e.stopPropagation();
      selectAnnotationItem("redaction", pageModel.id, rd.id);
    });
    annotLayer.appendChild(el);
  }

  // 3. Freehand Ink SVG Layer
  if (an.inks.length > 0) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "ink-svg-layer");
    svg.setAttribute("viewBox", `0 0 ${pageModel.widthPt * zoom} ${pageModel.heightPt * zoom}`);

    for (const ink of an.inks) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", buildSmoothInkSvgPath(ink.points, zoom));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", ink.color || "#2563EB");
      path.setAttribute("stroke-width", String((ink.width || 2.5) * zoom));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("stroke-opacity", String(ink.opacity ?? 0.95));
      if (isSelected("ink", ink.id)) {
        path.setAttribute("filter", "drop-shadow(0 0 3px rgba(37,99,235,0.8))");
      }
      path.addEventListener("click", e => {
        e.stopPropagation();
        selectAnnotationItem("ink", pageModel.id, ink.id);
      });
      svg.appendChild(path);
    }
    annotLayer.appendChild(svg);

    if (sel?.kind === "ink" && sel.pageId === pageModel.id) {
      const selInk = an.inks.find(i => i.id === sel.id);
      if (selInk && selInk.points.length) {
        const xs = selInk.points.map(p => p.x);
        const ys = selInk.points.map(p => p.y);
        const bx = document.createElement("div");
        bx.className = "annot-box selected";
        bx.style.left = `${(Math.min(...xs) - 4) * zoom}px`;
        bx.style.top = `${(Math.min(...ys) - 4) * zoom}px`;
        bx.style.width = `${Math.max(12, (Math.max(...xs) - Math.min(...xs) + 8) * zoom)}px`;
        bx.style.height = `${Math.max(12, (Math.max(...ys) - Math.min(...ys) + 8) * zoom)}px`;
        bx.style.pointerEvents = "none";
        const del = makeAnnotDeleteBtn(() => requestDeleteSelectedElement());
        del.style.pointerEvents = "auto";
        bx.appendChild(del);
        annotLayer.appendChild(bx);
      }
    }
  }

  // 4. Inserted Images & Signatures (Draggable, Resizable, Rotatable)
  for (const im of an.images) {
    annotLayer.appendChild(buildMediaAnnotBox(im, "image", pageModel, zoom, true));
  }
  for (const sg of an.signatures) {
    annotLayer.appendChild(buildMediaAnnotBox(sg, "signature", pageModel, zoom, false));
  }

  // 5. E-Sign Vector Stamps (✓, ✕, •, ○, —)
  for (const st of an.stamps) {
    annotLayer.appendChild(buildStampAnnotBox(st, pageModel, zoom));
  }

  // 6. Link Annotations
  const inLinkEditMode = workspace.activeTool === "link" || workspace.activeTopTab === "edit";
  for (const lk of an.links) {
    const el = document.createElement("div");
    el.className = "annot-link-box" + (inLinkEditMode ? "" : " view-mode");
    el.style.left = `${lk.x * zoom}px`;
    el.style.top = `${lk.y * zoom}px`;
    el.style.width = `${Math.max(12, lk.w * zoom)}px`;
    el.style.height = `${Math.max(10, lk.h * zoom)}px`;
    el.title = lk.linkType === "page" ? t("edit.linkPageTitle", { page: lk.targetPageNum }) : t("edit.linkUrlTitle", { url: lk.url });

    if (isSelected("link", lk.id)) {
      el.style.outline = "2px solid var(--blue)";
      el.appendChild(makeAnnotDeleteBtn(() => {
        workspace.selectedItem = { kind: "link", pageId: pageModel.id, id: lk.id };
        requestDeleteSelectedElement();
      }));
    }

    el.addEventListener("click", e => {
      e.stopPropagation();
      if (workspace.activeTool === "link") {
        openLinkTargetModal(pageModel, lk);
      } else if (workspace.activeTool === "hand" || workspace.viewSettings.readMode) {
        if (lk.linkType === "page" && lk.targetPageNum) {
          jumpToPageNumber(lk.targetPageNum);
        } else if (lk.url) {
          window.open(lk.url, "_blank", "noopener,noreferrer");
        }
      } else {
        selectAnnotationItem("link", pageModel.id, lk.id);
      }
    });
    annotLayer.appendChild(el);
  }

  // 7. Fillable AcroForm Text Fields
  for (const ff of an.formFields) {
    const el = document.createElement("div");
    el.className = "annot-box annot-form-field" + (isSelected("formField", ff.id) ? " selected" : "");
    el.style.left = `${ff.x * zoom}px`;
    el.style.top = `${ff.y * zoom}px`;
    el.style.width = `${Math.max(24, ff.w * zoom)}px`;
    el.style.height = `${Math.max(16, ff.h * zoom)}px`;

    const inp = document.createElement("input");
    inp.type = "text";
    inp.dir = "auto";
    inp.value = ff.value || "";
    inp.placeholder = ff.name || t("edit.fillableFieldPlaceholder");
    inp.style.fontSize = `${Math.max(9, (ff.fontSize || 11) * zoom)}px`;
    inp.style.color = ff.color || "#111827";
    inp.addEventListener("mousedown", e => e.stopPropagation());
    inp.addEventListener("input", () => {
      pushHistory("ff_" + ff.id);
      ff.value = inp.value;
      updateHistoryButtons();
    });
    el.appendChild(inp);

    if (isSelected("formField", ff.id)) {
      attachDragAndResizeHandles(el, ff, pageModel, zoom, "formField", false);
      el.appendChild(makeAnnotDeleteBtn(() => {
        workspace.selectedItem = { kind: "formField", pageId: pageModel.id, id: ff.id };
        requestDeleteSelectedElement();
      }));
    }
    el.addEventListener("mousedown", e => {
      if (e.target === inp) return;
      e.stopPropagation();
      selectAnnotationItem("formField", pageModel.id, ff.id);
    });
    annotLayer.appendChild(el);
  }

  // 8. Pinned Comment Markers
  an.comments.forEach((cm, idx) => {
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "annot-comment-pin" + (cm.resolved ? " resolved" : "") + (isSelected("comment", cm.id) ? " selected" : "");
    pin.style.left = `${cm.x * zoom}px`;
    pin.style.top = `${cm.y * zoom}px`;
    pin.style.backgroundColor = cm.resolved ? "#94A3B8" : (cm.color || "#F59E0B");
    pin.title = cm.text || t("pagesDrawer.commentPinTitle", { num: idx + 1 });
    pin.innerHTML = iconSvg("message-square", 12);

    pin.addEventListener("click", e => {
      e.stopPropagation();
      workspace.selectedItem = { kind: "comment", pageId: pageModel.id, id: cm.id };
      _openCommentId = _openCommentId === cm.id ? null : cm.id;
      renderPageAnnotationsLayer(annotLayer, pageModel, zoom);
    });
    annotLayer.appendChild(pin);

    if (_openCommentId === cm.id) {
      const pop = buildInlineCommentPopover(cm, pageModel, annotLayer, zoom);
      annotLayer.appendChild(pop);
    }
  });
}

function makeAnnotDeleteBtn(onDelete) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "annot-delete-fab";
  btn.title = t("edit.deleteBtnTitle");
  btn.innerHTML = iconSvg("x", 12);
  btn.addEventListener("mousedown", e => e.stopPropagation());
  btn.addEventListener("click", e => {
    e.stopPropagation();
    onDelete();
  });
  return btn;
}

function buildMediaAnnotBox(item, kind, pageModel, zoom, allowRotate) {
  const sel = workspace.selectedItem;
  const isSel = sel && sel.pageId === pageModel.id && sel.kind === kind && sel.id === item.id;

  const box = document.createElement("div");
  box.className = "annot-box" + (isSel ? " selected" : "");
  box.style.left = `${item.x * zoom}px`;
  box.style.top = `${item.y * zoom}px`;
  box.style.width = `${item.width * zoom}px`;
  box.style.height = `${item.height * zoom}px`;
  box.style.cursor = "move";
  if (item.rotation) box.style.transform = `rotate(${item.rotation}deg)`;

  const img = document.createElement("img");
  img.src = item.dataUrl;
  img.draggable = false;
  img.style.width = "100%";
  img.style.height = "100%";
  img.style.objectFit = "contain";
  img.style.pointerEvents = "none";
  img.style.display = "block";
  box.appendChild(img);

  attachDragAndResizeHandles(box, item, pageModel, zoom, kind, allowRotate);

  box.appendChild(makeAnnotDeleteBtn(() => {
    workspace.selectedItem = { kind, pageId: pageModel.id, id: item.id };
    requestDeleteSelectedElement();
  }));

  box.addEventListener("mousedown", e => {
    if (e.target.closest(".resize-handle") || e.target.closest(".rotate-handle") || e.target.closest(".annot-delete-fab")) return;
    e.stopPropagation();
    if (!isSel) selectAnnotationItem(kind, pageModel.id, item.id);
    startBoxDrag(e, box, item, pageModel, zoom);
  });

  return box;
}

function buildStampAnnotBox(st, pageModel, zoom) {
  const sel = workspace.selectedItem;
  const isSel = sel && sel.pageId === pageModel.id && sel.kind === "stamp" && sel.id === st.id;

  const box = document.createElement("div");
  box.className = "annot-box" + (isSel ? " selected" : "");
  box.style.left = `${st.x * zoom}px`;
  box.style.top = `${st.y * zoom}px`;
  box.style.width = `${st.width * zoom}px`;
  box.style.height = `${st.height * zoom}px`;
  box.style.cursor = "move";
  box.style.display = "flex";
  box.style.alignItems = "center";
  box.style.justifyContent = "center";
  box.innerHTML = renderStampSymbolSvg(st.symbol, st.color || "#111827");

  attachDragAndResizeHandles(box, st, pageModel, zoom, "stamp", false);
  box.appendChild(makeAnnotDeleteBtn(() => {
    workspace.selectedItem = { kind: "stamp", pageId: pageModel.id, id: st.id };
    requestDeleteSelectedElement();
  }));

  box.addEventListener("mousedown", e => {
    if (e.target.closest(".resize-handle") || e.target.closest(".annot-delete-fab")) return;
    e.stopPropagation();
    if (!isSel) selectAnnotationItem("stamp", pageModel.id, st.id);
    startBoxDrag(e, box, st, pageModel, zoom);
  });

  return box;
}

function renderStampSymbolSvg(symbol, color) {
  const c = esc(color || "#111827");
  if (symbol === "check") {
    return `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5 9.5 18 20 6"/></svg>`;
  }
  if (symbol === "cross") {
    return `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"><path d="M5 5 19 19M19 5 5 19"/></svg>`;
  }
  if (symbol === "dot") {
    return `<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="7" fill="${c}"/></svg>`;
  }
  if (symbol === "oval") {
    return `<svg viewBox="0 0 40 24" width="100%" height="100%" preserveAspectRatio="none" fill="none" stroke="${c}" stroke-width="2.2"><ellipse cx="20" cy="12" rx="18" ry="10"/></svg>`;
  }
  if (symbol === "line") {
    return `<svg viewBox="0 0 40 10" width="100%" height="100%" preserveAspectRatio="none" fill="none" stroke="${c}" stroke-width="2.5" stroke-linecap="round"><line x1="1" y1="5" x2="39" y2="5"/></svg>`;
  }
  return "";
}

function startBoxDrag(e, boxEl, item, pageModel, zoom) {
  e.preventDefault();
  const startX = e.clientX;
  const startY = e.clientY;
  const origX = item.x;
  const origY = item.y;
  const wProp = item.width !== undefined ? "width" : "w";
  const hProp = item.height !== undefined ? "height" : "h";
  const preSnap = captureSnapshot();
  let moved = false;

  const onMove = mv => {
    const dx = (mv.clientX - startX) / zoom;
    const dy = (mv.clientY - startY) / zoom;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moved = true;
    item.x = clamp(origX + dx, 0, Math.max(0, pageModel.widthPt - item[wProp]));
    item.y = clamp(origY + dy, 0, Math.max(0, pageModel.heightPt - item[hProp]));
    boxEl.style.left = `${item.x * zoom}px`;
    boxEl.style.top = `${item.y * zoom}px`;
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

function attachDragAndResizeHandles(boxEl, item, pageModel, zoom, kind, allowRotate) {
  const wProp = item.width !== undefined ? "width" : "w";
  const hProp = item.height !== undefined ? "height" : "h";

  ["nw", "ne", "sw", "se", "n", "s", "e", "w"].forEach(d => {
    const rh = document.createElement("div");
    rh.className = `resize-handle rh-${d}`;
    rh.addEventListener("mousedown", e => {
      e.stopPropagation();
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { x: item.x, y: item.y, w: item[wProp], h: item[hProp] };
      const preSnap = captureSnapshot();
      let changed = false;

      const onMove = mv => {
        const dx = (mv.clientX - startX) / zoom;
        const dy = (mv.clientY - startY) / zoom;
        changed = true;
        const minW = 12, minH = 8;
        if (d.includes("e")) item[wProp] = clamp(orig.w + dx, minW, pageModel.widthPt - orig.x);
        if (d.includes("s")) item[hProp] = clamp(orig.h + dy, minH, pageModel.heightPt - orig.y);
        if (d.includes("w")) {
          const nw = clamp(orig.w - dx, minW, orig.x + orig.w);
          item.x = orig.x + (orig.w - nw);
          item[wProp] = nw;
        }
        if (d.includes("n")) {
          const nh = clamp(orig.h - dy, minH, orig.y + orig.h);
          item.y = orig.y + (orig.h - nh);
          item[hProp] = nh;
        }
        boxEl.style.left = `${item.x * zoom}px`;
        boxEl.style.top = `${item.y * zoom}px`;
        boxEl.style.width = `${item[wProp] * zoom}px`;
        boxEl.style.height = `${item[hProp] * zoom}px`;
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
    });
    boxEl.appendChild(rh);
  });

  if (allowRotate) {
    const rotBtn = document.createElement("div");
    rotBtn.className = "rotate-handle";
    rotBtn.title = t("edit.dragRotateTitle");
    rotBtn.innerHTML = iconSvg("rotate-cw", 11);
    rotBtn.addEventListener("mousedown", e => {
      e.stopPropagation();
      e.preventDefault();
      const rect = boxEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const preSnap = captureSnapshot();
      let changed = false;

      const onMove = mv => {
        changed = true;
        const rad = Math.atan2(mv.clientY - cy, mv.clientX - cx);
        item.rotation = Math.round((rad * 180) / Math.PI + 90);
        boxEl.style.transform = `rotate(${item.rotation}deg)`;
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
    });
    boxEl.appendChild(rotBtn);
  }
}

function buildInlineCommentPopover(cm, pageModel, annotLayer, zoom) {
  const pop = document.createElement("div");
  pop.className = "comment-inline-popover";
  const leftPx = clamp(cm.x * zoom + 16, 8, Math.max(8, pageModel.widthPt * zoom - 258));
  const topPx = clamp(cm.y * zoom - 12, 8, Math.max(8, pageModel.heightPt * zoom - 170));
  pop.style.left = `${leftPx}px`;
  pop.style.top = `${topPx}px`;

  pop.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <span style="font-size:11.5px;font-weight:700">${esc(t("edit.commentTitle"))}</span>
      <div class="row" style="gap:4px">
        <button type="button" class="btn-outline btn-xs" id="cm-res">${esc(cm.resolved ? t("edit.reopen") : t("edit.resolve"))}</button>
        <button type="button" class="btn-danger-ghost btn-xs" id="cm-del" title="${esc(t("edit.deleteBtnTitle"))}">${iconSvg("trash-2", 12)}</button>
        <button type="button" class="btn-icon btn-xs" id="cm-cls">${iconSvg("x", 12)}</button>
      </div>
    </div>
    <textarea id="cm-txt" rows="3" placeholder="${esc(t("edit.commentPlaceholder"))}" dir="auto">${esc(cm.text || "")}</textarea>
  `;

  pop.addEventListener("click", e => e.stopPropagation());
  pop.addEventListener("mousedown", e => e.stopPropagation());

  const ta = pop.querySelector("#cm-txt");
  ta.addEventListener("input", () => {
    pushHistory("cm_" + cm.id);
    cm.text = ta.value;
    updateHistoryButtons();
    refreshRightDrawerIfOpen();
  });
  ta.addEventListener("keydown", e => e.stopPropagation());

  pop.querySelector("#cm-res").onclick = () => {
    pushHistory();
    cm.resolved = !cm.resolved;
    updateHistoryButtons();
    renderPageAnnotationsLayer(annotLayer, pageModel, zoom);
    refreshRightDrawerIfOpen();
  };
  pop.querySelector("#cm-del").onclick = () => {
    workspace.selectedItem = { kind: "comment", pageId: pageModel.id, id: cm.id };
    requestDeleteSelectedElement();
  };
  pop.querySelector("#cm-cls").onclick = () => {
    closeOpenCommentPopover();
    renderPageAnnotationsLayer(annotLayer, pageModel, zoom);
  };

  setTimeout(() => ta.focus(), 0);
  return pop;
}

/* =========================================================
   Canvas Tool Interaction Surface (Markup, Ink, Comment, Redact, Link, Form-Field)
   ========================================================= */
function renderAnnotationToolSurface(shell, pageModel, zoom) {
  let surf = shell.querySelector(".page-draw-surface");
  if (surf) surf.remove();

  const tool = workspace.activeTool;
  const needsDrawSurface = ["comment", "markup", "ink", "redact", "link", "form-field"].includes(tool);
  if (!needsDrawSurface) return;

  surf = document.createElement("div");
  surf.className = "page-draw-surface";
  surf.style.position = "absolute";
  surf.style.inset = "0";
  surf.style.zIndex = "19";
  surf.style.cursor = tool === "comment" ? "copy" : "crosshair";

  const vp = shell.querySelector(".doc-page-viewport") || shell;
  vp.appendChild(surf);

  const toPt = ev => {
    const r = surf.getBoundingClientRect();
    return {
      x: clamp((ev.clientX - r.left) / zoom, 0, pageModel.widthPt),
      y: clamp((ev.clientY - r.top) / zoom, 0, pageModel.heightPt)
    };
  };

  if (tool === "comment") {
    surf.addEventListener("click", e => {
      e.stopPropagation();
      const pt = toPt(e);
      ensurePageModel(pageModel);
      pushHistory();
      const cm = {
        id: nextId("cmt"),
        x: pt.x,
        y: pt.y,
        text: "",
        color: workspace.activeColor || "#F59E0B",
        createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        resolved: false
      };
      pageModel.annotations.comments.push(cm);
      _openCommentId = cm.id;
      workspace.selectedItem = { kind: "comment", pageId: pageModel.id, id: cm.id };
      workspace.activeTool = "hand";
      syncQuickToolsUI();
      updateHistoryButtons();
      refreshAllDocOverlays();
      refreshRightDrawerIfOpen();
    });
    return;
  }

  if (tool === "ink") {
    surf.addEventListener("mousedown", e => {
      e.preventDefault();
      e.stopPropagation();
      const startPt = toPt(e);
      const pts = [startPt];

      const previewSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      previewSvg.setAttribute("class", "ink-svg-layer");
      previewSvg.setAttribute("viewBox", `0 0 ${pageModel.widthPt * zoom} ${pageModel.heightPt * zoom}`);
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", workspace.activeColor || "#2563EB");
      path.setAttribute("stroke-width", String((workspace.inkWidth || 2.5) * zoom));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("stroke-opacity", String(workspace.inkOpacity ?? 0.95));
      previewSvg.appendChild(path);
      surf.appendChild(previewSvg);

      const onMove = mv => {
        const p = toPt(mv);
        const last = pts[pts.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) >= 1.2) {
          pts.push(p);
          path.setAttribute("d", buildSmoothInkSvgPath(pts, zoom));
        }
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        previewSvg.remove();
        if (pts.length >= 1) {
          ensurePageModel(pageModel);
          pushHistory();
          const ink = {
            id: nextId("ink"),
            points: pts,
            color: workspace.activeColor || "#2563EB",
            width: workspace.inkWidth || 2.5,
            opacity: workspace.inkOpacity ?? 0.95
          };
          pageModel.annotations.inks.push(ink);
          updateHistoryButtons();
          refreshDocumentPageOverlays(pageModel);
          refreshWorkspaceMeta();
        }
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });
    return;
  }

  // Drag-rectangle tools: markup, redact, link, form-field
  surf.addEventListener("mousedown", e => {
    e.preventDefault();
    e.stopPropagation();
    const start = toPt(e);
    const ghost = document.createElement("div");
    ghost.style.position = "absolute";
    ghost.style.pointerEvents = "none";
    if (tool === "redact") {
      ghost.style.background = "rgba(0,0,0,0.75)";
      ghost.style.border = "1px dashed #EF4444";
    } else if (tool === "markup") {
      ghost.style.background = workspace.markupType === "highlight"
        ? (workspace.highlightColor || "#FDE047")
        : "rgba(37, 99, 235, 0.15)";
      ghost.style.opacity = "0.45";
      ghost.style.border = "1px dashed var(--blue)";
    } else {
      ghost.style.background = "rgba(37, 99, 235, 0.14)";
      ghost.style.border = "1.5px dashed var(--blue)";
    }
    surf.appendChild(ghost);

    let curRect = { x: start.x, y: start.y, w: 0, h: 0 };
    const onMove = mv => {
      const p = toPt(mv);
      curRect = {
        x: Math.min(start.x, p.x),
        y: Math.min(start.y, p.y),
        w: Math.abs(p.x - start.x),
        h: Math.abs(p.y - start.y)
      };
      ghost.style.left = `${curRect.x * zoom}px`;
      ghost.style.top = `${curRect.y * zoom}px`;
      ghost.style.width = `${curRect.w * zoom}px`;
      ghost.style.height = `${curRect.h * zoom}px`;
    };

    const onUp = async () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      ghost.remove();
      ensurePageModel(pageModel);

      // Default size if user clicked instead of dragging for form-field
      if (tool === "form-field" && curRect.w < 8 && curRect.h < 8) {
        curRect = { x: start.x, y: start.y, w: 140, h: 22 };
      }
      if (curRect.w < 4 && curRect.h < 4) {
        if (tool === "redact" && pageModel.kind === "pdf") {
          const lines = await extractPageTextModel(pageModel);
          const hit = lines.find(ln =>
            start.x >= ln.x - 2 && start.x <= ln.x + ln.w + 2 &&
            start.y >= ln.y - 2 && start.y <= ln.y + ln.h + 2
          );
          if (hit) {
            pushHistory();
            pageModel.annotations.redactions.push({ id: nextId("red"), ...hit.maskRect });
            updateHistoryButtons();
            refreshDocumentPageOverlays(pageModel);
            refreshWorkspaceMeta();
          }
        }
        return;
      }

      if (tool === "markup") {
        let rects = [curRect];
        if (pageModel.kind === "pdf") {
          const lines = await extractPageTextModel(pageModel);
          const snapped = [];
          for (const ln of lines) {
            const ox = Math.max(0, Math.min(curRect.x + curRect.w, ln.x + ln.w) - Math.max(curRect.x, ln.x));
            const oy = Math.max(0, Math.min(curRect.y + curRect.h, ln.y + ln.h) - Math.max(curRect.y, ln.y));
            if (ox > 3 && oy > Math.min(4, ln.h * 0.35)) {
              const sx = Math.max(curRect.x, ln.x);
              const ex = Math.min(curRect.x + curRect.w, ln.x + ln.w);
              snapped.push({ x: sx, y: ln.y, w: Math.max(4, ex - sx), h: ln.h });
            }
          }
          if (snapped.length) rects = snapped;
        }
        pushHistory();
        const mColor = workspace.markupType === "highlight"
          ? (workspace.highlightColor || "#FDE047")
          : (workspace.activeColor || "#2563EB");
        pageModel.annotations.markups.push({
          id: nextId("mk"),
          type: workspace.markupType || "highlight",
          rects,
          color: mColor,
          opacity: 0.38
        });
        updateHistoryButtons();
        refreshDocumentPageOverlays(pageModel);
        refreshWorkspaceMeta();
      } else if (tool === "redact") {
        pushHistory();
        pageModel.annotations.redactions.push({ id: nextId("red"), ...curRect });
        updateHistoryButtons();
        refreshDocumentPageOverlays(pageModel);
        refreshWorkspaceMeta();
      } else if (tool === "link") {
        openLinkTargetModal(pageModel, null, curRect);
      } else if (tool === "form-field") {
        pushHistory();
        const ff = {
          id: nextId("ff"),
          name: `Field_${pageModel.annotations.formFields.length + 1}`,
          x: curRect.x,
          y: curRect.y,
          w: Math.max(36, curRect.w),
          h: Math.max(18, curRect.h),
          value: "",
          fontSize: 11,
          color: "#111827"
        };
        pageModel.annotations.formFields.push(ff);
        workspace.selectedItem = { kind: "formField", pageId: pageModel.id, id: ff.id };
        updateHistoryButtons();
        refreshDocumentPageOverlays(pageModel);
        refreshWorkspaceMeta();
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
}

/* =========================================================
   Link Target Modal
   ========================================================= */
function openLinkTargetModal(pageModel, existingLink = null, newRect = null) {
  const curType = existingLink?.linkType || "url";
  const curUrl = existingLink?.url || "https://";
  const curPage = existingLink?.targetPageNum || 1;
  const showBorder = existingLink?.showBorder ?? false;

  openStudioModal(
    existingLink ? t("edit.linkModalEditTitle") : t("edit.linkModalAddTitle"),
    `
      <div class="segmented" id="lnk-type-seg" style="align-self:flex-start">
        <button type="button" class="seg-btn ${curType === "url" ? "active" : ""}" data-ltype="url">${esc(t("edit.linkExternalUrl"))}</button>
        <button type="button" class="seg-btn ${curType === "page" ? "active" : ""}" data-ltype="page">${esc(t("edit.linkInternalPage"))}</button>
      </div>
      <div id="lnk-url-wrap" class="field ${curType === "page" ? "hide" : ""}">
        <label for="lnk-url">${esc(t("edit.linkDestUrl"))}</label>
        <input type="url" id="lnk-url" value="${esc(curUrl)}" placeholder="https://example.com" dir="ltr">
      </div>
      <div id="lnk-page-wrap" class="field ${curType === "url" ? "hide" : ""}">
        <label for="lnk-page">${esc(t("edit.linkTargetPage", { max: workspace.pages.length }))}</label>
        <input type="number" id="lnk-page" min="1" max="${Math.max(1, workspace.pages.length)}" value="${curPage}">
      </div>
      <label class="vp-toggle-row" style="padding:2px 0">
        <span>${esc(t("edit.linkShowBorder"))}</span>
        <input type="checkbox" id="lnk-border" ${showBorder ? "checked" : ""}>
      </label>
    `,
    `
      ${existingLink ? `<button type="button" class="btn-danger-ghost" id="lnk-del">${esc(t("edit.delete"))}</button>` : ""}
      <button type="button" class="btn-outline" id="lnk-cancel">${esc(t("edit.cancel"))}</button>
      <button type="button" class="btn-blue" id="lnk-save">${esc(t("edit.saveLink"))}</button>
    `
  );

  let linkType = curType;
  $("#lnk-type-seg").addEventListener("click", e => {
    const b = e.target.closest("[data-ltype]");
    if (!b) return;
    linkType = b.dataset.ltype;
    $$("#lnk-type-seg .seg-btn").forEach(x => x.classList.toggle("active", x === b));
    $("#lnk-url-wrap").classList.toggle("hide", linkType !== "url");
    $("#lnk-page-wrap").classList.toggle("hide", linkType !== "page");
  });

  $("#lnk-cancel").onclick = closeStudioModal;
  const delBtn = $("#lnk-del");
  if (delBtn) {
    delBtn.onclick = async () => {
      workspace.selectedItem = { kind: "link", pageId: pageModel.id, id: existingLink.id };
      if (await requestDeleteSelectedElement()) {
        closeStudioModal();
      }
    };
  }
  $("#lnk-save").onclick = () => {
    const urlVal = $("#lnk-url").value.trim();
    const pageNum = clamp(Number($("#lnk-page").value) || 1, 1, Math.max(1, workspace.pages.length));
    if (linkType === "url" && (!urlVal || urlVal === "https://")) {
      toast(t("toasts.enterValidUrl"), "err");
      return;
    }
    ensurePageModel(pageModel);
    pushHistory();
    if (existingLink) {
      existingLink.linkType = linkType;
      existingLink.url = urlVal;
      existingLink.targetPageNum = pageNum;
      existingLink.showBorder = $("#lnk-border").checked;
    } else if (newRect) {
      pageModel.annotations.links.push({
        id: nextId("lnk"),
        ...newRect,
        linkType,
        url: urlVal,
        targetPageNum: pageNum,
        showBorder: $("#lnk-border").checked
      });
    }
    closeStudioModal();
    updateHistoryButtons();
    refreshDocumentPageOverlays(pageModel);
    refreshWorkspaceMeta();
    toast(t("toasts.savedLink"));
  };
}

/* =========================================================
   Insert Local Image onto Active Page
   ========================================================= */
function triggerInsertImageAnnotation() {
  const inp = $("#ws-img-annot-inp");
  if (!inp) return;
  inp.onchange = async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const bm = await createImageBitmap(file);
      const dataUrl = await fileToNormalizedPngDataUrl(file);
      const pg = getPageById(workspace.activePageId) || workspace.pages[0];
      if (!pg) return;
      ensurePageModel(pg);

      const maxW = Math.min(240, pg.widthPt * 0.55);
      const aspect = bm.height / Math.max(1, bm.width);
      const w = maxW;
      const h = Math.min(pg.heightPt * 0.55, w * aspect);
      const eff = getEffectivePageSize(pg);

      pushHistory();
      const im = {
        id: nextId("im"),
        dataUrl,
        imgType: "png",
        x: eff.offsetX + Math.max(12, (eff.widthPt - w) / 2),
        y: eff.offsetY + Math.max(12, (eff.heightPt - h) / 2),
        width: w,
        height: h,
        rotation: 0
      };
      pg.annotations.images.push(im);
      workspace.activeTool = "hand";
      workspace.selectedItem = { kind: "image", pageId: pg.id, id: im.id };
      syncQuickToolsUI();
      updateHistoryButtons();
      await refreshAllDocOverlays();
      toast(t("toasts.imageAdded"));
    } catch (err) {
      toast(t("toasts.failedLoadImage", { err: err.message || err }), "err");
    }
  };
  inp.click();
}

/* =========================================================
   Interactive Crop Mode
   ========================================================= */
function startCropActivePage() {
  const pg = getPageById(workspace.activePageId) || workspace.pages[0];
  if (!pg) return;
  ensurePageModel(pg);
  workspace.activePageId = pg.id;
  workspace.activeTool = "crop";
  const cur = pg.cropBox || { x: 24, y: 24, w: Math.max(60, pg.widthPt - 48), h: Math.max(60, pg.heightPt - 48) };
  _cropDraft = { pageId: pg.id, x: cur.x, y: cur.y, w: cur.w, h: cur.h };
  if (workspace.viewMode !== "document") {
    workspace.viewMode = "document";
    renderWorkspace();
  } else {
    renderWorkspace();
  }
}

function renderCropOverlayForPage(shell, pageModel, zoom) {
  let layer = shell.querySelector(".page-crop-layer");
  if (layer) layer.remove();
  if (workspace.activeTool !== "crop" || !_cropDraft || _cropDraft.pageId !== pageModel.id) return;

  layer = document.createElement("div");
  layer.className = "page-crop-layer";
  const rectEl = document.createElement("div");
  rectEl.className = "crop-rect-box";

  const syncRectEl = () => {
    rectEl.style.left = `${_cropDraft.x * zoom}px`;
    rectEl.style.top = `${_cropDraft.y * zoom}px`;
    rectEl.style.width = `${_cropDraft.w * zoom}px`;
    rectEl.style.height = `${_cropDraft.h * zoom}px`;
  };
  syncRectEl();

  ["nw", "ne", "sw", "se", "n", "s", "e", "w"].forEach(d => {
    const rh = document.createElement("div");
    rh.className = `resize-handle rh-${d}`;
    rh.addEventListener("mousedown", e => {
      e.stopPropagation();
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY;
      const orig = { ..._cropDraft };
      const onMove = mv => {
        const dx = (mv.clientX - sx) / zoom;
        const dy = (mv.clientY - sy) / zoom;
        if (d.includes("e")) _cropDraft.w = clamp(orig.w + dx, 40, pageModel.widthPt - orig.x);
        if (d.includes("s")) _cropDraft.h = clamp(orig.h + dy, 40, pageModel.heightPt - orig.y);
        if (d.includes("w")) {
          const nw = clamp(orig.w - dx, 40, orig.x + orig.w);
          _cropDraft.x = orig.x + (orig.w - nw);
          _cropDraft.w = nw;
        }
        if (d.includes("n")) {
          const nh = clamp(orig.h - dy, 40, orig.y + orig.h);
          _cropDraft.y = orig.y + (orig.h - nh);
          _cropDraft.h = nh;
        }
        syncRectEl();
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });
    rectEl.appendChild(rh);
  });

  rectEl.addEventListener("mousedown", e => {
    if (e.target.closest(".resize-handle")) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY;
    const origX = _cropDraft.x, origY = _cropDraft.y;
    const onMove = mv => {
      const dx = (mv.clientX - sx) / zoom;
      const dy = (mv.clientY - sy) / zoom;
      _cropDraft.x = clamp(origX + dx, 0, Math.max(0, pageModel.widthPt - _cropDraft.w));
      _cropDraft.y = clamp(origY + dy, 0, Math.max(0, pageModel.heightPt - _cropDraft.h));
      syncRectEl();
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  layer.appendChild(rectEl);
  shell.appendChild(layer);
}

function applyActiveCrop() {
  if (!_cropDraft) return;
  setPageCropBox(_cropDraft.pageId, { x: _cropDraft.x, y: _cropDraft.y, w: _cropDraft.w, h: _cropDraft.h });
  _cropDraft = null;
  workspace.activeTool = "hand";
  updateHistoryButtons();
  renderWorkspace();
  toast(t("toasts.pageCropped"));
}

function resetActiveCrop() {
  const pgId = _cropDraft?.pageId || workspace.activePageId;
  if (pgId) setPageCropBox(pgId, null);
  _cropDraft = null;
  workspace.activeTool = "hand";
  updateHistoryButtons();
  renderWorkspace();
  toast(t("toasts.cropReset"));
}

function cancelActiveCrop() {
  _cropDraft = null;
  workspace.activeTool = "hand";
  renderWorkspace();
}
