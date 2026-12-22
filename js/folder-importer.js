/* folder-importer.js – recursive folder upload, OS junk filtering, natural sorting & Group Picker modal */

const SKIP_SYSTEM_FILENAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

const FOLDER_FORMAT_META = {
  pdf:   { key: "pdf",   labelKey: "folderImport.fmtPdf",   chipCls: "chip-pdf" },
  img:   { key: "img",   labelKey: "folderImport.fmtImg",   chipCls: "chip-img" },
  docx:  { key: "docx",  labelKey: "folderImport.fmtDocx",  chipCls: "chip-doc" },
  xls:   { key: "xls",   labelKey: "folderImport.fmtXls",   chipCls: "chip-xls" },
  csv:   { key: "csv",   labelKey: "folderImport.fmtCsv",   chipCls: "chip-xls" },
  txt:   { key: "txt",   labelKey: "folderImport.fmtTxt",   chipCls: "chip-txt" },
  other: { key: "other", labelKey: "folderImport.fmtOther", chipCls: "chip-zip" }
};
const FOLDER_CATEGORY_ORDER = ["pdf", "img", "docx", "xls", "txt", "other"];
const FOLDER_LOOSE_KEY = "__LOOSE_FILES__";
const FOLDER_DEFAULT_KEY = "__DEFAULT_FOLDER__";
const FOLDER_MEM_WARN_BYTES = 500 * 1024 * 1024;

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
    if (sortMode === "size-desc") {
      return (b.size || 0) - (a.size || 0) || compareNaturalStrings(a.name, b.name);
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
    const supported = checkedItems.filter(it => !it.disabled && ["pdf", "img", "txt", "csv"].includes(it.detected.kind) && !it.detected.bad);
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
  const checked = state.items.filter(it => it.checked && !it.disabled && (state.viewMode === "explorer" || state.includeSubfolders || !it.isNested));
  return sortFolderItems(checked, state.sortBy);
}

function revokeUnselectedModalUrls(items, keepSet = null) {
  for (const it of items || []) {
    if (it.detected?.url && (!keepSet || !keepSet.has(it))) {
      try { URL.revokeObjectURL(it.detected.url); } catch { /* ignore */ }
    }
  }
}

function getFolderCategoryKey(kind) {
  if (kind === "csv") return "xls";
  return FOLDER_FORMAT_META[kind] ? kind : "other";
}

function detectFolderItemFromMetadata(file) {
  const name = String(file?.name || "");
  const ext = (name.split(".").pop() || "").toLowerCase();
  const extMap = typeof EXT === "object" && EXT ? EXT : {
    pdf: "pdf", jpg: "img", jpeg: "img", png: "img", webp: "img",
    txt: "txt", log: "txt", md: "txt", csv: "csv", xlsx: "xls", xls: "xls", docx: "docx"
  };
  let kind = extMap[ext] || "other";
  let badKey = "";
  let badParams = null;
  if (kind === "other") {
    badKey = "queue.errUnsupportedConcat";
    badParams = { ext: ext || "?" };
  }
  const size = Number(file?.size || 0);
  const maxBytes = typeof MAX === "number" ? MAX : 300 * 1048576;
  const isOversized = size > maxBytes;
  const isEmpty = size === 0;
  if (isOversized) {
    kind = "other";
    badKey = "queue.errSizeLimit";
    badParams = null;
  }
  const bad = badKey ? t(badKey, badParams || {}) : "";
  return {
    ext,
    kind,
    img: kind === "img" ? (ext === "jpeg" ? "jpg" : ext) : null,
    bad,
    badKey,
    badParams,
    isOversized,
    isEmpty,
    url: null,
    metaOnly: true
  };
}

function canPreviewFolderItem(it) {
  if (!it) return false;
  if (it.isOversized || it.disabled) return false;
  if (it.isEmpty || (it.size || 0) === 0) return true;
  const ext = String(it.extLower || it.detected?.ext || it.name.split(".").pop() || "").toLowerCase();
  return ext === "pdf"
    || PREVIEW_IMAGE_EXTS.has(ext)
    || PREVIEW_TEXT_EXTS.has(ext)
    || PREVIEW_SHEET_EXTS.has(ext)
    || ext === "docx";
}

function getPreviewDisabledTooltip(it) {
  if (!it) return "";
  if (it.isOversized || it.disabled) return t("folderImport.previewDisabledOversized");
  const ext = String(it.extLower || it.detected?.ext || it.name.split(".").pop() || "?").toLowerCase();
  return t("folderImport.previewDisabledUnsupported", { ext: ext || "?" });
}

async function ensureFolderItemDetected(item) {
  if (!item || !item.file || !item.detected?.metaOnly) return item?.detected || null;
  const det = await detect(item.file);
  det.isOversized = item.isOversized;
  det.isEmpty = item.isEmpty;
  item.detected = det;
  item.formatKey = FOLDER_FORMAT_META[det.kind] ? det.kind : "other";
  item.categoryKey = getFolderCategoryKey(det.kind);
  return det;
}

/* =========================================================
   Folder Tree & Hierarchical Filter Inheritance Helpers
   ========================================================= */
function createEmptyFilterRule() {
  return {
    categories: new Set(),
    extensions: new Set(),
    sizePreset: "",
    minMb: "",
    maxMb: "",
    hideEmpty: false,
    hideUnsupported: false,
    searchQuery: ""
  };
}

function getOrCreateFolderRule(state, folderPath) {
  const key = String(folderPath ?? "");
  if (!state.folderFilters.has(key)) {
    state.folderFilters.set(key, createEmptyFilterRule());
  }
  return state.folderFilters.get(key);
}

function getAncestorChainForFolder(state, folderPath) {
  const norm = String(folderPath || "");
  const root = String(state.explorerRootPath || "");
  if (norm === root) return [root];
  const parts = norm.split("/").filter(Boolean);
  const chain = [];
  if (root === "") chain.push("");
  let acc = "";
  for (const p of parts) {
    acc = acc ? `${acc}/${p}` : p;
    if (!root || acc === root || acc.startsWith(`${root}/`)) {
      chain.push(acc);
    }
  }
  return chain.length ? chain : [root];
}

function isTokenOverriddenAt(state, pathList, idx, tokenKey) {
  for (let i = idx + 1; i < pathList.length; i++) {
    const ov = state.inheritedOverrides.get(pathList[i]);
    if (ov && (ov.has(tokenKey) || ov.has("all"))) return true;
  }
  return false;
}

function formatSizeRuleDisplay(minMb, maxMb, preset) {
  if (preset === "lt1") return t("folderImport.sizeLt1");
  if (preset === "1to10") return t("folderImport.size1To10");
  if (preset === "10to50") return t("folderImport.size10To50");
  const lo = minMb !== "" && minMb != null ? `${minMb} MB` : "";
  const hi = maxMb !== "" && maxMb != null ? `${maxMb} MB` : "";
  if (lo && hi) return `${lo}–${hi}`;
  if (lo) return `≥ ${lo}`;
  if (hi) return `≤ ${hi}`;
  return "";
}

