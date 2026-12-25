(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.HudToolbar = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var STYLE_ID = "tits-ai-mod-styles";

  function getDoc(doc) {
    if (doc) return doc;
    if (typeof document !== "undefined") return document;
    return null;
  }

  function getWin(win) {
    if (win) return win;
    if (typeof window !== "undefined") return window;
    return globalThis;
  }

  function stopEventPropagation(ev) {
    if (ev && typeof ev.stopPropagation === "function") {
      ev.stopPropagation();
    }
  }

  function isInsideModUI(target) {
    var node = target;
    while (node) {
      if (node.getAttribute && node.getAttribute("data-tits-ai-mod") === "true") {
        return true;
      }
      if (node.dataset && node.dataset.titsAiMod === "true") {
        return true;
      }
      node = node.parentNode || node.parentElement || null;
    }
    return false;
  }

  function isEditableElement(el) {
    if (!el || !el.tagName) return false;
    var tag = String(el.tagName).toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function installKeyboardIsolation(el) {
    if (!el || typeof el.addEventListener !== "function") return function () {};
    if (typeof el.setAttribute === "function") {
      el.setAttribute("data-tits-ai-mod", "true");
    }
    var handler = function (ev) {
      if (!ev) return;
      // Allow Escape and registered mod hotkeys to bubble only if handled by mod hotkey listener,
      // otherwise isolate all typing/navigation keys from TiTS global listeners.
      var key = ev.key || "";
      var isModHotkey =
        key === "F8" ||
        key === "F9" ||
        key === "Escape" ||
        (ev.altKey && (key === "w" || key === "W" || key === "l" || key === "L"));

      if (isEditableElement(ev.target) && !isModHotkey) {
        stopEventPropagation(ev);
        return;
      }
      if (isInsideModUI(ev.target) && !isModHotkey) {
        stopEventPropagation(ev);
      }
    };
    el.addEventListener("keydown", handler, false);
    el.addEventListener("keyup", handler, false);
    el.addEventListener("keypress", handler, false);
    return function () {
      if (typeof el.removeEventListener === "function") {
        el.removeEventListener("keydown", handler, false);
        el.removeEventListener("keyup", handler, false);
        el.removeEventListener("keypress", handler, false);
      }
    };
  }

  function ensureBaseStyles(doc) {
    if (!doc || typeof doc.createElement !== "function") return;
    if (typeof doc.getElementById === "function" && doc.getElementById(STYLE_ID)) return;
    var head = doc.head || doc.documentElement || doc.body;
    if (!head || typeof head.appendChild !== "function") return;

    var style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      "[data-tits-ai-mod='true'] { box-sizing: border-box; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #e8eef7; }",
      "[data-tits-ai-mod='true'] button { font-family: inherit; cursor: pointer; }",
      "[data-tits-ai-mod='true'] input, [data-tits-ai-mod='true'] textarea, [data-tits-ai-mod='true'] select { font-family: inherit; background: #1e2636; color: #e8eef7; border: 1px solid #3D5174; border-radius: 4px; padding: 4px 8px; }",
      ".titsai-hud-root { position: fixed; top: 10px; right: 12px; z-index: 9500; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; pointer-events: none; }",
      ".titsai-hud-bar { pointer-events: auto; display: flex; align-items: center; gap: 4px; background: rgba(44, 54, 73, 0.94); border: 1px solid #3D5174; border-radius: 8px; padding: 4px 6px; box-shadow: 0 4px 16px rgba(0,0,0,0.45); }",
      ".titsai-hud-drag { cursor: move; padding: 2px 5px; color: #9ab0d1; font-size: 12px; user-select: none; }",
      ".titsai-hud-btn { background: #2C3649; color: #dce6f5; border: 1px solid #3D5174; border-radius: 6px; padding: 5px 9px; font-size: 12px; font-weight: 600; transition: background 0.15s, border-color 0.15s; }",
      ".titsai-hud-btn:hover { background: #3D5174; border-color: #8D31B0; }",
      ".titsai-hud-btn.active { background: #8D31B0; border-color: #b75be0; color: #ffffff; }",
      ".titsai-toast-stack { pointer-events: auto; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 340px; }",
      ".titsai-toast { width: 100%; background: rgba(44, 54, 73, 0.96); border: 1px solid #3D5174; border-left: 4px solid #8D31B0; border-radius: 6px; padding: 8px 10px; box-shadow: 0 4px 14px rgba(0,0,0,0.45); cursor: pointer; font-size: 12px; }",
      ".titsai-toast-warning { border-left-color: #e6a23c; }",
      ".titsai-toast-error { border-left-color: #f56c6c; }",
      ".titsai-toast-title { font-weight: 700; color: #ffffff; margin-bottom: 2px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }",
      ".titsai-toast-msg { color: #c7d4e8; line-height: 1.35; }",
      ".titsai-drawer { position: fixed; top: 54px; right: 12px; bottom: 16px; width: min(440px, calc(100vw - 24px)); z-index: 9600; background: #2C3649; border: 1px solid #3D5174; border-radius: 8px; box-shadow: 0 10px 28px rgba(0,0,0,0.6); display: flex; flex-direction: column; overflow: hidden; }",
      ".titsai-modal-backdrop { position: fixed; inset: 0; z-index: 9700; background: rgba(12, 16, 24, 0.72); display: flex; align-items: center; justify-content: center; padding: 16px; }",
      ".titsai-modal { background: #2C3649; border: 1px solid #3D5174; border-radius: 10px; box-shadow: 0 14px 38px rgba(0,0,0,0.7); max-width: 100%; max-height: 100%; display: flex; flex-direction: column; overflow: hidden; }",
      ".titsai-panel-hdr { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; background: #232c3d; border-bottom: 1px solid #3D5174; font-weight: 700; }",
      ".titsai-btn-primary { background: #8D31B0; color: #fff; border: 1px solid #a848cf; border-radius: 5px; padding: 5px 10px; font-weight: 600; }",
      ".titsai-btn-secondary { background: #3D5174; color: #e8eef7; border: 1px solid #526b96; border-radius: 5px; padding: 5px 10px; }",
      ".titsai-btn-danger { background: #8f2d3b; color: #fff; border: 1px solid #b54555; border-radius: 5px; padding: 5px 10px; }",
      ".titsai-badge { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 11px; background: #3D5174; color: #e8eef7; }",
      ".titsai-badge-purple { background: #8D31B0; color: #fff; }",
      ".titsai-badge-warn { background: #8f5f1e; color: #ffe7b8; }",
      ".titsai-badge-danger { background: #7f2937; color: #ffd4da; }",
      ".titsai-fullscreen-backdrop { position: fixed; inset: 0; z-index: 9600; background: rgba(10, 14, 22, 0.78); display: flex; align-items: center; justify-content: center; padding: 14px; }",
      ".titsai-fullscreen-window { width: min(1340px, 96vw); height: min(880px, 92vh); background: #263042; border: 1px solid #48608a; border-top: 3px solid #8D31B0; border-radius: 12px; box-shadow: 0 20px 52px rgba(0,0,0,0.75); display: flex; flex-direction: column; overflow: hidden; }",
      ".titsai-mmorpg-paperdoll { display: grid; grid-template-columns: minmax(260px, 1fr) minmax(280px, 1.05fr) minmax(260px, 1fr); gap: 14px; height: 100%; align-items: start; }",
      ".titsai-slot-col { display: flex; flex-direction: column; gap: 10px; }",
      ".titsai-slot-tile { width: 100%; text-align: left; padding: 12px 14px; background: #1c2433; border: 1px solid #3D5174; border-radius: 8px; color: #e8eef7; display: flex; flex-direction: column; gap: 5px; transition: border-color 0.15s, background 0.15s, transform 0.1s; }",
      ".titsai-slot-tile:hover { background: #253046; border-color: #9e48c2; }",
      ".titsai-slot-tile.locked { border-color: #d48c32; background: #282221; }",
      ".titsai-slot-tile.locked:hover { border-color: #f0ad4e; background: #332924; }",
      ".titsai-slot-tile.empty { opacity: 0.8; border-style: dashed; }",
      ".titsai-item-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 10px; align-content: start; }",
      ".titsai-item-card { text-align: left; padding: 10px 12px; background: #1b2332; border: 1px solid #3D5174; border-radius: 8px; color: #e8eef7; display: flex; flex-direction: column; gap: 4px; cursor: pointer; }",
      ".titsai-item-card:hover { background: #263249; border-color: #8D31B0; }",
      ".titsai-item-card.selected { border-color: #c26ce8; background: #2d2642; box-shadow: 0 0 0 1px #c26ce8 inset; }",
      ".titsai-item-card.equipped { border-color: #4ea87a; }",
      ".titsai-tab-pill { background: #1c2433; color: #c7d4e8; border: 1px solid #3D5174; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 600; }",
      ".titsai-tab-pill:hover { border-color: #8D31B0; color: #fff; }",
      ".titsai-tab-pill.active { background: #8D31B0; border-color: #b75be0; color: #fff; }",
      ".titsai-twopane { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(280px, 1fr); gap: 14px; height: 100%; min-height: 0; }",
      ".titsai-twocol { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; height: 100%; min-height: 0; }",
      ".titsai-pane { background: #1b2332; border: 1px solid #3D5174; border-radius: 8px; padding: 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; min-height: 0; }",
      ".titsai-picker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(195px, 1fr)); gap: 8px; }",
      ".titsai-picker-card { text-align: left; padding: 8px 10px; background: #1c2433; border: 1px solid #3D5174; border-radius: 6px; color: #e8eef7; cursor: pointer; display: flex; flex-direction: column; gap: 4px; }",
      ".titsai-picker-card:hover { background: #263249; border-color: #8D31B0; }",
      ".titsai-picker-card.active { background: #2d2642; border-color: #c26ce8; }",
    ].join("\n");
    head.appendChild(style);
  }

  function createHudToolbar(opts) {
    var cfg = opts && typeof opts === "object" ? opts : {};
    var doc = getDoc(cfg.document);
    var win = getWin(cfg.win);
    var durationMs =
      typeof cfg.toastDurationMs === "number" && cfg.toastDurationMs >= 0
        ? cfg.toastDurationMs
        : 4000;
    var position =
      cfg.position && typeof cfg.position === "object"
        ? {
            top: typeof cfg.position.top === "number" ? cfg.position.top : 10,
            right: typeof cfg.position.right === "number" ? cfg.position.right : 12,
          }
        : { top: 10, right: 12 };

    var rootEl = null;
    var barEl = null;
    var toastStackEl = null;
    var buttons = {};
    var activeToasts = [];
    var toastSeq = 0;
    var removeIsolation = null;
    var dragging = false;
    var dragStart = null;
    var moveListener = null;
    var upListener = null;

    function applyPosition() {
      if (!rootEl || !rootEl.style) return;
      rootEl.style.top = Math.max(0, position.top) + "px";
      rootEl.style.right = Math.max(0, position.right) + "px";
    }

    function mount(parentEl) {
      if (!doc) return null;
      ensureBaseStyles(doc);
      if (rootEl) return rootEl;

      rootEl = doc.createElement("div");
      rootEl.className = "titsai-hud-root";
      rootEl.setAttribute("data-tits-ai-mod", "true");
      rootEl.setAttribute("data-tits-ai-role", "hud-root");
      applyPosition();

      barEl = doc.createElement("div");
      barEl.className = "titsai-hud-bar";
      barEl.setAttribute("data-tits-ai-mod", "true");
      barEl.setAttribute("data-tits-ai-role", "hud-bar");

      var dragHandle = doc.createElement("span");
      dragHandle.className = "titsai-hud-drag";
      dragHandle.setAttribute("data-tits-ai-mod", "true");
      dragHandle.setAttribute("title", "Drag to reposition HUD");
      dragHandle.textContent = "⋮⋮";
      barEl.appendChild(dragHandle);

      var btnSpecs = [
        { key: "chat", label: "💬 Chat F8", cb: "onToggleChat" },
        { key: "wardrobe", label: "👗 Wardrobe", cb: "onToggleWardrobe" },
        { key: "ledger", label: "🎒 Ledger", cb: "onToggleLedger" },
        { key: "studio", label: "⚙️ Studio F9", cb: "onToggleStudio" },
      ];

      for (var i = 0; i < btnSpecs.length; i++) {
        (function (spec) {
          var btn = doc.createElement("button");
          btn.type = "button";
          btn.className = "titsai-hud-btn";
          btn.setAttribute("data-tits-ai-mod", "true");
          btn.setAttribute("data-tits-hud-btn", spec.key);
          btn.textContent = spec.label;
          btn.addEventListener("click", function (ev) {
            stopEventPropagation(ev);
            if (typeof cfg[spec.cb] === "function") {
              cfg[spec.cb]();
            }
          });
          buttons[spec.key] = btn;
          barEl.appendChild(btn);
        })(btnSpecs[i]);
      }

      toastStackEl = doc.createElement("div");
      toastStackEl.className = "titsai-toast-stack";
      toastStackEl.setAttribute("data-tits-ai-mod", "true");
      toastStackEl.setAttribute("data-tits-ai-role", "toast-stack");

      rootEl.appendChild(barEl);
      rootEl.appendChild(toastStackEl);

      removeIsolation = installKeyboardIsolation(rootEl);

      // Drag-to-reposition support
      dragHandle.addEventListener("mousedown", function (ev) {
        if (!ev) return;
        stopEventPropagation(ev);
        dragging = true;
        dragStart = {
          clientX: Number(ev.clientX || 0),
          clientY: Number(ev.clientY || 0),
          top: position.top,
          right: position.right,
        };
      });

      moveListener = function (ev) {
        if (!dragging || !dragStart || !ev) return;
        var dx = Number(ev.clientX || 0) - dragStart.clientX;
        var dy = Number(ev.clientY || 0) - dragStart.clientY;
        position.top = Math.max(0, Math.round(dragStart.top + dy));
        position.right = Math.max(0, Math.round(dragStart.right - dx));
        applyPosition();
      };

      upListener = function () {
        if (!dragging) return;
        dragging = false;
        dragStart = null;
        if (typeof cfg.onPositionChange === "function") {
          cfg.onPositionChange({ top: position.top, right: position.right });
        }
      };

      if (win && typeof win.addEventListener === "function") {
        win.addEventListener("mousemove", moveListener);
        win.addEventListener("mouseup", upListener);
      }

      var host = parentEl || doc.body || doc.documentElement;
      if (host && typeof host.appendChild === "function") {
        host.appendChild(rootEl);
      }
      return rootEl;
    }

    function setActiveState(stateMap) {
      var st = stateMap && typeof stateMap === "object" ? stateMap : {};
      var keys = ["chat", "wardrobe", "ledger", "studio"];
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var btn = buttons[k];
        if (!btn) continue;
        if (st[k]) {
          btn.className = "titsai-hud-btn active";
          btn.setAttribute("data-active", "true");
        } else {
          btn.className = "titsai-hud-btn";
          btn.setAttribute("data-active", "false");
        }
      }
    }

    function dismissToast(toastId) {
      for (var i = activeToasts.length - 1; i >= 0; i--) {
        var item = activeToasts[i];
        if (item.id === toastId) {
          if (item.timerId !== null) {
            clearTimeout(item.timerId);
          }
          if (item.el && item.el.parentNode && typeof item.el.parentNode.removeChild === "function") {
            item.el.parentNode.removeChild(item.el);
          }
          activeToasts.splice(i, 1);
        }
      }
    }

    function showToast(toastInput) {
      var t =
        typeof toastInput === "string"
          ? { title: "Notice", message: toastInput, type: "info" }
          : toastInput && typeof toastInput === "object"
            ? toastInput
            : { title: "Notice", message: "", type: "info" };

      toastSeq += 1;
      var id = "toast_" + toastSeq;
      var type = String(t.type || "info").toLowerCase();
      var ttl =
        typeof t.durationMs === "number" && t.durationMs >= 0 ? t.durationMs : durationMs;

      var entry = {
        id: id,
        type: type,
        title: String(t.title || "TiTS AI Mod"),
        message: String(t.message || ""),
        el: null,
        timerId: null,
      };

      if (doc && toastStackEl) {
        var card = doc.createElement("div");
        card.className =
          "titsai-toast" +
          (type === "warning" ? " titsai-toast-warning" : type === "error" ? " titsai-toast-error" : "");
        card.setAttribute("data-tits-ai-mod", "true");
        card.setAttribute("data-tits-toast-id", id);

        var titleEl = doc.createElement("div");
        titleEl.className = "titsai-toast-title";
        titleEl.textContent = entry.title;

        var closeSpan = doc.createElement("button");
        closeSpan.type = "button";
        closeSpan.textContent = "×";
        closeSpan.setAttribute("data-tits-ai-mod", "true");
        closeSpan.style.background = "transparent";
        closeSpan.style.border = "none";
        closeSpan.style.color = "#9ab0d1";
        closeSpan.style.fontSize = "14px";
        closeSpan.style.padding = "0 2px";
        closeSpan.addEventListener("click", function (ev) {
          stopEventPropagation(ev);
          dismissToast(id);
        });
        titleEl.appendChild(closeSpan);

        var msgEl = doc.createElement("div");
        msgEl.className = "titsai-toast-msg";
        msgEl.textContent = entry.message;

        card.appendChild(titleEl);
        if (entry.message) card.appendChild(msgEl);

        card.addEventListener("click", function (ev) {
          stopEventPropagation(ev);
          if (typeof t.onClick === "function") {
            t.onClick(entry);
          }
          dismissToast(id);
        });

        toastStackEl.appendChild(card);
        entry.el = card;
      }

      if (ttl > 0 && typeof setTimeout === "function") {
        entry.timerId = setTimeout(function () {
          dismissToast(id);
        }, ttl);
      }

      activeToasts.push(entry);
      return entry;
    }

    function setToastDuration(ms) {
      if (typeof ms === "number" && ms >= 0) {
        durationMs = ms;
      }
    }

    function setPosition(pos) {
      if (!pos || typeof pos !== "object") return;
      if (typeof pos.top === "number") position.top = Math.max(0, pos.top);
      if (typeof pos.right === "number") position.right = Math.max(0, pos.right);
      applyPosition();
    }

    function getPosition() {
      return { top: position.top, right: position.right };
    }

    function getToasts() {
      return activeToasts.slice();
    }

    function clearToasts() {
      while (activeToasts.length > 0) {
        dismissToast(activeToasts[0].id);
      }
    }

    function destroy() {
      clearToasts();
      if (removeIsolation) {
        removeIsolation();
        removeIsolation = null;
      }
      if (win && typeof win.removeEventListener === "function") {
        if (moveListener) win.removeEventListener("mousemove", moveListener);
        if (upListener) win.removeEventListener("mouseup", upListener);
      }
      if (rootEl && rootEl.parentNode && typeof rootEl.parentNode.removeChild === "function") {
        rootEl.parentNode.removeChild(rootEl);
      }
      rootEl = null;
      barEl = null;
      toastStackEl = null;
      buttons = {};
    }

    return {
      mount: mount,
      setActiveState: setActiveState,
      showToast: showToast,
      dismissToast: dismissToast,
      clearToasts: clearToasts,
      getToasts: getToasts,
      setToastDuration: setToastDuration,
      setPosition: setPosition,
      getPosition: getPosition,
      destroy: destroy,
      getRootElement: function () {
        return rootEl;
      },
      getButtons: function () {
        return Object.assign({}, buttons);
      },
    };
  }

  return {
    installKeyboardIsolation: installKeyboardIsolation,
    isInsideModUI: isInsideModUI,
    ensureBaseStyles: ensureBaseStyles,
    createHudToolbar: createHudToolbar,
  };
});
