/* target-advisor.js – Output Constraints (Max Size, Page Count, No Blank Pages) & Remediation Advisor */

const TARGET_ADVISOR_STORAGE_KEY = "filejoin_output_targets";

const outputTargets = (() => {
  const defaults = {
    maxSizeEnabled: false,
    maxSizeValue: 5,
    maxSizeUnit: "MB",      // "KB" | "MB"
    maxPagesEnabled: false,
    maxPages: 10,
    minPagesEnabled: false,
    minPages: 1,
    noBlankPages: false,
    rememberPreset: true
  };
  try {
    const raw = localStorage.getItem(TARGET_ADVISOR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...defaults, ...parsed };
    }
  } catch { /* ignore */ }
  return defaults;
})();

const _stagingPdfPageCache = new WeakMap();
let _stagingTargetOpen = false;
let _stagingEvalTimer = null;
let _stagingEvalSeq = 0;

let _wsEvalTimer = null;
let _wsEvalSeq = 0;
let _wsEvalInFlight = null; // { key, promise }
let _lastWsCompileKey = "";
let _lastWsCompiledSize = 0;
let _lastWsBlankKey = "";
let _lastWsBlankPages = [];
let _heavyPageWeights = new Map();

function resetWorkspaceTargetCache() {
  clearTimeout(_wsEvalTimer);
  _wsEvalTimer = null;
  _wsEvalSeq++;
  _wsEvalInFlight = null;
  _lastWsCompileKey = "";
  _lastWsCompiledSize = 0;
  _lastWsBlankKey = "";
  _lastWsBlankPages = [];
  _heavyPageWeights = new Map();
}

function saveOutputTargets() {
  try {
    if (outputTargets.rememberPreset) {
      localStorage.setItem(TARGET_ADVISOR_STORAGE_KEY, JSON.stringify(outputTargets));
    } else {
      localStorage.removeItem(TARGET_ADVISOR_STORAGE_KEY);
    }
  } catch { /* ignore */ }
}

function setOutputTargets(partial = {}, options = {}) {
  Object.assign(outputTargets, partial);
  saveOutputTargets();
  if (options.refreshStaging !== false) {
    renderStagingTargetsCard();
    scheduleStagingTargetEvaluation();
  }
  if (workspace.active && options.refreshWorkspace !== false) {
    renderWorkspaceTargetsPopoverIfOpen();
    scheduleWorkspaceTargetEvaluation(Boolean(options.immediate));
  }
}

function resetOutputTargets() {
  setOutputTargets({
    maxSizeEnabled: false,
    maxSizeValue: 5,
    maxSizeUnit: "MB",
    maxPagesEnabled: false,
    maxPages: 10,
    minPagesEnabled: false,
    minPages: 1,
    noBlankPages: false
  }, { immediate: true });
}

function getTargetMaxSizeBytes() {
  if (!outputTargets.maxSizeEnabled) return null;
  const val = Math.max(0.1, Number(outputTargets.maxSizeValue) || 1);
  return outputTargets.maxSizeUnit === "KB" ? Math.round(val * 1024) : Math.round(val * 1048576);
}

function getActiveTargetsCount() {
  let c = 0;
  if (outputTargets.maxSizeEnabled) c++;
  if (outputTargets.maxPagesEnabled) c++;
  if (outputTargets.minPagesEnabled) c++;
  if (outputTargets.noBlankPages) c++;
  return c;
}

function formatTargetsSummaryText() {
  const parts = [];
  if (outputTargets.maxSizeEnabled) parts.push(`≤ ${outputTargets.maxSizeValue} ${outputTargets.maxSizeUnit}`);
  if (outputTargets.maxPagesEnabled) parts.push(`≤ ${outputTargets.maxPages} p.`);
  if (outputTargets.minPagesEnabled) parts.push(`≥ ${outputTargets.minPages} p.`);
  if (outputTargets.noBlankPages) parts.push(t("targets.blankLikelyTag"));
  return parts.length ? parts.join(" · ") : t("targets.noLimitsSummary");
}

