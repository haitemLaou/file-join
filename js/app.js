/* app.js – event wiring, keyboard shortcuts, scroll tracking, and bootstrap */
hydrateIcons();
applyTranslations(document);
initLanguageSwitchers();

/* =========================================================
   Pre-Merge Staging Event Wiring (100% Preserved)
   ========================================================= */
$("#pick").onclick = () => { insertAt = null; $("#inp").click(); };
$("#inp").onchange = e => { addFiles(e.target.files, insertAt); e.target.value = ""; insertAt = null; };
$("#pick-folder").onclick = () => { insertAt = null; $("#inp-folder").click(); };
$("#inp-folder").onchange = async e => {
  const collected = collectFolderInputEntries(e.target.files);
  e.target.value = "";
  const targetPos = insertAt;
  insertAt = null;
  await openFolderImportModal(collected.entries, {
    mode: "staging",
    insertAt: targetPos,
    rootFolders: collected.rootFolders,
    skippedSystem: collected.skippedSystem
  });
};

const dz = $("#drop");
["dragenter", "dragover"].forEach(t =>
  dz.addEventListener(t, e => {
    if ([...e.dataTransfer.types].includes("Files")) {
      e.preventDefault();
      dz.classList.add("over");
    }
  })
);
["dragleave", "drop"].forEach(t => dz.addEventListener(t, () => dz.classList.remove("over")));
dz.addEventListener("drop", async e => {
  e.preventDefault();
  e.stopPropagation();
  const collected = await collectDroppedItems(e.dataTransfer);
  if (collected.hasDirectory) {
    await openFolderImportModal(collected.entries, {
      mode: "staging",
      insertAt: null,
      rootFolders: collected.rootFolders,
      skippedSystem: collected.skippedSystem
    });
    return;
  }
  if (collected.entries.length) {
    await addFiles(collected.entries, null);
  }
});

window.addEventListener("dragover", e => e.preventDefault());
window.addEventListener("drop", async e => {
  e.preventDefault();
  if (workspace.active && workspace.format === "pdf") {
    const collected = await collectDroppedItems(e.dataTransfer);
    if (collected.hasDirectory) {
      await openFolderImportModal(collected.entries, {
        mode: "workspace",
        insertAt: workspace.pages.length,
        rootFolders: collected.rootFolders,
        skippedSystem: collected.skippedSystem
      });
      return;
    }
    if (collected.entries.length) {
      await importFilesIntoWorkspace(collected.entries.map(x => x.file), workspace.pages.length);
    }
  }
});

$("#queue-group-btn").onclick = e => {
  e.stopPropagation();
  openQueueGroupPopover($("#queue-group-btn"));
};

$("#queue-group-popover").addEventListener("click", e => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const d = btn.dataset;
  if (d.qgrpAct) {
    applyQueueGroupSelection(d.qgrpAct);
    closeQueueGroupPopover();
  } else if (d.qgrpFmt) {
    applyQueueGroupSelection("fmt", d.qgrpFmt);
    renderQueueGroupPopover();
  } else if (d.qgrpFolder !== undefined) {
    applyQueueGroupSelection("folder", d.qgrpFolder);
    renderQueueGroupPopover();
  }
});

$("#rev").onclick = () => { files.reverse(); pending = {}; showErr([]); refresh(); };
$("#clr").onclick = async () => {
  if (!files.length) return;
  const count = files.length;
  const confirmed = await showConfirmDialog({
    title: tp("confirm.clearQueueTitle", count),
    message: t("confirm.clearQueueMsg"),
    confirmText: t("confirm.clearAll"),
    cancelText: t("confirm.cancel"),
    variant: "danger",
    icon: "trash-2"
  });
  if (!confirmed) return;
  files.forEach(f => f.url && URL.revokeObjectURL(f.url));
  files = [];
  pending = {};
  custom = false;
  showErr([]);
  refresh();
  toast(t("toasts.clearedQueue"));
};

