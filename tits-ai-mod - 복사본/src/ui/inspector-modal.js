(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("../core/risu-prompt-engine.js"),
      require("./hud-toolbar.js")
    );
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.InspectorModal = factory(
      root.TiTSAI.RisuPromptEngine,
      root.TiTSAI.HudToolbar
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (RisuPromptEngine, HudToolbar) {
  "use strict";

  function getDoc(doc) {
    if (doc) return doc;
    if (typeof document !== "undefined") return document;
    return null;
  }

  function installIsolation(el) {
    if (HudToolbar && typeof HudToolbar.installKeyboardIsolation === "function") {
      return HudToolbar.installKeyboardIsolation(el);
    }
    return function () {};
  }

  function cloneMessages(msgs) {
    if (!Array.isArray(msgs)) return [];
    return msgs.map(function (m) {
      return m && typeof m === "object"
        ? Object.assign({}, m)
        : { role: "user", content: String(m || "") };
    });
  }

  function estimateTokens(text) {
    if (RisuPromptEngine && typeof RisuPromptEngine.estimateTokens === "function") {
      return RisuPromptEngine.estimateTokens(text);
    }
    return Math.ceil(String(text || "").length / 4);
  }

  function roleColors(role) {
    var r = String(role || "system").toLowerCase();
    if (r === "user") {
      return { border: "#6ec3ff", bg: "rgba(38, 72, 110, 0.35)", label: "#8cd2ff" };
    }
    if (r === "assistant" || r === "bot") {
      return { border: "#e7c97f", bg: "rgba(92, 76, 38, 0.32)", label: "#ffe29c" };
    }
    return { border: "#b87cff", bg: "rgba(61, 44, 88, 0.38)", label: "#d2adff" };
  }

  function renderInspectorView(container, initialPayload, opts) {
    var options = opts && typeof opts === "object" ? opts : {};
    var doc = getDoc(options.document);
    if (!doc || !container) return null;

    var payload = initialPayload && typeof initialPayload === "object" ? initialPayload : {};
    var workingMessages = cloneMessages(payload.messages || []);
    var trace = Array.isArray(payload.trace) ? payload.trace : [];
    var warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
    var lastResponse = payload.lastResponse !== undefined ? payload.lastResponse : null;
    var showRawJson = Boolean(options.showRawJson);
    var statusText = "";

    function computeSystemOrderWarnings(msgs) {
      var list = [];
      var firstNonSys = -1;
      for (var i = 0; i < msgs.length; i++) {
        var r = String(msgs[i].role || "system").toLowerCase();
        if (r !== "system") {
          if (firstNonSys === -1) firstNonSys = i;
        } else if (firstNonSys !== -1) {
          list.push({
            code: "SYSTEM_AFTER_NON_SYSTEM",
            index: i,
            message: "System message at index " + i + " follows a non-system message.",
          });
        }
      }
      return list;
    }

    function render() {
      while (container.firstChild) {
        container.removeChild(container.firstChild);
      }

      var liveWarnings = warnings.length > 0 ? warnings : computeSystemOrderWarnings(workingMessages);
      var totalTok = 0;
      for (var i = 0; i < workingMessages.length; i++) {
        var tr = trace[i];
        totalTok += tr && typeof tr.tokens === "number" ? tr.tokens : estimateTokens(workingMessages[i].content);
      }

      // Top Toolbar
      var bar = doc.createElement("div");
      bar.style.display = "flex";
      bar.style.flexWrap = "wrap";
      bar.style.alignItems = "center";
      bar.style.gap = "8px";
      bar.style.marginBottom = "10px";

      var tokBadge = doc.createElement("span");
      tokBadge.className = "titsai-badge titsai-badge-purple";
      tokBadge.setAttribute("data-tits-inspector-tokens", "true");
      tokBadge.textContent =
        "Messages: " + workingMessages.length + " | Est. Tokens: " + totalTok;
      bar.appendChild(tokBadge);

      if (liveWarnings.length > 0) {
        var warnBadge = doc.createElement("span");
        warnBadge.className = "titsai-badge titsai-badge-warn";
        warnBadge.setAttribute("data-tits-inspector-warnings", "true");
        warnBadge.textContent =
          "⚠ System Order Warning (" + liveWarnings.length + ")";
        warnBadge.title = liveWarnings
          .map(function (w) {
            return w.message || w.code;
          })
          .join("\n");
        bar.appendChild(warnBadge);
      }

      var rawToggleBtn = doc.createElement("button");
      rawToggleBtn.type = "button";
      rawToggleBtn.className = "titsai-btn-secondary";
      rawToggleBtn.setAttribute("data-tits-ai-mod", "true");
      rawToggleBtn.setAttribute("data-tits-inspector-raw-toggle", "true");
      rawToggleBtn.textContent = showRawJson ? "Hide Raw JSON" : "View Raw JSON";
      rawToggleBtn.addEventListener("click", function () {
        showRawJson = !showRawJson;
        render();
      });
      bar.appendChild(rawToggleBtn);

      var copyBtn = doc.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "titsai-btn-secondary";
      copyBtn.setAttribute("data-tits-ai-mod", "true");
      copyBtn.setAttribute("data-tits-inspector-copy", "true");
      copyBtn.textContent = "Copy JSON";
      copyBtn.addEventListener("click", function () {
        var rawObj = {
          messages: workingMessages,
          trace: trace,
          warnings: liveWarnings,
          lastResponse: lastResponse,
        };
        var jsonStr = JSON.stringify(rawObj, null, 2);
        var nav = typeof navigator !== "undefined" ? navigator : null;
        if (nav && nav.clipboard && typeof nav.clipboard.writeText === "function") {
          Promise.resolve(nav.clipboard.writeText(jsonStr)).catch(function () {});
        }
        statusText = "Copied JSON (" + jsonStr.length + " chars)";
        if (typeof options.onCopyJson === "function") {
          options.onCopyJson(jsonStr);
        }
        render();
      });
      bar.appendChild(copyBtn);

      var resetBtn = doc.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "titsai-btn-secondary";
      resetBtn.setAttribute("data-tits-ai-mod", "true");
      resetBtn.textContent = "Reset Edits";
      resetBtn.addEventListener("click", function () {
        workingMessages = cloneMessages(payload.messages || []);
        statusText = "Temporary edits reset.";
        render();
      });
      bar.appendChild(resetBtn);

      var resendBtn = doc.createElement("button");
      resendBtn.type = "button";
      resendBtn.className = "titsai-btn-primary";
      resendBtn.setAttribute("data-tits-ai-mod", "true");
      resendBtn.setAttribute("data-tits-inspector-resend", "true");
      resendBtn.style.marginLeft = "auto";
      resendBtn.textContent = "One-Shot Resend (Preset Unchanged)";
      resendBtn.addEventListener("click", function () {
        statusText = "Resending temporary messages...";
        if (typeof options.onResend === "function") {
          options.onResend(cloneMessages(workingMessages));
        }
        render();
      });
      bar.appendChild(resendBtn);

      container.appendChild(bar);

      if (statusText) {
        var statusLine = doc.createElement("div");
        statusLine.style.fontSize = "12px";
        statusLine.style.color = "#9ff0b8";
        statusLine.style.marginBottom = "8px";
        statusLine.textContent = statusText;
        container.appendChild(statusLine);
      }

      if (liveWarnings.length > 0) {
        var warnBox = doc.createElement("div");
        warnBox.style.padding = "6px 10px";
        warnBox.style.marginBottom = "8px";
        warnBox.style.background = "rgba(143, 95, 30, 0.32)";
        warnBox.style.border = "1px solid #e6a23c";
        warnBox.style.borderRadius = "5px";
        warnBox.style.fontSize = "12px";
        warnBox.style.color = "#ffe7b8";
        warnBox.textContent = liveWarnings
          .map(function (w) {
            return w.message || w.code;
          })
          .join(" | ");
        container.appendChild(warnBox);
      }

      if (showRawJson) {
        var pre = doc.createElement("textarea");
        pre.readOnly = true;
        pre.rows = 12;
        pre.setAttribute("data-tits-ai-mod", "true");
        pre.setAttribute("data-tits-inspector-raw-json", "true");
        pre.style.width = "100%";
        pre.style.fontFamily = "monospace";
        pre.style.fontSize = "11px";
        pre.style.marginBottom = "10px";
        pre.value = JSON.stringify(
          {
            messages: workingMessages,
            trace: trace,
            warnings: liveWarnings,
            lastResponse: lastResponse,
          },
          null,
          2
        );
        container.appendChild(pre);
      }

      // Per-message cards with temporary inline edit
      for (var mIdx = 0; mIdx < workingMessages.length; mIdx++) {
        (function (idx) {
          var msg = workingMessages[idx];
          var trInfo = trace[idx] || {};
          var palette = roleColors(msg.role);
          var tokCount =
            typeof trInfo.tokens === "number" ? trInfo.tokens : estimateTokens(msg.content);

          var card = doc.createElement("div");
          card.setAttribute("data-tits-inspector-msg", String(idx));
          card.setAttribute("data-tits-inspector-role", String(msg.role || "system"));
          card.style.marginBottom = "8px";
          card.style.padding = "8px";
          card.style.background = palette.bg;
          card.style.border = "1px solid #3D5174";
          card.style.borderLeft = "4px solid " + palette.border;
          card.style.borderRadius = "6px";

          var metaRow = doc.createElement("div");
          metaRow.style.display = "flex";
          metaRow.style.flexWrap = "wrap";
          metaRow.style.alignItems = "center";
          metaRow.style.gap = "6px";
          metaRow.style.marginBottom = "6px";
          metaRow.style.fontSize = "11px";

          var idxSpan = doc.createElement("strong");
          idxSpan.style.color = palette.label;
          idxSpan.textContent = "#" + idx;
          metaRow.appendChild(idxSpan);

          var roleSel = doc.createElement("select");
          roleSel.setAttribute("data-tits-ai-mod", "true");
          roleSel.setAttribute("data-tits-inspector-role-select", String(idx));
          ["system", "user", "assistant"].forEach(function (r) {
            var opt = doc.createElement("option");
            opt.value = r;
            opt.textContent = r;
            if (String(msg.role).toLowerCase() === r) opt.selected = true;
            roleSel.appendChild(opt);
          });
          roleSel.addEventListener("change", function () {
            workingMessages[idx].role = roleSel.value;
            render();
          });
          metaRow.appendChild(roleSel);

          var srcBadge = doc.createElement("span");
          srcBadge.className = "titsai-badge";
          srcBadge.setAttribute("data-tits-inspector-source", "true");
          srcBadge.textContent =
            "source: " +
            (trInfo.sourceTag || "custom") +
            (trInfo.blockName ? " (" + trInfo.blockName + ")" : "");
          metaRow.appendChild(srcBadge);

          var msgTokBadge = doc.createElement("span");
          msgTokBadge.className = "titsai-badge";
          msgTokBadge.textContent = tokCount + " tok";
          metaRow.appendChild(msgTokBadge);

          if (trInfo.cachePoint || msg.cache) {
            var cacheBadge = doc.createElement("span");
            cacheBadge.className = "titsai-badge titsai-badge-purple";
            cacheBadge.textContent = "cache: " + (trInfo.cachePoint || "point");
            metaRow.appendChild(cacheBadge);
          }

          var removeBtn = doc.createElement("button");
          removeBtn.type = "button";
          removeBtn.className = "titsai-btn-danger";
          removeBtn.setAttribute("data-tits-ai-mod", "true");
          removeBtn.style.marginLeft = "auto";
          removeBtn.style.fontSize = "11px";
          removeBtn.style.padding = "1px 6px";
          removeBtn.textContent = "Remove";
          removeBtn.addEventListener("click", function () {
            workingMessages.splice(idx, 1);
            render();
          });
          metaRow.appendChild(removeBtn);

          var contentArea = doc.createElement("textarea");
          contentArea.setAttribute("data-tits-ai-mod", "true");
          contentArea.setAttribute("data-tits-inspector-msg-input", String(idx));
          contentArea.rows = Math.min(8, Math.max(2, String(msg.content || "").split("\n").length));
          contentArea.style.width = "100%";
          contentArea.style.fontSize = "12px";
          contentArea.value = String(msg.content || "");
          contentArea.addEventListener("input", function () {
            workingMessages[idx].content = contentArea.value;
          });

          card.appendChild(metaRow);
          card.appendChild(contentArea);
          container.appendChild(card);
        })(mIdx);
      }

      var addMsgBtn = doc.createElement("button");
      addMsgBtn.type = "button";
      addMsgBtn.className = "titsai-btn-secondary";
      addMsgBtn.setAttribute("data-tits-ai-mod", "true");
      addMsgBtn.textContent = "+ Add Temporary Message";
      addMsgBtn.addEventListener("click", function () {
        workingMessages.push({ role: "user", content: "" });
        render();
      });
      container.appendChild(addMsgBtn);
    }

    render();

    return {
      render: render,
      getWorkingMessages: function () {
        return cloneMessages(workingMessages);
      },
      setPayload: function (nextPayload) {
        payload = nextPayload && typeof nextPayload === "object" ? nextPayload : {};
        workingMessages = cloneMessages(payload.messages || []);
        trace = Array.isArray(payload.trace) ? payload.trace : [];
        warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
        lastResponse = payload.lastResponse !== undefined ? payload.lastResponse : null;
        render();
      },
    };
  }

  function createInspectorModal(opts) {
    var cfg = opts && typeof opts === "object" ? opts : {};
    var doc = getDoc(cfg.document);

    var backdropEl = null;
    var contentEl = null;
    var viewApi = null;
    var removeIsolation = null;
    var visible = false;

    function getHost() {
      return cfg.hostElement || (doc && (doc.body || doc.documentElement)) || null;
    }

    function open(payload, openOpts) {
      if (!doc) return null;
      close();
      if (HudToolbar && typeof HudToolbar.ensureBaseStyles === "function") {
        HudToolbar.ensureBaseStyles(doc);
      }

      backdropEl = doc.createElement("div");
      backdropEl.className = "titsai-modal-backdrop";
      backdropEl.setAttribute("data-tits-ai-mod", "true");
      backdropEl.setAttribute("data-tits-modal", "request-inspector");

      var modal = doc.createElement("div");
      modal.className = "titsai-modal";
      modal.setAttribute("data-tits-ai-mod", "true");
      modal.style.width = "min(860px, 95vw)";
      modal.style.height = "min(85vh, 760px)";

      var hdr = doc.createElement("div");
      hdr.className = "titsai-panel-hdr";
      var title = doc.createElement("span");
      title.textContent = "🔍 Request Inspector (Transparent Prompt & Trace)";
      var closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "titsai-btn-secondary";
      closeBtn.setAttribute("data-tits-ai-mod", "true");
      closeBtn.textContent = "✕";
      closeBtn.addEventListener("click", close);
      hdr.appendChild(title);
      hdr.appendChild(closeBtn);

      contentEl = doc.createElement("div");
      contentEl.style.padding = "12px";
      contentEl.style.overflowY = "auto";
      contentEl.style.flex = "1";

      modal.appendChild(hdr);
      modal.appendChild(contentEl);
      backdropEl.appendChild(modal);

      removeIsolation = installIsolation(backdropEl);

      var host = getHost();
      if (host && typeof host.appendChild === "function") {
        host.appendChild(backdropEl);
      }

      var mergedOpts = Object.assign({}, cfg, openOpts || {}, {
        document: doc,
        onResend: function (editedMessages) {
          if (openOpts && typeof openOpts.onResend === "function") {
            return openOpts.onResend(editedMessages);
          }
          if (typeof cfg.onResend === "function") {
            return cfg.onResend(editedMessages);
          }
        },
      });

      viewApi = renderInspectorView(contentEl, payload, mergedOpts);
      visible = true;
      return backdropEl;
    }

    function close() {
      visible = false;
      if (removeIsolation) {
        removeIsolation();
        removeIsolation = null;
      }
      if (
        backdropEl &&
        backdropEl.parentNode &&
        typeof backdropEl.parentNode.removeChild === "function"
      ) {
        backdropEl.parentNode.removeChild(backdropEl);
      }
      backdropEl = null;
      contentEl = null;
      viewApi = null;
      if (typeof cfg.onClose === "function") {
        cfg.onClose();
      }
    }

    return {
      open: open,
      close: close,
      isVisible: function () {
        return visible;
      },
      getWorkingMessages: function () {
        return viewApi ? viewApi.getWorkingMessages() : [];
      },
      getRootElement: function () {
        return backdropEl;
      },
    };
  }

  return {
    renderInspectorView: renderInspectorView,
    createInspectorModal: createInspectorModal,
  };
});