function renderTargetsFormFieldsHtml(prefix) {
  const presets = [2, 5, 10, 25];
  return `
    <div class="targets-preset-row">
      <span class="sub" style="font-weight:700">${esc(t("targets.maxSizeLabel"))}:</span>
      ${presets.map(mb => `
        <button type="button" class="fi-ext-chip ${outputTargets.maxSizeEnabled && outputTargets.maxSizeUnit === "MB" && Number(outputTargets.maxSizeValue) === mb ? "active" : ""}" data-tgt-preset-mb="${mb}">${mb} MB</button>
      `).join("")}
    </div>
    <div class="target-row">
      <label class="tgt-chk">
        <input type="checkbox" id="${prefix}-max-size-en" ${outputTargets.maxSizeEnabled ? "checked" : ""}>
        <span>${esc(t("targets.maxSizeLabel"))}</span>
      </label>
      <div class="row" style="gap:4px">
        <input type="number" id="${prefix}-max-size-val" min="1" step="any" value="${esc(outputTargets.maxSizeValue)}">
        <select id="${prefix}-max-size-unit">
          <option value="KB" ${outputTargets.maxSizeUnit === "KB" ? "selected" : ""}>KB</option>
          <option value="MB" ${outputTargets.maxSizeUnit === "MB" ? "selected" : ""}>MB</option>
        </select>
      </div>
    </div>
    <div class="target-row">
      <label class="tgt-chk">
        <input type="checkbox" id="${prefix}-max-pages-en" ${outputTargets.maxPagesEnabled ? "checked" : ""}>
        <span>${esc(t("targets.maxPagesLabel"))}</span>
      </label>
      <input type="number" id="${prefix}-max-pages" min="1" step="1" value="${esc(outputTargets.maxPages)}">
    </div>
    <div class="target-row">
      <label class="tgt-chk">
        <input type="checkbox" id="${prefix}-min-pages-en" ${outputTargets.minPagesEnabled ? "checked" : ""}>
        <span>${esc(t("targets.minPagesLabel"))}</span>
      </label>
      <input type="number" id="${prefix}-min-pages" min="1" step="1" value="${esc(outputTargets.minPages)}">
    </div>
    <div class="target-row">
      <label class="tgt-chk">
        <input type="checkbox" id="${prefix}-no-blank" ${outputTargets.noBlankPages ? "checked" : ""}>
        <span>${esc(t("targets.noBlankPagesLabel"))}</span>
      </label>
    </div>
    <div class="target-row" style="border-top:1px solid var(--border);padding-top:7px">
      <label class="tgt-chk" style="font-size:11.5px;color:var(--muted)">
        <input type="checkbox" id="${prefix}-remember" ${outputTargets.rememberPreset ? "checked" : ""}>
        <span>${esc(t("targets.rememberPreset"))}</span>
      </label>
      <button type="button" class="btn-outline btn-xs" id="${prefix}-reset-btn">${esc(t("targets.resetTargets"))}</button>
    </div>
  `;
}

function wireTargetsFormEvents(container, prefix) {
  if (!container) return;
  container.onclick = e => {
    const preset = e.target.closest("[data-tgt-preset-mb]");
    if (preset) {
      setOutputTargets({
        maxSizeEnabled: true,
        maxSizeValue: Number(preset.dataset.tgtPresetMb),
        maxSizeUnit: "MB"
      }, { immediate: true });
      return;
    }
    if (e.target.closest(`#${prefix}-reset-btn`)) {
      resetOutputTargets();
    }
  };
  const syncFromDom = () => {
    const msEn = container.querySelector(`#${prefix}-max-size-en`)?.checked;
    const msVal = Math.max(0.1, Number(container.querySelector(`#${prefix}-max-size-val`)?.value) || 1);
    const msUnit = container.querySelector(`#${prefix}-max-size-unit`)?.value || "MB";
    const mpEn = container.querySelector(`#${prefix}-max-pages-en`)?.checked;
    const mpVal = Math.max(1, Math.round(Number(container.querySelector(`#${prefix}-max-pages`)?.value) || 1));
    const minEn = container.querySelector(`#${prefix}-min-pages-en`)?.checked;
    const minVal = Math.max(1, Math.round(Number(container.querySelector(`#${prefix}-min-pages`)?.value) || 1));
    const noBlank = container.querySelector(`#${prefix}-no-blank`)?.checked;
    const remember = container.querySelector(`#${prefix}-remember`)?.checked;
    setOutputTargets({
      maxSizeEnabled: Boolean(msEn),
      maxSizeValue: msVal,
      maxSizeUnit: msUnit,
      maxPagesEnabled: Boolean(mpEn),
      maxPages: mpVal,
      minPagesEnabled: Boolean(minEn),
      minPages: minVal,
      noBlankPages: Boolean(noBlank),
      rememberPreset: Boolean(remember)
    }, { immediate: true });
  };
  container.onchange = syncFromDom;
  container.oninput = e => {
    if (e.target.matches('input[type="number"]')) {
      syncFromDom();
    }
  };
}

/* =========================================================
   Staging View Pre-Merge Constraints Panel & Evaluator
   ========================================================= */
function renderStagingTargetsCard() {
  const slot = $("#staging-targets-slot");
  if (!slot) return;
  const detailsEl = slot.querySelector("#staging-targets-card");
  if (detailsEl) _stagingTargetOpen = detailsEl.open;

  const activeCount = getActiveTargetsCount();
  const badgeText = activeCount
    ? tp("targets.limitsActiveCount", activeCount)
    : t("targets.noLimitsSummary");

  slot.innerHTML = `
    <details class="targets-card" id="staging-targets-card" ${_stagingTargetOpen || activeCount > 0 ? "open" : ""}>
      <summary>
        <span class="row" style="gap:6px">${iconSvg("target", 14)} <span>${esc(t("targets.cardTitle"))}</span></span>
        <span class="targets-summary-badge ${activeCount ? "active" : ""}">${esc(badgeText)}</span>
      </summary>
      <div class="targets-card-body" id="staging-targets-body">
        ${renderTargetsFormFieldsHtml("st-tgt")}
      </div>
    </details>
  `;

  const card = $("#staging-targets-card");
  if (card) {
    card.ontoggle = () => { _stagingTargetOpen = card.open; };
  }
  wireTargetsFormEvents($("#staging-targets-body"), "st-tgt");
}

async function estimateQueuedFilePages(entry) {
  if (!entry) return 0;
  if (entry.kind === "img") return 1;
  if (entry.kind === "txt" || entry.kind === "csv" || entry.kind === "docx") return Math.max(1, Math.ceil((entry.size || 0) / 18000));
  if (entry.kind !== "pdf") return 0;
  if (entry.file && _stagingPdfPageCache.has(entry.file)) return _stagingPdfPageCache.get(entry.file);
  try {
    await ensurePdfJsWorker();
    const bytes = new Uint8Array(await entry.file.arrayBuffer());
    const pdfDoc = await pdfjsLib.getDocument({ data: bytes }).promise;
    const n = pdfDoc.numPages || 1;
    try { await pdfDoc.destroy?.(); } catch {}
    if (entry.file) _stagingPdfPageCache.set(entry.file, n);
    return n;
  } catch {
    return 1;
  }
}

