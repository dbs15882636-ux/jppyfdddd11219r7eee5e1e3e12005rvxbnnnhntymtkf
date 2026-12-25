(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./local-retrieval.js"));
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.HypaV3Engine = factory(root.TiTSAI.LocalRetrieval);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (LocalRetrieval) {
  "use strict";

  var DEFAULT_SUMMARIZATION_PROMPT =
    "Summarize the following conversation turns into concise, factual long-term memory notes. " +
    "Preserve key events, character actions, emotional shifts, promises, locations, items, and relationship developments. " +
    "Do not invent details.";

  var DEFAULT_RESUMMARIZATION_PROMPT =
    "Merge and condense the following memory summaries into a single coherent summary. " +
    "Retain all critical facts, events, promises, and relationship changes while removing redundancy.";

  var DEFAULT_HYPAV3_SETTINGS = Object.freeze({
    summarizationModel: "",
    summarizationPrompt: DEFAULT_SUMMARIZATION_PROMPT,
    reSummarizationPrompt: DEFAULT_RESUMMARIZATION_PROMPT,
    memoryTokensRatio: 0.2,
    extraSummarizationRatio: 0,
    maxChatsPerSummary: 6,
    recentMemoryRatio: 0.4,
    similarMemoryRatio: 0.4,
    enableSimilarityCorrection: false,
    preserveOrphanedMemory: true,
    processRegexScript: false,
    doNotSummarizeUserMessage: false,
    summaryChunkSeparator: "\n\n",
    queryChatCount: 4,
    alwaysToggleOn: true
  });

  function deepClone(value) {
    if (value === null || typeof value !== "object") {
      return value;
    }
    if (Array.isArray(value)) {
      var arr = new Array(value.length);
      for (var i = 0; i < value.length; i++) {
        arr[i] = deepClone(value[i]);
      }
      return arr;
    }
    var out = {};
    var keys = Object.keys(value);
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      out[k] = deepClone(value[k]);
    }
    return out;
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function normalizeCharId(charId) {
    var normalized = String(charId === undefined || charId === null ? "" : charId)
      .trim()
      .toLowerCase();
    if (!normalized) {
      throw new Error("HypaV3Engine: charId must be a non-empty string");
    }
    return normalized;
  }

  function clamp01(num) {
    if (typeof num !== "number" || !isFinite(num)) return 0;
    if (num < 0) return 0;
    if (num > 1) return 1;
    return num;
  }

  function estimateTokens(text) {
    if (text === null || text === undefined) return 0;
    var str = String(text);
    if (!str.length) return 0;
    var nonAscii = 0;
    for (var i = 0; i < str.length; i++) {
      if (str.charCodeAt(i) > 127) {
        nonAscii++;
      }
    }
    var ascii = str.length - nonAscii;
    return Math.max(1, Math.ceil(ascii / 4 + nonAscii / 1.8));
  }

  function createDefaultPreset(name) {
    return {
      name: typeof name === "string" && name.trim() ? name.trim() : "Default HypaV3",
      settings: deepClone(DEFAULT_HYPAV3_SETTINGS)
    };
  }

  /**
   * Normalizes a preset or settings object while preserving all unknown/experimental fields.
   */
  function normalizePreset(presetOrSettings) {
    if (!presetOrSettings || typeof presetOrSettings !== "object" || Array.isArray(presetOrSettings)) {
      return createDefaultPreset();
    }

    var cloned = deepClone(presetOrSettings);
    var hasSettingsObj =
      hasOwn(cloned, "settings") &&
      cloned.settings &&
      typeof cloned.settings === "object" &&
      !Array.isArray(cloned.settings);

    var rawSettings = hasSettingsObj ? cloned.settings : cloned;
    var normalizedSettings = {};

    // Copy all fields from rawSettings first (preserving unknown/experimental settings)
    var rawKeys = Object.keys(rawSettings);
    for (var i = 0; i < rawKeys.length; i++) {
      var rk = rawKeys[i];
      if (!hasSettingsObj && rk === "name") continue;
      normalizedSettings[rk] = deepClone(rawSettings[rk]);
    }

    // Fill missing known defaults without overwriting explicit values
    var defKeys = Object.keys(DEFAULT_HYPAV3_SETTINGS);
    for (var j = 0; j < defKeys.length; j++) {
      var dk = defKeys[j];
      if (normalizedSettings[dk] === undefined) {
        normalizedSettings[dk] = deepClone(DEFAULT_HYPAV3_SETTINGS[dk]);
      }
    }

    if (!hasSettingsObj) {
      return {
        name: typeof cloned.name === "string" && cloned.name.trim() ? cloned.name : "Default HypaV3",
        settings: normalizedSettings
      };
    }

    cloned.name = typeof cloned.name === "string" && cloned.name.trim() ? cloned.name : "Default HypaV3";
    cloned.settings = normalizedSettings;
    return cloned;
  }

  /**
   * Losslessly imports a RisuAI HypaV3Preset JSON string or object.
   * Preserves all unknown and experimental fields at both top-level and settings-level.
   */
  function importPresetJson(jsonOrObj) {
    var parsed;
    if (typeof jsonOrObj === "string") {
      try {
        parsed = JSON.parse(jsonOrObj);
      } catch (err) {
        throw new Error("Invalid HypaV3 preset JSON: " + err.message);
      }
    } else {
      parsed = jsonOrObj;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("HypaV3 preset must be a JSON object");
    }

    return normalizePreset(parsed);
  }

  /**
   * Losslessly exports a HypaV3Preset to a plain object (preserving unknown/experimental fields).
   */
  function exportPresetObject(preset) {
    return normalizePreset(preset);
  }

  /**
   * Losslessly exports a HypaV3Preset to formatted JSON string.
   */
  function exportPresetJson(preset, indent) {
    var spaces = typeof indent === "number" ? indent : 2;
    return JSON.stringify(exportPresetObject(preset), null, spaces);
  }

  function createEmptyCharData(charId) {
    return {
      charId: charId,
      chatLog: [],
      summaries: [],
      categories: [{ id: "default", name: "General" }],
      metrics: {
        lastImportantSummaries: [],
        lastRecentSummaries: [],
        lastSimilarSummaries: [],
        lastRandomSummaries: []
      }
    };
  }

  function extractResponseText(res) {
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

  function createHypaV3Engine(initialState) {
    var stores = Object.create(null);
    var idCounter = 0;

    function nextId(prefix) {
      idCounter += 1;
      return prefix + "_" + Date.now().toString(36) + "_" + idCounter;
    }

    function ensureCharacter(charId) {
      var id = normalizeCharId(charId);
      if (!hasOwn(stores, id)) {
        stores[id] = createEmptyCharData(id);
      }
      return stores[id];
    }

    function getCharacterData(charId) {
      var id = normalizeCharId(charId);
      return hasOwn(stores, id) ? deepClone(stores[id]) : null;
    }

    function listCharacters() {
      return Object.keys(stores);
    }

    function resetCharacter(charId) {
      var id = normalizeCharId(charId);
      delete stores[id];
    }

    function resetAll() {
      stores = Object.create(null);
    }

    /**
     * Records a conversation turn identically into every participating character's chatLog.
     * Non-participants never receive the turn.
     */
    function recordTurn(input) {
      var payload = input && typeof input === "object" ? input : {};
      var rawParticipants = Array.isArray(payload.participants) ? payload.participants : [];
      var uniqueParticipants = [];
      var seen = Object.create(null);

      for (var i = 0; i < rawParticipants.length; i++) {
        var pid = String(rawParticipants[i] || "").trim().toLowerCase();
        if (!pid || seen[pid]) continue;
        seen[pid] = true;
        uniqueParticipants.push(pid);
      }

      if (uniqueParticipants.length === 0) {
        throw new Error("HypaV3Engine.recordTurn requires at least one participant");
      }

      var turnId =
        typeof payload.turnId === "string" && payload.turnId.trim()
          ? payload.turnId.trim()
          : nextId("turn");

      var baseTurn = {
        turnId: turnId,
        role: payload.role === "user" || payload.role === "system" ? payload.role : "assistant",
        name: payload.name !== undefined && payload.name !== null ? String(payload.name) : "",
        content: payload.content !== undefined && payload.content !== null ? String(payload.content) : "",
        participants: uniqueParticipants.slice(),
        timestamp: typeof payload.timestamp === "number" ? payload.timestamp : Date.now(),
        meta: payload.meta && typeof payload.meta === "object" ? deepClone(payload.meta) : {}
      };

      for (var p = 0; p < uniqueParticipants.length; p++) {
        var charStore = ensureCharacter(uniqueParticipants[p]);
        var existingIdx = -1;
        for (var idx = 0; idx < charStore.chatLog.length; idx++) {
          if (charStore.chatLog[idx].turnId === turnId) {
            existingIdx = idx;
            break;
          }
        }
        var turnCopy = deepClone(baseTurn);
        if (existingIdx >= 0) {
          charStore.chatLog[existingIdx] = turnCopy;
        } else {
          charStore.chatLog.push(turnCopy);
        }
      }

      return {
        turnId: turnId,
        participants: uniqueParticipants,
        turn: deepClone(baseTurn)
      };
    }

    /**
     * Syncs an edit to turnId across ALL participating charId logs.
     */
    function updateTurn(turnId, patch) {
      if (!turnId || !patch || typeof patch !== "object") {
        return { turnId: turnId || "", updatedCharIds: [] };
      }
      var targetId = String(turnId).trim();
      var updatedCharIds = [];
      var charIds = Object.keys(stores);

      for (var i = 0; i < charIds.length; i++) {
        var cid = charIds[i];
        var log = stores[cid].chatLog;
        for (var j = 0; j < log.length; j++) {
          if (log[j].turnId === targetId) {
            if (hasOwn(patch, "content") && patch.content !== undefined) {
              log[j].content = String(patch.content);
            }
            if (hasOwn(patch, "role") && patch.role !== undefined) {
              log[j].role = patch.role;
            }
            if (hasOwn(patch, "name") && patch.name !== undefined) {
              log[j].name = String(patch.name);
            }
            if (hasOwn(patch, "timestamp") && typeof patch.timestamp === "number") {
              log[j].timestamp = patch.timestamp;
            }
            if (hasOwn(patch, "meta") && patch.meta && typeof patch.meta === "object") {
              log[j].meta = Object.assign({}, log[j].meta || {}, deepClone(patch.meta));
            }
            updatedCharIds.push(cid);
          }
        }
      }

      return {
        turnId: targetId,
        updatedCharIds: updatedCharIds
      };
    }

    function adjustMetricsOnRemove(metrics, removedIdx) {
      var fields = [
        "lastImportantSummaries",
        "lastRecentSummaries",
        "lastSimilarSummaries",
        "lastRandomSummaries"
      ];
      for (var f = 0; f < fields.length; f++) {
        var key = fields[f];
        var arr = Array.isArray(metrics[key]) ? metrics[key] : [];
        var next = [];
        for (var k = 0; k < arr.length; k++) {
          var v = arr[k];
          if (v === removedIdx) continue;
          next.push(v > removedIdx ? v - 1 : v);
        }
        metrics[key] = next;
      }
    }

    /**
     * Syncs deletion of turnId across ALL participating charId logs.
     */
    function deleteTurn(turnId, opts) {
      if (!turnId) {
        return { turnId: "", deletedFromCharIds: [] };
      }
      var targetId = String(turnId).trim();
      var options = opts && typeof opts === "object" ? opts : {};
      var preserveOrphaned = options.preserveOrphanedMemory !== false;
      var deletedFromCharIds = [];
      var charIds = Object.keys(stores);

      for (var i = 0; i < charIds.length; i++) {
        var cid = charIds[i];
        var store = stores[cid];
        var prevLen = store.chatLog.length;
        store.chatLog = store.chatLog.filter(function (t) {
          return t.turnId !== targetId;
        });

        if (store.chatLog.length !== prevLen) {
          deletedFromCharIds.push(cid);
        }

        // Remove turnId references from summaries; drop orphaned only when preserveOrphaned === false
        for (var s = store.summaries.length - 1; s >= 0; s--) {
          var summary = store.summaries[s];
          if (Array.isArray(summary.chatMemos) && summary.chatMemos.indexOf(targetId) !== -1) {
            summary.chatMemos = summary.chatMemos.filter(function (m) {
              return m !== targetId;
            });
            if (summary.chatMemos.length === 0 && !preserveOrphaned) {
              store.summaries.splice(s, 1);
              adjustMetricsOnRemove(store.metrics, s);
            }
          }
        }
      }

      return {
        turnId: targetId,
        deletedFromCharIds: deletedFromCharIds
      };
    }

    function getCoveredTurnIdSet(charStore) {
      var covered = Object.create(null);
      for (var i = 0; i < charStore.summaries.length; i++) {
        var memos = charStore.summaries[i].chatMemos;
        if (!Array.isArray(memos)) continue;
        for (var j = 0; j < memos.length; j++) {
          covered[memos[j]] = true;
        }
      }
      return covered;
    }

    function getPendingTurns(charId, presetOrSettings) {
      var id = normalizeCharId(charId);
      if (!hasOwn(stores, id)) return [];
      var store = stores[id];
      var preset = normalizePreset(presetOrSettings);
      var settings = preset.settings;
      var covered = getCoveredTurnIdSet(store);
      var pending = [];

      for (var i = 0; i < store.chatLog.length; i++) {
        var turn = store.chatLog[i];
        if (covered[turn.turnId]) continue;
        if (settings.doNotSummarizeUserMessage && turn.role === "user") continue;
        pending.push(deepClone(turn));
      }

      return pending;
    }

    function shouldTriggerAutoSummarize(charId, presetOrSettings, opts) {
      var options = opts && typeof opts === "object" ? opts : {};
      var preset = normalizePreset(presetOrSettings);
      var settings = preset.settings;
      var trigger = options.trigger || "turn";
      var pending = getPendingTurns(charId, preset);

      if (pending.length === 0) return false;
      if (trigger === "finish") return true;
      if (trigger === "return") {
        return settings.autoSummarizeOnReturn === true || options.autoSummarizeOnReturn === true;
      }

      var maxPer =
        typeof settings.maxChatsPerSummary === "number" && settings.maxChatsPerSummary >= 1
          ? Math.floor(settings.maxChatsPerSummary)
          : 6;
      var extraRatio =
        typeof settings.extraSummarizationRatio === "number" && settings.extraSummarizationRatio > 0
          ? settings.extraSummarizationRatio
          : 0;
      var threshold = maxPer * (1 + extraRatio);
      return pending.length > threshold;
    }

    function resolveModelAndCheckAux(settings, opts) {
      var resolvedModel =
        (typeof settings.summarizationModel === "string" && settings.summarizationModel.trim()) ||
        (typeof opts.summarizationModel === "string" && opts.summarizationModel.trim()) ||
        "";

      var auxUnconfigured =
        opts.auxConfigured === false || typeof opts.completeChat !== "function";

      return {
        model: resolvedModel,
        auxUnconfigured: auxUnconfigured
      };
    }

    /**
     * Summarizes pending eligible turns for charId.
     * Gracefully degrades without throwing or dropping turns if aux is unconfigured or errors.
     */
    async function summarizePending(charId, opts) {
      var id = normalizeCharId(charId);
      var options = opts && typeof opts === "object" ? opts : {};
      var preset = normalizePreset(options.preset);
      var settings = preset.settings;
      var store = ensureCharacter(id);

      var pending = getPendingTurns(id, preset);
      if (pending.length === 0) {
        return { ok: true, skipped: false, created: [], reason: "no_pending_turns" };
      }

      var modelInfo = resolveModelAndCheckAux(settings, options);
      if (modelInfo.auxUnconfigured) {
        var warnMsg = "Auxiliary model is not configured; HypaV3 summarization skipped.";
        if (typeof options.onWarning === "function") {
          options.onWarning(warnMsg);
        }
        return {
          ok: false,
          skipped: true,
          reason: "aux_unconfigured",
          warning: warnMsg,
          created: []
        };
      }

      var maxPer =
        typeof settings.maxChatsPerSummary === "number" && settings.maxChatsPerSummary >= 1
          ? Math.floor(settings.maxChatsPerSummary)
          : 6;
      var extraRatio =
        typeof settings.extraSummarizationRatio === "number" && settings.extraSummarizationRatio > 0
          ? settings.extraSummarizationRatio
          : 0;
      var bufferCount = options.respectBuffer ? Math.floor(maxPer * extraRatio) : 0;
      var separator =
        typeof settings.summaryChunkSeparator === "string"
          ? settings.summaryChunkSeparator
          : "\n\n";

      var summarizableCount = Math.max(0, pending.length - bufferCount);
      if (summarizableCount === 0) {
        return { ok: true, skipped: false, created: [], reason: "within_buffer" };
      }

      var created = [];
      var cursor = 0;
      var maxBatches =
        typeof options.maxBatches === "number" && options.maxBatches > 0
          ? Math.floor(options.maxBatches)
          : Infinity;
      var batchesRun = 0;

      while (cursor < summarizableCount && batchesRun < maxBatches) {
        var end = Math.min(cursor + maxPer, summarizableCount);
        var chunk = pending.slice(cursor, end);
        var chunkText = chunk
          .map(function (t) {
            var speaker = t.name && t.name.trim() ? t.name.trim() : t.role;
            return speaker + ": " + t.content;
          })
          .join(separator);

        var messages = [
          { role: "system", content: settings.summarizationPrompt },
          { role: "user", content: chunkText }
        ];

        var rawResp;
        try {
          rawResp = await options.completeChat(messages, {
            role: "aux",
            model: modelInfo.model,
            charId: id,
            purpose: "summarize"
          });
        } catch (err) {
          var errMsg = "HypaV3 summarization failed: " + (err && err.message ? err.message : String(err));
          if (typeof options.onWarning === "function") {
            options.onWarning(errMsg);
          }
          return {
            ok: false,
            skipped: false,
            reason: "llm_error",
            error: errMsg,
            warning: errMsg,
            created: created
          };
        }

        var summaryText = extractResponseText(rawResp).trim();
        if (!summaryText) {
          var emptyMsg = "HypaV3 summarization returned empty response.";
          if (typeof options.onWarning === "function") {
            options.onWarning(emptyMsg);
          }
          return {
            ok: false,
            skipped: false,
            reason: "empty_response",
            warning: emptyMsg,
            created: created
          };
        }

        var now = Date.now();
        var summaryEntry = {
          id: nextId("sum"),
          text: summaryText,
          chatMemos: chunk.map(function (t) {
            return t.turnId;
          }),
          isImportant: false,
          categoryId: "default",
          tags: [],
          createdAt: now,
          updatedAt: now
        };

        store.summaries.push(summaryEntry);
        created.push(deepClone(summaryEntry));
        cursor = end;
        batchesRun += 1;
      }

      return {
        ok: true,
        skipped: false,
        created: created,
        modelUsed: modelInfo.model || "aux"
      };
    }

    /**
     * Merges and re-summarizes selected summary indices for charId.
     */
    async function resummarizeSelected(charId, indices, opts) {
      var id = normalizeCharId(charId);
      var options = opts && typeof opts === "object" ? opts : {};
      var preset = normalizePreset(options.preset);
      var settings = preset.settings;
      var store = ensureCharacter(id);

      var rawIndices = Array.isArray(indices) ? indices : [];
      var uniqueValid = [];
      var seen = Object.create(null);
      for (var i = 0; i < rawIndices.length; i++) {
        var idx = Number(rawIndices[i]);
        if (!Number.isInteger(idx) || idx < 0 || idx >= store.summaries.length || seen[idx]) {
          continue;
        }
        seen[idx] = true;
        uniqueValid.push(idx);
      }
      uniqueValid.sort(function (a, b) {
        return a - b;
      });

      if (uniqueValid.length === 0) {
        return { ok: false, skipped: false, reason: "no_indices_selected" };
      }

      var modelInfo = resolveModelAndCheckAux(settings, options);
      if (modelInfo.auxUnconfigured) {
        var warnMsg = "Auxiliary model is not configured; re-summarization skipped.";
        if (typeof options.onWarning === "function") {
          options.onWarning(warnMsg);
        }
        return {
          ok: false,
          skipped: true,
          reason: "aux_unconfigured",
          warning: warnMsg
        };
      }

      var separator =
        typeof settings.summaryChunkSeparator === "string"
          ? settings.summaryChunkSeparator
          : "\n\n";

      var texts = [];
      var mergedMemos = [];
      var memoSeen = Object.create(null);
      var mergedTags = [];
      var tagSeen = Object.create(null);
      var anyImportant = false;
      var targetCategory = store.summaries[uniqueValid[0]].categoryId || "default";

      for (var k = 0; k < uniqueValid.length; k++) {
        var item = store.summaries[uniqueValid[k]];
        texts.push(item.text);
        if (item.isImportant) anyImportant = true;
        if (Array.isArray(item.chatMemos)) {
          for (var m = 0; m < item.chatMemos.length; m++) {
            var memo = item.chatMemos[m];
            if (!memoSeen[memo]) {
              memoSeen[memo] = true;
              mergedMemos.push(memo);
            }
          }
        }
        if (Array.isArray(item.tags)) {
          for (var t = 0; t < item.tags.length; t++) {
            var tag = item.tags[t];
            if (!tagSeen[tag]) {
              tagSeen[tag] = true;
              mergedTags.push(tag);
            }
          }
        }
      }

      var messages = [
        { role: "system", content: settings.reSummarizationPrompt },
        { role: "user", content: texts.join(separator) }
      ];

      var rawResp;
      try {
        rawResp = await options.completeChat(messages, {
          role: "aux",
          model: modelInfo.model,
          charId: id,
          purpose: "resummarize"
        });
      } catch (err) {
        var errMsg = "HypaV3 re-summarization failed: " + (err && err.message ? err.message : String(err));
        if (typeof options.onWarning === "function") {
          options.onWarning(errMsg);
        }
        return { ok: false, skipped: false, reason: "llm_error", error: errMsg, warning: errMsg };
      }

      var mergedText = extractResponseText(rawResp).trim();
      if (!mergedText) {
        var emptyMsg = "HypaV3 re-summarization returned empty response.";
        if (typeof options.onWarning === "function") {
          options.onWarning(emptyMsg);
        }
        return { ok: false, skipped: false, reason: "empty_response", warning: emptyMsg };
      }

      var now = Date.now();
      var firstIdx = uniqueValid[0];
      var mergedSummary = {
        id: nextId("sum"),
        text: mergedText,
        chatMemos: mergedMemos,
        isImportant: anyImportant,
        categoryId: targetCategory,
        tags: mergedTags,
        createdAt: store.summaries[firstIdx].createdAt || now,
        updatedAt: now
      };

      store.summaries[firstIdx] = mergedSummary;
      var removedIndices = uniqueValid.slice(1);
      for (var r = removedIndices.length - 1; r >= 0; r--) {
        var remIdx = removedIndices[r];
        store.summaries.splice(remIdx, 1);
        adjustMetricsOnRemove(store.metrics, remIdx);
      }

      return {
        ok: true,
        skipped: false,
        mergedIndex: firstIdx,
        removedIndices: removedIndices,
        summary: deepClone(mergedSummary),
        modelUsed: modelInfo.model || "aux"
      };
    }

    function runRetrieverSearch(retriever, docs, queryText, topK) {
      if (!docs || docs.length === 0 || !queryText) return [];
      var target = retriever || LocalRetrieval;
      if (!target) return [];

      if (typeof target.createIndex === "function") {
        var idx = target.createIndex(docs);
        return idx.search(queryText, topK);
      }
      if (typeof target.search === "function") {
        return target.search(docs, queryText, topK);
      }
      return [];
    }

    /**
     * Compiles HypaMemory v3 context for charId within budgetTokens * memoryTokensRatio:
     * 1. Allocates isImportant summaries first.
     * 2. Splits remaining budget across recentMemoryRatio, similarMemoryRatio, and remaining random/exploratory slots.
     * 3. Deduplicates across buckets and updates charData.metrics.
     */
    function compileMemoryContext(charId, queryText, budgetTokens, presetOrSettings, retriever, opts) {
      var id = normalizeCharId(charId);
      var store = ensureCharacter(id);
      var preset = normalizePreset(presetOrSettings);
      var settings = preset.settings;
      var options = opts && typeof opts === "object" ? opts : {};
      var rng = typeof options.rng === "function" ? options.rng : Math.random;

      var totalMemoryBudget = Math.max(
        0,
        Math.floor(Number(budgetTokens || 0) * clamp01(settings.memoryTokensRatio))
      );

      var metrics = {
        lastImportantSummaries: [],
        lastRecentSummaries: [],
        lastSimilarSummaries: [],
        lastRandomSummaries: []
      };

      if (totalMemoryBudget <= 0 || store.summaries.length === 0) {
        store.metrics = deepClone(metrics);
        return {
          charId: id,
          text: "",
          budgetTokens: totalMemoryBudget,
          usedTokens: 0,
          selected: [],
          metrics: metrics
        };
      }

      var summaries = store.summaries;
      var usedIndices = Object.create(null);
      var selected = [];
      var remainingBudget = totalMemoryBudget;
      var usedTokens = 0;

      function trySelect(idx, source) {
        if (usedIndices[idx]) return false;
        var sum = summaries[idx];
        if (!sum || !sum.text) return false;
        var tok = estimateTokens(sum.text);
        if (tok > remainingBudget) return false;

        usedIndices[idx] = true;
        remainingBudget -= tok;
        usedTokens += tok;
        selected.push({
          index: idx,
          id: sum.id,
          text: sum.text,
          source: source,
          tokens: tok,
          isImportant: Boolean(sum.isImportant),
          categoryId: sum.categoryId || "default"
        });
        return true;
      }

      // 1. Important summaries first
      for (var i = 0; i < summaries.length; i++) {
        if (summaries[i].isImportant) {
          if (trySelect(i, "important")) {
            metrics.lastImportantSummaries.push(i);
          }
        }
      }

      // 2. Budget split for remaining memory budget
      var leftoverBudget = remainingBudget;
      var recentRatio = clamp01(settings.recentMemoryRatio);
      var similarRatio = clamp01(settings.similarMemoryRatio);
      var ratioSum = recentRatio + similarRatio;
      if (ratioSum > 1) {
        recentRatio = recentRatio / ratioSum;
        similarRatio = similarRatio / ratioSum;
      }

      var recentBudget = Math.floor(leftoverBudget * recentRatio);
      var similarBudget = Math.floor(leftoverBudget * similarRatio);
      var randomBudget = Math.max(0, leftoverBudget - recentBudget - similarBudget);

      // 3. Recent summaries (newest to oldest)
      var recentUsed = 0;
      for (var r = summaries.length - 1; r >= 0; r--) {
        if (usedIndices[r]) continue;
        var rTok = estimateTokens(summaries[r].text);
        if (recentUsed + rTok > recentBudget) continue;
        if (trySelect(r, "recent")) {
          recentUsed += rTok;
          metrics.lastRecentSummaries.push(r);
        }
      }

      // 4. Similar summaries (via local-retrieval over queryText + last queryChatCount turns)
      var qCount =
        typeof settings.queryChatCount === "number" && settings.queryChatCount > 0
          ? Math.floor(settings.queryChatCount)
          : 0;
      var queryParts = [];
      if (qCount > 0 && store.chatLog.length > 0) {
        var recentTurns = store.chatLog.slice(-qCount);
        for (var qt = 0; qt < recentTurns.length; qt++) {
          if (recentTurns[qt].content) {
            queryParts.push(recentTurns[qt].content);
          }
        }
      }
      var explicitQuery =
        typeof queryText === "string" && queryText.trim() ? queryText.trim() : "";
      if (explicitQuery && queryParts.indexOf(explicitQuery) === -1) {
        queryParts.push(explicitQuery);
      }
      var combinedQuery = queryParts.join("\n").trim();

      if (similarBudget > 0 && combinedQuery) {
        var candidateDocs = [];
        for (var c = 0; c < summaries.length; c++) {
          if (!usedIndices[c] && summaries[c].text) {
            candidateDocs.push({ id: c, text: summaries[c].text });
          }
        }

        if (candidateDocs.length > 0) {
          var matches = runRetrieverSearch(
            retriever || LocalRetrieval,
            candidateDocs,
            combinedQuery,
            candidateDocs.length
          );

          if (settings.enableSimilarityCorrection && matches.length > 1) {
            // Slight recency/adjacency correction favoring newer or adjacent chunks on near-ties
            matches = matches.slice().sort(function (a, b) {
              var adjA = a.score + (Number(a.id) / Math.max(1, summaries.length)) * 0.002;
              var adjB = b.score + (Number(b.id) / Math.max(1, summaries.length)) * 0.002;
              return adjB - adjA;
            });
          }

          var similarUsed = 0;
          for (var m = 0; m < matches.length; m++) {
            var matchIdx = Number(matches[m].id);
            if (!Number.isInteger(matchIdx) || usedIndices[matchIdx]) continue;
            var sTok = estimateTokens(summaries[matchIdx].text);
            if (similarUsed + sTok > similarBudget) continue;
            if (trySelect(matchIdx, "similar")) {
              similarUsed += sTok;
              metrics.lastSimilarSummaries.push(matchIdx);
            }
          }
        }
      }

      // 5. Random / exploratory slots from leftover ratio
      if (randomBudget > 0) {
        var pool = [];
        for (var u = 0; u < summaries.length; u++) {
          if (!usedIndices[u] && summaries[u].text) {
            pool.push(u);
          }
        }
        // Fisher-Yates shuffle with injectable rng
        for (var sh = pool.length - 1; sh > 0; sh--) {
          var pick = Math.floor(rng() * (sh + 1));
          if (pick < 0) pick = 0;
          if (pick > sh) pick = sh;
          var tmp = pool[sh];
          pool[sh] = pool[pick];
          pool[pick] = tmp;
        }
        var randomUsed = 0;
        for (var pIdx = 0; pIdx < pool.length; pIdx++) {
          var candIdx = pool[pIdx];
          var randTok = estimateTokens(summaries[candIdx].text);
          if (randomUsed + randTok > randomBudget) continue;
          if (trySelect(candIdx, "random")) {
            randomUsed += randTok;
            metrics.lastRandomSummaries.push(candIdx);
          }
        }
      }

      store.metrics = deepClone(metrics);

      var separator =
        typeof settings.summaryChunkSeparator === "string"
          ? settings.summaryChunkSeparator
          : "\n\n";

      var text = selected
        .map(function (item) {
          return item.text;
        })
        .join(separator);

      return {
        charId: id,
        text: text,
        budgetTokens: totalMemoryBudget,
        usedTokens: usedTokens,
        selected: selected,
        metrics: deepClone(metrics)
      };
    }

    // Manual Summary & Category CRUD
    function editSummary(charId, index, patch) {
      var id = normalizeCharId(charId);
      var store = ensureCharacter(id);
      if (!Number.isInteger(index) || index < 0 || index >= store.summaries.length) {
        throw new Error("Summary index out of range: " + index);
      }
      var target = store.summaries[index];
      var p = patch && typeof patch === "object" ? patch : {};
      if (hasOwn(p, "text") && p.text !== undefined) target.text = String(p.text);
      if (hasOwn(p, "isImportant")) target.isImportant = Boolean(p.isImportant);
      if (hasOwn(p, "categoryId") && p.categoryId) target.categoryId = String(p.categoryId);
      if (hasOwn(p, "tags") && Array.isArray(p.tags)) target.tags = p.tags.slice();
      target.updatedAt = Date.now();
      return deepClone(target);
    }

    function deleteSummary(charId, index) {
      var id = normalizeCharId(charId);
      var store = ensureCharacter(id);
      if (!Number.isInteger(index) || index < 0 || index >= store.summaries.length) {
        return false;
      }
      store.summaries.splice(index, 1);
      adjustMetricsOnRemove(store.metrics, index);
      return true;
    }

    function toggleImportant(charId, index, forceValue) {
      var id = normalizeCharId(charId);
      var store = ensureCharacter(id);
      if (!Number.isInteger(index) || index < 0 || index >= store.summaries.length) {
        throw new Error("Summary index out of range: " + index);
      }
      var target = store.summaries[index];
      target.isImportant =
        typeof forceValue === "boolean" ? forceValue : !Boolean(target.isImportant);
      target.updatedAt = Date.now();
      return target.isImportant;
    }

    function addCategory(charId, category) {
      var id = normalizeCharId(charId);
      var store = ensureCharacter(id);
      var cat = category && typeof category === "object" ? category : {};
      var catId = String(cat.id || cat.name || "").trim();
      if (!catId) {
        throw new Error("Category id or name is required");
      }
      var catName = String(cat.name || catId).trim();
      for (var i = 0; i < store.categories.length; i++) {
        if (store.categories[i].id === catId) {
          store.categories[i].name = catName;
          return deepClone(store.categories[i]);
        }
      }
      var created = { id: catId, name: catName };
      store.categories.push(created);
      return deepClone(created);
    }

    function setCategory(charId, index, categoryId) {
      var id = normalizeCharId(charId);
      var store = ensureCharacter(id);
      if (!Number.isInteger(index) || index < 0 || index >= store.summaries.length) {
        throw new Error("Summary index out of range: " + index);
      }
      var catId = String(categoryId || "default").trim() || "default";
      var exists = store.categories.some(function (c) {
        return c.id === catId;
      });
      if (!exists) {
        store.categories.push({ id: catId, name: catId });
      }
      store.summaries[index].categoryId = catId;
      store.summaries[index].updatedAt = Date.now();
      return deepClone(store.summaries[index]);
    }

    function deleteCategory(charId, categoryId) {
      var id = normalizeCharId(charId);
      var store = ensureCharacter(id);
      var catId = String(categoryId || "").trim();
      if (!catId || catId === "default") return false;
      var before = store.categories.length;
      store.categories = store.categories.filter(function (c) {
        return c.id !== catId;
      });
      if (store.categories.length === before) return false;
      for (var i = 0; i < store.summaries.length; i++) {
        if (store.summaries[i].categoryId === catId) {
          store.summaries[i].categoryId = "default";
        }
      }
      return true;
    }

    function serialize() {
      var characters = {};
      var keys = Object.keys(stores);
      for (var i = 0; i < keys.length; i++) {
        characters[keys[i]] = deepClone(stores[keys[i]]);
      }
      return {
        version: 1,
        characters: characters
      };
    }

    function deserialize(data) {
      stores = Object.create(null);
      if (!data || typeof data !== "object") return;

      var charMap =
        data.characters && typeof data.characters === "object" ? data.characters : data;
      var keys = Object.keys(charMap);
      for (var i = 0; i < keys.length; i++) {
        var rawKey = keys[i];
        if (rawKey === "version") continue;
        var normKey = String(rawKey || "").trim().toLowerCase();
        if (!normKey) continue;
        var entry = charMap[rawKey];
        if (!entry || typeof entry !== "object") continue;

        var empty = createEmptyCharData(normKey);
        empty.chatLog = Array.isArray(entry.chatLog) ? deepClone(entry.chatLog) : [];
        empty.summaries = Array.isArray(entry.summaries) ? deepClone(entry.summaries) : [];
        empty.categories =
          Array.isArray(entry.categories) && entry.categories.length > 0
            ? deepClone(entry.categories)
            : empty.categories;
        if (entry.metrics && typeof entry.metrics === "object") {
          empty.metrics = {
            lastImportantSummaries: Array.isArray(entry.metrics.lastImportantSummaries)
              ? entry.metrics.lastImportantSummaries.slice()
              : [],
            lastRecentSummaries: Array.isArray(entry.metrics.lastRecentSummaries)
              ? entry.metrics.lastRecentSummaries.slice()
              : [],
            lastSimilarSummaries: Array.isArray(entry.metrics.lastSimilarSummaries)
              ? entry.metrics.lastSimilarSummaries.slice()
              : [],
            lastRandomSummaries: Array.isArray(entry.metrics.lastRandomSummaries)
              ? entry.metrics.lastRandomSummaries.slice()
              : []
          };
        }
        stores[normKey] = empty;
      }
    }

    if (initialState) {
      deserialize(initialState);
    }

    return {
      ensureCharacter: ensureCharacter,
      getCharacterData: getCharacterData,
      listCharacters: listCharacters,
      resetCharacter: resetCharacter,
      resetAll: resetAll,
      recordTurn: recordTurn,
      updateTurn: updateTurn,
      deleteTurn: deleteTurn,
      getPendingTurns: getPendingTurns,
      shouldTriggerAutoSummarize: shouldTriggerAutoSummarize,
      summarizePending: summarizePending,
      resummarizeSelected: resummarizeSelected,
      compileMemoryContext: compileMemoryContext,
      editSummary: editSummary,
      deleteSummary: deleteSummary,
      toggleImportant: toggleImportant,
      addCategory: addCategory,
      setCategory: setCategory,
      deleteCategory: deleteCategory,
      serialize: serialize,
      deserialize: deserialize
    };
  }

  return {
    DEFAULT_HYPAV3_SETTINGS: DEFAULT_HYPAV3_SETTINGS,
    DEFAULT_SUMMARIZATION_PROMPT: DEFAULT_SUMMARIZATION_PROMPT,
    DEFAULT_RESUMMARIZATION_PROMPT: DEFAULT_RESUMMARIZATION_PROMPT,
    createDefaultPreset: createDefaultPreset,
    normalizePreset: normalizePreset,
    importPresetJson: importPresetJson,
    exportPresetObject: exportPresetObject,
    exportPresetJson: exportPresetJson,
    estimateTokens: estimateTokens,
    createHypaV3Engine: createHypaV3Engine
  };
});
