(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./underfort-map.js"));
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.ResidentStore = factory(root.Coc2AI.UnderfortMap);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (UnderfortMap) {
  "use strict";

  const AUTHORITY_TIERS = ["strict_captive", "lax_captive", "free_resident", "trusted_aide"];

  const AUTHORITY_META = {
    strict_captive: {
      level: 0,
      status: "captive",
      label: "Strict Captive",
      koLabel: "엄격 감금",
      canRoam: false,
      conspiracyPower: 0,
    },
    lax_captive: {
      level: 1,
      status: "captive",
      label: "Lax Captive",
      koLabel: "느슨한 감금",
      canRoam: false,
      conspiracyPower: 1.0,
    },
    free_resident: {
      level: 2,
      status: "resident",
      label: "Free Resident",
      koLabel: "자유 주민",
      canRoam: true,
      conspiracyPower: 2.5,
    },
    trusted_aide: {
      level: 3,
      status: "resident",
      label: "Trusted Aide",
      koLabel: "신뢰·권한 부여",
      canRoam: true,
      conspiracyPower: 4.0,
    },
  };

  function normalizeAuthority(authority, status) {
    const clean = String(authority || "").trim().toLowerCase();
    if (AUTHORITY_META[clean]) return clean;
    return status === "captive" ? "strict_captive" : "free_resident";
  }

  function statusFromAuthority(authority) {
    const meta = AUTHORITY_META[normalizeAuthority(authority)];
    return meta ? meta.status : "resident";
  }

  function slugify(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }

  /**
   * Shared-Identity Permanent Resident & Captive Store.
   *
   * Key design:
   * - Known NPCs & named bosses share their canonical `charId` (e.g. "evergreen", "vacia"),
   *   so their v1.1 profile, Dynamic Profile, and `knownBy` Scoped Memory are 100% unified
   *   between their original world location and Wayfort Underfort (ZERO split!).
   * - Generic/unprofiled combat enemies get a unique persistent `charId` (`res_<slug>_<rand>`)
   *   with a captured appearanceSnapshot + bustKey, so multiple generic enemies remain distinct.
   * - Never mutates vanilla CoC2 CHARS or RoomManager.
   */
  class ResidentStore {
    constructor(initialState) {
      this.reset();
      if (initialState) this.deserialize(initialState);
    }

    reset() {
      this.layoutVersion = UnderfortMap.LAYOUT_VERSION;
      this.residents = {}; // residentId -> ResidentRecord
    }

    registerResident({
      charId,
      displayName,
      sourceKind = "npc", // "npc" | "boss" | "combat" | "custom"
      enemyClass = "",
      bustKey = "",
      appearanceSnapshot = "",
      originalLocation = "",
      status = "resident", // "resident" | "captive"
      authority = "", // "strict_captive" | "lax_captive" | "free_resident" | "trusted_aide"
      roomId = "",
      notes = "",
    }) {
      const cleanName = String(displayName || charId || "Resident").trim();
      const normAuthority = normalizeAuthority(authority, status);
      const normStatus = statusFromAuthority(normAuthority);
      const defaultRoom =
        normStatus === "captive"
          ? UnderfortMap.DEFAULT_CAPTIVE_ROOM
          : UnderfortMap.DEFAULT_RESIDENT_ROOM;
      const validRoom = UnderfortMap.isValidRoom(roomId) ? roomId : defaultRoom;

      // Shared Identity: reuse canonical charId for known NPCs/bosses; generate unique ID for generic combat mobs
      let resolvedCharId = String(charId || "").trim().toLowerCase();
      if (!resolvedCharId || resolvedCharId.startsWith("scene:")) {
        const slug = slugify(cleanName || enemyClass || "guest") || "guest";
        const suffix = Math.random().toString(36).slice(2, 6);
        resolvedCharId = `res_${slug}_${suffix}`;
      }

      // If this canonical charId is already registered, update instead of duplicating!
      const existing = this.getByCharId(resolvedCharId);
      const now = Date.now();
      if (existing) {
        const updatedAuthority = authority
          ? normAuthority
          : existing.authority && statusFromAuthority(existing.authority) === normStatus
            ? existing.authority
            : normAuthority;
        const updated = {
          ...existing,
          displayName: cleanName || existing.displayName,
          status: statusFromAuthority(updatedAuthority),
          authority: updatedAuthority,
          roomId: validRoom,
          assignedRoomId: validRoom,
          roamRoomId: validRoom,
          bustKey: bustKey || existing.bustKey,
          appearanceSnapshot: appearanceSnapshot || existing.appearanceSnapshot,
          originalLocation: originalLocation || existing.originalLocation,
          notes: notes !== undefined && notes !== "" ? String(notes).trim() : existing.notes,
          updatedAt: now,
        };
        this.residents[existing.residentId] = updated;
        return { record: updated, created: false };
      }

      const residentId = resolvedCharId;
      const record = {
        residentId,
        charId: resolvedCharId,
        sourceKind,
        displayName: cleanName,
        enemyClass: String(enemyClass || ""),
        bustKey: String(bustKey || ""),
        appearanceSnapshot: String(appearanceSnapshot || ""),
        originalLocation: String(originalLocation || ""),
        status: normStatus,
        authority: normAuthority,
        roomId: validRoom,
        assignedRoomId: validRoom,
        roamRoomId: validRoom,
        notes: String(notes || "").trim(),
        registeredAt: now,
        updatedAt: now,
      };
      this.residents[residentId] = record;
      return { record, created: true };
    }

    getById(residentId) {
      return this.residents[String(residentId || "").toLowerCase()] || null;
    }

    getByCharId(charId) {
      const target = String(charId || "").toLowerCase();
      if (!target) return null;
      if (this.residents[target]) return this.residents[target];
      return Object.values(this.residents).find((r) => r.charId === target) || null;
    }

    moveResident(residentId, newRoomId) {
      const rec = this.getById(residentId);
      if (!rec || !UnderfortMap.isValidRoom(newRoomId)) return null;
      rec.roomId = newRoomId;
      rec.assignedRoomId = newRoomId;
      rec.roamRoomId = newRoomId;
      rec.updatedAt = Date.now();
      return rec;
    }

    setRoamRoom(residentId, roomId) {
      const rec = this.getById(residentId);
      if (!rec || !roomId) return null;
      rec.roamRoomId = String(roomId);
      if (UnderfortMap.isValidRoom(rec.roamRoomId)) {
        rec.roomId = rec.roamRoomId;
      }
      rec.updatedAt = Date.now();
      return rec;
    }

    setAuthority(residentId, authority) {
      const rec = this.getById(residentId);
      if (!rec) return null;
      const norm = normalizeAuthority(authority, rec.status);
      rec.authority = norm;
      rec.status = statusFromAuthority(norm);
      if (!AUTHORITY_META[norm].canRoam) {
        const home = UnderfortMap.isValidRoom(rec.assignedRoomId)
          ? rec.assignedRoomId
          : UnderfortMap.isValidRoom(rec.roomId)
            ? rec.roomId
            : UnderfortMap.DEFAULT_CAPTIVE_ROOM;
        rec.roomId = home;
        rec.assignedRoomId = home;
        rec.roamRoomId = home;
      }
      rec.updatedAt = Date.now();
      return rec;
    }

    setStatus(residentId, status) {
      const rec = this.getById(residentId);
      if (!rec) return null;
      const nextStatus = status === "captive" ? "captive" : "resident";
      rec.status = nextStatus;
      rec.authority = nextStatus === "captive" ? "strict_captive" : "free_resident";
      if (nextStatus === "captive") {
        const home = UnderfortMap.isValidRoom(rec.assignedRoomId)
          ? rec.assignedRoomId
          : rec.roomId;
        rec.roomId = home;
        rec.roamRoomId = home;
      }
      rec.updatedAt = Date.now();
      return rec;
    }

    updateNotes(residentId, notes) {
      const rec = this.getById(residentId);
      if (!rec) return null;
      rec.notes = String(notes || "").trim();
      rec.updatedAt = Date.now();
      return rec;
    }

    removeResident(residentId) {
      const key = String(residentId || "").toLowerCase();
      if (!this.residents[key]) return false;
      delete this.residents[key];
      return true;
    }

    listAll() {
      return Object.values(this.residents).sort((a, b) =>
        String(a.displayName).localeCompare(String(b.displayName))
      );
    }

    getResidentsInRoom(roomId) {
      return this.listAll().filter((r) => (r.roamRoomId || r.roomId) === roomId);
    }

    getResidentsAssignedToRoom(roomId) {
      return this.listAll().filter((r) => (r.assignedRoomId || r.roomId) === roomId);
    }

    getResidentsByRoomMap() {
      const map = {};
      for (const r of this.listAll()) {
        const cur = r.roamRoomId || r.roomId;
        if (!UnderfortMap.isValidRoom(cur)) continue;
        if (!map[cur]) map[cur] = [];
        map[cur].push(r);
      }
      return map;
    }

    serialize() {
      return {
        schemaVersion: 2,
        layoutVersion: this.layoutVersion,
        residents: JSON.parse(JSON.stringify(this.residents)),
      };
    }

    deserialize(data) {
      this.reset();
      if (!data || typeof data !== "object") return;
      this.layoutVersion = Number(data.layoutVersion || UnderfortMap.LAYOUT_VERSION);
      if (data.residents && typeof data.residents === "object") {
        for (const [id, rec] of Object.entries(data.residents)) {
          if (!rec || typeof rec !== "object") continue;
          // Reject invalid room references safely by falling back to entry room (never delete residents!)
          const safeRoom = UnderfortMap.isValidRoom(rec.roomId)
            ? rec.roomId
            : UnderfortMap.ENTRY_ROOM_ID;
          const safeAssigned = UnderfortMap.isValidRoom(rec.assignedRoomId)
            ? rec.assignedRoomId
            : safeRoom;
          const normAuthority = normalizeAuthority(rec.authority, rec.status);
          const roamRoomId =
            typeof rec.roamRoomId === "string" && rec.roamRoomId.trim()
              ? rec.roamRoomId.trim()
              : safeRoom;
          this.residents[id.toLowerCase()] = {
            ...rec,
            residentId: String(rec.residentId || id).toLowerCase(),
            charId: String(rec.charId || id).toLowerCase(),
            status: statusFromAuthority(normAuthority),
            authority: normAuthority,
            roomId: safeRoom,
            assignedRoomId: safeAssigned,
            roamRoomId: AUTHORITY_META[normAuthority].canRoam ? roamRoomId : safeAssigned,
          };
        }
      }
    }
  }

  return {
    ResidentStore,
    AUTHORITY_TIERS,
    AUTHORITY_META,
    normalizeAuthority,
    statusFromAuthority,
  };
});