$("#fmt").onchange = () => {
  userPickedZip = $("#fmt").value === "zip";
  fmtChanged();
};
$("#fn").oninput = () => { custom = true; };
$("#rst").onclick = () => { custom = false; $("#fn").value = suggest(); };
$("#merge-btn").onclick = mergeIntoWorkspace;

const L = $("#list");
L.addEventListener("click", async e => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const d = btn.dataset;
  if (d.up !== undefined) move(+d.up, +d.up - 1);
  else if (d.dn !== undefined) move(+d.dn, +d.dn + 1);
  else if (d.del) {
    const target = files.find(f => f.id == d.del);
    if (!target) return;
    const confirmed = await showConfirmDialog({
      title: t("confirm.removeFileTitle", { name: target.name }),
      message: t("confirm.removeFileMsg"),
      confirmText: t("confirm.remove"),
      cancelText: t("confirm.cancel"),
      variant: "danger",
      icon: "trash-2"
    });
    if (!confirmed) return;
    const i = files.findIndex(f => f.id == d.del);
    if (i >= 0) {
      const [f] = files.splice(i, 1);
      f.url && URL.revokeObjectURL(f.url);
    }
    pending = {};
    showErr([]);
    refresh();
    toast(t("toasts.removedFile", { name: target.name }));
  } else if (d.at !== undefined) {
    insertAt = +d.at;
    $("#inp").click();
  }
});

L.addEventListener("change", e => {
  const qsel = e.target.dataset.qsel;
  if (qsel) {
    const target = files.find(f => f.id == qsel);
    if (target) {
      target.selected = e.target.checked;
      refresh();
    }
    return;
  }
  const r = e.target.dataset.rk;
  if (r) {
    pending[r] = e.target.value;
    applyRanks();
  }
});

L.addEventListener("dragstart", e => {
  const c = e.target.closest(".card");
  if (!c) return;
  dragId = c.dataset.id;
  c.classList.add("drag");
  e.dataTransfer.setData("text/plain", dragId);
});
L.addEventListener("dragend", () => { dragId = null; render(); });
L.addEventListener("dragover", e => { if (dragId) e.preventDefault(); });
L.addEventListener("drop", e => {
  if (!dragId) return;
  e.preventDefault();
  e.stopPropagation();
  const c = e.target.closest(".card");
  if (!c) return;
  const i = files.findIndex(f => f.id == dragId);
  const j = files.findIndex(f => f.id == c.dataset.id);
  dragId = null;
  move(i, j);
});

/* =========================================================
   Post-Merge 4-Zone Studio Event Wiring
   ========================================================= */
$("#ws-back").onclick = () => {
  requestExitWorkspaceToStaging();
};

$("#ws-fn").oninput = e => {
  workspace.filename = e.target.value;
};

$("#ws-download").onclick = exportWorkspaceDocument;
$("#ws-print").onclick = printWorkspaceDocument;
if ($("#ws-target-pill")) {
  $("#ws-target-pill").onclick = e => {
    e.stopPropagation();
    if (typeof openWorkspaceTargetsPopover === "function") {
      openWorkspaceTargetsPopover($("#ws-target-pill"));
    }
  };
}

$("#studio-mode-tabs").addEventListener("click", e => {
  const tabBtn = e.target.closest("[data-studio-tab]");
  if (!tabBtn) return;
  setTopStudioTab(tabBtn.dataset.studioTab);
});

$("#ws-grid-done-btn").onclick = exitGridOrganizerView;

$("#ws-undo").onclick = () => {
  if (undoWorkspace()) {
    if (workspace.format === "pdf") renderLeftPanel();
    renderWorkspace();
  }
};

$("#ws-redo").onclick = () => {
  if (redoWorkspace()) {
    if (workspace.format === "pdf") renderLeftPanel();
    renderWorkspace();
  }
};

$("#left-panel-close").onclick = () => setLeftPanelOpen(false);
$("#left-panel-reopen").onclick = () => setLeftPanelOpen(true);