function resolveEffectiveFolderFilter(state, targetPath) {
  const curPath = targetPath !== undefined ? String(targetPath) : String(state.currentExplorerPath || "");
  const chain = getAncestorChainForFolder(state, curPath);
  const effective = createEmptyFilterRule();
  const inheritedClauses = [];

  for (let i = 0; i < chain.length; i++) {
    const ancPath = chain[i];
    const isSelf = i === chain.length - 1;
    const rule = state.folderFilters.get(ancPath);
    if (!rule) continue;
    const srcLabel = ancPath ? ancPath.split("/").pop() : t("folderImport.rootFolderLabel");

    for (const cat of rule.categories) {
      const tok = `cat:${cat}`;
      if (isSelf || !isTokenOverriddenAt(state, chain, i, tok)) {
        effective.categories.add(cat);
        if (!isSelf) {
          inheritedClauses.push({
            key: tok,
            sourcePath: ancPath,
            sourceLabel: srcLabel,
            label: t("folderImport.inheritedTypeChip", { label: t(FOLDER_FORMAT_META[cat]?.labelKey || "folderImport.fmtOther") })
          });
        }
      }
    }
    for (const ex of rule.extensions) {
      const tok = `ext:${ex}`;
      if (isSelf || !isTokenOverriddenAt(state, chain, i, tok)) {
        effective.extensions.add(ex);
        if (!isSelf) {
          inheritedClauses.push({
            key: tok,
            sourcePath: ancPath,
            sourceLabel: srcLabel,
            label: t("folderImport.inheritedExtChip", { ext: ex })
          });
        }
      }
    }
    const hasSize = Boolean(rule.sizePreset || rule.minMb !== "" || rule.maxMb !== "");
    if (hasSize && (isSelf || !isTokenOverriddenAt(state, chain, i, "size"))) {
      effective.sizePreset = rule.sizePreset;
      effective.minMb = rule.minMb;
      effective.maxMb = rule.maxMb;
      if (!isSelf) {
        const spec = formatSizeRuleDisplay(rule.minMb, rule.maxMb, rule.sizePreset);
        if (spec) {
          inheritedClauses.push({
            key: "size",
            sourcePath: ancPath,
            sourceLabel: srcLabel,
            label: t("folderImport.inheritedSizeChip", { spec })
          });
        }
      }
    }
    if (rule.hideEmpty && (isSelf || !isTokenOverriddenAt(state, chain, i, "hideEmpty"))) {
      effective.hideEmpty = true;
      if (!isSelf) {
        inheritedClauses.push({ key: "hideEmpty", sourcePath: ancPath, sourceLabel: srcLabel, label: t("folderImport.inheritedHideEmpty") });
      }
    }
    if (rule.hideUnsupported && (isSelf || !isTokenOverriddenAt(state, chain, i, "hideUnsupported"))) {
      effective.hideUnsupported = true;
      if (!isSelf) {
        inheritedClauses.push({ key: "hideUnsupported", sourcePath: ancPath, sourceLabel: srcLabel, label: t("folderImport.inheritedHideUnsupported") });
      }
    }
    if (String(rule.searchQuery || "").trim() && (isSelf || !isTokenOverriddenAt(state, chain, i, "search"))) {
      effective.searchQuery = rule.searchQuery;
      if (!isSelf) {
        inheritedClauses.push({
          key: "search",
          sourcePath: ancPath,
          sourceLabel: srcLabel,
          label: t("folderImport.inheritedSearchChip", { q: rule.searchQuery.trim() })
        });
      }
    }
  }

  return { effective, inheritedClauses, scopePath: curPath };
}

function itemMatchesEffectiveFilter(it, eff) {
  if (!it) return false;
  if (eff.hideEmpty && it.isEmpty) return false;
  if (eff.hideUnsupported && (it.isOversized || it.detected?.kind === "other")) return false;

  if (eff.categories.size > 0 || eff.extensions.size > 0) {
    const matchCat = eff.categories.has(it.categoryKey);
    const matchExt = eff.extensions.has(it.extLower);
    if (!matchCat && !matchExt) return false;
  }

  let minB = null;
  let maxB = null;
  if (eff.sizePreset === "lt1") { maxB = 1048576; }
  else if (eff.sizePreset === "1to10") { minB = 1048576; maxB = 10 * 1048576; }
  else if (eff.sizePreset === "10to50") { minB = 10 * 1048576; maxB = 50 * 1048576; }
  else {
    const lo = parseFloat(eff.minMb);
    const hi = parseFloat(eff.maxMb);
    if (!Number.isNaN(lo) && lo >= 0) minB = lo * 1048576;
    if (!Number.isNaN(hi) && hi >= 0) maxB = hi * 1048576;
  }
  if (minB !== null && (it.size || 0) < minB) return false;
  if (maxB !== null && (it.size || 0) > maxB) return false;

  const q = String(eff.searchQuery || "").trim().toLowerCase();
  if (q && !it.name.toLowerCase().includes(q) && !it.relativePath.toLowerCase().includes(q)) {
    return false;
  }
  return true;
}

function buildFolderTree(items, rootFolders) {
  const explorerRootPath = (rootFolders.length === 1 && items.every(it => it.folderName === rootFolders[0]))
    ? rootFolders[0]
    : "";
  const nodes = new Map();
  const ensureNode = (dirPath) => {
    const norm = String(dirPath || "");
    if (nodes.has(norm)) return nodes.get(norm);
    const parts = norm.split("/").filter(Boolean);
    const parentPath = parts.length > 1
      ? parts.slice(0, -1).join("/")
      : (explorerRootPath === "" && parts.length === 1 ? "" : "");
    const node = {
      path: norm,
      name: parts.length ? parts[parts.length - 1] : t("folderImport.rootFolderLabel"),
      parentPath: norm === explorerRootPath ? null : parentPath,
      childPaths: new Set(),
      directItems: []
    };
    nodes.set(norm, node);
    if (norm !== explorerRootPath && parts.length > 0) {
      const anc = parts.length > 1 ? parts.slice(0, -1).join("/") : explorerRootPath;
      if (anc !== norm) {
        const parentNode = ensureNode(anc);
        parentNode.childPaths.add(norm);
      }
    }
    return node;
  };

  ensureNode(explorerRootPath);
  for (const it of items) {
    const sf = it.subfolderPath || explorerRootPath;
    const node = ensureNode(sf);
    node.directItems.push(it);
  }
  return { explorerRootPath, nodes };
}

function getExplorerSubtreeItems(state, dirPath) {
  const p = String(dirPath || "");
  if (!p) return state.items;
  return state.items.filter(it => it.subfolderPath === p || it.subfolderPath.startsWith(`${p}/`));
}

