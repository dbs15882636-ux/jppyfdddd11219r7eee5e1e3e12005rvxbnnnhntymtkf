(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./prompt-builder.js"));
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.SessionController = factory(root.Coc2AI.PromptBuilder);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (PromptBuilder) {
  "use strict";

  class SessionController {
    constructor({
      memoryStore,
      residentStore,
      worldLedger,
      worldSim,
      getUnderfortContext,
      getProximityContext,
      getProfiles,
      getSettings,
      getRuntimeContext,
      llmComplete,
      llmCancel,
      onStateChange,
    }) {
      this.memoryStore = memoryStore;
      this.residentStore = residentStore || null;
      this.worldLedger = worldLedger || null;
      this.worldSim = worldSim || null;
      this.getUnderfortContext = getUnderfortContext || (() => null);
      this.getProximityContext = getProximityContext || (() => null);
      this.getProfiles = getProfiles;
      this.getSettings = getSettings;
      this.getRuntimeContext = getRuntimeContext;
      this.llmComplete = llmComplete;
      this.llmCancel = llmCancel;
      this.onStateChange = onStateChange || (() => {});

      this.status = "idle"; // "idle" | "active" | "generating"
      this.generation = 0;
      this.activeRequestId = null;
      this.participants = []; // [{ charId, displayName, ... }]
      this.sessionTurns = [];
      this.confrontationContext = null;
      this.lastError = "";
      this.lastDiagnostics = null;
    }

    _emit() {
      this.onStateChange({
        status: this.status,
        participants: [...this.participants],
        turnCount: this.sessionTurns.length,
        lastError: this.lastError,
        lastDiagnostics: this.lastDiagnostics,
      });
    }

    startSession(participants, { confrontationContext = null } = {}) {
      this.cancelGeneration();
      this.generation++;
      this.participants = (participants || []).map((p) => ({
        ...p,
        charId: String(p.charId).toLowerCase(),
      }));
      this.sessionTurns = [];
      this.confrontationContext = confrontationContext || null;
      this.lastError = "";
      this.status = "active";
      this._emit();
    }

    addParticipant(actor) {
      if (!actor || !actor.charId) return false;
      const id = String(actor.charId).toLowerCase();
      if (this.participants.some((p) => p.charId === id)) return false;
      this.participants.push({ ...actor, charId: id });
      this._emit();
      return true;
    }

    removeParticipant(charId) {
      const id = String(charId || "").toLowerCase();
      if (this.participants.length <= 1) return false;
      this.participants = this.participants.filter((p) => p.charId !== id);
      this._emit();
      return true;
    }

    cancelGeneration() {
      if (this.activeRequestId && this.llmCancel) {
        try {
          this.llmCancel(this.activeRequestId);
        } catch {
          // ignore
        }
      }
      this.activeRequestId = null;
      this.generation++;
      if (this.status === "generating") {
        this.status = this.participants.length ? "active" : "idle";
      }
      this._emit();
    }

    resetOnLoad() {
      this.cancelGeneration();
      this.participants = [];
      this.sessionTurns = [];
      this.confrontationContext = null;
      this.lastError = "";
      this.status = "idle";
      this._emit();
    }

    async sendUserTurn(userInput, { role = "user" } = {}) {
      const clean = String(userInput || "").trim();
      const inputRole = role === "system" ? "system" : "user";
      if (!clean) return { ok: false, error: "Empty message." };
      if (!this.participants.length) return { ok: false, error: "No active speaker." };
      if (this.status === "generating") return { ok: false, error: "Already generating." };

      const gen = ++this.generation;
      const requestId = `req_${Date.now()}_${gen}`;
      this.activeRequestId = requestId;
      this.status = "generating";
      this.lastError = "";
      this._emit();

      try {
        const settings = this.getSettings();
        const profilesById = this.getProfiles();
        const { evalContext, liveState } = this.getRuntimeContext();
        const participantIds = this.participants.map((p) => p.charId);
        const recentTurns = this.memoryStore.getRecentTurns(
          participantIds,
          settings.maxRecentTurns || 10
        );

        const built = PromptBuilder.buildDialogueMessages({
          participants: this.participants,
          profilesById,
          evalContext,
          liveState,
          memoryStore: this.memoryStore,
          residentStore: this.residentStore,
          worldLedger: this.worldLedger,
          worldSim: this.worldSim,
          proximityContext: this.getProximityContext(),
          confrontationContext: this.confrontationContext,
          underfortContext: this.getUnderfortContext(),
          settings,
          recentTurns,
          userInput: clean,
          inputRole,
        });

        this.lastDiagnostics = {
          estimatedSystemTokens: built.estimatedSystemTokens,
          compiledCharacters: built.compiledCharacters.map((c) => ({
            charId: c.charId,
            displayName: c.displayName,
            tokens: c.estimatedTokens,
            forms: c.activeForms,
            milestones: c.activeMilestoneIds.length,
          })),
          timestamp: Date.now(),
        };

        const res = await this.llmComplete(requestId, built.messages);

        // Stale response guard (cancelled, returned, or loaded a save while waiting)
        if (gen !== this.generation) {
          return { ok: false, stale: true };
        }

        if (!res || !res.ok) {
          this.lastError = (res && res.error) || "LLM request failed.";
          this.status = "active";
          this.activeRequestId = null;
          this._emit();
          return { ok: false, error: this.lastError };
        }

        const speakerLabel =
          this.participants.length === 1
            ? this.participants[0].displayName || this.participants[0].charId
            : this.participants.map((p) => p.displayName || p.charId).join(", ");

        const inputSpeaker =
          inputRole === "system" ? "System" : liveState?.player?.name || "Player";

        this.memoryStore.appendTurn(participantIds, {
          role: inputRole,
          speaker: inputSpeaker,
          text: clean,
        });
        this.memoryStore.appendTurn(participantIds, {
          role: "assistant",
          speaker: speakerLabel,
          text: res.text,
        });

        this.sessionTurns.push(
          { role: inputRole, speaker: inputSpeaker, text: clean },
          { role: "assistant", speaker: speakerLabel, text: res.text }
        );

        this.status = "active";
        this.activeRequestId = null;
        this._emit();

        return {
          ok: true,
          text: res.text,
          speaker: speakerLabel,
          truncated: Boolean(res.truncated),
          usage: res.usage || null,
        };
      } catch (err) {
        if (gen !== this.generation) return { ok: false, stale: true };
        this.lastError = err?.message || String(err);
        this.status = "active";
        this.activeRequestId = null;
        this._emit();
        return { ok: false, error: this.lastError };
      }
    }

    /**
     * CHIM-style Proactive Greeting ("NPC First"):
     * Lets the present NPC(s) initiate the conversation based on the scene,
     * visible Marks/Imprints, active quests, memories, and Wayfort context.
     */
    async requestProactiveGreeting({ confrontationContext = null } = {}) {
      if (!this.participants.length) return { ok: false, error: "No active speaker." };
      if (this.status === "generating") return { ok: false, error: "Already generating." };

      if (confrontationContext) {
        this.confrontationContext = confrontationContext;
      }

      const gen = ++this.generation;
      const requestId = `pro_${Date.now()}_${gen}`;
      this.activeRequestId = requestId;
      this.status = "generating";
      this.lastError = "";
      this._emit();

      try {
        const settings = this.getSettings();
        const profilesById = this.getProfiles();
        const { evalContext, liveState } = this.getRuntimeContext();
        const participantIds = this.participants.map((p) => p.charId);
        const recentTurns = this.memoryStore.getRecentTurns(
          participantIds,
          settings.maxRecentTurns || 10
        );

        const built = PromptBuilder.buildDialogueMessages({
          participants: this.participants,
          profilesById,
          evalContext,
          liveState,
          memoryStore: this.memoryStore,
          residentStore: this.residentStore,
          worldLedger: this.worldLedger,
          worldSim: this.worldSim,
          proximityContext: this.getProximityContext(),
          confrontationContext: this.confrontationContext,
          underfortContext: this.getUnderfortContext(),
          settings,
          recentTurns,
          userInput: "",
          proactiveMode: true,
        });

        this.lastDiagnostics = {
          estimatedSystemTokens: built.estimatedSystemTokens,
          compiledCharacters: built.compiledCharacters.map((c) => ({
            charId: c.charId,
            displayName: c.displayName,
            tokens: c.estimatedTokens,
            forms: c.activeForms,
            milestones: c.activeMilestoneIds.length,
          })),
          timestamp: Date.now(),
        };

        const res = await this.llmComplete(requestId, built.messages);
        if (gen !== this.generation) return { ok: false, stale: true };

        if (!res || !res.ok) {
          this.lastError = (res && res.error) || "LLM request failed.";
          this.status = "active";
          this.activeRequestId = null;
          this._emit();
          return { ok: false, error: this.lastError };
        }

        const speakerLabel =
          this.participants.length === 1
            ? this.participants[0].displayName || this.participants[0].charId
            : this.participants.map((p) => p.displayName || p.charId).join(", ");

        this.memoryStore.appendTurn(participantIds, {
          role: "assistant",
          speaker: speakerLabel,
          text: res.text,
        });
        this.sessionTurns.push({
          role: "assistant",
          speaker: speakerLabel,
          text: res.text,
        });

        this.status = "active";
        this.activeRequestId = null;
        this._emit();

        return {
          ok: true,
          text: res.text,
          speaker: speakerLabel,
          truncated: Boolean(res.truncated),
          usage: res.usage || null,
        };
      } catch (err) {
        if (gen !== this.generation) return { ok: false, stale: true };
        this.lastError = err?.message || String(err);
        this.status = "active";
        this.activeRequestId = null;
        this._emit();
        return { ok: false, error: this.lastError };
      }
    }

    /**
     * On-demand 3rd-person retrospective vignette ("Echo Scene") for an unseen off-screen event.
     * Does NOT overwrite the active dialogue session turns.
     */
    async generateEchoVignette(eventSeed) {
      if (!eventSeed || typeof eventSeed !== "object") {
        return { ok: false, error: "No event seed provided." };
      }
      try {
        const settings = this.getSettings();
        const profilesById = this.getProfiles();
        const { evalContext, liveState } = this.getRuntimeContext();
        const built = PromptBuilder.buildEchoVignetteMessages({
          eventSeed,
          profilesById,
          evalContext,
          liveState,
          memoryStore: this.memoryStore,
          residentStore: this.residentStore,
          worldSim: this.worldSim,
          settings,
        });
        const reqId = `echo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const res = await this.llmComplete(reqId, built.messages);
        if (!res || !res.ok) {
          return { ok: false, error: (res && res.error) || "Failed to generate flashback scene." };
        }
        if (this.worldSim && eventSeed.id) {
          this.worldSim.markEventViewed(eventSeed.id);
        }
        return {
          ok: true,
          text: res.text,
          eventSeed,
          participants: eventSeed.participants || [],
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }

    /**
     * Imprints an unseen Echo Vignette into Scoped Memory ONLY for its participating NPCs (`knownBy`).
     */
    imprintEchoToMemory(eventSeed, vignetteText = "") {
      if (!eventSeed || !this.memoryStore) return null;
      const participantIds = (eventSeed.participants || [])
        .map((p) => String(p.charId || "").toLowerCase())
        .filter(Boolean);
      if (!participantIds.length) return null;

      const conciseExcerpt = String(vignetteText || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 320);
      const summaryText = conciseExcerpt
        ? `[Off-screen event while Champion was away] ${eventSeed.summary} — ${conciseExcerpt}`
        : `[Off-screen event while Champion was away] ${eventSeed.summary}`;

      const entry = this.memoryStore.addSummary({
        knownBy: participantIds,
        text: summaryText,
        location: eventSeed.roomName || eventSeed.roomId || "",
        gameTime: eventSeed.gameTime || "",
      });
      if (this.worldSim && eventSeed.id) {
        this.worldSim.markEventImprinted(eventSeed.id);
      }
      return entry;
    }

    async finishSession({ summarize = true } = {}) {
      this.cancelGeneration();
      let summaryEntry = null;
      const residencyProposals = [];
      const ledgerProposals = [];
      const authorityProposals = [];
      const corruptionProposals = [];
      const npcRelationUpdates = [];
      const participantsSnapshot = [...this.participants];

      if (summarize && this.sessionTurns.length >= 2 && participantsSnapshot.length > 0) {
        try {
          const { liveState } = this.getRuntimeContext();
          const ufCtx = this.getUnderfortContext();
          const locLabel =
            ufCtx && ufCtx.inUnderfort
              ? `Wayfort Underfort — ${ufCtx.roomName || ufCtx.roomId}`
              : liveState?.locationName || "";
          const activeLedger = this.worldLedger
            ? {
                traits: this.worldLedger.traits || [],
                marks: this.worldLedger.marks || [],
                items: this.worldLedger.items || [],
                quests: this.worldLedger.getActiveQuests ? this.worldLedger.getActiveQuests() : [],
                vanillaInventory: liveState?.vanillaInventory || [],
              }
            : { vanillaInventory: liveState?.vanillaInventory || [] };
          const msgs = PromptBuilder.buildSummaryMessages(
            participantsSnapshot,
            this.sessionTurns,
            locLabel,
            activeLedger
          );
          const reqId = `sum_${Date.now()}`;
          const res = await this.llmComplete(reqId, msgs);
          if (res && res.ok && res.text) {
            const raw = res.text.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
            let parsed = null;
            try {
              parsed = JSON.parse(raw);
            } catch {
              const match = raw.match(/\{[\s\S]*\}/);
              if (match) parsed = JSON.parse(match[0]);
            }
            const summaryText = parsed?.summary || res.text.trim();
            summaryEntry = this.memoryStore.addSummary({
              knownBy: participantsSnapshot.map((p) => p.charId),
              text: summaryText,
              location: locLabel,
              gameTime: liveState?.timeText || "",
            });

            if (Array.isArray(parsed?.dynamicUpdates)) {
              for (const upd of parsed.dynamicUpdates) {
                if (!upd || !upd.charId) continue;
                const existing = this.memoryStore.getDynamicProfile(upd.charId);
                const changes = existing ? [...existing.recentChanges] : [];
                if (upd.change) changes.push(String(upd.change));
                this.memoryStore.setDynamicProfile(upd.charId, {
                  status: upd.status || existing?.status || "",
                  recentChanges: changes,
                });
                if (upd.metricDeltas && typeof upd.metricDeltas === "object") {
                  this.memoryStore.adjustMetrics(upd.charId, upd.metricDeltas);
                }
              }
            }

            const rawProps = Array.isArray(parsed?.residencyProposals)
              ? parsed.residencyProposals
              : parsed?.residencyProposal && typeof parsed.residencyProposal === "object"
                ? [parsed.residencyProposal]
                : [];

            const seenPropIds = new Set();
            for (const prop of rawProps) {
              if (!prop || typeof prop !== "object" || (!prop.charId && !prop.displayName)) continue;
              const propId = String(prop.charId || "").toLowerCase();
              const matchedActor =
                participantsSnapshot.find(
                  (p) =>
                    p.charId === propId ||
                    String(p.displayName || "").toLowerCase() ===
                      String(prop.displayName || "").toLowerCase()
                ) || null;

              const finalId = matchedActor ? matchedActor.charId : propId;
              if (!finalId || seenPropIds.has(finalId)) continue;
              seenPropIds.add(finalId);

              residencyProposals.push({
                charId: finalId,
                displayName: prop.displayName || matchedActor?.displayName || finalId,
                suggestedStatus: prop.suggestedStatus === "captive" ? "captive" : "resident",
                reason: String(prop.reason || "").trim(),
                sourceKind: matchedActor?.sourceKind || (matchedActor?.enemyClass ? "combat" : "npc"),
                enemyClass: matchedActor?.enemyClass || "",
                bustKey: matchedActor?.bustKey || "",
                appearanceSnapshot: matchedActor?.appearanceSnapshot || "",
                originalLocation:
                  ufCtx && ufCtx.inUnderfort ? "" : liveState?.locationName || "",
              });
            }

            if (Array.isArray(parsed?.ledgerProposals)) {
              const validKinds = new Set([
                "trait",
                "trait_remove",
                "mark",
                "mark_remove",
                "item",
                "item_remove",
                "vanilla_item_give",
                "quest",
                "quest_complete",
                "quest_fail",
                "follower",
              ]);
              for (const lp of parsed.ledgerProposals) {
                if (!lp || typeof lp !== "object" || !validKinds.has(lp.kind)) continue;
                const name = String(lp.name || lp.title || "").trim();
                if (!name) continue;
                ledgerProposals.push({
                  kind: lp.kind,
                  name,
                  description: String(lp.description || "").trim(),
                  sourceCharId: String(lp.sourceCharId || participantsSnapshot[0]?.charId || "").toLowerCase(),
                  visibility: lp.visibility || { scope: "creator", values: [] },
                  statMods: lp.statMods || {},
                  durationHours: Math.max(0, Number(lp.durationHours || 0)),
                  expireOnCombatEnd: Boolean(lp.expireOnCombatEnd),
                  consumable: Boolean(lp.consumable),
                  useDurationHours: Math.max(1, Number(lp.useDurationHours || 12)),
                  quantity: Math.max(1, Number(lp.quantity || 1)),
                });
              }
            }

            // Phase E: Authority/Autonomy change proposals
            const validAuth = new Set(["strict_captive", "lax_captive", "free_resident", "trusted_aide"]);
            if (Array.isArray(parsed?.authorityProposals)) {
              for (const ap of parsed.authorityProposals) {
                if (!ap || typeof ap !== "object" || !ap.charId || !validAuth.has(ap.authority)) continue;
                authorityProposals.push({
                  charId: String(ap.charId).trim().toLowerCase(),
                  displayName: String(ap.displayName || ap.charId).trim(),
                  authority: ap.authority,
                  reason: String(ap.reason || "").trim(),
                });
              }
            }

            // Phase E: Corruption shift proposals (purification obeys permanent checkpoints!)
            if (Array.isArray(parsed?.corruptionProposals)) {
              for (const cp of parsed.corruptionProposals) {
                if (!cp || typeof cp !== "object" || !cp.charId) continue;
                const d = Math.round(Number(cp.delta || 0));
                if (!Number.isFinite(d) || d === 0) continue;
                corruptionProposals.push({
                  charId: String(cp.charId).trim().toLowerCase(),
                  displayName: String(cp.displayName || cp.charId).trim(),
                  delta: Math.max(-25, Math.min(25, d)),
                  reason: String(cp.reason || "").trim(),
                });
              }
            }

            // Phase E: NPC-to-NPC autonomous relation updates from multi-NPC dialogue
            if (Array.isArray(parsed?.npcRelationUpdates)) {
              for (const ru of parsed.npcRelationUpdates) {
                if (!ru || typeof ru !== "object" || !ru.charA || !ru.charB) continue;
                const d = Math.round(Number(ru.delta || 0));
                if (!Number.isFinite(d) || d === 0) continue;
                npcRelationUpdates.push({
                  charA: String(ru.charA).trim().toLowerCase(),
                  charB: String(ru.charB).trim().toLowerCase(),
                  delta: Math.max(-25, Math.min(25, d)),
                  note: String(ru.note || "").trim(),
                });
              }
            }
          }
        } catch {
          // Summarization is best-effort; never block returning to game
        }
      }

      this.participants = [];
      this.sessionTurns = [];
      this.confrontationContext = null;
      this.status = "idle";
      this._emit();
      return {
        summarized: Boolean(summaryEntry),
        summaryEntry,
        residencyProposals,
        residencyProposal: residencyProposals[0] || null,
        ledgerProposals,
        authorityProposals,
        corruptionProposals,
        npcRelationUpdates,
      };
    }
  }

  return { SessionController };
});