/* Floating Quick-Tools Pill */
$("#quick-tools-pill").addEventListener("click", e => {
  const btn = e.target.closest("[data-qtool]");
  if (!btn) return;
  setActiveStudioTool(btn.dataset.qtool);
});

$("#pill-color-btn").onclick = e => {
  e.stopPropagation();
  openColorSwatchPopover($("#pill-color-btn"));
};

/* Right Utility Rail & Slide-Out Drawers */
$("#rail-btn-comments").onclick = () => toggleRightDrawer("comments");
$("#rail-btn-bookmarks").onclick = () => toggleRightDrawer("bookmarks");
$("#rail-btn-pages").onclick = () => toggleRightDrawer("pages");
$("#right-drawer-close").onclick = () => {
  workspace.rightDrawer = null;
  renderRightDrawer();
};

$("#rail-page-input").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    jumpToPageNumber(e.target.value);
    e.target.blur();
  }
});

$("#rail-prev-page").onclick = () => stepDocumentPage(-1);
$("#rail-next-page").onclick = () => stepDocumentPage(1);
$("#read-prev-page").onclick = () => stepDocumentPage(-1);
$("#read-next-page").onclick = () => stepDocumentPage(1);
$("#read-exit-btn").onclick = () => toggleReadMode(false);

$("#rail-rotate-cw").onclick = () => rotateActiveWorkspacePage(90);
$("#rail-view-btn").onclick = e => {
  e.stopPropagation();
  toggleViewSettingsPopover($("#rail-view-btn"));
};

function stepDocumentPage(delta) {
  if (!workspace.pages.length) return;
  const idx = Math.max(0, workspace.pages.findIndex(p => p.id === workspace.activePageId));
  const nextIdx = clamp(idx + delta, 0, workspace.pages.length - 1);
  jumpToPageNumber(nextIdx + 1);
}

$("#ws-zoom-in").onclick = () => {
  if (workspace.viewMode === "document") {
    workspace.zoom = clamp(Math.round((workspace.zoom + 0.15) * 100) / 100, 0.35, 3.0);
    renderWorkspace();
  } else {
    workspace.gridThumbW = clamp(workspace.gridThumbW + 24, 136, 280);
    const flow = $(".grid-flow");
    if (flow) flow.style.setProperty("--card-w", `${workspace.gridThumbW}px`);
    updateZoomUI();
  }
};

$("#ws-zoom-out").onclick = () => {
  if (workspace.viewMode === "document") {
    workspace.zoom = clamp(Math.round((workspace.zoom - 0.15) * 100) / 100, 0.35, 3.0);
    renderWorkspace();
  } else {
    workspace.gridThumbW = clamp(workspace.gridThumbW - 24, 136, 280);
    const flow = $(".grid-flow");
    if (flow) flow.style.setProperty("--card-w", `${workspace.gridThumbW}px`);
    updateZoomUI();
  }
};

$("#ws-zoom-reset").onclick = () => {
  if (workspace.viewMode === "document") {
    workspace.zoom = 1.0;
    renderWorkspace();
  } else {
    workspace.gridThumbW = 196;
    const flow = $(".grid-flow");
    if (flow) flow.style.setProperty("--card-w", "196px");
    updateZoomUI();
  }
};

/* Find Text & Tools Search */
$("#studio-search-inp").addEventListener("input", e => {
  handleStudioSearchInput(e.target.value);
});
$("#studio-search-inp").addEventListener("focus", e => {
  if (e.target.value.trim()) handleStudioSearchInput(e.target.value);
});
$("#studio-search-inp").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    stepSearchMatch(e.shiftKey ? -1 : 1);
  } else if (e.key === "Escape") {
    e.preventDefault();
    clearStudioSearch();
    e.target.blur();
  }
});
$("#studio-search-prev").onclick = () => stepSearchMatch(-1);
$("#studio-search-next").onclick = () => stepSearchMatch(1);
$("#studio-search-clear").onclick = () => clearStudioSearch();

