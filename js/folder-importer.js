/* folder-importer.js – recursive folder upload, OS junk filtering, natural sorting & Group Picker modal */

const SKIP_SYSTEM_FILENAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

const FOLDER_FORMAT_META = {
  pdf:   { key: "pdf",   labelKey: "folderImport.fmtPdf",   chipCls: "chip-pdf" },
  img:   { key: "img",   labelKey: "folderImport.fmtImg",   chipCls: "chip-img" },
  txt:   { key: "txt",   labelKey: "folderImport.fmtTxt",   chipCls: "chip-txt" },
  xls:   { key: "xls",   labelKey: "folderImport.fmtXls",   chipCls: "chip-xls" },
  csv:   { key: "csv",   labelKey: "folderImport.fmtCsv",   chipCls: "chip-xls" },
  docx:  { key: "docx",  labelKey: "folderImport.fmtDocx",  chipCls: "chip-doc" },
  other: { key: "other", labelKey: "folderImport.fmtOther", chipCls: "chip-zip" }
};
const FOLDER_LOOSE_KEY = "__LOOSE_FILES__";
const FOLDER_DEFAULT_KEY = "__DEFAULT_FOLDER__";

const FOLDER_FORMAT_ORDER = ["pdf", "img", "txt", "xls", "csv", "docx", "other"];

let activeFolderModalState = null;
let activeFolderPreviewState = null;

const MAX_PREVIEW_TEXT_BYTES = 100 * 1024;
const MAX_PREVIEW_SHEET_ROWS = 50;
const PREVIEW_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);
const PREVIEW_TEXT_EXTS = new Set(["txt", "md", "csv", "log", "json"]);
const PREVIEW_SHEET_EXTS = new Set(["xlsx", "xls"]);

function isSkippableSystemFile(name) {
  const base = String(name || "").split(/[\\/]/).pop().trim();
  if (!base) return true;
  const lower = base.toLowerCase();
  return SKIP_SYSTEM_FILENAMES.has(lower) || base.startsWith("~$");
}

function compareNaturalStrings(a, b) {
  return String(a || "").localeCompare(String(b || ""), undefined, {
    numeric: true,
    sensitivity: "base"
  });
}

function buildFolderFileMeta(file, relativeOverride = "") {
  const rawRel = relativeOverride || file.webkitRelativePath || file._relativePath || file.name || "";
  const rel = String(rawRel).replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = rel.split("/").filter(Boolean);
  const fromDirectory = parts.length > 1;
  const folderName = fromDirectory ? parts[0] : "";
  const subfolderPath = fromDirectory ? parts.slice(0, -1).join("/") : "";
  const isNested = parts.length > 2;
  return {
    file,
    name: file.name,
    size: file.size || 0,
    lastModified: file.lastModified || 0,
    relativePath: rel || file.name,
    folderName,
    subfolderPath,
    fromDirectory,
    isNested
  };
}

/**
 * Exhaustively reads all entries from a FileSystemDirectoryReader because
 * Chromium batches readEntries() to at most 100 entries per call.
 */
async function readAllDirectoryEntries(dirEntry) {
  const reader = dirEntry.createReader();
  const all = [];
  while (true) {
    const batch = await new Promise((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch || !batch.length) break;
    all.push(...batch);
  }
  return all;
}

async function traverseFileSystemEntry(entry, parentPath, collector) {
  if (!entry) return;
  if (entry.isFile) {
    if (isSkippableSystemFile(entry.name)) {
      collector.skippedSystem++;
      return;
    }
    const file = await new Promise((resolve, reject) => {
      entry.file(resolve, reject);
    });
    if (isSkippableSystemFile(file.name)) {
      collector.skippedSystem++;
      return;
    }
    const rel = parentPath ? `${parentPath}/${entry.name}` : entry.name;
    collector.entries.push(buildFolderFileMeta(file, rel));
    return;
  }
  if (entry.isDirectory) {
    const nextPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      await traverseFileSystemEntry(child, nextPath, collector);
    }
  }
}

/**
 * Extracts dropped items from DataTransfer synchronously first (required by browser DnD API)
 * and recursively expands any dropped folders via webkitGetAsEntry().
 */
async function collectDroppedItems(dataTransfer) {
  const items = [...(dataTransfer?.items || [])];
  const rawFiles = [...(dataTransfer?.files || [])];

  const fsEntries = [];
  for (const item of items) {
    if (item && item.kind === "file" && typeof item.webkitGetAsEntry === "function") {
      const entry = item.webkitGetAsEntry();
      if (entry) fsEntries.push(entry);
    }
  }

  if (fsEntries.length) {
    const hasDirectory = fsEntries.some(e => e.isDirectory);
    const rootFolders = fsEntries.filter(e => e.isDirectory).map(e => e.name);
    const collector = { entries: [], skippedSystem: 0 };
    for (const entry of fsEntries) {
      await traverseFileSystemEntry(entry, "", collector);
    }
    return {
      hasDirectory,
      rootFolders,
      entries: collector.entries,
      skippedSystem: collector.skippedSystem
    };
  }

  // Fallback for environments without webkitGetAsEntry()
  let skippedSystem = 0;
  const entries = [];
  let hasDirectory = false;
  const rootSet = new Set();

  for (const file of rawFiles) {
    if (isSkippableSystemFile(file.name)) {
      skippedSystem++;
      continue;
    }
    const meta = buildFolderFileMeta(file);
    if (meta.fromDirectory) {
      hasDirectory = true;
      if (meta.folderName) rootSet.add(meta.folderName);
    }
    entries.push(meta);
  }

  return {
    hasDirectory,
    rootFolders: [...rootSet],
    entries,
    skippedSystem
  };
}

/**
 * Reads a <input webkitdirectory> FileList into normalized folder entries,
 * automatically filtering out OS junk and temporary Office lock files.
 */
function collectFolderInputEntries(fileList) {
  const list = [...(fileList || [])];
  const entries = [];
  const rootSet = new Set();
  let skippedSystem = 0;

  for (const file of list) {
    if (isSkippableSystemFile(file.name)) {
      skippedSystem++;
      continue;
    }
    const meta = buildFolderFileMeta(file);
    if (!meta.fromDirectory && file.webkitRelativePath) {
      meta.folderName = file.webkitRelativePath.split("/")[0] || t("folderImport.defaultFolderName");
      meta.subfolderPath = meta.folderName;
      meta.fromDirectory = true;
    }
    if (!meta.fromDirectory) {
      meta.folderName = t("folderImport.defaultFolderName");
      meta.subfolderPath = meta.folderName;
      meta.fromDirectory = true;
    }
    if (meta.folderName) rootSet.add(meta.folderName);
    entries.push(meta);
  }

  return {
    hasDirectory: true,
    rootFolders: [...rootSet],
    entries,
    skippedSystem
  };
}

function sortFolderItems(items, sortMode = "natural") {
  const arr = [...items];
  arr.sort((a, b) => {
    if (sortMode === "name-desc") {
      return -compareNaturalStrings(a.name, b.name) || -compareNaturalStrings(a.relativePath, b.relativePath);
    }
    if (sortMode === "path") {
      return compareNaturalStrings(a.relativePath, b.relativePath);
    }
    if (sortMode === "type") {
      return compareNaturalStrings(a.detected?.ext || "", b.detected?.ext || "")
        || compareNaturalStrings(a.name, b.name);
    }
    if (sortMode === "date") {
      return (b.lastModified || 0) - (a.lastModified || 0) || compareNaturalStrings(a.name, b.name);
    }
    return compareNaturalStrings(a.name, b.name) || compareNaturalStrings(a.relativePath, b.relativePath);
  });
  return arr;
}

