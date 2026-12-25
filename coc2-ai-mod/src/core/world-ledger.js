(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.WorldLedger = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Safe, reversible CoC2 pc stat keys supported by Volatile StatOverlay (Track B)
  const SUPPORTED_STATS = ["physique", "finesse", "mind", "willpower", "libido", "corruption"];
  const STAT_MIN = -50;
  const STAT_MAX = 50;

  function makeId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function sanitizeStatMods(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const k of SUPPORTED_STATS) {
      if (raw[k] !== undefined && raw[k] !== null && raw[k] !== "") {
        const n = Number(raw[k]);
        if (Number.isFinite(n) && n !== 0) {
          out[k] = Math.max(STAT_MIN, Math.min(STAT_MAX, Math.round(n)));
        }
      }
    }
    return out;
  }

  function sanitizeVisibility(raw) {
    if (!raw || typeof raw !== "object") return { scope: "creator", values: [] };
    const scope = ["creator", "all", "party", "races", "chars"].includes(raw.scope)
      ? raw.scope
      : "creator";
    const values = Array.isArray(raw.values)
      ? raw.values.map((v) => String(v).trim()).filter(Boolean)
      : typeof raw.values === "string"
        ? raw.values
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
        : [];
    return { scope, values };
  }

  /**
   * WorldLedger (Phase C: Strong Track A + B data layer)
   *
   * Stores zero-contamination sidecar records:
   * - traits: Private internal player traits/buffs/debuffs (NOT shown to other NPCs)
   * - marks: Conditionally visible Marks/Imprints (visible only to matching races/party/chars)
   * - items: Narrative gifts/items (optional equipped statMods)
   * - quests: Dynamic AI Radiant Quests (independent from vanilla QuestManager)
   * - followers: Mod-level traveling companions (independent from vanilla PlayerParty)
   */
  class WorldLedger {
    constructor(initialState) {
      this._listeners = new Set();
      this.reset();
      if (initialState) this.deserialize(initialState);
    }

    onChange(fn) {
      if (typeof fn === "function") this._listeners.add(fn);
      return () => this._listeners.delete(fn);
    }

    _notify() {
      for (const fn of this._listeners) {
        try {
          fn(this);
        } catch {
          // ignore listener errors
        }
      }
    }

    reset() {
      this.traits = [];
      this.marks = [];
      this.items = [];
      this.quests = [];
      this.followers = [];
      this._notify();
    }

    // --- Traits (Private internal data + optional statMods + optional time/combat expiry) ---
    addTrait({
      name,
      description = "",
      sourceCharId = "",
      statMods = {},
      active = true,
      durationHours = 0,
      currentTimestamp = 0,
      expireOnCombatEnd = false,
    }) {
      const cleanName = String(name || "").trim();
      if (!cleanName) return null;
      const dur = Math.max(0, Number(durationHours || 0));
      const expiresAtTimestamp =
        dur > 0 ? Math.max(0, Number(currentTimestamp || 0)) + Math.round(dur * 60) : null;
      const existing = this.traits.find((t) => t.name.toLowerCase() === cleanName.toLowerCase());
      if (existing) {
        existing.description = String(description || existing.description).trim();
        existing.statMods = Object.keys(sanitizeStatMods(statMods)).length
          ? sanitizeStatMods(statMods)
          : existing.statMods;
        existing.active = Boolean(active);
        if (expiresAtTimestamp !== null) existing.expiresAtTimestamp = expiresAtTimestamp;
        if (expireOnCombatEnd) existing.expireOnCombatEnd = true;
        this._notify();
        return existing;
      }
      const entry = {
        id: makeId("tr"),
        name: cleanName,
        description: String(description || "").trim(),
        sourceCharId: String(sourceCharId || "").toLowerCase(),
        statMods: sanitizeStatMods(statMods),
        active: Boolean(active),
        expiresAtTimestamp,
        expireOnCombatEnd: Boolean(expireOnCombatEnd),
        createdAt: Date.now(),
      };
      this.traits.push(entry);
      this._notify();
      return entry;
    }

    removeTraitByName(name) {
      const key = String(name || "").trim().toLowerCase();
      if (!key) return false;
      const before = this.traits.length;
      this.traits = this.traits.filter((x) => x.name.toLowerCase() !== key && x.id !== name);
      if (this.traits.length !== before) this._notify();
      return this.traits.length !== before;
    }

    toggleTrait(id) {
      const t = this.traits.find((x) => x.id === id);
      if (!t) return null;
      t.active = !t.active;
      this._notify();
      return t;
    }

    removeTrait(id) {
      const before = this.traits.length;
      this.traits = this.traits.filter((x) => x.id !== id);
      if (this.traits.length !== before) this._notify();
      return this.traits.length !== before;
    }

    // --- Marks (Creator-only by default; conditionally visible to races/party/chars/all) ---
    addMark({
      name,
      description = "",
      sourceCharId = "",
      visibility = { scope: "creator", values: [] },
      statMods = {},
      active = true,
      durationHours = 0,
      currentTimestamp = 0,
      expireOnCombatEnd = false,
    }) {
      const cleanName = String(name || "").trim();
      if (!cleanName) return null;
      const dur = Math.max(0, Number(durationHours || 0));
      const expiresAtTimestamp =
        dur > 0 ? Math.max(0, Number(currentTimestamp || 0)) + Math.round(dur * 60) : null;
      const existing = this.marks.find((m) => m.name.toLowerCase() === cleanName.toLowerCase());
      if (existing) {
        existing.description = String(description || existing.description).trim();
        existing.visibility = sanitizeVisibility(visibility);
        existing.statMods = Object.keys(sanitizeStatMods(statMods)).length
          ? sanitizeStatMods(statMods)
          : existing.statMods;
        existing.active = Boolean(active);
        if (expiresAtTimestamp !== null) existing.expiresAtTimestamp = expiresAtTimestamp;
        if (expireOnCombatEnd) existing.expireOnCombatEnd = true;
        this._notify();
        return existing;
      }
      const entry = {
        id: makeId("mk"),
        name: cleanName,
        description: String(description || "").trim(),
        sourceCharId: String(sourceCharId || "").toLowerCase(),
        visibility: sanitizeVisibility(visibility),
        statMods: sanitizeStatMods(statMods),
        active: Boolean(active),
        expiresAtTimestamp,
        expireOnCombatEnd: Boolean(expireOnCombatEnd),
        createdAt: Date.now(),
      };
      this.marks.push(entry);
      this._notify();
      return entry;
    }

    removeMarkByName(name) {
      const key = String(name || "").trim().toLowerCase();
      if (!key) return false;
      const before = this.marks.length;
      this.marks = this.marks.filter((x) => x.name.toLowerCase() !== key && x.id !== name);
      if (this.marks.length !== before) this._notify();
      return this.marks.length !== before;
    }

    toggleMark(id) {
      const m = this.marks.find((x) => x.id === id);
      if (!m) return null;
      m.active = !m.active;
      this._notify();
      return m;
    }

    removeMark(id) {
      const before = this.marks.length;
      this.marks = this.marks.filter((x) => x.id !== id);
      if (this.marks.length !== before) this._notify();
      return this.marks.length !== before;
    }

    /**
     * Evaluates which active Marks/Imprints a specific NPC can perceive!
     * actor: { charId, displayName, race? }
     */
    getVisibleMarksForActor(actor, { profile = null, partyIds = [] } = {}) {
      const cid = String(actor?.charId || "").toLowerCase();
      const raceText = String(actor?.race || profile?.base?.race || "").toLowerCase();
      const partySet = new Set(
        [...(partyIds || []), ...this.followers.map((f) => f.charId)].map((x) =>
          String(x).toLowerCase()
        )
      );

      return this.marks.filter((m) => {
        if (!m.active) return false;
        const vis = m.visibility || { scope: "creator", values: [] };
        if (m.sourceCharId && m.sourceCharId === cid) return true; // creator always recognizes their own mark
        if (vis.scope === "creator") return false;
        if (vis.scope === "all") return true;
        if (vis.scope === "party") return partySet.has(cid);
        if (vis.scope === "chars") {
          return (vis.values || []).some((v) => v.toLowerCase() === cid);
        }
        if (vis.scope === "races") {
          if (!raceText) return false;
          return (vis.values || []).some((v) => raceText.includes(v.toLowerCase()));
        }
        return false;
      });
    }

    // --- Narrative Items / Gifts (equip OR consume to trigger a timed buff) ---
    addItem({
      name,
      description = "",
      giverCharId = "",
      equipped = false,
      consumable = false,
      useDurationHours = 12,
      statMods = {},
      quantity = 1,
    }) {
      const cleanName = String(name || "").trim();
      if (!cleanName) return null;
      const existing = this.items.find((i) => i.name.toLowerCase() === cleanName.toLowerCase());
      if (existing) {
        existing.quantity = Math.max(1, (existing.quantity || 1) + Math.max(1, Number(quantity || 1)));
        if (description) existing.description = String(description).trim();
        this._notify();
        return existing;
      }
      const entry = {
        id: makeId("it"),
        name: cleanName,
        description: String(description || "").trim(),
        giverCharId: String(giverCharId || "").toLowerCase(),
        equipped: Boolean(equipped),
        consumable: Boolean(consumable),
        useDurationHours: Math.max(1, Number(useDurationHours || 12)),
        statMods: sanitizeStatMods(statMods),
        quantity: Math.max(1, Number(quantity || 1)),
        createdAt: Date.now(),
      };
      this.items.push(entry);
      this._notify();
      return entry;
    }

    useItem(id, currentTimestamp = 0) {
      const it = this.items.find((x) => x.id === id);
      if (!it) return null;
      let grantedTrait = null;
      if (it.statMods && Object.keys(it.statMods).length > 0) {
        grantedTrait = this.addTrait({
          name: `${it.name} (Effect)`,
          description: it.description || `Temporary effect from using ${it.name}.`,
          sourceCharId: it.giverCharId,
          statMods: it.statMods,
          durationHours: it.useDurationHours || 12,
          currentTimestamp,
        });
      }
      if ((it.quantity || 1) > 1) {
        it.quantity -= 1;
      } else {
        this.items = this.items.filter((x) => x.id !== id);
      }
      this._notify();
      return { used: it.name, grantedTrait };
    }

    removeItemByName(name) {
      const key = String(name || "").trim().toLowerCase();
      if (!key) return false;
      const before = this.items.length;
      this.items = this.items.filter((x) => x.name.toLowerCase() !== key && x.id !== name);
      if (this.items.length !== before) this._notify();
      return this.items.length !== before;
    }

    /**
     * Automatically expires time-limited or combat-limited Traits & Marks.
     * Returns array of expired entry names (empty if none expired).
     */
    pruneExpired({ currentTimestamp = null, combatEnded = false } = {}) {
      const expiredNames = [];
      const ts = currentTimestamp !== null && currentTimestamp !== undefined ? Number(currentTimestamp) : null;

      const keep = (entry) => {
        if (combatEnded && entry.expireOnCombatEnd) {
          expiredNames.push(entry.name);
          return false;
        }
        if (ts !== null && entry.expiresAtTimestamp !== null && entry.expiresAtTimestamp !== undefined && ts >= entry.expiresAtTimestamp) {
          expiredNames.push(entry.name);
          return false;
        }
        return true;
      };

      this.traits = this.traits.filter(keep);
      this.marks = this.marks.filter(keep);

      if (expiredNames.length > 0) this._notify();
      return expiredNames;
    }

    toggleEquipItem(id) {
      const it = this.items.find((x) => x.id === id);
      if (!it) return null;
      it.equipped = !it.equipped;
      this._notify();
      return it;
    }

    removeItem(id) {
      const before = this.items.length;
      this.items = this.items.filter((x) => x.id !== id);
      if (this.items.length !== before) this._notify();
      return this.items.length !== before;
    }

    // --- Dynamic AI Quests ---
    addQuest({ title, description = "", giverCharId = "", locationHint = "", rewardNote = "" }) {
      const cleanTitle = String(title || "").trim();
      if (!cleanTitle) return null;
      const existing = this.quests.find((q) => q.title.toLowerCase() === cleanTitle.toLowerCase());
      if (existing) {
        if (description) existing.description = String(description).trim();
        existing.updatedAt = Date.now();
        this._notify();
        return existing;
      }
      const entry = {
        id: makeId("qst"),
        title: cleanTitle,
        description: String(description || "").trim(),
        giverCharId: String(giverCharId || "").toLowerCase(),
        locationHint: String(locationHint || "").trim(),
        rewardNote: String(rewardNote || "").trim(),
        status: "active", // "active" | "completed" | "failed"
        progressNotes: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.quests.push(entry);
      this._notify();
      return entry;
    }

    updateQuestStatus(idOrTitle, status, progressNote = "") {
      const key = String(idOrTitle || "").toLowerCase();
      const q = this.quests.find((x) => x.id === idOrTitle || x.title.toLowerCase() === key);
      if (!q) return null;
      if (["active", "completed", "failed"].includes(status)) q.status = status;
      if (progressNote && String(progressNote).trim()) {
        q.progressNotes.push(String(progressNote).trim());
      }
      q.updatedAt = Date.now();
      this._notify();
      return q;
    }

    removeQuest(id) {
      const before = this.quests.length;
      this.quests = this.quests.filter((x) => x.id !== id);
      if (this.quests.length !== before) this._notify();
      return this.quests.length !== before;
    }

    getActiveQuests() {
      return this.quests.filter((q) => q.status === "active");
    }

    // --- Mod Followers (separate from vanilla PlayerParty) ---
    addFollower({ charId, displayName, notes = "" }) {
      const cid = String(charId || "").toLowerCase();
      if (!cid) return null;
      const existing = this.followers.find((f) => f.charId === cid);
      if (existing) return existing;
      const entry = {
        charId: cid,
        displayName: String(displayName || cid).trim(),
        notes: String(notes || "").trim(),
        joinedAt: Date.now(),
      };
      this.followers.push(entry);
      this._notify();
      return entry;
    }

    removeFollower(charId) {
      const cid = String(charId || "").toLowerCase();
      const before = this.followers.length;
      this.followers = this.followers.filter((f) => f.charId !== cid);
      if (this.followers.length !== before) this._notify();
      return this.followers.length !== before;
    }

    // --- Track B Volatile Runtime Stat Totals ---
    computeTotalStatMods() {
      const totals = {};
      for (const k of SUPPORTED_STATS) totals[k] = 0;

      const addMods = (mods) => {
        if (!mods || typeof mods !== "object") return;
        for (const k of SUPPORTED_STATS) {
          if (typeof mods[k] === "number" && Number.isFinite(mods[k])) {
            totals[k] += mods[k];
          }
        }
      };

      for (const t of this.traits) if (t.active) addMods(t.statMods);
      for (const m of this.marks) if (m.active) addMods(m.statMods);
      for (const it of this.items) if (it.equipped) addMods(it.statMods);

      const clamped = {};
      for (const k of SUPPORTED_STATS) {
        if (totals[k] !== 0) {
          clamped[k] = Math.max(STAT_MIN, Math.min(STAT_MAX, Math.round(totals[k])));
        }
      }
      return clamped;
    }

    // --- Serialization ---
    serialize() {
      return {
        schemaVersion: 1,
        traits: JSON.parse(JSON.stringify(this.traits)),
        marks: JSON.parse(JSON.stringify(this.marks)),
        items: JSON.parse(JSON.stringify(this.items)),
        quests: JSON.parse(JSON.stringify(this.quests)),
        followers: JSON.parse(JSON.stringify(this.followers)),
      };
    }

    deserialize(data) {
      this.traits = [];
      this.marks = [];
      this.items = [];
      this.quests = [];
      this.followers = [];
      if (data && typeof data === "object") {
        if (Array.isArray(data.traits)) this.traits = JSON.parse(JSON.stringify(data.traits));
        if (Array.isArray(data.marks)) this.marks = JSON.parse(JSON.stringify(data.marks));
        if (Array.isArray(data.items)) this.items = JSON.parse(JSON.stringify(data.items));
        if (Array.isArray(data.quests)) this.quests = JSON.parse(JSON.stringify(data.quests));
        if (Array.isArray(data.followers)) this.followers = JSON.parse(JSON.stringify(data.followers));
      }
      this._notify();
    }
  }

  return { WorldLedger, SUPPORTED_STATS, sanitizeStatMods, sanitizeVisibility };
});
