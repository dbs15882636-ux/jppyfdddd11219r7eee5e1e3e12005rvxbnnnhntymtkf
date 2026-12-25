(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./risu-prompt-engine.js"),
      require("./profile-compiler.js"),
      require("./hypav3-engine.js"),
      require("./wardrobe-store.js"),
      require("./world-ledger.js"),
      require("./extension-registry.js")
    );
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.SessionController = factory(
      root.TiTSAI.RisuPromptEngine,
      root.TiTSAI.ProfileCompiler,
      root.TiTSAI.HypaV3Engine,
      root.TiTSAI.WardrobeStore,
      root.TiTSAI.WorldLedger,
      root.TiTSAI.ExtensionRegistry
    );
  }
})(
  typeof globalThis !== "undefined" ? globalThis : this,
  function (
    RisuPromptEngine,
    ProfileCompiler,
    HypaV3Engine,
    WardrobeStore,
    WorldLedger,
    ExtensionRegistry
  ) {
    "use strict";

    function extractReplyText(res) {
      if (typeof res === "string") return res;
      if (!res || typeof res !== "object") return "";
      if (typeof res.text === "string") return res.text;
      if (typeof res.content === "string") return res.content;
      if (res.message && typeof res.message.content === "string") return res.message.content;
      if (Array.isArray(res.choices) && res.choices[0] && res.choices[0].message) {
        return String(res.choices[0].message.content || "");
      }
      return "";
    }

    function normalizeParticipants(ctx, fallbackParticipants) {
      var c = ctx && typeof ctx === "object" ? ctx : {};
      var raw = [];
      if (Array.isArray(c.participants) && c.participants.length > 0) {
        raw = c.participants;
      } else if (Array.isArray(c.charIds) && c.charIds.length > 0) {
        raw = c.charIds;
      } else if (c.charId) {
        raw = [c.charId];
      } else if (Array.isArray(fallbackParticipants) && fallbackParticipants.length > 0) {
        raw = fallbackParticipants;
      }

      var seen = Object.create(null);
      var out = [];
      for (var i = 0; i < raw.length; i++) {
        var id = String(raw[i] || "")
          .trim()
          .toLowerCase();
        if (!id || seen[id]) continue;
        seen[id] = true;
        out.push(id);
      }
      if (out.length === 0) {
        out.push("npc");
      }
      return out;
    }

    function buildToastForAppliedOp(applied, turnId) {
      if (!applied || typeof applied !== "object") return null;
      var op = applied.op;
      var title = "Ledger Updated";
      var message = op;

      if (op === "item_add") {
        title = "Item Acquired";
        message = "Added item: " + (applied.name || applied.id);
      } else if (op === "item_remove") {
        title = "Item Removed";
        message = "Removed item: " + (applied.name || applied.id);
      } else if (op === "trait_add") {
        title = "Trait Added";
        message = "Added trait (" + (applied.visibility || "private") + "): " + (applied.name || applied.id);
      } else if (op === "mark_add") {
        title = "Mark Applied";
        message = "Added visible mark: " + (applied.name || applied.id);
      } else if (op === "trait_remove" || op === "mark_remove") {
        title = "Trait Removed";
        message = "Removed: " + (applied.name || applied.id);
      } else if (op === "effect_add") {
        title = "Temporary Effect";
        message = "Applied effect: " + (applied.name || applied.id);
      } else if (op === "effect_remove") {
        title = "Effect Cleared";
        message = "Cleared effect: " + (applied.name || applied.id);
      } else if (op === "quest_add") {
        title = "New Quest";
        message = "Quest started: " + (applied.title || applied.id);
      } else if (op === "quest_update") {
        title = "Quest Updated";
        message = (applied.title || applied.id) + " (" + applied.status + ")";
      } else if (op === "outfit_change") {
        title = "Wardrobe Changed";
        message = "Changed " + applied.ownerId + " [" + applied.slot + "]";
      } else if (op === "outfit_lock") {
        title = "Outfit Locked";
        message = "Locked " + applied.ownerId + " [" + applied.slot + "]";
      } else if (op === "outfit_unlock") {
        title = "Outfit Unlocked";
        message = "Unlocked " + applied.ownerId + " [" + applied.slot + "]";
      } else if (op === "relation_delta") {
        title = "Relationship Shift";
        message =
          applied.charId +
          " (Imp " +
          applied.impression +
          ", Cred " +
          applied.credibility +
          ", Def " +
          applied.deference +
          ")";
      } else if (op === "alert_clear") {
        title = "Alert Resolved";
        message = "Cleared " + applied.clearedCount + " alert(s) for " + applied.charId;
      }

      return {
        type: "delta",
        op: op,
        title: title,
        message: message,
        turnId: turnId,
        detail: applied,
      };
    }

    function createSessionController(deps) {
      var cfg = deps && typeof deps === "object" ? deps : {};
      var promptEngine = cfg.promptEngine || RisuPromptEngine;
      var profileCompiler = cfg.profileCompiler || ProfileCompiler;
      var hypaV3 =
        cfg.hypaV3 || (HypaV3Engine && HypaV3Engine.createHypaV3Engine());
      var wardrobe =
        cfg.wardrobe || (WardrobeStore && WardrobeStore.createWardrobeStore());
      var ledger =
        cfg.ledger || (WorldLedger && WorldLedger.createWorldLedger());
      var extensionRegistry = cfg.extensionRegistry || ExtensionRegistry;

      var activeRequestId = null;
      var generationEpoch = 0;
      var reqCounter = 0;
      var turnCounter = 0;

      function emitToast(toast) {
        if (typeof cfg.onToast === "function" && toast) {
          try {
            cfg.onToast(toast);
          } catch (_err) {}
        }
      }

      function emitWarning(msg) {
        if (typeof cfg.onWarning === "function") {
          try {
            cfg.onWarning(msg);
          } catch (_err) {}
        }
      }

      function getExtractionMode(ctx) {
        if (ctx && ctx.stateExtractionMode) return ctx.stateExtractionMode;
        if (typeof cfg.getStateExtractionMode === "function") {
          return cfg.getStateExtractionMode();
        }
        return cfg.stateExtractionMode || "inline";
      }

      function getPreset(ctx) {
        if (ctx && ctx.preset) return ctx.preset;
        if (typeof cfg.getPreset === "function") return cfg.getPreset();
        return cfg.preset || promptEngine.createDefaultPreset();
      }

      function getHypaPreset(ctx) {
        if (ctx && ctx.hypaPreset) return ctx.hypaPreset;
        if (typeof cfg.getHypaPreset === "function") return cfg.getHypaPreset();
        return cfg.hypaPreset || HypaV3Engine.createDefaultPreset();
      }

      function getPersona(ctx) {
        if (ctx && ctx.persona) return ctx.persona;
        if (typeof cfg.getPersona === "function") return cfg.getPersona();
        return cfg.persona || {};
      }

      function getBudgetTokens(ctx) {
        if (ctx && typeof ctx.budgetTokens === "number") return ctx.budgetTokens;
        if (typeof cfg.getBudgetTokens === "number") return cfg.getBudgetTokens();
        if (typeof cfg.getBudgetTokens === "function") return cfg.getBudgetTokens();
        return typeof cfg.budgetTokens === "number" ? cfg.budgetTokens : 4000;
      }

      function beginRequest() {
        generationEpoch += 1;
        reqCounter += 1;
        activeRequestId = "req_" + generationEpoch + "_" + reqCounter;
        return {
          requestId: activeRequestId,
          epoch: generationEpoch,
        };
      }

      function isRequestValid(token) {
        return (
          Boolean(token) &&
          token.epoch === generationEpoch &&
          token.requestId === activeRequestId
        );
      }

      function finishRequest(token) {
        if (isRequestValid(token)) {
          activeRequestId = null;
        }
      }

      function cancelActiveRequest() {
        generationEpoch += 1;
        var prev = activeRequestId;
        activeRequestId = null;
        return { cancelled: Boolean(prev), previousRequestId: prev, generationEpoch: generationEpoch };
      }

      function getGuardState() {
        return {
          activeRequestId: activeRequestId,
          generationEpoch: generationEpoch,
        };
      }

      function nextTurnId(prefix) {
        turnCounter += 1;
        return (prefix || "turn") + "_" + Date.now().toString(36) + "_" + turnCounter;
      }

      function buildPromptContext(participants, pendingUserTurn, ctx) {
        var c = ctx && typeof ctx === "object" ? ctx : {};
        var nowTs = Number.isFinite(Number(c.nowTimestamp)) ? Number(c.nowTimestamp) : 0;
        var dynamicProfiles = ledger.getAllDynamicProfiles();

        var compileCtx = {
          flags: c.flags || {},
          quests: ledger.listQuests(),
          items: ledger.listItems(),
          traits: ledger.listTraits(),
          relations: dynamicProfiles,
          dynamicProfiles: dynamicProfiles,
          ledger: {
            dynamicProfiles: dynamicProfiles,
            items: ledger.listItems(),
            traits: ledger.listTraits(),
          },
          userOverrides: c.userOverrides || {},
          recruitedIds: c.recruitedIds,
          crewIds: c.crewIds,
          partyIds: c.partyIds,
          location: c.location || "",
          planet: c.planet || "",
          pcRace: c.pcRace || "",
          chars: c.chars || {},
          participantRaces: c.participantRaces || c.charRaces || {},
        };

        // Compile character profiles
        var profileText = c.profileText || "";
        if (!profileText && profileCompiler) {
          var profileInputs = [];
          if (Array.isArray(c.profiles) && c.profiles.length > 0) {
            profileInputs = c.profiles;
          } else if (c.profiles && typeof c.profiles === "object") {
            for (var p = 0; p < participants.length; p++) {
              var pid = participants[p];
              profileInputs.push(c.profiles[pid] || { charId: pid });
            }
          } else if (c.profile) {
            profileInputs = [c.profile];
          } else {
            for (var q = 0; q < participants.length; q++) {
              profileInputs.push({ charId: participants[q] });
            }
          }
          var compiled = profileCompiler.compileCharacters(profileInputs, compileCtx, {
            extensionRegistry: extensionRegistry,
            presentIds: participants,
            mentionedIds: c.mentionedIds || [],
          });
          profileText = compiled
            .map(function (item) {
              return item.text;
            })
            .filter(Boolean)
            .join("\n\n");
        }

        // Compile HypaV3 memory per participant cleanly without leaking non-participants
        var hypaPreset = getHypaPreset(c);
        var budgetTokens = getBudgetTokens(c);
        var primaryChar = participants[0];
        var primaryData = hypaV3.getCharacterData(primaryChar);
        var baseChatLog =
          Array.isArray(c.chatLog)
            ? c.chatLog.slice()
            : primaryData && Array.isArray(primaryData.chatLog)
              ? primaryData.chatLog.slice()
              : [];

        if (pendingUserTurn) {
          baseChatLog.push(pendingUserTurn);
        }

        var queryText = pendingUserTurn ? pendingUserTurn.content : c.queryText || "";
        var memoryParts = [];
        var seenMemory = Object.create(null);
        for (var m = 0; m < participants.length; m++) {
          var pData = hypaV3.getCharacterData(participants[m]);
          if (!pData || !Array.isArray(pData.summaries) || pData.summaries.length === 0) {
            continue;
          }
          var memRes = hypaV3.compileMemoryContext(
            participants[m],
            queryText,
            Math.max(100, Math.floor(budgetTokens / Math.max(1, participants.length))),
            hypaPreset,
            c.retriever,
            { rng: c.rng }
          );
          if (memRes && memRes.text) {
            if (!seenMemory[memRes.text]) {
              seenMemory[memRes.text] = true;
              memoryParts.push(
                participants.length > 1
                  ? "[" + participants[m] + " Memory]\n" + memRes.text
                  : memRes.text
              );
            }
          }
        }
        var memoryText = c.memoryText !== undefined ? c.memoryText : memoryParts.join("\n\n");

        // ExtensionRegistry extra context blocks
        var extraBlocks = [];
        if (extensionRegistry && typeof extensionRegistry.getExtraContextBlocks === "function") {
          var extBlocks = extensionRegistry.getExtraContextBlocks({
            charIds: participants,
            location: c.location || "",
            timestamp: nowTs,
          });
          if (Array.isArray(extBlocks)) extraBlocks = extraBlocks.concat(extBlocks);
        }
        if (Array.isArray(c.extraContextBlocks)) {
          extraBlocks = extraBlocks.concat(c.extraContextBlocks);
        }

        var persona = getPersona(c);
        var charNames =
          Array.isArray(c.charNames) && c.charNames.length > 0
            ? c.charNames
            : participants;

        var toBulletLines = function (raw, emptyFallback) {
          var s = String(raw || "").trim();
          if (!s) return emptyFallback;
          var parts = s
            .split(/\r?\n|;\s+/)
            .map(function (p) {
              return p.trim().replace(/^[-*]\s+/, "");
            })
            .filter(Boolean);
          if (parts.length === 0) return emptyFallback;
          return parts
            .map(function (p) {
              return "- " + p;
            })
            .join("\n");
        };

        var pcMetaText = c.pcMeta || c.pcMetaSummary || "";
        if (!pcMetaText) {
          var metaBits = [];
          if (c.pcRace) metaBits.push("Race: " + c.pcRace);
          if (c.location) metaBits.push("Location: " + c.location);
          if (c.time || nowTs) metaBits.push("Time: " + (c.time || String(nowTs)));
          pcMetaText = metaBits.join(" | ");
        }

        var pcBodyLines = Array.isArray(c.pcBodyLines) && c.pcBodyLines.length > 0
          ? c.pcBodyLines.map(function (l) {
              return "- " + String(l).trim().replace(/^[-*]\s+/, "");
            }).join("\n")
          : toBulletLines(c.pcBody || c.pcBodySummary || "", "- Unknown");

        var pcOutfitText =
          c.pcOutfit !== undefined
            ? c.pcOutfit
            : wardrobe.formatPcOutfitPrompt(
                "",
                c.actualEquippedSummary || ""
              );
        var crewOutfitsText =
          c.crewOutfits !== undefined
            ? c.crewOutfits
            : wardrobe.formatCrewOutfitsPrompt(participants);
        var activeLedgerText =
          c.activeLedger !== undefined
            ? c.activeLedger
            : ledger.formatActiveLedger(participants, compileCtx);

        return {
          charName: c.charName || charNames.join(", "),
          charNames: charNames,
          persona: persona,
          userName: persona.username || c.userName || c.pcName || "Captain",
          pcMeta: pcMetaText,
          pcBody: pcBodyLines,
          pcOutfit: toBulletLines(pcOutfitText, "- Unclothed / None equipped"),
          pcStatus: toBulletLines(c.pcStatus || "", "- Normal"),
          location: c.location || "",
          time: c.time || String(nowTs),
          crewOutfits: toBulletLines(crewOutfitsText, "- None"),
          activeLedger: toBulletLines(activeLedgerText, "- None"),
          profileText: profileText,
          memoryText: memoryText,
          loreEntries: c.loreEntries || [],
          extraContextBlocks: extraBlocks,
          authorNote: c.authorNote || "",
          postEverythingText: c.postEverythingText || "",
          chatLog: baseChatLog,
          macros: c.macros || {},
        };
      }

      function inspectPrompt(userText, ctx) {
        var c = ctx && typeof ctx === "object" ? ctx : {};
        var participants = normalizeParticipants(c);
        var persona = getPersona(c);
        var userName = persona.username || c.userName || c.pcName || "Captain";
        var pendingUser =
          typeof userText === "string" && userText.trim()
            ? { role: "user", name: userName, content: userText }
            : null;
        var promptCtx = buildPromptContext(participants, pendingUser, c);
        var preset = getPreset(c);
        var mode = getExtractionMode(c);
        return promptEngine.buildPrompt({
          preset: preset,
          context: promptCtx,
          stateExtractionMode: mode,
        });
      }

      async function runAuxExtraction(participants, userText, narrativeText, promptCtx, ctx, token) {
        var c = ctx && typeof ctx === "object" ? ctx : {};
        if (c.auxConfigured === false || cfg.auxConfigured === false) {
          var uncfgMsg = "Aux model is not configured; state extraction skipped.";
          emitWarning(uncfgMsg);
          emitToast({
            type: "warning",
            title: "Aux Extraction Skipped",
            message: uncfgMsg,
          });
          return { deltaOps: [], skipped: true, warning: uncfgMsg };
        }

        if (typeof cfg.completeChat !== "function") {
          var noFnMsg = "No completeChat handler configured for aux extraction.";
          emitWarning(noFnMsg);
          return { deltaOps: [], skipped: true, warning: noFnMsg };
        }

        var auxTemplate =
          c.auxExtractionPrompt ||
          cfg.auxExtractionPrompt ||
          promptEngine.DEFAULT_AUX_EXTRACTION_PROMPT;
        var macroMap = promptEngine.resolveMacroMap(promptCtx);
        var expandedSys = promptEngine.expandMacros(auxTemplate, macroMap);
        var exchangeText =
          (userText ? "User: " + userText + "\n\n" : "") +
          "Reply:\n" +
          narrativeText;

        var auxMessages = [
          { role: "system", content: expandedSys },
          { role: "user", content: exchangeText },
        ];

        try {
          var auxResp = await cfg.completeChat({
            role: "aux",
            messages: auxMessages,
            requestId: token.requestId,
            purpose: "extract_delta",
            participants: participants,
          });
          if (!isRequestValid(token)) {
            return { cancelled: true, deltaOps: [] };
          }
          var auxText = extractReplyText(auxResp);
          var parsed = promptEngine.parseDeltaBlock(auxText);
          if (parsed.error) {
            emitWarning("Aux extraction JSON parse error: " + parsed.error);
          }
          return {
            deltaOps: Array.isArray(parsed.deltaOps) ? parsed.deltaOps : [],
            error: parsed.error || null,
          };
        } catch (err) {
          var errMsg =
            "Aux state extraction failed: " +
            (err && err.message ? err.message : String(err));
          emitWarning(errMsg);
          emitToast({
            type: "warning",
            title: "Aux Extraction Failed",
            message: errMsg,
          });
          return { deltaOps: [], error: errMsg, fallback: true };
        }
      }

      async function executeGeneration(opts) {
        var participants = opts.participants;
        var userText = opts.userText;
        var isNpcFirst = Boolean(opts.npcFirst);
        var c = opts.ctx && typeof opts.ctx === "object" ? opts.ctx : {};
        var nowTs = Number.isFinite(Number(c.nowTimestamp)) ? Number(c.nowTimestamp) : Date.now();
        var mode = getExtractionMode(c);
        var preset = getPreset(c);
        var persona = getPersona(c);
        var userName = persona.username || c.userName || c.pcName || "Captain";

        if (typeof cfg.completeChat !== "function") {
          throw new Error("SessionController requires completeChat callback");
        }

        var token = beginRequest();
        var pendingUser =
          !isNpcFirst && typeof userText === "string"
            ? {
                role: "user",
                name: userName,
                content: userText,
              }
            : null;

        var promptCtx = buildPromptContext(participants, pendingUser, c);
        if (isNpcFirst && (!promptCtx.chatLog || promptCtx.chatLog.length === 0)) {
          // Ensure non-empty prompt instruction for NPC-first initiation
          promptCtx.postEverythingText =
            (promptCtx.postEverythingText ? promptCtx.postEverythingText + "\n" : "") +
            (c.npcFirstHint || "Initiate the conversation in character as {{char}}.");
        }

        var built = promptEngine.buildPrompt({
          preset: preset,
          context: promptCtx,
          stateExtractionMode: mode,
        });

        var rawResp;
        try {
          rawResp = await cfg.completeChat({
            role: "main",
            messages: built.messages,
            requestId: token.requestId,
            preset: preset,
            participants: participants,
            purpose: isNpcFirst ? "npc_first" : "chat",
          });
        } catch (err) {
          finishRequest(token);
          throw err;
        }

        // Generation / cancellation guard: never mutate state if cancelled or superseded
        if (!isRequestValid(token)) {
          return { ok: false, cancelled: true, requestId: token.requestId };
        }

        var rawText = extractReplyText(rawResp);
        var narrativeText = rawText.trim();
        var deltaOps = [];
        var deltaError = null;

        if (mode === "inline") {
          var parsedInline = promptEngine.parseDeltaBlock(rawText);
          narrativeText = parsedInline.narrativeText;
          deltaOps = parsedInline.deltaOps;
          deltaError = parsedInline.error;
          if (deltaError) {
            emitWarning("Inline delta parse error: " + deltaError);
          }
        } else if (mode === "aux") {
          var stripped = promptEngine.parseDeltaBlock(rawText);
          narrativeText = stripped.narrativeText;
          var auxRes = await runAuxExtraction(
            participants,
            isNpcFirst ? "" : userText,
            narrativeText,
            promptCtx,
            c,
            token
          );
          if (auxRes.cancelled || !isRequestValid(token)) {
            return { ok: false, cancelled: true, requestId: token.requestId };
          }
          deltaOps = auxRes.deltaOps || [];
          deltaError = auxRes.error || null;
        } else {
          // 'off'
          narrativeText = promptEngine.parseDeltaBlock(rawText).narrativeText;
          deltaOps = [];
        }

        // Final guard check before state mutation
        if (!isRequestValid(token)) {
          return { ok: false, cancelled: true, requestId: token.requestId };
        }
        finishRequest(token);

        var userTurnId = null;
        if (!isNpcFirst && typeof userText === "string") {
          userTurnId = c.userTurnId || nextTurnId("u");
          hypaV3.recordTurn({
            turnId: userTurnId,
            role: "user",
            name: userName,
            content: userText,
            participants: participants,
            timestamp: nowTs,
          });
        }

        var assistantTurnId = c.turnId || nextTurnId("a");
        hypaV3.recordTurn({
          turnId: assistantTurnId,
          role: "assistant",
          name: promptCtx.charName,
          content: narrativeText,
          participants: participants,
          timestamp: nowTs,
          meta: {
            requestId: token.requestId,
            npcFirst: isNpcFirst,
          },
        });

        var deltaResult = ledger.applyTurnDelta(assistantTurnId, deltaOps, nowTs, wardrobe);
        var expiredEffects = ledger.checkExpiredEffects(nowTs);

        for (var i = 0; i < deltaResult.applied.length; i++) {
          emitToast(buildToastForAppliedOp(deltaResult.applied[i], assistantTurnId));
        }
        for (var j = 0; j < expiredEffects.length; j++) {
          emitToast({
            type: "effect_expired",
            title: "Effect Expired",
            message: expiredEffects[j].name + " wore off.",
            effect: expiredEffects[j],
          });
        }

        if (extensionRegistry && typeof extensionRegistry.onTurnApplied === "function") {
          extensionRegistry.onTurnApplied({
            turnId: assistantTurnId,
            charIds: participants.slice(),
            changes: deltaOps.slice(),
          });
        }

        return {
          ok: true,
          cancelled: false,
          requestId: token.requestId,
          userTurnId: userTurnId,
          turnId: assistantTurnId,
          participants: participants,
          narrativeText: narrativeText,
          deltaOps: deltaOps,
          deltaResult: deltaResult,
          expiredEffects: expiredEffects,
          deltaError: deltaError,
          promptInfo: {
            totalTokens: built.totalTokens,
            warnings: built.warnings,
            trace: built.trace,
          },
        };
      }

      async function sendTurn(userText, ctx) {
        var participants = normalizeParticipants(ctx);
        return executeGeneration({
          participants: participants,
          userText: String(userText === undefined || userText === null ? "" : userText),
          npcFirst: false,
          ctx: ctx,
        });
      }

      async function npcFirst(ctx) {
        var participants = normalizeParticipants(ctx);
        return executeGeneration({
          participants: participants,
          userText: null,
          npcFirst: true,
          ctx: ctx,
        });
      }

      function editTurn(turnId, newText) {
        var res = hypaV3.updateTurn(turnId, { content: String(newText || "") });
        return {
          ok: res.updatedCharIds.length > 0,
          turnId: res.turnId,
          updatedCharIds: res.updatedCharIds,
        };
      }

      function findTurnParticipants(turnId) {
        var chars = hypaV3.listCharacters();
        var found = [];
        var meta = null;
        for (var i = 0; i < chars.length; i++) {
          var data = hypaV3.getCharacterData(chars[i]);
          if (!data || !Array.isArray(data.chatLog)) continue;
          for (var j = 0; j < data.chatLog.length; j++) {
            if (data.chatLog[j].turnId === turnId) {
              if (found.indexOf(chars[i]) === -1) found.push(chars[i]);
              if (!meta) meta = data.chatLog[j];
            }
          }
        }
        if (meta && Array.isArray(meta.participants) && meta.participants.length > 0) {
          return meta.participants.slice();
        }
        return found;
      }

      async function regenerateTurn(turnId, ctx) {
        var c = ctx && typeof ctx === "object" ? Object.assign({}, ctx) : {};
        var existingParticipants = findTurnParticipants(turnId);
        var participants = normalizeParticipants(c, existingParticipants);

        var rollbackRes = ledger.rollbackTurn(turnId, wardrobe);
        var deleteRes = hypaV3.deleteTurn(turnId);

        var genRes = await executeGeneration({
          participants: participants,
          userText: null,
          npcFirst: true,
          ctx: Object.assign({}, c, {
            npcFirstHint:
              c.npcFirstHint ||
              "Continue/regenerate the response in character as {{char}}.",
          }),
        });

        return Object.assign({}, genRes, {
          regeneratedFromTurnId: turnId,
          rollback: rollbackRes,
          deletedFromCharIds: deleteRes.deletedFromCharIds,
        });
      }

      function deleteTurn(turnId) {
        var rollbackRes = ledger.rollbackTurn(turnId, wardrobe);
        var deleteRes = hypaV3.deleteTurn(turnId);
        if (rollbackRes.ok && rollbackRes.rolledBack > 0) {
          emitToast({
            type: "rollback",
            title: "Turn Rolled Back",
            message: "Reverted " + rollbackRes.rolledBack + " state change(s) for turn " + turnId,
            turnId: turnId,
          });
        }
        return {
          ok: true,
          turnId: turnId,
          rollback: rollbackRes,
          deletedFromCharIds: deleteRes.deletedFromCharIds,
        };
      }

      function makeHypaCompleteChatAdapter(requestId) {
        if (typeof cfg.completeChat !== "function") return null;
        return function (messages, meta) {
          var m = meta && typeof meta === "object" ? meta : {};
          return cfg.completeChat({
            role: m.role || "aux",
            messages: messages,
            requestId: requestId || "hypa_sum",
            model: m.model,
            charId: m.charId,
            purpose: m.purpose || "summarize",
          });
        };
      }

      async function summarizeParticipants(trigger, params) {
        var p = params && typeof params === "object" ? params : {};
        var c = p.ctx && typeof p.ctx === "object" ? p.ctx : p;
        var hypaPreset = getHypaPreset(c);
        var targetChars =
          Array.isArray(c.participants) && c.participants.length > 0
            ? c.participants.map(function (x) {
                return String(x).trim().toLowerCase();
              })
            : Array.isArray(c.charIds) && c.charIds.length > 0
              ? c.charIds.map(function (x) {
                  return String(x).trim().toLowerCase();
                })
              : c.charId
                ? [String(c.charId).trim().toLowerCase()]
                : hypaV3.listCharacters();

        var auxConfigured =
          c.auxConfigured !== undefined
            ? c.auxConfigured !== false
            : cfg.auxConfigured !== false;
        var adapted = makeHypaCompleteChatAdapter("sum_" + trigger);
        var summaries = {};

        for (var i = 0; i < targetChars.length; i++) {
          var cid = targetChars[i];
          if (!cid) continue;
          var shouldRun = hypaV3.shouldTriggerAutoSummarize(cid, hypaPreset, {
            trigger: trigger,
            autoSummarizeOnReturn: c.autoSummarizeOnReturn,
          });
          if (!shouldRun) {
            summaries[cid] = { ok: true, skipped: true, reason: "trigger_false", created: [] };
            continue;
          }
          summaries[cid] = await hypaV3.summarizePending(cid, {
            preset: hypaPreset,
            completeChat: adapted,
            auxConfigured: auxConfigured,
            onWarning: emitWarning,
          });
        }
        return summaries;
      }

      async function finishSession(params) {
        var p = params && typeof params === "object" ? params : {};
        var c = p.ctx && typeof p.ctx === "object" ? p.ctx : {};
        var minutes = Number.isFinite(Number(p.minutes)) ? Number(p.minutes) : 0;
        var expiredEffects = [];

        if (Number.isFinite(Number(c.nowTimestamp))) {
          var endTs = Number(c.nowTimestamp) + Math.max(0, minutes);
          expiredEffects = ledger.checkExpiredEffects(endTs);
          for (var i = 0; i < expiredEffects.length; i++) {
            emitToast({
              type: "effect_expired",
              title: "Effect Expired",
              message: expiredEffects[i].name + " wore off.",
              effect: expiredEffects[i],
            });
          }
        }

        var summaries = await summarizeParticipants("finish", p);
        return {
          ok: true,
          minutes: minutes,
          expiredEffects: expiredEffects,
          summaries: summaries,
        };
      }

      async function returnSession(params) {
        var p = params && typeof params === "object" ? params : {};
        var summaries = await summarizeParticipants("return", p);
        return {
          ok: true,
          summaries: summaries,
        };
      }

      function serialize() {
        return {
          version: 1,
          hypaV3: hypaV3.serialize(),
          wardrobe: wardrobe.serialize(),
          ledger: ledger.serialize(),
        };
      }

      function deserialize(data) {
        if (!data || typeof data !== "object") return;
        if (data.hypaV3) hypaV3.deserialize(data.hypaV3);
        if (data.wardrobe) wardrobe.deserialize(data.wardrobe);
        if (data.ledger) ledger.deserialize(data.ledger);
      }

      function reset() {
        cancelActiveRequest();
        hypaV3.resetAll();
        wardrobe.reset();
        ledger.reset();
      }

      return {
        hypaV3: hypaV3,
        wardrobe: wardrobe,
        ledger: ledger,
        inspectPrompt: inspectPrompt,
        sendTurn: sendTurn,
        npcFirst: npcFirst,
        editTurn: editTurn,
        regenerateTurn: regenerateTurn,
        deleteTurn: deleteTurn,
        finishSession: finishSession,
        returnSession: returnSession,
        cancelActiveRequest: cancelActiveRequest,
        getGuardState: getGuardState,
        serialize: serialize,
        deserialize: deserialize,
        reset: reset,
      };
    }

    return {
      createSessionController: createSessionController,
    };
  }
);