function getScopedFolderItems(state) {
  if (!state) return [];
  return state.includeSubfolders
    ? state.items
    : state.items.filter(it => !it.isNested);
}

function filterFolderItemsByQuery(items, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return items;
  return items.filter(it =>
    it.name.toLowerCase().includes(q) || it.relativePath.toLowerCase().includes(q)
  );
}

function getCompatibleSummaryForFolder(checkedItems, mode) {
  if (!checkedItems.length) return t("folderImport.compatNone");
  if (mode === "workspace") {
    const supported = checkedItems.filter(it => ["pdf", "img", "txt", "csv"].includes(it.detected.kind) && !it.detected.bad);
    if (!supported.length) return t("folderImport.compatWsNone");
    if (supported.length < checkedItems.length) {
      return t("folderImport.compatWsPartial", {
        supported: supported.length,
        skipped: checkedItems.length - supported.length
      });
    }
    return t("folderImport.compatWsAll", { count: supported.length });
  }

  const kinds = new Set(checkedItems.map(it => it.detected.kind));
  const allIn = allowed => checkedItems.length > 0 && [...kinds].every(k => allowed.includes(k));
  const compat = [];
  if (allIn(["pdf", "img"])) compat.push(t("folderImport.fmtPdf"));
  if (allIn(["txt", "csv"])) compat.push(t("folderImport.fmtTxt"));
  if (allIn(["xls", "csv"])) compat.push("XLSX");
  if (allIn(["csv"])) compat.push(t("folderImport.fmtCsv"));
  if (allIn(["docx"])) compat.push(t("folderImport.fmtDocx"));

  if (compat.length) {
    return t("folderImport.compatTypes", { list: compat.join(", ") });
  }
  return t("folderImport.compatZipOnly");
}

function getSortedCheckedFolderItems(state = activeFolderModalState) {
  if (!state) return [];
  const checked = state.items.filter(it => it.checked && (state.includeSubfolders || !it.isNested));
  return sortFolderItems(checked, state.sortBy);
}

function revokeUnselectedModalUrls(items, keepSet = null) {
  for (const it of items || []) {
    if (it.detected?.url && (!keepSet || !keepSet.has(it))) {
      try { URL.revokeObjectURL(it.detected.url); } catch { /* ignore */ }
    }
  }
}

async function openFolderImportModal(entries, options = {}) {
  const validEntries = [...(entries || [])].filter(e => e && e.file && !isSkippableSystemFile(e.file.name));
  const skippedSystem = options.skippedSystem || 0;

  if (!validEntries.length) {
    const extra = skippedSystem ? t("toasts.folderIgnoredSys", { count: skippedSystem }) : "";
    toast(t("toasts.noImportableFiles", { extra }), "err", 3800);
    return;
  }

  const useBusy = validEntries.length > 40;
  if (useBusy) showBusy(t("workspace.busyScanningFolder"), t("workspace.busyInspectingFiles", { count: validEntries.length }), 0.15);

  let detectedItems;
  try {
    detectedItems = [];
    for (let i = 0; i < validEntries.length; i++) {
      const entry = validEntries[i];
      if (useBusy && i % 25 === 0) updateBusy(0.15 + 0.8 * (i / validEntries.length), entry.name);
      const det = await detect(entry.file);
      const formatKey = FOLDER_FORMAT_META[det.kind] ? det.kind : "other";
      detectedItems.push({
        uid: i + 1,
        ...entry,
        detected: det,
        formatKey,
        checked: true
      });
    }
  } finally {
    if (useBusy) hideBusy();
  }

  const rootFolders = (options.rootFolders && options.rootFolders.length)
    ? options.rootFolders
    : [...new Set(detectedItems.map(it => it.folderName).filter(Boolean))];
  const resolveDisplayFolderName = () => rootFolders.length === 1
    ? rootFolders[0]
    : rootFolders.length > 1
      ? t("folderImport.multiFolderName", {
          count: rootFolders.length,
          names: `${rootFolders.slice(0, 2).join(", ")}${rootFolders.length > 2 ? "…" : ""}`
        })
      : t("folderImport.defaultFolderName");
  const displayFolderName = resolveDisplayFolderName();

  const totalSize = detectedItems.reduce((sum, it) => sum + (it.size || 0), 0);
  const mode = options.mode === "workspace" ? "workspace" : "staging";
  const insertAtPos = options.insertAt ?? null;

  const state = {
    mode,
    insertAt: insertAtPos,
    rootFolders,
    folderTitle: displayFolderName,
    skippedSystem,
    totalSize,
    items: detectedItems,
    includeSubfolders: true,
    searchQuery: "",
    sortBy: "natural",
    collapsedSubfolders: new Set(),
    lastDisplayedUids: [],
    lastCheckedUid: null
  };
  activeFolderModalState = state;

  const hasAnyNested = state.items.some(it => it.isNested);
  const formatFolderStats = () => {
    const baseStats = tp("folderImport.statsBase", state.items.length, { size: fmtSize(totalSize) });
    const sysStats = skippedSystem ? tp("folderImport.statsSystem", skippedSystem) : "";
    return `${baseStats}${sysStats}`;
  };
  state.formatFolderStats = formatFolderStats;
  state.resolveDisplayFolderName = resolveDisplayFolderName;

  const bodyHtml = `
    <div class="fi-header-bar">
      <div class="fi-folder-meta">
        <span class="fi-folder-ico">${iconSvg("folder-open", 18)}</span>
        <div>
          <div class="fi-folder-name" id="fi-folder-name" title="${esc(displayFolderName)}">${esc(displayFolderName)}</div>
          <div class="fi-folder-stats" id="fi-folder-stats">${esc(formatFolderStats())}</div>
        </div>
      </div>
      <label class="fi-subfolder-toggle" title="${esc(t("folderImport.includeSubfoldersTitle"))}" data-i18n-title="folderImport.includeSubfoldersTitle">
        <input type="checkbox" id="fi-include-sub" checked>
        <span data-i18n="${hasAnyNested ? "folderImport.includeSubfolders" : "folderImport.includeSubfoldersNone"}">${esc(hasAnyNested ? t("folderImport.includeSubfolders") : t("folderImport.includeSubfoldersNone"))}</span>
      </label>
    </div>

    <div class="fi-group-bar" id="fi-group-bar"></div>

    <div class="fi-controls-bar">
      <div class="fi-search-wrap">
        <span class="ico-slot muted">${iconSvg("search", 14)}</span>
        <input type="text" id="fi-search" class="fi-search-inp" placeholder="${esc(t("folderImport.searchPlaceholder"))}" data-i18n-placeholder="folderImport.searchPlaceholder" dir="auto">
        <button type="button" class="btn-outline btn-xs" id="fi-select-matching" title="${esc(t("folderImport.selectMatchingTitle"))}" data-i18n="folderImport.selectMatching" data-i18n-title="folderImport.selectMatchingTitle">${esc(t("folderImport.selectMatching"))}</button>
      </div>
      <label class="fi-sort-wrap">
        <span class="sub" data-i18n="folderImport.sortLabel">${esc(t("folderImport.sortLabel"))}</span>
        <select id="fi-sort" class="fi-sort-sel">
          <option value="natural" data-i18n="folderImport.sortNatural">${esc(t("folderImport.sortNatural"))}</option>
          <option value="name-desc" data-i18n="folderImport.sortNameDesc">${esc(t("folderImport.sortNameDesc"))}</option>
          <option value="path" data-i18n="folderImport.sortPath">${esc(t("folderImport.sortPath"))}</option>
          <option value="type" data-i18n="folderImport.sortType">${esc(t("folderImport.sortType"))}</option>
          <option value="date" data-i18n="folderImport.sortDate">${esc(t("folderImport.sortDate"))}</option>
        </select>
      </label>
    </div>

    <div class="fi-list-wrap" id="fi-list-wrap"></div>
  `;

  const footHtml = mode === "workspace"
    ? `
      <div class="fi-foot-wrap">
        <div class="fi-foot-meta">
          <div class="fi-summary" id="fi-summary"></div>
          <div class="fi-compat" id="fi-compat-hint"></div>
        </div>
        <div class="row">
          <button type="button" class="btn-outline" id="fi-cancel-btn" data-i18n="folderImport.cancel">${esc(t("folderImport.cancel"))}</button>
          <button type="button" class="btn-primary" id="fi-merge-btn" data-i18n="folderImport.insertSelectedPages">${esc(t("folderImport.insertSelectedPages"))}</button>
        </div>
      </div>
    `
    : `
      <div class="fi-foot-wrap">
        <div class="fi-foot-meta">
          <div class="fi-summary" id="fi-summary"></div>
          <div class="fi-compat" id="fi-compat-hint"></div>
        </div>
        <div class="row">
          <button type="button" class="btn-outline" id="fi-cancel-btn" data-i18n="folderImport.cancel">${esc(t("folderImport.cancel"))}</button>
          <button type="button" class="btn-outline" id="fi-add-btn" data-i18n="folderImport.addSelectedToQueue">${esc(t("folderImport.addSelectedToQueue"))}</button>
          <button type="button" class="btn-primary" id="fi-merge-btn" data-i18n="folderImport.mergeSelectedNow">${esc(t("folderImport.mergeSelectedNow"))}</button>
        </div>
      </div>
    `;

  openStudioModal(
    mode === "workspace" ? t("folderImport.modalTitleWorkspace") : t("folderImport.modalTitleStaging"),
    bodyHtml,
    footHtml
  );
  $("#studio-modal")?.classList.add("folder-modal-wide");

  bindFolderModalEvents(state);
  renderFolderModalDynamic(state);
}