/* Active Page Scroll Sync */
let _scrollTick = null;
$("#studio-stage-scroll").addEventListener("scroll", () => {
  if (!workspace.active || workspace.format !== "pdf" || workspace.viewMode !== "document" || !workspace.viewSettings.continuousScroll) return;
  if (_scrollTick) return;
  _scrollTick = requestAnimationFrame(() => {
    _scrollTick = null;
    const sc = $("#studio-stage-scroll");
    const scRect = sc.getBoundingClientRect();
    const midY = scRect.top + scRect.height * 0.35;
    let bestId = null;
    let bestDist = Infinity;
    $$(".doc-page-wrapper").forEach(w => {
      const r = w.getBoundingClientRect();
      const center = (r.top + r.bottom) / 2;
      const dist = Math.abs(center - midY);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = w.dataset.pageId;
      }
    });
    if (bestId && bestId !== workspace.activePageId) {
      workspace.activePageId = bestId;
      refreshWorkspaceMeta();
      $$(".doc-page-shell.active-page-ring").forEach(s => s.classList.toggle("active-page-ring", s.dataset.pageId === bestId));
      $$(".drawer-page-item").forEach(d => d.classList.toggle("active", d.dataset.pageId === bestId));
    }
  });
});

/* Modal Close Wiring */
$("#studio-modal-close").onclick = closeStudioModal;
$("#studio-modal-backdrop").addEventListener("click", e => {
  if (e.target === $("#studio-modal-backdrop")) closeStudioModal();
});

/* =========================================================
   Insert Popover & File Import Handlers
   ========================================================= */
$("#ins-blank-btn").onclick = () => {
  const idx = workspace.pendingInsertAt ?? workspace.pages.length;
  closeInsertPopover();
  insertBlankPageAt(idx);
  updateHistoryButtons();
  renderWorkspace();
  toast(t("toasts.insertedBlankPage", { pos: idx + 1 }));
};

$("#ins-file-btn").onclick = () => {
  closeInsertPopover();
  $("#ws-import-inp").click();
};

$("#ins-folder-btn").onclick = () => {
  closeInsertPopover();
  $("#ws-import-folder-inp").click();
};

$("#ws-import-inp").onchange = async e => {
  const idx = workspace.pendingInsertAt ?? workspace.pages.length;
  const picked = e.target.files;
  await importFilesIntoWorkspace(picked, idx);
  e.target.value = "";
};

$("#ws-import-folder-inp").onchange = async e => {
  const idx = workspace.pendingInsertAt ?? workspace.pages.length;
  const collected = collectFolderInputEntries(e.target.files);
  e.target.value = "";
  await openFolderImportModal(collected.entries, {
    mode: "workspace",
    insertAt: idx,
    rootFolders: collected.rootFolders,
    skippedSystem: collected.skippedSystem
  });
};

async function importFilesIntoWorkspace(fileList, atIndex) {
  if (!fileList || !fileList.length) return;
  showBusy(t("workspace.busyImportingTitle"), t("workspace.busyImportingSub"), 0);
  try {
    const detected = [];
    const skipped = [];
    for (const f of [...fileList]) {
      const d = await detect(f);
      if (["pdf", "img", "txt", "csv"].includes(d.kind) && !d.bad) {
        detected.push({ id: ++uid, file: f, name: f.name, size: f.size, ...d });
      } else {
        const badMsg = d.badKey ? t(d.badKey, d.badParams || {}) : (d.bad || t("toasts.unsupportedPdfInsert"));
        skipped.push(`${f.name}: ${badMsg}`);
      }
    }
    if (detected.length) {
      const newPages = await ingestFilesAsPdfSources(detected, (p, sub) => updateBusy(p, sub));
      insertPagesAt(atIndex, newPages);
      updateHistoryButtons();
      await renderWorkspace();
      const unit = newPages.length === 1 ? t("confirm.pageUnitOne") : t("confirm.pageUnitOther");
      toast(t("toasts.insertedPages", {
        count: newPages.length,
        unit,
        pos: clamp(atIndex, 0, workspace.pages.length) + 1
      }));
    }
    if (skipped.length) {
      toast(skipped[0], "err", 4200);
    }
  } catch (err) {
    toast(t("toasts.importFailed", { err: err.message || err }), "err", 4200);
  } finally {
    hideBusy();
  }
}

