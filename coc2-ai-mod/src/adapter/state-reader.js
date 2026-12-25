(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.StateReader = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SAFE_CHAR_METHODS = [
    "isBrienne",
    "isWynne",
    "isFemale",
    "isMale",
    "isHerm",
    "isBimbo",
    "isCorrupt",
    "isPure",
    "isPregnant",
    "isDrider",
    "isDemon",
    "isVampire",
    "hasCock",
    "hasVagina",
    "hasTits",
  ];

  function safeCall(fn, ctx) {
    try {
      return fn.call(ctx);
    } catch {
      return undefined;
    }
  }

  function stripHtml(html) {
    return String(html || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&#91;/g, "[")
      .replace(/&#93;/g, "]")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function formatGameTime(minutes) {
    const total = Math.max(0, Math.floor(Number(minutes || 0)));
    const day = Math.floor(total / 1440) + 1;
    const rem = total % 1440;
    const hour = Math.floor(rem / 60);
    const min = rem % 60;
    const period =
      hour < 6 ? "Night" : hour < 12 ? "Morning" : hour < 18 ? "Afternoon" : "Evening";
    const hh = String(hour).padStart(2, "0");
    const mm = String(min).padStart(2, "0");
    return `Day ${day}, ${hh}:${mm} (${period})`;
  }

  function readQuests(win) {
    const out = {};
    const qm = win.QuestManager;
    if (!qm) return out;

    const globals = win.GLOBALS || {};
    const questKeys = new Set();

    if (Array.isArray(qm.quests)) {
      for (const q of qm.quests) {
        if (q && q.id) questKeys.add(String(q.id));
      }
    }
    for (const k of Object.keys(globals)) {
      if (k.startsWith("QUEST_")) questKeys.add(k);
    }

    for (const key of questKeys) {
      const questRef = globals[key] !== undefined ? globals[key] : key;
      let status = "locked";
      try {
        if (typeof qm.isCompleted === "function" && qm.isCompleted(questRef)) {
          status = "completed";
        } else if (typeof qm.isFailed === "function" && qm.isFailed(questRef)) {
          status = "failed";
        } else if (typeof qm.isActive === "function" && qm.isActive(questRef)) {
          status = "active";
        } else if (typeof qm.hasUnlockedQuest === "function" && qm.hasUnlockedQuest(questRef)) {
          status = "unlocked";
        }
      } catch {
        // ignore unknown quest key
      }
      let state = 0;
      try {
        if (typeof qm.getState === "function") {
          state = Number(qm.getState(questRef) || 0);
        }
      } catch {
        state = 0;
      }
      out[key] = { status, state };
    }
    return out;
  }

  function readCharacterEvalData(charObj) {
    if (!charObj || typeof charObj !== "object") return { props: {}, methods: {} };
    const props = {
      name: charObj.name,
      affection: charObj.affection,
      level: charObj.level,
      corruption: charObj.corruption,
      lust: charObj.lust,
      hp: charObj.hp,
      libido: charObj.libido,
      tallness: charObj.tallness,
    };
    const methods = {};
    for (const m of SAFE_CHAR_METHODS) {
      if (typeof charObj[m] === "function") {
        methods[m] = safeCall(charObj[m], charObj);
      }
    }
    return { props, methods };
  }

  function readPlayerSummary(win) {
    const pc = win.pc || (win.CHARS && (win.CHARS.pc || win.CHARS.champ));
    if (!pc) return { name: "Champion" };

    const race =
      typeof pc.race === "function"
        ? safeCall(pc.race, pc)
        : pc.raceName || pc.species || "";
    const pronouns =
      typeof pc.mf === "function"
        ? `${safeCall(() => pc.mf("he", "she"), pc)}/${safeCall(() => pc.mf("him", "her"), pc)}`
        : "";
    const className = pc.className || (pc.charClass && pc.charClass.name) || "";
    const level = pc.level ? `Lv.${pc.level}` : "";
    const statusParts = [];
    if (level) statusParts.push(level);
    if (typeof pc.hp === "number" && typeof pc.hpMax === "function") {
      statusParts.push(`HP ${Math.round(pc.hp)}/${Math.round(safeCall(pc.hpMax, pc) || 0)}`);
    }
    if (typeof pc.lust === "number") {
      statusParts.push(`Lust ${Math.round(pc.lust)}%`);
    }

    let appearanceSummary = "";
    if (typeof pc.shortDescription === "function") {
      appearanceSummary = stripHtml(safeCall(pc.shortDescription, pc)).slice(0, 260);
    }

    return {
      name: pc.name || "Champion",
      race: typeof race === "string" ? race : "",
      pronouns,
      className,
      appearanceSummary,
      statusNote: statusParts.join(" | "),
    };
  }

  function readVanillaInventory(win, limit = 24) {
    const pc = win && (win.pc || (win.CHARS && (win.CHARS.pc || win.CHARS.champ)));
    if (!pc || !Array.isArray(pc.inventory)) return [];
    const out = [];
    for (const item of pc.inventory) {
      if (!item || typeof item !== "object") continue;
      const name = String(item.shortName || item.name || item.longName || "").trim();
      if (!name) continue;
      const qty = typeof item.quantity === "number" ? item.quantity : 1;
      if (qty <= 0) continue;
      out.push({ name, quantity: qty });
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * Safely removes `qty` of an existing vanilla item from CoC2 `pc.inventory`
   * when the user approves gifting a vanilla item in AI dialogue.
   * 100% legal vanilla mutation (never injects custom classes).
   */
  function removeVanillaItem(win, itemName, qty = 1) {
    const pc = win && (win.pc || (win.CHARS && (win.CHARS.pc || win.CHARS.champ)));
    if (!pc || !Array.isArray(pc.inventory)) return false;
    const target = String(itemName || "").trim().toLowerCase();
    if (!target) return false;
    const count = Math.max(1, Math.round(Number(qty || 1)));

    const idx = pc.inventory.findIndex((it) => {
      if (!it || typeof it !== "object") return false;
      const names = [it.shortName, it.name, it.longName]
        .filter(Boolean)
        .map((x) => String(x).trim().toLowerCase());
      return names.some((n) => n === target || n.includes(target) || target.includes(n));
    });
    if (idx < 0) return false;

    const item = pc.inventory[idx];
    if (typeof pc.removeItem === "function") {
      try {
        pc.removeItem(item, count);
        return true;
      } catch {
        // fallback to direct quantity decrement
      }
    }
    if (typeof item.quantity === "number" && item.quantity > count) {
      item.quantity -= count;
    } else {
      pc.inventory.splice(idx, 1);
    }
    return true;
  }

  function readRuntimeContext(win, { postCombatInfo = null, sceneSnippet = "" } = {}) {
    const g = win || (typeof window !== "undefined" ? window : {});
    const flags = g.flags && typeof g.flags === "object" ? g.flags : {};
    const quests = readQuests(g);

    const partyMembers =
      g.PlayerParty && Array.isArray(g.PlayerParty.members) ? g.PlayerParty.members : [];
    const partyIds = [];
    const partyNames = [];

    const charsEval = {};
    if (g.CHARS && typeof g.CHARS === "object") {
      for (const [id, c] of Object.entries(g.CHARS)) {
        if (!c || typeof c !== "object") continue;
        const lower = id.toLowerCase();
        charsEval[lower] = readCharacterEvalData(c);
        if (partyMembers.includes(c)) {
          partyIds.push(lower);
          partyNames.push(c.name || id);
        }
      }
    }

    // Location & Time
    const locId = String(g.currentLocation || "");
    let locName = locId;
    try {
      const room =
        g.RoomManager && typeof g.RoomManager.getRoom === "function"
          ? g.RoomManager.getRoom(locId)
          : g.RoomManager && g.RoomManager.rooms && g.RoomManager.rooms[locId];
      if (room && room.name) locName = stripHtml(room.name);
    } catch {
      // keep locId
    }

    const timeText = formatGameTime(g.timestamp);

    // Combat state summary
    let combatState = null;
    if (postCombatInfo && postCombatInfo.active) {
      combatState = {
        inCombat: Boolean(g.CombatManager && g.CombatManager.inCombat),
        postCombat: true,
        summary: `Combat just concluded (${postCombatInfo.outcome || "finished"}) against ${
          (postCombatInfo.enemyNames || []).join(", ") || "opponent(s)"
        }.`,
      };
    } else if (g.CombatManager && g.CombatManager.inCombat) {
      const enemies =
        typeof g.CombatManager.getEnemyParty === "function"
          ? g.CombatManager.getEnemyParty()
          : [];
      combatState = {
        inCombat: true,
        postCombat: false,
        summary: `Currently in combat against ${
          enemies.map((e) => e && e.name).filter(Boolean).join(", ") || "enemies"
        }.`,
      };
    }

    // Current scene prose snippet (from ui.state.postText or preText)
    let snippet = sceneSnippet;
    if (!snippet && g.ui && g.ui.state) {
      const rawText = g.ui.state.postText || g.ui.state.preText || "";
      snippet = stripHtml(rawText).slice(-1400);
    }

    return {
      evalContext: {
        flags,
        quests,
        partyIds,
        chars: charsEval,
      },
      liveState: {
        locationId: locId,
        locationName: locName,
        timestamp: Number(g.timestamp || 0),
        timeText,
        player: readPlayerSummary(g),
        vanillaInventory: readVanillaInventory(g),
        partyIds,
        partyNames,
        combatState,
        sceneSnippet: snippet,
      },
    };
  }

  return {
    readRuntimeContext,
    readVanillaInventory,
    removeVanillaItem,
    formatGameTime,
    stripHtml,
  };
});
