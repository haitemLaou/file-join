/* i18n.js – Client-side localization engine (EN / FR / AR + RTL) with localStorage persistence */

const I18N_STORAGE_KEY = "filejoin_lang";
const SUPPORTED_LANGS = ["en", "fr", "ar"];
const LANG_META = {
  en: { code: "en", short: "EN", nativeName: "English", dir: "ltr" },
  fr: { code: "fr", short: "FR", nativeName: "Français", dir: "ltr" },
  ar: { code: "ar", short: "AR", nativeName: "العربية", dir: "rtl" }
};

function _resolveNestedKey(dict, key) {
  if (!dict || typeof dict !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(dict, key)) return dict[key];
  const parts = String(key).split(".");
  let cur = dict;
  for (const p of parts) {
    if (!cur || typeof cur !== "object" || !Object.prototype.hasOwnProperty.call(cur, p)) {
      return undefined;
    }
    cur = cur[p];
  }
  return typeof cur === "string" ? cur : undefined;
}

function detectInitialLanguage() {
  try {
    const saved = localStorage.getItem(I18N_STORAGE_KEY);
    if (saved && SUPPORTED_LANGS.includes(saved)) return saved;
  } catch {}
  try {
    const navLang = String(navigator.language || (Array.isArray(navigator.languages) && navigator.languages[0]) || "").toLowerCase();
    if (navLang.startsWith("fr")) return "fr";
    if (navLang.startsWith("ar")) return "ar";
  } catch {}
  return "en";
}

let _activeLang = detectInitialLanguage();

function getLanguage() {
  return _activeLang;
}

function getLanguageDir(lang = _activeLang) {
  return lang === "ar" ? "rtl" : "ltr";
}

function t(key, params = {}) {
  const locales = window.FILEJOIN_LOCALES || {};
  const activeDict = locales[_activeLang];
  const fallbackDict = locales.en;
  let template = _resolveNestedKey(activeDict, key);
  if (template === undefined) {
    template = _resolveNestedKey(fallbackDict, key);
  }
  if (template === undefined) {
    return String(key);
  }
  if (!params || typeof params !== "object") return template;
  return template.replace(/\{\{?(\w+)\}?\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

function tp(baseKey, count, params = {}) {
  const suffix = Number(count) === 1 ? "One" : "Other";
  return t(`${baseKey}${suffix}`, { count, ...params });
}

function applyTranslations(root = document) {
  if (!root || typeof root.querySelectorAll !== "function") return;

  root.querySelectorAll("[data-i18n]").forEach(el => {
    const key = el.getAttribute("data-i18n");
    if (key) el.textContent = t(key);
  });

  root.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key) el.setAttribute("placeholder", t(key));
  });

  root.querySelectorAll("[data-i18n-title]").forEach(el => {
    const key = el.getAttribute("data-i18n-title");
    if (key) el.setAttribute("title", t(key));
  });

  root.querySelectorAll("[data-i18n-aria]").forEach(el => {
    const key = el.getAttribute("data-i18n-aria");
    if (key) el.setAttribute("aria-label", t(key));
  });

  if (root === document && document.documentElement) {
    document.title = t("app.title");
  }
}

function renderLanguageSwitchers() {
  const hosts = document.querySelectorAll(".lang-switcher");
  const cur = getLanguage();
  const curMeta = LANG_META[cur] || LANG_META.en;
  const globeIco = typeof iconSvg === "function" ? iconSvg("globe", 14) : "";
  const caretIco = typeof iconSvg === "function" ? iconSvg("chevron-down", 13) : "";
  const checkIco = typeof iconSvg === "function" ? iconSvg("check", 14) : "✓";

  hosts.forEach(host => {
    const wasOpen = host.classList.contains("open");
    host.innerHTML = `
      <button type="button" class="lang-switch-btn" aria-haspopup="menu" aria-expanded="${wasOpen ? "true" : "false"}" aria-label="${escAttr(t("lang.aria"))}" title="${escAttr(t("lang.label"))}">
        <span class="ico-slot" aria-hidden="true">${globeIco}</span>
        <span class="lang-code">${curMeta.short}</span>
        <span class="ico-slot caret" aria-hidden="true">${caretIco}</span>
      </button>
      <div class="lang-dropdown ${wasOpen ? "" : "hide"}" role="menu" aria-label="${escAttr(t("lang.label"))}">
        ${SUPPORTED_LANGS.map(code => {
          const meta = LANG_META[code];
          const isActive = code === cur;
          return `
            <button type="button" class="lang-opt ${isActive ? "active" : ""}" data-lang-pick="${code}" role="menuitemradio" aria-checked="${isActive ? "true" : "false"}">
              <span class="lang-opt-main">
                <span class="lang-opt-native">${meta.nativeName}</span>
                <span class="lang-opt-code">${meta.short}</span>
              </span>
              <span class="lang-opt-check" aria-hidden="true">${isActive ? checkIco : ""}</span>
            </button>
          `;
        }).join("")}
      </div>
    `;
  });
}

function escAttr(s) {
  return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function closeAllLanguageDropdowns() {
  document.querySelectorAll(".lang-switcher").forEach(host => {
    host.classList.remove("open");
    host.querySelector(".lang-dropdown")?.classList.add("hide");
    host.querySelector(".lang-switch-btn")?.setAttribute("aria-expanded", "false");
  });
}

function initLanguageSwitchers() {
  renderLanguageSwitchers();

  if (!document.documentElement.dataset.langSwitchWired) {
    document.documentElement.dataset.langSwitchWired = "1";

    document.addEventListener("click", e => {
      const pickBtn = e.target.closest("[data-lang-pick]");
      if (pickBtn) {
        e.stopPropagation();
        const code = pickBtn.dataset.langPick;
        closeAllLanguageDropdowns();
        setLanguage(code);
        return;
      }

      const toggleBtn = e.target.closest(".lang-switch-btn");
      if (toggleBtn) {
        e.stopPropagation();
        const host = toggleBtn.closest(".lang-switcher");
        const dd = host?.querySelector(".lang-dropdown");
        const willOpen = dd ? dd.classList.contains("hide") : false;
        closeAllLanguageDropdowns();
        if (host && dd && willOpen) {
          host.classList.add("open");
          dd.classList.remove("hide");
          toggleBtn.setAttribute("aria-expanded", "true");
        }
        return;
      }

      if (!e.target.closest(".lang-switcher")) {
        closeAllLanguageDropdowns();
      }
    });

    document.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        const hasOpen = document.querySelector(".lang-switcher.open");
        if (hasOpen) {
          closeAllLanguageDropdowns();
        }
      }
    });
  }
}

function _applyDocumentLangAndDir(lang) {
  if (!document.documentElement) return;
  document.documentElement.lang = lang;
  document.documentElement.dir = getLanguageDir(lang);
}

function setLanguage(lang) {
  const next = SUPPORTED_LANGS.includes(lang) ? lang : "en";
  _activeLang = next;
  try {
    localStorage.setItem(I18N_STORAGE_KEY, next);
  } catch {}

  _applyDocumentLangAndDir(next);
  applyTranslations(document);
  renderLanguageSwitchers();

  try {
    window.dispatchEvent(new CustomEvent("filejoin:langchange", {
      detail: { lang: next, dir: getLanguageDir(next) }
    }));
  } catch {}
}

// Synchronize html[lang] and html[dir] immediately on script evaluation
_applyDocumentLangAndDir(_activeLang);
