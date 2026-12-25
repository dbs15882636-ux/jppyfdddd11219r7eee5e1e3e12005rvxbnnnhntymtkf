(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.UIAdapter = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // TiTS Kl.gO mainElement enum values where main-text area is active
  var MAIN_TEXT_COMPATIBLE_ELEMENTS = {
    1: true, // MAIN_TEXT
    5: true, // MASTURBATION
    6: true, // REST
    MAIN_TEXT: true,
    MASTURBATION: true,
    REST: true,
  };

  function getWin(win) {
    if (win && typeof win === "object") return win;
    if (typeof window !== "undefined") return window;
    return globalThis;
  }

  function cloneButtons(buttons) {
    if (!Array.isArray(buttons)) return [];
    return buttons.map(function (b) {
      return b && typeof b === "object" ? Object.assign({}, b) : b;
    });
  }

  function cloneBusts(busts) {
    if (Array.isArray(busts)) return busts.slice();
    return busts;
  }

  /**
   * TiTS's ui.debouncedRender / TT.outputParsed calls parser.parse(preText).
   * Escape HTML special chars AND [ -> &#91;, ] -> &#93; so parser tags never fire.
   */
  function escapeForTiTSParser(text) {
    return String(text === undefined || text === null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\[/g, "&#91;")
      .replace(/\]/g, "&#93;");
  }

  function escapeAttr(val) {
    return escapeForTiTSParser(val).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /**
   * Converts prose into single-line HTML (newlines -> <br/>, zero raw \n or \r).
   * TT.outputParsed converts raw \n into <br>, so raw newlines between tags break layout.
   */
  function formatSingleLineProse(text) {
    var normalized = String(text === undefined || text === null ? "" : text)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .trim();
    if (!normalized) return "";
    var paragraphs = normalized.split(/\n{2,}/);
    var htmlParts = [];
    for (var i = 0; i < paragraphs.length; i++) {
      var p = paragraphs[i].trim();
      if (!p) continue;
      var escaped = escapeForTiTSParser(p).replace(/\n/g, "<br/>");
      htmlParts.push('<p style="margin:4px 0;">' + escaped + "</p>");
    }
    return htmlParts.join("");
  }

  function createUIAdapter(defaultWin) {
    var savedSnapshot = null;
    var inDialogueView = false;
    var activeContext = {
      primaryCharId: null,
      participants: [],
      bustId: "",
      speakerName: "",
    };
    var currentHandlers = {};
    var boundDocs = typeof WeakSet !== "undefined" ? new WeakSet() : null;

    function resolveWin(win) {
      return getWin(win || defaultWin);
    }

    function ensureDelegatedListeners(w) {
      var doc = w && w.document;
      if (!doc || typeof doc.addEventListener !== "function") return;
      if (boundDocs) {
        if (boundDocs.has(doc)) return;
        boundDocs.add(doc);
      } else if (doc.__titsAiTurnListenerBound) {
        return;
      } else {
        doc.__titsAiTurnListenerBound = true;
      }

      doc.addEventListener("click", function (ev) {
        var target = ev && ev.target;
        if (!target) return;
        var btn =
          typeof target.closest === "function"
            ? target.closest("[data-tits-turn-action]")
            : target.getAttribute && target.getAttribute("data-tits-turn-action")
              ? target
              : null;
        if (!btn) return;
        var action = btn.getAttribute("data-tits-turn-action");
        var turnId = btn.getAttribute("data-tits-turn-id") || "";
        if (!action || !turnId) return;

        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();

        if (action === "edit" && typeof currentHandlers.onEdit === "function") {
          currentHandlers.onEdit(turnId);
        } else if (action === "regenerate" && typeof currentHandlers.onRegenerate === "function") {
          currentHandlers.onRegenerate(turnId);
        } else if (action === "delete" && typeof currentHandlers.onDelete === "function") {
          currentHandlers.onDelete(turnId);
        }
      });
    }

    function isBlockingScreen(win) {
      var w = resolveWin(win);
      var ui = w && w.ui;
      if (!ui || !ui.state) return true;
      var st = ui.state;

      if (typeof ui.isModalVisible === "function") {
        try {
          if (ui.isModalVisible()) return true;
        } catch (_err) {}
      }

      if (st.modalType !== undefined && st.modalType !== null && st.modalType !== 0) {
        return true;
      }

      if (st.mainElement !== undefined && st.mainElement !== null) {
        if (!MAIN_TEXT_COMPATIBLE_ELEMENTS[st.mainElement]) {
          return true;
        }
      }

      var doc = w.document;
      if (doc && typeof doc.querySelector === "function") {
        var appEl = doc.getElementById ? doc.getElementById("app") : null;
        if (appEl && typeof appEl.querySelector === "function") {
          var nativeInput = appEl.querySelector(
            "input:not([type='hidden']):not([type='button']):not([type='submit']):not([data-tits-ai-mod]), textarea:not([data-tits-ai-mod])"
          );
          if (nativeInput && nativeInput.offsetParent !== null) {
            return true;
          }
        }
        var extModal = doc.querySelector("[role='dialog']:not([data-tits-ai-mod])");
        if (extModal && extModal.offsetParent !== null) {
          return true;
        }
      }

      return false;
    }

    function applySpeakerPresentation(bustId, speakerName, w) {
      if (bustId && typeof w.showBust === "function") {
        try {
          w.showBust(bustId);
        } catch (_err) {}
      } else if (!bustId && typeof w.clearBust === "function") {
        try {
          w.clearBust();
        } catch (_err) {}
      }
      if (speakerName !== undefined && speakerName !== null && typeof w.showName === "function") {
        try {
          w.showName(String(speakerName));
        } catch (_err) {}
      }
    }

    function enterDialogue(params, win) {
      var p = params && typeof params === "object" ? params : {};
      var w = resolveWin(win);
      var ui = w && w.ui;
      if (!ui || !ui.state) return false;

      if (!inDialogueView) {
        var st = ui.state;
        var gs = w.game && w.game.gamestate ? w.game.gamestate : null;
        savedSnapshot = {
          preText: st.preText,
          postText: st.postText,
          previousText: st.previousText,
          buttons: cloneButtons(st.buttons),
          busts: cloneBusts(st.busts),
          nameShown: st.nameShown,
          author: st.author,
          mainElement: st.mainElement,
          savedBlockSaving: st.savedBlockSaving,
          inSceneBlockSaving: gs ? gs.inSceneBlockSaving : undefined,
        };
        inDialogueView = true;
      }

      activeContext = {
        primaryCharId: p.primaryCharId || null,
        participants: Array.isArray(p.participants) ? p.participants.slice() : [],
        bustId: p.bustId !== undefined ? String(p.bustId || "") : activeContext.bustId,
        speakerName:
          p.speakerName !== undefined ? String(p.speakerName || "") : activeContext.speakerName,
      };

      if (typeof w.clearMenu === "function") {
        w.clearMenu();
      } else if (Array.isArray(ui.state.buttons)) {
        ui.state.buttons = [];
      }

      if (typeof w.clearOutput === "function") {
        w.clearOutput();
      } else {
        ui.state.preText = "";
        if (typeof ui.render === "function") ui.render();
      }

      applySpeakerPresentation(activeContext.bustId, activeContext.speakerName, w);
      ensureDelegatedListeners(w);
      return true;
    }

    function buildTurnHtml(turn, index) {
      if (!turn || typeof turn !== "object") return "";
      var tid = String(turn.turnId || turn.id || "turn_" + index);
      var role = String(turn.role || (turn.isPlayer ? "user" : turn.isSystem ? "system" : "assistant")).toLowerCase();
      var isUser = role === "user";
      var isSystem = role === "system";
      var speakerLabel = turn.name || turn.speaker || (isUser ? "You" : isSystem ? "System" : "NPC");
      var prose = turn.content !== undefined ? turn.content : turn.text || "";

      var accent = isSystem ? "#b87cff" : isUser ? "#6ec3ff" : "#e7c97f";
      var border = isSystem
        ? "rgba(184,124,255,0.5)"
        : isUser
          ? "rgba(110,195,255,0.4)"
          : "rgba(231,201,127,0.4)";
      var bg = isSystem ? "rgba(61,81,116,0.28)" : "rgba(44,54,73,0.45)";

      var safeTid = escapeAttr(tid);
      var safeSpeaker = escapeForTiTSParser(speakerLabel);
      var proseHtml = formatSingleLineProse(prose);

      var btnStyle =
        "background:#2C3649;color:#d6e0f0;border:1px solid #3D5174;border-radius:3px;" +
        "padding:1px 6px;margin-left:4px;font-size:11px;cursor:pointer;";

      var controlsHtml =
        '<span data-tits-ai-mod="true" style="float:right;">' +
        '<button type="button" data-tits-ai-mod="true" data-tits-turn-action="edit" data-tits-turn-id="' +
        safeTid +
        '" style="' +
        btnStyle +
        '">Edit</button>' +
        '<button type="button" data-tits-ai-mod="true" data-tits-turn-action="regenerate" data-tits-turn-id="' +
        safeTid +
        '" style="' +
        btnStyle +
        '">Regenerate</button>' +
        '<button type="button" data-tits-ai-mod="true" data-tits-turn-action="delete" data-tits-turn-id="' +
        safeTid +
        '" style="' +
        btnStyle +
        '">Delete</button>' +
        "</span>";

      return (
        '<div data-tits-ai-turn="' +
        safeTid +
        '" style="margin:8px 0;padding:8px 12px;border-left:3px solid ' +
        border +
        ";background:" +
        bg +
        ';border-radius:4px;">' +
        '<div style="color:' +
        accent +
        ';font-weight:bold;font-size:0.92em;margin-bottom:4px;">' +
        safeSpeaker +
        controlsHtml +
        "</div>" +
        '<div style="clear:both;">' +
        proseHtml +
        "</div>" +
        "</div>"
      );
    }

    function renderActiveDialogue(turns, handlers, win) {
      var w = resolveWin(win);
      var ui = w && w.ui;
      if (!ui || !ui.state) return "";

      currentHandlers = handlers && typeof handlers === "object" ? handlers : {};
      ensureDelegatedListeners(w);

      if (typeof w.clearOutput === "function") {
        w.clearOutput();
      } else {
        ui.state.preText = "";
      }

      var headerSpeaker = escapeForTiTSParser(
        (handlers && handlers.speakerName) || activeContext.speakerName || "AI Dialogue"
      );
      var headerHtml =
        '<div data-tits-ai-header="true" style="margin:4px 0 10px 0;padding:6px 10px;' +
        'border-bottom:1px solid #8D31B0;color:#d6e0f0;font-size:0.9em;">' +
        "<strong>&#91;AI Mode: " +
        headerSpeaker +
        "&#93;</strong></div>";

      var turnList = Array.isArray(turns) ? turns : [];
      var bodyParts = [headerHtml];
      for (var i = 0; i < turnList.length; i++) {
        var block = buildTurnHtml(turnList[i], i);
        if (block) bodyParts.push(block);
      }
      if (turnList.length === 0) {
        bodyParts.push(
          '<div style="color:#9eb0cc;font-style:italic;padding:8px 4px;">' +
            "Conversation ready. Type a message below or click NPC First." +
            "</div>"
        );
      }

      // Single-line output strictly free of raw \n or \r characters
      var singleLineHtml = bodyParts.join("").replace(/[\r\n]+/g, "");

      if (typeof w.output === "function") {
        w.output(singleLineHtml);
      } else {
        ui.state.preText = String(ui.state.preText || "") + singleLineHtml;
        if (typeof ui.render === "function") ui.render();
      }

      if (handlers && (handlers.bustId !== undefined || handlers.speakerName !== undefined)) {
        applySpeakerPresentation(
          handlers.bustId !== undefined ? handlers.bustId : activeContext.bustId,
          handlers.speakerName !== undefined ? handlers.speakerName : activeContext.speakerName,
          w
        );
      }

      return singleLineHtml;
    }

    function returnToVanilla(win) {
      var w = resolveWin(win);
      var ui = w && w.ui;
      if (!ui || !ui.state || !savedSnapshot) {
        inDialogueView = false;
        savedSnapshot = null;
        return false;
      }

      var snap = savedSnapshot;
      var st = ui.state;
      st.preText = snap.preText;
      st.postText = snap.postText;
      st.previousText = snap.previousText;
      st.buttons = cloneButtons(snap.buttons);
      st.busts = cloneBusts(snap.busts);
      st.nameShown = snap.nameShown;
      st.author = snap.author;
      st.mainElement = snap.mainElement;
      st.savedBlockSaving = snap.savedBlockSaving;

      var gs = w.game && w.game.gamestate ? w.game.gamestate : null;
      if (gs && snap.inSceneBlockSaving !== undefined) {
        gs.inSceneBlockSaving = snap.inSceneBlockSaving;
      }

      savedSnapshot = null;
      inDialogueView = false;

      if (typeof ui.render === "function") {
        ui.render();
      }
      return true;
    }

    function finishToVanilla(minutes, win) {
      var w = resolveWin(win);
      var mins = Number(minutes);
      savedSnapshot = null;
      inDialogueView = false;

      if (Number.isFinite(mins) && mins > 0 && typeof w.processTime === "function") {
        w.processTime(mins);
      }
      if (typeof w.mainGameMenu === "function") {
        w.mainGameMenu();
      }
      return true;
    }

    function reset() {
      savedSnapshot = null;
      inDialogueView = false;
      currentHandlers = {};
      activeContext = {
        primaryCharId: null,
        participants: [],
        bustId: "",
        speakerName: "",
      };
    }

    return {
      isBlockingScreen: isBlockingScreen,
      enterDialogue: enterDialogue,
      escapeForTiTSParser: escapeForTiTSParser,
      renderActiveDialogue: renderActiveDialogue,
      returnToVanilla: returnToVanilla,
      finishToVanilla: finishToVanilla,
      reset: reset,
      isInDialogueView: function () {
        return inDialogueView;
      },
      getCapturedSnapshot: function () {
        return savedSnapshot ? Object.assign({}, savedSnapshot) : null;
      },
      getActiveContext: function () {
        return Object.assign({}, activeContext);
      },
    };
  }

  var defaultInstance = createUIAdapter();

  return {
    createUIAdapter: createUIAdapter,
    escapeForTiTSParser: escapeForTiTSParser,
    formatSingleLineProse: formatSingleLineProse,
    isBlockingScreen: defaultInstance.isBlockingScreen,
    enterDialogue: defaultInstance.enterDialogue,
    renderActiveDialogue: defaultInstance.renderActiveDialogue,
    returnToVanilla: defaultInstance.returnToVanilla,
    finishToVanilla: defaultInstance.finishToVanilla,
    reset: defaultInstance.reset,
    isInDialogueView: defaultInstance.isInDialogueView,
    getCapturedSnapshot: defaultInstance.getCapturedSnapshot,
    getActiveContext: defaultInstance.getActiveContext,
  };
});
