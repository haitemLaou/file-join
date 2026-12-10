/* file-manager.js – staging file cards, list rendering, and format options */
function icon(f) {
  return f.url
    ? `<img src="${f.url}" alt="">`
    : esc((f.ext || "?").slice(0, 4).toUpperCase());
}

function render() {
  $("#cnt").textContent = files.length;
  const revBtn = $("#rev");
  const clrBtn = $("#clr");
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
    const d = document.createElement("div");
    d.className = "card";
    d.draggable = true;
    d.dataset.id = f.id;
    d.innerHTML = `
      <span class="drag-grip" title="Drag to reorder">${iconSvg("grip-vertical", 15)}</span>
      <span class="pos">${i + 1}</span>
      <div class="ico kind-${esc(f.kind)}">${icon(f)}</div>
      <div class="meta">
        <div class="nm" title="${esc(f.name)}">${esc(f.name)}</div>
        <div class="sub">${esc(f.ext.toUpperCase() || "FILE")} · ${fmtSize(f.size)}${f.bad ? ` · <span class="warn">${esc(f.bad)}</span>` : ""}</div>
      </div>
      <input class="rk ${pending[f.id] !== undefined && !/^\d+$/.test(v) ? "bad" : ""}" value="${esc(v)}" data-rk="${f.id}" aria-label="Rank" title="Order position">
      <button class="btn-outline sm" data-up="${i}" ${i ? "" : "disabled"} aria-label="Move up" title="Move up">${iconSvg("chevron-up", 14)}</button>
      <button class="btn-outline sm" data-dn="${i}" ${i < files.length - 1 ? "" : "disabled"} aria-label="Move down" title="Move down">${iconSvg("chevron-down", 14)}</button>
      <button class="btn-danger-ghost sm" data-del="${f.id}" aria-label="Remove file" title="Remove file">${iconSvg("x", 14)}</button>`;
    L.appendChild(d);
  });

  if (!files.length) {
    L.innerHTML = `<div class="empty-queue">No files queued yet. Drop files above or click <strong>Select Files</strong> to start.</div>`;
  }
}

function refresh() {
  render();
  const has = files.length > 0;
  $("#out").classList.toggle("hide", !has);
  if (!has) return;
  const fm = formats();
  const cur = $("#fmt").value;
  $("#fmt").innerHTML = fm.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  if (fm.some(x => x[0] === cur)) $("#fmt").value = cur;
  fmtChanged();
}

function fmtChanged() {
  const f = $("#fmt").value;
  const o = $("#opts");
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

  const bad = files.filter(x => x.kind === "other");
  if (f !== "zip" && bad.length) {
    n += ` ${bad.length} file(s) can’t be merged in this format; choose ZIP to include them.`;
  }
  if (f === "pdf" && files.some(x => x.kind === "img")) {
    n += " Each image goes on its own A4 page with proportions preserved.";
  }

  o.innerHTML = h;
  $("#fnote").textContent = n.trim();
  $("#fnote").classList.toggle("hide", !n.trim());
  if (!custom) $("#fn").value = suggest();

  const mergeBtn = $("#merge-btn");
  if (mergeBtn) mergeBtn.disabled = f !== "zip" && bad.length > 0;
}
