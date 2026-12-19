/* pdf-pages-drawer.js – Right Slide-Out Drawers (Pages Thumbnails, Bookmarks Outline, Comments List) */

let _drawerDragPageId = null;
let _commentsFilter = "all"; // "all" | "open" | "resolved"

function toggleRightDrawer(name) {
  workspace.rightDrawer = workspace.rightDrawer === name ? null : name;
  renderRightDrawer();
}

function refreshRightDrawerIfOpen() {
  updateCommentsRailBadge();
  if (workspace.rightDrawer) renderRightDrawer();
}

function updateCommentsRailBadge() {
  const badge = $("#rail-comments-badge");
  if (!badge) return;
  let openCount = 0;
  for (const pg of workspace.pages) {
    for (const c of (pg.annotations?.comments || [])) {
      if (!c.resolved) openCount++;
    }
  }
  badge.textContent = String(openCount);
  badge.classList.toggle("hide", openCount === 0);
}

function syncRightRailButtons() {
  $$(".rail-btn[data-drawer]").forEach(b => {
    b.classList.toggle("active", workspace.rightDrawer === b.dataset.drawer);
  });
  updateCommentsRailBadge();
}

async function renderRightDrawer() {
  const drawer = $("#right-drawer");
  const titleEl = $("#right-drawer-title");
  const headActEl = $("#right-drawer-head-actions");
  const subheadEl = $("#right-drawer-subhead");
  const bodyEl = $("#right-drawer-body");
  if (!drawer) return;

  syncRightRailButtons();

  if (!workspace.rightDrawer || !workspace.active || workspace.format !== "pdf" || workspace.viewMode === "grid") {
    drawer.classList.add("hide");
    return;
  }

  drawer.classList.remove("hide");
  headActEl.innerHTML = "";
  subheadEl.innerHTML = "";
  subheadEl.classList.add("hide");
  bodyEl.innerHTML = "";

  if (workspace.rightDrawer === "pages") {
    titleEl.textContent = t("pagesDrawer.pagesHeading", { count: workspace.pages.length });
    renderPagesDrawerContent(headActEl, subheadEl, bodyEl);
  } else if (workspace.rightDrawer === "bookmarks") {
    titleEl.textContent = t("pagesDrawer.bookmarksHeading");
    await renderBookmarksDrawerContent(headActEl, bodyEl);
  } else if (workspace.rightDrawer === "comments") {
    titleEl.textContent = t("pagesDrawer.commentsHeading");
    renderCommentsDrawerContent(headActEl, subheadEl, bodyEl);
  }
}

/* =========================================================
   1. Pages Thumbnail Drawer
   ========================================================= */
