(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./condition-eval.js"));
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.ProfileCompiler = factory(root.Coc2AI.ConditionEval);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (ConditionEval) {
  "use strict";

  function estimateTokens(text) {
    if (!text) return 0;
    return Math.ceil(String(text).length / 4);
  }

  function asLines(val) {
    if (!val) return [];
    if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
    const s = String(val).trim();
    return s ? [s] : [];
  }

  function mergeBaseWithPatch(base, patch) {
    const out = {
      ...base,
      appearanceSummary: [...asLines(base.appearanceSummary)],
      personality: [...asLines(base.personality)],
      background: [...asLines(base.background)],
      speechStyle: base.speechStyle
        ? {
            ...base.speechStyle,
            tics: [...asLines(base.speechStyle.tics)],
            guidelines: [...asLines(base.speechStyle.guidelines)],
            sampleLines: [...asLines(base.speechStyle.sampleLines)],
          }
        : {},
      valuesAndLikes: base.valuesAndLikes
        ? {
            likes: [...asLines(base.valuesAndLikes.likes)],
            dislikes: [...asLines(base.valuesAndLikes.dislikes)],
          }
        : { likes: [], dislikes: [] },
    };

    if (!patch || typeof patch !== "object") return out;

    for (const key of ["displayName", "pronouns", "race", "role"]) {
      if (patch[key] !== undefined) out[key] = patch[key];
    }
    if (patch.appearanceSummary) out.appearanceSummary = asLines(patch.appearanceSummary);
    if (patch.personality) out.personality = asLines(patch.personality);
    if (patch.background) out.background = asLines(patch.background);

    if (patch.speechStyle && typeof patch.speechStyle === "object") {
      out.speechStyle = {
        ...out.speechStyle,
        ...patch.speechStyle,
        tics: patch.speechStyle.tics ? asLines(patch.speechStyle.tics) : out.speechStyle.tics,
        guidelines: patch.speechStyle.guidelines
          ? asLines(patch.speechStyle.guidelines)
          : out.speechStyle.guidelines,
        sampleLines: patch.speechStyle.sampleLines
          ? asLines(patch.speechStyle.sampleLines)
          : out.speechStyle.sampleLines,
      };
    }

    if (patch.valuesAndLikes && typeof patch.valuesAndLikes === "object") {
      out.valuesAndLikes = {
        likes: patch.valuesAndLikes.likes
          ? asLines(patch.valuesAndLikes.likes)
          : out.valuesAndLikes.likes,
        dislikes: patch.valuesAndLikes.dislikes
          ? asLines(patch.valuesAndLikes.dislikes)
          : out.valuesAndLikes.dislikes,
      };
    }

    return out;
  }

  /**
   * Compiles a v1.1 character profile JSON into a clean, delimited plain-text block.
   * Never sends raw JSON or unfulfilled `when` branches to the LLM.
   */
  function compileProfile(profile, ctx, options = {}) {
    const charId = String(profile.charId || "unknown").toLowerCase();
    const index = options.index || 1;
    const relevantCharIds = new Set(
      (options.presentIds || [])
        .concat(options.mentionedIds || [])
        .map((x) => String(x).toLowerCase())
    );

    // 1. Base + active formOverrides
    let activeBase = mergeBaseWithPatch(profile.base || {}, null);
    const activeForms = [];
    if (Array.isArray(profile.formOverrides)) {
      for (const form of profile.formOverrides) {
        if (!form || !form.patch) continue;
        if (ConditionEval.evaluateWhen(form.when, ctx, charId)) {
          activeBase = mergeBaseWithPatch(activeBase, form.patch);
          activeForms.push(form.id || "form");
        }
      }
    }

    // 2. Active milestones (slot mutual-exclusion + append)
    const slotted = new Map(); // slot -> best milestone
    const appended = [];
    if (Array.isArray(profile.milestones)) {
      for (const m of profile.milestones) {
        if (!m || !ConditionEval.evaluateWhen(m.when, ctx, charId)) continue;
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
    }

    const activeMilestones = [
      ...Array.from(slotted.values()),
      ...appended.sort((a, b) => Number(a.priority || 0) - Number(b.priority || 0)),
    ];

    const sections = {
      relationship: [],
      story: [],
      personality: [],
      appearance: [],
      secret: [],
    };
    for (const m of activeMilestones) {
      const sec = sections[m.section] ? m.section : "story";
      sections[sec].push(...asLines(m.content));
    }

    // 3. Selective relationships (only present or recently mentioned characters)
    const activeRelationships = [];
    if (profile.relationships && typeof profile.relationships === "object") {
      for (const [otherId, entries] of Object.entries(profile.relationships)) {
        const lowerOther = otherId.toLowerCase();
        if (!options.includeAllRelationships && !relevantCharIds.has(lowerOther)) {
          continue;
        }
        const list = Array.isArray(entries) ? entries : [];
        const matchedSummaries = [];
        for (const entry of list) {
          if (entry && entry.summary && ConditionEval.evaluateWhen(entry.when, ctx, charId)) {
            matchedSummaries.push(String(entry.summary).trim());
          }
        }
        if (matchedSummaries.length) {
          activeRelationships.push({
            otherId: lowerOther,
            summary: matchedSummaries.join(" "),
          });
        }
      }
    }

    // 4. Render clean delimited plain-text block
    const lines = [];
    const displayName = activeBase.displayName || profile.charId || "Unknown";
    lines.push(`=== [CHARACTER ${index}: ${displayName}] ===`);

    const metaParts = [];
    if (activeBase.race) metaParts.push(`Race: ${activeBase.race}`);
    if (activeBase.pronouns) metaParts.push(`Pronouns: ${activeBase.pronouns}`);
    if (activeBase.role) metaParts.push(`Role: ${activeBase.role}`);
    if (metaParts.length) lines.push(metaParts.join(" | "));

    const appearance = [...activeBase.appearanceSummary, ...sections.appearance];
    if (appearance.length) {
      lines.push("Appearance:");
      for (const a of appearance) lines.push(`- ${a}`);
    }

    const personality = [...activeBase.personality, ...sections.personality];
    if (personality.length) {
      lines.push("Personality:");
      for (const p of personality) lines.push(`- ${p}`);
    }

    const ss = activeBase.speechStyle || {};
    if (ss.tone || (ss.tics && ss.tics.length) || (ss.guidelines && ss.guidelines.length)) {
      const header = [];
      if (ss.tone) header.push(ss.tone);
      if (ss.tics && ss.tics.length) header.push(`Tics: ${ss.tics.map((t) => `"${t}"`).join(", ")}`);
      lines.push(`Speech Style: ${header.join(" | ")}`);
      for (const g of ss.guidelines || []) lines.push(`- ${g}`);
    }
    if (ss.sampleLines && ss.sampleLines.length) {
      lines.push("Sample Lines:");
      for (const s of ss.sampleLines) lines.push(`- ${s}`);
    }

    if (activeBase.background.length) {
      lines.push("Background:");
      for (const b of activeBase.background) lines.push(`- ${b}`);
    }

    const likes = activeBase.valuesAndLikes?.likes || [];
    const dislikes = activeBase.valuesAndLikes?.dislikes || [];
    if (likes.length || dislikes.length) {
      const parts = [];
      if (likes.length) parts.push(`Likes: ${likes.join(", ")}`);
      if (dislikes.length) parts.push(`Dislikes: ${dislikes.join(", ")}`);
      lines.push(parts.join(" | "));
    }

    if (sections.relationship.length) {
      lines.push("Base Relationship with Player (overridden by Dynamic Profile if present):");
      for (const r of sections.relationship) lines.push(`- ${r}`);
    }

    if (sections.story.length) {
      lines.push("Experienced Events & Milestones:");
      for (const st of sections.story) lines.push(`- ${st}`);
    }

    if (sections.secret.length) {
      lines.push("Internal Thoughts / Private Context:");
      for (const sec of sections.secret) lines.push(`- ${sec}`);
    }

    if (activeRelationships.length) {
      lines.push("Attitude Toward Present/Mentioned Characters:");
      for (const rel of activeRelationships) {
        lines.push(`- ${rel.otherId}: ${rel.summary}`);
      }
    }

    const text = lines.join("\n");
    return {
      charId,
      displayName,
      activeForms,
      activeMilestoneIds: activeMilestones.map((m) => m.id),
      relationshipCount: activeRelationships.length,
      text,
      estimatedTokens: estimateTokens(text),
    };
  }

  /**
   * Fallback compiler for unprofiled / emergent NPCs (uses live CoC2 runtime data or emergent card).
   */
  function compileFallbackProfile(actor, index = 1) {
    const displayName = actor.displayName || actor.name || actor.charId || "Unknown";
    const lines = [`=== [CHARACTER ${index}: ${displayName} (Runtime Profile)] ===`];
    const meta = [];
    if (actor.race) meta.push(`Race: ${actor.race}`);
    if (actor.pronouns) meta.push(`Pronouns: ${actor.pronouns}`);
    if (actor.role) meta.push(`Role: ${actor.role}`);
    if (meta.length) lines.push(meta.join(" | "));
    if (actor.appearance) lines.push(`Appearance: ${actor.appearance}`);
    if (actor.personality) lines.push(`Personality: ${actor.personality}`);
    if (actor.notes) lines.push(`Context: ${actor.notes}`);
    const text = lines.join("\n");
    return {
      charId: String(actor.charId || displayName).toLowerCase(),
      displayName,
      activeForms: [],
      activeMilestoneIds: [],
      relationshipCount: 0,
      text,
      estimatedTokens: estimateTokens(text),
    };
  }

  return {
    compileProfile,
    compileFallbackProfile,
    estimateTokens,
  };
});