function refreshOpenFolderModalLanguage() {
  if (!activeFolderModalState) return;
  const st = activeFolderModalState;
  const titleEl = $("#studio-modal-title");
  if (titleEl) {
    titleEl.textContent = st.mode === "workspace"
      ? t("folderImport.modalTitleWorkspace")
      : t("folderImport.modalTitleStaging");
  }
  const fnEl = $("#fi-folder-name");
  if (fnEl && typeof st.resolveDisplayFolderName === "function") {
    const nm = st.resolveDisplayFolderName();
    fnEl.textContent = nm;
    fnEl.title = nm;
  }
  const statsEl = $("#fi-folder-stats");
  if (statsEl && typeof st.formatFolderStats === "function") {
    statsEl.textContent = st.formatFolderStats();
  }
  applyTranslations($("#studio-modal"));
  renderFolderModalDynamic(st);
  if (isFolderPreviewOpen()) {
    applyTranslations($("#fi-preview-backdrop"));
    const item = st.items.find(it => it.uid === activeFolderPreviewState.uid);
    if (item) {
      updatePreviewHeaderAndFooter(st, item);
      renderActivePreviewBody(item, activeFolderPreviewState);
    }
  }
}

function renderFolderModalDynamic(state) {
  const scoped = getScopedFolderItems(state);
  const displayed = sortFolderItems(filterFolderItemsByQuery(scoped, state.searchQuery), state.sortBy);

  // 1. One-click Group Selection Bar
  const groupBar = $("#fi-group-bar");
  if (groupBar) {
    const counts = new Map();
    for (const it of scoped) {
      counts.set(it.formatKey, (counts.get(it.formatKey) || 0) + 1);
    }

    const chipsHtml = FOLDER_FORMAT_ORDER
      .filter(k => counts.has(k))
      .map(k => {
        const meta = FOLDER_FORMAT_META[k];
        const label = t(meta.labelKey);
        const grpItems = scoped.filter(it => it.formatKey === k);
        const nonGrpChecked = scoped.some(it => it.formatKey !== k && it.checked);
        const onlyThisActive = grpItems.length > 0 && grpItems.every(it => it.checked) && !nonGrpChecked;
        return `
          <button type="button" class="fi-fmt-chip ${meta.chipCls} ${onlyThisActive ? "active" : ""}" data-fmt-group="${k}" title="${esc(t("folderImport.chipTitle", { label }))}">
            <span>${esc(label)}</span>
            <span class="fi-chip-cnt">(${counts.get(k)})</span>
          </button>`;
      }).join("");

    groupBar.innerHTML = `
      <div class="fi-quick-acts">
        <button type="button" class="btn-outline btn-xs" id="fi-select-all">${esc(t("folderImport.selectAll"))}</button>
        <button type="button" class="btn-outline btn-xs" id="fi-deselect-all">${esc(t("folderImport.deselectAll"))}</button>
      </div>
      <div class="fi-fmt-chips" id="fi-group-chips">${chipsHtml}</div>
    `;
  }

  // 2. Subfolder Groups or Flat File List (preserve scrollTop across live checkbox updates)
  const listWrap = $("#fi-list-wrap");
  if (listWrap) {
    const prevScrollTop = listWrap.scrollTop || 0;
    if (!displayed.length) {
      state.lastDisplayedUids = [];
      listWrap.innerHTML = `<div class="fi-empty">${esc(t("folderImport.emptyMatch"))}</div>`;
    } else {
      const subfoldersPresent = [...new Set(displayed.map(it => it.subfolderPath || FOLDER_LOOSE_KEY))];
      const showSubfolderHeaders = subfoldersPresent.length > 1 || (state.items.some(it => it.isNested) && displayed.some(it => it.isNested));

      if (showSubfolderHeaders) {
        const groups = new Map();
        for (const it of displayed) {
          const key = it.subfolderPath || FOLDER_LOOSE_KEY;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(it);
        }
        const sortedGroupKeys = [...groups.keys()].sort((a, b) => compareNaturalStrings(a, b));
        const visualUids = [];

        listWrap.innerHTML = sortedGroupKeys.map(subKey => {
          const groupItems = groups.get(subKey);
          const collapsed = state.collapsedSubfolders.has(subKey);
          const allSubChecked = groupItems.every(it => it.checked);
          const someSubChecked = groupItems.some(it => it.checked);
          const displaySub = subKey === FOLDER_LOOSE_KEY ? t("folderImport.looseFiles") : subKey;
          const actLabel = collapsed ? t("folderImport.expand") : t("folderImport.collapse");
          if (!collapsed) {
            for (const item of groupItems) visualUids.push(item.uid);
          }
          const rowsHtml = collapsed ? "" : groupItems.map(it => renderFolderFileRow(it)).join("");
          return `
            <div class="fi-subfolder-block" data-sub-group="${esc(subKey)}">
              <div class="fi-subfolder-head">
                <button type="button" class="fi-collapse-btn" data-toggle-sub="${esc(subKey)}" aria-label="${esc(t("folderImport.toggleSubfolderAria", { action: actLabel }))}">
                  ${iconSvg(collapsed ? "chevron-right" : "chevron-down", 14)}
                </button>
                <label class="fi-sub-label">
                  <input type="checkbox" class="fi-sub-check" data-sub-check="${esc(subKey)}" ${allSubChecked ? "checked" : ""} data-indeterminate="${someSubChecked && !allSubChecked ? "1" : "0"}">
                  <span class="ico-slot" style="color:var(--blue)">${iconSvg("folder", 14)}</span>
                  <span class="fi-sub-name" title="${esc(displaySub)}">${esc(displaySub)}</span>
                </label>
                <span class="fi-sub-count">${groupItems.filter(it => it.checked).length}/${groupItems.length}</span>
              </div>
              ${collapsed ? "" : `<div class="fi-subfolder-rows">${rowsHtml}</div>`}
            </div>`;
        }).join("");

        state.lastDisplayedUids = visualUids;
        listWrap.querySelectorAll('.fi-sub-check[data-indeterminate="1"]').forEach(cb => {
          cb.indeterminate = true;
        });
      } else {
        state.lastDisplayedUids = displayed.map(it => it.uid);
        listWrap.innerHTML = `<div class="fi-flat-rows">${displayed.map(it => renderFolderFileRow(it)).join("")}</div>`;
      }
    }
    listWrap.scrollTop = prevScrollTop;
  }

  // 3. Footer summary & action button states
  const checkedScoped = scoped.filter(it => it.checked);
  const selectedBytes = checkedScoped.reduce((sum, it) => sum + (it.size || 0), 0);
  const summaryEl = $("#fi-summary");
  const compatEl = $("#fi-compat-hint");
  if (summaryEl) {
    summaryEl.textContent = tp("folderImport.summary", scoped.length, {
      checked: checkedScoped.length,
      total: scoped.length,
      size: fmtSize(selectedBytes)
    });
  }
  if (compatEl) {
    compatEl.textContent = getCompatibleSummaryForFolder(checkedScoped, state.mode);
  }

  const addBtn = $("#fi-add-btn");
  const mergeBtn = $("#fi-merge-btn");
  if (addBtn) addBtn.disabled = checkedScoped.length === 0;
  if (mergeBtn) {
    if (state.mode === "workspace") {
      const supportedCount = checkedScoped.filter(it => ["pdf", "img", "txt", "csv"].includes(it.detected.kind) && !it.detected.bad).length;
      mergeBtn.disabled = supportedCount === 0;
    } else {
      mergeBtn.disabled = checkedScoped.length === 0;
    }
  }
}

