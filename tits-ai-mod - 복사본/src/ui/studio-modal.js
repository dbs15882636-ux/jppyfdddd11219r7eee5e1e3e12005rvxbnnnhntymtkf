(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("../core/risu-prompt-engine.js"),
      require("../core/hypav3-engine.js"),
      require("../core/local-retrieval.js"),
      require("../core/profile-compiler.js"),
      require("../core/extension-registry.js"),
      require("../adapter/state-reader.js"),
      require("./hud-toolbar.js"),
      require("./inspector-modal.js")
    );
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.StudioModal = factory(
      root.TiTSAI.RisuPromptEngine,
      root.TiTSAI.HypaV3Engine,
      root.TiTSAI.LocalRetrieval,
      root.TiTSAI.ProfileCompiler,
      root.TiTSAI.ExtensionRegistry,
      root.TiTSAI.StateReader,
      root.TiTSAI.HudToolbar,
      root.TiTSAI.InspectorModal
    );
  }
})(
  typeof globalThis !== "undefined" ? globalThis : this,
  function (
    RisuPromptEngine,
    HypaV3Engine,
    LocalRetrieval,
    ProfileCompiler,
    ExtensionRegistry,
    StateReader,
    HudToolbar,
    InspectorModal
  ) {
    "use strict";

    var BLOCK_TYPES = [
      "plain",
      "jailbreak",
      "cot",
      "chatML",
      "persona",
      "description",
      "lorebook",
      "memory",
      "authornote",
      "chat",
      "postEverything",
      "cache",
    ];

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

    function deepClone(obj) {
      if (obj === null || typeof obj !== "object") return obj;
      if (Array.isArray(obj)) return obj.map(deepClone);
      var out = {};
      var keys = Object.keys(obj);
      for (var i = 0; i < keys.length; i++) {
        out[keys[i]] = deepClone(obj[keys[i]]);
      }
      return out;
    }

    function estimateTokens(text) {
      if (RisuPromptEngine && typeof RisuPromptEngine.estimateTokens === "function") {
        return RisuPromptEngine.estimateTokens(text);
      }
      return Math.ceil(String(text || "").length / 4);
    }

    function estimateBlockTokens(block) {
      if (!block || typeof block !== "object") return 0;
      if (block.text) return estimateTokens(block.text);
      if (block.innerFormat) return estimateTokens(block.innerFormat);
      if (block.defaultText) return estimateTokens(block.defaultText);
      return 0;
    }

    function createStudioModal(opts) {
      var cfg = opts && typeof opts === "object" ? opts : {};
      var doc = getDoc(cfg.document);

      var backdropEl = null;
      var contentEl = null;
      var navBtns = {};
      var hypaMgmtBackdropEl = null;
      var removeIsolation = null;

      var visible = false;
      var activeTab = "chatbot"; // "chatbot" | "persona" | "hypav3" | "inspector" | "profiles" | "diagnostics"
      var activeProviderRole = "main"; // "main" | "aux"
      var selectedBlockIdx = 0;
      var dragSourceIdx = -1;
      var statusBannerText = "";
      var modelListByRole = { main: [], aux: [] };
      var copilotAuthState = null;

      // Profiles tab state
      var profileSearch = "";
      var selectedProfileCharId = "";

      // Diagnostics tab state
      var cachedSnapshots = [];

      // HypaManagement modal state
      var hypaMgmtCharId = "";
      var hypaMgmtSelectedIndices = [];
      var hypaMgmtIndexCount = 0;

      function getHost() {
        return cfg.hostElement || (doc && (doc.body || doc.documentElement)) || null;
      }

      function getBridge() {
        if (cfg.titsAI) return cfg.titsAI;
        if (cfg.win && cfg.win.titsAI) return cfg.win.titsAI;
        if (typeof window !== "undefined" && window.titsAI) return window.titsAI;
        return null;
      }

      function getConfigState() {
        if (typeof cfg.getConfig === "function") return cfg.getConfig();
        return cfg.config || {
          settings: {
            stateExtractionMode: "inline",
            auxExtractionPrompt: RisuPromptEngine ? RisuPromptEngine.DEFAULT_AUX_EXTRACTION_PROMPT : "",
            providers: {
              main: { kind: "copilot", model: "gpt-4o", sendSamplingParams: false },
              aux: { kind: "copilot", model: "gpt-4o-mini", sendSamplingParams: false },
            },
          },
          presets: { default: RisuPromptEngine ? RisuPromptEngine.createDefaultPreset() : { id: "default", name: "Default", promptTemplate: [] } },
          activePresetId: "default",
          personas: [{ id: "default", username: "Captain", userNote: "", personaPrompt: "", userIcon: "" }],
          activePersonaId: "default",
          hypav3Presets: [HypaV3Engine ? HypaV3Engine.createDefaultPreset("Default HypaV3") : { id: "default", name: "Default HypaV3", settings: {} }],
          activeHypaPresetId: "default",
        };
      }

      async function persistConfig(patch) {
        if (typeof cfg.onSaveConfig === "function") {
          await cfg.onSaveConfig(patch);
        } else {
          var br = getBridge();
          if (br && typeof br.saveConfig === "function") {
            await br.saveConfig(patch);
          }
        }
      }

      function getActivePreset(state) {
        var presets = state.presets || {};
        var id = state.activePresetId || "default";
        return presets[id] || presets.default || Object.values(presets)[0] || null;
      }

      function getActivePersona(state) {
        var list = Array.isArray(state.personas) ? state.personas : [];
        var id = state.activePersonaId || "default";
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === id) return list[i];
        }
        return list[0] || null;
      }

      function getActiveHypaPreset(state) {
        var list = Array.isArray(state.hypav3Presets) ? state.hypav3Presets : [];
        var id = state.activeHypaPresetId || "default";
        for (var i = 0; i < list.length; i++) {
          if ((list[i].id || list[i].name) === id) return list[i];
        }
        return list[0] || null;
      }

      function makeRow(gap) {
        var d = doc.createElement("div");
        d.style.display = "flex";
        d.style.flexWrap = "wrap";
        d.style.alignItems = "center";
        d.style.gap = (gap || 6) + "px";
        return d;
      }

      function makeSectionTitle(text) {
        var h = doc.createElement("div");
        h.style.fontWeight = "700";
        h.style.fontSize = "13px";
        h.style.color = "#ffffff";
        h.style.margin = "10px 0 6px 0";
        h.style.paddingBottom = "3px";
        h.style.borderBottom = "1px solid #3D5174";
        h.textContent = text;
        return h;
      }

      // ---- Tab 1: Chat Bot ----

      function renderChatBotTab(state) {
        var wrap = doc.createElement("div");
        var settings = state.settings || {};
        if (!settings.providers) settings.providers = { main: {}, aux: {} };
        var provider = settings.providers[activeProviderRole] || (settings.providers[activeProviderRole] = {});
        var bridge = getBridge();

        // Provider Role Switcher (Main vs Aux)
        var roleBar = makeRow(6);
        roleBar.style.marginBottom = "8px";
        ["main", "aux"].forEach(function (r) {
          var b = doc.createElement("button");
          b.type = "button";
          b.className = activeProviderRole === r ? "titsai-btn-primary" : "titsai-btn-secondary";
          b.setAttribute("data-tits-ai-mod", "true");
          b.setAttribute("data-tits-studio-provider-role", r);
          b.textContent = r === "main" ? "Main Model (RP)" : "Aux Model (Summary / Extraction)";
          b.addEventListener("click", function () {
            activeProviderRole = r;
            renderContent();
          });
          roleBar.appendChild(b);
        });
        wrap.appendChild(roleBar);

        // Provider Kind, Endpoint, Model, List Models
        var provGrid = doc.createElement("div");
        provGrid.style.display = "grid";
        provGrid.style.gridTemplateColumns = "1fr 1fr";
        provGrid.style.gap = "8px";
        provGrid.style.padding = "8px";
        provGrid.style.background = "#232c3d";
        provGrid.style.borderRadius = "6px";

        var kindSel = doc.createElement("select");
        kindSel.setAttribute("data-tits-ai-mod", "true");
        kindSel.setAttribute("data-tits-studio-field", "provider-kind");
        [
          { v: "copilot", l: "GitHub Copilot (OAuth)" },
          { v: "openai", l: "OpenAI-Compatible" },
          { v: "gemini", l: "Google Gemini API" },
        ].forEach(function (k) {
          var o = doc.createElement("option");
          o.value = k.v;
          o.textContent = k.l;
          if ((provider.kind || "copilot") === k.v) o.selected = true;
          kindSel.appendChild(o);
        });
        kindSel.addEventListener("change", function () {
          provider.kind = kindSel.value;
          persistConfig({ settings: settings });
          renderContent();
        });

        var endpointIn = doc.createElement("input");
        endpointIn.type = "text";
        endpointIn.placeholder = "Endpoint URL (optional for Copilot/Gemini)";
        endpointIn.setAttribute("data-tits-ai-mod", "true");
        endpointIn.setAttribute("data-tits-studio-field", "provider-endpoint");
        endpointIn.value = provider.endpoint || "";
        endpointIn.addEventListener("change", function () {
          provider.endpoint = endpointIn.value.trim();
          persistConfig({ settings: settings });
        });

        var modelIn = doc.createElement("input");
        modelIn.type = "text";
        modelIn.placeholder = "Model ID (e.g. gpt-4o)";
        modelIn.setAttribute("data-tits-ai-mod", "true");
        modelIn.setAttribute("data-tits-studio-field", "provider-model");
        modelIn.value = provider.model || "";
        modelIn.addEventListener("change", function () {
          provider.model = modelIn.value.trim();
          persistConfig({ settings: settings });
        });

        var modelRow = makeRow(4);
        modelRow.appendChild(modelIn);
        var listModelsBtn = doc.createElement("button");
        listModelsBtn.type = "button";
        listModelsBtn.className = "titsai-btn-secondary";
        listModelsBtn.setAttribute("data-tits-ai-mod", "true");
        listModelsBtn.setAttribute("data-tits-studio-list-models", "true");
        listModelsBtn.textContent = "Fetch Models";
        listModelsBtn.addEventListener("click", async function () {
          if (!bridge || typeof bridge.listModels !== "function") return;
          try {
            var res = await bridge.listModels(activeProviderRole, provider);
            modelListByRole[activeProviderRole] = (res && res.models) || [];
            statusBannerText = "Fetched " + modelListByRole[activeProviderRole].length + " models.";
          } catch (err) {
            statusBannerText = "List models error: " + (err && err.message ? err.message : String(err));
          }
          renderContent();
        });
        modelRow.appendChild(listModelsBtn);

        provGrid.appendChild(kindSel);
        provGrid.appendChild(endpointIn);
        provGrid.appendChild(modelRow);

        if (modelListByRole[activeProviderRole].length > 0) {
          var fetchedSel = doc.createElement("select");
          fetchedSel.setAttribute("data-tits-ai-mod", "true");
          modelListByRole[activeProviderRole].forEach(function (mId) {
            var o = doc.createElement("option");
            o.value = mId;
            o.textContent = mId;
            if (provider.model === mId) o.selected = true;
            fetchedSel.appendChild(o);
          });
          fetchedSel.addEventListener("change", function () {
            provider.model = fetchedSel.value;
            modelIn.value = fetchedSel.value;
            persistConfig({ settings: settings });
          });
          provGrid.appendChild(fetchedSel);
        }

        // Token Input (Masked DPAPI) + Copilot OAuth Device Flow
        var tokenRow = makeRow(6);
        tokenRow.style.gridColumn = "1 / -1";
        var tokenSlotSel = doc.createElement("select");
        tokenSlotSel.setAttribute("data-tits-ai-mod", "true");
        ["main", "aux", "shared"].forEach(function (s) {
          var o = doc.createElement("option");
          o.value = s;
          o.textContent = "Slot: " + s;
          if (s === activeProviderRole) o.selected = true;
          tokenSlotSel.appendChild(o);
        });
        var tokenIn = doc.createElement("input");
        tokenIn.type = "password";
        tokenIn.placeholder =
          (activeProviderRole === "aux" ? state.hasAuxToken : state.hasMainToken)
            ? "•••••••• (Token Saved via DPAPI)"
            : "Paste API Key / Token (DPAPI encrypted)";
        tokenIn.setAttribute("data-tits-ai-mod", "true");
        tokenIn.setAttribute("data-tits-studio-token-input", "true");
        tokenIn.style.flex = "1";

        var saveTokBtn = doc.createElement("button");
        saveTokBtn.type = "button";
        saveTokBtn.className = "titsai-btn-secondary";
        saveTokBtn.setAttribute("data-tits-ai-mod", "true");
        saveTokBtn.setAttribute("data-tits-studio-token-save", "true");
        saveTokBtn.textContent = "Save Token";
        saveTokBtn.addEventListener("click", async function () {
          if (!bridge || typeof bridge.setToken !== "function") return;
          var r = await bridge.setToken(tokenSlotSel.value, tokenIn.value, {});
          if (tokenSlotSel.value === "main") state.hasMainToken = r.hasMainToken;
          if (tokenSlotSel.value === "aux") state.hasAuxToken = r.hasAuxToken;
          if (tokenSlotSel.value === "shared") state.hasSharedToken = r.hasSharedToken;
          tokenIn.value = "";
          statusBannerText = "Token saved (" + (r.mode || "dpapi") + ") for slot " + tokenSlotSel.value;
          renderContent();
        });

        tokenRow.appendChild(tokenSlotSel);
        tokenRow.appendChild(tokenIn);
        tokenRow.appendChild(saveTokBtn);

        if ((provider.kind || "copilot") === "copilot") {
          var copilotBtn = doc.createElement("button");
          copilotBtn.type = "button";
          copilotBtn.className = "titsai-btn-primary";
          copilotBtn.setAttribute("data-tits-ai-mod", "true");
          copilotBtn.setAttribute("data-tits-studio-copilot-auth", "true");
          copilotBtn.textContent = "GitHub Copilot Sign-In";
          copilotBtn.addEventListener("click", async function () {
            if (!bridge || typeof bridge.copilotStartAuth !== "function") return;
            copilotAuthState = await bridge.copilotStartAuth();
            statusBannerText =
              "Enter code " +
              (copilotAuthState.userCode || "") +
              " at " +
              (copilotAuthState.verificationUri || "https://github.com/login/device");
            renderContent();
          });
          tokenRow.appendChild(copilotBtn);

          if (copilotAuthState && copilotAuthState.deviceCode) {
            var pollBtn = doc.createElement("button");
            pollBtn.type = "button";
            pollBtn.className = "titsai-btn-secondary";
            pollBtn.setAttribute("data-tits-ai-mod", "true");
            pollBtn.setAttribute("data-tits-studio-copilot-poll", "true");
            pollBtn.textContent = "Complete Auth (" + (copilotAuthState.userCode || "Code") + ")";
            pollBtn.addEventListener("click", async function () {
              if (!bridge || typeof bridge.copilotPollAuth !== "function") return;
              var pr = await bridge.copilotPollAuth(copilotAuthState.deviceCode, {
                slot: tokenSlotSel.value,
              });
              if (pr && pr.status === "authorized") {
                copilotAuthState = null;
                statusBannerText = "Copilot authorized for slot " + (pr.slot || tokenSlotSel.value);
              } else {
                statusBannerText = "Copilot poll: " + ((pr && pr.status) || "pending");
              }
              renderContent();
            });
            tokenRow.appendChild(pollBtn);
          }
        }
        provGrid.appendChild(tokenRow);

        // Sampling Params Toggle (OFF by default)
        var sampRow = makeRow(8);
        sampRow.style.gridColumn = "1 / -1";
        var sampLbl = doc.createElement("label");
        sampLbl.style.display = "flex";
        sampLbl.style.alignItems = "center";
        sampLbl.style.gap = "5px";
        sampLbl.style.fontSize = "12px";
        var sampChk = doc.createElement("input");
        sampChk.type = "checkbox";
        sampChk.setAttribute("data-tits-ai-mod", "true");
        sampChk.setAttribute("data-tits-studio-sampling-toggle", "true");
        sampChk.checked = provider.sendSamplingParams === true;
        sampChk.addEventListener("change", function () {
          provider.sendSamplingParams = Boolean(sampChk.checked);
          persistConfig({ settings: settings });
          renderContent();
        });
        sampLbl.appendChild(sampChk);
        sampLbl.appendChild(doc.createTextNode("Send Sampling Params (temperature/top_p/penalties — OFF by default)"));
        sampRow.appendChild(sampLbl);

        if (provider.sendSamplingParams === true) {
          ["temperature", "topP", "frequencyPenalty", "presencePenalty", "maxOutput"].forEach(function (pk) {
            var lbl = doc.createElement("label");
            lbl.style.fontSize = "11px";
            lbl.textContent = pk + ": ";
            var inp = doc.createElement("input");
            inp.type = "number";
            inp.step = pk === "maxOutput" ? "50" : "0.05";
            inp.style.width = "64px";
            inp.setAttribute("data-tits-ai-mod", "true");
            inp.value = provider[pk] !== undefined ? String(provider[pk]) : "";
            inp.addEventListener("change", function () {
              var n = Number(inp.value);
              if (Number.isFinite(n)) {
                provider[pk] = n;
                persistConfig({ settings: settings });
              }
            });
            lbl.appendChild(inp);
            sampRow.appendChild(lbl);
          });
        }
        provGrid.appendChild(sampRow);
        wrap.appendChild(provGrid);

        // State Extraction Mode & Aux Prompt
        wrap.appendChild(makeSectionTitle("State Delta Extraction (Zero Hidden Prompts)"));
        var extRow = makeRow(8);
        var extSel = doc.createElement("select");
        extSel.setAttribute("data-tits-ai-mod", "true");
        extSel.setAttribute("data-tits-studio-extraction-mode", "true");
        [
          { v: "inline", l: "inline (Editable PromptItem)" },
          { v: "aux", l: "aux (Auxiliary Model)" },
          { v: "off", l: "off (Disabled)" },
        ].forEach(function (m) {
          var o = doc.createElement("option");
          o.value = m.v;
          o.textContent = m.l;
          if ((settings.stateExtractionMode || "inline") === m.v) o.selected = true;
          extSel.appendChild(o);
        });
        extSel.addEventListener("change", function () {
          settings.stateExtractionMode = extSel.value;
          persistConfig({ settings: settings });
          renderContent();
        });
        extRow.appendChild(extSel);
        wrap.appendChild(extRow);

        var auxPromptArea = doc.createElement("textarea");
        auxPromptArea.rows = 3;
        auxPromptArea.style.width = "100%";
        auxPromptArea.style.marginTop = "6px";
        auxPromptArea.style.fontSize = "12px";
        auxPromptArea.setAttribute("data-tits-ai-mod", "true");
        auxPromptArea.setAttribute("data-tits-studio-aux-prompt", "true");
        auxPromptArea.value =
          settings.auxExtractionPrompt !== undefined
            ? settings.auxExtractionPrompt
            : RisuPromptEngine
              ? RisuPromptEngine.DEFAULT_AUX_EXTRACTION_PROMPT
              : "";
        auxPromptArea.addEventListener("change", function () {
          settings.auxExtractionPrompt = auxPromptArea.value;
          persistConfig({ settings: settings });
        });
        wrap.appendChild(auxPromptArea);

        // Presets + .risup Import/Export
        wrap.appendChild(makeSectionTitle("Prompt Presets & .risup Import/Export"));
        var presetsMap = state.presets || {};
        var activePreset = getActivePreset(state);
        var presetRow = makeRow(6);

        var presetSel = doc.createElement("select");
        presetSel.setAttribute("data-tits-ai-mod", "true");
        presetSel.setAttribute("data-tits-studio-preset-select", "true");
        Object.keys(presetsMap).forEach(function (pid) {
          var pr = presetsMap[pid];
          var o = doc.createElement("option");
          o.value = pid;
          o.textContent = pr.name || pid;
          if (pid === state.activePresetId) o.selected = true;
          presetSel.appendChild(o);
        });
        presetSel.addEventListener("change", function () {
          state.activePresetId = presetSel.value;
          selectedBlockIdx = 0;
          persistConfig({ activePresetId: state.activePresetId });
          renderContent();
        });

        var newPresetBtn = doc.createElement("button");
        newPresetBtn.type = "button";
        newPresetBtn.className = "titsai-btn-secondary";
        newPresetBtn.setAttribute("data-tits-ai-mod", "true");
        newPresetBtn.textContent = "+ New Preset";
        newPresetBtn.addEventListener("click", function () {
          var id = "preset_" + Date.now();
          var base = activePreset ? deepClone(activePreset) : RisuPromptEngine.createDefaultPreset();
          base.id = id;
          base.name = "Copy of " + (base.name || "Preset");
          presetsMap[id] = base;
          state.activePresetId = id;
          persistConfig({ preset: base, activePresetId: id });
          renderContent();
        });

        var delPresetBtn = doc.createElement("button");
        delPresetBtn.type = "button";
        delPresetBtn.className = "titsai-btn-danger";
        delPresetBtn.setAttribute("data-tits-ai-mod", "true");
        delPresetBtn.textContent = "Delete Preset";
        delPresetBtn.addEventListener("click", function () {
          if (!activePreset || activePreset.id === "default") return;
          var delId = activePreset.id;
          delete presetsMap[delId];
          state.activePresetId = "default";
          persistConfig({ deletePresetIds: [delId], activePresetId: "default" });
          renderContent();
        });

        var impRisupBtn = doc.createElement("button");
        impRisupBtn.type = "button";
        impRisupBtn.className = "titsai-btn-secondary";
        impRisupBtn.setAttribute("data-tits-ai-mod", "true");
        impRisupBtn.setAttribute("data-tits-studio-import-risup", "true");
        impRisupBtn.textContent = ".risup Import";
        impRisupBtn.addEventListener("click", async function () {
          if (!bridge || typeof bridge.importRisupFile !== "function") return;
          var res = await bridge.importRisupFile();
          if (res && res.imported && res.preset) {
            var pr = res.preset;
            var id = pr.id || "risup_" + Date.now();
            pr.id = id;
            presetsMap[id] = pr;
            state.activePresetId = id;
            await persistConfig({ preset: pr, activePresetId: id });
            statusBannerText = "Imported .risup preset: " + (pr.name || id);
            renderContent();
          }
        });

        var expRisupBtn = doc.createElement("button");
        expRisupBtn.type = "button";
        expRisupBtn.className = "titsai-btn-secondary";
        expRisupBtn.setAttribute("data-tits-ai-mod", "true");
        expRisupBtn.setAttribute("data-tits-studio-export-risup", "true");
        expRisupBtn.textContent = ".risup Export";
        expRisupBtn.addEventListener("click", async function () {
          if (!activePreset || !bridge || typeof bridge.exportRisupFile !== "function") return;
          var res = await bridge.exportRisupFile(activePreset);
          if (res && res.exported) {
            statusBannerText = "Exported .risup to " + res.filePath;
            renderContent();
          }
        });

        presetRow.appendChild(presetSel);
        presetRow.appendChild(newPresetBtn);
        presetRow.appendChild(delPresetBtn);
        presetRow.appendChild(impRisupBtn);
        presetRow.appendChild(expRisupBtn);
        wrap.appendChild(presetRow);

        // PromptItem[] 6-block Stack Editor
        if (activePreset) {
          if (!Array.isArray(activePreset.promptTemplate)) activePreset.promptTemplate = [];
          var template = activePreset.promptTemplate;
          var totalTokens = 0;
          for (var tIdx = 0; tIdx < template.length; tIdx++) {
            if (template[tIdx].enabled !== false) {
              totalTokens += estimateBlockTokens(template[tIdx]);
            }
          }

          var stackHdr = makeRow(8);
          stackHdr.style.marginTop = "8px";
          stackHdr.style.marginBottom = "6px";
          var stackTitle = doc.createElement("strong");
          stackTitle.style.fontSize = "12px";
          stackTitle.textContent = "PromptItem[] Stack (" + template.length + " blocks)";
          var tokSpan = doc.createElement("span");
          tokSpan.className = "titsai-badge titsai-badge-purple";
          tokSpan.setAttribute("data-tits-studio-total-tokens", "true");
          tokSpan.textContent = "Est. Fixed Tokens: " + totalTokens;
          var addBlkBtn = doc.createElement("button");
          addBlkBtn.type = "button";
          addBlkBtn.className = "titsai-btn-secondary";
          addBlkBtn.setAttribute("data-tits-ai-mod", "true");
          addBlkBtn.setAttribute("data-tits-studio-add-block", "true");
          addBlkBtn.style.marginLeft = "auto";
          addBlkBtn.textContent = "+ Add Block";
          addBlkBtn.addEventListener("click", function () {
            template.push({
              type: "plain",
              type2: "normal",
              role: "system",
              name: "Custom Block " + (template.length + 1),
              enabled: true,
              text: "",
            });
            selectedBlockIdx = template.length - 1;
            persistConfig({ preset: activePreset });
            renderContent();
          });

          stackHdr.appendChild(stackTitle);
          stackHdr.appendChild(tokSpan);
          stackHdr.appendChild(addBlkBtn);
          wrap.appendChild(stackHdr);

          for (var bIdx = 0; bIdx < template.length; bIdx++) {
            (function (idx, blk) {
              var row = doc.createElement("div");
              row.setAttribute("data-tits-studio-block-idx", String(idx));
              row.draggable = true;
              row.style.padding = "6px 8px";
              row.style.marginBottom = "4px";
              row.style.background = idx === selectedBlockIdx ? "#31415e" : "#1e2636";
              row.style.border =
                idx === selectedBlockIdx ? "1px solid #8D31B0" : "1px solid #3D5174";
              row.style.borderRadius = "5px";
              row.style.fontSize = "12px";

              row.addEventListener("dragstart", function () {
                dragSourceIdx = idx;
              });
              row.addEventListener("dragover", function (ev) {
                if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
              });
              row.addEventListener("drop", function (ev) {
                if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
                if (dragSourceIdx >= 0 && dragSourceIdx !== idx && dragSourceIdx < template.length) {
                  var moved = template.splice(dragSourceIdx, 1)[0];
                  template.splice(idx, 0, moved);
                  selectedBlockIdx = idx;
                  dragSourceIdx = -1;
                  persistConfig({ preset: activePreset });
                  renderContent();
                }
              });

              var head = makeRow(6);
              var chk = doc.createElement("input");
              chk.type = "checkbox";
              chk.setAttribute("data-tits-ai-mod", "true");
              chk.checked = blk.enabled !== false;
              chk.addEventListener("change", function () {
                blk.enabled = chk.checked;
                persistConfig({ preset: activePreset });
                renderContent();
              });

              var nameBtn = doc.createElement("button");
              nameBtn.type = "button";
              nameBtn.setAttribute("data-tits-ai-mod", "true");
              nameBtn.style.background = "transparent";
              nameBtn.style.border = "none";
              nameBtn.style.color = "#e8eef7";
              nameBtn.style.fontWeight = "600";
              nameBtn.style.textAlign = "left";
              nameBtn.style.flex = "1";
              nameBtn.textContent =
                "≡ " +
                (blk.name || blk.type) +
                " [" +
                blk.type +
                (blk.role ? ":" + blk.role : blk.role2 ? ":" + blk.role2 : "") +
                "]";
              nameBtn.addEventListener("click", function () {
                selectedBlockIdx = selectedBlockIdx === idx ? -1 : idx;
                renderContent();
              });

              var tok = doc.createElement("span");
              tok.className = "titsai-badge";
              tok.textContent = estimateBlockTokens(blk) + " tok";

              var upBtn = doc.createElement("button");
              upBtn.type = "button";
              upBtn.className = "titsai-btn-secondary";
              upBtn.setAttribute("data-tits-ai-mod", "true");
              upBtn.setAttribute("data-tits-studio-block-up", String(idx));
              upBtn.style.fontSize = "11px";
              upBtn.style.padding = "1px 5px";
              upBtn.textContent = "↑";
              upBtn.addEventListener("click", function () {
                if (idx > 0) {
                  var tmp = template[idx - 1];
                  template[idx - 1] = template[idx];
                  template[idx] = tmp;
                  selectedBlockIdx = idx - 1;
                  persistConfig({ preset: activePreset });
                  renderContent();
                }
              });

              var dnBtn = doc.createElement("button");
              dnBtn.type = "button";
              dnBtn.className = "titsai-btn-secondary";
              dnBtn.setAttribute("data-tits-ai-mod", "true");
              dnBtn.setAttribute("data-tits-studio-block-down", String(idx));
              dnBtn.style.fontSize = "11px";
              dnBtn.style.padding = "1px 5px";
              dnBtn.textContent = "↓";
              dnBtn.addEventListener("click", function () {
                if (idx < template.length - 1) {
                  var tmp = template[idx + 1];
                  template[idx + 1] = template[idx];
                  template[idx] = tmp;
                  selectedBlockIdx = idx + 1;
                  persistConfig({ preset: activePreset });
                  renderContent();
                }
              });

              var dupBtn = doc.createElement("button");
              dupBtn.type = "button";
              dupBtn.className = "titsai-btn-secondary";
              dupBtn.setAttribute("data-tits-ai-mod", "true");
              dupBtn.style.fontSize = "11px";
              dupBtn.style.padding = "1px 5px";
              dupBtn.textContent = "Dup";
              dupBtn.addEventListener("click", function () {
                template.splice(idx + 1, 0, deepClone(blk));
                selectedBlockIdx = idx + 1;
                persistConfig({ preset: activePreset });
                renderContent();
              });

              var delBlkBtn = doc.createElement("button");
              delBlkBtn.type = "button";
              delBlkBtn.className = "titsai-btn-danger";
              delBlkBtn.setAttribute("data-tits-ai-mod", "true");
              delBlkBtn.style.fontSize = "11px";
              delBlkBtn.style.padding = "1px 5px";
              delBlkBtn.textContent = "✕";
              delBlkBtn.addEventListener("click", function () {
                template.splice(idx, 1);
                if (selectedBlockIdx >= template.length) selectedBlockIdx = template.length - 1;
                persistConfig({ preset: activePreset });
                renderContent();
              });

              head.appendChild(chk);
              head.appendChild(nameBtn);
              head.appendChild(tok);
              head.appendChild(upBtn);
              head.appendChild(dnBtn);
              head.appendChild(dupBtn);
              head.appendChild(delBlkBtn);
              row.appendChild(head);

              if (idx === selectedBlockIdx) {
                var editor = doc.createElement("div");
                editor.style.marginTop = "6px";
                editor.style.paddingTop = "6px";
                editor.style.borderTop = "1px solid #3D5174";
                editor.style.display = "flex";
                editor.style.flexDirection = "column";
                editor.style.gap = "5px";

                var edTop = makeRow(6);
                var bNameIn = doc.createElement("input");
                bNameIn.type = "text";
                bNameIn.placeholder = "Block name";
                bNameIn.setAttribute("data-tits-ai-mod", "true");
                bNameIn.value = blk.name || "";
                bNameIn.addEventListener("change", function () {
                  blk.name = bNameIn.value;
                  persistConfig({ preset: activePreset });
                  renderContent();
                });

                var bTypeSel = doc.createElement("select");
                bTypeSel.setAttribute("data-tits-ai-mod", "true");
                BLOCK_TYPES.forEach(function (bt) {
                  var o = doc.createElement("option");
                  o.value = bt;
                  o.textContent = bt;
                  if (blk.type === bt) o.selected = true;
                  bTypeSel.appendChild(o);
                });
                bTypeSel.addEventListener("change", function () {
                  blk.type = bTypeSel.value;
                  persistConfig({ preset: activePreset });
                  renderContent();
                });

                var bRoleSel = doc.createElement("select");
                bRoleSel.setAttribute("data-tits-ai-mod", "true");
                ["system", "user", "bot"].forEach(function (rl) {
                  var o = doc.createElement("option");
                  o.value = rl;
                  o.textContent = rl;
                  if ((blk.role || blk.role2 || "system") === rl) o.selected = true;
                  bRoleSel.appendChild(o);
                });
                bRoleSel.addEventListener("change", function () {
                  if (blk.type === "plain" || blk.type === "jailbreak" || blk.type === "cot" || blk.type === "cache") {
                    blk.role = bRoleSel.value;
                  } else {
                    blk.role2 = bRoleSel.value;
                  }
                  persistConfig({ preset: activePreset });
                });

                edTop.appendChild(bNameIn);
                edTop.appendChild(bTypeSel);
                edTop.appendChild(bRoleSel);
                editor.appendChild(edTop);

                if (blk.type === "plain" || blk.type === "jailbreak" || blk.type === "cot" || blk.type === "chatML") {
                  var txtArea = doc.createElement("textarea");
                  txtArea.rows = 4;
                  txtArea.style.width = "100%";
                  txtArea.setAttribute("data-tits-ai-mod", "true");
                  txtArea.setAttribute("data-tits-studio-block-text", String(idx));
                  txtArea.value = blk.text || "";
                  txtArea.addEventListener("change", function () {
                    blk.text = txtArea.value;
                    persistConfig({ preset: activePreset });
                    renderContent();
                  });
                  editor.appendChild(txtArea);
                } else if (blk.type === "chat") {
                  var chatRow = makeRow(6);
                  var rsIn = doc.createElement("input");
                  rsIn.type = "number";
                  rsIn.value = String(blk.rangeStart !== undefined ? blk.rangeStart : -20);
                  rsIn.style.width = "70px";
                  rsIn.setAttribute("data-tits-ai-mod", "true");
                  rsIn.addEventListener("change", function () {
                    blk.rangeStart = Number(rsIn.value);
                    persistConfig({ preset: activePreset });
                  });
                  var reIn = doc.createElement("input");
                  reIn.type = "text";
                  reIn.value = String(blk.rangeEnd !== undefined ? blk.rangeEnd : "end");
                  reIn.style.width = "70px";
                  reIn.setAttribute("data-tits-ai-mod", "true");
                  reIn.addEventListener("change", function () {
                    blk.rangeEnd = reIn.value === "end" ? "end" : Number(reIn.value);
                    persistConfig({ preset: activePreset });
                  });
                  chatRow.appendChild(doc.createTextNode("rangeStart:"));
                  chatRow.appendChild(rsIn);
                  chatRow.appendChild(doc.createTextNode("rangeEnd:"));
                  chatRow.appendChild(reIn);
                  editor.appendChild(chatRow);
                } else if (blk.type === "cache") {
                  var cRow = makeRow(6);
                  var depthIn = doc.createElement("input");
                  depthIn.type = "number";
                  depthIn.value = String(blk.depth !== undefined ? blk.depth : 0);
                  depthIn.style.width = "70px";
                  depthIn.setAttribute("data-tits-ai-mod", "true");
                  depthIn.addEventListener("change", function () {
                    blk.depth = Number(depthIn.value);
                    persistConfig({ preset: activePreset });
                  });
                  cRow.appendChild(doc.createTextNode("depth:"));
                  cRow.appendChild(depthIn);
                  editor.appendChild(cRow);
                } else {
                  var fmtArea = doc.createElement("textarea");
                  fmtArea.rows = 2;
                  fmtArea.placeholder = "innerFormat (use {{slot}})";
                  fmtArea.style.width = "100%";
                  fmtArea.setAttribute("data-tits-ai-mod", "true");
                  fmtArea.value = blk.innerFormat || "";
                  fmtArea.addEventListener("change", function () {
                    blk.innerFormat = fmtArea.value;
                    persistConfig({ preset: activePreset });
                    renderContent();
                  });
                  editor.appendChild(fmtArea);
                }

                row.appendChild(editor);
              }

              wrap.appendChild(row);
            })(bIdx, template[bIdx]);
          }
        }

        return wrap;
      }

      // ---- Tab 2: Persona ----

      function renderPersonaTab(state) {
        var wrap = doc.createElement("div");
        if (!Array.isArray(state.personas) || state.personas.length === 0) {
          state.personas = [{ id: "default", username: "Captain", userNote: "", personaPrompt: "", userIcon: "" }];
        }
        var personas = state.personas;
        var active = getActivePersona(state);

        wrap.appendChild(makeSectionTitle("Personas"));
        var topRow = makeRow(6);
        var sel = doc.createElement("select");
        sel.setAttribute("data-tits-ai-mod", "true");
        sel.setAttribute("data-tits-studio-persona-select", "true");
        personas.forEach(function (p) {
          var o = doc.createElement("option");
          o.value = p.id;
          o.textContent = p.username || p.id;
          if (active && p.id === active.id) o.selected = true;
          sel.appendChild(o);
        });
        sel.addEventListener("change", function () {
          state.activePersonaId = sel.value;
          persistConfig({ activePersonaId: state.activePersonaId });
          renderContent();
        });

        var addBtn = doc.createElement("button");
        addBtn.type = "button";
        addBtn.className = "titsai-btn-secondary";
        addBtn.setAttribute("data-tits-ai-mod", "true");
        addBtn.setAttribute("data-tits-studio-persona-add", "true");
        addBtn.textContent = "+ New";
        addBtn.addEventListener("click", function () {
          var newP = {
            id: "persona_" + Date.now(),
            username: "New Persona",
            userNote: "",
            personaPrompt: "",
            userIcon: "",
          };
          personas.push(newP);
          state.activePersonaId = newP.id;
          persistConfig({ personas: personas, activePersonaId: newP.id });
          renderContent();
        });

        var delBtn = doc.createElement("button");
        delBtn.type = "button";
        delBtn.className = "titsai-btn-danger";
        delBtn.setAttribute("data-tits-ai-mod", "true");
        delBtn.textContent = "Delete";
        delBtn.addEventListener("click", function () {
          if (personas.length <= 1 || !active) return;
          state.personas = personas.filter(function (p) {
            return p.id !== active.id;
          });
          state.activePersonaId = state.personas[0].id;
          persistConfig({ personas: state.personas, activePersonaId: state.activePersonaId });
          renderContent();
        });

        topRow.appendChild(sel);
        topRow.appendChild(addBtn);
        topRow.appendChild(delBtn);
        wrap.appendChild(topRow);

        if (active) {
          var form = doc.createElement("div");
          form.style.display = "flex";
          form.style.flexDirection = "column";
          form.style.gap = "8px";
          form.style.marginTop = "10px";

          var nameIn = doc.createElement("input");
          nameIn.type = "text";
          nameIn.placeholder = "Username ({{user}})";
          nameIn.setAttribute("data-tits-ai-mod", "true");
          nameIn.setAttribute("data-tits-studio-persona-name", "true");
          nameIn.value = active.username || "";
          nameIn.addEventListener("change", function () {
            active.username = nameIn.value;
            persistConfig({ personas: personas });
            renderContent();
          });

          var iconIn = doc.createElement("input");
          iconIn.type = "text";
          iconIn.placeholder = "User Icon path / URL (optional)";
          iconIn.setAttribute("data-tits-ai-mod", "true");
          iconIn.value = active.userIcon || "";
          iconIn.addEventListener("change", function () {
            active.userIcon = iconIn.value;
            persistConfig({ personas: personas });
          });

          var noteIn = doc.createElement("input");
          noteIn.type = "text";
          noteIn.placeholder = "User Note";
          noteIn.setAttribute("data-tits-ai-mod", "true");
          noteIn.value = active.userNote || "";
          noteIn.addEventListener("change", function () {
            active.userNote = noteIn.value;
            persistConfig({ personas: personas });
          });

          var promptArea = doc.createElement("textarea");
          promptArea.rows = 5;
          promptArea.placeholder = "Persona Prompt ({{persona}})";
          promptArea.setAttribute("data-tits-ai-mod", "true");
          promptArea.setAttribute("data-tits-studio-persona-prompt", "true");
          promptArea.value = active.personaPrompt || "";
          promptArea.addEventListener("change", function () {
            active.personaPrompt = promptArea.value;
            persistConfig({ personas: personas });
          });

          form.appendChild(nameIn);
          form.appendChild(iconIn);
          form.appendChild(noteIn);
          form.appendChild(promptArea);
          wrap.appendChild(form);
        }

        // JSON Import / Export
        wrap.appendChild(makeSectionTitle("Persona JSON Import / Export"));
        var jsonArea = doc.createElement("textarea");
        jsonArea.rows = 4;
        jsonArea.style.width = "100%";
        jsonArea.style.fontFamily = "monospace";
        jsonArea.style.fontSize = "11px";
        jsonArea.setAttribute("data-tits-ai-mod", "true");
        jsonArea.setAttribute("data-tits-studio-persona-json", "true");
        jsonArea.value = JSON.stringify(active || personas, null, 2);
        wrap.appendChild(jsonArea);

        var jsonRow = makeRow(6);
        jsonRow.style.marginTop = "6px";
        var impBtn = doc.createElement("button");
        impBtn.type = "button";
        impBtn.className = "titsai-btn-secondary";
        impBtn.setAttribute("data-tits-ai-mod", "true");
        impBtn.setAttribute("data-tits-studio-persona-import", "true");
        impBtn.textContent = "Import JSON";
        impBtn.addEventListener("click", function () {
          try {
            var parsed = JSON.parse(jsonArea.value);
            if (Array.isArray(parsed) && parsed.length > 0) {
              state.personas = parsed;
              state.activePersonaId = parsed[0].id || "default";
            } else if (parsed && typeof parsed === "object") {
              var id = parsed.id || "persona_" + Date.now();
              parsed.id = id;
              state.personas.push(parsed);
              state.activePersonaId = id;
            }
            persistConfig({ personas: state.personas, activePersonaId: state.activePersonaId });
            statusBannerText = "Persona JSON imported.";
          } catch (err) {
            statusBannerText = "Invalid Persona JSON: " + err.message;
          }
          renderContent();
        });
        jsonRow.appendChild(impBtn);
        wrap.appendChild(jsonRow);

        return wrap;
      }

      // ---- HypaMemory Management Modal (docs/02 §4.5) ----

      function closeHypaManagementModal() {
        if (
          hypaMgmtBackdropEl &&
          hypaMgmtBackdropEl.parentNode &&
          typeof hypaMgmtBackdropEl.parentNode.removeChild === "function"
        ) {
          hypaMgmtBackdropEl.parentNode.removeChild(hypaMgmtBackdropEl);
        }
        hypaMgmtBackdropEl = null;
      }

      function openHypaManagementModal(initialCharId) {
        if (!doc) return null;
        closeHypaManagementModal();

        var hypa = cfg.hypaV3;
        var chars = hypa ? hypa.listCharacters() : [];
        if (initialCharId) hypaMgmtCharId = String(initialCharId).toLowerCase();
        else if (!hypaMgmtCharId || chars.indexOf(hypaMgmtCharId) === -1) {
          hypaMgmtCharId = chars[0] || "";
        }

        var backdrop = doc.createElement("div");
        backdrop.className = "titsai-modal-backdrop";
        backdrop.setAttribute("data-tits-ai-mod", "true");
        backdrop.setAttribute("data-tits-modal", "hypa-management");

        var modal = doc.createElement("div");
        modal.className = "titsai-modal";
        modal.setAttribute("data-tits-ai-mod", "true");
        modal.style.width = "min(820px, 95vw)";
        modal.style.height = "min(82vh, 720px)";

        var hdr = doc.createElement("div");
        hdr.className = "titsai-panel-hdr";
        var title = doc.createElement("span");
        title.textContent = "🧠 HypaMemory v3 Management";
        var closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "titsai-btn-secondary";
        closeBtn.setAttribute("data-tits-ai-mod", "true");
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", closeHypaManagementModal);
        hdr.appendChild(title);
        hdr.appendChild(closeBtn);

        var body = doc.createElement("div");
        body.style.padding = "12px";
        body.style.overflowY = "auto";
        body.style.flex = "1";

        function renderMgmt() {
          while (body.firstChild) body.removeChild(body.firstChild);
          if (!hypa) {
            body.textContent = "HypaV3Engine unavailable.";
            return;
          }

          var allChars = hypa.listCharacters();
          if (!hypaMgmtCharId && allChars.length > 0) hypaMgmtCharId = allChars[0];

          var topCtrl = makeRow(6);
          topCtrl.style.marginBottom = "10px";

          var charSel = doc.createElement("select");
          charSel.setAttribute("data-tits-ai-mod", "true");
          charSel.setAttribute("data-tits-hypa-mgmt-char", "true");
          if (allChars.length === 0) {
            var emptyOpt = doc.createElement("option");
            emptyOpt.value = "";
            emptyOpt.textContent = "(No character memories yet)";
            charSel.appendChild(emptyOpt);
          } else {
            allChars.forEach(function (cid) {
              var o = doc.createElement("option");
              o.value = cid;
              o.textContent = cid;
              if (cid === hypaMgmtCharId) o.selected = true;
              charSel.appendChild(o);
            });
          }
          charSel.addEventListener("change", function () {
            hypaMgmtCharId = charSel.value;
            hypaMgmtSelectedIndices = [];
            renderMgmt();
          });
          topCtrl.appendChild(charSel);

          var sumNowBtn = doc.createElement("button");
          sumNowBtn.type = "button";
          sumNowBtn.className = "titsai-btn-primary";
          sumNowBtn.setAttribute("data-tits-ai-mod", "true");
          sumNowBtn.setAttribute("data-tits-hypa-summarize-now", "true");
          sumNowBtn.textContent = "Summarize Now";
          sumNowBtn.addEventListener("click", async function () {
            if (!hypaMgmtCharId) return;
            var st = getConfigState();
            var hp = getActiveHypaPreset(st);
            if (typeof cfg.onSummarizeNow === "function") {
              await cfg.onSummarizeNow(hypaMgmtCharId, hp);
            } else if (typeof cfg.completeChat === "function") {
              await hypa.summarizePending(hypaMgmtCharId, {
                preset: hp,
                completeChat: cfg.completeChat,
              });
            }
            renderMgmt();
          });

          var resumBtn = doc.createElement("button");
          resumBtn.type = "button";
          resumBtn.className = "titsai-btn-secondary";
          resumBtn.setAttribute("data-tits-ai-mod", "true");
          resumBtn.setAttribute("data-tits-hypa-resummarize", "true");
          resumBtn.textContent = "Re-summarize Selected (" + hypaMgmtSelectedIndices.length + ")";
          resumBtn.addEventListener("click", async function () {
            if (!hypaMgmtCharId || hypaMgmtSelectedIndices.length === 0) return;
            var st = getConfigState();
            var hp = getActiveHypaPreset(st);
            if (typeof cfg.onResummarizeSelected === "function") {
              await cfg.onResummarizeSelected(hypaMgmtCharId, hypaMgmtSelectedIndices.slice(), hp);
            } else if (typeof cfg.completeChat === "function") {
              await hypa.resummarizeSelected(hypaMgmtCharId, hypaMgmtSelectedIndices.slice(), {
                preset: hp,
                completeChat: cfg.completeChat,
              });
            }
            hypaMgmtSelectedIndices = [];
            renderMgmt();
          });

          var rebuildBtn = doc.createElement("button");
          rebuildBtn.type = "button";
          rebuildBtn.className = "titsai-btn-secondary";
          rebuildBtn.setAttribute("data-tits-ai-mod", "true");
          rebuildBtn.setAttribute("data-tits-hypa-rebuild-index", "true");
          rebuildBtn.textContent = "Rebuild Local Index";
          rebuildBtn.addEventListener("click", function () {
            var charData = hypaMgmtCharId ? hypa.getCharacterData(hypaMgmtCharId) : null;
            var docs = charData && Array.isArray(charData.summaries) ? charData.summaries : [];
            if (LocalRetrieval && typeof LocalRetrieval.createIndex === "function") {
              var idx = LocalRetrieval.createIndex(docs);
              hypaMgmtIndexCount = idx.size();
            }
            renderMgmt();
          });

          topCtrl.appendChild(sumNowBtn);
          topCtrl.appendChild(resumBtn);
          topCtrl.appendChild(rebuildBtn);
          body.appendChild(topCtrl);

          if (hypaMgmtIndexCount > 0) {
            var idxNote = doc.createElement("div");
            idxNote.style.fontSize = "11px";
            idxNote.style.color = "#9ff0b8";
            idxNote.style.marginBottom = "6px";
            idxNote.textContent = "Local Retrieval Index rebuilt (" + hypaMgmtIndexCount + " chunks).";
            body.appendChild(idxNote);
          }

          var cData = hypaMgmtCharId ? hypa.getCharacterData(hypaMgmtCharId) : null;
          if (!cData) return;

          // Metrics badges
          var m = cData.metrics || {};
          var mBar = makeRow(6);
          mBar.style.marginBottom = "8px";
          [
            { k: "lastImportantSummaries", label: "Important" },
            { k: "lastRecentSummaries", label: "Recent" },
            { k: "lastSimilarSummaries", label: "Similar" },
            { k: "lastRandomSummaries", label: "Random" },
          ].forEach(function (info) {
            var badge = doc.createElement("span");
            badge.className = "titsai-badge";
            badge.setAttribute("data-tits-hypa-metric", info.label.toLowerCase());
            var arr = Array.isArray(m[info.k]) ? m[info.k] : [];
            badge.textContent = info.label + ": [" + arr.join(",") + "]";
            mBar.appendChild(badge);
          });
          body.appendChild(mBar);

          // Category creator
          var catRow = makeRow(6);
          catRow.style.marginBottom = "10px";
          var catIn = doc.createElement("input");
          catIn.type = "text";
          catIn.placeholder = "New category name...";
          catIn.setAttribute("data-tits-ai-mod", "true");
          var catBtn = doc.createElement("button");
          catBtn.type = "button";
          catBtn.className = "titsai-btn-secondary";
          catBtn.setAttribute("data-tits-ai-mod", "true");
          catBtn.textContent = "+ Category";
          catBtn.addEventListener("click", function () {
            var nm = String(catIn.value || "").trim();
            if (!nm) return;
            hypa.addCategory(hypaMgmtCharId, { id: nm.toLowerCase().replace(/\s+/g, "_"), name: nm });
            renderMgmt();
          });
          catRow.appendChild(catIn);
          catRow.appendChild(catBtn);
          body.appendChild(catRow);

          // Summaries List
          var sums = Array.isArray(cData.summaries) ? cData.summaries : [];
          if (sums.length === 0) {
            var emptySums = doc.createElement("div");
            emptySums.style.color = "#9ab0d1";
            emptySums.textContent =
              "No summary chunks yet (chatLog turns: " +
              (cData.chatLog ? cData.chatLog.length : 0) +
              ").";
            body.appendChild(emptySums);
            return;
          }

          var sourceByIdx = Object.create(null);
          (m.lastImportantSummaries || []).forEach(function (idx) { sourceByIdx[idx] = "important"; });
          (m.lastRecentSummaries || []).forEach(function (idx) { sourceByIdx[idx] = "recent"; });
          (m.lastSimilarSummaries || []).forEach(function (idx) { sourceByIdx[idx] = "similar"; });
          (m.lastRandomSummaries || []).forEach(function (idx) { sourceByIdx[idx] = "random"; });

          sums.forEach(function (sum, idx) {
            var card = doc.createElement("div");
            card.setAttribute("data-tits-hypa-chunk", String(idx));
            card.style.padding = "8px";
            card.style.marginBottom = "8px";
            card.style.background = "#1e2636";
            card.style.border = sum.isImportant ? "1px solid #8D31B0" : "1px solid #3D5174";
            card.style.borderRadius = "6px";

            var rowTop = makeRow(6);
            rowTop.style.marginBottom = "6px";

            var selCb = doc.createElement("input");
            selCb.type = "checkbox";
            selCb.setAttribute("data-tits-ai-mod", "true");
            selCb.checked = hypaMgmtSelectedIndices.indexOf(idx) !== -1;
            selCb.addEventListener("change", function () {
              if (selCb.checked) {
                if (hypaMgmtSelectedIndices.indexOf(idx) === -1) hypaMgmtSelectedIndices.push(idx);
              } else {
                hypaMgmtSelectedIndices = hypaMgmtSelectedIndices.filter(function (x) {
                  return x !== idx;
                });
              }
              resumBtn.textContent = "Re-summarize Selected (" + hypaMgmtSelectedIndices.length + ")";
            });

            var idxLbl = doc.createElement("strong");
            idxLbl.textContent = "#" + idx;

            if (sourceByIdx[idx]) {
              var srcB = doc.createElement("span");
              srcB.className = "titsai-badge titsai-badge-purple";
              srcB.textContent = sourceByIdx[idx];
              rowTop.appendChild(srcB);
            }

            var pinBtn = doc.createElement("button");
            pinBtn.type = "button";
            pinBtn.className = sum.isImportant ? "titsai-btn-primary" : "titsai-btn-secondary";
            pinBtn.setAttribute("data-tits-ai-mod", "true");
            pinBtn.setAttribute("data-tits-hypa-pin", String(idx));
            pinBtn.style.fontSize = "11px";
            pinBtn.textContent = sum.isImportant ? "★ Pinned" : "☆ Pin Important";
            pinBtn.addEventListener("click", function () {
              hypa.toggleImportant(hypaMgmtCharId, idx);
              renderMgmt();
            });

            var catSel = doc.createElement("select");
            catSel.setAttribute("data-tits-ai-mod", "true");
            (cData.categories || []).forEach(function (cat) {
              var o = doc.createElement("option");
              o.value = cat.id;
              o.textContent = cat.name;
              if (sum.categoryId === cat.id) o.selected = true;
              catSel.appendChild(o);
            });
            catSel.addEventListener("change", function () {
              hypa.setCategory(hypaMgmtCharId, idx, catSel.value);
            });

            var delSumBtn = doc.createElement("button");
            delSumBtn.type = "button";
            delSumBtn.className = "titsai-btn-danger";
            delSumBtn.setAttribute("data-tits-ai-mod", "true");
            delSumBtn.setAttribute("data-tits-hypa-delete", String(idx));
            delSumBtn.style.marginLeft = "auto";
            delSumBtn.style.fontSize = "11px";
            delSumBtn.textContent = "Delete";
            delSumBtn.addEventListener("click", function () {
              hypa.deleteSummary(hypaMgmtCharId, idx);
              renderMgmt();
            });

            rowTop.appendChild(selCb);
            rowTop.appendChild(idxLbl);
            rowTop.appendChild(pinBtn);
            rowTop.appendChild(catSel);
            rowTop.appendChild(delSumBtn);

            var txtArea = doc.createElement("textarea");
            txtArea.rows = 3;
            txtArea.style.width = "100%";
            txtArea.setAttribute("data-tits-ai-mod", "true");
            txtArea.setAttribute("data-tits-hypa-edit-text", String(idx));
            txtArea.value = sum.text || "";
            txtArea.addEventListener("change", function () {
              hypa.editSummary(hypaMgmtCharId, idx, { text: txtArea.value });
            });

            card.appendChild(rowTop);
            card.appendChild(txtArea);
            body.appendChild(card);
          });
        }

        modal.appendChild(hdr);
        modal.appendChild(body);
        backdrop.appendChild(modal);
        installIsolation(backdrop);

        var host = getHost();
        if (host && typeof host.appendChild === "function") {
          host.appendChild(backdrop);
        }
        hypaMgmtBackdropEl = backdrop;
        renderMgmt();
        return backdrop;
      }

      // ---- Tab 3: Other Bot (HypaV3) ----

      function renderHypaV3Tab(state) {
        var wrap = doc.createElement("div");
        var bridge = getBridge();
        if (!Array.isArray(state.hypav3Presets) || state.hypav3Presets.length === 0) {
          state.hypav3Presets = [HypaV3Engine ? HypaV3Engine.createDefaultPreset("Default HypaV3") : { id: "default", name: "Default HypaV3", settings: {} }];
        }
        var active = getActiveHypaPreset(state);
        if (active && !active.settings) active.settings = {};

        wrap.appendChild(makeSectionTitle("HypaMemory v3 Presets (.json)"));
        var topRow = makeRow(6);

        var presetSel = doc.createElement("select");
        presetSel.setAttribute("data-tits-ai-mod", "true");
        presetSel.setAttribute("data-tits-studio-hypa-select", "true");
        state.hypav3Presets.forEach(function (hp) {
          var key = hp.id || hp.name;
          var o = doc.createElement("option");
          o.value = key;
          o.textContent = hp.name || key;
          if (active && (active.id || active.name) === key) o.selected = true;
          presetSel.appendChild(o);
        });
        presetSel.addEventListener("change", function () {
          state.activeHypaPresetId = presetSel.value;
          persistConfig({ activeHypaPresetId: state.activeHypaPresetId });
          renderContent();
        });

        var impBtn = doc.createElement("button");
        impBtn.type = "button";
        impBtn.className = "titsai-btn-secondary";
        impBtn.setAttribute("data-tits-ai-mod", "true");
        impBtn.setAttribute("data-tits-studio-hypa-import", "true");
        impBtn.textContent = ".json Import";
        impBtn.addEventListener("click", async function () {
          if (!bridge || typeof bridge.importHypaPreset !== "function") return;
          var res = await bridge.importHypaPreset();
          if (res && res.imported && res.preset) {
            var norm = HypaV3Engine
              ? HypaV3Engine.importPresetJson(res.preset)
              : res.preset;
            norm.id = norm.id || "hypa_" + Date.now();
            state.hypav3Presets.push(norm);
            state.activeHypaPresetId = norm.id;
            await persistConfig({
              hypav3Presets: state.hypav3Presets,
              activeHypaPresetId: norm.id,
            });
            statusBannerText = "Imported HypaV3 preset: " + norm.name;
            renderContent();
          }
        });

        var expBtn = doc.createElement("button");
        expBtn.type = "button";
        expBtn.className = "titsai-btn-secondary";
        expBtn.setAttribute("data-tits-ai-mod", "true");
        expBtn.setAttribute("data-tits-studio-hypa-export", "true");
        expBtn.textContent = ".json Export";
        expBtn.addEventListener("click", async function () {
          if (!active || !bridge || typeof bridge.exportHypaPreset !== "function") return;
          var payload = HypaV3Engine ? HypaV3Engine.exportPresetObject(active) : active;
          var res = await bridge.exportHypaPreset(payload);
          if (res && res.exported) {
            statusBannerText = "Exported HypaV3 preset to " + res.filePath;
            renderContent();
          }
        });

        var mgmtBtn = doc.createElement("button");
        mgmtBtn.type = "button";
        mgmtBtn.className = "titsai-btn-primary";
        mgmtBtn.setAttribute("data-tits-ai-mod", "true");
        mgmtBtn.setAttribute("data-tits-studio-hypa-manage", "true");
        mgmtBtn.style.marginLeft = "auto";
        mgmtBtn.textContent = "🧠 Open HypaMemory Manager";
        mgmtBtn.addEventListener("click", function () {
          openHypaManagementModal();
        });

        topRow.appendChild(presetSel);
        topRow.appendChild(impBtn);
        topRow.appendChild(expBtn);
        topRow.appendChild(mgmtBtn);
        wrap.appendChild(topRow);

        if (active) {
          var s = active.settings;
          wrap.appendChild(makeSectionTitle("HypaV3 Prompts & Ratios"));

          var sumLbl = doc.createElement("div");
          sumLbl.style.fontSize = "12px";
          sumLbl.textContent = "summarizationPrompt:";
          var sumArea = doc.createElement("textarea");
          sumArea.rows = 3;
          sumArea.style.width = "100%";
          sumArea.setAttribute("data-tits-ai-mod", "true");
          sumArea.setAttribute("data-tits-studio-hypa-sum-prompt", "true");
          sumArea.value = s.summarizationPrompt || "";
          sumArea.addEventListener("change", function () {
            s.summarizationPrompt = sumArea.value;
            persistConfig({ hypav3Presets: state.hypav3Presets });
          });

          var resumLbl = doc.createElement("div");
          resumLbl.style.fontSize = "12px";
          resumLbl.style.marginTop = "6px";
          resumLbl.textContent = "reSummarizationPrompt:";
          var resumArea = doc.createElement("textarea");
          resumArea.rows = 3;
          resumArea.style.width = "100%";
          resumArea.setAttribute("data-tits-ai-mod", "true");
          resumArea.setAttribute("data-tits-studio-hypa-resum-prompt", "true");
          resumArea.value = s.reSummarizationPrompt || "";
          resumArea.addEventListener("change", function () {
            s.reSummarizationPrompt = resumArea.value;
            persistConfig({ hypav3Presets: state.hypav3Presets });
          });

          wrap.appendChild(sumLbl);
          wrap.appendChild(sumArea);
          wrap.appendChild(resumLbl);
          wrap.appendChild(resumArea);

          var numGrid = doc.createElement("div");
          numGrid.style.display = "grid";
          numGrid.style.gridTemplateColumns = "1fr 1fr";
          numGrid.style.gap = "8px";
          numGrid.style.marginTop = "10px";

          [
            { key: "memoryTokensRatio", step: "0.05" },
            { key: "extraSummarizationRatio", step: "0.05" },
            { key: "maxChatsPerSummary", step: "1" },
            { key: "recentMemoryRatio", step: "0.05" },
            { key: "similarMemoryRatio", step: "0.05" },
            { key: "queryChatCount", step: "1" },
          ].forEach(function (nf) {
            var lbl = doc.createElement("label");
            lbl.style.display = "flex";
            lbl.style.justifyContent = "space-between";
            lbl.style.alignItems = "center";
            lbl.style.fontSize = "12px";
            lbl.textContent = nf.key;
            var inp = doc.createElement("input");
            inp.type = "number";
            inp.step = nf.step;
            inp.style.width = "80px";
            inp.setAttribute("data-tits-ai-mod", "true");
            inp.setAttribute("data-tits-hypa-field", nf.key);
            inp.value = s[nf.key] !== undefined ? String(s[nf.key]) : "0";
            inp.addEventListener("change", function () {
              s[nf.key] = Number(inp.value);
              persistConfig({ hypav3Presets: state.hypav3Presets });
            });
            lbl.appendChild(inp);
            numGrid.appendChild(lbl);
          });

          // summaryChunkSeparator
          var sepLbl = doc.createElement("label");
          sepLbl.style.display = "flex";
          sepLbl.style.justifyContent = "space-between";
          sepLbl.style.alignItems = "center";
          sepLbl.style.fontSize = "12px";
          sepLbl.textContent = "summaryChunkSeparator";
          var sepIn = doc.createElement("input");
          sepIn.type = "text";
          sepIn.style.width = "80px";
          sepIn.setAttribute("data-tits-ai-mod", "true");
          sepIn.value = s.summaryChunkSeparator !== undefined ? String(s.summaryChunkSeparator) : "\n\n";
          sepIn.addEventListener("change", function () {
            s.summaryChunkSeparator = sepIn.value;
            persistConfig({ hypav3Presets: state.hypav3Presets });
          });
          sepLbl.appendChild(sepIn);
          numGrid.appendChild(sepLbl);

          wrap.appendChild(numGrid);

          var boolGrid = doc.createElement("div");
          boolGrid.style.display = "flex";
          boolGrid.style.flexDirection = "column";
          boolGrid.style.gap = "5px";
          boolGrid.style.marginTop = "10px";
          [
            "doNotSummarizeUserMessage",
            "enableSimilarityCorrection",
            "preserveOrphanedMemory",
            "alwaysToggleOn",
          ].forEach(function (bk) {
            var lbl = doc.createElement("label");
            lbl.style.display = "flex";
            lbl.style.alignItems = "center";
            lbl.style.gap = "6px";
            lbl.style.fontSize = "12px";
            var cb = doc.createElement("input");
            cb.type = "checkbox";
            cb.setAttribute("data-tits-ai-mod", "true");
            cb.setAttribute("data-tits-hypa-field", bk);
            cb.checked = Boolean(s[bk]);
            cb.addEventListener("change", function () {
              s[bk] = Boolean(cb.checked);
              persistConfig({ hypav3Presets: state.hypav3Presets });
            });
            lbl.appendChild(cb);
            lbl.appendChild(doc.createTextNode(bk));
            boolGrid.appendChild(lbl);
          });
          wrap.appendChild(boolGrid);
        }

        return wrap;
      }

      // ---- Tab 4: Inspector ----

      function renderInspectorTab() {
        var wrap = doc.createElement("div");
        var payload =
          typeof cfg.getInspectorPayload === "function"
            ? cfg.getInspectorPayload()
            : { messages: [], trace: [], warnings: [] };

        if (InspectorModal && typeof InspectorModal.renderInspectorView === "function") {
          InspectorModal.renderInspectorView(wrap, payload, {
            document: doc,
            onResend: function (editedMessages) {
              if (typeof cfg.onInspectorResend === "function") {
                cfg.onInspectorResend(editedMessages);
              }
            },
          });
        }
        return wrap;
      }

      // ---- Tab 5: Profiles / Relations ----

      function renderProfilesTab() {
        var wrap = doc.createElement("div");
        var bridge = getBridge();
        var ledger = cfg.worldLedger;
        var profilesMap = typeof cfg.getProfiles === "function" ? cfg.getProfiles() : {};
        var charKeys = Object.keys(profilesMap || {});

        if (!selectedProfileCharId && charKeys.length > 0) {
          selectedProfileCharId = charKeys[0];
        }

        wrap.appendChild(makeSectionTitle("Characters, Conditional Preview & Dynamic Profile"));
        var searchRow = makeRow(6);
        var searchIn = doc.createElement("input");
        searchIn.type = "text";
        searchIn.placeholder = "Search character...";
        searchIn.value = profileSearch;
        searchIn.setAttribute("data-tits-ai-mod", "true");
        searchIn.setAttribute("data-tits-studio-profile-search", "true");
        searchIn.addEventListener("input", function () {
          profileSearch = searchIn.value || "";
          renderContent();
        });

        var q = profileSearch.trim().toLowerCase();
        var filtered = charKeys.filter(function (k) {
          if (!q) return true;
          var p = profilesMap[k];
          var nm = (p && ((p.base && p.base.displayName) || p.shortName)) || k;
          return k.toLowerCase().indexOf(q) !== -1 || String(nm).toLowerCase().indexOf(q) !== -1;
        });

        var charSel = doc.createElement("select");
        charSel.setAttribute("data-tits-ai-mod", "true");
        charSel.setAttribute("data-tits-studio-profile-select", "true");
        filtered.slice(0, 100).forEach(function (k) {
          var p = profilesMap[k];
          var o = doc.createElement("option");
          o.value = k;
          o.textContent = ((p && ((p.base && p.base.displayName) || p.shortName)) || k) + " (" + k + ")";
          if (k === selectedProfileCharId) o.selected = true;
          charSel.appendChild(o);
        });
        charSel.addEventListener("change", function () {
          selectedProfileCharId = charSel.value;
          renderContent();
        });

        searchRow.appendChild(searchIn);
        searchRow.appendChild(charSel);
        wrap.appendChild(searchRow);

        var prof = selectedProfileCharId ? profilesMap[selectedProfileCharId] : null;
        if (!prof && selectedProfileCharId) {
          prof = { charId: selectedProfileCharId, base: { displayName: selectedProfileCharId } };
        }

        if (prof) {
          // Compiled preview
          if (ProfileCompiler && typeof ProfileCompiler.compileProfile === "function") {
            var dyn = ledger && typeof ledger.getDynamicProfile === "function"
              ? ledger.getDynamicProfile(prof.charId)
              : null;
            var compileCtx = {
              flags: (cfg.win && cfg.win.flags) || {},
              dynamicProfiles: ledger ? ledger.getAllDynamicProfiles() : {},
              quests: ledger ? ledger.listQuests() : [],
              items: ledger ? ledger.listItems() : [],
              traits: ledger ? ledger.listTraits() : [],
            };
            var compiled = ProfileCompiler.compileProfile(prof, compileCtx, {
              extensionRegistry: ExtensionRegistry,
              dynamicProfile: dyn,
            });
            var prevArea = doc.createElement("textarea");
            prevArea.readOnly = true;
            prevArea.rows = 6;
            prevArea.style.width = "100%";
            prevArea.style.marginTop = "8px";
            prevArea.style.fontSize = "11px";
            prevArea.setAttribute("data-tits-ai-mod", "true");
            prevArea.setAttribute("data-tits-studio-profile-preview", "true");
            prevArea.value = compiled.text || "";
            wrap.appendChild(prevArea);
          }

          // Dynamic Profile 3 metrics + AlertQueue
          if (ledger) {
            wrap.appendChild(makeSectionTitle("Dynamic Profile (Impression / Credibility / Deference & AlertQueue)"));
            var dynProf = ledger.getDynamicProfile(prof.charId) || {
              impression: 0,
              credibility: 0,
              deference: 0,
              alertQueue: [],
            };
            var mRow = makeRow(8);
            ["impression", "credibility", "deference"].forEach(function (mk) {
              var lbl = doc.createElement("label");
              lbl.style.fontSize = "12px";
              lbl.textContent = mk + ": ";
              var inp = doc.createElement("input");
              inp.type = "number";
              inp.min = "-100";
              inp.max = "100";
              inp.style.width = "64px";
              inp.setAttribute("data-tits-ai-mod", "true");
              inp.setAttribute("data-tits-studio-metric", mk);
              inp.value = String(dynProf[mk] || 0);
              inp.addEventListener("change", function () {
                var patch = {};
                patch[mk] = Number(inp.value);
                ledger.setRelation(prof.charId, patch);
                renderContent();
              });
              lbl.appendChild(inp);
              mRow.appendChild(lbl);
            });
            wrap.appendChild(mRow);

            var alerts = Array.isArray(dynProf.alertQueue) ? dynProf.alertQueue : [];
            var alertRow = makeRow(6);
            alertRow.style.marginTop = "6px";
            var alertSpan = doc.createElement("span");
            alertSpan.style.fontSize = "12px";
            alertSpan.textContent = "Alerts (" + alerts.length + "): " +
              (alerts.length > 0
                ? alerts.map(function (a) { return a.message || a.id; }).join(" | ")
                : "None");
            alertRow.appendChild(alertSpan);
            if (alerts.length > 0) {
              var clrAlertBtn = doc.createElement("button");
              clrAlertBtn.type = "button";
              clrAlertBtn.className = "titsai-btn-secondary";
              clrAlertBtn.setAttribute("data-tits-ai-mod", "true");
              clrAlertBtn.textContent = "Clear Alerts";
              clrAlertBtn.addEventListener("click", function () {
                ledger.clearAlert(prof.charId);
                renderContent();
              });
              alertRow.appendChild(clrAlertBtn);
            }
            wrap.appendChild(alertRow);
          }

          // User Profile Override Editor
          wrap.appendChild(makeSectionTitle("User Profile Override"));
          var ovArea = doc.createElement("textarea");
          ovArea.rows = 3;
          ovArea.style.width = "100%";
          ovArea.placeholder = "Custom notes / override lines...";
          ovArea.setAttribute("data-tits-ai-mod", "true");
          ovArea.value =
            (prof.base && Array.isArray(prof.base.notes) ? prof.base.notes.join("\n") : "") || "";
          wrap.appendChild(ovArea);

          var saveProfBtn = doc.createElement("button");
          saveProfBtn.type = "button";
          saveProfBtn.className = "titsai-btn-primary";
          saveProfBtn.setAttribute("data-tits-ai-mod", "true");
          saveProfBtn.style.marginTop = "6px";
          saveProfBtn.textContent = "Save User Override";
          saveProfBtn.addEventListener("click", async function () {
            prof.base = prof.base || {};
            prof.base.notes = ovArea.value
              .split("\n")
              .map(function (x) {
                return x.trim();
              })
              .filter(Boolean);
            if (bridge && typeof bridge.saveUserProfile === "function") {
              await bridge.saveUserProfile(prof);
              statusBannerText = "Saved user profile override for " + prof.charId;
              renderContent();
            }
          });
          wrap.appendChild(saveProfBtn);
        }

        return wrap;
      }

      // ---- Tab 6: Diagnostics / Saves ----

      function renderDiagnosticsTab(state) {
        var wrap = doc.createElement("div");
        var bridge = getBridge();
        var win = cfg.win || (typeof window !== "undefined" ? window : globalThis);
        var fp =
          StateReader && typeof StateReader.computeSaveFingerprint === "function"
            ? StateReader.computeSaveFingerprint(win)
            : "unknown";
        var titsVer =
          (win && win.game && win.game.version) ||
          (win && win.VERSION) ||
          "0.9.170";

        wrap.appendChild(makeSectionTitle("Runtime & Save Diagnostics"));
        var info = doc.createElement("div");
        info.style.fontSize = "12px";
        info.style.lineHeight = "1.5";
        info.style.marginBottom = "8px";
        info.textContent =
          "TiTS Version: " +
          titsVer +
          " | Mod Bridge: " +
          (bridge ? bridge.version || "1.0.0" : "none") +
          " | Save Fingerprint: " +
          fp +
          " | DataDir: " +
          (state.dataDir || "(default)");
        wrap.appendChild(info);

        var btnRow = makeRow(6);
        var refreshSnapsBtn = doc.createElement("button");
        refreshSnapsBtn.type = "button";
        refreshSnapsBtn.className = "titsai-btn-secondary";
        refreshSnapsBtn.setAttribute("data-tits-ai-mod", "true");
        refreshSnapsBtn.textContent = "Refresh Snapshots";
        refreshSnapsBtn.addEventListener("click", async function () {
          if (bridge && typeof bridge.listSnapshots === "function") {
            cachedSnapshots = (await bridge.listSnapshots()) || [];
            renderContent();
          }
        });

        var expSnapsBtn = doc.createElement("button");
        expSnapsBtn.type = "button";
        expSnapsBtn.className = "titsai-btn-secondary";
        expSnapsBtn.setAttribute("data-tits-ai-mod", "true");
        expSnapsBtn.textContent = "Export Snapshots";
        expSnapsBtn.addEventListener("click", async function () {
          if (bridge && typeof bridge.exportSnapshots === "function") {
            var r = await bridge.exportSnapshots();
            if (r && r.exported) statusBannerText = "Exported " + r.count + " snapshots.";
            renderContent();
          }
        });

        var impSnapsBtn = doc.createElement("button");
        impSnapsBtn.type = "button";
        impSnapsBtn.className = "titsai-btn-secondary";
        impSnapsBtn.setAttribute("data-tits-ai-mod", "true");
        impSnapsBtn.textContent = "Import Snapshots";
        impSnapsBtn.addEventListener("click", async function () {
          if (bridge && typeof bridge.importSnapshots === "function") {
            var r = await bridge.importSnapshots();
            statusBannerText = "Imported " + ((r && r.imported) || 0) + " snapshots.";
            renderContent();
          }
        });

        var openDirBtn = doc.createElement("button");
        openDirBtn.type = "button";
        openDirBtn.className = "titsai-btn-primary";
        openDirBtn.setAttribute("data-tits-ai-mod", "true");
        openDirBtn.textContent = "Open Data Folder";
        openDirBtn.addEventListener("click", async function () {
          if (bridge && typeof bridge.openDataDir === "function") {
            await bridge.openDataDir();
          }
        });

        btnRow.appendChild(refreshSnapsBtn);
        btnRow.appendChild(expSnapsBtn);
        btnRow.appendChild(impSnapsBtn);
        btnRow.appendChild(openDirBtn);
        wrap.appendChild(btnRow);

        if (cachedSnapshots.length > 0) {
          var snapListEl = doc.createElement("div");
          snapListEl.style.marginTop = "8px";
          snapListEl.style.fontSize = "11px";
          cachedSnapshots.slice(0, 15).forEach(function (sn) {
            var line = doc.createElement("div");
            line.textContent =
              "• " + (sn.fingerprint || "").slice(0, 12) + "... (" + (sn.source || "save") + ")";
            snapListEl.appendChild(line);
          });
          wrap.appendChild(snapListEl);
        }

        // ExtensionRegistry active providers
        wrap.appendChild(makeSectionTitle("Active ExtensionRegistry Providers"));
        var exts =
          ExtensionRegistry && typeof ExtensionRegistry.listExtensions === "function"
            ? ExtensionRegistry.listExtensions()
            : [];
        var extDiv = doc.createElement("div");
        extDiv.style.fontSize = "12px";
        extDiv.textContent =
          exts.length === 0
            ? "No external ExtensionProviders registered (Phase 1 standalone mode)."
            : exts
                .map(function (e) {
                  return e.id + " (" + e.name + ", priority " + e.priority + ")";
                })
                .join(", ");
        wrap.appendChild(extDiv);

        return wrap;
      }

      function renderContent() {
        if (!doc || !contentEl) return;
        while (contentEl.firstChild) {
          contentEl.removeChild(contentEl.firstChild);
        }

        Object.keys(navBtns).forEach(function (k) {
          navBtns[k].className =
            activeTab === k ? "titsai-btn-primary" : "titsai-btn-secondary";
        });

        if (statusBannerText) {
          var banner = doc.createElement("div");
          banner.style.padding = "6px 10px";
          banner.style.marginBottom = "8px";
          banner.style.background = "rgba(141, 49, 176, 0.25)";
          banner.style.border = "1px solid #8D31B0";
          banner.style.borderRadius = "5px";
          banner.style.fontSize = "12px";
          banner.textContent = statusBannerText;
          contentEl.appendChild(banner);
        }

        var state = getConfigState();
        var viewEl = null;
        if (activeTab === "chatbot") viewEl = renderChatBotTab(state);
        else if (activeTab === "persona") viewEl = renderPersonaTab(state);
        else if (activeTab === "hypav3") viewEl = renderHypaV3Tab(state);
        else if (activeTab === "inspector") viewEl = renderInspectorTab();
        else if (activeTab === "profiles") viewEl = renderProfilesTab();
        else if (activeTab === "diagnostics") viewEl = renderDiagnosticsTab(state);

        if (viewEl) contentEl.appendChild(viewEl);
      }

      function buildDom() {
        if (!doc || backdropEl) return backdropEl;
        if (HudToolbar && typeof HudToolbar.ensureBaseStyles === "function") {
          HudToolbar.ensureBaseStyles(doc);
        }

        backdropEl = doc.createElement("div");
        backdropEl.className = "titsai-modal-backdrop";
        backdropEl.setAttribute("data-tits-ai-mod", "true");
        backdropEl.setAttribute("data-tits-modal", "ai-studio");
        backdropEl.style.display = "none";

        var modal = doc.createElement("div");
        modal.className = "titsai-modal";
        modal.setAttribute("data-tits-ai-mod", "true");
        modal.style.width = "min(960px, 96vw)";
        modal.style.height = "min(86vh, 780px)";

        var hdr = doc.createElement("div");
        hdr.className = "titsai-panel-hdr";
        var title = doc.createElement("span");
        title.textContent = "⚙️ TiTS AI Studio (F9)";
        var closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "titsai-btn-secondary";
        closeBtn.setAttribute("data-tits-ai-mod", "true");
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", function () {
          hide();
          if (typeof cfg.onClose === "function") cfg.onClose();
        });
        hdr.appendChild(title);
        hdr.appendChild(closeBtn);

        var split = doc.createElement("div");
        split.style.display = "flex";
        split.style.flex = "1";
        split.style.minHeight = "0";

        var sidebar = doc.createElement("div");
        sidebar.style.width = "170px";
        sidebar.style.background = "#232c3d";
        sidebar.style.borderRight = "1px solid #3D5174";
        sidebar.style.padding = "10px 8px";
        sidebar.style.display = "flex";
        sidebar.style.flexDirection = "column";
        sidebar.style.gap = "6px";

        var navSpecs = [
          { id: "chatbot", label: "채팅 봇" },
          { id: "persona", label: "페르소나" },
          { id: "hypav3", label: "기타 봇 (HypaV3)" },
          { id: "inspector", label: "Inspector" },
          { id: "profiles", label: "프로필/관계" },
          { id: "diagnostics", label: "진단/세이브" },
        ];

        navSpecs.forEach(function (ns) {
          var b = doc.createElement("button");
          b.type = "button";
          b.className = "titsai-btn-secondary";
          b.setAttribute("data-tits-ai-mod", "true");
          b.setAttribute("data-tits-studio-tab", ns.id);
          b.style.textAlign = "left";
          b.textContent = ns.label;
          b.addEventListener("click", function () {
            activeTab = ns.id;
            statusBannerText = "";
            renderContent();
          });
          navBtns[ns.id] = b;
          sidebar.appendChild(b);
        });

        contentEl = doc.createElement("div");
        contentEl.style.flex = "1";
        contentEl.style.padding = "12px 16px";
        contentEl.style.overflowY = "auto";

        split.appendChild(sidebar);
        split.appendChild(contentEl);

        modal.appendChild(hdr);
        modal.appendChild(split);
        backdropEl.appendChild(modal);

        removeIsolation = installIsolation(backdropEl);

        var host = getHost();
        if (host && typeof host.appendChild === "function") {
          host.appendChild(backdropEl);
        }
        return backdropEl;
      }

      function show(tabId) {
        if (!backdropEl) buildDom();
        if (tabId) activeTab = tabId;
        visible = true;
        if (backdropEl && backdropEl.style) backdropEl.style.display = "flex";
        renderContent();
      }

      function hide() {
        visible = false;
        closeHypaManagementModal();
        if (backdropEl && backdropEl.style) backdropEl.style.display = "none";
      }

      function toggle(tabId) {
        if (visible && (!tabId || tabId === activeTab)) hide();
        else show(tabId);
      }

      function destroy() {
        closeHypaManagementModal();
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
        navBtns = {};
        visible = false;
      }

      return {
        mount: buildDom,
        show: show,
        hide: hide,
        toggle: toggle,
        isVisible: function () {
          return visible;
        },
        setActiveTab: function (tabId) {
          activeTab = tabId;
          if (visible) renderContent();
        },
        getActiveTab: function () {
          return activeTab;
        },
        openHypaManagementModal: openHypaManagementModal,
        closeHypaManagementModal: closeHypaManagementModal,
        destroy: destroy,
        getRootElement: function () {
          return backdropEl;
        },
      };
    }

    return {
      createStudioModal: createStudioModal,
    };
  }
);
