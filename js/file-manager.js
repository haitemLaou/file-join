/* file-manager.js – staging file cards, list rendering, and format options */
function icon(f) {
  return f.url
    ? `<img src="${f.url}" alt="">`
    : esc((f.ext || "?").slice(0, 4).toUpperCase());
}

let _queueFilterCats = new Set();
let _queueFilterExts = new Set();
let _queueExtsExpanded = false;

function getQueueCategoryForFile(f) {
  if (!f) return "other";
  if (f.kind === "pdf") return "pdf";
  if (f.kind === "img") return "img";
  if (f.kind === "docx") return "docx";
  if (f.kind === "xls" || f.kind === "csv") return "sheet";
  if (f.kind === "txt") return "txt";
  return "other";
}

function doesQueueFileMatchFilter(f) {
  if (!_queueFilterCats.size && !_queueFilterExts.size) return true;
  if (_queueFilterCats.has(getQueueCategoryForFile(f))) return true;
  const ext = String(f.ext || "").toLowerCase();
  return Boolean(ext && _queueFilterExts.has(ext));
}

function renderQueueFilterBar() {
  const bar = $("#queue-filter-bar");
  if (!bar) return;
  if (files.length < 2 && !_queueFilterCats.size && !_queueFilterExts.size) {
    bar.classList.add("hide");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hide");

  const catDefs = [
    { key: "pdf", labelKey: "folderImport.fmtPdf", cls: "chip-pdf" },
    { key: "img", labelKey: "folderImport.fmtImg", cls: "chip-img" },
    { key: "docx", labelKey: "folderImport.fmtDocx", cls: "chip-doc" },
    { key: "sheet", labelKey: "folderImport.fmtXls", cls: "chip-xls" },
    { key: "txt", labelKey: "folderImport.fmtTxt", cls: "chip-txt" },
    { key: "other", labelKey: "folderImport.fmtOther", cls: "chip-zip" }
  ];
  const catCounts = new Map();
  const extCounts = new Map();
  for (const f of files) {
    const ck = getQueueCategoryForFile(f);
    catCounts.set(ck, (catCounts.get(ck) || 0) + 1);
    const ex = String(f.ext || "").toLowerCase();
    if (ex) extCounts.set(ex, (extCounts.get(ex) || 0) + 1);
  }
  const hasFilter = _queueFilterCats.size > 0 || _queueFilterExts.size > 0;
  const shownCount = files.filter(doesQueueFileMatchFilter).length;

  const chipsHtml = catDefs
    .filter(c => catCounts.has(c.key))
    .map(c => `
      <button type="button" class="fi-fmt-chip ${c.cls} ${_queueFilterCats.has(c.key) ? "active" : ""}" data-qfilt-cat="${c.key}">
        <span>${esc(t(c.labelKey))}</span>
        <span class="fi-chip-cnt">(${catCounts.get(c.key)})</span>
      </button>`)
    .join("");

  const extList = [...extCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const extHtml = _queueExtsExpanded && extList.length
    ? `<div class="fi-ext-row" style="width:100%">
        ${extList.map(([ex, cnt]) => `
          <button type="button" class="fi-ext-chip ${_queueFilterExts.has(ex) ? "active" : ""}" data-qfilt-ext="${esc(ex)}">.${esc(ex)} (${cnt})</button>
        `).join("")}
      </div>`
    : "";

  bar.innerHTML = `
    <div class="queue-type-chips">
      <span class="sub" style="font-weight:700">${esc(t("queue.filterTypesLabel"))}</span>
      <button type="button" class="fi-fmt-chip ${!hasFilter ? "active" : ""}" data-qfilt-reset="1">${esc(t("queue.allTypes"))}</button>
      ${chipsHtml}
      ${extList.length > 1 ? `<button type="button" class="fi-ext-chip ${_queueExtsExpanded ? "active" : ""}" id="qfilt-ext-toggle">${esc(t("queue.exactExts"))} ▾</button>` : ""}
    </div>
    <div class="row" style="gap:6px">
      ${hasFilter ? `<span class="sub">${esc(t("queue.filterShowing", { shown: shownCount, total: files.length }))}</span>` : ""}
      ${hasFilter ? `<button type="button" class="btn-outline btn-xs" id="qfilt-sel-match">${esc(t("queue.selectMatchingTypes"))}</button>` : ""}
    </div>
    ${extHtml}
  `;

  bar.onclick = e => {
    const resetBtn = e.target.closest("[data-qfilt-reset]");
    if (resetBtn) {
      _queueFilterCats.clear();
      _queueFilterExts.clear();
      render();
      return;
    }
    const catBtn = e.target.closest("[data-qfilt-cat]");
    if (catBtn) {
      const k = catBtn.dataset.qfiltCat;
      if (_queueFilterCats.has(k)) _queueFilterCats.delete(k);
      else _queueFilterCats.add(k);
      render();
      return;
    }
    const extBtn = e.target.closest("[data-qfilt-ext]");
    if (extBtn) {
      const ex = extBtn.dataset.qfiltExt;
      if (_queueFilterExts.has(ex)) _queueFilterExts.delete(ex);
      else _queueFilterExts.add(ex);
      render();
      return;
    }
    if (e.target.closest("#qfilt-ext-toggle")) {
      _queueExtsExpanded = !_queueExtsExpanded;
      renderQueueFilterBar();
      return;
    }
    if (e.target.closest("#qfilt-sel-match")) {
      files.forEach(f => {
        if ((f.size || 0) <= MAX) f.selected = doesQueueFileMatchFilter(f);
      });
      refresh();
    }
  };
}

function render() {
  const sel = getSelectedFiles();
  $("#cnt").textContent = files.length && sel.length !== files.length
    ? `${sel.length}/${files.length}`
    : String(files.length);
  const grpBtn = $("#queue-group-btn");
  const revBtn = $("#rev");
  const clrBtn = $("#clr");
  if (grpBtn) grpBtn.disabled = files.length === 0;
  if (revBtn) revBtn.disabled = files.length < 2;
  if (clrBtn) clrBtn.disabled = files.length === 0;

  renderQueueFilterBar();

  const visibleEntries = files
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => doesQueueFileMatchFilter(f));

  const L = $("#list");
  L.innerHTML = "";
  const isFiltered = _queueFilterCats.size > 0 || _queueFilterExts.size > 0;
  visibleEntries.forEach(({ f, idx: i }, renderIdx) => {
    if (!isFiltered && renderIdx > 0) {
      L.insertAdjacentHTML(
        "beforeend",
        `<div class="add-slot-row"><button class="add" data-at="${i}">${iconSvg("plus", 12)} ${esc(t("queue.addHere"))}</button></div>`
      );
    }
    const v = pending[f.id] !== undefined ? pending[f.id] : i + 1;
    const isOversized = (f.size || 0) > MAX;
    const isEmpty = (f.size || 0) === 0;
    const isChecked = !isOversized && f.selected !== false;
    const folderLabel = f.subfolderPath || f.folderName || "";
    const folderBadge = folderLabel
      ? ` · <span class="folder-badge" title="${esc(f.relativePath || folderLabel)}">${iconSvg("folder", 11)}${renderSafePath(folderLabel, "/")}</span>`
      : "";
    const badText = f.badKey ? t(f.badKey, f.badParams || {}) : f.bad;
    const emptyBadge = isEmpty ? ` · <span class="fi-empty-badge">${esc(t("folderImport.emptyBadge"))}</span>` : "";
    const emptyAdvice = isEmpty ? `<div class="fi-file-advice">${esc(t("queue.emptyFileQueuedWarn"))}</div>` : "";
    const warnLine = badText ? `<div class="fi-file-warn" title="${esc(badText)}">${esc(badText)}</div>` : "";

    const d = document.createElement("div");
    d.className = isOversized ? "card card-unchecked" : (isChecked ? "card" : "card card-unchecked");
    d.draggable = !isFiltered;
    d.dataset.id = f.id;
    d.innerHTML = `
      <input type="checkbox" class="queue-check" data-qsel="${f.id}" ${isChecked ? "checked" : ""} ${isOversized ? "disabled" : ""} aria-label="${esc(t("queue.includeAria", { name: f.name }))}" title="${esc(isOversized ? t("folderImport.oversizedDisabled") : t("queue.includeTitle"))}">
      <span class="drag-grip" title="${esc(t("queue.dragTitle"))}">${iconSvg("grip-vertical", 15)}</span>
      <span class="pos">${i + 1}</span>
      <div class="ico kind-${esc(f.kind)}">${icon(f)}</div>
      <div class="meta">
        <div class="nm" title="${esc(f.relativePath || f.name)}"><bdi>${esc(f.name)}</bdi></div>
        <div class="sub">${esc(f.ext.toUpperCase() || t("queue.fileBadgeFallback"))} · ${formatFileSize(f.size)}${folderBadge}${emptyBadge}</div>
        ${warnLine}
        ${emptyAdvice}
      </div>
      <input class="rk ${pending[f.id] !== undefined && !/^\d+$/.test(v) ? "bad" : ""}" value="${esc(v)}" data-rk="${f.id}" aria-label="${esc(t("queue.rankAria"))}" title="${esc(t("queue.rankTitle"))}">
      <button class="btn-outline sm" data-up="${i}" ${i && !isFiltered ? "" : "disabled"} aria-label="${esc(t("queue.moveUp"))}" title="${esc(t("queue.moveUp"))}">${iconSvg("chevron-up", 14)}</button>
      <button class="btn-outline sm" data-dn="${i}" ${i < files.length - 1 && !isFiltered ? "" : "disabled"} aria-label="${esc(t("queue.moveDown"))}" title="${esc(t("queue.moveDown"))}">${iconSvg("chevron-down", 14)}</button>
      <button class="btn-danger-ghost sm" data-del="${f.id}" aria-label="${esc(t("queue.removeFile"))}" title="${esc(t("queue.removeFile"))}">${iconSvg("x", 14)}</button>`;
    L.appendChild(d);
  });

  if (!files.length) {
    _queueFilterCats.clear();
    _queueFilterExts.clear();
    renderQueueFilterBar();
    L.innerHTML = `<div class="empty-queue">${esc(t("queue.emptyBefore"))}<strong>${esc(t("staging.selectFiles"))}</strong>${esc(t("queue.emptyMiddle"))}<strong>${esc(t("staging.selectFolder"))}</strong>${esc(t("queue.emptyAfter"))}</div>`;
    closeQueueGroupPopover();
  } else {
    if (!visibleEntries.length) {
      L.innerHTML = `<div class="empty-queue">${esc(t("folderImport.emptyMatch"))}</div>`;
    }
    const qpop = $("#queue-group-popover");
    if (qpop && !qpop.classList.contains("hide")) renderQueueGroupPopover();
  }
}

function updateMergeButtonLabel() {
  const lbl = $("#merge-btn-label");
  if (!lbl) return;
  const sel = getSelectedFiles();
  if (sel.length > 0 && sel.length < files.length) {
    lbl.textContent = tp("staging.mergeCount", sel.length);
  } else {
    lbl.textContent = t("staging.merge");
  }
}

let userPickedZip = false;
let _lastOptsFmt = "";

function refresh() {
  render();
  const has = files.length > 0;
  $("#out").classList.toggle("hide", !has);
  if (!has) {
    userPickedZip = false;
    _lastOptsFmt = "";
    return;
  }
  const fm = formats();
  const fmtEl = $("#fmt");
  const cur = fmtEl.value;
  if (!fm.length) {
    fmtEl.innerHTML = `<option value="">${esc(t("queue.noFilesSelected"))}</option>`;
    fmtEl.disabled = true;
  } else {
    fmtEl.disabled = false;
    fmtEl.innerHTML = fm.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("");
    if (cur === "zip" && !userPickedZip && fm[0][0] !== "zip") {
      fmtEl.value = fm[0][0];
    } else if (fm.some(x => x[0] === cur)) {
      fmtEl.value = cur;
    }
  }
  updateMergeButtonLabel();
  fmtChanged();
}

function fmtChanged() {
  updateMergeButtonLabel();
  const sel = getSelectedFiles();
  const o = $("#opts");
  const mergeBtn = $("#merge-btn");

  if (!sel.length) {
    o.innerHTML = "";
    _lastOptsFmt = "";
    $("#fnote").textContent = t("queue.selectAtLeastOne");
    $("#fnote").classList.remove("hide");
    if (!custom) $("#fn").value = suggest();
    if (mergeBtn) mergeBtn.disabled = true;
    return;
  }

  const f = $("#fmt").value;
  const sameFmt = _lastOptsFmt === f;
  const prevSep = sameFmt ? $("#sep")?.value : undefined;
  const prevHd = sameFmt ? $("#hd")?.value : undefined;
  const prevSm = sameFmt ? $("#sm")?.value : undefined;
  _lastOptsFmt = f;

  let h = "";
  const notes = [];

  if (f === "txt") {
    h = `<div class="field"><label for="sep">${esc(t("queue.sepLabel"))}</label><input type="text" id="sep" value="\\n\\n----------\\n\\n" dir="ltr"></div>
         <div class="field"><label for="hd">${esc(t("queue.headingsLabel"))}</label><select id="hd"><option value="1">${esc(t("queue.headingsInclude"))}</option><option value="0">${esc(t("queue.headingsNone"))}</option></select></div>`;
  }
  if (f === "xlsx" || f === "csv") {
    h = `<div class="field"><label for="sm">${esc(t("queue.combineModeLabel"))}</label><select id="sm">${f === "xlsx" ? `<option value="sheets">${esc(t("queue.combineSheets"))}</option>` : ""}<option value="single">${esc(t("queue.combineSingle"))}</option></select></div>`;
  }
  if (f === "docx") {
    notes.push(t("queue.docxNote"));
  }

  const bad = sel.filter(x => x.kind === "other");
  if (f !== "zip" && bad.length) {
    notes.push(t("queue.otherFmtNote", { count: bad.length }));
  }
  if (f === "pdf" && sel.some(x => x.kind === "img")) {
    notes.push(t("queue.imgPdfNote"));
  }

  o.innerHTML = h;
  if (prevSep !== undefined && $("#sep")) $("#sep").value = prevSep;
  if (prevHd !== undefined && $("#hd")) $("#hd").value = prevHd;
  if (prevSm !== undefined && $("#sm")) $("#sm").value = prevSm;

  const noteStr = notes.join(" ").trim();
  $("#fnote").textContent = noteStr;
  $("#fnote").classList.toggle("hide", !noteStr);
  if (!custom) $("#fn").value = suggest();

  if (mergeBtn) mergeBtn.disabled = f !== "zip" && bad.length > 0;
  if (typeof scheduleStagingTargetEvaluation === "function") scheduleStagingTargetEvaluation();
}

function getQueueFormatPredicate(key) {
  if (key === "pdf") return f => f.kind === "pdf";
  if (key === "img") return f => f.kind === "img";
  if (key === "sheet") return f => f.kind === "xls" || f.kind === "csv";
  if (key === "txt") return f => f.kind === "txt";
  if (key === "docx") return f => f.kind === "docx";
  return () => false;
}

function matchesQueueFolderKey(f, folderKey) {
  if (!folderKey) return false;
  return f.folderName === folderKey
    || f.subfolderPath === folderKey
    || Boolean(f.subfolderPath && f.subfolderPath.startsWith(folderKey + "/"));
}

function renderQueueGroupPopover() {
  const pop = $("#queue-group-popover");
  if (!pop) return;
  const sel = getSelectedFiles();

  const fmtChoices = [
    { key: "pdf", label: t("folderImport.fmtPdf") },
    { key: "img", label: t("folderImport.fmtImg") },
    { key: "docx", label: t("folderImport.fmtDocx") },
    { key: "sheet", label: t("folderImport.fmtXls") },
    { key: "txt", label: t("folderImport.fmtTxt") }
  ].map(c => {
    const pred = getQueueFormatPredicate(c.key);
    const matching = files.filter(f => pred(f) && (f.size || 0) <= MAX);
    const checkedCnt = matching.filter(f => f.selected !== false).length;
    const allIn = matching.length > 0 && checkedCnt === matching.length;
    return { ...c, count: matching.length, checkedCnt, active: allIn };
  }).filter(c => c.count > 0);

  const folderKeys = [...new Set(
    files.flatMap(f => [f.folderName, f.subfolderPath]).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));

  const fmtHtml = fmtChoices.map(c => `
    <button type="button" class="popover-item ${c.active ? "active" : ""}" data-qgrp-fmt="${c.key}" role="menuitemcheckbox" aria-checked="${c.active ? "true" : "false"}">
      <span class="ico-slot">${iconSvg(c.active ? "check-square" : "square", 14)}</span>
      <span class="qgrp-label">${esc(c.label)}</span>
      <span class="qgrp-cnt">${c.checkedCnt}/${c.count}</span>
    </button>`).join("");

  const folderHtml = folderKeys.length
    ? `<div class="popover-title">${esc(t("queue.popByFolder"))}</div>` + folderKeys.map(fk => {
        const matching = files.filter(f => matchesQueueFolderKey(f, fk) && (f.size || 0) <= MAX);
        const checkedCnt = matching.filter(f => f.selected !== false).length;
        const allIn = matching.length > 0 && checkedCnt === matching.length;
        return `
          <button type="button" class="popover-item ${allIn ? "active" : ""}" data-qgrp-folder="${esc(fk)}" role="menuitem">
            <span class="ico-slot">${iconSvg(allIn ? "check-square" : "folder", 14)}</span>
            <span class="qgrp-label" title="${esc(fk)}">${renderSafePath(fk, "/")}</span>
            <span class="qgrp-cnt">${checkedCnt}/${matching.length}</span>
          </button>`;
      }).join("")
    : "";

  pop.innerHTML = `
    <div class="popover-title">${esc(t("queue.popSelection"))}</div>
    <button type="button" class="popover-item ${sel.length === files.length ? "active" : ""}" data-qgrp-act="all" role="menuitem">
      <span class="ico-slot">${iconSvg("check-square", 14)}</span>
      <span class="qgrp-label">${esc(t("queue.popAllFiles"))}</span>
      <span class="qgrp-cnt">${files.length}</span>
    </button>
    <button type="button" class="popover-item ${sel.length === 0 ? "active" : ""}" data-qgrp-act="none" role="menuitem">
      <span class="ico-slot">${iconSvg("x", 14)}</span>
      <span class="qgrp-label">${esc(t("queue.popNone"))}</span>
      <span class="qgrp-cnt">0</span>
    </button>
    ${fmtHtml ? `<div class="popover-title">${esc(t("queue.popByFormat"))}</div>${fmtHtml}` : ""}
    ${folderHtml}
  `;
}

function openQueueGroupPopover(anchorEl) {
  const pop = $("#queue-group-popover");
  if (!pop || !anchorEl || !files.length) return;
  const wasHidden = pop.classList.contains("hide");
  if (!wasHidden) {
    closeQueueGroupPopover();
    return;
  }
  renderQueueGroupPopover();
  const rect = anchorEl.getBoundingClientRect();
  const isRtl = document.documentElement.dir === "rtl";
  const popW = 260;
  const left = isRtl ? rect.right - popW : rect.left;
  pop.style.left = `${Math.max(12, Math.min(window.innerWidth - popW - 12, left))}px`;
  pop.style.top = `${rect.bottom + 6}px`;
  pop.classList.remove("hide");
}

function closeQueueGroupPopover() {
  $("#queue-group-popover")?.classList.add("hide");
}

function applyQueueGroupSelection(type, value) {
  if (!files.length) return;
  if (type === "all") {
    files.forEach(f => { f.selected = (f.size || 0) <= MAX; });
  } else if (type === "none") {
    files.forEach(f => { f.selected = false; });
  } else if (type === "fmt") {
    const pred = getQueueFormatPredicate(value);
    const matching = files.filter(f => pred(f) && (f.size || 0) <= MAX);
    const allIn = matching.length > 0 && matching.every(f => f.selected !== false);
    const nextVal = !allIn;
    matching.forEach(f => { f.selected = nextVal; });
  } else if (type === "folder") {
    const matching = files.filter(f => matchesQueueFolderKey(f, value) && (f.size || 0) <= MAX);
    const allIn = matching.length > 0 && matching.every(f => f.selected !== false);
    const nextVal = !allIn;
    matching.forEach(f => { f.selected = nextVal; });
  }
  refresh();
}
