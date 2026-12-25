(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.MemoryStore = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function makeScopeKey(participantIds) {
    const sorted = Array.from(
      new Set((participantIds || []).map((x) => String(x).toLowerCase()).filter(Boolean))
    ).sort();
    return sorted.join("+") || "global";
  }

  /**
   * Pure in-memory store for:
   * 1. Dynamic Profiles (AI Relationship Ledger) — highest priority per charId
   * 2. Scoped Conversation Summaries (`knownBy` isolation — no cross-NPC omniscience)
   * 3. Recent turns per participant scope
   * 4. Emergent NPC runtime cards (for unprofiled/generic enemies or custom NPCs)
   *
   * Serializes cleanly into zero-contamination sidecar snapshots.
   */
  class MemoryStore {
    constructor(initialState) {
      this.reset();
      if (initialState) this.deserialize(initialState);
    }

    reset() {
      this.dynamicProfiles = {}; // charId -> { status, bondNote, recentChanges, updatedAt }
      this.summaries = []; // { id, createdAt, gameTime, location, knownBy: string[], text }
      this.recentByScope = {}; // scopeKey -> [{ role, speaker, text, createdAt }]
      this.emergentCards = {}; // charId -> { charId, displayName, race, pronouns, role, appearance, personality, notes }
      this.residentsData = null; // serialized ResidentStore snapshot (atomic with sidecar save)
      this.ledgerData = null; // serialized WorldLedger snapshot (atomic with sidecar save)
      this.worldSimData = null; // serialized WorldSim snapshot (Phase E, atomic with sidecar save)
      if (this._residentStore) this._residentStore.reset();
      if (this._worldLedger) this._worldLedger.reset();
      if (this._worldSim) this._worldSim.reset();
    }

    attachResidentStore(residentStore) {
      this._residentStore = residentStore;
      if (this.residentsData && residentStore) {
        residentStore.deserialize(this.residentsData);
      }
    }

    attachWorldLedger(worldLedger) {
      this._worldLedger = worldLedger;
      if (this.ledgerData && worldLedger) {
        worldLedger.deserialize(this.ledgerData);
      }
    }

    attachWorldSim(worldSim) {
      this._worldSim = worldSim;
      if (this.worldSimData && worldSim) {
        worldSim.deserialize(this.worldSimData);
      }
    }

    // --- Dynamic Profile (Highest Priority + 3 Relationship Metrics: -100..+100) ---
    static clampMetric(v) {
      const n = Number(v);
      if (!Number.isFinite(n)) return 0;
      return Math.max(-100, Math.min(100, Math.round(n)));
    }

    getDynamicProfile(charId) {
      const key = String(charId || "").toLowerCase();
      return this.dynamicProfiles[key] || null;
    }

    setDynamicProfile(charId, data) {
      const key = String(charId || "").toLowerCase();
      if (!key) return null;
      const existing = this.dynamicProfiles[key] || {
        status: "",
        bondNote: "",
        recentChanges: [],
        metrics: { impression: 0, credibility: 0, deference: 0 },
        updatedAt: 0,
      };
      const baseMetrics = existing.metrics || { impression: 0, credibility: 0, deference: 0 };
      const incomingMetrics = data.metrics && typeof data.metrics === "object" ? data.metrics : {};
      const nextMetrics = {
        impression:
          incomingMetrics.impression !== undefined
            ? MemoryStore.clampMetric(incomingMetrics.impression)
            : baseMetrics.impression,
        credibility:
          incomingMetrics.credibility !== undefined
            ? MemoryStore.clampMetric(incomingMetrics.credibility)
            : baseMetrics.credibility,
        deference:
          incomingMetrics.deference !== undefined
            ? MemoryStore.clampMetric(incomingMetrics.deference)
            : baseMetrics.deference,
      };
      const next = {
        status: data.status !== undefined ? String(data.status).trim() : existing.status,
        bondNote: data.bondNote !== undefined ? String(data.bondNote).trim() : existing.bondNote,
        recentChanges: Array.isArray(data.recentChanges)
          ? data.recentChanges.map((x) => String(x).trim()).filter(Boolean).slice(-12)
          : existing.recentChanges,
        metrics: nextMetrics,
        updatedAt: Date.now(),
      };
      const hasNonZeroMetric =
        nextMetrics.impression !== 0 || nextMetrics.credibility !== 0 || nextMetrics.deference !== 0;
      if (!next.status && !next.bondNote && next.recentChanges.length === 0 && !hasNonZeroMetric) {
        delete this.dynamicProfiles[key];
        return null;
      }
      this.dynamicProfiles[key] = next;
      return next;
    }

    adjustMetrics(charId, deltas = {}) {
      const key = String(charId || "").toLowerCase();
      if (!key || !deltas || typeof deltas !== "object") return null;
      const existing = this.getDynamicProfile(key);
      const cur = existing?.metrics || { impression: 0, credibility: 0, deference: 0 };
      const clampDelta = (d) => {
        const n = Number(d);
        if (!Number.isFinite(n)) return 0;
        return Math.max(-25, Math.min(25, Math.round(n)));
      };
      return this.setDynamicProfile(key, {
        metrics: {
          impression: cur.impression + clampDelta(deltas.impression),
          credibility: cur.credibility + clampDelta(deltas.credibility),
          deference: cur.deference + clampDelta(deltas.deference),
        },
      });
    }

    deleteDynamicProfile(charId) {
      delete this.dynamicProfiles[String(charId || "").toLowerCase()];
    }

    listDynamicProfiles() {
      return Object.entries(this.dynamicProfiles).map(([charId, dp]) => ({
        charId,
        ...dp,
      }));
    }

    // --- Scoped Summaries (`knownBy` isolation) ---
    addSummary({ knownBy, text, location = "", gameTime = "" }) {
      const clean = String(text || "").trim();
      if (!clean) return null;
      const scope = Array.from(
        new Set((knownBy || []).map((x) => String(x).toLowerCase()).filter(Boolean))
      );
      const entry = {
        id: `sum_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
        gameTime,
        location,
        knownBy: scope,
        text: clean,
      };
      this.summaries.push(entry);
      if (this.summaries.length > 200) {
        this.summaries = this.summaries.slice(-200);
      }
      return entry;
    }

    deleteSummary(id) {
      this.summaries = this.summaries.filter((s) => s.id !== id);
    }

    /**
     * Returns only summaries known by at least one active participant.
     * Prevents NPCs from knowing private conversations they were not present for.
     */
    getScopedSummaries(activeParticipantIds, limit = 10) {
      const activeSet = new Set(
        (activeParticipantIds || []).map((x) => String(x).toLowerCase()).filter(Boolean)
      );
      if (activeSet.size === 0) return [];
      const matching = this.summaries.filter(
        (s) => Array.isArray(s.knownBy) && s.knownBy.some((id) => activeSet.has(id))
      );
      return matching.slice(-limit);
    }

    // --- Recent Turns per Scope ---
    getRecentTurns(participantIds, limit = 10) {
      const key = makeScopeKey(participantIds);
      const list = this.recentByScope[key] || [];
      return list.slice(-limit);
    }

    appendTurn(participantIds, { role, speaker, text }) {
      const key = makeScopeKey(participantIds);
      if (!this.recentByScope[key]) this.recentByScope[key] = [];
      const normRole = role === "assistant" ? "assistant" : role === "system" ? "system" : "user";
      this.recentByScope[key].push({
        role: normRole,
        speaker:
          speaker || (normRole === "assistant" ? "NPC" : normRole === "system" ? "System" : "Player"),
        text: String(text || ""),
        createdAt: Date.now(),
      });
      if (this.recentByScope[key].length > 40) {
        this.recentByScope[key] = this.recentByScope[key].slice(-40);
      }
    }

    replaceLastAssistantTurn(participantIds, text) {
      const key = makeScopeKey(participantIds);
      const list = this.recentByScope[key];
      if (!list || !list.length) return false;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].role === "assistant") {
          list[i].text = String(text || "");
          list[i].createdAt = Date.now();
          return true;
        }
      }
      return false;
    }

    clearRecentTurns(participantIds) {
      const key = makeScopeKey(participantIds);
      delete this.recentByScope[key];
    }

    // --- Emergent NPC Cards ---
    getEmergentCard(charId) {
      return this.emergentCards[String(charId || "").toLowerCase()] || null;
    }

    setEmergentCard(charId, card) {
      const key = String(charId || "").toLowerCase();
      if (!key) return null;
      this.emergentCards[key] = { ...card, charId: key, updatedAt: Date.now() };
      return this.emergentCards[key];
    }

    // --- Serialization for Sidecar Snapshots ---
    serialize() {
      return {
        schemaVersion: 4,
        dynamicProfiles: JSON.parse(JSON.stringify(this.dynamicProfiles)),
        summaries: JSON.parse(JSON.stringify(this.summaries)),
        recentByScope: JSON.parse(JSON.stringify(this.recentByScope)),
        emergentCards: JSON.parse(JSON.stringify(this.emergentCards)),
        residents: this._residentStore
          ? this._residentStore.serialize()
          : this.residentsData
            ? JSON.parse(JSON.stringify(this.residentsData))
            : null,
        ledger: this._worldLedger
          ? this._worldLedger.serialize()
          : this.ledgerData
            ? JSON.parse(JSON.stringify(this.ledgerData))
            : null,
        worldSim: this._worldSim
          ? this._worldSim.serialize()
          : this.worldSimData
            ? JSON.parse(JSON.stringify(this.worldSimData))
            : null,
      };
    }

    deserialize(data) {
      this.reset();
      if (!data || typeof data !== "object") return;
      if (data.dynamicProfiles && typeof data.dynamicProfiles === "object") {
        this.dynamicProfiles = JSON.parse(JSON.stringify(data.dynamicProfiles));
      }
      if (Array.isArray(data.summaries)) {
        this.summaries = JSON.parse(JSON.stringify(data.summaries));
      }
      if (data.recentByScope && typeof data.recentByScope === "object") {
        this.recentByScope = JSON.parse(JSON.stringify(data.recentByScope));
      }
      if (data.emergentCards && typeof data.emergentCards === "object") {
        this.emergentCards = JSON.parse(JSON.stringify(data.emergentCards));
      }
      if (data.residents && typeof data.residents === "object") {
        this.residentsData = JSON.parse(JSON.stringify(data.residents));
        if (this._residentStore) {
          this._residentStore.deserialize(this.residentsData);
        }
      }
      if (data.ledger && typeof data.ledger === "object") {
        this.ledgerData = JSON.parse(JSON.stringify(data.ledger));
        if (this._worldLedger) {
          this._worldLedger.deserialize(this.ledgerData);
        }
      }
      if (data.worldSim && typeof data.worldSim === "object") {
        this.worldSimData = JSON.parse(JSON.stringify(data.worldSim));
        if (this._worldSim) {
          this._worldSim.deserialize(this.worldSimData);
        }
      }
    }
  }

  return { MemoryStore, makeScopeKey };
});
