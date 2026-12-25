(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./condition-eval.js"),
      require("./extension-registry.js")
    );
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.ProfileCompiler = factory(
      root.TiTSAI.ConditionEval,
      root.TiTSAI.ExtensionRegistry
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (ConditionEval, ExtensionRegistry) {
  "use strict";

  function estimateTokens(text) {
    if (!text) return 0;
    return Math.ceil(String(text).length / 4);
  }

  function asLines(val) {
    if (!val) return [];
    if (Array.isArray(val)) {
      const out = [];
      for (let i = 0; i < val.length; i++) {
        const item = val[i];
        if (typeof item === "string") {
          const s = item.trim();
          if (s) out.push(s);
        } else if (item && typeof item === "object" && typeof item.text === "string") {
          const s = item.text.trim();
          if (s) out.push(s);
        } else if (item !== undefined && item !== null) {
          const s = String(item).trim();
          if (s) out.push(s);
        }
      }
      return out;
    }
    const s = String(val).trim();
    return s ? [s] : [];
  }

  function hasNonEmptyList(val) {
    return asLines(val).length > 0;
  }

  function createEmptyBase() {
    return {
      displayName: "",
      pronouns: "",
      gender: "",
      race: "",
      role: "",
      location: "",
      appearanceSummary: [],
      personality: [],
      background: [],
      goals: [],
      combatBehavior: [],
      speechStyle: {
        tone: "",
        tics: [],
        guidelines: [],
        sampleLines: [],
      },
      valuesAndLikes: {
        likes: [],
        dislikes: [],
      },
      notes: [],
    };
  }

  function mergeBaseWithPatch(base, patch) {
    const src = base || createEmptyBase();
    const out = {
      displayName: src.displayName || "",
      pronouns: src.pronouns || "",
      gender: src.gender || "",
      race: src.race || "",
      role: src.role || "",
      location: src.location || "",
      appearanceSummary: asLines(src.appearanceSummary || src.appearance),
      personality: asLines(src.personality),
      background: asLines(src.background),
      goals: asLines(src.goals),
      combatBehavior: asLines(src.combatBehavior),
      speechStyle: src.speechStyle
        ? {
            tone: src.speechStyle.tone || "",
            tics: asLines(src.speechStyle.tics),
            guidelines: asLines(src.speechStyle.guidelines),
            sampleLines: asLines(src.speechStyle.sampleLines),
          }
        : { tone: "", tics: [], guidelines: [], sampleLines: [] },
      valuesAndLikes: src.valuesAndLikes
        ? {
            likes: asLines(src.valuesAndLikes.likes),
            dislikes: asLines(src.valuesAndLikes.dislikes),
          }
        : { likes: [], dislikes: [] },
      notes: asLines(src.notes),
    };

    if (!patch || typeof patch !== "object") return out;

    const scalarKeys = ["displayName", "pronouns", "gender", "race", "role", "location"];
    for (let i = 0; i < scalarKeys.length; i++) {
      const k = scalarKeys[i];
      if (patch[k] !== undefined && patch[k] !== null && String(patch[k]).trim() !== "") {
        out[k] = String(patch[k]).trim();
      }
    }

    if (hasNonEmptyList(patch.appearanceSummary)) {
      out.appearanceSummary = asLines(patch.appearanceSummary);
    } else if (hasNonEmptyList(patch.appearance)) {
      out.appearanceSummary = asLines(patch.appearance);
    }

    if (hasNonEmptyList(patch.personality)) {
      out.personality = asLines(patch.personality);
    }
    if (hasNonEmptyList(patch.background)) {
      out.background = asLines(patch.background);
    }
    if (hasNonEmptyList(patch.goals)) {
      out.goals = asLines(patch.goals);
    }
    if (hasNonEmptyList(patch.combatBehavior)) {
      out.combatBehavior = asLines(patch.combatBehavior);
    }
    if (hasNonEmptyList(patch.notes)) {
      out.notes = asLines(patch.notes);
    }

    if (patch.speechStyle && typeof patch.speechStyle === "object") {
      out.speechStyle = {
        tone:
          patch.speechStyle.tone !== undefined && String(patch.speechStyle.tone).trim() !== ""
            ? String(patch.speechStyle.tone).trim()
            : out.speechStyle.tone,
        tics: hasNonEmptyList(patch.speechStyle.tics)
          ? asLines(patch.speechStyle.tics)
          : out.speechStyle.tics,
        guidelines: hasNonEmptyList(patch.speechStyle.guidelines)
          ? asLines(patch.speechStyle.guidelines)
          : out.speechStyle.guidelines,
        sampleLines: hasNonEmptyList(patch.speechStyle.sampleLines)
          ? asLines(patch.speechStyle.sampleLines)
          : out.speechStyle.sampleLines,
      };
    }

    if (patch.valuesAndLikes && typeof patch.valuesAndLikes === "object") {
      out.valuesAndLikes = {
        likes: hasNonEmptyList(patch.valuesAndLikes.likes)
          ? asLines(patch.valuesAndLikes.likes)
          : out.valuesAndLikes.likes,
        dislikes: hasNonEmptyList(patch.valuesAndLikes.dislikes)
          ? asLines(patch.valuesAndLikes.dislikes)
          : out.valuesAndLikes.dislikes,
      };
    }

    return out;
  }

  function lookupByCharId(map, charId) {
    if (!map || typeof map !== "object" || !charId) return null;
    if (Object.prototype.hasOwnProperty.call(map, charId)) return map[charId];
    const lower = charId.toLowerCase();
    const keys = Object.keys(map);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return map[keys[i]];
    }
    return null;
  }

  function clampMetric(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-100, Math.min(100, Math.round(n)));
  }

  function formatAlertItem(alert) {
    if (!alert) return "";
    if (typeof alert === "string") return alert.trim();
    if (typeof alert === "object") {
      if (typeof alert.message === "string" && alert.message.trim()) {
        return alert.message.trim();
      }
      const method = alert.method ? String(alert.method).toUpperCase() : "LOCK_EVENT";
      const item = alert.itemName || alert.itemId || "equipped restraint";
      const actor = alert.actorCharId || alert.targetCharId || "PC";
      const reason = alert.reason ? " (" + alert.reason + ")" : "";
      return "[" + method + " ALERT] " + actor + " attempted to unlock " + item + reason;
    }
    return String(alert).trim();
  }

  function collectConditionalBlocks(profile, ctx, charId) {
    const slotted = new Map();
    const appended = [];

    const rawBlocks = []
      .concat(Array.isArray(profile.milestones) ? profile.milestones : [])
      .concat(Array.isArray(profile.conditionalBlocks) ? profile.conditionalBlocks : []);

    for (let i = 0; i < rawBlocks.length; i++) {
      const m = rawBlocks[i];
      if (!m || typeof m !== "object") continue;
      if (!ConditionEval.evaluateWhen(m.when, ctx, charId)) continue;
      const prio = Number(m.priority || 0);
      if (m.slot) {
        const prev = slotted.get(m.slot);
        if (!prev || prio >= Number(prev.priority || 0)) {
          slotted.set(m.slot, m);
        }
      } else {
        appended.push(m);
      }
    }

    appended.sort(function (a, b) {
      return Number(a.priority || 0) - Number(b.priority || 0);
    });

    return Array.from(slotted.values()).concat(appended);
  }

  /**
   * Compiles a character profile in strict priority order:
   * Dynamic Profile > User Override > Conditional Vanilla Profile > Extension Metadata.
   * Unfulfilled `when` branches are never included (zero spoilers).
   */
  function compileProfile(profile, ctx, options) {
    const opts = options && typeof options === "object" ? options : {};
    const safeCtx = ctx && typeof ctx === "object" ? ctx : {};
    const prof = profile && typeof profile === "object" ? profile : {};

    const charId = String(prof.charId || opts.charId || "unknown").toLowerCase();
    const index = opts.index || 1;
    const relevantCharIds = new Set(
      (Array.isArray(opts.presentIds) ? opts.presentIds : [])
        .concat(Array.isArray(opts.mentionedIds) ? opts.mentionedIds : [])
        .map(function (x) {
          return String(x).toLowerCase();
        })
    );

    // Resolve the 4 layers
    const registry = opts.extensionRegistry || ExtensionRegistry;
    const extMeta =
      opts.extensionMetadata !== undefined
        ? opts.extensionMetadata
        : registry && typeof registry.getCharacterMetadata === "function"
          ? registry.getCharacterMetadata(charId)
          : null;

    const userOverride =
      opts.userOverride !== undefined
        ? opts.userOverride
        : lookupByCharId(safeCtx.userOverrides, charId);

    const dynamicProfile =
      opts.dynamicProfile !== undefined
        ? opts.dynamicProfile
        : lookupByCharId(safeCtx.dynamicProfiles, charId) ||
          lookupByCharId(safeCtx.ledger && safeCtx.ledger.dynamicProfiles, charId) ||
          lookupByCharId(safeCtx.relations, charId);

    // Layer 4 (lowest): Extension Metadata base
    let mergedBase = createEmptyBase();
    if (extMeta && typeof extMeta === "object") {
      mergedBase = mergeBaseWithPatch(mergedBase, extMeta.base || extMeta);
    }

    // Layer 3: Conditional Vanilla Profile (base + matching formOverrides + conditional blocks)
    if (prof.base && typeof prof.base === "object") {
      mergedBase = mergeBaseWithPatch(mergedBase, prof.base);
    }

    const activeForms = [];
    if (Array.isArray(prof.formOverrides)) {
      for (let i = 0; i < prof.formOverrides.length; i++) {
        const form = prof.formOverrides[i];
        if (!form || !form.patch) continue;
        if (ConditionEval.evaluateWhen(form.when, safeCtx, charId)) {
          mergedBase = mergeBaseWithPatch(mergedBase, form.patch);
          activeForms.push(form.id || "form_" + i);
        }
      }
    }

    const activeMilestones = collectConditionalBlocks(prof, safeCtx, charId);
    const sections = {
      relationship: [],
      story: [],
      personality: [],
      appearance: [],
      secret: [],
    };
    for (let i = 0; i < activeMilestones.length; i++) {
      const m = activeMilestones[i];
      const sec = sections[m.section] ? m.section : "story";
      const contentLines = asLines(m.content);
      for (let j = 0; j < contentLines.length; j++) {
        sections[sec].push(contentLines[j]);
      }
    }

    // Layer 2: User Override (supersedes Conditional Vanilla & Extension Metadata)
    if (userOverride && typeof userOverride === "object") {
      const uPatch = userOverride.base || userOverride;
      mergedBase = mergeBaseWithPatch(mergedBase, uPatch);
      if (Array.isArray(userOverride.formOverrides)) {
        for (let i = 0; i < userOverride.formOverrides.length; i++) {
          const uf = userOverride.formOverrides[i];
          if (uf && uf.patch && ConditionEval.evaluateWhen(uf.when, safeCtx, charId)) {
            mergedBase = mergeBaseWithPatch(mergedBase, uf.patch);
          }
        }
      }
    }

    // Layer 1 (highest): Dynamic Profile (supersedes User Override, Vanilla, Extension)
    let metrics = null;
    let dynamicNotes = [];
    let alertQueue = [];
    let hasDynamicProfile = false;

    if (dynamicProfile && typeof dynamicProfile === "object") {
      hasDynamicProfile = true;
      mergedBase = mergeBaseWithPatch(mergedBase, dynamicProfile.base || dynamicProfile);
      const hasAnyMetric =
        "impression" in dynamicProfile ||
        "credibility" in dynamicProfile ||
        "deference" in dynamicProfile;
      if (hasAnyMetric) {
        metrics = {
          impression: clampMetric(dynamicProfile.impression),
          credibility: clampMetric(dynamicProfile.credibility),
          deference: clampMetric(dynamicProfile.deference),
        };
      }
      dynamicNotes = asLines(dynamicProfile.dynamicNotes);
      if (Array.isArray(dynamicProfile.alertQueue)) {
        alertQueue = dynamicProfile.alertQueue
          .map(formatAlertItem)
          .filter(Boolean);
      }
    }

    // Selective relationships from vanilla profile (evaluated via `when`)
    const activeRelationships = [];
    if (prof.relationships && typeof prof.relationships === "object") {
      const relKeys = Object.keys(prof.relationships);
      for (let i = 0; i < relKeys.length; i++) {
        const otherId = relKeys[i];
        const lowerOther = otherId.toLowerCase();
        if (!opts.includeAllRelationships && !relevantCharIds.has(lowerOther)) {
          continue;
        }
        const entries = Array.isArray(prof.relationships[otherId])
          ? prof.relationships[otherId]
          : [];
        const matchedSummaries = [];
        for (let j = 0; j < entries.length; j++) {
          const entry = entries[j];
          if (entry && entry.summary && ConditionEval.evaluateWhen(entry.when, safeCtx, charId)) {
            matchedSummaries.push(String(entry.summary).trim());
          }
        }
        if (matchedSummaries.length > 0) {
          activeRelationships.push({
            otherId: lowerOther,
            summary: matchedSummaries.join(" "),
          });
        }
      }
    }

    // Render clean delimited text block
    const lines = [];
    const displayName = mergedBase.displayName || prof.charId || charId || "Unknown";
    lines.push("=== [CHARACTER " + index + ": " + displayName + "] ===");

    const metaParts = [];
    if (mergedBase.race) metaParts.push("Race: " + mergedBase.race);
    if (mergedBase.gender) metaParts.push("Gender: " + mergedBase.gender);
    if (mergedBase.pronouns) metaParts.push("Pronouns: " + mergedBase.pronouns);
    if (mergedBase.role) metaParts.push("Role: " + mergedBase.role);
    if (mergedBase.location) metaParts.push("Location: " + mergedBase.location);
    if (metaParts.length > 0) lines.push(metaParts.join(" | "));

    // Dynamic Profile block rendered first so LLM sees highest-priority state immediately
    if (hasDynamicProfile && (metrics || dynamicNotes.length > 0 || alertQueue.length > 0)) {
      lines.push("Dynamic Profile (Highest Priority — Overrides Base/Override on Conflict):");
      if (metrics) {
        lines.push(
          "- Relation Metrics: Impression " +
            metrics.impression +
            ", Credibility " +
            metrics.credibility +
            ", Deference " +
            metrics.deference
        );
      }
      for (let i = 0; i < dynamicNotes.length; i++) {
        lines.push("- Note: " + dynamicNotes[i]);
      }
      if (alertQueue.length > 0) {
        lines.push("Pending Alerts (Unresolved Incidents — React Immediately if Relevant):");
        for (let i = 0; i < alertQueue.length; i++) {
          lines.push("- " + alertQueue[i]);
        }
      }
    }

    const appearance = mergedBase.appearanceSummary.concat(sections.appearance);
    if (appearance.length > 0) {
      lines.push("Appearance:");
      for (let i = 0; i < appearance.length; i++) lines.push("- " + appearance[i]);
    }

    const personality = mergedBase.personality.concat(sections.personality);
    if (personality.length > 0) {
      lines.push("Personality:");
      for (let i = 0; i < personality.length; i++) lines.push("- " + personality[i]);
    }

    const ss = mergedBase.speechStyle || {};
    if (ss.tone || (ss.tics && ss.tics.length) || (ss.guidelines && ss.guidelines.length)) {
      const header = [];
      if (ss.tone) header.push(ss.tone);
      if (ss.tics && ss.tics.length) {
        header.push(
          "Tics: " +
            ss.tics
              .map(function (t) {
                return '"' + t + '"';
              })
              .join(", ")
        );
      }
      lines.push("Speech Style: " + header.join(" | "));
      for (let i = 0; i < (ss.guidelines || []).length; i++) {
        lines.push("- " + ss.guidelines[i]);
      }
    }
    if (ss.sampleLines && ss.sampleLines.length > 0) {
      lines.push("Sample Lines:");
      for (let i = 0; i < ss.sampleLines.length; i++) lines.push("- " + ss.sampleLines[i]);
    }

    if (mergedBase.background.length > 0) {
      lines.push("Background:");
      for (let i = 0; i < mergedBase.background.length; i++) {
        lines.push("- " + mergedBase.background[i]);
      }
    }

    if (mergedBase.goals.length > 0) {
      lines.push("Goals & Motivations:");
      for (let i = 0; i < mergedBase.goals.length; i++) {
        lines.push("- " + mergedBase.goals[i]);
      }
    }

    if (mergedBase.combatBehavior.length > 0) {
      lines.push("Combat & Scene Behavior:");
      for (let i = 0; i < mergedBase.combatBehavior.length; i++) {
        lines.push("- " + mergedBase.combatBehavior[i]);
      }
    }

    const likes = (mergedBase.valuesAndLikes && mergedBase.valuesAndLikes.likes) || [];
    const dislikes = (mergedBase.valuesAndLikes && mergedBase.valuesAndLikes.dislikes) || [];
    if (likes.length > 0 || dislikes.length > 0) {
      const parts = [];
      if (likes.length > 0) parts.push("Likes: " + likes.join(", "));
      if (dislikes.length > 0) parts.push("Dislikes: " + dislikes.join(", "));
      lines.push(parts.join(" | "));
    }

    if (mergedBase.notes.length > 0) {
      lines.push("Override / Custom Notes:");
      for (let i = 0; i < mergedBase.notes.length; i++) lines.push("- " + mergedBase.notes[i]);
    }

    if (sections.relationship.length > 0) {
      lines.push("Base Relationship with Player (Superseded by Dynamic Profile Metrics):");
      for (let i = 0; i < sections.relationship.length; i++) {
        lines.push("- " + sections.relationship[i]);
      }
    }

    if (sections.story.length > 0) {
      lines.push("Experienced Events & Milestones:");
      for (let i = 0; i < sections.story.length; i++) lines.push("- " + sections.story[i]);
    }

    if (sections.secret.length > 0) {
      lines.push("Internal Thoughts / Private Context:");
      for (let i = 0; i < sections.secret.length; i++) lines.push("- " + sections.secret[i]);
    }

    if (activeRelationships.length > 0) {
      lines.push("Attitude Toward Present/Mentioned Characters:");
      for (let i = 0; i < activeRelationships.length; i++) {
        lines.push("- " + activeRelationships[i].otherId + ": " + activeRelationships[i].summary);
      }
    }

    // Extension extra non-overlapping metadata hints (lowest priority supplemental info)
    if (extMeta && typeof extMeta === "object") {
      const extNotes = [];
      if (extMeta.settlementStatus) extNotes.push("Settlement Status: " + extMeta.settlementStatus);
      if (extMeta.assignment) extNotes.push("Assignment: " + extMeta.assignment);
      if (extMeta.confinement) extNotes.push("Confinement: " + extMeta.confinement);
      const customExtNotes = asLines(extMeta.extensionNotes);
      for (let i = 0; i < customExtNotes.length; i++) extNotes.push(customExtNotes[i]);
      if (extNotes.length > 0) {
        lines.push("Extension Metadata (Supplemental):");
        for (let i = 0; i < extNotes.length; i++) lines.push("- " + extNotes[i]);
      }
    }

    const text = lines.join("\n");
    return {
      charId: charId,
      displayName: displayName,
      activeForms: activeForms,
      activeMilestoneIds: activeMilestones.map(function (m, idx) {
        return m.id || "block_" + idx;
      }),
      relationshipCount: activeRelationships.length,
      hasDynamicProfile: hasDynamicProfile,
      hasUserOverride: Boolean(userOverride),
      hasExtensionMetadata: Boolean(extMeta),
      alertCount: alertQueue.length,
      metrics: metrics,
      text: text,
      estimatedTokens: estimateTokens(text),
    };
  }

  /**
   * Fallback compiler for unprofiled / emergent NPCs.
   * Honors the same Dynamic > User Override > Runtime Actor > Extension priority order.
   */
  function compileFallbackProfile(actor, indexOrCtx, maybeOptions) {
    const safeActor = actor && typeof actor === "object" ? actor : {};
    let ctx = {};
    let opts = {};
    if (typeof indexOrCtx === "number") {
      opts = Object.assign({ index: indexOrCtx }, maybeOptions || {});
    } else {
      ctx = indexOrCtx && typeof indexOrCtx === "object" ? indexOrCtx : {};
      opts = maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {};
    }

    const charId = String(safeActor.charId || safeActor.name || safeActor.displayName || "unknown").toLowerCase();
    const syntheticProfile = {
      charId: charId,
      base: {
        displayName: safeActor.displayName || safeActor.name || safeActor.short || charId,
        race: safeActor.race || safeActor.originalRace || "",
        gender: safeActor.gender || "",
        pronouns: safeActor.pronouns || "",
        role: safeActor.role || "",
        location: safeActor.location || "",
        appearanceSummary: asLines(safeActor.appearance),
        personality: asLines(safeActor.personality),
        notes: asLines(safeActor.notes),
      },
    };
    return compileProfile(syntheticProfile, ctx, Object.assign({ charId: charId }, opts));
  }

  function compileCharacters(profiles, ctx, options) {
    const list = Array.isArray(profiles) ? profiles : [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item) continue;
      if (item.base || item.milestones || item.formOverrides) {
        out.push(compileProfile(item, ctx, Object.assign({}, options, { index: i + 1 })));
      } else {
        out.push(compileFallbackProfile(item, ctx, Object.assign({}, options, { index: i + 1 })));
      }
    }
    return out;
  }

  return {
    compileProfile: compileProfile,
    compileFallbackProfile: compileFallbackProfile,
    compileCharacters: compileCharacters,
    estimateTokens: estimateTokens,
  };
});
