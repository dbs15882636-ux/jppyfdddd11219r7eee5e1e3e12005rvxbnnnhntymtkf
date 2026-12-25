(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("../core/extension-registry.js"),
      require("../core/hypav3-engine.js"),
      require("../core/wardrobe-store.js"),
      require("../core/world-ledger.js"),
      require("../core/risu-prompt-engine.js"),
      require("../core/session-controller.js"),
      require("./state-reader.js"),
      require("./wardrobe-watcher.js"),
      require("./scene-detector.js"),
      require("./ui-adapter.js"),
      require("./save-hook.js"),
      require("../ui/hud-toolbar.js"),
      require("../ui/chat-bar.js"),
      require("../ui/wardrobe-drawer.js"),
      require("../ui/ledger-drawer.js"),
      require("../ui/inspector-modal.js"),
      require("../ui/studio-modal.js")
    );
  } else {
    root.TiTSAI = root.TiTSAI || {};
    var mod = factory(
      root.TiTSAI.ExtensionRegistry,
      root.TiTSAI.HypaV3Engine,
      root.TiTSAI.WardrobeStore,
      root.TiTSAI.WorldLedger,
      root.TiTSAI.RisuPromptEngine,
      root.TiTSAI.SessionController,
      root.TiTSAI.StateReader,
      root.TiTSAI.WardrobeWatcher,
      root.TiTSAI.SceneDetector,
      root.TiTSAI.UIAdapter,
      root.TiTSAI.SaveHook,
      root.TiTSAI.HudToolbar,
      root.TiTSAI.ChatBar,
      root.TiTSAI.WardrobeDrawer,
      root.TiTSAI.LedgerDrawer,
      root.TiTSAI.InspectorModal,
      root.TiTSAI.StudioModal
    );
    root.TiTSAI.Bootstrap = mod;
    if (!root.__TITS_AI_NO_AUTOBOOT__) {
      mod.autoBoot();
    }
  }
})(
  typeof globalThis !== "undefined" ? globalThis : this,
  function (
    ExtensionRegistry,
    HypaV3Engine,
    WardrobeStore,
    WorldLedger,
    RisuPromptEngine,
    SessionController,
    StateReader,
    WardrobeWatcher,
    SceneDetector,
    UIAdapter,
    SaveHook,
    HudToolbar,
    ChatBar,
    WardrobeDrawer,
    LedgerDrawer,
    InspectorModal,
    StudioModal
  ) {
    "use strict";

    var activeInstance = null;
    var autoBootTimer = null;
    var autoBootDomListener = null;
    var autoBootCancelled = false;

    function cancelAutoBoot() {
      autoBootCancelled = true;
      if (autoBootTimer !== null) {
        if (typeof clearTimeout === "function") {
          clearTimeout(autoBootTimer);
        }
        autoBootTimer = null;
      }
      if (
        autoBootDomListener &&
        typeof document !== "undefined" &&
        typeof document.removeEventListener === "function"
      ) {
        document.removeEventListener("DOMContentLoaded", autoBootDomListener);
        autoBootDomListener = null;
      }
    }

    function createDefaultConfig() {
      return {
        settings: {
          version: 1,
          stateExtractionMode: "inline",
          auxExtractionPrompt: RisuPromptEngine
            ? RisuPromptEngine.DEFAULT_AUX_EXTRACTION_PROMPT
            : "",
          autoSummarizeOnReturn: false,
          autoSummarizeOnFinish: true,
          activePresetId: "default",
          activePersonaId: "default",
          activeHypaPresetId: "default",
          hud: { toastDurationMs: 4000 },
          providers: {
            main: { kind: "copilot", model: "gpt-4o", sendSamplingParams: false },
            aux: { kind: "copilot", model: "gpt-4o-mini", sendSamplingParams: false },
          },
        },
        presets: {
          default: RisuPromptEngine
            ? RisuPromptEngine.createDefaultPreset()
            : { id: "default", name: "Default", promptTemplate: [] },
        },
        activePresetId: "default",
        personas: [
          { id: "default", username: "Captain", userNote: "", personaPrompt: "", userIcon: "" },
        ],
        activePersonaId: "default",
        hypav3Presets: [
          HypaV3Engine
            ? HypaV3Engine.createDefaultPreset("Default HypaV3")
            : { id: "default", name: "Default HypaV3", settings: {} },
        ],
        activeHypaPresetId: "default",
        hasMainToken: false,
        hasAuxToken: false,
        hasSharedToken: false,
      };
    }

    async function init(opts) {
      cancelAutoBoot();
      var options = opts && typeof opts === "object" ? opts : {};
      var win = options.win || (typeof window !== "undefined" ? window : globalThis);
      var doc = options.document || (win && win.document) || (typeof document !== "undefined" ? document : null);
      var titsAI = options.titsAI || (win && win.titsAI) || null;

      if (activeInstance && !options.allowMultiple) {
        activeInstance.destroy();
        activeInstance = null;
      }

      // 1. Load config & profiles via window.titsAI
      var configState = options.config ? Object.assign(createDefaultConfig(), options.config) : createDefaultConfig();
      var profilesMap = options.profiles && typeof options.profiles === "object" ? options.profiles : {};

      if (titsAI && typeof titsAI.getConfig === "function") {
        try {
          var loadedCfg = await titsAI.getConfig();
          if (loadedCfg && typeof loadedCfg === "object") {
            configState = Object.assign(configState, loadedCfg);
          }
        } catch (_err) {}
      }

      if (
        RisuPromptEngine &&
        typeof RisuPromptEngine.migrateDefaultLiveContextBlock === "function" &&
        configState.presets &&
        configState.presets.default
      ) {
        RisuPromptEngine.migrateDefaultLiveContextBlock(configState.presets.default);
      }

      if (titsAI && typeof titsAI.loadProfiles === "function") {
        try {
          var loadedProf = await titsAI.loadProfiles();
          if (loadedProf && loadedProf.profiles && typeof loadedProf.profiles === "object") {
            profilesMap = loadedProf.profiles;
          }
        } catch (_err) {}
      }

      function getActivePreset() {
        var presets = configState.presets || {};
        var id = configState.activePresetId || (configState.settings && configState.settings.activePresetId) || "default";
        return presets[id] || presets.default || Object.values(presets)[0];
      }

      function getActivePersona() {
        var list = Array.isArray(configState.personas) ? configState.personas : [];
        var id = configState.activePersonaId || (configState.settings && configState.settings.activePersonaId) || "default";
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === id) return list[i];
        }
        return list[0] || {};
      }

      function getActiveHypaPreset() {
        var list = Array.isArray(configState.hypav3Presets) ? configState.hypav3Presets : [];
        var id = configState.activeHypaPresetId || (configState.settings && configState.settings.activeHypaPresetId) || "default";
        for (var i = 0; i < list.length; i++) {
          if ((list[i].id || list[i].name) === id) return list[i];
        }
        return list[0];
      }

      // 2. Instantiate Core + Adapter Layers
      var hypaV3 = options.hypaV3 || HypaV3Engine.createHypaV3Engine();
      var wardrobe = options.wardrobeStore || WardrobeStore.createWardrobeStore();
      var ledger = options.worldLedger || WorldLedger.createWorldLedger();
      var uiAdapter = options.uiAdapter || UIAdapter.createUIAdapter(win);
      var lastInspectorPayload = { messages: [], trace: [], warnings: [], lastResponse: null };
      var activeRequestId = null;

      var hudToolbar = null;
      var chatBar = null;
      var wardrobeDrawer = null;
      var ledgerDrawer = null;
      var inspectorModal = null;
      var studioModal = null;

      function emitToast(toast) {
        if (hudToolbar && typeof hudToolbar.showToast === "function") {
          hudToolbar.showToast(toast);
        }
      }

      function syncHudActiveState() {
        if (!hudToolbar) return;
        hudToolbar.setActiveState({
          chat: Boolean(chatBar && chatBar.isVisible()),
          wardrobe: Boolean(wardrobeDrawer && wardrobeDrawer.isVisible()),
          ledger: Boolean(ledgerDrawer && ledgerDrawer.isVisible()),
          studio: Boolean(studioModal && studioModal.isVisible()),
        });
      }

      async function completeChatBridge(req) {
        var role = (req && req.role) || "main";
        var res;
        if (typeof options.completeChat === "function") {
          res = await options.completeChat(req);
        } else {
          if (!titsAI || typeof titsAI.completeChat !== "function") {
            throw new Error("window.titsAI.completeChat is unavailable.");
          }
          activeRequestId = req.requestId;
          res = await titsAI.completeChat(req.requestId, req.messages, {
            role: role,
            providerOverride: req.providerOverride,
          });
        }
        if (role === "main") {
          lastInspectorPayload = {
            messages: Array.isArray(req.messages) ? req.messages.slice() : [],
            trace: lastInspectorPayload.trace || [],
            warnings: lastInspectorPayload.warnings || [],
            lastResponse: res,
          };
        }
        if (res && res.ok === false) {
          throw new Error(res.error || "LLM request failed.");
        }
        return res;
      }

      var sessionController =
        options.sessionController ||
        SessionController.createSessionController({
          hypaV3: hypaV3,
          wardrobe: wardrobe,
          ledger: ledger,
          extensionRegistry: ExtensionRegistry,
          completeChat: completeChatBridge,
          getPreset: getActivePreset,
          getHypaPreset: getActiveHypaPreset,
          getPersona: getActivePersona,
          getStateExtractionMode: function () {
            return (configState.settings && configState.settings.stateExtractionMode) || "inline";
          },
          get auxExtractionPrompt() {
            return configState.settings && configState.settings.auxExtractionPrompt;
          },
          get auxConfigured() {
            var aux =
              configState.settings &&
              configState.settings.providers &&
              configState.settings.providers.aux;
            return Boolean(aux && aux.model);
          },
          onToast: function (toast) {
            emitToast(toast);
          },
          onWarning: function (msg) {
            emitToast({ type: "warning", title: "TiTS AI Notice", message: msg });
          },
        });

      var wardrobeWatcher =
        options.wardrobeWatcher ||
        WardrobeWatcher.createWardrobeWatcher({
          wardrobeStore: wardrobe,
          win: win,
          onLocksTriggered: function (locks) {
            for (var i = 0; i < locks.length; i++) {
              emitToast({
                type: "warning",
                title: "🔒 Locked Equipment",
                message: locks[i].item.name + " equipped on " + locks[i].ownerId + " (cannot remove)",
                onClick: function () {
                  if (wardrobeDrawer) wardrobeDrawer.show();
                  syncHudActiveState();
                },
              });
            }
          },
        });

      var sceneDetector =
        options.sceneDetector ||
        SceneDetector.createSceneDetector({
          win: win,
          profiles: function () {
            return profilesMap;
          },
          extensionRegistry: ExtensionRegistry,
        });

      var saveHook =
        options.saveHook ||
        SaveHook.createSaveHook({
          win: win,
          titsAI: titsAI,
          sessionController: sessionController,
          wardrobeWatcher: wardrobeWatcher,
          uiAdapter: uiAdapter,
          onAfterLoad: function (info) {
            if (wardrobeDrawer && wardrobeDrawer.isVisible()) wardrobeDrawer.render();
            if (ledgerDrawer && ledgerDrawer.isVisible()) ledgerDrawer.render();
            if (chatBar && chatBar.isVisible()) chatBar.hide();
            syncHudActiveState();
            if (info && info.restored) {
              emitToast({ type: "info", title: "Snapshot Restored", message: "Loaded AI sidecar state." });
            }
          },
          onNewGame: function () {
            if (chatBar && chatBar.isVisible()) chatBar.hide();
            if (wardrobeDrawer && wardrobeDrawer.isVisible()) wardrobeDrawer.render();
            if (ledgerDrawer && ledgerDrawer.isVisible()) ledgerDrawer.render();
            syncHudActiveState();
          },
        });

      saveHook.installHooks();

      // 3. Context & Dialogue Helpers

      function buildTurnContext(participants, extra) {
        var snap = StateReader.readSnapshot(win, { extensionRegistry: ExtensionRegistry });
        var pList = Array.isArray(participants) && participants.length > 0 ? participants : ["npc"];
        var charNames = pList.map(function (cid) {
          var prof = profilesMap[cid];
          if (prof && prof.base && prof.base.displayName) return prof.base.displayName;
          if (prof && prof.shortName) return prof.shortName;
          var chars = snap.chars || {};
          var ch = chars[cid] || chars[cid.toUpperCase()];
          if (ch && (ch.uniqueName || ch.short)) return ch.uniqueName || ch.short;
          return cid;
        });

        var builtProfiles = {};
        for (var i = 0; i < pList.length; i++) {
          var cid = pList[i];
          builtProfiles[cid] = profilesMap[cid] || { charId: cid };
        }

        return Object.assign(
          {
            participants: pList,
            charNames: charNames,
            charName: charNames.join(", "),
            profiles: builtProfiles,
            flags: snap.flags,
            recruitedIds: snap.recruitedIds,
            crewIds: snap.recruitedIds,
            partyIds: snap.onboardIds,
            location: snap.locationLabel,
            planet: snap.planetName,
            time: snap.timeLabel,
            nowTimestamp: snap.timestamp,
            pcName: snap.pcName,
            pcRace: snap.pcRace,
            pcMeta: snap.pcMetaSummary,
            pcBodyLines: snap.pcBodyLines,
            pcBodySummary: snap.pcBodySummary,
            actualEquippedSummary: snap.actualEquippedSummary,
            pcStatus: snap.pcStatusSummary,
            chars: snap.chars,
            autoSummarizeOnReturn: Boolean(
              configState.settings && configState.settings.autoSummarizeOnReturn
            ),
          },
          extra || {}
        );
      }

      var CANONICAL_LOCATIONS = [
        "Ship / Crew",
        "Mhen'ga",
        "Tavros Station",
        "Tarkus",
        "New Texas",
        "Myrellion",
        "Uveto",
        "Zheng Shi",
        "Dhaal",
        "Phaedra",
        "Vesperia",
        "Gastigoth",
        "Misc",
      ];

      function matchCanonicalLocation(raw) {
        var s = String(raw || "").trim().toLowerCase();
        if (!s) return "";
        if (s.indexOf("ship") !== -1 || s.indexOf("crew") !== -1) return "Ship / Crew";
        if (s.indexOf("mhen") !== -1) return "Mhen'ga";
        if (s.indexOf("tavros") !== -1) return "Tavros Station";
        if (s.indexOf("tarkus") !== -1) return "Tarkus";
        if (s.indexOf("new texas") !== -1 || s.indexOf("newtexas") !== -1) return "New Texas";
        if (s.indexOf("myrellion") !== -1) return "Myrellion";
        if (s.indexOf("uveto") !== -1) return "Uveto";
        if (s.indexOf("zheng") !== -1) return "Zheng Shi";
        if (s.indexOf("dhaal") !== -1) return "Dhaal";
        if (s.indexOf("phaedra") !== -1) return "Phaedra";
        if (s.indexOf("vesperia") !== -1) return "Vesperia";
        if (s.indexOf("gastigoth") !== -1) return "Gastigoth";
        return "";
      }

      function classifySpeakerMeta(cid, prof, recruitedSet) {
        var validCategories = [
          "Recruitable",
          "Persistent NPC",
          "Recurring Enemy",
          "Boss",
          "Generic Enemy",
        ];
        var p = prof && typeof prof === "object" ? prof : {};
        var base = p.base && typeof p.base === "object" ? p.base : {};
        var loc = "";
        if (p.primaryLocation && CANONICAL_LOCATIONS.indexOf(p.primaryLocation) !== -1) {
          loc = p.primaryLocation;
        } else {
          loc = matchCanonicalLocation(base.location);
          if (!loc && Array.isArray(p.locationHints)) {
            for (var h = 0; h < p.locationHints.length; h++) {
              var m = matchCanonicalLocation(p.locationHints[h]);
              if (m) {
                loc = m;
                break;
              }
            }
          }
          if (!loc) loc = "Misc";
        }

        var cat = "";
        if (p.category && validCategories.indexOf(p.category) !== -1) {
          cat = p.category;
        } else {
          var roleText = String(base.role || "");
          var descText = String(p.description || "");
          var combined = roleText + " " + descText;
          if (
            (recruitedSet && recruitedSet[cid]) ||
            (Array.isArray(p.crewFlags) && p.crewFlags.length > 0) ||
            /crew|companion|follower|recruitable/i.test(roleText)
          ) {
            cat = "Recruitable";
          } else if (/\bboss\b/i.test(combined)) {
            cat = "Boss";
          } else if (/recurring|rival/i.test(combined)) {
            cat = "Recurring Enemy";
          } else if (/generic|creature|enemy|mob/i.test(roleText)) {
            cat = "Generic Enemy";
          } else {
            cat = "Persistent NPC";
          }
        }

        return { primaryLocation: loc, category: cat };
      }

      function getSpeakersList(detectedCandidates) {
        var snap = StateReader.readCrewInfo(win);
        var rec = snap.recruitedIds || [];
        var recruitedSet = Object.create(null);
        for (var rs = 0; rs < rec.length; rs++) {
          recruitedSet[String(rec[rs]).trim().toLowerCase()] = true;
        }

        var seen = Object.create(null);
        var list = [];
        function add(cid, label, bustId, isDetected) {
          var id = String(cid || "").trim().toLowerCase();
          if (!id || id === "pc" || seen[id]) return;
          seen[id] = true;
          var prof = profilesMap[id];
          var meta = classifySpeakerMeta(id, prof, recruitedSet);
          list.push({
            charId: id,
            displayName: label || (prof && ((prof.base && prof.base.displayName) || prof.shortName)) || id,
            bustId: bustId || "",
            primaryLocation: meta.primaryLocation,
            category: meta.category,
            detected: Boolean(isDetected),
          });
        }

        if (Array.isArray(detectedCandidates)) {
          for (var i = 0; i < detectedCandidates.length; i++) {
            add(
              detectedCandidates[i].charId,
              detectedCandidates[i].displayName,
              detectedCandidates[i].bustId,
              true
            );
          }
        }

        for (var r = 0; r < rec.length; r++) {
          var p = profilesMap[rec[r]];
          add(rec[r], (p && ((p.base && p.base.displayName) || p.shortName)) || rec[r], "", false);
        }

        var pKeys = Object.keys(profilesMap || {});
        for (var k = 0; k < pKeys.length; k++) {
          var prof = profilesMap[pKeys[k]];
          add(
            pKeys[k],
            (prof && ((prof.base && prof.base.displayName) || prof.shortName)) || pKeys[k],
            "",
            false
          );
        }

        list.sort(function (a, b) {
          if (a.detected !== b.detected) return a.detected ? -1 : 1;
          return String(a.displayName || a.charId).localeCompare(String(b.displayName || b.charId));
        });

        return list;
      }

      function renderDialogueForParticipants(participants) {
        var pList = Array.isArray(participants) && participants.length > 0 ? participants : ["npc"];
        var primary = pList[0];
        var data = hypaV3.getCharacterData(primary);
        var turns = data && Array.isArray(data.chatLog) ? data.chatLog : [];
        var bustId = sceneDetector.resolveBustId(primary, profilesMap);
        var spName = buildTurnContext(pList).charName;

        uiAdapter.renderActiveDialogue(
          turns,
          {
            bustId: bustId,
            speakerName: spName,
            onEdit: function (turnId) {
              var current = turns.filter(function (t) {
                return t.turnId === turnId;
              })[0];
              if (!current) return;
              chatBar.openEditTurnModal(turnId, current.content, function (newText) {
                sessionController.editTurn(turnId, newText);
                renderDialogueForParticipants(chatBar.getParticipants());
              });
            },
            onRegenerate: async function (turnId) {
              chatBar.setGenerating(true);
              try {
                var curParts = chatBar.getParticipants();
                var regenCtx = buildTurnContext(curParts);
                var preInspect = sessionController.inspectPrompt("", regenCtx);
                lastInspectorPayload = {
                  messages: preInspect.messages,
                  trace: preInspect.trace,
                  warnings: preInspect.warnings,
                  lastResponse: lastInspectorPayload.lastResponse,
                };
                var regenRes = await sessionController.regenerateTurn(turnId, regenCtx);
                if (regenRes && !regenRes.cancelled && regenRes.promptInfo) {
                  lastInspectorPayload = {
                    messages: lastInspectorPayload.messages,
                    trace: regenRes.promptInfo.trace || lastInspectorPayload.trace || [],
                    warnings: regenRes.promptInfo.warnings || lastInspectorPayload.warnings || [],
                    lastResponse: lastInspectorPayload.lastResponse,
                  };
                }
                renderDialogueForParticipants(curParts);
                if (wardrobeDrawer && wardrobeDrawer.isVisible()) wardrobeDrawer.render();
                if (ledgerDrawer && ledgerDrawer.isVisible()) ledgerDrawer.render();
              } catch (err) {
                emitToast({
                  type: "error",
                  title: "Regenerate Error",
                  message: err && err.message ? err.message : String(err),
                });
              } finally {
                chatBar.setGenerating(false);
              }
            },
            onDelete: function (turnId) {
              sessionController.deleteTurn(turnId);
              renderDialogueForParticipants(chatBar.getParticipants());
              if (wardrobeDrawer && wardrobeDrawer.isVisible()) wardrobeDrawer.render();
              if (ledgerDrawer && ledgerDrawer.isVisible()) ledgerDrawer.render();
            },
          },
          win
        );
      }

      function enterChatMode(overrideCharId, extraHint) {
        if (uiAdapter.isBlockingScreen(win)) {
          emitToast({
            type: "warning",
            title: "Screen Busy",
            message: "Close the active vanilla modal or menu before starting AI Chat.",
          });
          return false;
        }

        var detected = sceneDetector.detectScene();
        var speakers = getSpeakersList(detected.candidates);
        var chosen = overrideCharId
          ? String(overrideCharId).toLowerCase()
          : detected.primaryCharId || (speakers[0] && speakers[0].charId) || "npc";

        if (overrideCharId && !speakers.some(function (s) { return s.charId === chosen; })) {
          speakers.unshift({ charId: chosen, displayName: chosen });
        }

        var participants = [chosen];
        var bustId = sceneDetector.resolveBustId(chosen, profilesMap) || detected.bustId || "";
        var spName = buildTurnContext(participants).charName;

        uiAdapter.enterDialogue(
          {
            primaryCharId: chosen,
            participants: participants,
            bustId: bustId,
            speakerName: spName,
          },
          win
        );

        chatBar.setSpeakers(speakers, chosen);
        chatBar.show();
        if (extraHint) {
          chatBar.setInputValue(extraHint);
        }
        renderDialogueForParticipants(participants);
        syncHudActiveState();
        return true;
      }

      function openInspectorForCurrent(draftText, participants) {
        var pList =
          Array.isArray(participants) && participants.length > 0
            ? participants
            : chatBar.getParticipants();
        var ctx = buildTurnContext(pList);
        var built = sessionController.inspectPrompt(draftText || "", ctx);
        lastInspectorPayload = {
          messages: built.messages,
          trace: built.trace,
          warnings: built.warnings,
          lastResponse: lastInspectorPayload.lastResponse,
        };
        inspectorModal.open(lastInspectorPayload, {
          onResend: async function (editedMessages) {
            try {
              var res = await completeChatBridge({
                role: "main",
                requestId: "inspect_" + Date.now(),
                messages: editedMessages,
              });
              lastInspectorPayload.lastResponse = res;
              emitToast({
                type: "info",
                title: "One-Shot Resend Complete",
                message: (res && res.text ? res.text.slice(0, 120) : "Reply received"),
              });
            } catch (err) {
              emitToast({
                type: "error",
                title: "Resend Failed",
                message: err && err.message ? err.message : String(err),
              });
            }
          },
        });
      }

      // 4. Mount 6 UI Components

      hudToolbar = HudToolbar.createHudToolbar({
        document: doc,
        win: win,
        toastDurationMs:
          configState.settings &&
          configState.settings.hud &&
          typeof configState.settings.hud.toastDurationMs === "number"
            ? configState.settings.hud.toastDurationMs
            : 4000,
        position:
          configState.settings && configState.settings.hud && configState.settings.hud.position,
        onPositionChange: function (pos) {
          configState.settings = configState.settings || {};
          configState.settings.hud = Object.assign({}, configState.settings.hud || {}, {
            position: pos,
          });
          if (titsAI && typeof titsAI.saveConfig === "function") {
            titsAI.saveConfig({ settings: configState.settings });
          }
        },
        onToggleChat: function () {
          if (chatBar.isVisible()) {
            uiAdapter.returnToVanilla(win);
            chatBar.hide();
            syncHudActiveState();
          } else {
            enterChatMode();
          }
        },
        onToggleWardrobe: function () {
          wardrobeDrawer.toggle();
          syncHudActiveState();
        },
        onToggleLedger: function () {
          ledgerDrawer.toggle();
          syncHudActiveState();
        },
        onToggleStudio: function () {
          studioModal.toggle();
          syncHudActiveState();
        },
      });
      hudToolbar.mount();

      chatBar = ChatBar.createChatBar({
        document: doc,
        onSpeakerChange: function (_primary, parts) {
          if (uiAdapter.isInDialogueView()) {
            renderDialogueForParticipants(parts);
          }
        },
        onSend: async function (userText, participants) {
          chatBar.setGenerating(true);
          try {
            var ctx = buildTurnContext(participants);
            var preInspect = sessionController.inspectPrompt(userText, ctx);
            lastInspectorPayload = {
              messages: preInspect.messages,
              trace: preInspect.trace,
              warnings: preInspect.warnings,
              lastResponse: lastInspectorPayload.lastResponse,
            };
            var res = await sessionController.sendTurn(userText, ctx);
            if (!res.cancelled) {
              if (res.promptInfo) {
                lastInspectorPayload = {
                  messages: lastInspectorPayload.messages,
                  trace: res.promptInfo.trace || lastInspectorPayload.trace || [],
                  warnings: res.promptInfo.warnings || lastInspectorPayload.warnings || [],
                  lastResponse: lastInspectorPayload.lastResponse,
                };
              }
              renderDialogueForParticipants(participants);
              if (wardrobeDrawer.isVisible()) wardrobeDrawer.render();
              if (ledgerDrawer.isVisible()) ledgerDrawer.render();
            }
          } catch (err) {
            emitToast({
              type: "error",
              title: "Chat Error",
              message: err && err.message ? err.message : String(err),
            });
          } finally {
            chatBar.setGenerating(false);
          }
        },
        onNpcFirst: async function (participants) {
          chatBar.setGenerating(true);
          try {
            var ctx = buildTurnContext(participants);
            var preInspect = sessionController.inspectPrompt("", ctx);
            lastInspectorPayload = {
              messages: preInspect.messages,
              trace: preInspect.trace,
              warnings: preInspect.warnings,
              lastResponse: lastInspectorPayload.lastResponse,
            };
            var res = await sessionController.npcFirst(ctx);
            if (!res.cancelled) {
              if (res.promptInfo) {
                lastInspectorPayload = {
                  messages: lastInspectorPayload.messages,
                  trace: res.promptInfo.trace || lastInspectorPayload.trace || [],
                  warnings: res.promptInfo.warnings || lastInspectorPayload.warnings || [],
                  lastResponse: lastInspectorPayload.lastResponse,
                };
              }
              renderDialogueForParticipants(participants);
              if (wardrobeDrawer.isVisible()) wardrobeDrawer.render();
              if (ledgerDrawer.isVisible()) ledgerDrawer.render();
            }
          } catch (err) {
            emitToast({
              type: "error",
              title: "NPC First Error",
              message: err && err.message ? err.message : String(err),
            });
          } finally {
            chatBar.setGenerating(false);
          }
        },
        onCancel: function () {
          sessionController.cancelActiveRequest();
          if (activeRequestId && titsAI && typeof titsAI.cancelRequest === "function") {
            titsAI.cancelRequest(activeRequestId);
          }
        },
        onOpenInspector: function (draftText, participants) {
          openInspectorForCurrent(draftText, participants);
        },
        onReturn: async function (participants) {
          await sessionController.returnSession({ ctx: buildTurnContext(participants) });
          uiAdapter.returnToVanilla(win);
          chatBar.hide();
          syncHudActiveState();
        },
        onFinishConfirmed: async function (minutes, participants) {
          await sessionController.finishSession({
            minutes: minutes,
            ctx: buildTurnContext(participants),
          });
          uiAdapter.finishToVanilla(minutes, win);
          chatBar.hide();
          syncHudActiveState();
        },
        onClose: function () {
          if (uiAdapter.isInDialogueView()) {
            uiAdapter.returnToVanilla(win);
          }
          syncHudActiveState();
        },
      });
      chatBar.mount();

      wardrobeDrawer = WardrobeDrawer.createWardrobeDrawer({
        document: doc,
        win: win,
        wardrobeStore: wardrobe,
        worldLedger: ledger,
        onToast: emitToast,
        onBegUnlock: function (info) {
          wardrobeDrawer.hide();
          enterChatMode(
            info.lockedBy,
            "I want to talk about removing " + info.item.name + "..."
          );
        },
        onClose: syncHudActiveState,
      });
      wardrobeDrawer.mount();

      ledgerDrawer = LedgerDrawer.createLedgerDrawer({
        document: doc,
        win: win,
        worldLedger: ledger,
        onClose: syncHudActiveState,
      });
      ledgerDrawer.mount();

      inspectorModal = InspectorModal.createInspectorModal({
        document: doc,
      });

      studioModal = StudioModal.createStudioModal({
        document: doc,
        win: win,
        titsAI: titsAI,
        hypaV3: hypaV3,
        worldLedger: ledger,
        getConfig: function () {
          return configState;
        },
        onSaveConfig: async function (patch) {
          if (patch && typeof patch === "object") {
            if (patch.settings) {
              configState.settings = Object.assign({}, configState.settings || {}, patch.settings);
            }
            if (patch.activePresetId) configState.activePresetId = patch.activePresetId;
            if (patch.activePersonaId) configState.activePersonaId = patch.activePersonaId;
            if (patch.activeHypaPresetId) configState.activeHypaPresetId = patch.activeHypaPresetId;
            if (patch.personas) configState.personas = patch.personas;
            if (patch.hypav3Presets) configState.hypav3Presets = patch.hypav3Presets;
          }
          if (titsAI && typeof titsAI.saveConfig === "function") {
            var next = await titsAI.saveConfig(patch);
            if (next && typeof next === "object") {
              configState = Object.assign(configState, next);
            }
          }
        },
        getProfiles: function () {
          return profilesMap;
        },
        getInspectorPayload: function () {
          return lastInspectorPayload;
        },
        onInspectorResend: async function (editedMessages) {
          var res = await completeChatBridge({
            role: "main",
            requestId: "studio_inspect_" + Date.now(),
            messages: editedMessages,
          });
          lastInspectorPayload.lastResponse = res;
          emitToast({ type: "info", title: "Inspector Resend", message: "Completed." });
        },
        completeChat: function (messages, meta) {
          return completeChatBridge({
            role: (meta && meta.role) || "aux",
            requestId: "hypa_" + Date.now(),
            messages: messages,
          });
        },
        onClose: syncHudActiveState,
      });
      studioModal.mount();

      // 5. Global Hotkeys (F8 / F9 / Alt+W / Alt+L / Escape) with data-tits-ai-mod isolation
      var keydownHandler = function (ev) {
        if (!ev) return;
        var key = ev.key || "";

        if (key === "F8") {
          if (typeof ev.preventDefault === "function") ev.preventDefault();
          if (typeof ev.stopPropagation === "function") ev.stopPropagation();
          if (chatBar.isVisible()) {
            uiAdapter.returnToVanilla(win);
            chatBar.hide();
          } else {
            enterChatMode();
          }
          syncHudActiveState();
          return;
        }

        if (key === "F9") {
          if (typeof ev.preventDefault === "function") ev.preventDefault();
          if (typeof ev.stopPropagation === "function") ev.stopPropagation();
          studioModal.toggle();
          syncHudActiveState();
          return;
        }

        if (ev.altKey && (key === "w" || key === "W")) {
          if (typeof ev.preventDefault === "function") ev.preventDefault();
          if (typeof ev.stopPropagation === "function") ev.stopPropagation();
          wardrobeDrawer.toggle();
          syncHudActiveState();
          return;
        }

        if (ev.altKey && (key === "l" || key === "L")) {
          if (typeof ev.preventDefault === "function") ev.preventDefault();
          if (typeof ev.stopPropagation === "function") ev.stopPropagation();
          ledgerDrawer.toggle();
          syncHudActiveState();
          return;
        }

        if (key === "Escape") {
          var handled = false;
          if (inspectorModal.isVisible()) {
            inspectorModal.close();
            handled = true;
          } else if (chatBar && typeof chatBar.isPickerOpen === "function" && chatBar.isPickerOpen()) {
            chatBar.closeCharacterPicker();
            handled = true;
          } else if (wardrobeDrawer && typeof wardrobeDrawer.closeTopSubmodal === "function" && wardrobeDrawer.closeTopSubmodal()) {
            handled = true;
          } else if (studioModal.isVisible()) {
            studioModal.hide();
            handled = true;
          } else if (wardrobeDrawer.isVisible()) {
            wardrobeDrawer.hide();
            handled = true;
          } else if (ledgerDrawer.isVisible()) {
            ledgerDrawer.hide();
            handled = true;
          }
          if (handled) {
            if (typeof ev.preventDefault === "function") ev.preventDefault();
            if (typeof ev.stopPropagation === "function") ev.stopPropagation();
            syncHudActiveState();
          }
        }
      };

      if (doc && typeof doc.addEventListener === "function") {
        doc.addEventListener("keydown", keydownHandler, false);
      }

      // 6. Background tick: document.hidden-guarded WardrobeWatcher + Temp-Effect Expiry
      function runBackgroundTick(force) {
        if (!force && doc && doc.hidden === true) {
          return { skipped: true, reason: "document_hidden" };
        }
        var wRes = wardrobeWatcher.scanAll({
          win: win,
          force: Boolean(force),
          respectHidden: !force,
        });
        var nowTs = StateReader.readTimeInfo(win).timestamp;
        var expired = ledger.checkExpiredEffects(nowTs);
        for (var i = 0; i < expired.length; i++) {
          emitToast({
            type: "effect_expired",
            title: "Effect Expired",
            message: expired[i].name + " wore off.",
          });
        }
        if (expired.length > 0 && ledgerDrawer && ledgerDrawer.isVisible()) {
          ledgerDrawer.render();
        }
        return {
          skipped: false,
          wardrobe: wRes,
          expiredEffects: expired,
        };
      }

      runBackgroundTick(true);

      var pollIntervalMs =
        typeof options.pollIntervalMs === "number" ? options.pollIntervalMs : 2500;
      var pollTimer = null;
      if (pollIntervalMs > 0 && typeof setInterval === "function") {
        pollTimer = setInterval(function () {
          try {
            runBackgroundTick(false);
          } catch (_err) {}
        }, pollIntervalMs);
      }

      function destroy() {
        cancelAutoBoot();
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (doc && typeof doc.removeEventListener === "function") {
          doc.removeEventListener("keydown", keydownHandler, false);
        }
        wardrobeWatcher.stopPolling();
        hudToolbar.destroy();
        chatBar.destroy();
        wardrobeDrawer.destroy();
        ledgerDrawer.destroy();
        inspectorModal.close();
        studioModal.destroy();
        if (activeInstance === instance) {
          activeInstance = null;
        }
      }

      var instance = {
        hypaV3: hypaV3,
        wardrobe: wardrobe,
        ledger: ledger,
        sessionController: sessionController,
        wardrobeWatcher: wardrobeWatcher,
        sceneDetector: sceneDetector,
        uiAdapter: uiAdapter,
        saveHook: saveHook,
        hudToolbar: hudToolbar,
        chatBar: chatBar,
        wardrobeDrawer: wardrobeDrawer,
        ledgerDrawer: ledgerDrawer,
        inspectorModal: inspectorModal,
        studioModal: studioModal,
        enterChatMode: enterChatMode,
        openInspectorForCurrent: openInspectorForCurrent,
        runBackgroundTick: runBackgroundTick,
        getConfigState: function () {
          return configState;
        },
        getProfiles: function () {
          return profilesMap;
        },
        getLastInspectorPayload: function () {
          return lastInspectorPayload;
        },
        destroy: destroy,
      };

      activeInstance = instance;
      if (typeof globalThis !== "undefined") {
        globalThis.TiTSAI = globalThis.TiTSAI || {};
        globalThis.TiTSAI.app = instance;
      }
      return instance;
    }

    function autoBoot() {
      cancelAutoBoot();
      autoBootCancelled = false;
      if (typeof window === "undefined" || typeof document === "undefined") return;
      function tryBoot(attemptsLeft) {
        if (autoBootCancelled) return;
        if (window.ui && window.ui.state && window.game && window.game.gamestate) {
          init({ win: window, document: document }).catch(function (err) {
            if (typeof console !== "undefined") {
              console.error("[TiTS-AI-Mod] Bootstrap init failed:", err);
            }
          });
          return;
        }
        if (attemptsLeft > 0) {
          if (typeof setTimeout === "function") {
            autoBootTimer = setTimeout(function () {
              autoBootTimer = null;
              if (!autoBootCancelled) {
                tryBoot(attemptsLeft - 1);
              }
            }, 250);
          }
        } else {
          // Mount HUD anyway even if TiTS delayed startup
          init({ win: window, document: document }).catch(function () {});
        }
      }

      if (document.readyState === "loading") {
        autoBootDomListener = function () {
          autoBootDomListener = null;
          if (!autoBootCancelled) {
            tryBoot(40);
          }
        };
        document.addEventListener("DOMContentLoaded", autoBootDomListener);
      } else {
        tryBoot(40);
      }
    }

    return {
      init: init,
      autoBoot: autoBoot,
      cancelAutoBoot: cancelAutoBoot,
      getActiveInstance: function () {
        return activeInstance;
      },
    };
  }
);