function renderPagesDrawerContent(headActEl, subheadEl, bodyEl) {
  headActEl.innerHTML = `
    <button type="button" class="btn-icon btn-xs" id="pd-add-btn" title="${esc(t("pagesDrawer.insertPageOrFileTitle"))}">${iconSvg("plus", 14)}</button>
    <button type="button" class="btn-icon btn-xs" id="pd-more-btn" title="${esc(t("pagesDrawer.pageActionsTitle"))}">${iconSvg("more-horizontal", 14)}</button>
  `;

  subheadEl.classList.remove("hide");
  const selCount = workspace.selectedPageIds.length;
  subheadEl.innerHTML = `
    <span class="sub" style="font-weight:600;white-space:nowrap">${esc(t("pagesDrawer.sizeLabel"))}</span>
    <input type="range" id="pd-size-slider" min="96" max="204" value="${workspace.pagesDrawerThumbW}" style="flex:1;accent-color:var(--blue)">
    ${selCount ? `<span class="count-badge" style="font-size:11px">${esc(t("pagesDrawer.selectedBadge", { count: selCount }))}</span>` : ""}
  `;

  $("#pd-add-btn").onclick = e => {
    e.stopPropagation();
    const activeIdx = workspace.pages.findIndex(p => p.id === workspace.activePageId);
    openInsertPopover($("#pd-add-btn"), activeIdx >= 0 ? activeIdx + 1 : workspace.pages.length);
  };

  $("#pd-more-btn").onclick = e => {
    e.stopPropagation();
    openPagesOverflowMenu($("#pd-more-btn"));
  };

  $("#pd-size-slider").oninput = e => {
    workspace.pagesDrawerThumbW = Number(e.target.value) || 152;
    $$(".drawer-thumb-sheet").forEach(sh => {
      const ratio = Number(sh.dataset.aspect) || 0.707;
      sh.style.width = `${workspace.pagesDrawerThumbW}px`;
      sh.style.height = `${Math.round(workspace.pagesDrawerThumbW / ratio)}px`;
    });
  };

  if (!workspace.pages.length) {
    bodyEl.innerHTML = `<div class="sub" style="text-align:center;padding:24px 8px">${esc(t("pagesDrawer.noPages"))}</div>`;
    return;
  }

  const list = document.createElement("div");
  list.className = "drawer-pages-list";
  const selectedSet = new Set(workspace.selectedPageIds);

  workspace.pages.forEach((pg, idx) => {
    ensurePageModel(pg);
    const eff = getEffectivePageSize(pg);
    const aspect = eff.widthPt / Math.max(1, eff.heightPt);
    const wPx = workspace.pagesDrawerThumbW;
    const hPx = Math.round(wPx / aspect);

    const item = document.createElement("div");
    item.className = "drawer-page-item" + (workspace.activePageId === pg.id ? " active" : "");
    item.draggable = true;
    item.dataset.pageId = pg.id;

    const canDeletePage = workspace.pages.length > 1;
    const delTitle = canDeletePage ? t("workspace.deletePageNTitle", { page: idx + 1 }) : t("confirm.lastPageTooltip");
    item.innerHTML = `
      <div class="drawer-thumb-wrap">
        <div class="drawer-thumb-sheet" data-aspect="${aspect.toFixed(4)}" style="width:${wPx}px;height:${hPx}px">
          <input type="checkbox" class="drawer-page-chk" ${selectedSet.has(pg.id) ? "checked" : ""} aria-label="${esc(t("pagesDrawer.selectPageAria", { page: idx + 1 }))}">
          <canvas data-drawer-thumb="${pg.id}"></canvas>
        </div>
        <span class="drawer-page-num">${idx + 1}</span>
      </div>
      <div class="drawer-mini-actions">
        <button type="button" class="drawer-mini-btn rot-cw" title="${esc(t("pagesDrawer.rotCwTitle"))}">${iconSvg("rotate-cw", 12)}</button>
        <button type="button" class="drawer-mini-btn rot-ccw" title="${esc(t("pagesDrawer.rotCcwTitle"))}">${iconSvg("rotate-ccw", 12)}</button>
        <button type="button" class="drawer-mini-btn del" ${!canDeletePage ? "disabled" : ""} title="${esc(delTitle)}" aria-label="${esc(delTitle)}">${iconSvg("trash-2", 12)}</button>
      </div>
    `;

    item.querySelector(".drawer-page-chk").addEventListener("click", e => e.stopPropagation());
    item.querySelector(".drawer-page-chk").addEventListener("change", e => {
      if (e.target.checked) {
        if (!workspace.selectedPageIds.includes(pg.id)) workspace.selectedPageIds.push(pg.id);
      } else {
        workspace.selectedPageIds = workspace.selectedPageIds.filter(id => id !== pg.id);
      }
      renderPagesDrawerContent(headActEl, subheadEl, bodyEl);
    });

    item.addEventListener("click", e => {
      if (e.target.closest("button") || e.target.closest("input")) return;
      jumpToPageNumber(idx + 1);
    });

    item.querySelector(".rot-cw").onclick = async e => {
      e.stopPropagation();
      rotatePageById(pg.id, 90);
      updateHistoryButtons();
      await renderWorkspace();
    };
    item.querySelector(".rot-ccw").onclick = async e => {
      e.stopPropagation();
      rotatePageById(pg.id, 270);
      updateHistoryButtons();
      await renderWorkspace();
    };
    item.querySelector(".del").onclick = e => {
      e.stopPropagation();
      requestDeletePageById(pg.id);
    };

    // Drag & drop reordering synchronized with workspace-state.js
    item.addEventListener("dragstart", e => {
      _drawerDragPageId = pg.id;
      item.style.opacity = "0.4";
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", pg.id);
    });
    item.addEventListener("dragend", () => {
      _drawerDragPageId = null;
      item.style.opacity = "";
      $$(".drawer-page-item").forEach(el => el.classList.remove("drag-over-top", "drag-over-bottom"));
    });
    item.addEventListener("dragover", e => {
      if (!_drawerDragPageId || _drawerDragPageId === pg.id) return;
      e.preventDefault();
      const r = item.getBoundingClientRect();
      const after = (e.clientY - r.top) > r.height / 2;
      item.classList.toggle("drag-over-bottom", after);
      item.classList.toggle("drag-over-top", !after);
    });
    item.addEventListener("dragleave", () => {
      item.classList.remove("drag-over-top", "drag-over-bottom");
    });
    item.addEventListener("drop", async e => {
      if (!_drawerDragPageId || _drawerDragPageId === pg.id) return;
      e.preventDefault();
      e.stopPropagation();
      const r = item.getBoundingClientRect();
      const after = (e.clientY - r.top) > r.height / 2;
      const fromIdx = workspace.pages.findIndex(p => p.id === _drawerDragPageId);
      let toIdx = workspace.pages.findIndex(p => p.id === pg.id);
      if (fromIdx === -1 || toIdx === -1) return;
      if (after && fromIdx > toIdx) toIdx += 1;
      if (!after && fromIdx < toIdx) toIdx -= 1;
      _drawerDragPageId = null;
      if (movePage(fromIdx, clamp(toIdx, 0, workspace.pages.length - 1))) {
        updateHistoryButtons();
        await renderWorkspace();
      }
    });

    list.appendChild(item);
  });

  bodyEl.appendChild(list);

  // Render composite thumbnails sequentially
  (async () => {
    for (let i = 0; i < workspace.pages.length; i++) {
      if (workspace.rightDrawer !== "pages") break;
      const pg = workspace.pages[i];
      const canvas = bodyEl.querySelector(`canvas[data-drawer-thumb="${pg.id}"]`);
      if (!canvas) continue;
      const comp = await renderCompositePageCanvas(pg, i, workspace.pages.length, 0.34);
      canvas.width = comp.width;
      canvas.height = comp.height;
      canvas.getContext("2d").drawImage(comp, 0, 0);
    }
  })();
}