function scheduleStagingTargetEvaluation() {
  clearTimeout(_stagingEvalTimer);
  _stagingEvalTimer = setTimeout(() => {
    evaluateStagingTargetsNow();
  }, 120);
}

async function evaluateStagingTargetsNow() {
  const alertEl = $("#staging-target-alert");
  if (!alertEl) return;
  const activeCount = getActiveTargetsCount();
  const sel = typeof getSelectedFiles === "function" ? getSelectedFiles() : [];
  if (!activeCount || !sel.length) {
    alertEl.classList.add("hide");
    alertEl.innerHTML = "";
    return;
  }

  const seq = ++_stagingEvalSeq;
  const estBytes = sel.reduce((sum, f) => sum + (f.size || 0), 0);
  let estPages = sel.length;
  if (outputTargets.maxPagesEnabled || outputTargets.minPagesEnabled) {
    let pageSum = 0;
    for (const f of sel) {
      pageSum += await estimateQueuedFilePages(f);
      if (seq !== _stagingEvalSeq) return;
    }
    estPages = pageSum;
  }

  const violations = [];
  const maxBytes = getTargetMaxSizeBytes();
  if (maxBytes !== null && estBytes > maxBytes) {
    violations.push(t("targets.violationMaxSize", {
      actual: formatFileSize(estBytes),
      limit: formatFileSize(maxBytes),
      over: formatFileSize(estBytes - maxBytes)
    }));
  }
  if (outputTargets.maxPagesEnabled && estPages > outputTargets.maxPages) {
    violations.push(t("targets.violationMaxPages", {
      actual: estPages,
      limit: outputTargets.maxPages,
      over: estPages - outputTargets.maxPages
    }));
  }
  if (outputTargets.minPagesEnabled && estPages < outputTargets.minPages) {
    violations.push(t("targets.violationMinPages", {
      actual: estPages,
      limit: outputTargets.minPages,
      under: outputTargets.minPages - estPages
    }));
  }
  const emptySel = outputTargets.noBlankPages ? sel.filter(f => (f.size || 0) === 0) : [];
  if (emptySel.length) {
    violations.push(tp("targets.violationEmptySource", emptySel.length));
  }

  alertEl.classList.remove("hide");
  if (!violations.length) {
    alertEl.className = "target-alert-card met";
    alertEl.innerHTML = `
      <div class="target-alert-head" style="color:#065F46">
        <span class="row" style="gap:6px">${iconSvg("check-square", 15)} <span>${esc(t("targets.statusMet"))}</span></span>
        <span>${esc(t("targets.summaryStats", { pages: estPages, size: formatFileSize(estBytes) }))}</span>
      </div>
      <div class="sub" style="color:#047857">${esc(t("targets.stagingNoteExact"))}</div>
    `;
    return;
  }

  const flagged = [...new Set([
    ...emptySel,
    ...[...sel].sort((a, b) => (b.size || 0) - (a.size || 0)).slice(0, 3)
  ])];

  alertEl.className = "target-alert-card";
  alertEl.innerHTML = `
    <div class="target-alert-head">
      <span class="row" style="gap:6px">${iconSvg("alert-triangle", 15)} <span>${esc(tp("targets.statusViolated", violations.length))}</span></span>
      <span class="sub">${esc(formatFileSize(estBytes))}</span>
    </div>
    <ul class="target-violations-list">${violations.map(v => `<li>${esc(v)}</li>`).join("")}</ul>
    <div class="sub">${esc(t("targets.stagingNoteExact"))}</div>
    ${flagged.length ? `
      <div class="target-heavy-list">
        <div class="sub" style="font-weight:700">${esc(t("targets.stagingHeavyHeading"))}</div>
        ${flagged.map(f => `
          <div class="target-heavy-row">
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1" title="${esc(f.name)}"><bdi>${esc(f.name)}</bdi> (${esc(formatFileSize(f.size))})</span>
            <div class="row" style="gap:4px">
              <button type="button" class="btn-outline btn-xs" data-adv-uncheck="${f.id}">${esc(t("targets.uncheckBtn"))}</button>
              <button type="button" class="btn-outline btn-xs" data-adv-remove="${f.id}">${esc(t("targets.removeBtn"))}</button>
            </div>
          </div>`).join("")}
      </div>` : ""}
  `;

  alertEl.onclick = e => {
    const unc = e.target.closest("[data-adv-uncheck]");
    if (unc) {
      const f = files.find(x => x.id == unc.dataset.advUncheck);
      if (f) { f.selected = false; refresh(); }
      return;
    }
    const rem = e.target.closest("[data-adv-remove]");
    if (rem) {
      const idx = files.findIndex(x => x.id == rem.dataset.advRemove);
      if (idx >= 0) {
        const [item] = files.splice(idx, 1);
        item.url && URL.revokeObjectURL(item.url);
        pending = {};
        refresh();
      }
    }
  };
}

/* =========================================================
   Workspace Live Evaluation, Popover & Remediation Solutions
   ========================================================= */
