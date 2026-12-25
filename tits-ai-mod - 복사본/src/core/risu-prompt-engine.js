(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.RisuPromptEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const BUILTIN_MACROS = [
    "char",
    "user",
    "persona",
    "tits_pc_meta",
    "tits_pc_body",
    "tits_pc_outfit",
    "tits_pc_status",
    "tits_location",
    "tits_time",
    "tits_crew_outfits",
    "tits_active_ledger",
  ];

  const LEGACY_LIVE_CONTEXT_TEXT = [
    "PC Body: {{tits_pc_body}}",
    "PC Outfit: {{tits_pc_outfit}}",
    "PC Status: {{tits_pc_status}}",
    "Crew Outfits: {{tits_crew_outfits}}",
    "Active Ledger: {{tits_active_ledger}}",
  ].join("\n");

  const UNIFIED_LIVE_CONTEXT_TEXT = [
    "=== [PLAYER CHARACTER: {{user}}] ===",
    "{{tits_pc_meta}}",
    "Appearance:",
    "{{tits_pc_body}}",
    "Equipped Outfit:",
    "{{tits_pc_outfit}}",
    "Status & Stats:",
    "{{tits_pc_status}}",
    "Active Ledger (Traits / Marks / Temp Effects / Quests):",
    "{{tits_active_ledger}}",
    "",
    "=== [CREW OUTFITS] ===",
    "{{tits_crew_outfits}}",
  ].join("\n");

  function migrateDefaultLiveContextBlock(preset) {
    if (!preset || typeof preset !== "object") return false;
    if (preset.id && preset.id !== "default") return false;
    if (!Array.isArray(preset.promptTemplate)) return false;
    let changed = false;
    for (let i = 0; i < preset.promptTemplate.length; i++) {
      const blk = preset.promptTemplate[i];
      if (
        blk &&
        blk.type === "plain" &&
        blk.type2 === "globalNote" &&
        blk.name === "TiTS Live Context" &&
        String(blk.text || "").trim() === LEGACY_LIVE_CONTEXT_TEXT.trim()
      ) {
        blk.text = UNIFIED_LIVE_CONTEXT_TEXT;
        changed = true;
      }
    }
    return changed;
  }

  const DEFAULT_INLINE_DELTA_PROMPT = [
    "When narrative events alter inventory, traits, visible marks, temporary effects, quests, equipped outfits/locks, or character relationship metrics, append a single XML block at the very end of your reply:",
    "<tits_delta>",
    '{"ops":[{"op":"item_add","name":"","category":"misc"},{"op":"relation_delta","charId":"","impression":0,"credibility":0,"deference":0}]}',
    "</tits_delta>",
    "Allowed ops: item_add, item_remove, trait_add, trait_remove, mark_add, mark_remove, effect_add, effect_remove, quest_add, quest_update, outfit_change, outfit_lock, outfit_unlock, relation_delta, alert_clear.",
    "Omit <tits_delta> entirely if no mechanical state changed during this turn.",
  ].join("\n");

  const DEFAULT_AUX_EXTRACTION_PROMPT = [
    "Analyze the latest roleplay exchange for {{char}} and {{user}} at {{tits_location}} ({{tits_time}}).",
    "Extract ONLY explicit state changes that occurred in the reply as a JSON object inside <tits_delta>...</tits_delta>.",
    "Allowed ops: item_add, item_remove, trait_add, trait_remove, mark_add, mark_remove, effect_add, effect_remove, quest_add, quest_update, outfit_change, outfit_lock, outfit_unlock, relation_delta, alert_clear.",
    'If nothing changed, output <tits_delta>{"ops":[]}</tits_delta>.',
  ].join("\n");

  function createDefaultPreset() {
    return {
      id: "default",
      name: "TiTS Default (Transparent)",
      sendSamplingParams: false,
      temperature: 0.8,
      topP: 1.0,
      frequencyPenalty: 0,
      presencePenalty: 0,
      maxOutput: 1200,
      promptSettings: {
        assistantPrefill: "",
        postEndInnerFormat: "",
        sendChatAsSystem: false,
        sendName: false,
        utilOverride: false,
        trimStartNewChat: false,
      },
      promptTemplate: [
        {
          type: "plain",
          type2: "main",
          role: "system",
          name: "System Prompt",
          enabled: true,
          text: "You are portraying {{char}} and narrating the scene with {{user}} at {{tits_location}} ({{tits_time}}). Stay consistent with character profiles, memories, and current physical/wardrobe state.",
        },
        {
          type: "persona",
          name: "User Persona",
          role2: "system",
          innerFormat: "[User Persona]\n{{slot}}",
          enabled: true,
        },
        {
          type: "description",
          name: "Character Profile & State",
          role2: "system",
          innerFormat: "[Character & Scene Context]\n{{slot}}",
          enabled: true,
        },
        {
          type: "lorebook",
          name: "World & Active Lore",
          role2: "system",
          innerFormat: "[Lore & Extension Context]\n{{slot}}",
          enabled: true,
        },
        {
          type: "memory",
          name: "HypaMemory v3",
          role2: "system",
          innerFormat: "[Long-Term Memory]\n{{slot}}",
          enabled: true,
        },
        {
          type: "plain",
          type2: "globalNote",
          role: "system",
          name: "TiTS Live Context",
          enabled: true,
          text: UNIFIED_LIVE_CONTEXT_TEXT,
        },
        {
          type: "plain",
          type2: "normal",
          role: "system",
          name: "TiTS State Delta Format",
          isDeltaFormat: true,
          enabled: true,
          text: DEFAULT_INLINE_DELTA_PROMPT,
        },
        {
          type: "authornote",
          name: "Author Note",
          role2: "system",
          innerFormat: "[Author Note]\n{{slot}}",
          defaultText: "",
          enabled: true,
        },
        {
          type: "chat",
          name: "Recent Chat History",
          rangeStart: -20,
          rangeEnd: "end",
          chatAsOriginalOnSystem: false,
          enabled: true,
        },
        {
          type: "postEverything",
          name: "Post-Chat Instructions",
          role2: "system",
          innerFormat: "{{slot}}",
          enabled: true,
        },
      ],
    };
  }

  function estimateTokens(text) {
    if (!text) return 0;
    const str = String(text);
    if (!str.length) return 0;
    let cjkCount = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (
        (code >= 0x1100 && code <= 0x11ff) ||
        (code >= 0x3040 && code <= 0x30ff) ||
        (code >= 0x3130 && code <= 0x318f) ||
        (code >= 0x4e00 && code <= 0x9fff) ||
        (code >= 0xac00 && code <= 0xd7af)
      ) {
        cjkCount++;
      }
    }
    const otherLen = str.length - cjkCount;
    return cjkCount + Math.ceil(otherLen / 4);
  }

  function normalizeRole(role) {
    const r = String(role || "system").toLowerCase().trim();
    if (r === "bot" || r === "model" || r === "assistant") return "assistant";
    if (r === "user" || r === "human") return "user";
    return "system";
  }

  function resolveMacroMap(ctx) {
    const c = ctx || {};
    const persona = c.persona && typeof c.persona === "object" ? c.persona : {};
    const charName =
      c.charName ||
      (Array.isArray(c.charNames) && c.charNames.length ? c.charNames.join(", ") : "") ||
      "NPC";
    const userName = persona.username || c.userName || c.pcName || "Captain";
    const personaPrompt =
      persona.personaPrompt !== undefined
        ? String(persona.personaPrompt || "")
        : String(c.personaText || "");

    const map = {
      char: String(charName),
      user: String(userName),
      persona: personaPrompt,
      tits_pc_meta: String(c.pcMeta || ""),
      tits_pc_body: String(c.pcBody || ""),
      tits_pc_outfit: String(c.pcOutfit || ""),
      tits_pc_status: String(c.pcStatus || ""),
      tits_location: String(c.location || ""),
      tits_time: String(c.time || ""),
      tits_crew_outfits: String(c.crewOutfits || ""),
      tits_active_ledger: String(c.activeLedger || ""),
    };

    if (c.macros && typeof c.macros === "object") {
      const keys = Object.keys(c.macros);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        map[k.toLowerCase()] = String(c.macros[k] === undefined ? "" : c.macros[k]);
      }
    }
    return map;
  }

  function expandMacros(text, macroMap) {
    if (text === undefined || text === null) return "";
    let out = String(text);
    const map = macroMap || {};
    for (let pass = 0; pass < 2; pass++) {
      let changed = false;
      out = out.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, function (full, name) {
        const key = String(name).toLowerCase();
        if (Object.prototype.hasOwnProperty.call(map, key)) {
          changed = true;
          return map[key];
        }
        return full;
      });
      if (!changed) break;
    }
    return out;
  }

  function parseChatML(text) {
    const raw = String(text || "");
    const results = [];
    const tagRegex = /<\|im_start\|>([^\n|>]+)\n([\s\S]*?)(?=<\|im_end\|>|<\|im_start\|>|$)/g;
    let match;
    let matchedAny = false;
    while ((match = tagRegex.exec(raw)) !== null) {
      matchedAny = true;
      const header = String(match[1] || "").trim();
      const body = String(match[2] || "").replace(/<\|im_end\|>$/, "").trim();
      if (!body) continue;
      const spaceIdx = header.search(/\s/);
      const rawRole = spaceIdx === -1 ? header : header.slice(0, spaceIdx);
      const rest = spaceIdx === -1 ? "" : header.slice(spaceIdx + 1).trim();
      let name;
      const nameMatch = rest.match(/^name\s*=\s*(.+)$/i);
      if (nameMatch) name = nameMatch[1].trim();
      else if (rest) name = rest;
      results.push({
        role: normalizeRole(rawRole),
        content: body,
        ...(name ? { name } : {}),
      });
    }
    if (!matchedAny && raw.trim()) {
      results.push({
        role: "system",
        content: raw.trim(),
      });
    }
    return results;
  }

  function applyInnerFormat(innerFormat, slotContent, macroMap) {
    const trimmedSlot = String(slotContent || "").trim();
    if (!trimmedSlot) return "";
    if (!innerFormat || typeof innerFormat !== "string") {
      return trimmedSlot;
    }
    let formatted;
    if (/\{\{\s*slot\s*\}\}/i.test(innerFormat)) {
      formatted = innerFormat.replace(/\{\{\s*slot\s*\}\}/gi, trimmedSlot);
    } else {
      formatted = `${innerFormat}\n${trimmedSlot}`;
    }
    return expandMacros(formatted, macroMap).trim();
  }

  function resolveDynamicSlotText(blockType, ctx, macroMap) {
    const c = ctx || {};
    if (blockType === "persona") {
      return expandMacros(macroMap.persona || "", macroMap);
    }
    if (blockType === "description") {
      if (typeof c.descriptionText === "string" && c.descriptionText.trim()) {
        return expandMacros(c.descriptionText, macroMap);
      }
      const parts = [];
      if (c.profileText) parts.push(String(c.profileText).trim());
      if (c.dynamicProfileText) parts.push(String(c.dynamicProfileText).trim());
      if (c.crewOutfitsText) parts.push(String(c.crewOutfitsText).trim());
      return expandMacros(parts.filter(Boolean).join("\n\n"), macroMap);
    }
    if (blockType === "lorebook") {
      if (typeof c.lorebookText === "string" && c.lorebookText.trim()) {
        return expandMacros(c.lorebookText, macroMap);
      }
      const parts = [];
      if (Array.isArray(c.loreEntries)) {
        for (let i = 0; i < c.loreEntries.length; i++) {
          const entry = c.loreEntries[i];
          if (!entry) continue;
          if (typeof entry === "string") parts.push(entry);
          else if (entry.content) {
            parts.push(entry.title ? `[${entry.title}]\n${entry.content}` : entry.content);
          }
        }
      }
      if (Array.isArray(c.extraContextBlocks)) {
        for (let i = 0; i < c.extraContextBlocks.length; i++) {
          const blk = c.extraContextBlocks[i];
          if (blk && blk.content) {
            parts.push(blk.title ? `[${blk.title}]\n${blk.content}` : blk.content);
          }
        }
      }
      return expandMacros(parts.filter(Boolean).join("\n\n"), macroMap);
    }
    if (blockType === "memory") {
      return expandMacros(c.memoryText || c.hypaMemoryText || "", macroMap);
    }
    if (blockType === "postEverything") {
      return expandMacros(c.postEverythingText || "", macroMap);
    }
    return "";
  }

  function isDeltaFormatBlock(block) {
    if (!block || typeof block !== "object") return false;
    if (block.isDeltaFormat === true) return true;
    const name = String(block.name || "").trim().toLowerCase();
    return name === "tits state delta format";
  }

  function stripCacheMetadata(messages) {
    if (!Array.isArray(messages)) return [];
    const out = [];
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m || typeof m !== "object") continue;
      if (m.type === "cache" || m.role === "cache") continue;
      const item = {
        role: normalizeRole(m.role),
        content: typeof m.content === "string" ? m.content : String(m.content || ""),
      };
      if (typeof m.name === "string" && m.name.trim()) {
        item.name = m.name.trim();
      }
      out.push(item);
    }
    return out;
  }

  /**
   * Assemble prompt messages, trace metadata, and ordering warnings from a RisuAI Preset.
   * Never silently reorders messages.
   */
  function buildPrompt(options) {
    const opts = options || {};
    const preset = opts.preset && typeof opts.preset === "object"
      ? opts.preset
      : createDefaultPreset();
    const promptSettings =
      (preset.promptSettings && typeof preset.promptSettings === "object"
        ? preset.promptSettings
        : {}) || {};
    const ctx = opts.context || opts.ctx || {};
    const stateExtractionMode = opts.stateExtractionMode || "inline";
    const macroMap = resolveMacroMap(ctx);

    const template = Array.isArray(preset.promptTemplate)
      ? preset.promptTemplate
      : createDefaultPreset().promptTemplate;

    const messages = [];
    const trace = [];
    const cacheHints = [];

    function pushMessage(role, content, sourceTag, blockName, nameOpt) {
      const cleanContent = String(content || "").trim();
      if (!cleanContent) return -1;
      const idx = messages.length;
      const msg = {
        role: normalizeRole(role),
        content: cleanContent,
      };
      if (typeof nameOpt === "string" && nameOpt.trim()) {
        msg.name = nameOpt.trim();
      }
      messages.push(msg);
      trace.push({
        index: idx,
        role: msg.role,
        sourceTag: String(sourceTag || "plain"),
        blockName: String(blockName || sourceTag || ""),
        tokens: estimateTokens(cleanContent),
      });
      return idx;
    }

    for (let i = 0; i < template.length; i++) {
      const block = template[i];
      if (!block || typeof block !== "object") continue;
      if (block.enabled === false) continue;

      const type = String(block.type || "plain");
      const blockName = String(block.name || type);

      if (type === "plain" || type === "jailbreak" || type === "cot") {
        if (isDeltaFormatBlock(block) && stateExtractionMode !== "inline") {
          continue;
        }
        let rawText = block.text;
        if ((rawText === undefined || rawText === "") && block.type2 === "main") {
          rawText = preset.mainPrompt || "";
        } else if ((rawText === undefined || rawText === "") && block.type2 === "globalNote") {
          rawText = preset.globalNote || "";
        } else if ((rawText === undefined || rawText === "") && type === "jailbreak") {
          rawText = preset.jailbreak || "";
        }
        const expanded = expandMacros(rawText || "", macroMap);
        const sourceTag =
          block.type2 && block.type2 !== "normal" ? `${type}:${block.type2}` : type;
        pushMessage(block.role || "system", expanded, sourceTag, blockName);
        continue;
      }

      if (type === "chatML") {
        const expanded = expandMacros(block.text || "", macroMap);
        const parsed = parseChatML(expanded);
        for (let j = 0; j < parsed.length; j++) {
          pushMessage(parsed[j].role, parsed[j].content, "chatML", blockName, parsed[j].name);
        }
        continue;
      }

      if (
        type === "persona" ||
        type === "description" ||
        type === "lorebook" ||
        type === "postEverything" ||
        type === "memory"
      ) {
        let slotText = resolveDynamicSlotText(type, ctx, macroMap);
        if (type === "postEverything" && !slotText && promptSettings.postEndInnerFormat) {
          slotText = expandMacros(promptSettings.postEndInnerFormat, macroMap);
        }
        const finalText = applyInnerFormat(block.innerFormat, slotText, macroMap);
        if (finalText) {
          pushMessage(block.role2 || "system", finalText, type, blockName);
        }
        continue;
      }

      if (type === "authornote") {
        const rawNote =
          ctx.authorNote !== undefined && ctx.authorNote !== ""
            ? ctx.authorNote
            : preset.authorNote || block.defaultText || "";
        const expanded = expandMacros(rawNote, macroMap);
        const finalText = applyInnerFormat(block.innerFormat, expanded, macroMap);
        if (finalText) {
          pushMessage(block.role2 || "system", finalText, "authornote", blockName);
        }
        continue;
      }

      if (type === "chat") {
        const chatLog = Array.isArray(ctx.chatLog) ? ctx.chatLog : [];
        const start = typeof block.rangeStart === "number" ? block.rangeStart : 0;
        const end =
          block.rangeEnd === "end" || block.rangeEnd === undefined || block.rangeEnd === null
            ? undefined
            : block.rangeEnd;
        const sliced = chatLog.slice(start, end);
        for (let j = 0; j < sliced.length; j++) {
          const turn = sliced[j];
          if (!turn || typeof turn !== "object") continue;
          let role = normalizeRole(turn.role);
          if (promptSettings.sendChatAsSystem && !block.chatAsOriginalOnSystem) {
            role = "system";
          }
          const content = expandMacros(turn.content || "", macroMap);
          const turnName = promptSettings.sendName && turn.name ? String(turn.name) : undefined;
          pushMessage(role, content, "chat", blockName, turnName);
        }
        continue;
      }

      if (type === "cache") {
        const targetRole = String(block.role || "all").toLowerCase();
        const depth = typeof block.depth === "number" && block.depth >= 0 ? Math.floor(block.depth) : 0;
        const matching = [];
        for (let mIdx = 0; mIdx < messages.length; mIdx++) {
          if (targetRole === "all" || messages[mIdx].role === normalizeRole(targetRole)) {
            matching.push(mIdx);
          }
        }
        let targetIndex = null;
        if (matching.length > 0) {
          const pos = Math.max(0, matching.length - 1 - depth);
          targetIndex = matching[pos];
          messages[targetIndex].cache = {
            name: blockName,
            depth,
            role: targetRole,
          };
          if (trace[targetIndex]) {
            trace[targetIndex].cachePoint = blockName;
          }
        }
        cacheHints.push({
          name: blockName,
          depth,
          role: targetRole,
          targetIndex,
        });
      }
    }

    if (promptSettings.assistantPrefill && String(promptSettings.assistantPrefill).trim()) {
      const prefill = expandMacros(promptSettings.assistantPrefill, macroMap);
      pushMessage("assistant", prefill, "promptSettings:assistantPrefill", "Assistant Prefill");
    }

    // System-order check (never silently reorders messages)
    const warnings = [];
    let firstNonSystemIndex = -1;
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].role !== "system") {
        if (firstNonSystemIndex === -1) firstNonSystemIndex = i;
      } else if (firstNonSystemIndex !== -1) {
        warnings.push({
          code: "SYSTEM_AFTER_NON_SYSTEM",
          index: i,
          firstNonSystemIndex,
          message: `System message at index ${i} follows a non-system message (index ${firstNonSystemIndex}).`,
        });
      }
    }

    let totalTokens = 0;
    for (let i = 0; i < trace.length; i++) {
      totalTokens += trace[i].tokens;
    }

    return {
      messages,
      trace,
      warnings,
      totalTokens,
      cacheHints,
    };
  }

  function parseDeltaBlock(replyText) {
    const raw = String(replyText || "");
    const match = raw.match(/<tits_delta>([\s\S]*?)<\/tits_delta>/i);
    if (!match) {
      return { narrativeText: raw.trim(), deltaOps: [], rawJson: null, error: null };
    }
    const narrativeText = raw.replace(match[0], "").trim();
    const rawJson = String(match[1] || "").trim();
    try {
      const parsed = JSON.parse(rawJson);
      const ops = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.ops)
        ? parsed.ops
        : [];
      return { narrativeText, deltaOps: ops, rawJson, error: null };
    } catch (err) {
      return {
        narrativeText,
        deltaOps: [],
        rawJson,
        error: err && err.message ? err.message : String(err),
      };
    }
  }

  return {
    BUILTIN_MACROS,
    LEGACY_LIVE_CONTEXT_TEXT,
    UNIFIED_LIVE_CONTEXT_TEXT,
    DEFAULT_INLINE_DELTA_PROMPT,
    DEFAULT_AUX_EXTRACTION_PROMPT,
    createDefaultPreset,
    migrateDefaultLiveContextBlock,
    estimateTokens,
    resolveMacroMap,
    expandMacros,
    parseChatML,
    stripCacheMetadata,
    buildPrompt,
    parseDeltaBlock,
  };
});