function openPagesOverflowMenu(anchorEl) {
  const pop = $("#pages-overflow-popover");
  if (!pop) return;
  const selCount = workspace.selectedPageIds.length;
  const allSel = selCount === workspace.pages.length && workspace.pages.length > 0;

  pop.innerHTML = `
    <div class="popover-title">${esc(t("pagesDrawer.pageActionsPopTitle"))}</div>
    <button type="button" class="popover-item" id="pom-rev">
      ${iconSvg("arrow-up-down", 14)}
      <div class="pop-item-title">${esc(t("pagesDrawer.reverseOrder"))}</div>
    </button>
    <button type="button" class="popover-item" id="pom-selall">
      ${iconSvg("check-square", 14)}
      <div class="pop-item-title">${esc(allSel ? t("pagesDrawer.deselectAll") : t("pagesDrawer.selectAll"))}</div>
    </button>
    ${selCount ? `
      <button type="button" class="popover-item" id="pom-rot">
        ${iconSvg("rotate-cw", 14)}
        <div class="pop-item-title">${esc(t("pagesDrawer.rotateSelected", { count: selCount }))}</div>
      </button>
    ` : ""}
    <button type="button" class="popover-item" id="pom-ext">
      ${iconSvg("scissors", 14)}
      <div class="pop-item-title">${esc(selCount ? t("pagesDrawer.extractSelected", { count: selCount }) : t("pagesDrawer.extractPages"))}</div>
    </button>
    ${selCount ? (() => {
      const onlyOne = workspace.pages.length <= 1;
      const allSelected = selCount >= workspace.pages.length;
      const delDisabled = onlyOne || allSelected;
      const delTitle = onlyOne
        ? t("confirm.lastPageTooltip")
        : allSelected
          ? t("confirm.keepOnePageTooltip")
          : t("confirm.deletePagesTitle", { count: selCount });
      return `
      <button type="button" class="popover-item" id="pom-del" style="color:var(--err)" ${delDisabled ? "disabled" : ""} title="${esc(delTitle)}">
        ${iconSvg("trash-2", 14)}
        <div class="pop-item-title">${esc(t("pagesDrawer.deleteSelected", { count: selCount }))}</div>
      </button>
    `;
    })() : ""}
  `;

  pop.classList.remove("hide");
  const r = anchorEl.getBoundingClientRect();
  const isRtl = document.documentElement.dir === "rtl";
  pop.style.left = `${clamp(isRtl ? r.left : r.right - 220, 10, window.innerWidth - 254)}px`;
  pop.style.top = `${r.bottom + 6}px`;

  $("#pom-rev").onclick = async () => {
    pop.classList.add("hide");
    if (reverseWorkspacePages()) {
      updateHistoryButtons();
      await renderWorkspace();
      toast(t("toasts.reversedPages"));
    }
  };
  $("#pom-selall").onclick = () => {
    pop.classList.add("hide");
    workspace.selectedPageIds = allSel ? [] : workspace.pages.map(p => p.id);
    renderRightDrawer();
  };
  if ($("#pom-rot")) {
    $("#pom-rot").onclick = async () => {
      pop.classList.add("hide");
      if (rotateSelectedPages(workspace.selectedPageIds, 90)) {
        updateHistoryButtons();
        await renderWorkspace();
      }
    };
  }
  $("#pom-ext").onclick = () => {
    pop.classList.add("hide");
    let defRange = null;
    if (selCount) {
      const nums = workspace.selectedPageIds
        .map(id => workspace.pages.findIndex(p => p.id === id) + 1)
        .filter(n => n > 0)
        .sort((a, b) => a - b);
      defRange = nums.join(", ");
    }
    openExtractPagesModal(defRange);
  };
  if ($("#pom-del")) {
    $("#pom-del").onclick = () => {
      pop.classList.add("hide");
      requestDeleteSelectedPages([...workspace.selectedPageIds]);
    };
  }
}