function computeWorkspaceCompileKey() {
  const ds = workspace.documentSettings || {};
  const pageKeys = workspace.pages.map(pg =>
    `${pg.id}:${pg.rotation}:${JSON.stringify(pg.cropBox)}:${pg.textEdits?.addedBoxes?.length || 0}:${pg.textEdits?.patchedItems?.length || 0}:${JSON.stringify(pg.annotations)}`
  ).join("|");
  return `${workspace.pages.length}#${JSON.stringify(ds)}#${pageKeys}`;
}

function scheduleWorkspaceTargetEvaluation(immediate = false) {
  if (!workspace.active || workspace.format !== "pdf") return;
  renderWorkspaceTargetPillState();
  clearTimeout(_wsEvalTimer);
  _wsEvalTimer = setTimeout(() => {
    evaluateWorkspaceTargetsNow();
  }, immediate ? 20 : 240);
}

function renderWorkspaceTargetPillState(violationCount = null, compiledBytes = null) {
  const pill = $("#ws-target-pill");
  const txt = $("#ws-target-pill-text");
  if (!pill || !txt) return;

  const activeCount = getActiveTargetsCount();
  pill.classList.remove("ok", "warn", "err");
  if (!activeCount) {
    txt.textContent = t("targets.statusIdle");
    const alertBox = $("#ws-constraint-alert");
    if (alertBox) { alertBox.classList.add("hide"); alertBox.innerHTML = ""; }
    return;
  }
  if (violationCount === null) {
    txt.textContent = formatTargetsSummaryText();
    return;
  }
  if (violationCount === 0) {
    pill.classList.add("ok");
    const extra = compiledBytes != null ? ` (${formatFileSize(compiledBytes)})` : "";
    txt.textContent = `${t("targets.statusMet")}${extra}`;
  } else {
    pill.classList.add("warn");
    txt.textContent = tp("targets.statusViolated", violationCount);
  }
}

