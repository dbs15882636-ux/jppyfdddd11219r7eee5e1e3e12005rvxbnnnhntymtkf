(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.UIAdapter = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /**
   * CoC2's debouncedRender runs Parser.parse(ui.state.preText) on every render.
   * Escape [ and ] as &#91; and &#93; so AI prose never triggers CoC2 parser tags.
   */
  function escapeForCoC2Parser(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\[/g, "&#91;")
      .replace(/\]/g, "&#93;");
  }

  function formatProseHtml(text) {
    const paragraphs = String(text || "")
      .trim()
      .split(/\n{2,}/)
      .map((p) => escapeForCoC2Parser(p.trim()).replace(/\n/g, "<br/>"))
      .filter(Boolean);
    return paragraphs.map((p) => `<p>${p}</p>`).join("");
  }

  class UIAdapter {
    constructor(win) {
      this.win = win || window;
      this._savedSnapshot = null;
      this._capturedVanillaText = "";
      this._inDialogueView = false;
    }

    getCapturedVanillaText() {
      return this._inDialogueView ? this._capturedVanillaText : "";
    }

    get ui() {
      return this.win && this.win.ui ? this.win.ui : null;
    }

    isReady() {
      return Boolean(this.ui && this.ui.state && typeof this.ui.render === "function");
    }

    isInDialogueView() {
      return this._inDialogueView;
    }

    /**
     * Pure ui.state + DOM check (zero React 16 private fiber pointers).
     */
    isBlockingOverlayOpen() {
      const ui = this.ui;
      if (!ui || !ui.state) return true;
      const st = ui.state;

      const stateModalFlags = [
        "showInventory",
        "showShop",
        "showStorage",
        "showKeyItems",
        "showAlchemy",
        "showGallery",
        "showFullMap",
        "menuLoad",
      ];
      if (stateModalFlags.some((k) => Boolean(st[k]))) return true;

      // Native text/slider/dropdown input active in CoC2 scene (check actual visible DOM input inside #root)
      const doc = this.win.document;
      if (doc) {
        const rootEl = doc.getElementById("root");
        if (rootEl) {
          const nativeInput = rootEl.querySelector(
            "input:not([type='hidden']):not([type='button']):not([type='submit']), textarea"
          );
          if (nativeInput && nativeInput.offsetParent !== null) {
            return true;
          }
        }

        // Check DOM for top-bar React modals (Data/Save, Options, Codex, Main Menu)
        const modalSelectors = [
          ".modal-overlay",
          ".menu-overlay",
          ".save-load-modal",
          ".options-modal",
          "[role='dialog']:not([data-coc2-ai-mod])",
        ];
        for (const sel of modalSelectors) {
          const el = doc.querySelector(sel);
          if (el && el.offsetParent !== null) return true;
        }
      }
      return false;
    }

    /**
     * Captures exact ui.state snapshot before entering AI dialogue view.
     * Return restores this snapshot directly via ui.render() — NEVER re-calling mainGameMenu().
     */
    captureAndEnterDialogue(participants) {
      if (!this.isReady()) return false;
      if (!this._inDialogueView) {
        const st = this.ui.state;
        this._savedSnapshot = {
          preText: st.preText,
          buttons: Array.isArray(st.buttons) ? st.buttons.map((b) => (b ? { ...b } : b)) : [],
          image: Array.isArray(st.image) ? [...st.image] : st.image,
          rightHeader: st.rightHeader,
          saveEnable: st.saveEnable,
          canOptions: st.canOptions,
          showMap: st.showMap,
          author: st.author,
        };
        this._capturedVanillaText = String(st.postText || st.preText || "");
        this._inDialogueView = true;

        const names = (participants || []).map((p) => p.displayName || p.charId).join(", ");
        const divider = `<hr style="border:0;border-top:1px dashed rgba(212,175,55,0.45);margin:14px 0;"/><p style="color:#d4af37;font-size:0.9em;letter-spacing:0.04em;"><strong>&#91;AI Dialogue Started — ${escapeForCoC2Parser(names)}&#93;</strong></p>`;
        this.ui.state.preText = `${this.ui.state.preText || ""}${divider}`;
        this.ui.render();
      }
      return true;
    }

    appendTurn({ speaker, text, isPlayer = false, isSystem = false }) {
      if (!this.isReady()) return;
      const safeSpeaker = escapeForCoC2Parser(
        speaker || (isSystem ? "⚙ System" : isPlayer ? "You" : "NPC")
      );
      const color = isSystem ? "#d8b4ff" : isPlayer ? "#7cc7ff" : "#f0d28c";
      const border = isSystem
        ? "rgba(210,145,255,0.55)"
        : isPlayer
          ? "rgba(124,199,255,0.35)"
          : "rgba(240,210,140,0.35)";
      const bg = isSystem ? "rgba(62,34,92,0.22)" : "rgba(0,0,0,0.18)";
      const block =
        `<div style="margin:10px 0;padding:8px 12px;border-left:3px ${isSystem ? "dashed" : "solid"} ${border};background:${bg};border-radius:4px;">` +
        `<div style="color:${color};font-weight:bold;font-size:0.92em;margin-bottom:4px;">${safeSpeaker}</div>` +
        `${formatProseHtml(text)}` +
        `</div>`;

      if (typeof this.ui.dontResetScroll === "function") {
        try {
          this.ui.dontResetScroll();
        } catch {
          // ignore
        }
      }
      this.ui.state.preText = `${this.ui.state.preText || ""}${block}`;
      this.ui.render();

      // Scroll main text pane to bottom smoothly
      setTimeout(() => {
        const doc = this.win.document;
        if (!doc) return;
        const scroller =
          doc.querySelector("#maintext") ||
          doc.querySelector(".main-text") ||
          doc.querySelector(".text-pane");
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
      }, 30);
    }

    appendSystemNotice(text) {
      if (!this.isReady()) return;
      const block = `<p style="color:#a8b3c2;font-style:italic;font-size:0.9em;">&#91;AI Mod&#93; ${escapeForCoC2Parser(text)}</p>`;
      this.ui.state.preText = `${this.ui.state.preText || ""}${block}`;
      this.ui.render();
    }

    restoreSnapshot() {
      if (!this.isReady() || !this._savedSnapshot) {
        this._inDialogueView = false;
        this._savedSnapshot = null;
        return false;
      }
      const snap = this._savedSnapshot;
      const st = this.ui.state;
      st.preText = snap.preText;
      st.buttons = snap.buttons;
      st.image = snap.image;
      st.rightHeader = snap.rightHeader;
      st.saveEnable = snap.saveEnable;
      st.canOptions = snap.canOptions;
      st.showMap = snap.showMap;
      st.author = snap.author;

      this._savedSnapshot = null;
      this._capturedVanillaText = "";
      this._inDialogueView = false;
      this.ui.render();
      return true;
    }

    resetOnLoad() {
      this._savedSnapshot = null;
      this._capturedVanillaText = "";
      this._inDialogueView = false;
    }
  }

  return { UIAdapter, escapeForCoC2Parser };
});
