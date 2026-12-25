(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.SceneDetector = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function slugify(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }

  function parseHeader(win, rawHeader) {
    if (!rawHeader) return "";
    let text = String(rawHeader);
    try {
      if (win.Parser && typeof win.Parser.parse === "function") {
        text = String(win.Parser.parse(text) || text);
      }
    } catch {
      // fallback to raw
    }
    return text.replace(/<[^>]*>/g, "").trim();
  }

  function splitMultiNames(headerText) {
    if (!headerText) return [];
    return headerText
      .split(/\s*(?:&|\band\b|,|\/|\+)\s*/i)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
  }

  function extractBustStems(imageState) {
    const rawList = Array.isArray(imageState) ? imageState : imageState ? [imageState] : [];
    const stems = [];
    for (const item of rawList) {
      if (typeof item !== "string" || !item.trim()) continue;
      // Extract filename stem from paths or bust keys like "brint_happy" or "resources/.../evergreen.png"
      const base = item.split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, "").toLowerCase();
      if (!base) continue;
      stems.push(base);
      // Also try leading token before underscore/dash (e.g. "brint_nude" -> "brint")
      const head = base.split(/[_-]/)[0];
      if (head && head.length >= 3 && head !== base) stems.push(head);
    }
    return Array.from(new Set(stems));
  }

  class SceneDetector {
    constructor(win, getProfiles, { onCombatFinished } = {}) {
      this.win = win || window;
      this.getProfiles = getProfiles || (() => ({}));
      this.onCombatFinished = onCombatFinished || null;
      this.postCombatInfo = {
        active: false,
        outcome: "",
        enemyNames: [],
        enemyClasses: [],
        location: "",
        finishedAt: 0,
      };
      this._combatHooked = false;
    }

    installCombatHook() {
      if (this._combatHooked) return true;
      const cm = this.win.CombatManager;
      const proto = cm && Object.getPrototypeOf(cm);
      if (!proto || typeof proto.handleFightFinished !== "function") return false;

      const origFinish = proto.handleFightFinished;
      const self = this;
      proto.handleFightFinished = function (...args) {
        try {
          let enemies =
            typeof this.getEnemyParty === "function" ? this.getEnemyParty() : [];
          if ((!enemies || !enemies.length) && Array.isArray(this.enemyCombatantHistory)) {
            enemies = this.enemyCombatantHistory;
          }
          const nonSummons = (enemies || []).filter(
            (e) => e && !(typeof e.isSummon === "function" && e.isSummon())
          );
          const list = nonSummons.length ? nonSummons : enemies || [];
          const enemyNames = list.map((e) => e && e.name).filter(Boolean);
          const enemyClasses = list
            .map((e) => e && e.constructor && e.constructor.name)
            .filter(Boolean);
          const enemyBusts = list.map((e) => {
            if (!e) return "";
            if (typeof e.bust === "string") return e.bust;
            if (typeof e.image === "string") return e.image;
            return "";
          });
          const enemyAppearances = list.map((e) => {
            try {
              if (e && typeof e.shortDescription === "function") {
                return String(e.shortDescription() || "").replace(/<[^>]*>/g, "").slice(0, 260);
              }
            } catch {
              // ignore
            }
            return "";
          });
          const outcome = args[0] === true ? "surrendered" : "finished";
          self.postCombatInfo = {
            active: true,
            outcome,
            enemyNames,
            enemyClasses,
            enemyBusts,
            enemyAppearances,
            location: String(self.win.currentLocation || ""),
            finishedAt: Date.now(),
          };
          if (typeof self.onCombatFinished === "function") {
            self.onCombatFinished(self.postCombatInfo);
          }
        } catch {
          // never interfere with CoC2 combat flow
        }
        return origFinish.apply(this, args);
      };

      // Note: Do NOT wipe postCombatInfo inside cleanupCombat()!
      // CoC2 calls cleanupCombat() inside victoryFunc() right BEFORE showing the
      // post-victory choice screen ("Leave" / "Approach" / etc.). We keep postCombatInfo
      // available until the player returns to normal exploration (canOptions === true)
      // or changes location.
      this._combatHooked = true;
      return true;
    }

    isInPostCombatScene() {
      if (!this.postCombatInfo.active) return false;
      const ui = this.win.ui;
      const inCombat = Boolean(this.win.CombatManager && this.win.CombatManager.inCombat);
      const canOptions = Boolean(ui && ui.state && ui.state.canOptions);
      const sameLocation =
        !this.postCombatInfo.location ||
        String(this.win.currentLocation || "") === this.postCombatInfo.location;

      // Once player returns to normal room exploration menu (canOptions === true) or leaves the room,
      // the post-combat scene has concluded.
      if (!inCombat && (canOptions || !sameLocation)) {
        this.postCombatInfo.active = false;
        return false;
      }
      return true;
    }

    /**
     * Resolves a display name, bust key, or enemy class name to a known profile or CHARS entry.
     */
    resolveActorByName(rawName, enemyClassName = "") {
      const name = String(rawName || "").trim();
      const lower = name.toLowerCase();
      const lowerClass = String(enemyClassName || "").toLowerCase();
      const profiles = this.getProfiles() || {};

      // 1. Direct or alias/combatAlias/enemyClasses match in 274 profiles
      for (const [id, prof] of Object.entries(profiles)) {
        if (lower && id === lower) {
          return { charId: id, displayName: prof.base?.displayName || name, matchedBy: "profile_id" };
        }
        const candidates = [
          prof.base?.displayName,
          ...(prof.linkedIds || []),
          ...(prof.aliases || []),
          ...(prof.combatAliases || []),
        ]
          .filter(Boolean)
          .map((x) => String(x).toLowerCase());
        if (lower && candidates.includes(lower)) {
          return { charId: id, displayName: name || prof.base?.displayName, matchedBy: "profile_alias" };
        }
        if (
          lowerClass &&
          Array.isArray(prof.enemyClasses) &&
          prof.enemyClasses.some((c) => String(c).toLowerCase() === lowerClass)
        ) {
          return { charId: id, displayName: name || prof.base?.displayName, matchedBy: "enemy_class" };
        }
      }

      // 2. Match against live window.CHARS
      const chars = this.win.CHARS || {};
      for (const [id, c] of Object.entries(chars)) {
        if (!c || typeof c !== "object") continue;
        if (lower && (id.toLowerCase() === lower || String(c.name || "").toLowerCase() === lower)) {
          return { charId: id.toLowerCase(), displayName: c.name || name, matchedBy: "chars" };
        }
      }

      // 3. Universal fallback ID for brand-new or generic scene NPCs
      const slug = slugify(name || enemyClassName || "stranger");
      return {
        charId: `scene:${slug}`,
        displayName: name || enemyClassName || "Stranger",
        matchedBy: "fallback",
      };
    }

    _matchBustToActors(imageState) {
      const stems = extractBustStems(imageState);
      if (!stems.length) return [];
      const profiles = this.getProfiles() || {};
      const chars = this.win.CHARS || {};
      const found = [];
      const seen = new Set();

      for (const stem of stems) {
        // Direct match in profiles
        if (profiles[stem] && !seen.has(stem)) {
          seen.add(stem);
          found.push({
            charId: stem,
            displayName: profiles[stem].base?.displayName || stem,
            matchedBy: "bust",
          });
          continue;
        }
        // LinkedId or alias match in profiles
        let matched = false;
        for (const [id, prof] of Object.entries(profiles)) {
          const aliases = [
            ...(prof.linkedIds || []),
            ...(prof.aliases || []),
            ...(prof.combatAliases || []),
          ]
            .filter(Boolean)
            .map((x) => slugify(x));
          if (aliases.includes(stem) && !seen.has(id)) {
            seen.add(id);
            found.push({
              charId: id,
              displayName: prof.base?.displayName || id,
              matchedBy: "bust_alias",
            });
            matched = true;
            break;
          }
        }
        if (matched) continue;

        // Match in window.CHARS
        for (const [id, c] of Object.entries(chars)) {
          if (!c || typeof c !== "object") continue;
          if ((id.toLowerCase() === stem || slugify(c.name) === stem) && !seen.has(id.toLowerCase())) {
            seen.add(id.toLowerCase());
            found.push({
              charId: id.toLowerCase(),
              displayName: c.name || id,
              matchedBy: "bust_chars",
            });
            break;
          }
        }
      }
      return found;
    }

    _matchButtonCallbacksToActors(buttons) {
      if (!Array.isArray(buttons) || !buttons.length) return [];
      const profiles = this.getProfiles() || {};
      const found = [];
      const seen = new Set();
      for (const b of buttons) {
        if (!b || b.disable || typeof b.func !== "function") continue;
        const fnName = String(b.func.name || "").toLowerCase();
        if (!fnName) continue;
        for (const [id, prof] of Object.entries(profiles)) {
          if (id.length < 3 || seen.has(id)) continue;
          if (fnName.startsWith(id) || fnName.includes(`_${id}`) || fnName.endsWith(id)) {
            seen.add(id);
            found.push({
              charId: id,
              displayName: prof.base?.displayName || id,
              matchedBy: "button_callback",
            });
          }
        }
      }
      // Only trust callback heuristic when it uniquely identifies 1-2 speakers (not a town room with 10 NPC buttons)
      return found.length <= 2 ? found : [];
    }

    /**
     * Detects active speakers in the current CoC2 scene using a 5-tier priority waterfall:
     * 1. ui.state.rightHeader (parsed via Parser.parse)
     * 2. ui.state.image (active bust portrait key)
     * 3. Post-combat enemy snapshot (victory/defeat screen AND post-victory choice screen)
     * 4. 1:1 scene button callback heuristic (when not in room exploration menu)
     * 5. Active party companions (when exploring wilderness/camp/town)
     */
    detectCurrentSpeakers() {
      const win = this.win;
      const ui = win.ui;
      const detected = [];
      const seen = new Set();
      const canOptions = Boolean(ui && ui.state && ui.state.canOptions);

      const addUnique = (actor) => {
        if (!actor || !actor.charId || seen.has(actor.charId)) return;
        seen.add(actor.charId);
        detected.push(actor);
      };

      // 1. ui.state.rightHeader (primary CoC2 speaker header)
      const rawHeader = ui && ui.state ? ui.state.rightHeader : "";
      const header = parseHeader(win, rawHeader);
      if (header) {
        for (const p of splitMultiNames(header)) {
          addUnique(this.resolveActorByName(p));
        }
      }

      // 2. ui.state.image (bust portrait — catches 1:1 NPCs & post-combat scenes without showName)
      if (detected.length === 0 && ui && ui.state && ui.state.image) {
        for (const a of this._matchBustToActors(ui.state.image)) {
          addUnique(a);
        }
      }

      // 3. Post-combat enemies (both Victory/Defeat button AND post-victory choice screen)
      if (detected.length === 0 && this.isInPostCombatScene()) {
        const names = this.postCombatInfo.enemyNames;
        const classes = this.postCombatInfo.enemyClasses;
        const busts = this.postCombatInfo.enemyBusts || [];
        const appearances = this.postCombatInfo.enemyAppearances || [];
        const activeImg = Array.isArray(ui?.state?.image) ? ui.state.image[0] || "" : ui?.state?.image || "";
        for (let i = 0; i < Math.max(names.length, classes.length); i++) {
          const resolved = this.resolveActorByName(names[i] || classes[i], classes[i] || "");
          addUnique({
            ...resolved,
            sourceKind: resolved.matchedBy === "fallback" ? "combat" : "boss",
            enemyClass: classes[i] || "",
            bustKey: busts[i] || activeImg || "",
            appearanceSnapshot: appearances[i] || "",
          });
        }
      }

      // 4. 1:1 interaction button callback heuristic (only when inside an NPC submenu, i.e. !canOptions)
      if (detected.length === 0 && !canOptions && ui && ui.state && ui.state.buttons) {
        for (const a of this._matchButtonCallbacksToActors(ui.state.buttons)) {
          addUnique(a);
        }
      }

      // 5. Active party companions (wilderness exploration, camp, town with companions)
      if (detected.length === 0 && win.PlayerParty && Array.isArray(win.PlayerParty.members)) {
        const pc = win.pc || (win.CHARS && win.CHARS.pc);
        for (const m of win.PlayerParty.members) {
          if (!m || m === pc) continue;
          addUnique(this.resolveActorByName(m.name || ""));
        }
      }

      return detected;
    }

    /**
     * Returns characters available to invite into group chat (active party + known profiles).
     */
    getInvitableCharacters() {
      const win = this.win;
      const list = [];
      const seen = new Set();
      const pc = win.pc || (win.CHARS && win.CHARS.pc);

      if (win.PlayerParty && Array.isArray(win.PlayerParty.members)) {
        for (const m of win.PlayerParty.members) {
          if (!m || m === pc) continue;
          const resolved = this.resolveActorByName(m.name || "");
          if (!seen.has(resolved.charId)) {
            seen.add(resolved.charId);
            list.push({ ...resolved, group: "Party" });
          }
        }
      }

      const profiles = this.getProfiles() || {};
      for (const [id, prof] of Object.entries(profiles)) {
        if (seen.has(id)) continue;
        seen.add(id);
        list.push({
          charId: id,
          displayName: prof.base?.displayName || id,
          group: "Profiles",
        });
      }
      return list;
    }

    /**
     * Determines whether AI dialogue can safely open right now.
     */
    getAvailability(uiAdapter) {
      if (!uiAdapter || !uiAdapter.isReady()) {
        return { allowed: false, reason: "Game UI is not ready yet." };
      }
      if (uiAdapter.isBlockingOverlayOpen()) {
        return { allowed: false, reason: "Close the current game menu/modal first." };
      }
      const inCombat = Boolean(this.win.CombatManager && this.win.CombatManager.inCombat);
      if (inCombat && !this.isInPostCombatScene()) {
        return { allowed: false, reason: "Unavailable during active combat turns." };
      }
      return { allowed: true, reason: "" };
    }
  }

  return { SceneDetector, splitMultiNames, extractBustStems };
});