function renderWorkspaceTargetsPopoverIfOpen() {
  const pop = $("#ws-targets-popover");
  if (!pop || pop.classList.contains("hide")) return;
  pop.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
      <div class="popover-title" style="padding:0">${esc(t("targets.cardTitle"))}</div>
      <button type="button" class="btn-icon btn-xs" id="ws-tgt-pop-close">${iconSvg("x", 14)}</button>
    </div>
    <div class="targets-card-body" style="padding:0;border:0">
      ${renderTargetsFormFieldsHtml("ws-tgt")}
    </div>
  `;
  wireTargetsFormEvents(pop, "ws-tgt");
  const closeBtn = pop.querySelector("#ws-tgt-pop-close");
  if (closeBtn) closeBtn.onclick = () => closeWorkspaceTargetsPopover();
  hydrateIcons();
}

function openWorkspaceTargetsPopover(anchorEl) {
  const pop = $("#ws-targets-popover");
  if (!pop || !anchorEl) return;
  const wasOpen = !pop.classList.contains("hide");
  if (wasOpen) {
    closeWorkspaceTargetsPopover();
    return;
  }
  pop.classList.remove("hide");
  renderWorkspaceTargetsPopoverIfOpen();
  const rect = anchorEl.getBoundingClientRect();
  const isRtl = document.documentElement.dir === "rtl";
  const popW = Math.min(350, window.innerWidth - 24);
  const left = isRtl ? rect.left : rect.right - popW;
  pop.style.left = `${Math.max(12, Math.min(window.innerWidth - popW - 12, left))}px`;
  pop.style.top = `${rect.bottom + 8}px`;
  anchorEl.setAttribute("aria-expanded", "true");
}

function closeWorkspaceTargetsPopover() {
  $("#ws-targets-popover")?.classList.add("hide");
  $("#ws-target-pill")?.setAttribute("aria-expanded", "false");
}

async function pageHasTextOrVisualEdits(pg) {
  if (!pg) return false;
  const te = pg.textEdits || {};
  if ((te.addedBoxes || []).some(b => String(b.text || "").trim().length > 0)) return true;
  if ((te.patchedItems || []).some(p => String(p.newText || "").trim().length > 0)) return true;
  const ann = pg.annotations || {};
  if ((ann.images?.length || 0) + (ann.signatures?.length || 0) + (ann.stamps?.length || 0) + (ann.inks?.length || 0) > 0) return true;
  if (pg.kind === "pdf" && pg.sourceId) {
    try {
      const src = workspace.sources.get(pg.sourceId);
      if (src?.pdfJsDoc) {
        const pdfPg = await src.pdfJsDoc.getPage((pg.originalPageIndex || 0) + 1);
        const tc = await pdfPg.getTextContent();
        if ((tc?.items || []).some(it => String(it.str || "").trim().length > 0)) return true;
      }
    } catch { /* fallback to canvas check */ }
  }
  return false;
}

async function detectBlankWorkspacePageNumbers(pages = workspace.pages) {
  const blanks = [];
  const total = pages.length;
  for (let i = 0; i < total; i++) {
    const pg = pages[i];
    await tick();
    try {
      if (await pageHasTextOrVisualEdits(pg)) continue;
      const canvas = await renderCompositePageCanvas(pg, i, total, 0.28);
      const w = canvas.width;
      const h = canvas.height;
      const data = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
      const totalPx = Math.max(1, w * h);
      let whitePx = 0;
      for (let p = 0; p < data.length; p += 4) {
        if (data[p] >= 248 && data[p + 1] >= 248 && data[p + 2] >= 248) whitePx++;
      }
      if ((whitePx / totalPx) >= 0.996) {
        blanks.push({ index: i, pageNum: i + 1, pageId: pg.id });
      }
    } catch { /* ignore */ }
  }
  return blanks;
}

async function evaluateWorkspaceTargetsNow() {
  clearTimeout(_wsEvalTimer);
  _wsEvalTimer = null;
  if (!workspace.active || workspace.format !== "pdf") return null;
  const alertEl = $("#ws-constraint-alert");
  const activeCount = getActiveTargetsCount();
  if (!activeCount) {
    renderWorkspaceTargetPillState(null, null);
    return { violations: [], sizeBytes: 0, pageCount: workspace.pages.length };
  }

  const cKey = computeWorkspaceCompileKey();
  const fullEvalKey = `${cKey}::${formatTargetsSummaryText()}`;
  if (_wsEvalInFlight && _wsEvalInFlight.key === fullEvalKey) {
    return _wsEvalInFlight.promise;
  }

  const seq = ++_wsEvalSeq;
  const runPromise = (async () => {
    let actualBytes = _lastWsCompiledSize;
    if (_lastWsCompileKey !== cKey || !actualBytes) {
      try {
        const res = await compileWorkspacePdf(() => {});
        if (seq !== _wsEvalSeq || !workspace.active) return null;
        actualBytes = res.blob.size;
        _lastWsCompileKey = cKey;
        _lastWsCompiledSize = actualBytes;
      } catch {
        actualBytes = 0;
      }
    }

    const pageCount = workspace.pages.length;
    let blankList = [];
    if (outputTargets.noBlankPages) {
      if (_lastWsBlankKey !== cKey) {
        blankList = await detectBlankWorkspacePageNumbers(workspace.pages);
        if (seq !== _wsEvalSeq || !workspace.active) return null;
        _lastWsBlankKey = cKey;
        _lastWsBlankPages = blankList;
      } else {
        blankList = _lastWsBlankPages;
      }
    }

    const violations = [];
    const maxBytes = getTargetMaxSizeBytes();
    let overSize = false;
    let overPages = false;
    if (maxBytes !== null && actualBytes > maxBytes) {
      overSize = true;
      violations.push(t("targets.violationMaxSize", {
        actual: formatFileSize(actualBytes),
        limit: formatFileSize(maxBytes),
        over: formatFileSize(actualBytes - maxBytes)
      }));
    }
    if (outputTargets.maxPagesEnabled && pageCount > outputTargets.maxPages) {
      overPages = true;
      violations.push(t("targets.violationMaxPages", {
        actual: pageCount,
        limit: outputTargets.maxPages,
        over: pageCount - outputTargets.maxPages
      }));
    }
    if (outputTargets.minPagesEnabled && pageCount < outputTargets.minPages) {
      violations.push(t("targets.violationMinPages", {
        actual: pageCount,
        limit: outputTargets.minPages,
        under: outputTargets.minPages - pageCount
      }));
    }
    if (outputTargets.noBlankPages && blankList.length) {
      violations.push(tp("targets.violationBlankPages", blankList.length, {
        pages: blankList.map(b => b.pageNum).join(", ")
      }));
    }

    renderWorkspaceTargetPillState(violations.length, actualBytes);

    if (!alertEl) return { violations, sizeBytes: actualBytes, pageCount, blankList };

    if (!violations.length) {
      alertEl.classList.add("hide");
      alertEl.innerHTML = "";
      return { violations, sizeBytes: actualBytes, pageCount, blankList };
    }

    const maxLimitStr = maxBytes !== null ? formatFileSize(maxBytes) : "";
    alertEl.classList.remove("hide");
    alertEl.innerHTML = `
      <div class="target-alert-head">
        <span class="row" style="gap:6px">${iconSvg("alert-triangle", 15)} <span>${esc(tp("targets.statusViolated", violations.length))}</span> · <span class="sub">${esc(t("targets.summaryStats", { pages: pageCount, size: formatFileSize(actualBytes) }))}</span></span>
        <button type="button" class="btn-outline btn-xs" id="ws-sol-clear">${esc(t("targets.solClear"))}</button>
      </div>
      <ul class="target-violations-list">${violations.map(v => `<li>${esc(v)}</li>`).join("")}</ul>
      <div class="target-solutions-grid">
        ${overSize ? `
          <button type="button" class="target-sol-btn" id="ws-sol-compress" title="${esc(t("targets.solCompressSub", { limit: maxLimitStr }))}">
            ${iconSvg("minimize-2", 13)} <span>${esc(t("targets.solCompress"))}</span>
          </button>
          <button type="button" class="target-sol-btn" id="ws-sol-compress-opts">
            ${iconSvg("sliders-horizontal", 13)} <span>${esc(t("targets.solCompressOpts"))}</span>
          </button>` : ""}
        <button type="button" class="target-sol-btn" id="ws-sol-blank" title="${esc(t("targets.solBlankSub"))}">
          ${iconSvg("sparkles", 13)} <span>${esc(t("targets.solBlank"))}</span>
        </button>
        ${overSize || overPages ? `
          <button type="button" class="target-sol-btn" id="ws-sol-trim" title="${esc(t("targets.solTrimMarginsSub"))}">
            ${iconSvg("crop", 13)} <span>${esc(t("targets.solTrimMargins"))}</span>
          </button>
          <button type="button" class="target-sol-btn" id="ws-sol-del-pages" title="${esc(t("targets.solDeletePagesSub"))}">
            ${iconSvg("trash-2", 13)} <span>${esc(t("targets.solDeletePages"))}</span>
          </button>
          <button type="button" class="target-sol-btn" id="ws-sol-split" title="${esc(t("targets.solSplitSub"))}">
            ${iconSvg("scissors", 13)} <span>${esc(t("targets.solSplit"))}</span>
          </button>` : ""}
      </div>
    `;

    alertEl.onclick = e => {
      if (e.target.closest("#ws-sol-clear")) { resetOutputTargets(); return; }
      if (e.target.closest("#ws-sol-compress")) { autoCompressWorkspaceToTarget(maxBytes); return; }
      if (e.target.closest("#ws-sol-compress-opts")) { openCompressModal({ targetBytes: maxBytes }); return; }
      if (e.target.closest("#ws-sol-blank")) { advDetectAndRemoveBlankPages(); return; }
      if (e.target.closest("#ws-sol-trim")) { advTrimWhiteMargins(); return; }
      if (e.target.closest("#ws-sol-del-pages")) { advOpenHeavyOrExcessPagesAdvisor(); return; }
      if (e.target.closest("#ws-sol-split")) { advSplitPdfToFitLimits(); }
    };

    return { violations, sizeBytes: actualBytes, pageCount, blankList };
  })();

  _wsEvalInFlight = { key: fullEvalKey, promise: runPromise };
  try {
    return await runPromise;
  } finally {
    if (_wsEvalInFlight && _wsEvalInFlight.promise === runPromise) {
      _wsEvalInFlight = null;
    }
  }
}

/* =========================================================
   Actionable Solutions Implementations
   ========================================================= */
async function autoCompressWorkspaceToTarget(targetBytes) {
  if (!workspace.pages.length) return;
  const maxB = targetBytes || getTargetMaxSizeBytes() || 5 * 1048576;
  const curSize = _lastWsCompiledSize || (await compileWorkspacePdf(() => {})).blob.size;
  const candidates = [
    { dpi: 150, quality: 0.85 },
    { dpi: 120, quality: 0.72 },
    { dpi: 100, quality: 0.60 },
    { dpi: 82, quality: 0.48 },
    { dpi: 72, quality: 0.38 },
    { dpi: 58, quality: 0.30 }
  ];

  showBusy(t("targets.busyAutoCompressing", { target: formatFileSize(maxB) }), "", 0.05);
  try {
    let bestBytes = null;
    let bestPreset = null;
    for (let i = 0; i < candidates.length; i++) {
      const p = candidates[i];
      updateBusy((i / candidates.length) * 0.9, t("targets.busyTryingPreset", { dpi: p.dpi, q: Math.round(p.quality * 100) }));
      const bytes = await buildCompressedPdfBytesFromPreset(p.dpi, p.quality);
      if (!bestBytes || bytes.length < bestBytes.length) {
        bestBytes = bytes;
        bestPreset = p;
      }
      if (bytes.length <= maxB) {
        bestBytes = bytes;
        bestPreset = p;
        break;
      }
    }

    if (bestBytes && bestBytes.length < curSize) {
      await applyCompressedPdfBytesToWorkspace(bestBytes);
      _lastWsCompileKey = "";
      _lastWsCompiledSize = bestBytes.length;
      hideBusy();
      await renderWorkspace();
      await evaluateWorkspaceTargetsNow();
      if (bestBytes.length <= maxB) {
        showWorkspaceUndoToast(t("targets.compressedToTargetToast", {
          size: formatFileSize(bestBytes.length),
          dpi: bestPreset.dpi,
          q: Math.round(bestPreset.quality * 100)
        }));
      } else {
        showWorkspaceUndoToast(t("targets.compressedBestEffortToast", { size: formatFileSize(bestBytes.length) }));
      }
    } else {
      hideBusy();
      toast(t("targets.compressedBestEffortToast", { size: formatFileSize(curSize) }), "err", 4000);
    }
  } catch (err) {
    hideBusy();
    toast(t("toasts.compFailed", { err: err.message || err }), "err");
  }
}

async function advDetectAndRemoveBlankPages() {
  if (!workspace.pages.length) return;
  showBusy(t("targets.busyScanningBlank"), "", 0.2);
  let blanks = [];
  try {
    blanks = await detectBlankWorkspacePageNumbers(workspace.pages);
  } finally {
    hideBusy();
  }

  if (!blanks.length) {
    toast(t("targets.noBlankPagesFound"));
    return;
  }
  if (blanks.length >= workspace.pages.length) {
    toast(t("targets.allPagesBlankWarn"), "err");
    return;
  }

  const pagesStr = blanks.map(b => b.pageNum).join(", ");
  const ok = await showConfirmDialog({
    title: t("targets.confirmBlankTitle", { count: blanks.length }),
    message: t("targets.confirmBlankMsg", { pages: pagesStr }),
    confirmText: t("targets.confirmBlankBtn"),
    cancelText: t("confirm.cancel"),
    variant: "warning",
    icon: "sparkles"
  });
  if (!ok) return;

  const ids = blanks.map(b => b.pageId);
  if (deleteSelectedPages(ids)) {
    _lastWsCompileKey = "";
    updateHistoryButtons();
    if (workspace.activeTopTab === "edit") renderLeftPanel();
    await renderWorkspace();
    await evaluateWorkspaceTargetsNow();
    showWorkspaceUndoToast(t("targets.removedBlankToast", { count: blanks.length, pages: pagesStr }));
  }
}

async function advTrimWhiteMargins() {
  if (!workspace.pages.length) return;
  showBusy(t("targets.busyScanningMargins"), "", 0.1);
  try {
    const proposedCrops = [];
    const scale = 0.45;
    const padPt = 14;
    for (let i = 0; i < workspace.pages.length; i++) {
      updateBusy((i / workspace.pages.length) * 0.85, t("workspace.busyCompressingPage", { cur: i + 1, total: workspace.pages.length }));
      await tick();
      const pg = workspace.pages[i];
      const eff = getEffectivePageSize(pg);
      const canvas = await renderCompositePageCanvas(pg, i, workspace.pages.length, scale);
      const w = canvas.width;
      const h = canvas.height;
      const data = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
      let minX = w, minY = h, maxX = -1, maxY = -1;
      for (let y = 0; y < h; y++) {
        const rowOff = y * w * 4;
        for (let x = 0; x < w; x++) {
          const idx = rowOff + x * 4;
          if (data[idx] < 245 || data[idx + 1] < 245 || data[idx + 2] < 245) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) continue;
      const cropX = clamp(eff.offsetX + (minX / w) * eff.widthPt - padPt, 0, Math.max(0, pg.widthPt - 60));
      const cropY = clamp(eff.offsetY + (minY / h) * eff.heightPt - padPt, 0, Math.max(0, pg.heightPt - 60));
      const cropRight = clamp(eff.offsetX + ((maxX + 1) / w) * eff.widthPt + padPt, cropX + 60, pg.widthPt);
      const cropBottom = clamp(eff.offsetY + ((maxY + 1) / h) * eff.heightPt + padPt, cropY + 60, pg.heightPt);
      const cropW = cropRight - cropX;
      const cropH = cropBottom - cropY;
      if ((cropW * cropH) < (eff.widthPt * eff.heightPt * 0.90) && cropW >= 60 && cropH >= 60) {
        proposedCrops.push({ pg, cropBox: { x: cropX, y: cropY, w: cropW, h: cropH } });
      }
    }

    hideBusy();
    if (!proposedCrops.length) {
      toast(t("targets.noMarginsToTrim"));
      return;
    }

    pushHistory();
    for (const item of proposedCrops) {
      item.pg.cropBox = {
        x: Math.round(item.cropBox.x * 100) / 100,
        y: Math.round(item.cropBox.y * 100) / 100,
        w: Math.round(item.cropBox.w * 100) / 100,
        h: Math.round(item.cropBox.h * 100) / 100
      };
    }
    _lastWsCompileKey = "";
    updateHistoryButtons();
    await renderWorkspace();
    await evaluateWorkspaceTargetsNow();
    showWorkspaceUndoToast(t("targets.trimmedMarginsToast", { count: proposedCrops.length }));
  } catch (err) {
    hideBusy();
    toast(t("toasts.compFailed", { err: err.message || err }), "err");
  }
}

function estimateWorkspacePageWeights() {
  const weights = new Map();
  const srcPageCounts = new Map();
  for (const pg of workspace.pages) {
    srcPageCounts.set(pg.sourceId, (srcPageCounts.get(pg.sourceId) || 0) + 1);
  }
  for (const pg of workspace.pages) {
    const src = workspace.sources.get(pg.sourceId);
    let est = 4096;
    if (src?.kind === "img" && src.imgBytes) {
      est = src.imgBytes.length;
    } else if (src?.kind === "pdf" && src.pdfBytes) {
      const cnt = Math.max(1, src.pdfJsDoc?.numPages || srcPageCounts.get(pg.sourceId) || 1);
      est = Math.round(src.pdfBytes.length / cnt);
    }
    const annotImgCount = (pg.annotations?.images?.length || 0) + (pg.annotations?.signatures?.length || 0);
    est += annotImgCount * 35000;
    weights.set(pg.id, est);
  }
  _heavyPageWeights = weights;
  return weights;
}

function advOpenHeavyOrExcessPagesAdvisor() {
  if (!workspace.pages.length) return;
  const weights = estimateWorkspacePageWeights();
  const maxP = outputTargets.maxPagesEnabled ? outputTargets.maxPages : Infinity;
  const blankIds = new Set(_lastWsBlankPages.map(b => b.pageId));

  const ranked = workspace.pages.map((pg, idx) => ({
    pg,
    idx,
    pageNum: idx + 1,
    weight: weights.get(pg.id) || 0,
    isExcess: (idx + 1) > maxP,
    isBlank: blankIds.has(pg.id)
  })).sort((a, b) => (b.isExcess - a.isExcess) || (b.weight - a.weight) || (a.pageNum - b.pageNum));

  const preselectIds = new Set(
    ranked.filter(r => r.isExcess || r.isBlank).map(r => r.pg.id)
  );
  if (!preselectIds.size && ranked.length > 1) {
    preselectIds.add(ranked[0].pg.id);
  }
  if (preselectIds.size >= workspace.pages.length) {
    preselectIds.delete(workspace.pages[0].id);
  }

  const rowsHtml = ranked.map(r => {
    const isChecked = preselectIds.has(r.pg.id);
    return `
      <label class="fi-file-row" style="cursor:pointer;padding:6px 10px;align-items:center;gap:10px">
        <input type="checkbox" class="fi-item-check adv-pg-chk" value="${esc(r.pg.id)}" ${isChecked ? "checked" : ""}>
        <span class="fi-ext-pill kind-pdf">P.${r.pageNum}</span>
        <span class="fi-file-main">
          <span class="fi-file-name"><bdi>${esc(r.pg.sourceName || `Page ${r.pageNum}`)}</bdi></span>
          <span class="fi-file-sub">${esc(t("targets.heavyPageTag", { size: formatFileSize(r.weight) }))}${r.isExcess ? ` · <span class="warn">${esc(t("targets.excessPageTag", { limit: outputTargets.maxPages }))}</span>` : ""}${r.isBlank ? ` · <span class="fi-empty-badge">${esc(t("targets.blankLikelyTag"))}</span>` : ""}</span>
        </span>
      </label>`;
  }).join("");

  openStudioModal(
    t("targets.heavyModalTitle"),
    `
      <div class="sub">${esc(t("targets.heavyModalSub"))}</div>
      <div class="fi-list-wrap" style="max-height:290px">${rowsHtml}</div>
    `,
    `
      <button type="button" class="btn-outline" id="adv-grid-btn">${iconSvg("layout-grid", 14)} ${esc(t("targets.openGridHighlightBtn"))}</button>
      <button type="button" class="btn-outline" id="adv-cancel-btn">${esc(t("confirm.cancel"))}</button>
      <button type="button" class="btn-danger" id="adv-del-sel-btn">${esc(t("targets.deleteSelectedPagesBtn", { count: preselectIds.size }))}</button>
    `
  );

  const updateDelBtn = () => {
    const n = $$(".adv-pg-chk:checked").length;
    const btn = $("#adv-del-sel-btn");
    if (btn) {
      btn.textContent = t("targets.deleteSelectedPagesBtn", { count: n });
      btn.disabled = n === 0 || n >= workspace.pages.length;
    }
  };
  $$(".adv-pg-chk").forEach(cb => { cb.onchange = updateDelBtn; });
  updateDelBtn();

  $("#adv-cancel-btn").onclick = closeStudioModal;
  $("#adv-grid-btn").onclick = async () => {
    closeStudioModal();
    await openGridOrganizerView();
  };
  $("#adv-del-sel-btn").onclick = async () => {
    const ids = $$(".adv-pg-chk:checked").map(cb => cb.value);
    if (!ids.length) return;
    if (ids.length >= workspace.pages.length) {
      toast(t("toasts.cannotDeleteAllPages"), "err");
      return;
    }
    closeStudioModal();
    if (deleteSelectedPages(ids)) {
      _lastWsCompileKey = "";
      updateHistoryButtons();
      if (workspace.activeTopTab === "edit") renderLeftPanel();
      await renderWorkspace();
      await evaluateWorkspaceTargetsNow();
      showWorkspaceUndoToast(t("toasts.pagesDeleted", { count: ids.length }));
    }
  };
}

async function advSplitPdfToFitLimits() {
  if (!workspace.pages.length) return;
  const maxPages = outputTargets.maxPagesEnabled ? Math.max(1, Number(outputTargets.maxPages) || 1) : Infinity;
  const maxBytes = getTargetMaxSizeBytes() || Infinity;
  const base = cleanName(($("#ws-fn").value || workspace.filename).replace(/\.pdf$/i, ""), "").replace(/\.$/, "") || "document";

  showBusy(t("targets.busySplitting"), "", 0.05);
  try {
    const chunks = [];
    let current = [];
    let lastValidRes = null;

    for (let i = 0; i < workspace.pages.length; i++) {
      updateBusy((i / workspace.pages.length) * 0.85, t("workspace.busyBuildingPdfSub", { count: i + 1, unit: t("confirm.pageUnitOther") }));
      const candidate = [...current, i];
      if (candidate.length > maxPages && current.length > 0) {
        if (!lastValidRes) lastValidRes = await compileWorkspacePdf(() => {}, current);
        chunks.push({ indices: current, blob: lastValidRes.blob });
        current = [i];
        lastValidRes = maxBytes < Infinity ? await compileWorkspacePdf(() => {}, current) : null;
        continue;
      }

      if (maxBytes < Infinity) {
        const res = await compileWorkspacePdf(() => {}, candidate);
        if (res.blob.size > maxBytes && current.length > 0) {
          if (!lastValidRes) lastValidRes = await compileWorkspacePdf(() => {}, current);
          chunks.push({ indices: current, blob: lastValidRes.blob });
          current = [i];
          lastValidRes = await compileWorkspacePdf(() => {}, current);
          continue;
        }
        current = candidate;
        lastValidRes = res;
      } else {
        current = candidate;
      }
    }

    if (current.length) {
      if (!lastValidRes) lastValidRes = await compileWorkspacePdf(() => {}, current);
      chunks.push({ indices: current, blob: lastValidRes.blob });
    }

    if (chunks.length === 1) {
      hideBusy();
      await triggerDownload(`${base}_part1.pdf`, chunks[0].blob);
      toast(t("targets.splitSuccessToast", { count: 1, spec: formatTargetsSummaryText() }));
      return;
    }

    const zip = new JSZip();
    for (let p = 0; p < chunks.length; p++) {
      const partName = `${base}_part${p + 1}_p${chunks[p].indices[0] + 1}-${chunks[p].indices[chunks[p].indices.length - 1] + 1}.pdf`;
      zip.file(partName, chunks[p].blob);
    }
    const zipBlob = await zip.generateAsync({ type: "blob" });
    hideBusy();
    await triggerDownload(`${base}_split_parts.zip`, zipBlob);
    toast(t("targets.splitSuccessToast", { count: chunks.length, spec: formatTargetsSummaryText() }));
  } catch (err) {
    hideBusy();
    toast(t("toasts.extractFailed", { err: err.message || err }), "err");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  renderStagingTargetsCard();
});
if (document.readyState !== "loading") {
  renderStagingTargetsCard();
}