function getFolderItemBadgeInfo(it) {
  const extRaw = String(it.detected?.ext || it.name.split(".").pop() || "").toLowerCase();
  const extLabel = (extRaw || "file").toUpperCase().slice(0, 4);
  let kindCls = `kind-${esc(it.detected?.kind || "other")}`;
  if (PREVIEW_IMAGE_EXTS.has(extRaw)) kindCls = "kind-img";
  else if (PREVIEW_TEXT_EXTS.has(extRaw)) kindCls = extRaw === "csv" ? "kind-csv" : "kind-txt";
  else if (PREVIEW_SHEET_EXTS.has(extRaw)) kindCls = "kind-xls";
  else if (extRaw === "docx") kindCls = "kind-docx";
  else if (extRaw === "pdf") kindCls = "kind-pdf";
  return { extRaw, extLabel, kindCls };
}

function renderFolderFileRow(it) {
  const { extLabel, kindCls } = getFolderItemBadgeInfo(it);
  const modStr = it.lastModified ? new Date(it.lastModified).toLocaleDateString() : "";
  const activePvCls = activeFolderPreviewState && activeFolderPreviewState.uid === it.uid ? " previewing" : "";
  const badMsg = it.detected?.badKey
    ? t(it.detected.badKey, it.detected.badParams || {})
    : it.detected?.bad;
  return `
    <div class="fi-file-row ${it.checked ? "" : "unchecked"}${activePvCls}" data-fi-uid="${it.uid}">
      <div class="fi-check-zone" data-fi-check-zone="${it.uid}" title="${esc(t("folderImport.toggleSelectionTitle"))}">
        <input type="checkbox" class="fi-item-check" data-fi-check="${it.uid}" ${it.checked ? "checked" : ""} aria-label="${esc(t("folderImport.selectFileAria", { name: it.name }))}">
      </div>
      <div class="fi-preview-zone" data-fi-preview="${it.uid}" role="button" tabindex="0" title="${esc(t("folderImport.clickToPreviewTitle", { name: it.name }))}">
        <span class="fi-ext-pill ${kindCls}">${esc(extLabel)}</span>
        <span class="fi-file-main">
          <span class="fi-file-name" title="${esc(it.relativePath)}">${esc(it.name)}</span>
          <span class="fi-file-sub">${esc(it.relativePath)} · ${fmtSize(it.size)}${modStr ? ` · ${modStr}` : ""}${badMsg ? ` · <span class="warn">${esc(badMsg)}</span>` : ""}</span>
        </span>
        <span class="fi-preview-hint" title="${esc(t("folderImport.clickToPreviewHint"))}" aria-hidden="true">${iconSvg("eye", 15)}</span>
      </div>
    </div>`;
}

function applyFolderRowCheckboxToggle(state, uidVal, nextChecked, isShift = false) {
  const item = state.items.find(it => it.uid === uidVal);
  if (!item) return;

  if (isShift && state.lastCheckedUid != null && Array.isArray(state.lastDisplayedUids) && state.lastDisplayedUids.length) {
    const startIdx = state.lastDisplayedUids.indexOf(state.lastCheckedUid);
    const endIdx = state.lastDisplayedUids.indexOf(uidVal);
    if (startIdx >= 0 && endIdx >= 0) {
      const lo = Math.min(startIdx, endIdx);
      const hi = Math.max(startIdx, endIdx);
      const sliceSet = new Set(state.lastDisplayedUids.slice(lo, hi + 1));
      for (const candidate of state.items) {
        if (sliceSet.has(candidate.uid)) candidate.checked = nextChecked;
      }
      state.lastCheckedUid = uidVal;
      renderFolderModalDynamic(state);
      syncPreviewSelectionFooter();
      return;
    }
  }

  item.checked = nextChecked;
  state.lastCheckedUid = uidVal;
  renderFolderModalDynamic(state);
  syncPreviewSelectionFooter();
}

