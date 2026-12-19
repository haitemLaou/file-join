/* file-manager.js – staging file cards, list rendering, and format options */
function icon(f) {
  return f.url
    ? `<img src="${f.url}" alt="">`
    : esc((f.ext || "?").slice(0, 4).toUpperCase());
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

  const L = $("#list");
  L.innerHTML = "";
  files.forEach((f, i) => {
    if (i > 0) {
      L.insertAdjacentHTML(
        "beforeend",
        `<div class="add-slot-row"><button class="add" data-at="${i}">${iconSvg("plus", 12)} Add here</button></div>`
      );
    }
    const v = pending[f.id] !== undefined ? pending[f.id] : i + 1;
    const isChecked = f.selected !== false;
    const folderLabel = f.subfolderPath || f.folderName || "";
    const folderBadge = folderLabel
      ? ` · <span class="folder-badge" title="${esc(f.relativePath || folderLabel)}">${iconSvg("folder", 11)}<span>${esc(folderLabel)}</span></span>`
      : "";
    const d = document.createElement("div");
    d.className = isChecked ? "card" : "card card-unchecked";
    d.draggable = true;
    d.dataset.id = f.id;
    d.innerHTML = `
      <input type="checkbox" class="queue-check" data-qsel="${f.id}" ${isChecked ? "checked" : ""} aria-label="Include ${esc(f.name)} in merge" title="Include in merge">
      <span class="drag-grip" title="Drag to reorder">${iconSvg("grip-vertical", 15)}</span>
      <span class="pos">${i + 1}</span>
      <div class="ico kind-${esc(f.kind)}">${icon(f)}</div>
      <div class="meta">
        <div class="nm" title="${esc(f.relativePath || f.name)}">${esc(f.name)}</div>
        <div class="sub">${esc(f.ext.toUpperCase() || "FILE")} · ${fmtSize(f.size)}${folderBadge}${f.bad ? ` · <span class="warn">${esc(f.bad)}</span>` : ""}</div>
      </div>
      <input class="rk ${pending[f.id] !== undefined && !/^\d+$/.test(v) ? "bad" : ""}" value="${esc(v)}" data-rk="${f.id}" aria-label="Rank" title="Order position">
      <button class="btn-outline sm" data-up="${i}" ${i ? "" : "disabled"} aria-label="Move up" title="Move up">${iconSvg("chevron-up", 14)}</button>
      <button class="btn-outline sm" data-dn="${i}" ${i < files.length - 1 ? "" : "disabled"} aria-label="Move down" title="Move down">${iconSvg("chevron-down", 14)}</button>
      <button class="btn-danger-ghost sm" data-del="${f.id}" aria-label="Remove file" title="Remove file">${iconSvg("x", 14)}</button>`;
    L.appendChild(d);
  });

  if (!files.length) {
    L.innerHTML = `<div class="empty-queue">No files queued yet. Drop files or folders above, or click <strong>Select Files</strong> / <strong>Select Folder</strong> to start.</div>`;
    closeQueueGroupPopover();
  } else {
    const qpop = $("#queue-group-popover");
    if (qpop && !qpop.classList.contains("hide")) renderQueueGroupPopover();
  }
}

function updateMergeButtonLabel() {
  const lbl = $("#merge-btn-label");
  if (!lbl) return;
  const sel = getSelectedFiles();
  if (sel.length > 0 && sel.length < files.length) {
    lbl.textContent = `Merge (${sel.length} ${sel.length === 1 ? "file" : "files"})`;
  } else {
    lbl.textContent = "Merge";
  }
}

let userPickedZip = false;

