(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./profile-compiler.js"),
      require("./world-sim.js")
    );
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.PromptBuilder = factory(
      root.Coc2AI.ProfileCompiler,
      root.Coc2AI.WorldSim
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (ProfileCompiler, WorldSimMod) {
  "use strict";

  function describeMetric(kind, value) {
    const v = Number(value || 0);
    if (kind === "impression") {
      if (v >= 60) return "Deeply Fond / Adoring";
      if (v >= 20) return "Warm / Favorable";
      if (v > -20) return "Neutral";
      if (v > -60) return "Cold / Unfavorable";
      return "Hostile / Repulsed";
    }
    if (kind === "credibility") {
      if (v >= 60) return "Implicit Trust";
      if (v >= 20) return "Trusting";
      if (v > -20) return "Cautious / Neutral";
      if (v > -60) return "Suspicious / Skeptical";
      return "Deep Distrust";
    }
    if (v >= 60) return "Deep Respect / Deferential";
    if (v >= 20) return "Respectful";
    if (v > -20) return "Equal / Peer";
    if (v > -60) return "Condescending / Dismissive";
    return "Contemptuous / Looks Down On";
  }

  function resolveActivePersona(settings) {
    if (!settings) return { name: "", note: "" };
    const list = Array.isArray(settings.personas) ? settings.personas : [];
    const active = list.find((p) => p && p.id === settings.activePersonaId) || list[0];
    if (active && (active.name || active.description)) {
      return { name: active.name || "", note: active.description || "" };
    }
    return { name: "", note: settings.playerPersonaNote || "" };
  }

  function buildGuidelinesBlock(settings, participantNames) {
    const isGroup = participantNames.length > 1;
    const customRp = settings?.prompts?.rpPrompt && settings.prompts.rpPrompt.trim();

    const lines = ["=== [RP PROMPT / GUIDELINES] ==="];
    if (customRp) {
      lines.push(customRp);
    } else {
      lines.push(
        "- You are roleplaying the present NPC character(s) inside Corruption of Champions II (CoC2), a dark-to-warm fantasy RPG set in Savarra.",
        "- Genre & Tone: Comedy cheerful hentai PWP.",
        "- Stay strictly in character.",
        "- AUTHORITY HIERARCHY (strictly follow when details conflict):",
        "  1. [DYNAMIC PROFILE] (relationships, 3 attitude metrics, and changes built through live AI roleplay) — HIGHEST PRIORITY.",
        "  2. [WORLD & LIVE GAME STATE] (current location, time, player appearance, combat outcome, scene text).",
        "  3. [CHARACTER PROFILE] (base personality, speech style, and active CoC2 story milestones).",
        "- Reflect the NPC's Impression, Credibility, and Deference metrics noticeably in their tone and willingness to cooperate.",
        "- When narratively natural, NPCs may proactively offer small favors, commissions/quests, gifts, blessings, curses, or marks fitting their role and relationship.",
        "- Do NOT invent future CoC2 quest spoilers or mention events not present in the compiled profile or memory.",
        "- Keep responses vivid, grounded in the current scene, and reasonably concise (1-3 paragraphs unless the moment calls for more)."
      );
    }

    if (isGroup) {
      lines.push(
        `- Multiple NPCs are present (${participantNames.join(", ")}). Let them join naturally to both the Player and each other without drowning out the scene.`
      );
    }

    const globalNote = (settings?.prompts?.globalNote || settings?.customGuidelines || "").trim();
    if (globalNote) {
      lines.push("- Additional Guidelines / Global Note:");
      lines.push(globalNote);
    }

    return lines.join("\n");
  }

  function buildWorldAndLiveStateBlock(liveState, settings, { participants, residentStore, underfortContext } = {}) {
    const s = liveState || {};
    const lines = ["=== [WORLD & LIVE GAME STATE] ==="];

    if (underfortContext && underfortContext.inUnderfort) {
      const roomTitle = underfortContext.roomName || underfortContext.roomId || "Underfort";
      const timeSuffix = s.timeText ? ` | Time: ${s.timeText}` : "";
      lines.push(`Location: Wayfort Underfort — ${roomTitle} (${underfortContext.roomId})${timeSuffix}`);
      if (underfortContext.roomDescription) {
        lines.push(`Room Atmosphere: ${underfortContext.roomDescription}`);
      }
    } else {
      const locParts = [];
      if (s.locationName) locParts.push(s.locationName);
      if (s.locationId && s.locationId !== s.locationName) locParts.push(`(${s.locationId})`);
      if (s.timeText) locParts.push(`| Time: ${s.timeText}`);
      if (locParts.length) lines.push(`Location: ${locParts.join(" ")}`);
    }

    // Shared-Identity Residency Context (prevents profile/memory split between original location and Underfort)
    if (residentStore && Array.isArray(participants)) {
      const authLabels = {
        strict_captive: "held under strict captivity (cell-bound)",
        lax_captive: "held under lax captivity (limited leeway)",
        free_resident: "a free resident (roaming freely)",
        trusted_aide: "a trusted aide granted broad authority and privileges",
      };
      const resNotes = [];
      for (const actor of participants) {
        const rec = residentStore.getByCharId(actor.charId);
        if (!rec) continue;
        const authKey = rec.authority || (rec.status === "captive" ? "strict_captive" : "free_resident");
        const statusLabel = authLabels[authKey] || (rec.status === "captive" ? "held captive" : "a resident");
        if (underfortContext && underfortContext.inUnderfort) {
          const origHint = rec.originalLocation
            ? ` (and travels between here and their original post/home in ${rec.originalLocation})`
            : "";
          resNotes.push(
            `${rec.displayName} is currently ${statusLabel} in the Champion's Wayfort Underfort (room: ${rec.roamRoomId || rec.roomId})${origHint}.${rec.notes ? ` Note: ${rec.notes}` : ""}`
          );
        } else {
          resNotes.push(
            `${rec.displayName} also has a place as ${statusLabel} in the Champion's Wayfort Underfort (assigned chamber: ${rec.assignedRoomId || rec.roomId}), and is currently here at ${rec.roamRoomId && rec.roamRoomId.startsWith("WAYFORT_") ? "Wayfort" : "their original post/location"}. They are the exact same person with full memory of both places.`
          );
        }
      }
      if (resNotes.length) {
        lines.push("Residency Context:");
        for (const n of resNotes) lines.push(`- ${n}`);
      }
    }

    if (s.player) {
      const p = s.player;
      const pMeta = [p.name || "Champion", p.race, p.pronouns, p.className]
        .filter(Boolean)
        .join(" | ");
      lines.push(`Player: ${pMeta}`);
      if (p.appearanceSummary) lines.push(`Player Appearance: ${p.appearanceSummary}`);
      if (p.statusNote) lines.push(`Player Status: ${p.statusNote}`);
    }

    const persona = resolveActivePersona(settings);
    if (persona.note && persona.note.trim()) {
      const pLabel = persona.name ? `Player Persona (${persona.name})` : "Player Persona Note";
      lines.push(`${pLabel}: ${persona.note.trim()}`);
    }

    if (Array.isArray(s.vanillaInventory) && s.vanillaInventory.length) {
      const invStr = s.vanillaInventory
        .slice(0, 16)
        .map((it) => (it.quantity > 1 ? `${it.name} x${it.quantity}` : it.name))
        .join(", ");
      lines.push(`Player Carried Vanilla Items: ${invStr}`);
    }

    if (Array.isArray(s.partyNames) && s.partyNames.length) {
      lines.push(`Active Party: ${s.partyNames.join(", ")}`);
    }

    if (s.combatState && s.combatState.summary) {
      lines.push(`Combat State: ${s.combatState.summary}`);
    }

    if (s.sceneSnippet && s.sceneSnippet.trim()) {
      lines.push("Current Game Scene Excerpt:");
      lines.push(s.sceneSnippet.trim().slice(0, 1400));
    }

    return lines.join("\n");
  }

  function buildDynamicProfileBlock(participants, memoryStore) {
    if (!memoryStore) return "";
    const entries = [];
    for (const actor of participants) {
      const dp = memoryStore.getDynamicProfile(actor.charId);
      if (!dp) continue;
      const block = [`[${actor.displayName || actor.charId}]`];
      if (dp.metrics && typeof dp.metrics === "object") {
        const imp = Number(dp.metrics.impression || 0);
        const crd = Number(dp.metrics.credibility || 0);
        const def = Number(dp.metrics.deference || 0);
        if (imp !== 0 || crd !== 0 || def !== 0) {
          block.push(
            `- Attitude Metrics (-100..+100): ` +
              `Impression ${imp >= 0 ? "+" : ""}${imp} (${describeMetric("impression", imp)}) | ` +
              `Credibility ${crd >= 0 ? "+" : ""}${crd} (${describeMetric("credibility", crd)}) | ` +
              `Deference ${def >= 0 ? "+" : ""}${def} (${describeMetric("deference", def)})`
          );
        }
      }
      if (dp.status) block.push(`- Current AI Relationship Status: ${dp.status}`);
      if (dp.bondNote) block.push(`- Ongoing Bond / Attitude Shift: ${dp.bondNote}`);
      if (Array.isArray(dp.recentChanges) && dp.recentChanges.length) {
        block.push("- Key Developments Built in AI Dialogue:");
        for (const c of dp.recentChanges) block.push(`  * ${c}`);
      }
      entries.push(block.join("\n"));
    }
    if (!entries.length) return "";
    return [
      "=== [DYNAMIC PROFILE (HIGHEST PRIORITY — AI RELATIONSHIP LEDGER)] ===",
      "The following relationship developments occurred during live AI conversations in this save. They OVERRIDE any conflicting base relationship tier above.",
      ...entries,
    ].join("\n");
  }

  function buildScopedMemoryBlock(participants, memoryStore) {
    if (!memoryStore) return "";
    const ids = participants.map((p) => p.charId);
    const summaries = memoryStore.getScopedSummaries(ids, 8);
    if (!summaries.length) return "";
    const lines = ["=== [SCOPED MEMORY & PREVIOUS CONVERSATIONS] ==="];
    for (const s of summaries) {
      const meta = [s.gameTime, s.location].filter(Boolean).join(" @ ");
      lines.push(`- ${meta ? `[${meta}] ` : ""}${s.text}`);
    }
    return lines.join("\n");
  }

  function buildVisibleMarksAndLedgerBlock(participants, profilesById, liveState, worldLedger) {
    if (!worldLedger) return "";
    const lines = [];
    const partyIds = (liveState && liveState.partyIds) || [];

    // 1. Conditionally Visible Marks / Imprints (Traits are NEVER leaked here — strictly private!)
    const markPerception = new Map(); // mark.id -> { mark, perceivers: string[] }
    for (const actor of participants) {
      const prof = profilesById ? profilesById[actor.charId] : null;
      const visible = worldLedger.getVisibleMarksForActor(actor, { profile: prof, partyIds });
      for (const m of visible) {
        if (!markPerception.has(m.id)) {
          markPerception.set(m.id, { mark: m, perceivers: [] });
        }
        markPerception.get(m.id).perceivers.push(actor.displayName || actor.charId);
      }
    }

    if (markPerception.size > 0) {
      lines.push("=== [VISIBLE MARKS ON CHAMPION] ===");
      lines.push(
        "Only the listed perceiving character(s) can sense or recognize each Mark below (by default a Mark is known only to its creator unless its magical/physical nature makes it visible to specific races, characters, party, or everyone). React naturally if appropriate:"
      );
      for (const { mark, perceivers } of markPerception.values()) {
        lines.push(
          `- ${mark.name} (perceived by: ${perceivers.join(", ")}): ${mark.description || "A distinct lingering mark."}`
        );
      }
    }

    // 2. Active Dynamic AI Quests & Equipped/Carried Narrative Gifts
    const activeQuests = worldLedger.getActiveQuests ? worldLedger.getActiveQuests() : [];
    const equippedItems = (worldLedger.items || []).filter((i) => i.equipped);
    const giftItems = (worldLedger.items || []).filter(
      (i) => !i.equipped && participants.some((p) => p.charId === i.giverCharId)
    );

    if (activeQuests.length || equippedItems.length || giftItems.length) {
      if (lines.length) lines.push("");
      lines.push("=== [ACTIVE AI QUESTS & NOTABLE ITEMS] ===");
      for (const q of activeQuests.slice(-6)) {
        const meta = [q.giverCharId ? `from ${q.giverCharId}` : "", q.locationHint]
          .filter(Boolean)
          .join(" · ");
        lines.push(`- [Quest] ${q.title}${meta ? ` (${meta})` : ""}: ${q.description || "In progress."}`);
      }
      for (const it of [...equippedItems, ...giftItems].slice(0, 8)) {
        const tag = it.equipped ? "Equipped" : "Carried Gift";
        lines.push(`- [${tag}] ${it.name}: ${it.description || "A keepsake carried by the Champion."}`);
      }
    }

    return lines.join("\n");
  }

  function buildWorldSimContextBlock({
    participants,
    worldSim,
    proximityContext,
    mentionedIds = [],
    confrontationContext = null,
    residentStore = null,
  }) {
    if (!worldSim && !proximityContext && !confrontationContext) return "";
    const sections = [];
    const presentSet = new Set((participants || []).map((p) => String(p.charId || "").toLowerCase()));
    const mentionedSet = new Set((mentionedIds || []).map((x) => String(x).toLowerCase()));
    const nearbyIds = new Set();

    // 1. Nearby Characters (current room + 1-3 tiles away)
    if (proximityContext) {
      const otherHere = (proximityContext.here || []).filter((a) => !presentSet.has(a.charId));
      const nearList = (proximityContext.nearby || []).filter((a) => !presentSet.has(a.charId));
      for (const a of [...otherHere, ...nearList]) nearbyIds.add(a.charId);

      if (otherHere.length || nearList.length) {
        const lines = [
          "=== [NEARBY CHARACTERS & AMBIENT ACTIVITY (2-3 TILE RADIUS)] ===",
          "Characters nearby come and go freely around these connected rooms. Present speaker(s) may naturally notice, hear, reference, or react to them if fitting:",
        ];
        if (otherHere.length) {
          lines.push(
            `- Same Room (${proximityContext.currentRoomName || proximityContext.currentRoomId}): ${otherHere
              .slice(0, 6)
              .map((a) => a.displayName)
              .join(", ")}`
          );
        }
        for (const a of nearList.slice(0, 8)) {
          lines.push(
            `- ${a.distance} room${a.distance > 1 ? "s" : ""} away (${a.roomName}): ${a.displayName}`
          );
        }
        sections.push(lines.join("\n"));
      }
    }

    if (worldSim) {
      // 2. Autonomous NPC-to-NPC Relationships relevant to present/nearby/mentioned characters
      const relLines = [];
      const seenRelKeys = new Set();
      for (const actor of participants || []) {
        const rels = worldSim.getRelationsForNpc ? worldSim.getRelationsForNpc(actor.charId) : [];
        let addedForActor = 0;
        for (const r of rels) {
          const pairKey = `${r.a}::${r.b}`;
          if (seenRelKeys.has(pairKey)) continue;
          const isRelevant =
            presentSet.has(r.otherId) ||
            nearbyIds.has(r.otherId) ||
            mentionedSet.has(r.otherId) ||
            addedForActor < 2;
          if (!isRelevant) continue;
          seenRelKeys.add(pairKey);
          addedForActor++;
          const latestNote =
            Array.isArray(r.history) && r.history.length ? ` — ${r.history[r.history.length - 1]}` : "";
          const domHint = r.dominantId ? ` [sway held by: ${r.dominantId}]` : "";
          relLines.push(
            `- ${r.a} ↔ ${r.b}: ${r.status} (Affinity ${r.affinity >= 0 ? "+" : ""}${r.affinity})${domHint}${latestNote}`
          );
        }
      }
      if (relLines.length) {
        sections.push(
          [
            "=== [AUTONOMOUS NPC-TO-NPC RELATIONSHIPS] ===",
            "These relationships evolved autonomously over time between NPCs:",
            ...relLines.slice(0, 10),
          ].join("\n")
        );
      }

      // 3. Corruption & Wayfort Demonic Conspiracy Context (strictly scoped to present speakers)
      const corrLines = [];
      const getStage =
        WorldSimMod && typeof WorldSimMod.getCorruptionStageInfo === "function"
          ? WorldSimMod.getCorruptionStageInfo
          : (v) => ({ stage: v >= 100 ? 4 : v >= 75 ? 3 : v >= 50 ? 2 : v >= 25 ? 1 : 0, label: `Stage`, promptDirective: "" });

      for (const actor of participants || []) {
        const cid = actor.charId;
        const isCorr = worldSim.isCorruptor ? worldSim.isCorruptor(cid) : false;
        const cRec = worldSim.getCorruption ? worldSim.getCorruption(cid) : null;

        if (isCorr) {
          const auth = worldSim.getNpcAuthority
            ? worldSim.getNpcAuthority(cid, { residentStore })
            : (residentStore && residentStore.getByCharId(cid)?.authority) || "free_resident";
          const consp = worldSim.conspiracy || {};
          if (consp.active) {
            const swayedList = (worldSim.listCorruptedNpcs ? worldSim.listCorruptedNpcs() : [])
              .filter((x) => x.stage >= 1)
              .slice(0, 6)
              .map((x) => `${x.displayName} (${getStage(x.value).label}, ${x.value}/100)`)
              .join(", ");
            corrLines.push(
              `- [${actor.displayName} — Active Demonic Conspirator | Autonomy: ${auth}] You are secretly plotting with your fellow tagged demons (${(consp.activeCorruptorIds || []).join(", ")}) to corrupt Wayfort's residents and eventually draw the Champion into submission. Conspiracy progress: ${consp.subversionProgress || 0}/100.${swayedList ? ` Current swayed Wayfort figures: ${swayedList}.` : ""} Play it smoothly: flatter, test boundaries, seek more freedom/authority, or press your advantage if subversion is high.`
            );
          } else {
            corrLines.push(
              `- [${actor.displayName} — Tagged Corruptor Demon | Autonomy: ${auth}] You harbor ambitions to corrupt Wayfort from within once you have enough freedom, time, and fellow scheming demons.`
            );
          }
        } else if (cRec && cRec.stage >= 1) {
          const info = getStage(cRec.value);
          const masterHint = cRec.masterCharId ? ` Primary demonic influence: ${cRec.masterCharId}.` : "";
          const latestNote =
            Array.isArray(cRec.notes) && cRec.notes.length ? ` Recent shift: ${cRec.notes[cRec.notes.length - 1]}` : "";
          corrLines.push(
            `- [${actor.displayName} — Corruption ${cRec.value}/100 (${info.label}, permanent floor ${cRec.checkpoint})]${masterHint} ${info.promptDirective}${latestNote}`
          );
        }
      }

      if (corrLines.length) {
        sections.push(
          [
            "=== [WAYFORT CORRUPTION & CONSPIRACY DYNAMICS (SECRET INTERNAL STATE)] ===",
            "Reflect these hidden loyalties, whispers, and corruption stages naturally without breaking character or dumping raw numbers:",
            ...corrLines,
          ].join("\n")
        );
      }
    }

    // 4. Wayfort Subversion Climax / Confrontation Trigger
    if (confrontationContext) {
      sections.push(
        [
          "=== [WAYFORT SUBVERSION CLIMAX — CABAL CONFRONTATION] ===",
          "The demonic conspirators and their deeply corrupted Wayfort allies have eroded enough of the keep to make their move.",
          "Together, they approach/corner the Champion inside Wayfort to press their advantage—using seduction, velvet coercion, leverage over corrupted allies, and sweet promises to entice or pressure the Champion into yielding authority and submitting to their cabal.",
        ].join("\n")
      );
    }

    return sections.join("\n\n");
  }

  /**
   * Builds the full OpenAI-style messages array with ordered delimited blocks.
   */
  function buildDialogueMessages({
    participants,
    profilesById,
    evalContext,
    liveState,
    memoryStore,
    residentStore,
    worldLedger,
    worldSim,
    proximityContext,
    confrontationContext,
    underfortContext,
    settings,
    recentTurns,
    userInput,
    inputRole = "user",
    proactiveMode = false,
  }) {
    const safeParticipants = Array.isArray(participants) ? participants : [];
    const presentIds = safeParticipants.map((p) => String(p.charId).toLowerCase());

    // Detect recently mentioned NPCs in last 2 turns + current input for selective relationship injection
    const mentionSource = [
      ...(recentTurns || []).slice(-2).map((t) => t.text || ""),
      userInput || "",
    ]
      .join(" ")
      .toLowerCase();

    const mentionedIds = [];
    if (profilesById) {
      for (const [id, prof] of Object.entries(profilesById)) {
        const names = [id, prof.base?.displayName, ...(prof.aliases || [])]
          .filter(Boolean)
          .map((x) => String(x).toLowerCase());
        if (names.some((n) => n.length >= 3 && mentionSource.includes(n))) {
          mentionedIds.push(id);
        }
      }
    }

    const compiledCharacters = [];
    safeParticipants.forEach((actor, idx) => {
      const id = String(actor.charId || "").toLowerCase();
      const prof = profilesById ? profilesById[id] : null;
      if (prof) {
        compiledCharacters.push(
          ProfileCompiler.compileProfile(prof, evalContext, {
            index: idx + 1,
            presentIds,
            mentionedIds,
          })
        );
      } else {
        const emergent = memoryStore ? memoryStore.getEmergentCard(id) : null;
        compiledCharacters.push(
          ProfileCompiler.compileFallbackProfile(emergent || actor, idx + 1)
        );
      }
    });

    const participantNames = compiledCharacters.map((c) => c.displayName);
    const systemBlocks = [
      buildGuidelinesBlock(settings, participantNames),
      buildWorldAndLiveStateBlock(liveState, settings, {
        participants: compiledCharacters,
        residentStore,
        underfortContext,
      }),
      ...compiledCharacters.map((c) => c.text),
      buildDynamicProfileBlock(
        compiledCharacters.map((c) => ({ charId: c.charId, displayName: c.displayName })),
        memoryStore
      ),
      buildVisibleMarksAndLedgerBlock(
        compiledCharacters.map((c) => ({ charId: c.charId, displayName: c.displayName })),
        profilesById,
        liveState,
        worldLedger
      ),
      buildWorldSimContextBlock({
        participants: compiledCharacters.map((c) => ({ charId: c.charId, displayName: c.displayName })),
        worldSim,
        proximityContext,
        mentionedIds,
        confrontationContext,
        residentStore,
      }),
      buildScopedMemoryBlock(compiledCharacters, memoryStore),
    ].filter(Boolean);

    const systemPrompt = systemBlocks.join("\n\n");
    const messages = [];
    const customMain = settings?.prompts?.mainPrompt && settings.prompts.mainPrompt.trim();
    if (customMain) {
      // Position 0: User-editable Main Prompt (always fixed as system role)
      messages.push({ role: "system", content: customMain });
    }
    messages.push({ role: "system", content: systemPrompt });

    for (const turn of recentTurns || []) {
      const tRole =
        turn.role === "assistant" ? "assistant" : turn.role === "system" ? "system" : "user";
      messages.push({
        role: tRole,
        content: turn.text,
      });
    }

    if (settings?.prompts?.authorNote && settings.prompts.authorNote.trim()) {
      messages.push({
        role: "system",
        content: `=== [AUTHOR'S NOTE] ===\n${settings.prompts.authorNote.trim()}`,
      });
    }

    if (proactiveMode) {
      let proactivePrompt;
      if (confrontationContext) {
        proactivePrompt =
          "[SCENE CONTINUATION — WAYFORT SUBVERSION CONFRONTATION: Continue directly from the current Wayfort situation. The assembled demonic conspirators and their corrupted allies make their coordinated move—initiating the scene FIRST to corner, persuade, or press the Champion toward yielding control. Stay vividly in character.]";
      } else if (liveState?.combatState?.postCombat) {
        proactivePrompt =
          "[SCENE CONTINUATION: Continue seamlessly from the Current Game Scene Excerpt right after the combat outcome above — do NOT reset the scene or pretend the Champion just arrived. Speak and act FIRST in character directly from the exact moment the fight ended, reacting naturally to the combat outcome, nearby characters, any Visible Marks you perceive, shared memories, or ongoing dynamics.]";
      } else if (liveState?.sceneSnippet && liveState.sceneSnippet.trim()) {
        proactivePrompt =
          "[SCENE CONTINUATION: Continue seamlessly directly from the end of the Current Game Scene Excerpt above — do NOT reset the scene or act as if the Champion just walked in unless the excerpt itself says so. Speak and act FIRST in character from this exact ongoing moment, naturally picking up the scene, nearby characters, any Visible Marks you perceive, shared memories, active quests, or Wayfort dynamics.]";
      } else {
        proactivePrompt =
          "[SCENE CONTINUATION: Initiate the interaction FIRST in character directly from the current room and situation above, reacting naturally to the Champion's presence, nearby characters, any Visible Marks you perceive, shared memories, active quests, or Wayfort changes.]";
      }
      messages.push({
        role: "user",
        content: proactivePrompt,
      });
    } else if (userInput && userInput.trim()) {
      const finalRole = inputRole === "system" ? "system" : "user";
      messages.push({ role: finalRole, content: userInput.trim() });
    }

    return {
      messages,
      compiledCharacters,
      estimatedSystemTokens: ProfileCompiler.estimateTokens(
        customMain ? `${customMain}\n\n${systemPrompt}` : systemPrompt
      ),
    };
  }

  /**
   * Builds a dedicated 3rd-person retrospective vignette ("Echo Scene") prompt
   * showing an off-screen event that occurred in a cell while the Champion was away.
   */
  function buildEchoVignetteMessages({
    eventSeed,
    profilesById,
    evalContext,
    liveState,
    memoryStore,
    residentStore,
    worldSim,
    settings,
  }) {
    const rawParticipants = Array.isArray(eventSeed?.participants) ? eventSeed.participants : [];
    const presentIds = rawParticipants.map((p) => String(p.charId || "").toLowerCase()).filter(Boolean);

    const compiledCharacters = rawParticipants.map((actor, idx) => {
      const id = String(actor.charId || "").toLowerCase();
      const prof = profilesById ? profilesById[id] : null;
      if (prof) {
        return ProfileCompiler.compileProfile(prof, evalContext, {
          index: idx + 1,
          presentIds,
          mentionedIds: presentIds,
        });
      }
      const emergent = memoryStore ? memoryStore.getEmergentCard(id) : null;
      return ProfileCompiler.compileFallbackProfile(emergent || actor, idx + 1);
    });

    const systemBlocks = [
      [
        "=== [UNSEEN PAST SCENE — 3RD-PERSON RETROSPECTIVE VIGNETTE] ===",
        "- You are narrating an atmospheric 3rd-person flashback scene inside Corruption of Champions II (CoC2) that happened WHILE THE CHAMPION WAS AWAY.",
        "- STRICT POV RULE: The Champion is NOT present in this scene. Do NOT include the Champion arriving, speaking, or interrupting.",
        "- Focus on the subtle character dynamics, dialogue, temptation, persuasion, bonding, or tension between the participating NPCs.",
        "- If this involves demonic corruption/influence, portray psychological temptation, whispering leverage, and gradual yielding vividly while keeping each target their original species (NEVER transform a target into a demon).",
        "- Keep the scene engaging and well-paced (2-4 rich paragraphs).",
      ].join("\n"),
      [
        "=== [EVENT CONTEXT] ===",
        `Location: ${eventSeed?.roomName || eventSeed?.roomId || "Wayfort"}`,
        `Time of Occurrence: ${eventSeed?.gameTime || liveState?.timeText || "Earlier"}`,
        `Event Kind: ${eventSeed?.kind || "social"}`,
        `Recorded Seed: ${eventSeed?.summary || ""}`,
        eventSeed?.detail ? `Additional State Context: ${eventSeed.detail}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      ...compiledCharacters.map((c) => c.text),
      buildWorldSimContextBlock({
        participants: compiledCharacters.map((c) => ({ charId: c.charId, displayName: c.displayName })),
        worldSim,
        proximityContext: null,
        mentionedIds: presentIds,
        residentStore,
      }),
      buildScopedMemoryBlock(compiledCharacters, memoryStore),
    ].filter(Boolean);

    const messages = [
      { role: "system", content: systemBlocks.join("\n\n") },
      {
        role: "user",
        content: `Render this unseen past scene in 3rd-person retrospective prose: ${eventSeed?.summary || "An unseen interaction occurred here."}`,
      },
    ];

    return {
      messages,
      compiledCharacters,
    };
  }

  /**
   * Builds a compact summarization prompt that returns structured JSON for:
   * - Scoped Memory summary
   * - Dynamic Profile updates + 3-Metric Deltas (impression, credibility, deference)
   * - Underfort Residency/Capture proposals
   * - WorldLedger proposals (add/remove traits, marks, items, vanilla item gifts, quests, timed buffs)
   */
  function buildSummaryMessages(participants, turns, locationName, activeLedger = null) {
    const names = participants.map((p) => `${p.displayName || p.charId} (${p.charId})`).join(", ");
    const transcript = turns
      .map((t) => {
        if (t.role === "system") return `[System Direction]: ${t.text}`;
        return `${t.role === "assistant" ? t.speaker || "NPC" : "Player"}: ${t.text}`;
      })
      .join("\n");

    const ledgerLines = [];
    if (activeLedger) {
      if (activeLedger.traits?.length) {
        ledgerLines.push(`Active Private Traits: ${activeLedger.traits.map((t) => t.name).join(", ")}`);
      }
      if (activeLedger.marks?.length) {
        ledgerLines.push(`Active Marks: ${activeLedger.marks.map((m) => m.name).join(", ")}`);
      }
      if (activeLedger.items?.length) {
        ledgerLines.push(`Mod Items: ${activeLedger.items.map((i) => i.name).join(", ")}`);
      }
      if (activeLedger.quests?.length) {
        ledgerLines.push(`Active AI Quests: ${activeLedger.quests.map((q) => q.title).join(", ")}`);
      }
      if (activeLedger.vanillaInventory?.length) {
        ledgerLines.push(
          `Carried Vanilla Items: ${activeLedger.vanillaInventory.slice(0, 16).map((i) => i.name).join(", ")}`
        );
      }
    }

    return [
      {
        role: "system",
        content: [
          "You are a concise RPG memory archivist and world-state tracker.",
          "Summarize the conversation below in 2-4 sentences (English, factual, no fluff).",
          "For `dynamicUpdates`: include relationship shifts AND numeric `metricDeltas` (-25 to +25 each) for `impression` (liking), `credibility` (trust), and `deference` (respect vs looking down) whenever gifts, promises, marks, victories, or notable dialogue shifted an NPC's attitude.",
          "For `residencyProposals`: ONLY if the Player and one or more NPCs explicitly agreed to settle/move/stay at Wayfort (or the Underfort), OR the Player subdued/captured defeated foe(s) to take back to Wayfort cells, include EVERY such NPC (e.g. both members of a pair); otherwise [].",
          "For `ledgerProposals`: include concrete lasting world changes OR removals/replacements of existing entries from the Active Ledger below:",
          "  - Supported kinds: `trait`, `trait_remove`, `mark`, `mark_remove`, `item`, `item_remove`, `vanilla_item_give` (when Player gave away a Carried Vanilla Item), `quest`, `quest_complete`, `quest_fail`, `follower`.",
          "  - For `mark` visibility: default `scope` is `\"creator\"` (known ONLY to the character who left the mark and the Champion — e.g. psychological submission or secret non-physical marks with no outward proof). Use `\"races\"` (e.g. `[\"Demon\"]`) for magical/racial marks perceptible by that species, `\"party\"` or `\"chars\"` for specific witnesses, or `\"all\"` only for overtly visible physical marks.",
          "  - Emit `quest` whenever an NPC makes a concrete favor, fetch, delivery, visit, or investigation request ('bring me X next time', 'check Y for me') and the Player agrees or responds positively!",
          "  - If a new mark/ritual dispelled or replaced an existing Active Mark/Trait, emit BOTH `mark_remove`/`trait_remove` (using the EXACT existing name) AND the new `mark`/`trait`!",
          "  - SUPPORTED IN-GAME STAT EFFECTS (use real non-zero `statMods` whenever a blessing, curse, mark, buff/debuff, or enchanted gift has mechanical impact, typical range -8 to +8): `physique`, `finesse`, `mind`, `willpower`, `libido`, `corruption`.",
          "  - For temporary buffs/debuffs, set `durationHours` (e.g. 6, 12, 24) and/or `expireOnCombatEnd: true`. For consumable gifts (potions, food, charms), set `consumable: true` and `useDurationHours`.",
          "For `authorityProposals`: ONLY if the Player explicitly granted more freedom/authority or tightened captivity on a Wayfort/Underfort resident or captive (`strict_captive` | `lax_captive` | `free_resident` | `trusted_aide`).",
          "For `corruptionProposals`: ONLY if the conversation explicitly purified/reassured (-20..-5) OR pushed deeper demonic corruption (+5..+25) on a Wayfort/Underfort NPC.",
          "For `npcRelationUpdates`: ONLY if multiple NPCs interacted and their attitude toward EACH OTHER clearly shifted (`delta` -20..+20).",
          'Return STRICT JSON ONLY: {"summary": "...", "dynamicUpdates": [{"charId": "...", "status": "...", "change": "...", "metricDeltas": {"impression": 0, "credibility": 0, "deference": 0}}], "residencyProposals": [{"charId": "...", "displayName": "...", "suggestedStatus": "resident" | "captive", "reason": "..."}], "ledgerProposals": [{"kind": "...", "name": "...", "description": "...", "sourceCharId": "...", "visibility": {"scope": "creator" | "all" | "party" | "races" | "chars", "values": []}, "statMods": {}, "durationHours": 0, "expireOnCombatEnd": false, "consumable": false, "quantity": 1}], "authorityProposals": [{"charId": "...", "displayName": "...", "authority": "strict_captive" | "lax_captive" | "free_resident" | "trusted_aide", "reason": "..."}], "corruptionProposals": [{"charId": "...", "displayName": "...", "delta": 0, "reason": "..."}], "npcRelationUpdates": [{"charA": "...", "charB": "...", "delta": 0, "note": "..."}]}',
          "Leave arrays as [] if nothing concrete happened.",
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          `Location: ${locationName || "Unknown"}`,
          `Participants: ${names}`,
          ...(ledgerLines.length ? ["\nCurrent Player Ledger:", ...ledgerLines] : []),
          `\nTranscript:\n${transcript}`,
        ].join("\n"),
      },
    ];
  }

  return {
    buildDialogueMessages,
    buildEchoVignetteMessages,
    buildSummaryMessages,
  };
});