/* =========================================================
   2. Bookmarks / PDF Outline Drawer
   ========================================================= */
async function renderBookmarksDrawerContent(headActEl, bodyEl) {
  headActEl.innerHTML = `<button type="button" class="btn-outline btn-xs" id="bm-add-cur" title="${esc(t("pagesDrawer.bookmarkCurrentTitle"))}">${iconSvg("plus", 12)} ${esc(t("pagesDrawer.addBookmarkBtn"))}</button>`;
  $("#bm-add-cur").onclick = () => {
    const pgIdx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
    const pg = workspace.pages[pgIdx];
    if (!pg) return;
    const title = prompt(t("pagesDrawer.bookmarkPrompt"), t("pagesDrawer.pageLabel", { page: pgIdx + 1 }));
    if (!title || !title.trim()) return;
    pushHistory();
    workspace.customBookmarks.push({ id: nextId("bm"), title: title.trim(), pageId: pg.id });
    updateHistoryButtons();
    renderRightDrawer();
  };

  bodyEl.innerHTML = `<div class="sub" style="padding:12px">${esc(t("pagesDrawer.loadingOutline"))}</div>`;
  const outline = await extractWorkspaceOutlines();
  if (workspace.rightDrawer !== "bookmarks") return;

  bodyEl.innerHTML = "";
  const custom = workspace.customBookmarks || [];

  if (custom.length) {
    const lbl = document.createElement("div");
    lbl.className = "lp-section-label";
    lbl.textContent = t("pagesDrawer.customBookmarks");
    bodyEl.appendChild(lbl);

    for (const bm of custom) {
      const idx = workspace.pages.findIndex(p => p.id === bm.pageId);
      const row = document.createElement("div");
      row.style.display = "flex";
      row.style.alignItems = "center";
      row.style.gap = "4px";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "outline-item";
      btn.innerHTML = `<span>${esc(bm.title)}</span><span class="sub">${idx >= 0 ? `p.${idx + 1}` : "—"}</span>`;
      btn.onclick = () => { if (idx >= 0) jumpToPageNumber(idx + 1); };
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-icon btn-xs";
      del.innerHTML = iconSvg("x", 12);
      del.onclick = async () => {
        const ok = await showConfirmDialog({
          title: t("confirm.deleteBookmarkTitle", { title: bm.title }),
          message: t("confirm.deleteBookmarkMsg"),
          confirmText: t("confirm.delete"),
          cancelText: t("confirm.cancel"),
          variant: "danger",
          icon: "trash-2"
        });
        if (!ok) return;
        pushHistory();
        workspace.customBookmarks = workspace.customBookmarks.filter(x => x.id !== bm.id);
        updateHistoryButtons();
        renderRightDrawer();
        showWorkspaceUndoToast(t("toasts.bookmarkDeleted"));
      };
      row.appendChild(btn);
      row.appendChild(del);
      bodyEl.appendChild(row);
    }
  }

  const pdfLbl = document.createElement("div");
  pdfLbl.className = "lp-section-label";
  pdfLbl.style.marginTop = custom.length ? "10px" : "0";
  pdfLbl.textContent = t("pagesDrawer.pdfOutline");
  bodyEl.appendChild(pdfLbl);

  if (!outline.length) {
    const empty = document.createElement("div");
    empty.className = "sub";
    empty.style.padding = "8px 4px";
    empty.textContent = t("pagesDrawer.noOutline");
    bodyEl.appendChild(empty);
    return;
  }

  const renderTree = (items) => {
    for (const it of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "outline-item";
      btn.style.paddingInlineStart = `${8 + it.depth * 14}px`;
      btn.innerHTML = `<span>${esc(it.title)}</span><span class="sub">${it.pageNum ? `p.${it.pageNum}` : ""}</span>`;
      btn.onclick = () => {
        if (it.pageNum) jumpToPageNumber(it.pageNum);
      };
      bodyEl.appendChild(btn);
      if (it.children && it.children.length) renderTree(it.children);
    }
  };
  renderTree(outline);
}