function refresh() {
  render();
  const has = files.length > 0;
  $("#out").classList.toggle("hide", !has);
  if (!has) {
    userPickedZip = false;
    return;
  }
  const fm = formats();
  const fmtEl = $("#fmt");
  const cur = fmtEl.value;
  if (!fm.length) {
    fmtEl.innerHTML = `<option value="">No files selected</option>`;
    fmtEl.disabled = true;
  } else {
    fmtEl.disabled = false;
    fmtEl.innerHTML = fm.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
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
    $("#fnote").textContent = "Select at least 1 checked file in the queue to merge.";
    $("#fnote").classList.remove("hide");
    if (!custom) $("#fn").value = suggest();
    if (mergeBtn) mergeBtn.disabled = true;
    return;
  }

  const f = $("#fmt").value;
  let h = "";
  let n = "";

  if (f === "txt") {
    h = `<div class="field"><label for="sep">Separator (use \\n for new line)</label><input type="text" id="sep" value="\\n\\n----------\\n\\n"></div>
         <div class="field"><label for="hd">Filename headings</label><select id="hd"><option value="1">Include original filenames as headings</option><option value="0">No headings</option></select></div>`;
  }
  if (f === "xlsx" || f === "csv") {
    h = `<div class="field"><label for="sm">Combine mode</label><select id="sm">${f === "xlsx" ? `<option value="sheets">Keep each worksheet (one sheet per source)</option>` : ""}<option value="single">Combine tables into one worksheet (repeated headers removed)</option></select></div>`;
  }
  if (f === "docx") {
    n = "Browser DOCX merging appends each document’s body text and basic formatting to the first file, separated by page breaks. Images, numbering and custom styles from later files may not carry over. For exact formatting, use ZIP.";
  }

  const bad = sel.filter(x => x.kind === "other");
  if (f !== "zip" && bad.length) {
    n += ` ${bad.length} file(s) can’t be merged in this format; choose ZIP to include them.`;
  }
  if (f === "pdf" && sel.some(x => x.kind === "img")) {
    n += " Each image goes on its own A4 page with proportions preserved.";
  }

  o.innerHTML = h;
  $("#fnote").textContent = n.trim();
  $("#fnote").classList.toggle("hide", !n.trim());
  if (!custom) $("#fn").value = suggest();

  if (mergeBtn) mergeBtn.disabled = f !== "zip" && bad.length > 0;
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
    { key: "pdf", label: "Only PDFs" },
    { key: "img", label: "Only Images" },
    { key: "sheet", label: "Only Spreadsheets" },
    { key: "txt", label: "Only Text" },
    { key: "docx", label: "Only DOCX" }
  ].map(c => {
    const pred = getQueueFormatPredicate(c.key);
    const matching = files.filter(pred);
    const onlyActive = matching.length > 0 && sel.length === matching.length && matching.every(f => f.selected !== false);
    return { ...c, count: matching.length, active: onlyActive };
  }).filter(c => c.count > 0);

  const folderKeys = [...new Set(
    files.flatMap(f => [f.folderName, f.subfolderPath]).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));

  const fmtHtml = fmtChoices.map(c => `
    <button type="button" class="popover-item ${c.active ? "active" : ""}" data-qgrp-fmt="${c.key}" role="menuitem">
      <span class="ico-slot">${iconSvg("filter", 14)}</span>
      <span class="qgrp-label">${esc(c.label)}</span>
      <span class="qgrp-cnt">${c.count}</span>
    </button>`).join("");

  const folderHtml = folderKeys.length
    ? `<div class="popover-title">By Source Folder</div>` + folderKeys.map(fk => {
        const matching = files.filter(f => matchesQueueFolderKey(f, fk));
        const checkedCnt = matching.filter(f => f.selected !== false).length;
        const allIn = matching.length > 0 && checkedCnt === matching.length;
        return `
          <button type="button" class="popover-item ${allIn ? "active" : ""}" data-qgrp-folder="${esc(fk)}" role="menuitem">
            <span class="ico-slot">${iconSvg(allIn ? "check-square" : "folder", 14)}</span>
            <span class="qgrp-label" title="${esc(fk)}">${esc(fk)}</span>
            <span class="qgrp-cnt">${checkedCnt}/${matching.length}</span>
          </button>`;
      }).join("")
    : "";

  pop.innerHTML = `
    <div class="popover-title">Selection</div>
    <button type="button" class="popover-item ${sel.length === files.length ? "active" : ""}" data-qgrp-act="all" role="menuitem">
      <span class="ico-slot">${iconSvg("check-square", 14)}</span>
      <span class="qgrp-label">All files</span>
      <span class="qgrp-cnt">${files.length}</span>
    </button>
    <button type="button" class="popover-item ${sel.length === 0 ? "active" : ""}" data-qgrp-act="none" role="menuitem">
      <span class="ico-slot">${iconSvg("x", 14)}</span>
      <span class="qgrp-label">None</span>
      <span class="qgrp-cnt">0</span>
    </button>
    ${fmtHtml ? `<div class="popover-title">By Format</div>${fmtHtml}` : ""}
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
  pop.style.left = `${Math.max(12, Math.min(window.innerWidth - 260, rect.left))}px`;
  pop.style.top = `${rect.bottom + 6}px`;
  pop.classList.remove("hide");
}

function closeQueueGroupPopover() {
  $("#queue-group-popover")?.classList.add("hide");
}

function applyQueueGroupSelection(type, value) {
  if (!files.length) return;
  if (type === "all") {
    files.forEach(f => { f.selected = true; });
  } else if (type === "none") {
    files.forEach(f => { f.selected = false; });
  } else if (type === "fmt") {
    const pred = getQueueFormatPredicate(value);
    files.forEach(f => { f.selected = pred(f); });
  } else if (type === "folder") {
    const matching = files.filter(f => matchesQueueFolderKey(f, value));
    const allIn = matching.length > 0 && matching.every(f => f.selected !== false);
    const nextVal = !allIn;
    matching.forEach(f => { f.selected = nextVal; });
  }
  refresh();
}
