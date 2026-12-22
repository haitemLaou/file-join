/* utils.js – shared helpers, UI notifications, and color/download utilities */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function formatFileSize(bytes) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${Math.round(b)} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1073741824) return `${(b / 1048576).toFixed(2)} MB`;
  return `${(b / 1073741824).toFixed(2)} GB`;
}
const fmtSize = formatFileSize;

/**
 * Safely renders hierarchical file/folder paths in left-to-right segment order
 * even when segments mix Arabic (RTL), French, and English (LTR) text.
 */
function renderSafePath(pathStr, separator = "/") {
  const raw = String(pathStr || "").replace(/\\/g, "/");
  const segments = raw.split("/").filter(Boolean);
  if (!segments.length) return `<span class="bidi-path" dir="ltr"></span>`;
  const sepHtml = `<span class="bidi-sep" aria-hidden="true">${esc(separator)}</span>`;
  const segHtml = segments
    .map(seg => `<bdi class="bidi-seg">${esc(seg)}</bdi>`)
    .join(sepHtml);
  return `<span class="bidi-path" dir="ltr">${segHtml}</span>`;
}
const tick = () => new Promise(r => setTimeout(r, 0));
const MAX = 300 * 1048576;
const buf = f => f.file.arrayBuffer();
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const deepClone = obj => JSON.parse(JSON.stringify(obj));

let _seq = 0;
const nextId = (prefix = "id") => `${prefix}_${++_seq}`;

function showBusy(title, sub = "", pct = 0) {
  const ov = $("#busy-overlay");
  if (!ov) return;
  $("#busy-title").textContent = title;
  $("#busy-sub").textContent = sub;
  $("#busy-pb").value = Math.round(pct * 100);
  ov.classList.remove("hide");
}

function updateBusy(pct, sub) {
  const pb = $("#busy-pb");
  if (pb) pb.value = Math.round(clamp(pct, 0, 1) * 100);
  if (sub !== undefined && $("#busy-sub")) $("#busy-sub").textContent = sub;
}

function hideBusy() {
  const ov = $("#busy-overlay");
  if (ov) ov.classList.add("hide");
}

function toast(msg, type = "ok", ms = 2800, action = null) {
  const stack = $("#toast-stack");
  if (!stack) return;
  while (stack.children.length >= 2) {
    stack.firstElementChild.remove();
  }
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="ico-slot">${iconSvg(type === "err" ? "alert-triangle" : "check", 16)}</span><span class="toast-msg">${esc(msg)}</span>`;

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    clearTimeout(timer);
    el.style.opacity = "0";
    el.style.transform = "translateY(6px)";
    el.style.transition = "opacity 0.2s, transform 0.2s";
    setTimeout(() => el.remove(), 220);
  };

  if (action && typeof action.onClick === "function") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-action-btn";
    btn.textContent = action.label || (typeof t === "function" ? t("confirm.undoBtn") : "Undo");
    let clicked = false;
    btn.addEventListener("click", e => {
      e.stopPropagation();
      if (clicked) return;
      clicked = true;
      dismiss();
      action.onClick();
    });
    el.appendChild(btn);
  }

  stack.appendChild(el);
  const timer = setTimeout(dismiss, ms);
}

function rgbToHex(r, g, b) {
  const h = n => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function hexToRgb01(hex) {
  const clean = (hex || "#000000").replace("#", "");
  const full = clean.length === 3 ? clean.split("").map(c => c + c).join("") : clean.padEnd(6, "0");
  const num = parseInt(full, 16);
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255
  };
}

async function triggerDownload(filename, blob) {
  try {
    if (typeof claude !== "undefined" && claude && typeof claude.use === "function") {
      const d = await claude.use("downloads");
      if (d) {
        await d.save({ filename, data: blob });
        return;
      }
    }
  } catch (e) {
    if (e && e.code === "declined") return;
  }
  const u = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = u;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}