/* =========================================================
   3. Comments List Drawer
   ========================================================= */
function renderCommentsDrawerContent(headActEl, subheadEl, bodyEl) {
  headActEl.innerHTML = `<button type="button" class="btn-outline btn-xs" id="cm-add-mode">${iconSvg("plus", 12)} ${esc(t("pagesDrawer.addBookmarkBtn"))}</button>`;
  $("#cm-add-mode").onclick = () => {
    setActiveStudioTool("comment");
    toast(t("toasts.clickPageComment"));
  };

  subheadEl.classList.remove("hide");
  subheadEl.innerHTML = `
    <div class="segmented segmented-xs" id="cm-filter-seg" style="width:100%;justify-content:center">
      <button type="button" class="seg-btn ${_commentsFilter === "all" ? "active" : ""}" data-cmf="all">${esc(t("pagesDrawer.filterAll"))}</button>
      <button type="button" class="seg-btn ${_commentsFilter === "open" ? "active" : ""}" data-cmf="open">${esc(t("pagesDrawer.filterOpen"))}</button>
      <button type="button" class="seg-btn ${_commentsFilter === "resolved" ? "active" : ""}" data-cmf="resolved">${esc(t("pagesDrawer.filterResolved"))}</button>
    </div>
  `;
  $("#cm-filter-seg").addEventListener("click", e => {
    const b = e.target.closest("[data-cmf]");
    if (!b) return;
    _commentsFilter = b.dataset.cmf;
    renderRightDrawer();
  });

  const all = [];
  workspace.pages.forEach((pg, idx) => {
    for (const cm of (pg.annotations?.comments || [])) {
      if (_commentsFilter === "open" && cm.resolved) continue;
      if (_commentsFilter === "resolved" && !cm.resolved) continue;
      all.push({ pg, pageNum: idx + 1, cm });
    }
  });

  if (!all.length) {
    bodyEl.innerHTML = `<div class="sub" style="text-align:center;padding:24px 10px">${esc(t("pagesDrawer.noComments"))}</div>`;
    return;
  }

  for (const entry of all) {
    const card = document.createElement("div");
    card.className = "comment-card" + (entry.cm.resolved ? " resolved" : "");
    card.innerHTML = `
      <div class="comment-card-head">
        <span><strong>${esc(t("pagesDrawer.pageLabel", { page: entry.pageNum }))}</strong> · ${esc(entry.cm.createdAt || "")}</span>
        <div class="row" style="gap:3px">
          <button type="button" class="btn-icon btn-xs cm-res" title="${esc(entry.cm.resolved ? t("edit.reopen") : t("edit.resolve"))}">${iconSvg("check", 12)}</button>
          <button type="button" class="btn-icon btn-xs cm-del" title="${esc(t("edit.deleteBtnTitle"))}">${iconSvg("trash-2", 12)}</button>
        </div>
      </div>
      <div class="comment-card-body" dir="auto">${entry.cm.text ? esc(entry.cm.text) : `<span class="muted">${esc(t("pagesDrawer.emptyComment"))}</span>`}</div>
    `;

    card.addEventListener("click", async e => {
      if (e.target.closest("button")) return;
      _openCommentId = entry.cm.id;
      workspace.selectedItem = { kind: "comment", pageId: entry.pg.id, id: entry.cm.id };
      await jumpToPageNumber(entry.pageNum);
      await refreshAllDocOverlays();
    });
    card.querySelector(".cm-res").onclick = e => {
      e.stopPropagation();
      pushHistory();
      entry.cm.resolved = !entry.cm.resolved;
      updateHistoryButtons();
      refreshAllDocOverlays();
      refreshRightDrawerIfOpen();
    };
    card.querySelector(".cm-del").onclick = e => {
      e.stopPropagation();
      workspace.selectedItem = { kind: "comment", pageId: entry.pg.id, id: entry.cm.id };
      requestDeleteSelectedElement();
    };
    bodyEl.appendChild(card);
  }
}