function bindFolderModalEvents(state) {
  const includeSubCb = $("#fi-include-sub");
  if (includeSubCb) {
    includeSubCb.onchange = () => {
      state.includeSubfolders = includeSubCb.checked;
      if (!state.includeSubfolders) {
        for (const it of state.items) {
          if (it.isNested) it.checked = false;
        }
      }
      renderFolderModalDynamic(state);
    };
  }

  const searchInp = $("#fi-search");
  if (searchInp) {
    searchInp.oninput = () => {
      state.searchQuery = searchInp.value;
      renderFolderModalDynamic(state);
    };
  }

  const selectMatchingBtn = $("#fi-select-matching");
  if (selectMatchingBtn) {
    selectMatchingBtn.onclick = () => {
      const scoped = getScopedFolderItems(state);
      const matches = new Set(filterFolderItemsByQuery(scoped, state.searchQuery).map(it => it.uid));
      for (const it of scoped) {
        it.checked = matches.has(it.uid);
      }
      renderFolderModalDynamic(state);
    };
  }

  const sortSel = $("#fi-sort");
  if (sortSel) {
    sortSel.onchange = () => {
      state.sortBy = sortSel.value || "natural";
      renderFolderModalDynamic(state);
    };
  }

  const groupBar = $("#fi-group-bar");
  if (groupBar) {
    groupBar.onclick = e => {
      if (e.target.closest("#fi-select-all")) {
        for (const it of getScopedFolderItems(state)) it.checked = true;
        renderFolderModalDynamic(state);
        return;
      }
      if (e.target.closest("#fi-deselect-all")) {
        for (const it of getScopedFolderItems(state)) it.checked = false;
        renderFolderModalDynamic(state);
        return;
      }
      const chip = e.target.closest("[data-fmt-group]");
      if (chip) {
        const key = chip.dataset.fmtGroup;
        const scoped = getScopedFolderItems(state);
        const target = scoped.filter(it => it.formatKey === key);
        const nonTargetChecked = scoped.some(it => it.formatKey !== key && it.checked);
        const onlyThisSelected = target.length > 0 && target.every(it => it.checked) && !nonTargetChecked;
        for (const it of scoped) {
          it.checked = onlyThisSelected ? false : it.formatKey === key;
        }
        renderFolderModalDynamic(state);
      }
    };
  }

  const listWrap = $("#fi-list-wrap");
  let pendingShiftCheck = false;
  if (listWrap) {
    listWrap.onclick = e => {
      const toggleBtn = e.target.closest("[data-toggle-sub]");
      if (toggleBtn) {
        const subKey = toggleBtn.dataset.toggleSub;
        if (state.collapsedSubfolders.has(subKey)) {
          state.collapsedSubfolders.delete(subKey);
        } else {
          state.collapsedSubfolders.add(subKey);
        }
        renderFolderModalDynamic(state);
        return;
      }

      const itemCb = e.target.closest("[data-fi-check]");
      if (itemCb) {
        e.stopPropagation();
        pendingShiftCheck = Boolean(e.shiftKey);
        return;
      }

      const checkZone = e.target.closest("[data-fi-check-zone]");
      if (checkZone) {
        e.preventDefault();
        e.stopPropagation();
        const uidVal = Number(checkZone.dataset.fiCheckZone);
        const item = state.items.find(it => it.uid === uidVal);
        if (item) {
          applyFolderRowCheckboxToggle(state, uidVal, !item.checked, Boolean(e.shiftKey));
        }
        return;
      }

      const previewZone = e.target.closest("[data-fi-preview]");
      if (previewZone) {
        const uidVal = Number(previewZone.dataset.fiPreview);
        openFolderFilePreview(uidVal);
      }
    };

    listWrap.onkeydown = e => {
      if (e.key === "Enter") {
        const previewZone = e.target.closest?.("[data-fi-preview]");
        if (previewZone) {
          e.preventDefault();
          openFolderFilePreview(Number(previewZone.dataset.fiPreview));
        }
      }
    };

    listWrap.onchange = e => {
      const subCb = e.target.closest("[data-sub-check]");
      if (subCb) {
        pendingShiftCheck = false;
        const subKey = subCb.dataset.subCheck;
        const checked = subCb.checked;
        const scoped = filterFolderItemsByQuery(getScopedFolderItems(state), state.searchQuery);
        for (const it of scoped) {
          if ((it.subfolderPath || FOLDER_LOOSE_KEY) === subKey) {
            it.checked = checked;
          }
        }
        renderFolderModalDynamic(state);
        return;
      }

      const itemCb = e.target.closest("[data-fi-check]");
      if (itemCb) {
        const uidVal = Number(itemCb.dataset.fiCheck);
        const useShift = pendingShiftCheck;
        pendingShiftCheck = false;
        applyFolderRowCheckboxToggle(state, uidVal, itemCb.checked, useShift);
      }
    };
  }

  const cancelBtn = $("#fi-cancel-btn");
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      closeFolderFilePreview();
      revokeUnselectedModalUrls(state.items);
      activeFolderModalState = null;
      closeStudioModal();
    };
  }

  const addBtn = $("#fi-add-btn");
  if (addBtn) {
    addBtn.onclick = async () => {
      const chosen = getSortedCheckedFolderItems(state);
      if (!chosen.length) return;
      closeFolderFilePreview();
      revokeUnselectedModalUrls(state.items, new Set(chosen));
      activeFolderModalState = null;
      closeStudioModal();
      await addFiles(chosen, state.insertAt);
      const unit = chosen.length === 1 ? t("toasts.fileUnitOne") : t("toasts.fileUnitOther");
      toast(t("toasts.addedFilesToQueue", { count: chosen.length, unit }));
    };
  }

  const mergeBtn = $("#fi-merge-btn");
  if (mergeBtn) {
    mergeBtn.onclick = async () => {
      const chosen = getSortedCheckedFolderItems(state);
      if (!chosen.length) return;
      closeFolderFilePreview();
      if (state.mode === "workspace") {
        revokeUnselectedModalUrls(state.items);
        const targetIndex = state.insertAt ?? workspace.pages.length;
        activeFolderModalState = null;
        closeStudioModal();
        await importFilesIntoWorkspace(chosen.map(it => it.file), targetIndex);
        return;
      }

      revokeUnselectedModalUrls(state.items, new Set(chosen));
      activeFolderModalState = null;
      closeStudioModal();
      await addFiles(chosen, state.insertAt);
      await mergeIntoWorkspace();
    };
  }
}

/* =========================================================
   Stacked Quick-Look File Preview Overlay
   ========================================================= */
function isFolderPreviewOpen() {
  const backdrop = $("#fi-preview-backdrop");
  return Boolean(backdrop && !backdrop.classList.contains("hide") && activeFolderPreviewState);
}

function revokePreviewResources(pvState = activeFolderPreviewState) {
  if (!pvState) return;
  if (pvState.objectUrl) {
    try { URL.revokeObjectURL(pvState.objectUrl); } catch { /* ignore */ }
    pvState.objectUrl = null;
  }
  if (pvState.pdfDoc && typeof pvState.pdfDoc.destroy === "function") {
    try { pvState.pdfDoc.destroy(); } catch { /* ignore */ }
  }
  pvState.pdfDoc = null;
  pvState.pdfUid = null;
  pvState.xlsxCache = null;
}

function getPreviewNavigationUids(state = activeFolderModalState) {
  if (!state) return [];
  if (Array.isArray(state.lastDisplayedUids) && state.lastDisplayedUids.length) {
    return state.lastDisplayedUids;
  }
  const scoped = getScopedFolderItems(state);
  return sortFolderItems(filterFolderItemsByQuery(scoped, state.searchQuery), state.sortBy).map(it => it.uid);
}

function syncPreviewSelectionFooter() {
  if (!isFolderPreviewOpen() || !activeFolderModalState) return;
  const item = activeFolderModalState.items.find(it => it.uid === activeFolderPreviewState.uid);
  if (!item) return;
  const cb = $("#fi-pv-select-cb");
  const txt = $("#fi-pv-select-text");
  const lbl = $("#fi-pv-select-label");
  if (cb) cb.checked = Boolean(item.checked);
  if (txt) txt.textContent = item.checked ? t("folderImport.selectedForImport") : t("folderImport.notSelected");
  if (lbl) lbl.classList.toggle("active", Boolean(item.checked));
}

function toggleCurrentFolderPreviewSelection(explicitVal) {
  if (!isFolderPreviewOpen() || !activeFolderModalState) return;
  const uidVal = activeFolderPreviewState.uid;
  const item = activeFolderModalState.items.find(it => it.uid === uidVal);
  if (!item) return;
  const nextVal = typeof explicitVal === "boolean" ? explicitVal : !item.checked;
  applyFolderRowCheckboxToggle(activeFolderModalState, uidVal, nextVal, false);
}

