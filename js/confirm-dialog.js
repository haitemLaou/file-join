/* confirm-dialog.js – Adobe-style Promise confirmation modal with focus trapping & accidental-click protection */

let _confirmBackdropEl = null;
let _confirmResolve = null;
let _confirmPrevFocus = null;
let _confirmKeyHandler = null;

function isConfirmDialogOpen() {
  return Boolean(_confirmBackdropEl && !_confirmBackdropEl.classList.contains("hide"));
}

function _ensureConfirmDialogDom() {
  if (_confirmBackdropEl && document.body.contains(_confirmBackdropEl)) {
    return _confirmBackdropEl;
  }
  const backdrop = document.createElement("div");
  backdrop.id = "confirm-dialog-backdrop";
  backdrop.className = "confirm-backdrop hide";
  backdrop.setAttribute("role", "presentation");
  backdrop.innerHTML = `
    <div class="confirm-dialog" id="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title" aria-describedby="confirm-dialog-msg">
      <div class="confirm-dialog-body">
        <div class="confirm-icon-badge" id="confirm-dialog-badge" aria-hidden="true"></div>
        <div class="confirm-text-col">
          <h3 class="confirm-dialog-title" id="confirm-dialog-title">Confirm Action</h3>
          <p class="confirm-dialog-msg" id="confirm-dialog-msg"></p>
        </div>
      </div>
      <div class="confirm-dialog-foot">
        <button type="button" class="btn-outline" id="confirm-dialog-cancel">Cancel</button>
        <button type="button" class="btn-danger" id="confirm-dialog-confirm">Delete</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  backdrop.addEventListener("click", e => {
    if (e.target === backdrop) _closeConfirmDialog(false);
  });
  backdrop.querySelector("#confirm-dialog-cancel").addEventListener("click", () => {
    _closeConfirmDialog(false);
  });
  backdrop.querySelector("#confirm-dialog-confirm").addEventListener("click", () => {
    _closeConfirmDialog(true);
  });

  _confirmBackdropEl = backdrop;
  return backdrop;
}

function _closeConfirmDialog(result) {
  if (!_confirmBackdropEl || _confirmBackdropEl.classList.contains("hide")) return;
  _confirmBackdropEl.classList.add("hide");

  if (_confirmKeyHandler) {
    window.removeEventListener("keydown", _confirmKeyHandler, true);
    _confirmKeyHandler = null;
  }

  const resolve = _confirmResolve;
  const prevFocus = _confirmPrevFocus;
  _confirmResolve = null;
  _confirmPrevFocus = null;

  if (prevFocus && typeof prevFocus.focus === "function" && document.contains(prevFocus)) {
    try { prevFocus.focus({ preventScroll: true }); } catch {
      try { prevFocus.focus(); } catch {}
    }
  }

  if (typeof resolve === "function") {
    resolve(Boolean(result));
  }
}

/**
 * Show a Promise-based confirmation modal.
 * Always auto-focuses Cancel, traps focus inside the dialog, and closes on Escape / backdrop click.
 */
function showConfirmDialog({
  title,
  message = "",
  confirmText,
  cancelText,
  variant = "danger",
  icon = null
} = {}) {
  if (isConfirmDialogOpen()) {
    return Promise.resolve(false);
  }

  const backdrop = _ensureConfirmDialogDom();
  const titleEl = backdrop.querySelector("#confirm-dialog-title");
  const msgEl = backdrop.querySelector("#confirm-dialog-msg");
  const badgeEl = backdrop.querySelector("#confirm-dialog-badge");
  const cancelBtn = backdrop.querySelector("#confirm-dialog-cancel");
  const confirmBtn = backdrop.querySelector("#confirm-dialog-confirm");

  const normVariant = variant === "warning" ? "warning" : variant === "primary" ? "primary" : "danger";
  const chosenIcon = icon || (normVariant === "danger" ? "trash-2" : "alert-triangle");
  const fallbackTitle = typeof t === "function" ? t("confirm.defaultTitle") : "Are you sure?";
  const fallbackCancel = typeof t === "function" ? t("confirm.cancel") : "Cancel";
  const fallbackConfirm = typeof t === "function" ? t("confirm.delete") : "Delete";

  titleEl.textContent = String(title || fallbackTitle);
  msgEl.textContent = String(message || "");
  msgEl.classList.toggle("hide", !message);

  badgeEl.className = `confirm-icon-badge variant-${normVariant}`;
  badgeEl.innerHTML = typeof iconSvg === "function" ? iconSvg(chosenIcon, 20) : "";

  cancelBtn.textContent = String(cancelText || fallbackCancel);
  confirmBtn.textContent = String(confirmText || fallbackConfirm);
  confirmBtn.className = normVariant === "danger"
    ? "btn-danger"
    : normVariant === "warning"
      ? "btn-warning"
      : "btn-blue";

  _confirmPrevFocus = document.activeElement;
  backdrop.classList.remove("hide");

  // Auto-focus Cancel immediately and on next frame so rapid Enter/Space never confirms accidentally
  cancelBtn.focus();
  requestAnimationFrame(() => {
    if (isConfirmDialogOpen()) cancelBtn.focus();
  });

  return new Promise(resolve => {
    _confirmResolve = resolve;

    _confirmKeyHandler = e => {
      if (!isConfirmDialogOpen()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        _closeConfirmDialog(false);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const focusables = [cancelBtn, confirmBtn];
        const idx = focusables.indexOf(document.activeElement);
        if (e.shiftKey) {
          const prev = idx <= 0 ? focusables[focusables.length - 1] : focusables[idx - 1];
          prev.focus();
        } else {
          const next = idx === -1 || idx >= focusables.length - 1 ? focusables[0] : focusables[idx + 1];
          next.focus();
        }
        return;
      }
      // Keep non-button keyboard shortcuts from leaking to background listeners while dialog is open
      if (!backdrop.contains(e.target)) {
        e.stopPropagation();
      }
    };

    window.addEventListener("keydown", _confirmKeyHandler, true);
  });
}
