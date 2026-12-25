(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./underfort-map.js"),
      require("./resident-store.js")
    );
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.WorldSim = factory(
      root.Coc2AI.UnderfortMap,
      root.Coc2AI.ResidentStore
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (UnderfortMap, ResidentStoreMod) {
  "use strict";

  const AUTHORITY_META = ResidentStoreMod?.AUTHORITY_META || {
    strict_captive: { level: 0, status: "captive", canRoam: false, conspiracyPower: 0 },
    lax_captive: { level: 1, status: "captive", canRoam: false, conspiracyPower: 1.0 },
    free_resident: { level: 2, status: "resident", canRoam: true, conspiracyPower: 2.5 },
    trusted_aide: { level: 3, status: "resident", canRoam: true, conspiracyPower: 4.0 },
  };

  const CORRUPTION_CHECKPOINTS = [0, 25, 50, 75, 100];

  const CORRUPTION_STAGES = [
    {
      stage: 0,
      min: 0,
      max: 24,
      key: "unblemished",
      label: "Unblemished",
      koLabel: "정상",
      rumorHint: "",
      promptDirective: "",
    },
    {
      stage: 1,
      min: 25,
      max: 49,
      key: "tempted",
      label: "Tempted / Wavering",
      koLabel: "흔들림",
      rumorHint: "seems unusually distracted after hushed talks with certain demonic guests.",
      promptDirective:
        "You have been subtly tempted by demonic whispers in Wayfort. You are still loyal to the Champion, yet harbor secret curiosity and hesitation—occasionally defending or excusing the demonic residents' freedom.",
    },
    {
      stage: 2,
      min: 50,
      max: 74,
      key: "compromised",
      label: "Compromised / Secret Collaborator",
      koLabel: "침식 (비밀 협력)",
      rumorHint: "has been seen slipping notes or lingering late near the demonic residents' quarters.",
      promptDirective:
        "You are secretly compromised by the demonic conspiracy in Wayfort. Outwardly you act composed, but you quietly aid the scheming demons, downplay suspicions, and subtly nudge the Champion toward granting them more trust and latitude. You remain your original species—do NOT transform into a demon.",
    },
    {
      stage: 3,
      min: 75,
      max: 99,
      key: "enthralled",
      label: "Enthralled / Near-Subjugation",
      koLabel: "굴종 직전",
      rumorHint: "speaks with eerie devotion about the demonic residents and tries to draw others into their circle.",
      promptDirective:
        "You are deeply enthralled and nearly subservient to the scheming demons of Wayfort. You actively help persuade other Wayfort residents into their fold and smoothly urge the Champion to yield authority or indulge the demons' desires. You remain your original species—never transform into a demon.",
    },
    {
      stage: 4,
      min: 100,
      max: 100,
      key: "subjugated",
      label: "Corrupted / Subjugated",
      koLabel: "완전 타락 (악마에게 굴종)",
      rumorHint: "openly defers to the demonic cabal behind closed doors and watches the Champion with velvet-gloved possessiveness.",
      promptDirective:
        "You are completely corrupted in mind and allegiance, fully subservient to Wayfort's demonic cabal. While remaining your original species (NEVER turning into a demon), you serve the demons' plot above all and actively work with them to seduce, corner, or pressure the Champion into yielding to their rule.",
    },
  ];

  const DEMON_RACE_REGEX =
    /\b(demon|demonic|imp|succubus|incubus|fiend|infernal|cambion|hellhound)\b/i;

  function makePairKey(idA, idB) {
    const a = String(idA || "").trim().toLowerCase();
    const b = String(idB || "").trim().toLowerCase();
    if (!a || !b || a === b) return "";
    return a < b ? `${a}::${b}` : `${b}::${a}`;
  }

  function makeEventId(prefix = "ev") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function clamp(n, min, max) {
    const v = Number(n);
    if (!Number.isFinite(v)) return min;
    return Math.max(min, Math.min(max, v));
  }

  function formatTimeCompact(minutes) {
    const total = Math.max(0, Math.floor(Number(minutes || 0)));
    const day = Math.floor(total / 1440) + 1;
    const rem = total % 1440;
    const hh = String(Math.floor(rem / 60)).padStart(2, "0");
    const mm = String(rem % 60).padStart(2, "0");
    return `Day ${day}, ${hh}:${mm}`;
  }

  function isWayfortRoomId(roomId) {
    const r = String(roomId || "").toUpperCase();
    return r.startsWith("WAYFORT_") || r.startsWith("UF_");
  }

  function inferAreaKey(roomId, explicitArea = "") {
    if (explicitArea) return String(explicitArea).toUpperCase();
    const id = String(roomId || "").toUpperCase();
    if (id.startsWith("WAYFORT_") || id.startsWith("UF_")) return "WAYFORT";
    const idx = id.indexOf("_");
    if (idx > 0) return id.slice(0, idx);
    return "WORLD";
  }

  function getCorruptionStageInfo(value) {
    const v = clamp(Math.round(Number(value || 0)), 0, 100);
    for (let i = CORRUPTION_STAGES.length - 1; i >= 0; i--) {
      if (v >= CORRUPTION_STAGES[i].min) return CORRUPTION_STAGES[i];
    }
    return CORRUPTION_STAGES[0];
  }

  function highestCheckpointFor(value) {
    const v = clamp(Math.round(Number(value || 0)), 0, 100);
    let cp = 0;
    for (const c of CORRUPTION_CHECKPOINTS) {
      if (v >= c) cp = c;
    }
    return cp;
  }

  function describePairStatus(affinity, dominantId = "") {
    const a = Number(affinity || 0);
    if (dominantId) {
      if (a >= 35) return "Devoted / Enthralled";
      if (a <= -25) return "Coerced / Reluctantly Subservient";
      return "Subservient / Swayed";
    }
    if (a >= 70) return "Intimate Confidants";
    if (a >= 40) return "Close Allies";
    if (a >= 15) return "Friendly";
    if (a > -15) return "Acquaintances";
    if (a > -45) return "Wary / Tense";
    return "Hostile Rivals";
  }

  /**
   * Determines whether a character is of Demon race/kind (eligible for `corruptor` tag).
   * Strictly checks profile race, live CoC2 Creature.isDemon(), resident enemyClass/displayName, or emergentCard.
   */
  function isDemonCharacter(charId, { profile = null, runtimeChar = null, resident = null, emergentCard = null } = {}) {
    if (runtimeChar) {
      if (runtimeChar.methods && runtimeChar.methods.isDemon === true) return true;
      if (typeof runtimeChar.isDemon === "function") {
        try {
          if (runtimeChar.isDemon()) return true;
        } catch {
          // ignore
        }
      }
      const rRace = String(runtimeChar.race || runtimeChar.species || "");
      if (DEMON_RACE_REGEX.test(rRace)) return true;
    }
    if (profile && profile.base) {
      const pRace = String(profile.base.race || "");
      if (DEMON_RACE_REGEX.test(pRace)) return true;
    }
    if (emergentCard && DEMON_RACE_REGEX.test(String(emergentCard.race || ""))) {
      return true;
    }
    if (resident) {
      const probe = `${resident.enemyClass || ""} ${resident.displayName || ""} ${resident.appearanceSnapshot || ""}`;
      if (DEMON_RACE_REGEX.test(probe)) return true;
    }
    return false;
  }

  /**
   * Deterministic seeded PRNG helper (Mulberry32) so tests can be reproducible
   * while live gameplay gets organic variety.
   */
  function createRng(seed) {
    let s = (Number(seed) || 1) >>> 0;
    return function next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Builds a unified room adjacency graph combining:
   * - Vanilla CoC2 rooms (`RoomManager.rooms`) across ALL towns/regions
   * - Virtual 17-room Wayfort Underfort (`UnderfortMap`)
   * - Seamless bidirectional staircase bridge: `WAYFORT_R8` <-> `UF_R8`
   */
  function buildUnifiedSpatialGraph(vanillaRooms = null) {
    const nodes = {};

    const ensureNode = (id, name = "", areaKey = "") => {
      if (!id) return null;
      if (!nodes[id]) {
        nodes[id] = {
          id,
          name: name || id,
          areaKey: inferAreaKey(id, areaKey),
          isWayfort: isWayfortRoomId(id),
          neighbors: new Set(),
        };
      } else if (name && nodes[id].name === id) {
        nodes[id].name = name;
      }
      return nodes[id];
    };

    const link = (a, b) => {
      if (!a || !b || a === b) return;
      if (!nodes[a] || !nodes[b]) return;
      nodes[a].neighbors.add(b);
      nodes[b].neighbors.add(a);
    };

    // 1. Add vanilla rooms from RoomManager.rooms
    if (vanillaRooms && typeof vanillaRooms === "object") {
      for (const [id, r] of Object.entries(vanillaRooms)) {
        if (!r || typeof r !== "object") continue;
        const cleanName = String(r.name || id).replace(/<[^>]*>/g, "").trim() || id;
        ensureNode(id, cleanName, r.area || "");
      }
      for (const [id, r] of Object.entries(vanillaRooms)) {
        if (!r || typeof r !== "object") continue;
        const exits = [
          r.northExit,
          r.southExit,
          r.eastExit,
          r.westExit,
          ...(r.exits && typeof r.exits === "object" ? Object.values(r.exits) : []),
        ];
        for (const target of exits) {
          if (typeof target === "string" && target && nodes[target]) {
            link(id, target);
          }
        }
      }
    }

    // 2. Add 17 Underfort virtual rooms
    if (UnderfortMap && typeof UnderfortMap.listRooms === "function") {
      const ufRooms = UnderfortMap.listRooms();
      for (const r of ufRooms) {
        ensureNode(r.id, `Underfort: ${r.name}`, "WAYFORT");
      }
      for (const r of ufRooms) {
        for (const target of Object.values(r.exits || {})) {
          if (nodes[target]) link(r.id, target);
        }
      }
    }

    // 3. Bridge WAYFORT_R8 (Armory & Vault) <-> UF_R8 (Underfort Entrance & Holding Cells)
    if (!nodes.WAYFORT_R8) {
      ensureNode("WAYFORT_R8", "Wayfort Armory & Vault", "WAYFORT");
    }
    if (nodes.UF_R8) {
      link("WAYFORT_R8", "UF_R8");
    }

    // Freeze neighbor sets to arrays for fast BFS
    const graph = {};
    for (const [id, n] of Object.entries(nodes)) {
      graph[id] = {
        id: n.id,
        name: n.name,
        areaKey: n.areaKey,
        isWayfort: n.isWayfort,
        neighbors: Array.from(n.neighbors),
      };
    }
    return graph;
  }

  /**
   * BFS up to `maxHops` (default 3) from `startRoomId`.
   * Returns `{ [roomId]: { distance, room } }`.
   */
  function getNearbyRooms(graph, startRoomId, maxHops = 3) {
    const out = {};
    if (!graph || !startRoomId || !graph[startRoomId]) return out;
    const limit = Math.max(0, Math.min(6, Number(maxHops || 0)));
    const queue = [{ id: startRoomId, dist: 0 }];
    out[startRoomId] = { distance: 0, room: graph[startRoomId] };

    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (cur.dist >= limit) continue;
      const node = graph[cur.id];
      if (!node || !Array.isArray(node.neighbors)) continue;
      for (const nextId of node.neighbors) {
        if (out[nextId] !== undefined || !graph[nextId]) continue;
        const nextDist = cur.dist + 1;
        out[nextId] = { distance: nextDist, room: graph[nextId] };
        queue.push({ id: nextId, dist: nextDist });
      }
    }
    return out;
  }

  /**
   * Phase E — Autonomous World Simulation Engine.
   *
   * Zero-token pure JS tick engine tracking:
   * 1. Observed NPC locations across ALL CoC2 towns (2-3 tile proximity awareness everywhere)
   * 2. Autonomous room-to-room roaming ONLY within Wayfort (surface + Underfort unified)
   * 3. Autonomous NPC-to-NPC relationship evolution (all towns + Wayfort)
   * 4. Explicit Demon-only `corruptor` tags + 4-tier autonomy conspiracy trigger
   * 5. 5-stage (0..100) NPC corruption with permanent checkpoints (25/50/75/100),
   *    Stage 3+ domino spread, original-species preservation, and Wayfort subversion climax
   * 6. Queued off-screen `unseenEvents` for on-demand 3rd-person Echo Vignette rendering
   */
  class WorldSim {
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
      this.lastTickTimestamp = null;
      this.tickCount = 0;
      this.corruptorTags = {}; // charId -> true (demons only!)
      this.npcAuthorities = {}; // charId -> "strict_captive" | "lax_captive" | "free_resident" | "trusted_aide" (for Wayfort surface NPCs)
      this.npcLocations = {}; // charId -> { charId, displayName, roomId, homeRoomId, roomName, areaKey, isWayfort, observedAtTs }
      this.npcRelations = {}; // "a::b" -> { a, b, affinity, status, dominantId, history[], lastUpdatedTs }
      this.npcCorruption = {}; // charId -> { charId, displayName, value, checkpoint, stage, masterCharId, notes[], lastUpdatedTs }
      this.conspiracy = {
        active: false,
        schemeHours: 0,
        subversionProgress: 0, // 0..100
        activeCorruptorIds: [],
        totalAutonomyPower: 0,
        takeoverReady: false,
        takeoverDismissedAtTs: null,
        outcome: "none", // "none" | "pending" | "resisted" | "compromised" | "submitted"
      };
      this.unseenEvents = []; // newest at end, capped at 80
      this._notify();
    }

    // --- 1. Demon-Only Corruptor Tag Management ---
    isCorruptor(charId) {
      return Boolean(this.corruptorTags[String(charId || "").toLowerCase()]);
    }

    listCorruptorIds() {
      return Object.keys(this.corruptorTags).filter((k) => this.corruptorTags[k]);
    }

    setCorruptorTag(charId, enabled, actorInfo = {}) {
      const id = String(charId || "").trim().toLowerCase();
      if (!id) return { ok: false, error: "Missing charId." };
      if (!enabled) {
        delete this.corruptorTags[id];
        this._notify();
        return { ok: true, charId: id, tagged: false };
      }
      if (!isDemonCharacter(id, actorInfo)) {
        return {
          ok: false,
          error: "Only demon-race characters can be tagged as Corruption Spreaders.",
        };
      }
      this.corruptorTags[id] = true;
      this._notify();
      return { ok: true, charId: id, tagged: true };
    }

    // --- 1b. Unified 4-Tier Authority (Underfort ResidentStore + Wayfort Surface NPCs) ---
    getNpcAuthority(charId, { residentStore = null } = {}) {
      const id = String(charId || "").trim().toLowerCase();
      if (!id) return "free_resident";
      const rec = residentStore ? residentStore.getByCharId(id) : null;
      if (rec) {
        return rec.authority || (rec.status === "captive" ? "strict_captive" : "free_resident");
      }
      return this.npcAuthorities[id] || "free_resident";
    }

    setNpcAuthority(charId, authority, { residentStore = null } = {}) {
      const id = String(charId || "").trim().toLowerCase();
      const norm = String(authority || "").trim().toLowerCase();
      if (!id || !AUTHORITY_META[norm]) return { ok: false, error: "Invalid charId or authority." };
      this.npcAuthorities[id] = norm;
      const rec = residentStore ? residentStore.getByCharId(id) : null;
      if (rec && typeof residentStore.setAuthority === "function") {
        residentStore.setAuthority(rec.residentId, norm);
      }
      this._notify();
      return { ok: true, charId: id, authority: norm };
    }

    // --- 2. Observed NPC Location Registry (All Towns + Wayfort) ---
    observeNpcLocation({
      charId,
      displayName = "",
      roomId,
      roomName = "",
      areaKey = "",
      timestamp = 0,
    }) {
      const id = String(charId || "").trim().toLowerCase();
      const room = String(roomId || "").trim();
      if (!id || !room) return null;
      const existing = this.npcLocations[id];
      const isWf = isWayfortRoomId(room);
      const next = {
        charId: id,
        displayName: String(displayName || existing?.displayName || id).trim(),
        roomId: room,
        homeRoomId: existing?.homeRoomId || room,
        roomName: String(roomName || existing?.roomName || room).trim(),
        areaKey: inferAreaKey(room, areaKey),
        isWayfort: isWf,
        observedAtTs: Number(timestamp || existing?.observedAtTs || 0),
      };
      // If a Wayfort NPC had already roamed somewhere else in Wayfort recently and we only passively re-observed
      // their vanilla room, keep homeRoomId as vanilla room and update observed position.
      this.npcLocations[id] = next;
      return next;
    }

    /**
     * Collects all known actors positioned on the graph (merging Underfort ResidentStore + observed vanilla NPCs).
     */
    getAllPositionedActors({ residentStore = null, graph = null } = {}) {
      const map = {};

      // Observed vanilla NPCs (Wayfort surface + Hawkethorne + Frosthound + all towns)
      for (const loc of Object.values(this.npcLocations)) {
        if (!loc || !loc.charId || !loc.roomId) continue;
        const wf = isWayfortRoomId(loc.roomId);
        const auth = wf ? this.npcAuthorities[loc.charId] || "free_resident" : "free_resident";
        const authMeta = AUTHORITY_META[auth] || AUTHORITY_META.free_resident;
        map[loc.charId] = {
          charId: loc.charId,
          displayName: loc.displayName || loc.charId,
          roomId: loc.roomId,
          homeRoomId: loc.homeRoomId || loc.roomId,
          roomName: (graph && graph[loc.roomId]?.name) || loc.roomName || loc.roomId,
          areaKey: (graph && graph[loc.roomId]?.areaKey) || loc.areaKey || inferAreaKey(loc.roomId),
          isWayfort: wf,
          isResident: false,
          authority: auth,
          canRoam: wf && Boolean(authMeta.canRoam),
        };
      }

      // Underfort ResidentStore (takes precedence for current Wayfort/Underfort position & authority)
      if (residentStore && typeof residentStore.listAll === "function") {
        for (const rec of residentStore.listAll()) {
          const auth = rec.authority || (rec.status === "captive" ? "strict_captive" : "free_resident");
          const meta = AUTHORITY_META[auth] || AUTHORITY_META.free_resident;
          const curRoom = meta.canRoam ? rec.roamRoomId || rec.roomId : rec.assignedRoomId || rec.roomId;
          map[rec.charId] = {
            charId: rec.charId,
            displayName: rec.displayName || rec.charId,
            roomId: curRoom,
            homeRoomId: rec.assignedRoomId || rec.roomId,
            roomName: (graph && graph[curRoom]?.name) || curRoom,
            areaKey: "WAYFORT",
            isWayfort: true,
            isResident: true,
            resident: rec,
            authority: auth,
            canRoam: Boolean(meta.canRoam),
          };
        }
      }

      return map;
    }

    /**
     * Computes 0-hop (`here`) and 1..maxHops (`nearby`) NPCs from `currentRoomId`.
     */
    getProximityContext(graph, currentRoomId, { residentStore = null, maxHops = 3 } = {}) {
      const roomKey = String(currentRoomId || "");
      const nearbyRooms = getNearbyRooms(graph, roomKey, maxHops);
      const actors = this.getAllPositionedActors({ residentStore, graph });

      const here = [];
      const nearby = [];

      for (const actor of Object.values(actors)) {
        const hit = nearbyRooms[actor.roomId];
        if (!hit) continue;
        const entry = {
          ...actor,
          distance: hit.distance,
          roomName: hit.room?.name || actor.roomName || actor.roomId,
        };
        if (hit.distance === 0) here.push(entry);
        else nearby.push(entry);
      }

      nearby.sort((a, b) => a.distance - b.distance || a.displayName.localeCompare(b.displayName));
      here.sort((a, b) => a.displayName.localeCompare(b.displayName));

      return {
        currentRoomId: roomKey,
        currentRoomName: graph?.[roomKey]?.name || roomKey,
        here,
        nearby,
        nearbyRoomIds: Object.keys(nearbyRooms),
      };
    }

    // --- 3. Autonomous NPC-to-NPC Relationship Network ---
    getRelation(idA, idB) {
      const key = makePairKey(idA, idB);
      return key ? this.npcRelations[key] || null : null;
    }

    getRelationsForNpc(charId) {
      const id = String(charId || "").toLowerCase();
      if (!id) return [];
      return Object.values(this.npcRelations)
        .filter((r) => r.a === id || r.b === id)
        .map((r) => ({
          ...r,
          otherId: r.a === id ? r.b : r.a,
        }))
        .sort((x, y) => Math.abs(y.affinity) - Math.abs(x.affinity));
    }

    listAllRelations() {
      return Object.values(this.npcRelations).sort(
        (x, y) => (y.lastUpdatedTs || 0) - (x.lastUpdatedTs || 0)
      );
    }

    updateRelation(idA, idB, { delta = 0, note = "", dominantId = undefined, timestamp = 0 } = {}) {
      const key = makePairKey(idA, idB);
      if (!key) return null;
      const [a, b] = key.split("::");
      const existing = this.npcRelations[key] || {
        a,
        b,
        affinity: 0,
        status: "Acquaintances",
        dominantId: "",
        history: [],
        lastUpdatedTs: 0,
      };
      const nextAff = clamp(Math.round(existing.affinity + Number(delta || 0)), -100, 100);
      const nextDom =
        dominantId !== undefined ? String(dominantId || "").toLowerCase() : existing.dominantId;
      const nextHistory = [...(existing.history || [])];
      if (note && String(note).trim()) {
        nextHistory.push(String(note).trim());
      }
      const rec = {
        a,
        b,
        affinity: nextAff,
        status: describePairStatus(nextAff, nextDom),
        dominantId: nextDom,
        history: nextHistory.slice(-6),
        lastUpdatedTs: Number(timestamp || existing.lastUpdatedTs || 0),
      };
      this.npcRelations[key] = rec;
      return rec;
    }

    // --- 4. NPC Corruption (0..100, 5 Stages, Permanent Checkpoints 25/50/75/100) ---
    getCorruption(charId) {
      const id = String(charId || "").toLowerCase();
      return this.npcCorruption[id] || null;
    }

    listCorruptedNpcs() {
      return Object.values(this.npcCorruption).sort((a, b) => b.value - a.value);
    }

    /**
     * Adjusts an NPC's corruption.
     * - Increases unlock permanent checkpoints at 25 / 50 / 75 / 100.
     * - Decreases (purification/isolation) cannot drop below the unlocked checkpoint unless `bypassCheckpoint: true` (GM mode).
     */
    adjustCorruption(
      charId,
      delta,
      {
        displayName = "",
        masterCharId = "",
        note = "",
        timestamp = 0,
        bypassCheckpoint = false,
      } = {}
    ) {
      const id = String(charId || "").trim().toLowerCase();
      if (!id) return null;
      const existing = this.npcCorruption[id] || {
        charId: id,
        displayName: String(displayName || id).trim(),
        value: 0,
        checkpoint: 0,
        stage: 0,
        masterCharId: "",
        notes: [],
        lastUpdatedTs: 0,
      };

      const prevValue = existing.value;
      const prevStage = existing.stage;
      const rawNext = clamp(Math.round(prevValue + Number(delta || 0)), 0, 100);
      const finalValue = bypassCheckpoint
        ? rawNext
        : Math.max(existing.checkpoint, rawNext);

      const nextCheckpoint = bypassCheckpoint
        ? highestCheckpointFor(finalValue)
        : Math.max(existing.checkpoint, highestCheckpointFor(finalValue));

      const stageInfo = getCorruptionStageInfo(finalValue);
      const nextNotes = [...(existing.notes || [])];
      if (note && String(note).trim()) {
        nextNotes.push(String(note).trim());
      }

      const rec = {
        charId: id,
        displayName: String(displayName || existing.displayName || id).trim(),
        value: finalValue,
        checkpoint: nextCheckpoint,
        stage: stageInfo.stage,
        masterCharId: masterCharId ? String(masterCharId).toLowerCase() : existing.masterCharId,
        notes: nextNotes.slice(-8),
        lastUpdatedTs: Number(timestamp || existing.lastUpdatedTs || 0),
      };
      this.npcCorruption[id] = rec;
      this._notify();
      return {
        record: rec,
        prevValue,
        prevStage,
        stageCrossed: rec.stage > prevStage ? rec.stage : 0,
        checkpointFloorHit: !bypassCheckpoint && Number(delta || 0) < 0 && rawNext < existing.checkpoint,
      };
    }

    setCorruptionDirect(charId, value, { displayName = "", masterCharId = "" } = {}) {
      const id = String(charId || "").trim().toLowerCase();
      if (!id) return null;
      const cur = this.getCorruption(id);
      const delta = clamp(Math.round(Number(value || 0)), 0, 100) - (cur ? cur.value : 0);
      return this.adjustCorruption(id, delta, {
        displayName: displayName || cur?.displayName || id,
        masterCharId: masterCharId || cur?.masterCharId || "",
        bypassCheckpoint: true,
      });
    }

    // --- 5. Conspiracy Evaluation ---
    evaluateConspiracyStatus({
      residentStore = null,
      graph = null,
      profiles = {},
      chars = {},
      emergentCards = {},
      settings = {},
    } = {}) {
      const minCorruptors = Math.max(1, Number(settings.minCorruptors ?? 2));
      const actors = this.getAllPositionedActors({ residentStore, graph });

      const activeCorruptors = [];
      let totalPower = 0;

      for (const actor of Object.values(actors)) {
        if (!actor.isWayfort) continue;
        if (!this.isCorruptor(actor.charId)) continue;
        const demonOk = isDemonCharacter(actor.charId, {
          profile: profiles[actor.charId] || null,
          runtimeChar: chars[actor.charId] || null,
          resident: actor.resident || null,
          emergentCard: emergentCards[actor.charId] || null,
        });
        if (!demonOk) continue;

        const meta = AUTHORITY_META[actor.authority] || AUTHORITY_META.free_resident;
        if (meta.conspiracyPower <= 0) continue; // strict_captive cannot conspire!

        activeCorruptors.push({ ...actor, power: meta.conspiracyPower });
        totalPower += meta.conspiracyPower;
      }

      const active = activeCorruptors.length >= minCorruptors && totalPower >= 2.0;

      // Compute Subversion Progress (0..100) from corrupted non-demon Wayfort targets
      const wayfortTargets = Object.values(actors).filter(
        (a) =>
          a.isWayfort &&
          !this.isCorruptor(a.charId) &&
          !isDemonCharacter(a.charId, {
            profile: profiles[a.charId] || null,
            runtimeChar: chars[a.charId] || null,
            resident: a.resident || null,
            emergentCard: emergentCards[a.charId] || null,
          })
      );

      let corruptionScore = 0;
      let subjugatedCount = 0;
      let enthralledCount = 0;
      for (const c of Object.values(this.npcCorruption)) {
        if (c.stage >= 4) {
          subjugatedCount++;
          corruptionScore += 35;
        } else if (c.stage >= 3) {
          enthralledCount++;
          corruptionScore += 24;
        } else if (c.stage >= 2) {
          corruptionScore += 12;
        } else if (c.stage >= 1) {
          corruptionScore += 4;
        }
      }

      const powerBonus = active ? Math.min(20, Math.round(totalPower * 2.5)) : 0;
      const timeBonus = active ? Math.min(15, Math.floor((this.conspiracy.schemeHours || 0) / 24) * 3) : 0;
      const subversionProgress = clamp(Math.round(corruptionScore + powerBonus + timeBonus), 0, 100);

      this.conspiracy.active = active;
      this.conspiracy.activeCorruptorIds = activeCorruptors.map((c) => c.charId);
      this.conspiracy.totalAutonomyPower = Math.round(totalPower * 10) / 10;
      this.conspiracy.subversionProgress = subversionProgress;

      if (
        active &&
        subversionProgress >= 100 &&
        (subjugatedCount >= 1 || enthralledCount >= 2) &&
        this.conspiracy.outcome !== "submitted"
      ) {
        this.conspiracy.takeoverReady = true;
        if (this.conspiracy.outcome === "none") this.conspiracy.outcome = "pending";
      } else if (!active) {
        this.conspiracy.takeoverReady = false;
      }

      return {
        active,
        activeCorruptors,
        wayfortTargets,
        totalPower: this.conspiracy.totalAutonomyPower,
        subversionProgress,
        takeoverReady: this.conspiracy.takeoverReady,
      };
    }

    dismissTakeoverBanner(currentTimestamp = 0) {
      this.conspiracy.takeoverDismissedAtTs = Number(currentTimestamp || 0);
      this._notify();
    }

    resolveConspiracyOutcome(outcome, currentTimestamp = 0) {
      const valid = ["none", "pending", "resisted", "compromised", "submitted"];
      if (!valid.includes(outcome)) return;
      this.conspiracy.outcome = outcome;
      if (outcome === "resisted") {
        this.conspiracy.takeoverReady = false;
        this.conspiracy.takeoverDismissedAtTs = Number(currentTimestamp || 0);
      } else if (outcome === "submitted" || outcome === "compromised") {
        this.conspiracy.takeoverReady = false;
      }
      this._notify();
    }

    shouldShowTakeoverBanner(currentRoomId, currentTimestamp = 0) {
      if (!isWayfortRoomId(currentRoomId)) return false;
      if (!this.conspiracy.active || !this.conspiracy.takeoverReady) return false;
      if (this.conspiracy.outcome === "submitted") return false;
      // Cooldown of 24 in-game hours (1440 min) after manual dismiss
      if (
        this.conspiracy.takeoverDismissedAtTs !== null &&
        Number(currentTimestamp || 0) - this.conspiracy.takeoverDismissedAtTs < 1440
      ) {
        return false;
      }
      return true;
    }

    // --- 6. Unseen Off-Screen Event Seeds (for 3rd-Person Echo Vignette) ---
    addUnseenEvent(evt) {
      const entry = {
        id: makeEventId("ue"),
        timestamp: Number(evt.timestamp || 0),
        gameTime: evt.gameTime || formatTimeCompact(evt.timestamp || 0),
        roomId: String(evt.roomId || ""),
        roomName: String(evt.roomName || evt.roomId || "Unknown"),
        areaKey: inferAreaKey(evt.roomId, evt.areaKey),
        kind: evt.kind || "social", // "social" | "flirt" | "intimate" | "comedy" | "rivalry" | "corruption" | "conspiracy"
        participants: Array.isArray(evt.participants) ? evt.participants : [],
        summary: String(evt.summary || "").trim(),
        detail: String(evt.detail || "").trim(),
        corruptionDelta: Number(evt.corruptionDelta || 0),
        stageCrossed: Number(evt.stageCrossed || 0),
        viewed: false,
        imprinted: false,
      };
      if (!entry.summary) return null;
      this.unseenEvents.push(entry);

      // Keep at most 5 unviewed events per room so a chamber never gets spammed
      const roomUnviewed = this.unseenEvents.filter((e) => e.roomId === entry.roomId && !e.viewed);
      if (roomUnviewed.length > 5) {
        const dropCandidate =
          roomUnviewed.find((e) => e.kind !== "conspiracy" && e.stageCrossed === 0) || roomUnviewed[0];
        if (dropCandidate) {
          this.unseenEvents = this.unseenEvents.filter((e) => e.id !== dropCandidate.id);
        }
      }

      if (this.unseenEvents.length > 60) {
        this.unseenEvents = this.unseenEvents.slice(-60);
      }
      return entry;
    }

    getEventsForRoom(roomId, { onlyUnviewed = false, includeAdjacentRooms = [] } = {}) {
      const targetRooms = new Set([String(roomId || ""), ...(includeAdjacentRooms || [])].filter(Boolean));
      return this.unseenEvents
        .filter((e) => targetRooms.has(e.roomId) && (!onlyUnviewed || !e.viewed))
        .slice()
        .reverse();
    }

    getEventById(eventId) {
      return this.unseenEvents.find((e) => e.id === eventId) || null;
    }

    markEventViewed(eventId) {
      const e = this.getEventById(eventId);
      if (!e) return false;
      e.viewed = true;
      this._notify();
      return true;
    }

    markEventImprinted(eventId) {
      const e = this.getEventById(eventId);
      if (!e) return false;
      e.viewed = true;
      e.imprinted = true;
      this._notify();
      return true;
    }

    removeUnseenEvent(eventId) {
      const before = this.unseenEvents.length;
      this.unseenEvents = this.unseenEvents.filter((e) => e.id !== eventId);
      if (this.unseenEvents.length !== before) {
        this._notify();
        return true;
      }
      return false;
    }

    dismissRoomEvents(roomId) {
      const target = String(roomId || "");
      if (!target) return 0;
      const before = this.unseenEvents.length;
      this.unseenEvents = this.unseenEvents.filter((e) => e.roomId !== target);
      const removed = before - this.unseenEvents.length;
      if (removed > 0) this._notify();
      return removed;
    }

    clearUnseenEvents({ onlyViewed = false } = {}) {
      const before = this.unseenEvents.length;
      if (onlyViewed) {
        this.unseenEvents = this.unseenEvents.filter((e) => !e.viewed);
      } else {
        this.unseenEvents = [];
      }
      const removed = before - this.unseenEvents.length;
      if (removed > 0) this._notify();
      return removed;
    }

    // --- 7. Main Time-Driven Tick Engine (0 Tokens, Pure JS) ---
    advanceToTimestamp(
      currentTimestamp,
      {
        graph = null,
        residentStore = null,
        profiles = {},
        chars = {},
        emergentCards = {},
        settings = {},
        rng = null,
      } = {}
    ) {
      const ts = Math.max(0, Math.floor(Number(currentTimestamp || 0)));
      if (settings.enabled === false) {
        this.lastTickTimestamp = ts;
        return { ticksRun: 0, eventsCreated: [] };
      }

      if (this.lastTickTimestamp === null || ts < this.lastTickTimestamp) {
        // First observation or loaded an earlier save
        this.lastTickTimestamp = ts;
        this.evaluateConspiracyStatus({ residentStore, graph, profiles, chars, emergentCards, settings });
        return { ticksRun: 0, eventsCreated: [] };
      }

      const tickMinutes = Math.max(60, Math.round(Number(settings.tickHours || 6) * 60));
      const elapsed = ts - this.lastTickTimestamp;
      if (elapsed < tickMinutes) {
        return { ticksRun: 0, eventsCreated: [] };
      }

      // Cap catch-up to 12 ticks per jump so multi-week skips remain instantaneous
      const rawTicks = Math.floor(elapsed / tickMinutes);
      const ticksToRun = Math.min(12, rawTicks);
      const eventsCreated = [];

      for (let i = 0; i < ticksToRun; i++) {
        const tickTs = this.lastTickTimestamp + Math.round(((i + 1) / ticksToRun) * elapsed);
        const tickEvents = this.runSingleTick({
          timestamp: tickTs,
          tickHours: elapsed / (60 * ticksToRun),
          graph,
          residentStore,
          profiles,
          chars,
          emergentCards,
          settings,
          rng: rng || createRng(tickTs + this.tickCount * 7919 + i * 131),
        });
        eventsCreated.push(...tickEvents);
      }

      this.lastTickTimestamp = ts;
      this._notify();
      return { ticksRun: ticksToRun, eventsCreated };
    }

    runSingleTick({
      timestamp = 0,
      tickHours = 6,
      graph = null,
      residentStore = null,
      profiles = {},
      chars = {},
      emergentCards = {},
      settings = {},
      rng = null,
    } = {}) {
      const rand = rng || createRng(timestamp + this.tickCount * 9973 + 17);
      const speed = clamp(Number(settings.speedMultiplier ?? 1.0), 0.25, 4.0);
      const warmupHours = Math.max(0, Number(settings.warmupHours ?? 24));
      const safeGraph = graph || buildUnifiedSpatialGraph(null);
      const created = [];

      this.tickCount += 1;

      // STEP A: Wayfort-ONLY Autonomous Roaming (1-2 hops within WAYFORT_* / UF_*)
      const actorsBefore = this.getAllPositionedActors({ residentStore, graph: safeGraph });
      for (const actor of Object.values(actorsBefore)) {
        if (!actor.isWayfort || !actor.canRoam) continue;
        const curNode = safeGraph[actor.roomId];
        if (!curNode || !curNode.neighbors.length) continue;

        // 55% chance to wander 1-2 rooms inside Wayfort (surface + Underfort)
        if (rand() < 0.55) {
          const steps = rand() < 0.35 ? 2 : 1;
          let targetId = actor.roomId;
          for (let s = 0; s < steps; s++) {
            const node = safeGraph[targetId];
            if (!node) break;
            const wfNeighbors = node.neighbors.filter((nid) => isWayfortRoomId(nid));
            if (!wfNeighbors.length) break;
            targetId = wfNeighbors[Math.floor(rand() * wfNeighbors.length)];
          }
          if (targetId !== actor.roomId) {
            if (actor.isResident && residentStore) {
              residentStore.setRoamRoom(actor.charId, targetId);
            } else if (this.npcLocations[actor.charId]) {
              this.npcLocations[actor.charId].roomId = targetId;
              this.npcLocations[actor.charId].roomName = safeGraph[targetId]?.name || targetId;
            }
          }
        }
      }

      // Refresh positions after Wayfort roaming
      const actors = this.getAllPositionedActors({ residentStore, graph: safeGraph });
      const actorList = Object.values(actors);

      // STEP B: Autonomous NPC-to-NPC Relationship Changes (ALL towns + Wayfort, within 0-3 hops)
      // Group pairs within 3 hops; pick up to 3 interactions per tick to keep events crisp & organic
      const candidatePairs = [];
      for (let i = 0; i < actorList.length; i++) {
        const a = actorList[i];
        const nearA = getNearbyRooms(safeGraph, a.roomId, 3);
        for (let j = i + 1; j < actorList.length; j++) {
          const b = actorList[j];
          const hit = nearA[b.roomId];
          if (!hit) continue;
          // Strict captives don't randomly socialize with rooms 2-3 hops away; only same room or 1 hop
          const aMeta = AUTHORITY_META[a.authority] || AUTHORITY_META.free_resident;
          const bMeta = AUTHORITY_META[b.authority] || AUTHORITY_META.free_resident;
          if ((aMeta.level === 0 || bMeta.level === 0) && hit.distance > 1) continue;
          candidatePairs.push({ a, b, distance: hit.distance });
        }
      }

      // Shuffle candidate pairs deterministically
      for (let i = candidatePairs.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [candidatePairs[i], candidatePairs[j]] = [candidatePairs[j], candidatePairs[i]];
      }

      let socialCount = 0;
      const maxSocialPerTick = Math.max(1, Math.round(2 * speed));
      for (const pair of candidatePairs) {
        if (socialCount >= maxSocialPerTick) break;
        const chance = pair.distance === 0 ? 0.5 : pair.distance === 1 ? 0.3 : 0.16;
        if (rand() > chance * Math.min(1.5, speed)) continue;

        const existingRel = this.getRelation(pair.a.charId, pair.b.charId);
        const curAff = existingRel ? existingRel.affinity : 0;
        const roomLower = `${pair.a.roomId} ${pair.a.roomName}`.toLowerCase();
        const isPrivateRoom = /quarter|bath|loft|sanctum|inn|bedroom|j14|r10|j6/.test(roomLower);

        const roll = rand();
        let delta = 0;
        let flavor = "";
        let eventKind = "social";
        let notable = false;

        if ((curAff >= 20 || isPrivateRoom) && roll < 0.24) {
          // Steamy / Intimate Tryst
          eventKind = "intimate";
          delta = Math.round((7 + rand() * 7) * speed);
          notable = true;
          const templates = [
            `${pair.a.displayName} and ${pair.b.displayName} slipped into a secluded corner of ${pair.a.roomName} for a breathless, heated tryst.`,
            `${pair.a.displayName} and ${pair.b.displayName} got carried away with wandering hands, flushed teasing, and tangled limbs in ${pair.a.roomName}.`,
            `${pair.a.displayName} and ${pair.b.displayName} shared an indecently cozy session of mutual pampering and sultry whispers in ${pair.a.roomName}.`,
          ];
          flavor = templates[Math.floor(rand() * templates.length)];
        } else if (roll < 0.44) {
          // Flirty / Playful Adult Teasing & Dares
          eventKind = "flirt";
          delta = Math.round((5 + rand() * 5) * speed);
          notable = true;
          const templates = [
            `${pair.a.displayName} and ${pair.b.displayName} struck a cheeky wager with a shameless forfeit in ${pair.a.roomName}.`,
            `${pair.a.displayName} teased ${pair.b.displayName} with bold compliments and lingering touches in ${pair.a.roomName}.`,
            `${pair.a.displayName} and ${pair.b.displayName} traded flirty dares and spicy gossip about the Champion in ${pair.a.roomName}.`,
          ];
          flavor = templates[Math.floor(rand() * templates.length)];
        } else if (roll < 0.62) {
          // Cheerful Comedy / Chaotic Drinking / Tangled Sparring
          eventKind = "comedy";
          delta = Math.round((4 + rand() * 5) * speed);
          notable = true;
          const templates = [
            `${pair.a.displayName} and ${pair.b.displayName} turned a friendly wrestling match into a laughing, tangled heap in ${pair.a.roomName}.`,
            `${pair.a.displayName} and ${pair.b.displayName} got tipsy together in ${pair.a.roomName}, spilling hilarious and embarrassing confessions.`,
            `${pair.a.displayName} and ${pair.b.displayName} pulled a playful prank on each other in ${pair.a.roomName} that escalated into chaotic giggling.`,
          ];
          flavor = templates[Math.floor(rand() * templates.length)];
        } else if (roll < 0.78) {
          // Quiet bonding (updates relation, only queues event if tier actually changes — prevents filler spam!)
          eventKind = "social";
          delta = Math.round((3 + rand() * 4) * speed);
          flavor = `${pair.a.displayName} and ${pair.b.displayName} shared drinks and easy camaraderie around ${pair.a.roomName}.`;
        } else {
          // Jealousy / Spicy Rivalry / Heated Clash
          eventKind = "rivalry";
          delta = -Math.round((5 + rand() * 6) * speed);
          notable = true;
          const templates = [
            `${pair.a.displayName} and ${pair.b.displayName} clashed in a fiery, jealous argument over the Champion's attention in ${pair.a.roomName}.`,
            `${pair.a.displayName} and ${pair.b.displayName} traded sharp, provocative jabs in ${pair.a.roomName}, ending on a simmering dare.`,
          ];
          flavor = templates[Math.floor(rand() * templates.length)];
        }

        const updated = this.updateRelation(pair.a.charId, pair.b.charId, {
          delta,
          note: `${formatTimeCompact(timestamp)}: ${flavor}`,
          timestamp,
        });

        // Only queue an unseen event seed when genuinely notable OR relationship tier changed (avoids boring filler!)
        const crossedTier = Boolean(existingRel && existingRel.status !== updated.status);
        if (notable || crossedTier) {
          const ev = this.addUnseenEvent({
            timestamp,
            roomId: pair.a.roomId,
            roomName: pair.a.roomName,
            areaKey: pair.a.areaKey,
            kind: eventKind,
            participants: [
              { charId: pair.a.charId, displayName: pair.a.displayName },
              { charId: pair.b.charId, displayName: pair.b.displayName },
            ],
            summary: flavor,
            detail: `Relationship shifted to ${updated.status} (Affinity ${updated.affinity >= 0 ? "+" : ""}${updated.affinity}).`,
          });
          if (ev) created.push(ev);
        }
        socialCount++;
      }

      // STEP C: Demon Conspiracy & Wayfort NPC Corruption (Checkpoints + Domino Spread)
      const status = this.evaluateConspiracyStatus({
        residentStore,
        graph: safeGraph,
        profiles,
        chars,
        emergentCards,
        settings,
      });

      if (status.active) {
        this.conspiracy.schemeHours =
          Math.round(((this.conspiracy.schemeHours || 0) + tickHours * speed) * 10) / 10;

        // Corruptor demons strengthen their own cabal bond
        if (status.activeCorruptors.length >= 2 && rand() < 0.45) {
          const c1 = status.activeCorruptors[0];
          const c2 = status.activeCorruptors[1];
          this.updateRelation(c1.charId, c2.charId, {
            delta: 4,
            note: `${formatTimeCompact(timestamp)}: Plotted together in hushed tones to sway Wayfort.`,
            timestamp,
          });
        }

        // Only start actively corrupting targets once warmup time has elapsed
        if (this.conspiracy.schemeHours >= warmupHours && status.wayfortTargets.length > 0) {
          // Build list of active influencers: tagged Corruptor Demons + Stage 3/4 Domino NPCs
          const influencers = status.activeCorruptors.map((c) => ({
            actor: c,
            isDomino: false,
            strength: c.power,
            maxRange: c.authority === "trusted_aide" ? 6 : c.authority === "free_resident" ? 3 : 1,
          }));

          for (const target of status.wayfortTargets) {
            const cRec = this.getCorruption(target.charId);
            if (cRec && cRec.stage >= 3) {
              influencers.push({
                actor: target,
                isDomino: true,
                strength: cRec.stage >= 4 ? 1.8 : 1.2,
                maxRange: 3,
              });
            }
          }

          let corruptActions = 0;
          const maxCorruptActions = Math.max(1, Math.min(3, Math.ceil(status.activeCorruptors.length * 0.75)));

          for (const inf of influencers) {
            if (corruptActions >= maxCorruptActions) break;
            const nearInf = getNearbyRooms(safeGraph, inf.actor.roomId, inf.maxRange);
            const reachableTargets = status.wayfortTargets.filter((t) => {
              if (t.charId === inf.actor.charId) return false;
              const cur = this.getCorruption(t.charId);
              if (cur && cur.value >= 100) return false;
              return Boolean(nearInf[t.roomId]);
            });
            if (!reachableTargets.length) continue;

            const attemptChance = inf.isDomino ? 0.35 : 0.55;
            if (rand() > attemptChance * Math.min(1.6, speed)) continue;

            // Prefer targets closer by or already partially tempted
            reachableTargets.sort((t1, t2) => {
              const d1 = nearInf[t1.roomId].distance;
              const d2 = nearInf[t2.roomId].distance;
              const v1 = this.getCorruption(t1.charId)?.value || 0;
              const v2 = this.getCorruption(t2.charId)?.value || 0;
              return d1 - d2 || v2 - v1;
            });

            const chosen = reachableTargets[Math.floor(rand() * Math.min(2, reachableTargets.length))];
            const rawGain = Math.max(
              3,
              Math.round((3 + inf.strength * 2.2 + rand() * 5) * speed)
            );
            const masterId = inf.isDomino
              ? this.getCorruption(inf.actor.charId)?.masterCharId || status.activeCorruptors[0]?.charId || inf.actor.charId
              : inf.actor.charId;

            const beforeVal = this.getCorruption(chosen.charId)?.value || 0;
            const result = this.adjustCorruption(chosen.charId, rawGain, {
              displayName: chosen.displayName,
              masterCharId: masterId,
              note: `${formatTimeCompact(timestamp)}: Influenced by ${inf.actor.displayName} in ${chosen.roomName} (+${rawGain}).`,
              timestamp,
            });

            // Also shift NPC-NPC relationship toward subservience/sway
            this.updateRelation(inf.actor.charId, chosen.charId, {
              delta: Math.round(3 + rand() * 4),
              dominantId: result.record.stage >= 2 ? masterId : undefined,
              note: `${formatTimeCompact(timestamp)}: ${inf.actor.displayName} whispered dark temptations to ${chosen.displayName} in ${chosen.roomName}.`,
              timestamp,
            });

            const stageInfo = getCorruptionStageInfo(result.record.value);
            const corrTemplatesByStage = {
              0: [
                `${inf.actor.displayName} cornered ${chosen.displayName} in ${chosen.roomName} with playful demonic teasing and sultry promises (${beforeVal} → ${result.record.value}).`,
                `${inf.actor.displayName} slipped a sweet, intoxicating dare past ${chosen.displayName}'s guard in ${chosen.roomName} (${beforeVal} → ${result.record.value}).`,
              ],
              1: [
                `${inf.actor.displayName} lured a flushed ${chosen.displayName} into a secret late-night lesson of temptation in ${chosen.roomName} (${beforeVal} → ${result.record.value}).`,
                `${inf.actor.displayName} tested ${chosen.displayName}'s boundaries with lingering touches and whispered indulgence in ${chosen.roomName} (${beforeVal} → ${result.record.value}).`,
              ],
              2: [
                `${inf.actor.displayName} indulged ${chosen.displayName} in a breathless, forbidden rendezvous in ${chosen.roomName}, tightening their secret pact (${beforeVal} → ${result.record.value}).`,
                `${inf.actor.displayName} rewarded ${chosen.displayName}'s quiet cooperation with heady pleasure and velvet praise in ${chosen.roomName} (${beforeVal} → ${result.record.value}).`,
              ],
              3: [
                `${inf.actor.displayName} thoroughly pampered and conditioned an eager ${chosen.displayName} in ${chosen.roomName}, drawing them to the brink of full devotion (${beforeVal} → ${result.record.value}).`,
              ],
              4: [
                `${inf.actor.displayName} claimed ${chosen.displayName}'s complete devotion in ${chosen.roomName}, sealing their pact to wrap the Champion around their fingers (${beforeVal} → ${result.record.value}).`,
              ],
            };
            const pool = corrTemplatesByStage[result.record.stage] || corrTemplatesByStage[0];
            const summaryText =
              result.stageCrossed > 0
                ? `${inf.actor.displayName} pushed ${chosen.displayName} past a breaking point in ${chosen.roomName} — now ${stageInfo.label} (${result.record.value}/100, CP ${result.record.checkpoint}).`
                : pool[Math.floor(rand() * pool.length)];

            const ev = this.addUnseenEvent({
              timestamp,
              roomId: chosen.roomId,
              roomName: chosen.roomName,
              areaKey: "WAYFORT",
              kind: result.stageCrossed > 0 ? "conspiracy" : "corruption",
              participants: [
                { charId: inf.actor.charId, displayName: inf.actor.displayName },
                { charId: chosen.charId, displayName: chosen.displayName },
              ],
              summary: summaryText,
              detail:
                `${inf.isDomino ? "Domino spread via already-swayed Wayfort ally." : "Direct demonic temptation/scheme."} ` +
                `Target remains their original species (never transformed into a demon). Stage: ${stageInfo.label}.`,
              corruptionDelta: rawGain,
              stageCrossed: result.stageCrossed,
            });
            if (ev) created.push(ev);
            corruptActions++;
          }
        }

        // Re-evaluate takeover progress after corruption updates
        this.evaluateConspiracyStatus({
          residentStore,
          graph: safeGraph,
          profiles,
          chars,
          emergentCards,
          settings,
        });
      }

      return created;
    }

    /**
     * Collects immersive vague rumors for the default (non-GM) view.
     */
    getImmersiveRumors(limit = 8) {
      const rumors = [];
      for (const c of this.listCorruptedNpcs()) {
        const info = getCorruptionStageInfo(c.value);
        if (info.rumorHint) {
          rumors.push({
            kind: "corruption",
            charId: c.charId,
            text: `${c.displayName} ${info.rumorHint}`,
          });
        }
      }
      for (const ev of this.unseenEvents.slice(-12).reverse()) {
        if (ev.kind === "social") {
          rumors.push({
            kind: "social",
            eventId: ev.id,
            roomId: ev.roomId,
            text: `[${ev.gameTime} @ ${ev.roomName}] ${ev.summary}`,
          });
        }
      }
      return rumors.slice(0, limit);
    }

    /**
     * Builds the confrontational group roster when Wayfort Subversion reaches takeover readiness.
     */
    getConfrontationRoster({ residentStore = null, graph = null } = {}) {
      const actors = this.getAllPositionedActors({ residentStore, graph });
      const roster = [];
      const seen = new Set();

      for (const id of this.conspiracy.activeCorruptorIds || []) {
        if (seen.has(id)) continue;
        seen.add(id);
        const a = actors[id];
        roster.push({
          charId: id,
          displayName: a?.displayName || id,
          role: "corruptor",
        });
      }
      for (const c of this.listCorruptedNpcs()) {
        if (c.stage < 3 || seen.has(c.charId)) continue;
        seen.add(c.charId);
        roster.push({
          charId: c.charId,
          displayName: c.displayName || actors[c.charId]?.displayName || c.charId,
          role: "corrupted_ally",
          corruptionStage: c.stage,
          corruptionValue: c.value,
        });
      }
      return roster.slice(0, 5);
    }

    // --- Serialization ---
    serialize() {
      return {
        schemaVersion: 1,
        lastTickTimestamp: this.lastTickTimestamp,
        tickCount: this.tickCount,
        corruptorTags: JSON.parse(JSON.stringify(this.corruptorTags)),
        npcAuthorities: JSON.parse(JSON.stringify(this.npcAuthorities)),
        npcLocations: JSON.parse(JSON.stringify(this.npcLocations)),
        npcRelations: JSON.parse(JSON.stringify(this.npcRelations)),
        npcCorruption: JSON.parse(JSON.stringify(this.npcCorruption)),
        conspiracy: JSON.parse(JSON.stringify(this.conspiracy)),
        unseenEvents: JSON.parse(JSON.stringify(this.unseenEvents)),
      };
    }

    deserialize(data) {
      this.reset();
      if (!data || typeof data !== "object") return;
      this.lastTickTimestamp =
        data.lastTickTimestamp !== undefined && data.lastTickTimestamp !== null
          ? Number(data.lastTickTimestamp)
          : null;
      this.tickCount = Number(data.tickCount || 0);
      if (data.corruptorTags && typeof data.corruptorTags === "object") {
        this.corruptorTags = JSON.parse(JSON.stringify(data.corruptorTags));
      }
      if (data.npcAuthorities && typeof data.npcAuthorities === "object") {
        this.npcAuthorities = JSON.parse(JSON.stringify(data.npcAuthorities));
      }
      if (data.npcLocations && typeof data.npcLocations === "object") {
        this.npcLocations = JSON.parse(JSON.stringify(data.npcLocations));
      }
      if (data.npcRelations && typeof data.npcRelations === "object") {
        this.npcRelations = JSON.parse(JSON.stringify(data.npcRelations));
      }
      if (data.npcCorruption && typeof data.npcCorruption === "object") {
        this.npcCorruption = JSON.parse(JSON.stringify(data.npcCorruption));
      }
      if (data.conspiracy && typeof data.conspiracy === "object") {
        this.conspiracy = { ...this.conspiracy, ...JSON.parse(JSON.stringify(data.conspiracy)) };
      }
      if (Array.isArray(data.unseenEvents)) {
        this.unseenEvents = JSON.parse(JSON.stringify(data.unseenEvents)).slice(-80);
      }
      this._notify();
    }
  }

  return {
    WorldSim,
    CORRUPTION_CHECKPOINTS,
    CORRUPTION_STAGES,
    isDemonCharacter,
    isWayfortRoomId,
    getCorruptionStageInfo,
    highestCheckpointFor,
    buildUnifiedSpatialGraph,
    getNearbyRooms,
    makePairKey,
    formatTimeCompact,
  };
});