function determinePreviewRendererKind(item) {
  const ext = String(item.detected?.ext || item.name.split(".").pop() || "").toLowerCase();
  const badKey = item.detected?.badKey || "";
  const badMsg = badKey ? t(badKey, item.detected.badParams || {}) : String(item.detected?.bad || "");
  const corruptKeys = new Set(["queue.errInvalidPdf", "queue.errInvalidImg", "queue.errInvalidDocx", "queue.errInvalidSheet", "queue.errSizeLimit"]);
  const isCorruptOrOversize = corruptKeys.has(badKey) || badMsg.includes("signature mismatch") || badMsg.includes("limit");

  if (PREVIEW_IMAGE_EXTS.has(ext) && !isCorruptOrOversize) return { kind: "image", ext };
  if (ext === "pdf" && !isCorruptOrOversize) return { kind: "pdf", ext };
  if (PREVIEW_TEXT_EXTS.has(ext)) return { kind: "text", ext };
  if (PREVIEW_SHEET_EXTS.has(ext) && !isCorruptOrOversize) return { kind: "xlsx", ext };
  if (ext === "docx" && !isCorruptOrOversize) return { kind: "docx", ext };
  return { kind: "unsupported", ext, badMsg, badKey };
}

function decodePreviewBytes(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function extractDocxParagraphsFromXml(xmlStr) {
  const blocks = [];
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
      const paras = doc.getElementsByTagName("w:p");
      for (const p of paras) {
        const brs = p.getElementsByTagName("w:br");
        for (const b of brs) {
          if (b.getAttribute("w:type") === "page") blocks.push({ type: "break" });
        }
        const txt = [...p.getElementsByTagName("w:t")].map(t => t.textContent).join("");
        if (txt.trim()) blocks.push({ type: "para", text: txt });
      }
      if (blocks.length) return blocks;
    } catch { /* fall through */ }
  }
  const paraMatches = [...String(xmlStr || "").matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)];
  for (const pm of paraMatches) {
    if (/<w:br[^>]*w:type=["']page["']/.test(pm[1])) blocks.push({ type: "break" });
    const textParts = [...pm[1].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(tm =>
      tm[1]
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
    ).join("");
    if (textParts.trim()) blocks.push({ type: "para", text: textParts });
  }
  return blocks;
}

function bindPreviewControlsOnce() {
  const backdrop = $("#fi-preview-backdrop");
  if (!backdrop || backdrop.dataset.bound === "1") return;
  backdrop.dataset.bound = "1";

  backdrop.onclick = e => {
    if (e.target === backdrop) closeFolderFilePreview();
  };

  const closeBtn = $("#fi-pv-close");
  if (closeBtn) closeBtn.onclick = closeFolderFilePreview;

  const prevBtn = $("#fi-pv-prev");
  if (prevBtn) prevBtn.onclick = () => navigateFolderPreview(-1);

  const nextBtn = $("#fi-pv-next");
  if (nextBtn) nextBtn.onclick = () => navigateFolderPreview(1);

  const selectCb = $("#fi-pv-select-cb");
  if (selectCb) {
    selectCb.onchange = () => toggleCurrentFolderPreviewSelection(selectCb.checked);
  }
}

async function openFolderFilePreview(uidVal) {
  if (!activeFolderModalState) return;
  const state = activeFolderModalState;
  const item = state.items.find(it => it.uid === uidVal);
  if (!item) return;

  bindPreviewControlsOnce();

  if (!activeFolderPreviewState) {
    activeFolderPreviewState = {
      uid: uidVal,
      renderToken: 0,
      objectUrl: null,
      pdfDoc: null,
      pdfUid: null,
      pdfPage: 1,
      pdfTotalPages: 1,
      imageZoom: "fit",
      xlsxCache: null
    };
  } else {
    revokePreviewResources(activeFolderPreviewState);
    activeFolderPreviewState.uid = uidVal;
    activeFolderPreviewState.pdfPage = 1;
    activeFolderPreviewState.pdfTotalPages = 1;
    activeFolderPreviewState.imageZoom = "fit";
  }

  const backdrop = $("#fi-preview-backdrop");
  if (backdrop) {
    backdrop.classList.remove("hide");
    hydrateIcons();
  }
  const dialog = $("#fi-preview-dialog");
  if (dialog) {
    dialog.tabIndex = -1;
    if (typeof dialog.focus === "function") dialog.focus();
  }

  updatePreviewHeaderAndFooter(state, item);
  renderFolderModalDynamic(state);
  await renderActivePreviewBody(item, activeFolderPreviewState);
}

function updatePreviewHeaderAndFooter(state, item) {
  const { extLabel, kindCls } = getFolderItemBadgeInfo(item);
  const badge = $("#fi-pv-badge");
  if (badge) {
    badge.className = `fi-ext-pill ${kindCls}`;
    badge.textContent = extLabel;
  }

  const fnEl = $("#fi-pv-filename");
  if (fnEl) {
    fnEl.textContent = item.name;
    fnEl.title = item.relativePath || item.name;
  }

  const metaEl = $("#fi-pv-meta");
  if (metaEl) {
    const modStr = item.lastModified ? new Date(item.lastModified).toLocaleDateString() : "";
    const parts = [item.relativePath || item.name, fmtSize(item.size)];
    if (modStr) parts.push(modStr);
    metaEl.textContent = parts.join(" · ");
  }

  const navUids = getPreviewNavigationUids(state);
  const idx = navUids.indexOf(item.uid);
  const total = navUids.length || 1;
  const posEl = $("#fi-pv-pos");
  if (posEl) posEl.textContent = `${idx >= 0 ? idx + 1 : 1} / ${total}`;

  const prevBtn = $("#fi-pv-prev");
  const nextBtn = $("#fi-pv-next");
  if (prevBtn) prevBtn.disabled = idx <= 0;
  if (nextBtn) nextBtn.disabled = idx < 0 || idx >= total - 1;

  syncPreviewSelectionFooter();
}

function navigateFolderPreview(delta) {
  if (!isFolderPreviewOpen() || !activeFolderModalState) return;
  const navUids = getPreviewNavigationUids(activeFolderModalState);
  if (!navUids.length) return;
  const curIdx = navUids.indexOf(activeFolderPreviewState.uid);
  const targetIdx = curIdx < 0 ? 0 : curIdx + delta;
  if (targetIdx < 0 || targetIdx >= navUids.length) return;
  openFolderFilePreview(navUids[targetIdx]);
}

function closeFolderFilePreview() {
  if (activeFolderPreviewState) {
    activeFolderPreviewState.renderToken++;
    revokePreviewResources(activeFolderPreviewState);
    activeFolderPreviewState = null;
  }
  const body = $("#fi-preview-body");
  if (body) {
    body.onclick = null;
    body.innerHTML = "";
  }
  const backdrop = $("#fi-preview-backdrop");
  if (backdrop) backdrop.classList.add("hide");
  if (activeFolderModalState) {
    renderFolderModalDynamic(activeFolderModalState);
  }
}

async function renderActivePreviewBody(item, pvState) {
  const body = $("#fi-preview-body");
  if (!body) return;
  body.onclick = null;
  const token = ++pvState.renderToken;
  const info = determinePreviewRendererKind(item);

  if (info.kind === "image") {
    renderImagePreviewBody(body, item, pvState);
    return;
  }

  if (info.kind === "pdf") {
    body.innerHTML = `<div class="fi-pv-loading">${esc(t("folderImport.renderingPdf"))}</div>`;
    await renderPdfPreviewBody(body, item, pvState, token);
    return;
  }

  if (info.kind === "text") {
    body.innerHTML = `<div class="fi-pv-loading">${esc(t("folderImport.loadingText"))}</div>`;
    await renderTextPreviewBody(body, item, pvState, token);
    return;
  }

  if (info.kind === "xlsx") {
    body.innerHTML = `<div class="fi-pv-loading">${esc(t("folderImport.readingSheet"))}</div>`;
    await renderSpreadsheetPreviewBody(body, item, pvState, token);
    return;
  }

  if (info.kind === "docx") {
    body.innerHTML = `<div class="fi-pv-loading">${esc(t("folderImport.extractingDocx"))}</div>`;
    await renderDocxPreviewBody(body, item, pvState, token);
    return;
  }

  renderUnsupportedPreviewBody(body, item, info);
}

function applyImagePreviewZoom(pvState) {
  const img = $("#fi-pv-img");
  const lbl = $("#fi-pv-zoom-label");
  if (!img) return;
  if (pvState.imageZoom === "fit") {
    img.classList.add("fit");
    img.style.width = "";
    img.style.maxWidth = "";
    img.style.maxHeight = "";
    if (lbl) lbl.textContent = t("folderImport.fitLabel");
    return;
  }
  img.classList.remove("fit");
  const pct = Math.round(pvState.imageZoom * 100);
  const natW = img.naturalWidth || 640;
  img.style.maxWidth = "none";
  img.style.maxHeight = "none";
  img.style.width = `${Math.round(natW * pvState.imageZoom)}px`;
  if (lbl) lbl.textContent = `${pct}%`;
}

function renderImagePreviewBody(body, item, pvState) {
  revokePreviewResources(pvState);
  const objUrl = URL.createObjectURL(item.file);
  pvState.objectUrl = objUrl;

  body.innerHTML = `
    <div class="fi-pv-img-wrap">
      <div class="fi-pv-img-toolbar">
        <button type="button" class="btn-outline btn-xs" id="fi-pv-zoom-out" title="${esc(t("folderImport.zoomOutTitle"))}">${iconSvg("zoom-out", 14)}</button>
        <button type="button" class="btn-outline btn-xs" id="fi-pv-zoom-fit" title="${esc(t("folderImport.zoomFitTitle"))}">${esc(t("folderImport.fitLabel"))}</button>
        <button type="button" class="btn-outline btn-xs" id="fi-pv-zoom-in" title="${esc(t("folderImport.zoomInTitle"))}">${iconSvg("zoom-in", 14)}</button>
        <span class="fi-pv-zoom-lbl" id="fi-pv-zoom-label">${esc(t("folderImport.fitLabel"))}</span>
      </div>
      <div class="fi-pv-img-stage" id="fi-pv-img-stage">
        <img class="fi-pv-img fit" id="fi-pv-img" src="${esc(objUrl)}" alt="${esc(item.name)}" title="${esc(t("folderImport.clickToggleZoom"))}">
      </div>
    </div>`;

  const img = $("#fi-pv-img");
  if (img) {
    img.onclick = () => {
      pvState.imageZoom = pvState.imageZoom === "fit" ? 1.5 : "fit";
      applyImagePreviewZoom(pvState);
    };
  }
  $("#fi-pv-zoom-fit")?.addEventListener("click", () => {
    pvState.imageZoom = "fit";
    applyImagePreviewZoom(pvState);
  });
  $("#fi-pv-zoom-in")?.addEventListener("click", () => {
    const cur = pvState.imageZoom === "fit" ? 1.0 : pvState.imageZoom;
    pvState.imageZoom = Math.min(3, Math.round((cur + 0.5) * 10) / 10);
    applyImagePreviewZoom(pvState);
  });
  $("#fi-pv-zoom-out")?.addEventListener("click", () => {
    if (pvState.imageZoom === "fit") return;
    const next = Math.round((pvState.imageZoom - 0.5) * 10) / 10;
    pvState.imageZoom = next <= 0.5 ? "fit" : next;
    applyImagePreviewZoom(pvState);
  });
}

async function renderPdfPreviewBody(body, item, pvState, token) {
  try {
    if (!pvState.pdfDoc || pvState.pdfUid !== item.uid) {
      const bytes = new Uint8Array(await item.file.arrayBuffer());
      if (token !== pvState.renderToken || !isFolderPreviewOpen()) return;
      const pdfDoc = await pdfjsLib.getDocument({ data: bytes }).promise;
      if (token !== pvState.renderToken || !isFolderPreviewOpen()) {
        try { pdfDoc.destroy?.(); } catch { /* ignore */ }
        return;
      }
      pvState.pdfDoc = pdfDoc;
      pvState.pdfUid = item.uid;
      pvState.pdfPage = 1;
      pvState.pdfTotalPages = pdfDoc.numPages || 1;
    }

    const total = pvState.pdfTotalPages;
    const curPage = clamp(pvState.pdfPage || 1, 1, total);
    pvState.pdfPage = curPage;

    body.innerHTML = `
      <div class="fi-pv-pdf-wrap">
        <div class="fi-pv-pdf-bar">
          <button type="button" class="btn-outline btn-xs" id="fi-pv-pdf-prev" ${curPage <= 1 ? "disabled" : ""}>
            ${iconSvg("chevron-left", 14)}
            <span>${esc(t("folderImport.prevPage"))}</span>
          </button>
          <span class="fi-pv-pdf-page-lbl" id="fi-pv-pdf-page-label">${esc(t("folderImport.pageOf", { cur: curPage, total }))}</span>
          <button type="button" class="btn-outline btn-xs" id="fi-pv-pdf-next" ${curPage >= total ? "disabled" : ""}>
            <span>${esc(t("folderImport.nextPage"))}</span>
            ${iconSvg("chevron-right", 14)}
          </button>
        </div>
        <div class="fi-pv-pdf-stage">
          <canvas id="fi-pv-pdf-canvas" class="fi-pv-pdf-canvas"></canvas>
        </div>
      </div>`;

    const pdfPrev = $("#fi-pv-pdf-prev");
    const pdfNext = $("#fi-pv-pdf-next");
    if (pdfPrev) {
      pdfPrev.onclick = () => {
        if (pvState.pdfPage > 1) {
          pvState.pdfPage--;
          renderPdfPreviewBody(body, item, pvState, ++pvState.renderToken);
        }
      };
    }
    if (pdfNext) {
      pdfNext.onclick = () => {
        if (pvState.pdfPage < pvState.pdfTotalPages) {
          pvState.pdfPage++;
          renderPdfPreviewBody(body, item, pvState, ++pvState.renderToken);
        }
      };
    }

    const page = await pvState.pdfDoc.getPage(curPage);
    if (token !== pvState.renderToken || !isFolderPreviewOpen()) return;

    const canvas = $("#fi-pv-pdf-canvas");
    if (!canvas) return;
    const baseVp = page.getViewport({ scale: 1 });
    const availW = Math.max(320, (body.clientWidth || 720) - 56);
    const cssScale = clamp(availW / (baseVp.width || 595), 0.5, 1.5);
    const dpr = Math.min((typeof window !== "undefined" && window.devicePixelRatio) || 1, 2);
    const renderVp = page.getViewport({ scale: cssScale * dpr });

    canvas.width = Math.max(1, Math.round(renderVp.width));
    canvas.height = Math.max(1, Math.round(renderVp.height));
    canvas.style.width = `${Math.round(baseVp.width * cssScale)}px`;
    canvas.style.height = `${Math.round(baseVp.height * cssScale)}px`;

    const ctx2d = canvas.getContext("2d");
    await page.render({ canvasContext: ctx2d, viewport: renderVp }).promise;
  } catch (err) {
    if (token !== pvState.renderToken) return;
    renderUnsupportedPreviewBody(body, item, { ext: "pdf", badMsg: err?.message || t("folderImport.unablePdf") });
  }
}

async function renderTextPreviewBody(body, item, pvState, token) {
  try {
    const truncated = item.size > MAX_PREVIEW_TEXT_BYTES;
    const sliceBlob = typeof item.file.slice === "function"
      ? item.file.slice(0, MAX_PREVIEW_TEXT_BYTES)
      : item.file;
    const bufData = await sliceBlob.arrayBuffer();
    if (token !== pvState.renderToken || !isFolderPreviewOpen()) return;

    const text = decodePreviewBytes(new Uint8Array(bufData));
    const banner = truncated
      ? `<div class="fi-pv-note-bar">${esc(t("folderImport.truncatedText", { size: fmtSize(item.size) }))}</div>`
      : "";
    body.innerHTML = `
      <div class="fi-pv-text-wrap">
        ${banner}
        <pre class="fi-pv-pre" id="fi-pv-pre" dir="auto">${esc(text || t("folderImport.emptyFile"))}</pre>
      </div>`;
  } catch (err) {
    if (token !== pvState.renderToken) return;
    renderUnsupportedPreviewBody(body, item, { ext: "txt", badMsg: err?.message || t("folderImport.unableText") });
  }
}

function renderSpreadsheetSheetHtml(wb, sheetIdx) {
  const sheetName = wb.SheetNames[sheetIdx] || wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  const allRows = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }) : [];
  const rows = allRows.slice(0, MAX_PREVIEW_SHEET_ROWS);
  const truncatedRows = allRows.length > MAX_PREVIEW_SHEET_ROWS;

  const tabsHtml = wb.SheetNames.length > 1
    ? `<div class="fi-pv-sheet-tabs">${wb.SheetNames.map((n, idx) =>
        `<button type="button" class="fi-pv-sheet-tab ${idx === sheetIdx ? "active" : ""}" data-pv-sheet="${idx}">${esc(n)}</button>`
      ).join("")}</div>`
    : "";

  const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const tableHtml = !rows.length || !colCount
    ? `<div class="fi-pv-empty">${esc(t("folderImport.worksheetEmpty", { name: sheetName }))}</div>`
    : `<div class="fi-pv-table-wrap"><table class="fi-pv-table"><tbody>${rows.map((r, rIdx) => {
        const tag = rIdx === 0 ? "th" : "td";
        const cells = Array.from({ length: colCount }, (_, cIdx) =>
          `<${tag}>${esc(r[cIdx] ?? "")}</${tag}>`
        ).join("");
        return `<tr>${cells}</tr>`;
      }).join("")}</tbody></table></div>`;

  const noteHtml = truncatedRows
    ? `<div class="fi-pv-note-bar">${esc(t("folderImport.truncatedRows", { max: MAX_PREVIEW_SHEET_ROWS, name: sheetName }))}</div>`
    : "";

  return `
    <div class="fi-pv-sheet-wrap">
      ${tabsHtml}
      ${noteHtml}
      ${tableHtml}
    </div>`;
}