document.addEventListener("click", e => {
  const pop = $("#insert-popover");
  if (pop && !pop.classList.contains("hide") && !pop.contains(e.target) && !e.target.closest("#ws-add") && !e.target.closest(".insert-plus-btn") && !e.target.closest(".doc-insert-pill") && !e.target.closest("#pd-add-btn")) {
    closeInsertPopover();
  }
  const vp = $("#view-settings-popover");
  if (vp && !vp.classList.contains("hide") && !vp.contains(e.target) && !e.target.closest("#rail-view-btn")) {
    vp.classList.add("hide");
  }
  const cp = $("#color-popover");
  if (cp && !cp.classList.contains("hide") && !cp.contains(e.target) && !e.target.closest("#pill-color-btn")) {
    cp.classList.add("hide");
  }
  const po = $("#pages-overflow-popover");
  if (po && !po.classList.contains("hide") && !po.contains(e.target) && !e.target.closest("#pd-more-btn")) {
    po.classList.add("hide");
  }
  const sd = $("#studio-search-dropdown");
  if (sd && !sd.classList.contains("hide") && !e.target.closest("#studio-search-wrap")) {
    sd.classList.add("hide");
  }
  const qgp = $("#queue-group-popover");
  if (qgp && !qgp.classList.contains("hide") && !qgp.contains(e.target) && !e.target.closest("#queue-group-btn")) {
    closeQueueGroupPopover();
  }
  const wtp = $("#ws-targets-popover");
  if (wtp && !wtp.classList.contains("hide") && !wtp.contains(e.target) && !e.target.closest("#ws-target-pill")) {
    if (typeof closeWorkspaceTargetsPopover === "function") closeWorkspaceTargetsPopover();
  }
});

document.addEventListener("fullscreenchange", () => {
  const vp = $("#view-settings-popover");
  if (vp && !vp.classList.contains("hide")) renderViewSettingsPopover();
});

/* Global Keyboard Shortcuts (Preview Lightbox, Ctrl+F, Ctrl+P, Undo/Redo, Delete, Escape, Pagination) */
const NON_TEXT_INPUT_TYPES = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"]);

