(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../core/world-sim.js"));
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.WorldSimAdapter = factory(root.Coc2AI.WorldSim);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (WorldSimMod) {
  "use strict";

  const IGNORED_BUTTON_TITLES = new Set([
    "north",
    "south",
    "east",
    "west",
    "explore",
    "rest",
    "sleep",
    "wait",
    "back",
    "leave",
    "next",
    "camp",
    "masturbate",
    "inventory",
    "items",
    "quests",
    "appearance",
    "stats",
    "level up",
    "perks",
    "spells",
    "talk",
    "shop",
    "buy",
    "sell",
    "ascend",
    "descend",
    "save",
    "load",
    "options",
    "menu",
    "approach",
    "walk away",
    "relocate",
    "talk (ai)",
  ]);

  function cleanLabel(raw) {
    return String(raw || "")
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * CoC2 Runtime Adapter for Phase E World Simulation.
   *
   * Strictly read-only toward vanilla CoC2 globals (`RoomManager`, `CHARS`, `ui.state`, `timestamp`).
   * - Builds unified spatial graph (all vanilla towns + 17 Underfort rooms bridged at WAYFORT_R8 <-> UF_R8)
   * - Passively observes NPCs in visited rooms across all towns
   * - Drives 0-token WorldSim ticks when `window.timestamp` advances (0 CPU while document.hidden)
   * - Renders subtle non-blocking indicators:
   *   1) `👁️ Past Event` pill when the current cell has unviewed off-screen events
   *   2) `🩸 Wayfort Subversion` banner when conspiracy takeover is ready inside Wayfort/Underfort
   */
  class WorldSimAdapter {
    constructor({
      win,
      worldSim,
      residentStore,
      memoryStore,
      underfortAdapter,
      sceneDetector,
      getProfiles,
      getSettings,
      onOpenEchoEvents,
      onStartConfrontation,
    }) {
      this.win = win || window;
      this.worldSim = worldSim;
      this.residentStore = residentStore || null;
      this.memoryStore = memoryStore || null;
      this.underfortAdapter = underfortAdapter || null;
      this.sceneDetector = sceneDetector || null;
      this.getProfiles = getProfiles || (() => ({}));
      this.getSettings = getSettings || (() => ({}));
      this.onOpenEchoEvents = onOpenEchoEvents || (() => {});
      this.onStartConfrontation = onStartConfrontation || (() => {});

      this._cachedGraph = null;
      this._cachedRoomCount = -1;
      this._timer = null;
      this._echoPill = null;
      this._subversionBanner = null;
    }

    getGraph() {
      const rm = this.win && (this.win.RoomManager?.rooms || this.win.rooms);
      const count = rm && typeof rm === "object" ? Object.keys(rm).length : 0;
      if (!this._cachedGraph || count !== this._cachedRoomCount) {
        this._cachedGraph = WorldSimMod.buildUnifiedSpatialGraph(rm || null);
        this._cachedRoomCount = count;
      }
      return this._cachedGraph;
    }

    getCurrentRoomId() {
      if (this.underfortAdapter && this.underfortAdapter.inUnderfort) {
        return this.underfortAdapter.currentRoomId || "UF_R8";
      }
      return String((this.win && this.win.currentLocation) || "");
    }

    getProximityContext(maxHops = 3) {
      if (!this.worldSim) return null;
      const roomId = this.getCurrentRoomId();
      if (!roomId) return null;
      return this.worldSim.getProximityContext(this.getGraph(), roomId, {
        residentStore: this.residentStore,
        maxHops,
      });
    }

    getUnseenEventsHere({ onlyUnviewed = true } = {}) {
      if (!this.worldSim) return [];
      const roomId = this.getCurrentRoomId();
      if (!roomId) return [];
      return this.worldSim.getEventsForRoom(roomId, { onlyUnviewed });
    }

    /**
     * Passively observes NPCs visible in the current vanilla CoC2 room (exploration menu buttons
     * or active 1:1 scene header) and records their location in `worldSim.npcLocations`.
     */
    observeCurrentRoom() {
      if (!this.worldSim || !this.win) return 0;
      if (this.underfortAdapter && this.underfortAdapter.inUnderfort) return 0;

      const roomId = String(this.win.currentLocation || "").trim();
      if (!roomId) return 0;

      const graph = this.getGraph();
      const roomNode = graph[roomId];
      const roomName = roomNode ? roomNode.name : roomId;
      const areaKey = roomNode ? roomNode.areaKey : "";
      const ts = Number(this.win.timestamp || 0);
      const profiles = this.getProfiles() || {};
      const chars = this.win.CHARS || {};
      const ui = this.win.ui;
      if (!ui || !ui.state) return 0;

      const observed = new Map(); // charId -> displayName
      const tryMatchName = (rawName, fnName = "") => {
        const clean = cleanLabel(rawName);
        const lower = clean.toLowerCase();
        if (!lower || lower.length < 2 || IGNORED_BUTTON_TITLES.has(lower)) return;

        // Match against 274 profiles first
        for (const [id, prof] of Object.entries(profiles)) {
          const names = [
            id,
            prof.base?.displayName,
            ...(prof.linkedIds || []),
            ...(prof.aliases || []),
          ]
            .filter(Boolean)
            .map((x) => String(x).toLowerCase());
          if (names.includes(lower)) {
            observed.set(id, prof.base?.displayName || clean);
            return;
          }
        }
        // Match against live window.CHARS
        for (const [id, c] of Object.entries(chars)) {
          if (!c || typeof c !== "object") continue;
          const lid = id.toLowerCase();
          if (lid === "pc" || lid === "champ") continue;
          if (lid === lower || String(c.name || "").toLowerCase() === lower) {
            observed.set(lid, c.name || clean);
            return;
          }
        }
        // Callback name fallback when button looks like an NPC name
        const lowFn = String(fnName || "").toLowerCase();
        if (lowFn) {
          for (const [id, prof] of Object.entries(profiles)) {
            if (id.length >= 4 && (lowFn.startsWith(id) || lowFn.includes(`_${id}`))) {
              observed.set(id, prof.base?.displayName || clean);
              return;
            }
          }
        }
      };

      // 1. In room exploration screen (`canOptions === true`), scan non-navigation buttons for NPCs in this room
      if (ui.state.canOptions && Array.isArray(ui.state.buttons)) {
        for (const btn of ui.state.buttons) {
          if (!btn || btn.disable) continue;
          const fnName = typeof btn.func === "function" ? btn.func.name || "" : "";
          tryMatchName(btn.title, fnName);
        }
      }

      // 2. If currently talking 1:1 with an NPC (non-combat) inside a town/Wayfort room, observe them here too
      const inCombat = Boolean(this.win.CombatManager && this.win.CombatManager.inCombat);
      if (!inCombat && ui.state.rightHeader && this.sceneDetector) {
        const header = cleanLabel(ui.state.rightHeader);
        if (header) {
          for (const part of header.split(/\s*(?:&|\band\b|,)\s*/i)) {
            tryMatchName(part);
          }
        }
      }

      // Exclude active traveling party members from being anchored to random visited rooms
      const partyIds = new Set();
      if (this.win.PlayerParty && Array.isArray(this.win.PlayerParty.members)) {
        for (const m of this.win.PlayerParty.members) {
          if (!m) continue;
          for (const [id, c] of Object.entries(chars)) {
            if (c === m) partyIds.add(id.toLowerCase());
          }
        }
      }

      let count = 0;
      for (const [charId, displayName] of observed.entries()) {
        if (partyIds.has(charId)) continue;
        // Skip overwriting Underfort residents' roaming room unless not yet tracked
        if (this.residentStore && this.residentStore.getByCharId(charId)) continue;
        this.worldSim.observeNpcLocation({
          charId,
          displayName,
          roomId,
          roomName,
          areaKey,
          timestamp: ts,
        });
        count++;
      }

      // 3. When inside Wayfort surface, passively detect vanilla CHARS whose `.around()` is true
      //    so Wayfort-dwelling demons & companions are automatically tracked even before visiting every room.
      if (WorldSimMod.isWayfortRoomId(roomId)) {
        for (const [rawId, c] of Object.entries(chars)) {
          if (!c || typeof c !== "object") continue;
          const cid = rawId.toLowerCase();
          if (cid === "pc" || cid === "champ" || partyIds.has(cid)) continue;
          if (this.residentStore && this.residentStore.getByCharId(cid)) continue;
          if (this.worldSim.npcLocations[cid]?.isWayfort) continue;
          let isAround = false;
          if (typeof c.around === "function") {
            try {
              isAround = Boolean(c.around());
            } catch {
              isAround = false;
            }
          }
          if (isAround) {
            const fallbackRoom = graph.WAYFORT_P8 ? "WAYFORT_P8" : roomId;
            this.worldSim.observeNpcLocation({
              charId: cid,
              displayName: profiles[cid]?.base?.displayName || c.name || cid,
              roomId: fallbackRoom,
              roomName: graph[fallbackRoom]?.name || "Wayfort",
              areaKey: "WAYFORT",
              timestamp: ts,
            });
            count++;
          }
        }
      }

      return count;
    }

    /**
     * Runs one poll cycle: observe current room -> advance simulation if timestamp moved -> refresh indicators.
     */
    pollOnce() {
      if (!this.worldSim || !this.win) return;
      if (this.win.document && this.win.document.hidden) return; // Zero CPU while minimized!

      this.observeCurrentRoom();

      const settings = (this.getSettings() || {}).worldSim || {};
      const ts = Number(this.win.timestamp || 0);
      const res = this.worldSim.advanceToTimestamp(ts, {
        graph: this.getGraph(),
        residentStore: this.residentStore,
        profiles: this.getProfiles() || {},
        chars: this.win.CHARS || {},
        emergentCards: (this.memoryStore && this.memoryStore.emergentCards) || {},
        settings,
      });

      if (res.ticksRun > 0 && this.underfortAdapter && this.underfortAdapter.inUnderfort) {
        // Refresh Underfort room view if roaming or unseen events changed while inside Underfort
        if (!this.underfortAdapter.focusedResidentId) {
          this.underfortAdapter.renderRoom();
        }
      }

      this.refreshIndicators();
    }

    /**
     * Manual GM/Test trigger to simulate +N hours immediately without modifying vanilla window.timestamp.
     */
    forceSimulateHours(hours = 6) {
      if (!this.worldSim) return { ticksRun: 0, eventsCreated: [] };
      const settings = (this.getSettings() || {}).worldSim || {};
      const baseTs =
        this.worldSim.lastTickTimestamp !== null
          ? this.worldSim.lastTickTimestamp
          : Number((this.win && this.win.timestamp) || 0);
      const nextTs = baseTs + Math.max(1, Number(hours || 6)) * 60;
      const evs = this.worldSim.runSingleTick({
        timestamp: nextTs,
        tickHours: Math.max(1, Number(hours || 6)),
        graph: this.getGraph(),
        residentStore: this.residentStore,
        profiles: this.getProfiles() || {},
        chars: (this.win && this.win.CHARS) || {},
        emergentCards: (this.memoryStore && this.memoryStore.emergentCards) || {},
        settings,
      });
      this.worldSim.lastTickTimestamp = nextTs;
      this.worldSim._notify();
      this.refreshIndicators();
      return { ticksRun: 1, eventsCreated: evs };
    }

    mountIndicators() {
      const doc = this.win && this.win.document;
      if (!doc) return;

      if (!this._echoPill) {
        const wrap = doc.createElement("div");
        wrap.setAttribute("data-coc2-ai-mod", "true");
        wrap.style.cssText =
          "position:fixed;right:14px;bottom:86px;z-index:99978;display:none;" +
          "align-items:center;gap:4px;font-family:system-ui,-apple-system,sans-serif;";
        wrap.innerHTML = `
          <button type="button" data-act="open-echo" style="background:rgba(46,24,58,0.95);color:#f3c6ff;border:1px solid rgba(210,130,255,0.65);border-radius:999px;padding:6px 13px;font-size:12px;font-weight:700;cursor:pointer;box-shadow:0 3px 14px rgba(0,0,0,0.55);">👁️ Past Event</button>
          <button type="button" data-act="dismiss-echo" title="Dismiss past events in this room without viewing" style="background:rgba(46,24,58,0.95);color:#e6b8ff;border:1px solid rgba(210,130,255,0.55);border-radius:999px;width:26px;height:26px;font-size:13px;font-weight:700;cursor:pointer;box-shadow:0 3px 12px rgba(0,0,0,0.5);line-height:1;">×</button>
        `;
        wrap.querySelector('[data-act="open-echo"]').addEventListener("click", () => {
          const evs = this.getUnseenEventsHere({ onlyUnviewed: false });
          if (evs.length) this.onOpenEchoEvents(evs);
        });
        wrap.querySelector('[data-act="dismiss-echo"]').addEventListener("click", () => {
          const roomId = this.getCurrentRoomId();
          if (roomId && this.worldSim) {
            this.worldSim.dismissRoomEvents(roomId);
            if (this.underfortAdapter && this.underfortAdapter.inUnderfort && !this.underfortAdapter.focusedResidentId) {
              this.underfortAdapter.renderRoom();
            }
            this.refreshIndicators();
          }
        });
        doc.body.appendChild(wrap);
        this._echoPill = wrap;
      }

      if (!this._subversionBanner) {
        const banner = doc.createElement("div");
        banner.setAttribute("data-coc2-ai-mod", "true");
        banner.style.cssText =
          "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99982;display:none;" +
          "max-width:min(680px,calc(100vw - 28px));background:linear-gradient(135deg,rgba(45,12,24,0.97),rgba(24,14,32,0.97));" +
          "color:#ffe6ec;border:1px solid rgba(226,82,118,0.78);border-radius:10px;padding:10px 14px;" +
          "box-shadow:0 10px 30px rgba(0,0,0,0.75);font-family:system-ui,-apple-system,sans-serif;font-size:13px;" +
          "align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;";
        banner.innerHTML = `
          <div>
            <strong style="color:#ff8fa8;">🩸 Wayfort Subversion — The Cabal Makes Its Move</strong>
            <div style="font-size:12px;color:#e7c2cc;margin-top:2px;" data-role="sub-desc">
              Demonic conspirators and their corrupted allies have gathered in the shadows to confront you.
            </div>
          </div>
          <div style="display:flex;gap:6px;flex:0 0 auto;">
            <button type="button" data-act="confront" style="background:#b83355;color:#fff;border:1px solid #ff8fa8;border-radius:6px;padding:6px 11px;font-size:12px;font-weight:700;cursor:pointer;">⚡ Confront / Listen</button>
            <button type="button" data-act="later" style="background:#261a2c;color:#d6c0ca;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:6px 10px;font-size:12px;cursor:pointer;">Later</button>
          </div>
        `;
        banner.querySelector('[data-act="confront"]').addEventListener("click", () => {
          this.triggerConfrontation();
        });
        banner.querySelector('[data-act="later"]').addEventListener("click", () => {
          this.worldSim.dismissTakeoverBanner(Number(this.win.timestamp || 0));
          this.refreshIndicators();
        });
        doc.body.appendChild(banner);
        this._subversionBanner = banner;
      }

      if (this.worldSim) {
        this.worldSim.onChange(() => this.refreshIndicators());
      }
    }

    triggerConfrontation() {
      if (!this.worldSim) return false;
      const roster = this.worldSim.getConfrontationRoster({
        residentStore: this.residentStore,
        graph: this.getGraph(),
      });
      if (!roster.length) return false;
      this.worldSim.dismissTakeoverBanner(Number((this.win && this.win.timestamp) || 0));
      this.refreshIndicators();
      this.onStartConfrontation(roster, {
        roomId: this.getCurrentRoomId(),
        subversionProgress: this.worldSim.conspiracy.subversionProgress,
        roster,
      });
      return true;
    }

    refreshIndicators() {
      if (!this.worldSim) return;
      const inCombat = Boolean(this.win && this.win.CombatManager && this.win.CombatManager.inCombat);
      const roomId = this.getCurrentRoomId();
      const ts = Number((this.win && this.win.timestamp) || 0);

      if (this._echoPill) {
        const unviewed = inCombat ? [] : this.getUnseenEventsHere({ onlyUnviewed: true });
        if (unviewed.length > 0) {
          const openBtn = this._echoPill.querySelector('[data-act="open-echo"]');
          if (openBtn) openBtn.textContent = `👁️ Past Event Here (${unviewed.length})`;
          this._echoPill.style.display = "inline-flex";
        } else {
          this._echoPill.style.display = "none";
        }
      }

      if (this._subversionBanner) {
        const showBanner = !inCombat && this.worldSim.shouldShowTakeoverBanner(roomId, ts);
        this._subversionBanner.style.display = showBanner ? "flex" : "none";
        if (showBanner) {
          const roster = this.worldSim.getConfrontationRoster({
            residentStore: this.residentStore,
            graph: this.getGraph(),
          });
          const names = roster.map((r) => r.displayName).join(", ");
          const desc = this._subversionBanner.querySelector('[data-role="sub-desc"]');
          if (desc && names) {
            desc.textContent = `${names} have closed ranks in Wayfort, waiting to press their demand.`;
          }
        }
      }
    }

    startWatcher() {
      this.mountIndicators();
      if (this._timer) return;
      this._timer = setInterval(() => this.pollOnce(), 3000);
      this.pollOnce();
    }

    resetOnLoad() {
      this._cachedGraph = null;
      this._cachedRoomCount = -1;
      this.refreshIndicators();
    }
  }

  return { WorldSimAdapter };
});