async function renderSpreadsheetPreviewBody(body, item, pvState, token) {
  try {
    if (!pvState.xlsxCache || pvState.xlsxCache.uid !== item.uid) {
      const bytes = new Uint8Array(await item.file.arrayBuffer());
      if (token !== pvState.renderToken || !isFolderPreviewOpen()) return;
      const wb = XLSX.read(bytes, { type: "array" });
      pvState.xlsxCache = { uid: item.uid, wb, activeSheetIdx: 0 };
    }
    const cache = pvState.xlsxCache;
    if (!cache.wb?.SheetNames?.length) {
      body.innerHTML = `<div class="fi-pv-empty">${esc(t("folderImport.noWorksheets"))}</div>`;
      return;
    }

    body.innerHTML = renderSpreadsheetSheetHtml(cache.wb, cache.activeSheetIdx);
    body.onclick = e => {
      const tab = e.target.closest?.("[data-pv-sheet]");
      if (!tab || !pvState.xlsxCache) return;
      pvState.xlsxCache.activeSheetIdx = Number(tab.dataset.pvSheet) || 0;
      renderSpreadsheetPreviewBody(body, item, pvState, pvState.renderToken);
    };
  } catch (err) {
    if (token !== pvState.renderToken) return;
    renderUnsupportedPreviewBody(body, item, { ext: "xlsx", badMsg: err?.message || t("folderImport.unableWorkbook") });
  }
}