document.addEventListener("keydown", e => {
  if (typeof isConfirmDialogOpen === "function" && isConfirmDialogOpen()) return;
  if (typeof isPasteChoiceModalOpen === "function" && isPasteChoiceModalOpen()) return;

  if (typeof isFolderPreviewOpen === "function" && isFolderPreviewOpen()) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeFolderFilePreview();
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      navigateFolderPreview(-1);
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      navigateFolderPreview(1);
      return;
    }
    if (e.key === " " || e.code === "Space") {
      const act = document.activeElement;
      const typing = act && ((act.tagName === "INPUT" && act.type !== "checkbox") || act.tagName === "TEXTAREA" || act.isContentEditable);
      if (!typing) {
        e.preventDefault();
        toggleCurrentFolderPreviewSelection();
      }
      return;
    }
    return;
  }

  if (e.key === "Escape") {
    const modal = $("#studio-modal-backdrop");
    if (modal && !modal.classList.contains("hide")) {
      closeStudioModal();
      return;
    }
    const qgp = $("#queue-group-popover");
    if (qgp && !qgp.classList.contains("hide")) {
      closeQueueGroupPopover();
      if (!workspace.active) return;
    }
  }
  if (!workspace.active) return;

  const activeEl = document.activeElement;
  const isTextInput = activeEl && activeEl.tagName === "INPUT" && !NON_TEXT_INPUT_TYPES.has((activeEl.type || "text").toLowerCase());
  const isTyping = Boolean(activeEl && (
    isTextInput ||
    activeEl.tagName === "TEXTAREA" ||
    activeEl.isContentEditable ||
    activeEl.closest?.("[contenteditable='true']")
  ));
  const mod = e.ctrlKey || e.metaKey;

  if (mod && workspace.format === "pdf" && e.key.toLowerCase() === "f") {
    e.preventDefault();
    const inp = $("#studio-search-inp");
    if (inp) { inp.focus(); inp.select(); }
    return;
  }

  if (mod && workspace.format === "pdf" && e.key.toLowerCase() === "p") {
    e.preventDefault();
    printWorkspaceDocument();
    return;
  }

  if (e.key === "Escape") {
    if (workspace.viewSettings.readMode) {
      toggleReadMode(false);
      return;
    }
    if (!$("#studio-modal-backdrop").classList.contains("hide")) {
      closeStudioModal();
      return;
    }
    closeInsertPopover();
    closeActiveInlineEditor();
    if (typeof discardEmptyAddedBoxes === "function") discardEmptyAddedBoxes();
    closeOpenCommentPopover();
    $("#view-settings-popover")?.classList.add("hide");
    $("#color-popover")?.classList.add("hide");
    $("#pages-overflow-popover")?.classList.add("hide");
    $("#studio-search-dropdown")?.classList.add("hide");
    if (typeof closeWorkspaceTargetsPopover === "function") closeWorkspaceTargetsPopover();
    if (workspace.activeTool === "crop") {
      cancelActiveCrop();
      return;
    }
    if (workspace.activeTool !== "hand") {
      workspace.pendingSignatureStamp = null;
      setActiveStudioTool("hand");
    }
    return;
  }

  if (mod && !isTyping) {
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) {
      e.preventDefault();
      if (undoWorkspace()) {
        if (workspace.format === "pdf") renderLeftPanel();
        renderWorkspace();
      }
      return;
    }
    if (k === "y" || (k === "z" && e.shiftKey)) {
      e.preventDefault();
      if (redoWorkspace()) {
        if (workspace.format === "pdf") renderLeftPanel();
        renderWorkspace();
      }
      return;
    }
  }

  if ((e.key === "Delete" || e.key === "Backspace") && !isTyping) {
    const studioModal = $("#studio-modal-backdrop");
    if (studioModal && !studioModal.classList.contains("hide")) return;

    if (workspace.selectedItem) {
      e.preventDefault();
      requestDeleteSelectedElement();
      return;
    }
    if (workspace.format === "pdf") {
      if (workspace.selectedPageIds.length > 0) {
        e.preventDefault();
        requestDeleteSelectedPages([...workspace.selectedPageIds]);
        return;
      }
      if (workspace.activePageId && workspace.pages.length > 0) {
        e.preventDefault();
        requestDeletePageById(workspace.activePageId);
        return;
      }
    }
  }

  if (!isTyping && workspace.format === "pdf" && workspace.viewMode === "document" && !workspace.viewSettings.continuousScroll) {
    if (e.key === "PageDown" || e.key === "ArrowRight") {
      e.preventDefault();
      stepDocumentPage(1);
    } else if (e.key === "PageUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      stepDocumentPage(-1);
    }
  }
});

window.addEventListener("filejoin:langchange", async () => {
  refresh();

  if (typeof renderStagingTargetsCard === "function") renderStagingTargetsCard();
  if (typeof refreshOpenFolderModalLanguage === "function") {
    refreshOpenFolderModalLanguage();
  }

  if (workspace.active) {
    const stageScroll = $("#studio-stage-scroll");
    const prevScroll = stageScroll ? stageScroll.scrollTop : 0;
    if (workspace.format === "pdf") {
      renderLeftPanel();
    }
    await renderWorkspace();
    if (typeof renderWorkspaceTargetsPopoverIfOpen === "function") renderWorkspaceTargetsPopoverIfOpen();
    if (typeof evaluateWorkspaceTargetsNow === "function") evaluateWorkspaceTargetsNow();
    if (stageScroll) stageScroll.scrollTop = prevScroll;

    const searchInp = $("#studio-search-inp");
    if (searchInp && searchInp.value.trim()) {
      handleStudioSearchInput(searchInp.value);
    }
  }
});

refresh();