async function openFolderImportModal(entries, options = {}) {
  const validEntries = [...(entries || [])].filter(e => e && e.file && !isSkippableSystemFile(e.file.name));
  const skippedSystem = options.skippedSystem || 0;

  if (!validEntries.length) {
    const extra = skippedSystem ? t("toasts.folderIgnoredSys", { count: skippedSystem }) : "";
    toast(t("toasts.noImportableFiles", { extra }), "err", 3800);
    return;
  }

  // Classify strictly from lightweight file metadata (name, size, lastModified, webkitRelativePath)
  // so 100-500+ file folders open immediately without reading file bytes upfront.
  const detectedItems = validEntries.map((entry, idx) => {
    const det = detectFolderItemFromMetadata(entry.file);
    const formatKey = FOLDER_FORMAT_META[det.kind] ? det.kind : "other";
    const categoryKey = getFolderCategoryKey(det.kind);
    const canPreview = canPreviewFolderItem({ ...det, extLower: det.ext, name: entry.name, disabled: det.isOversized });
    return {
      uid: idx + 1,
      ...entry,
      extLower: det.ext,
      detected: det,
      formatKey,
      categoryKey,
      isOversized: det.isOversized,
      isEmpty: det.isEmpty,
      disabled: det.isOversized,
      canPreview,
      checked: !det.isOversized && !det.isEmpty
    };
  });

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
  const tree = buildFolderTree(detectedItems, rootFolders);

  const state = {
    mode,
    insertAt: insertAtPos,
    rootFolders,
    folderTitle: displayFolderName,
    skippedSystem,
    totalSize,
    items: detectedItems,
    viewMode: "grouped",              // "grouped" | "explorer"
    includeSubfolders: true,
    sortBy: "natural",
    collapsedSubfolders: new Set(),
    lastDisplayedUids: [],
    lastCheckedUid: null,
    extensionsExpanded: false,
    basketOpen: false,
    explorerRootPath: tree.explorerRootPath,
    currentExplorerPath: tree.explorerRootPath,
    treeNodes: tree.nodes,
    folderFilters: new Map(),
    inheritedOverrides: new Map()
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

  const initialFolderHtml = rootFolders.length === 1
    ? renderSafePath(displayFolderName, "/")
    : `<bdi>${esc(displayFolderName)}</bdi>`;

  const bodyHtml = `
    <div class="fi-header-bar">
      <div class="fi-folder-meta">
        <span class="fi-folder-ico">${iconSvg("folder-open", 18)}</span>
        <div>
          <div class="fi-folder-name" id="fi-folder-name" title="${esc(displayFolderName)}">${initialFolderHtml}</div>
          <div class="fi-folder-stats" id="fi-folder-stats">${esc(formatFolderStats())}</div>
        </div>
      </div>
      <div class="fi-top-row-right">
        <div class="segmented segmented-sm fi-view-switch" id="fi-view-switch" role="tablist">
          <button type="button" class="seg-btn active" data-fi-view="grouped">${iconSvg("list", 13)} <span data-i18n="folderImport.viewGrouped">${esc(t("folderImport.viewGrouped"))}</span></button>
          <button type="button" class="seg-btn" data-fi-view="explorer">${iconSvg("folder", 13)} <span data-i18n="folderImport.viewExplorer">${esc(t("folderImport.viewExplorer"))}</span></button>
        </div>
        <label class="fi-subfolder-toggle" id="fi-include-sub-wrap" title="${esc(t("folderImport.includeSubfoldersTitle"))}" data-i18n-title="folderImport.includeSubfoldersTitle">
          <input type="checkbox" id="fi-include-sub" checked>
          <span data-i18n="${hasAnyNested ? "folderImport.includeSubfolders" : "folderImport.includeSubfoldersNone"}">${esc(hasAnyNested ? t("folderImport.includeSubfolders") : t("folderImport.includeSubfoldersNone"))}</span>
        </label>
      </div>
    </div>

    <div id="fi-inherited-bar" class="fi-inherited-bar hide"></div>
    <div id="fi-exp-nav-bar" class="fi-exp-nav-bar hide"></div>

    <div class="fi-group-bar" id="fi-group-bar"></div>
    <div id="fi-ext-row" class="fi-ext-row hide"></div>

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
          <option value="size-desc" data-i18n="folderImport.sortSizeDesc">${esc(t("folderImport.sortSizeDesc"))}</option>
          <option value="date" data-i18n="folderImport.sortDate">${esc(t("folderImport.sortDate"))}</option>
        </select>
      </label>
    </div>

    <div class="fi-adv-filters" id="fi-adv-filters"></div>
    <div class="fi-basket-drawer hide" id="fi-basket-drawer"></div>
    <div class="fi-list-wrap" id="fi-list-wrap"></div>
  `;

  const footHtml = mode === "workspace"
    ? `
      <div class="fi-foot-wrap">
        <div class="fi-foot-meta">
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <div class="fi-summary" id="fi-summary"></div>
            <button type="button" class="fi-basket-pill hide" id="fi-basket-pill"></button>
          </div>
          <div class="fi-compat" id="fi-compat-hint"></div>
          <div class="fi-mem-warn hide" id="fi-mem-warn"></div>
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
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <div class="fi-summary" id="fi-summary"></div>
            <button type="button" class="fi-basket-pill hide" id="fi-basket-pill"></button>
          </div>
          <div class="fi-compat" id="fi-compat-hint"></div>
          <div class="fi-mem-warn hide" id="fi-mem-warn"></div>
        </div>
        <div class="row" style="flex-wrap:wrap">
          <button type="button" class="btn-outline" id="fi-cancel-btn" data-i18n="folderImport.cancel">${esc(t("folderImport.cancel"))}</button>
          <button type="button" class="btn-outline" id="fi-add-btn" data-i18n="folderImport.addSelectedToQueue">${esc(t("folderImport.addSelectedToQueue"))}</button>
          <button type="button" class="btn-outline" id="fi-add-all-btn" title="${esc(t("folderImport.addAllTitle"))}" data-i18n="folderImport.addAllValid" data-i18n-title="folderImport.addAllTitle">${esc(t("folderImport.addAllValid"))}</button>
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
    fnEl.innerHTML = st.rootFolders.length === 1 ? renderSafePath(nm, "/") : `<bdi>${esc(nm)}</bdi>`;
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

function getActiveScopePath(state) {
  return state.viewMode === "explorer" ? state.currentExplorerPath : state.explorerRootPath;
}

function renderInheritedFilterBar(state, resolved) {
  const bar = $("#fi-inherited-bar");
  if (!bar) return;
  const { inheritedClauses, scopePath } = resolved;
  if (!inheritedClauses.length) {
    bar.classList.add("hide");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hide");
  const primarySrc = inheritedClauses[0]?.sourcePath || inheritedClauses[0]?.sourceLabel || "";
  const srcHtml = primarySrc ? renderSafePath(primarySrc, "/") : `<bdi>${esc(t("folderImport.rootFolderLabel"))}</bdi>`;
  const chipsHtml = inheritedClauses.map(cl => `
    <span class="fi-inherited-chip">
      <span>${esc(cl.label)}</span>
      <button type="button" data-inh-drop="${esc(cl.key)}" title="${esc(t("folderImport.removeInheritedAria"))}" aria-label="${esc(t("folderImport.removeInheritedAria"))}">×</button>
    </span>`).join("");

  bar.innerHTML = `
    <span>${esc(t("folderImport.inheritedFrom", { folder: "" }))} ${srcHtml}</span>
    ${chipsHtml}
    <button type="button" class="btn-outline btn-xs" id="fi-inh-override">${esc(t("folderImport.overrideHere"))}</button>
    <button type="button" class="btn-ghost btn-xs" id="fi-inh-clear-all">${esc(t("folderImport.clearAllFilters"))}</button>
  `;

  bar.onclick = e => {
    const dropBtn = e.target.closest("[data-inh-drop]");
    if (dropBtn) {
      const tok = dropBtn.dataset.inhDrop;
      if (!state.inheritedOverrides.has(scopePath)) state.inheritedOverrides.set(scopePath, new Set());
      state.inheritedOverrides.get(scopePath).add(tok);
      renderFolderModalDynamic(state);
      return;
    }
    if (e.target.closest("#fi-inh-override")) {
      if (!state.inheritedOverrides.has(scopePath)) state.inheritedOverrides.set(scopePath, new Set());
      const ov = state.inheritedOverrides.get(scopePath);
      inheritedClauses.forEach(cl => ov.add(cl.key));
      ov.add("all");
      renderFolderModalDynamic(state);
      return;
    }
    if (e.target.closest("#fi-inh-clear-all")) {
      state.folderFilters.clear();
      state.inheritedOverrides.clear();
      renderFolderModalDynamic(state);
    }
  };
}

function renderExplorerBreadcrumbsBar(state) {
  const bar = $("#fi-exp-nav-bar");
  if (!bar) return;
  if (state.viewMode !== "explorer") {
    bar.classList.add("hide");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hide");
  const root = state.explorerRootPath;
  const cur = state.currentExplorerPath;
  const atRoot = cur === root;
  const chain = getAncestorChainForFolder(state, cur);

  const bcHtml = chain.map((p, idx) => {
    const label = p === "" ? t("folderImport.rootFolderLabel") : p.split("/").pop();
    const isLast = idx === chain.length - 1;
    return `<bdi class="bidi-seg"><button type="button" class="fi-bc-btn ${isLast ? "current" : ""}" data-exp-cd="${esc(p)}" ${isLast ? 'aria-current="location"' : ""}>${esc(label)}</button></bdi>`;
  }).join(`<span class="bidi-sep" aria-hidden="true">›</span>`);

  bar.innerHTML = `
    <button type="button" class="btn-outline btn-xs" id="fi-exp-up" ${atRoot ? "disabled" : ""} title="${esc(t("folderImport.upFolderTitle"))}">
      ${iconSvg("arrow-up", 13)}
      <span>${esc(t("folderImport.upFolder"))}</span>
    </button>
    <div class="bidi-path fi-exp-breadcrumbs" dir="ltr" id="fi-exp-breadcrumbs">${bcHtml}</div>
  `;

  bar.onclick = e => {
    if (e.target.closest("#fi-exp-up") && !atRoot) {
      const parentChain = chain.slice(0, -1);
      state.currentExplorerPath = parentChain.length ? parentChain[parentChain.length - 1] : root;
      renderFolderModalDynamic(state);
      return;
    }
    const bcBtn = e.target.closest("[data-exp-cd]");
    if (bcBtn && !bcBtn.classList.contains("current")) {
      state.currentExplorerPath = bcBtn.dataset.expCd;
      renderFolderModalDynamic(state);
    }
  };
}

function renderFolderModalFilterToolbar(state, basePool, resolved) {
  const { effective: eff, scopePath } = resolved;
  const groupBar = $("#fi-group-bar");
  const extRow = $("#fi-ext-row");
  const advRow = $("#fi-adv-filters");
  const searchInp = $("#fi-search");

  if (searchInp && document.activeElement !== searchInp) {
    searchInp.value = eff.searchQuery || "";
  }

  const catCounts = new Map();
  const extCounts = new Map();
  for (const it of basePool) {
    catCounts.set(it.categoryKey, (catCounts.get(it.categoryKey) || 0) + 1);
    if (it.extLower) extCounts.set(it.extLower, (extCounts.get(it.extLower) || 0) + 1);
  }
  const hasTypeFilter = eff.categories.size > 0 || eff.extensions.size > 0;

  if (groupBar) {
    const chipsHtml = FOLDER_CATEGORY_ORDER
      .filter(k => catCounts.has(k))
      .map(k => {
        const meta = FOLDER_FORMAT_META[k];
        const label = t(meta.labelKey);
        const isActive = eff.categories.has(k);
        return `
          <button type="button" class="fi-fmt-chip ${meta.chipCls} ${isActive ? "active" : ""}" data-fmt-group="${k}" title="${esc(t("folderImport.chipTitle", { label }))}">
            <span>${esc(label)}</span>
            <span class="fi-chip-cnt">(${catCounts.get(k)})</span>
          </button>`;
      }).join("");

    const extSorted = [...extCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    groupBar.innerHTML = `
      <div class="fi-quick-acts">
        <button type="button" class="btn-outline btn-xs" id="fi-select-all">${esc(t("folderImport.selectAll"))}</button>
        <button type="button" class="btn-outline btn-xs" id="fi-deselect-all">${esc(t("folderImport.deselectAll"))}</button>
      </div>
      <div class="fi-fmt-chips" id="fi-group-chips">
        <button type="button" class="fi-fmt-chip ${!hasTypeFilter ? "active" : ""}" data-fmt-reset="1">${esc(t("folderImport.allTypes"))}</button>
        ${chipsHtml}
        ${extSorted.length ? `<button type="button" class="fi-ext-chip ${state.extensionsExpanded || eff.extensions.size ? "active" : ""}" id="fi-ext-toggle">${esc(t("folderImport.extensionsBtn"))} ${eff.extensions.size ? `(${eff.extensions.size})` : ""} ▾</button>` : ""}
      </div>
    `;

    if (extRow) {
      if (state.extensionsExpanded && extSorted.length) {
        extRow.classList.remove("hide");
        extRow.innerHTML = extSorted.map(([ext, cnt]) => `
          <button type="button" class="fi-ext-chip ${eff.extensions.has(ext) ? "active" : ""}" data-ext-pick="${esc(ext)}">.${esc(ext)} (${cnt})</button>
        `).join("");
      } else {
        extRow.classList.add("hide");
        extRow.innerHTML = "";
      }
    }
  }

  if (advRow) {
    const presetDefs = [
      { id: "", label: t("folderImport.sizeAny") },
      { id: "lt1", label: t("folderImport.sizeLt1") },
      { id: "1to10", label: t("folderImport.size1To10") },
      { id: "10to50", label: t("folderImport.size10To50") }
    ];
    advRow.innerHTML = `
      <div class="fi-size-chips">
        <span class="sub" style="font-weight:700">${esc(t("folderImport.sizeFilterLabel"))}</span>
        ${presetDefs.map(pr => `
          <button type="button" class="fi-ext-chip ${eff.sizePreset === pr.id && eff.minMb === "" && eff.maxMb === "" ? "active" : ""}" data-size-preset="${pr.id}">${esc(pr.label)}</button>
        `).join("")}
        <input type="number" class="fi-mini-num" id="fi-min-mb" min="0" step="0.5" placeholder="${esc(t("folderImport.minMb"))}" value="${esc(eff.minMb ?? "")}">
        <span>–</span>
        <input type="number" class="fi-mini-num" id="fi-max-mb" min="0" step="0.5" placeholder="${esc(t("folderImport.maxMb"))}" value="${esc(eff.maxMb ?? "")}">
      </div>
      <label class="fi-bool-toggle">
        <input type="checkbox" id="fi-hide-empty" ${eff.hideEmpty ? "checked" : ""}>
        <span>${esc(t("folderImport.hideEmpty"))}</span>
      </label>
      <label class="fi-bool-toggle">
        <input type="checkbox" id="fi-hide-unsup" ${eff.hideUnsupported ? "checked" : ""}>
        <span>${esc(t("folderImport.hideUnsupported"))}</span>
      </label>
    `;

    advRow.onclick = e => {
      const sp = e.target.closest("[data-size-preset]");
      if (sp) {
        const rule = getOrCreateFolderRule(state, scopePath);
        rule.sizePreset = sp.dataset.sizePreset;
        rule.minMb = "";
        rule.maxMb = "";
        state.inheritedOverrides.get(scopePath)?.delete("size");
        renderFolderModalDynamic(state);
      }
    };
    const minEl = $("#fi-min-mb");
    const maxEl = $("#fi-max-mb");
    const applyMinMax = () => {
      const rule = getOrCreateFolderRule(state, scopePath);
      rule.sizePreset = (minEl?.value || maxEl?.value) ? "custom" : "";
      rule.minMb = minEl ? minEl.value : "";
      rule.maxMb = maxEl ? maxEl.value : "";
      state.inheritedOverrides.get(scopePath)?.delete("size");
      renderFolderModalDynamic(state);
    };
    if (minEl) minEl.onchange = applyMinMax;
    if (maxEl) maxEl.onchange = applyMinMax;
    $("#fi-hide-empty").onchange = e => {
      const rule = getOrCreateFolderRule(state, scopePath);
      rule.hideEmpty = e.target.checked;
      if (!e.target.checked) {
        if (!state.inheritedOverrides.has(scopePath)) state.inheritedOverrides.set(scopePath, new Set());
        state.inheritedOverrides.get(scopePath).add("hideEmpty");
      } else {
        state.inheritedOverrides.get(scopePath)?.delete("hideEmpty");
      }
      renderFolderModalDynamic(state);
    };
    $("#fi-hide-unsup").onchange = e => {
      const rule = getOrCreateFolderRule(state, scopePath);
      rule.hideUnsupported = e.target.checked;
      if (!e.target.checked) {
        if (!state.inheritedOverrides.has(scopePath)) state.inheritedOverrides.set(scopePath, new Set());
        state.inheritedOverrides.get(scopePath).add("hideUnsupported");
      } else {
        state.inheritedOverrides.get(scopePath)?.delete("hideUnsupported");
      }
      renderFolderModalDynamic(state);
    };
  }
}

function renderBasketDrawerIfOpen(state) {
  const drawer = $("#fi-basket-drawer");
  if (!drawer) return;
  const allSelected = state.items.filter(it => it.checked && !it.disabled);
  if (!state.basketOpen || !allSelected.length) {
    if (!allSelected.length) state.basketOpen = false;
    drawer.classList.add("hide");
    drawer.innerHTML = "";
    return;
  }
  drawer.classList.remove("hide");
  const totalBytes = allSelected.reduce((s, it) => s + (it.size || 0), 0);
  drawer.innerHTML = `
    <div class="fi-basket-head">
      <span>${esc(t("folderImport.selectedBasketTitle"))} (${allSelected.length} · ${esc(fmtSize(totalBytes))})</span>
      <button type="button" class="btn-outline btn-xs" id="fi-basket-clear">${esc(t("folderImport.clearBasket"))}</button>
    </div>
    <div class="fi-basket-list">
      ${allSelected.map(it => `
        <div class="fi-basket-item">
          <div style="min-width:0;flex:1">${renderSafePath(it.relativePath, "/")}</div>
          <span class="sub" style="flex:none">${esc(fmtSize(it.size))}</span>
          <button type="button" class="btn-icon btn-xs" data-basket-remove="${it.uid}" aria-label="${esc(t("folderImport.removeBasketItemAria"))}">${iconSvg("x", 12)}</button>
        </div>`).join("")}
    </div>
  `;
  drawer.onclick = e => {
    if (e.target.closest("#fi-basket-clear")) {
      for (const it of state.items) it.checked = false;
      state.basketOpen = false;
      renderFolderModalDynamic(state);
      return;
    }
    const rm = e.target.closest("[data-basket-remove]");
    if (rm) {
      const target = state.items.find(it => it.uid === Number(rm.dataset.basketRemove));
      if (target) target.checked = false;
      renderFolderModalDynamic(state);
    }
  };
}

function renderExplorerFolderContents(state, resolved) {
  const { effective } = resolved;
  const curNode = state.treeNodes.get(state.currentExplorerPath);
  if (!curNode) {
    return `<div class="fi-empty">${esc(t("folderImport.explorerEmptyFolder"))}</div>`;
  }

  const subPaths = [...curNode.childPaths].sort((a, b) => compareNaturalStrings(a, b));
  const subRowsHtml = subPaths.map(sp => {
    const subItemsAll = getExplorerSubtreeItems(state, sp);
    const subEffective = resolveEffectiveFolderFilter(state, sp).effective;
    const subMatching = subItemsAll.filter(it => itemMatchesEffectiveFilter(it, subEffective));
    const eligibleMatching = subMatching.filter(it => !it.disabled);
    const selectedInSub = subItemsAll.filter(it => it.checked && !it.disabled);
    const allChecked = eligibleMatching.length > 0 && eligibleMatching.every(it => it.checked);
    const someChecked = eligibleMatching.some(it => it.checked);
    const subSize = subMatching.reduce((s, it) => s + (it.size || 0), 0);
    const subName = sp.split("/").pop() || sp;
    return `
      <div class="fi-exp-folder-row" data-exp-folder="${esc(sp)}">
        <div class="fi-check-zone" title="${esc(t("folderImport.toggleSelectionTitle"))}">
          <input type="checkbox" class="fi-sub-check" data-exp-sub-check="${esc(sp)}" ${allChecked ? "checked" : ""} ${eligibleMatching.length ? "" : "disabled"} data-indeterminate="${someChecked && !allChecked ? "1" : "0"}">
        </div>
        <button type="button" class="fi-exp-folder-open" data-exp-open="${esc(sp)}">
          <span class="ico-slot" style="color:var(--blue)">${iconSvg("folder", 18)}</span>
          <span class="fi-exp-folder-meta">
            <span class="fi-exp-folder-title"><bdi>${esc(subName)}</bdi></span>
            <span class="fi-exp-folder-sub">${esc(tp("folderImport.folderFileCount", subMatching.length))} · ${esc(fmtSize(subSize))}</span>
          </span>
          ${selectedInSub.length ? `<span class="fi-sel-count-badge">${esc(t("folderImport.folderSelectedBadge", { count: selectedInSub.length }))}</span>` : ""}
          <span class="ico-slot muted rtl-flip-ico">${iconSvg("chevron-right", 15)}</span>
        </button>
      </div>`;
  }).join("");

  const directMatching = sortFolderItems(
    curNode.directItems.filter(it => itemMatchesEffectiveFilter(it, effective)),
    state.sortBy
  );
  state.lastDisplayedUids = directMatching.map(it => it.uid);
  const directFilesHtml = directMatching.map(it => renderFolderFileRow(it, true)).join("");

  if (!subPaths.length && !directMatching.length) {
    return `<div class="fi-empty">${esc(t("folderImport.explorerEmptyFolder"))}</div>`;
  }

  return `
    ${subRowsHtml ? `<div class="fi-flat-rows" style="margin-bottom:${directFilesHtml ? "6px" : "0"}">${subRowsHtml}</div>` : ""}
    ${directFilesHtml ? `<div class="fi-flat-rows">${directFilesHtml}</div>` : ""}
  `;
}

function renderFolderModalDynamic(state) {
  const scopePath = getActiveScopePath(state);
  const resolved = resolveEffectiveFolderFilter(state, scopePath);
  const scopedPool = state.viewMode === "explorer"
    ? getExplorerSubtreeItems(state, state.currentExplorerPath)
    : getScopedFolderItems(state);
  const displayed = sortFolderItems(
    scopedPool.filter(it => itemMatchesEffectiveFilter(it, resolved.effective)),
    state.sortBy
  );

  $$("#fi-view-switch [data-fi-view]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.fiView === state.viewMode);
  });
  const incWrap = $("#fi-include-sub-wrap");
  if (incWrap) incWrap.classList.toggle("hide", state.viewMode === "explorer");

  renderInheritedFilterBar(state, resolved);
  renderExplorerBreadcrumbsBar(state);
  renderFolderModalFilterToolbar(state, scopedPool, resolved);

  // List Rendering (Grouped List vs File Explorer)
  const listWrap = $("#fi-list-wrap");
  if (listWrap) {
    const prevScrollTop = listWrap.scrollTop || 0;
    if (state.viewMode === "explorer") {
      listWrap.innerHTML = renderExplorerFolderContents(state, resolved);
      listWrap.querySelectorAll('.fi-sub-check[data-indeterminate="1"]').forEach(cb => {
        cb.indeterminate = true;
      });
    } else if (!displayed.length) {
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
          const eligibleItems = groupItems.filter(it => !it.disabled);
          const collapsed = state.collapsedSubfolders.has(subKey);
          const allSubChecked = eligibleItems.length > 0 && eligibleItems.every(it => it.checked);
          const someSubChecked = eligibleItems.some(it => it.checked);
          const displaySub = subKey === FOLDER_LOOSE_KEY ? t("folderImport.looseFiles") : subKey;
          const actLabel = collapsed ? t("folderImport.expand") : t("folderImport.collapse");
          if (!collapsed) {
            for (const item of groupItems) visualUids.push(item.uid);
          }
          const rowsHtml = collapsed ? "" : groupItems.map(it => renderFolderFileRow(it, false)).join("");
          const subLabelHtml = subKey === FOLDER_LOOSE_KEY
            ? `<span class="fi-sub-name">${esc(displaySub)}</span>`
            : `<span class="fi-sub-name" title="${esc(displaySub)}">${renderSafePath(displaySub, "/")}</span>`;
          return `
            <div class="fi-subfolder-block" data-sub-group="${esc(subKey)}">
              <div class="fi-subfolder-head">
                <button type="button" class="fi-collapse-btn" data-toggle-sub="${esc(subKey)}" aria-label="${esc(t("folderImport.toggleSubfolderAria", { action: actLabel }))}">
                  ${iconSvg(collapsed ? "chevron-right" : "chevron-down", 14)}
                </button>
                <label class="fi-sub-label">
                  <input type="checkbox" class="fi-sub-check" data-sub-check="${esc(subKey)}" ${allSubChecked ? "checked" : ""} ${eligibleItems.length ? "" : "disabled"} data-indeterminate="${someSubChecked && !allSubChecked ? "1" : "0"}">
                  <span class="ico-slot" style="color:var(--blue)">${iconSvg("folder", 14)}</span>
                  ${subLabelHtml}
                </label>
                <span class="fi-sub-count">${groupItems.filter(it => it.checked && !it.disabled).length}/${groupItems.length}</span>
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
        listWrap.innerHTML = `<div class="fi-flat-rows">${displayed.map(it => renderFolderFileRow(it, false)).join("")}</div>`;
      }
    }
    listWrap.scrollTop = prevScrollTop;
  }

  renderBasketDrawerIfOpen(state);

  // Footer Summary & Guardrail State (uses persistent selection across folders)
  const allChecked = getSortedCheckedFolderItems(state);
  const selectedBytes = allChecked.reduce((sum, it) => sum + (it.size || 0), 0);
  const summaryEl = $("#fi-summary");
  const compatEl = $("#fi-compat-hint");
  const basketPill = $("#fi-basket-pill");
  const memWarnEl = $("#fi-mem-warn");

  if (summaryEl) {
    summaryEl.textContent = tp("folderImport.summary", state.items.length, {
      checked: allChecked.length,
      total: state.items.length,
      size: fmtSize(selectedBytes)
    });
  }
  if (basketPill) {
    if (allChecked.length > 0) {
      basketPill.classList.remove("hide");
      basketPill.textContent = t("folderImport.selectedBasketBtn", {
        count: allChecked.length,
        size: fmtSize(selectedBytes)
      });
    } else {
      basketPill.classList.add("hide");
    }
  }
  if (compatEl) {
    compatEl.textContent = getCompatibleSummaryForFolder(allChecked, state.mode);
  }
  if (memWarnEl) {
    const tooHeavyTotal = selectedBytes > FOLDER_MEM_WARN_BYTES;
    memWarnEl.classList.toggle("hide", !tooHeavyTotal);
    memWarnEl.textContent = tooHeavyTotal ? t("folderImport.largeSelectionWarn", { size: fmtSize(selectedBytes) }) : "";
  }

  const addAllCandidates = displayed.filter(it => !it.disabled && (!it.isEmpty || it.checked));
  const addBtn = $("#fi-add-btn");
  const addAllBtn = $("#fi-add-all-btn");
  const mergeBtn = $("#fi-merge-btn");
  if (addBtn) addBtn.disabled = allChecked.length === 0;
  if (addAllBtn) addAllBtn.disabled = addAllCandidates.length === 0;
  if (mergeBtn) {
    if (state.mode === "workspace") {
      const supportedCount = allChecked.filter(it => ["pdf", "img", "txt", "csv"].includes(it.detected.kind) && !it.detected.bad).length;
      mergeBtn.disabled = supportedCount === 0;
    } else {
      mergeBtn.disabled = allChecked.length === 0;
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

function renderFolderFileRow(it, inExplorer = false) {
  const { extLabel, kindCls } = getFolderItemBadgeInfo(it);
  const modStr = it.lastModified ? new Date(it.lastModified).toLocaleDateString() : "";
  const activePvCls = activeFolderPreviewState && activeFolderPreviewState.uid === it.uid ? " previewing" : "";
  const rowCls = [
    "fi-file-row",
    it.disabled ? "disabled oversized" : (it.checked ? "" : "unchecked"),
    activePvCls.trim()
  ].filter(Boolean).join(" ");

  const badMsg = it.detected?.badKey
    ? t(it.detected.badKey, it.detected.badParams || {})
    : it.detected?.bad;
  const emptyAdvice = it.isEmpty ? t("folderImport.emptyFileAdvice") : "";
  const emptyBadgeHtml = it.isEmpty ? `<span class="fi-empty-badge" title="${esc(emptyAdvice)}">${esc(t("folderImport.emptyBadge"))}</span>` : "";
  const warnBlock = badMsg ? `<span class="fi-file-warn" title="${esc(badMsg)}">${esc(badMsg)}</span>` : "";
  const adviceBlock = emptyAdvice ? `<span class="fi-file-advice" title="${esc(emptyAdvice)}">${esc(emptyAdvice)}</span>` : "";

  const previewAllowed = canPreviewFolderItem(it);
  const pvTitle = previewAllowed
    ? t("folderImport.clickToPreviewTitle", { name: it.name })
    : getPreviewDisabledTooltip(it);
  const pvHintIcon = previewAllowed ? iconSvg("eye", 15) : iconSvg("eye-off", 15);
  const pathMetaHtml = inExplorer
    ? `<span>${fmtSize(it.size)}${modStr ? ` · ${modStr}` : ""}</span>`
    : `${renderSafePath(it.relativePath, "/")} <span>· ${fmtSize(it.size)}${modStr ? ` · ${modStr}` : ""}</span>`;

  return `
    <div class="${rowCls}" data-fi-uid="${it.uid}">
      <div class="fi-check-zone" data-fi-check-zone="${it.uid}" title="${esc(it.disabled ? t("folderImport.oversizedDisabled") : t("folderImport.toggleSelectionTitle"))}">
        <input type="checkbox" class="fi-item-check" data-fi-check="${it.uid}" ${it.checked && !it.disabled ? "checked" : ""} ${it.disabled ? "disabled" : ""} aria-label="${esc(t("folderImport.selectFileAria", { name: it.name }))}">
      </div>
      <div class="fi-preview-zone ${previewAllowed ? "" : "preview-disabled"}" ${previewAllowed ? `data-fi-preview="${it.uid}" role="button" tabindex="0"` : `aria-disabled="true"`} title="${esc(pvTitle)}">
        <span class="fi-ext-pill ${kindCls}">${esc(extLabel)}</span>
        <span class="fi-file-main">
          <span class="fi-file-name-row">
            <span class="fi-file-name" title="${esc(it.relativePath)}"><bdi>${esc(it.name)}</bdi></span>
            ${emptyBadgeHtml}
          </span>
          <span class="fi-file-sub">${pathMetaHtml}</span>
          ${warnBlock}
          ${adviceBlock}
        </span>
        <span class="fi-preview-hint ${previewAllowed ? "" : "disabled"}" title="${esc(pvTitle)}" aria-hidden="true">${pvHintIcon}</span>
      </div>
    </div>`;
}

function applyFolderRowCheckboxToggle(state, uidVal, nextChecked, isShift = false) {
  const item = state.items.find(it => it.uid === uidVal);
  if (!item || item.disabled) return;

  if (isShift && state.lastCheckedUid != null && Array.isArray(state.lastDisplayedUids) && state.lastDisplayedUids.length) {
    const startIdx = state.lastDisplayedUids.indexOf(state.lastCheckedUid);
    const endIdx = state.lastDisplayedUids.indexOf(uidVal);
    if (startIdx >= 0 && endIdx >= 0) {
      const lo = Math.min(startIdx, endIdx);
      const hi = Math.max(startIdx, endIdx);
      const sliceSet = new Set(state.lastDisplayedUids.slice(lo, hi + 1));
      for (const candidate of state.items) {
        if (sliceSet.has(candidate.uid) && !candidate.disabled) candidate.checked = nextChecked;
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
  const viewSwitch = $("#fi-view-switch");
  if (viewSwitch) {
    viewSwitch.onclick = e => {
      const btn = e.target.closest("[data-fi-view]");
      if (!btn || btn.dataset.fiView === state.viewMode) return;
      state.viewMode = btn.dataset.fiView;
      renderFolderModalDynamic(state);
    };
  }

  const basketPill = $("#fi-basket-pill");
  if (basketPill) {
    basketPill.onclick = () => {
      state.basketOpen = !state.basketOpen;
      renderFolderModalDynamic(state);
    };
  }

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
      const scopePath = getActiveScopePath(state);
      const rule = getOrCreateFolderRule(state, scopePath);
      rule.searchQuery = searchInp.value;
      if (!searchInp.value.trim()) {
        if (!state.inheritedOverrides.has(scopePath)) state.inheritedOverrides.set(scopePath, new Set());
        state.inheritedOverrides.get(scopePath).add("search");
      } else {
        state.inheritedOverrides.get(scopePath)?.delete("search");
      }
      renderFolderModalDynamic(state);
    };
  }

  const selectMatchingBtn = $("#fi-select-matching");
  if (selectMatchingBtn) {
    selectMatchingBtn.onclick = () => {
      const scopePath = getActiveScopePath(state);
      const resolved = resolveEffectiveFolderFilter(state, scopePath);
      const scopedPool = state.viewMode === "explorer"
        ? getExplorerSubtreeItems(state, state.currentExplorerPath)
        : getScopedFolderItems(state);
      const matches = new Set(scopedPool.filter(it => itemMatchesEffectiveFilter(it, resolved.effective) && !it.disabled).map(it => it.uid));
      for (const it of scopedPool) {
        if (!it.disabled) it.checked = matches.has(it.uid) && !it.isEmpty;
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
      const scopePath = getActiveScopePath(state);
      const scopedPool = state.viewMode === "explorer"
        ? getExplorerSubtreeItems(state, state.currentExplorerPath)
        : getScopedFolderItems(state);

      if (e.target.closest("#fi-select-all")) {
        const eff = resolveEffectiveFolderFilter(state, scopePath).effective;
        for (const it of scopedPool) {
          if (!it.disabled && !it.isEmpty && itemMatchesEffectiveFilter(it, eff)) it.checked = true;
        }
        renderFolderModalDynamic(state);
        return;
      }
      if (e.target.closest("#fi-deselect-all")) {
        for (const it of scopedPool) it.checked = false;
        renderFolderModalDynamic(state);
        return;
      }
      if (e.target.closest("#fi-ext-toggle")) {
        state.extensionsExpanded = !state.extensionsExpanded;
        renderFolderModalDynamic(state);
        return;
      }
      if (e.target.closest("[data-fmt-reset]")) {
        const rule = getOrCreateFolderRule(state, scopePath);
        rule.categories.clear();
        rule.extensions.clear();
        const resolved = resolveEffectiveFolderFilter(state, scopePath);
        if (!state.inheritedOverrides.has(scopePath)) state.inheritedOverrides.set(scopePath, new Set());
        const ov = state.inheritedOverrides.get(scopePath);
        for (const cl of resolved.inheritedClauses) {
          if (cl.key.startsWith("cat:") || cl.key.startsWith("ext:")) ov.add(cl.key);
        }
        renderFolderModalDynamic(state);
        return;
      }
      const chip = e.target.closest("[data-fmt-group]");
      if (chip) {
        const key = chip.dataset.fmtGroup;
        const rule = getOrCreateFolderRule(state, scopePath);
        const eff = resolveEffectiveFolderFilter(state, scopePath).effective;
        if (eff.categories.has(key)) {
          rule.categories.delete(key);
          if (!state.inheritedOverrides.has(scopePath)) state.inheritedOverrides.set(scopePath, new Set());
          state.inheritedOverrides.get(scopePath).add(`cat:${key}`);
        } else {
          rule.categories.add(key);
          state.inheritedOverrides.get(scopePath)?.delete(`cat:${key}`);
        }
        renderFolderModalDynamic(state);
      }
    };
  }

  const extRow = $("#fi-ext-row");
  if (extRow) {
    extRow.onclick = e => {
      const extBtn = e.target.closest("[data-ext-pick]");
      if (!extBtn) return;
      const scopePath = getActiveScopePath(state);
      const ex = extBtn.dataset.extPick;
      const rule = getOrCreateFolderRule(state, scopePath);
      const eff = resolveEffectiveFolderFilter(state, scopePath).effective;
      if (eff.extensions.has(ex)) {
        rule.extensions.delete(ex);
        if (!state.inheritedOverrides.has(scopePath)) state.inheritedOverrides.set(scopePath, new Set());
        state.inheritedOverrides.get(scopePath).add(`ext:${ex}`);
      } else {
        rule.extensions.add(ex);
        state.inheritedOverrides.get(scopePath)?.delete(`ext:${ex}`);
      }
      renderFolderModalDynamic(state);
    };
  }

  const listWrap = $("#fi-list-wrap");
  let pendingShiftCheck = false;
  if (listWrap) {
    listWrap.onclick = e => {
      const toggleBtn = e.target.closest("[data-toggle-sub]");
      if (toggleBtn) {
        const subKey = toggleBtn.dataset.toggleSub;
        if (state.collapsedSubfolders.has(subKey)) state.collapsedSubfolders.delete(subKey);
        else state.collapsedSubfolders.add(subKey);
        renderFolderModalDynamic(state);
        return;
      }

      const openSubBtn = e.target.closest("[data-exp-open]");
      if (openSubBtn) {
        state.currentExplorerPath = openSubBtn.dataset.expOpen;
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
      if (checkZone && checkZone.dataset.fiCheckZone) {
        e.preventDefault();
        e.stopPropagation();
        const uidVal = Number(checkZone.dataset.fiCheckZone);
        const item = state.items.find(it => it.uid === uidVal);
        if (item && !item.disabled) {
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
      const expSubCb = e.target.closest("[data-exp-sub-check]");
      if (expSubCb) {
        pendingShiftCheck = false;
        const subPath = expSubCb.dataset.expSubCheck;
        const nextChecked = expSubCb.checked;
        const subEff = resolveEffectiveFolderFilter(state, subPath).effective;
        for (const it of getExplorerSubtreeItems(state, subPath)) {
          if (!it.disabled && !it.isEmpty && itemMatchesEffectiveFilter(it, subEff)) {
            it.checked = nextChecked;
          }
        }
        renderFolderModalDynamic(state);
        return;
      }

      const subCb = e.target.closest("[data-sub-check]");
      if (subCb) {
        pendingShiftCheck = false;
        const subKey = subCb.dataset.subCheck;
        const checked = subCb.checked;
        const resolved = resolveEffectiveFolderFilter(state, getActiveScopePath(state));
        const scoped = getScopedFolderItems(state).filter(it => itemMatchesEffectiveFilter(it, resolved.effective));
        for (const it of scoped) {
          if ((it.subfolderPath || FOLDER_LOOSE_KEY) === subKey && !it.disabled && (!checked || !it.isEmpty)) {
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

  const finishAddItems = async (chosen, thenMerge = false) => {
    closeFolderFilePreview();
    revokeUnselectedModalUrls(state.items, new Set(chosen));
    activeFolderModalState = null;
    closeStudioModal();
    const queuePayload = chosen.map(it => it.detected?.metaOnly ? { ...it, detected: null } : it);
    await addFiles(queuePayload, state.insertAt);
    if (thenMerge) {
      await mergeIntoWorkspace();
    } else {
      const unit = chosen.length === 1 ? t("toasts.fileUnitOne") : t("toasts.fileUnitOther");
      toast(t("toasts.addedFilesToQueue", { count: chosen.length, unit }));
    }
  };

  const addBtn = $("#fi-add-btn");
  if (addBtn) {
    addBtn.onclick = async () => {
      const chosen = getSortedCheckedFolderItems(state);
      if (!chosen.length) return;
      await finishAddItems(chosen, false);
    };
  }

  const addAllBtn = $("#fi-add-all-btn");
  if (addAllBtn) {
    addAllBtn.onclick = async () => {
      const scopePath = getActiveScopePath(state);
      const eff = resolveEffectiveFolderFilter(state, scopePath).effective;
      const pool = state.viewMode === "explorer"
        ? getExplorerSubtreeItems(state, state.currentExplorerPath)
        : getScopedFolderItems(state);
      const validMatching = sortFolderItems(
        pool.filter(it => itemMatchesEffectiveFilter(it, eff) && !it.disabled && (!it.isEmpty || it.checked)),
        state.sortBy
      );
      if (!validMatching.length) {
        toast(t("folderImport.noAddAllFiles"), "err");
        return;
      }
      await finishAddItems(validMatching, false);
    };
  }

  const mergeBtn = $("#fi-merge-btn");
  if (mergeBtn) {
    mergeBtn.onclick = async () => {
      const chosen = getSortedCheckedFolderItems(state);
      if (!chosen.length) return;
      if (state.mode === "workspace") {
        closeFolderFilePreview();
        revokeUnselectedModalUrls(state.items);
        const targetIndex = state.insertAt ?? workspace.pages.length;
        activeFolderModalState = null;
        closeStudioModal();
        await importFilesIntoWorkspace(chosen.map(it => it.file), targetIndex);
        return;
      }
      await finishAddItems(chosen, true);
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
  const candidates = (Array.isArray(state.lastDisplayedUids) && state.lastDisplayedUids.length)
    ? state.lastDisplayedUids
    : state.items.map(it => it.uid);
  const byUid = new Map(state.items.map(it => [it.uid, it]));
  return candidates.filter(uid => canPreviewFolderItem(byUid.get(uid)));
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
  if (!item || !canPreviewFolderItem(item)) return;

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
  if (item.detected?.metaOnly) {
    await ensureFolderItemDetected(item);
    if (!isFolderPreviewOpen() || activeFolderPreviewState?.uid !== uidVal) return;
    updatePreviewHeaderAndFooter(state, item);
    renderFolderModalDynamic(state);
  }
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
    fnEl.innerHTML = `<bdi>${esc(item.name)}</bdi>`;
    fnEl.title = item.relativePath || item.name;
  }

  const metaEl = $("#fi-pv-meta");
  if (metaEl) {
    const modStr = item.lastModified ? new Date(item.lastModified).toLocaleDateString() : "";
    const rel = item.relativePath || item.name;
    metaEl.innerHTML = `${renderSafePath(rel, "/")} <span>· ${esc(fmtSize(item.size))}${modStr ? ` · ${esc(modStr)}` : ""}</span>`;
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

  const buildEmptyBannerHtml = (msg) =>
    `<div class="fi-pv-empty-advice" id="fi-pv-empty-advice">${iconSvg("alert-triangle", 15)}<span>${esc(msg)}</span></div>`;

  if (item.isEmpty || (item.size || 0) === 0) {
    if (info.kind === "text") {
      body.innerHTML = `<div class="fi-pv-text-wrap">${buildEmptyBannerHtml(t("folderImport.emptyFileAdvice"))}<pre class="fi-pv-pre" id="fi-pv-pre" dir="auto">${esc(t("folderImport.emptyFile"))}</pre></div>`;
      return;
    }
    body.innerHTML = `
      <div class="fi-pv-text-wrap">
        ${buildEmptyBannerHtml(t("folderImport.emptyFileAdvice"))}
        <div class="fi-pv-empty" style="margin-top:24px">${esc(t("folderImport.emptyFile"))}</div>
      </div>`;
    return;
  }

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
    const isWhitespaceOnly = text.trim().length === 0;
    const adviceBanner = isWhitespaceOnly
      ? `<div class="fi-pv-empty-advice" id="fi-pv-empty-advice">${iconSvg("alert-triangle", 15)}<span>${esc(item.isEmpty ? t("folderImport.emptyFileAdvice") : t("folderImport.whitespaceFileAdvice"))}</span></div>`
      : "";
    const banner = truncated
      ? `<div class="fi-pv-note-bar">${esc(t("folderImport.truncatedText", { size: fmtSize(item.size) }))}</div>`
      : "";
    body.innerHTML = `
      <div class="fi-pv-text-wrap">
        ${adviceBanner}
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