async function renderDocxPreviewBody(body, item, pvState, token) {
  try {
    const zip = await JSZip.loadAsync(await item.file.arrayBuffer());
    if (token !== pvState.renderToken || !isFolderPreviewOpen()) return;

    const docEntry = zip.file("word/document.xml");
    if (!docEntry) throw new Error("Missing word/document.xml");
    const xmlStr = await docEntry.async("string");
    if (token !== pvState.renderToken || !isFolderPreviewOpen()) return;

    const blocks = extractDocxParagraphsFromXml(xmlStr);
    const contentHtml = !blocks.length
      ? `<p class="muted">${esc(t("folderImport.noReadableParagraphs"))}</p>`
      : blocks.map(b => b.type === "break"
          ? `<div class="fi-pv-docx-break">${esc(t("folderImport.pageBreak"))}</div>`
          : `<p dir="auto">${esc(b.text)}</p>`
        ).join("");

    body.innerHTML = `
      <div class="fi-pv-docx-wrap">
        <div class="fi-pv-docx-paper" id="fi-pv-docx-paper">${contentHtml}</div>
      </div>`;
  } catch (err) {
    if (token !== pvState.renderToken) return;
    renderUnsupportedPreviewBody(body, item, { ext: "docx", badMsg: err?.message || t("folderImport.unableDocx") });
  }
}

function renderUnsupportedPreviewBody(body, item, info) {
  const { extLabel, kindCls } = getFolderItemBadgeInfo(item);
  const badKey = info?.badKey || item.detected?.badKey || "";
  const rawBad = String(info?.badMsg || (badKey ? t(badKey, item.detected?.badParams || {}) : ""));
  const isConcatOnlyHint = badKey === "queue.errUnsupportedConcat"
    || rawBad.includes("can’t be concatenated safely")
    || rawBad.includes("can't be concatenated safely");
  const detailLine = rawBad && !isConcatOnlyHint
    ? `<div class="fi-pv-fallback-detail warn">${esc(rawBad)}</div>`
    : "";
  body.innerHTML = `
    <div class="fi-pv-fallback" id="fi-pv-fallback">
      <div class="fi-pv-fallback-ico fi-ext-pill ${kindCls}">${esc(extLabel)}</div>
      <div class="fi-pv-fallback-name">${esc(item.name)}</div>
      <div class="fi-pv-fallback-meta">${esc((info?.ext || "file").toUpperCase())} · ${fmtSize(item.size)}</div>
      <div class="fi-pv-fallback-msg">${esc(t("folderImport.previewUnavailable"))}</div>
      ${detailLine}
    </div>`;
}
