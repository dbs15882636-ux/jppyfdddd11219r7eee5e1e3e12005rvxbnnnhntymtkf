(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../core/underfort-map.js"), require("./ui-adapter.js"));
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.UnderfortAdapter = factory(root.Coc2AI.UnderfortMap, root.Coc2AI.UIAdapter);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (UnderfortMap, UIAdapterMod) {
  "use strict";

  const escapeHtml = UIAdapterMod.escapeForCoC2Parser;

  // CoC2 native directional button slots so WASD works natively!
  const DIR_SLOTS = {
    north: 6,
    east: 12,
    south: 11,
    west: 10,
  };
  const RESIDENT_SLOTS = [0, 1, 2, 3, 4, 5, 7, 8, 9];

  /**
   * Virtual Underfort Sub-Map Adapter.
   *
   * NEVER mutates RoomManager.rooms, currentLocation, or CHARS.
   * Captures vanilla ui.state before entry and restores it cleanly on exit.
   */
  const ROOM_ACTIVITY_BLURBS = {
    UF_R8: {
      resident: "stands watch near the flickering iron sconces, greeting you with a nod as your boots echo on the stone stairs.",
      captive: "lingers behind the heavy wrought-iron bars of the holding cell, watching your approach through the torchlight.",
    },
    UF_P8: {
      resident: "relaxes beside the warm amber braziers of the Grand Hall, taking in the quiet grandeur of the vaulted chamber.",
      captive: "sits under light guard near the hall's stone pillars, glancing up as you pass.",
    },
    UF_R10: {
      resident: "has made themselves comfortable among the plush rugs and soft lantern light of the Living Quarters.",
      captive: "rests quietly in a secured corner of the quarters, looking up when the door creaks open.",
    },
    UF_R12: {
      resident: "tends to the simmering cauldron and spice racks, filling the kitchen with a warm, savory aroma.",
      captive: "waits near the hearth table, watching the flickering kitchen fire.",
    },
    UF_P10: {
      resident: "lounges at the long timber table with a mug in hand, ready to trade stories over a meal.",
      captive: "sits quietly at the far end of the mess bench.",
    },
    UF_J14: {
      resident: "unwinds in the warm steam rising from the subterranean spring.",
      captive: "rests beside the warm stone basin, bathed in soft lantern glow.",
    },
    UF_L12: {
      resident: "practices stances beside the wooden sparring dummies and weapon racks.",
      captive: "is secured near the heavy timber stockades, eyeing you warily.",
    },
  };

  function buildResidentBlurb(rec, roomId) {
    const custom = ROOM_ACTIVITY_BLURBS[roomId];
    const mode = rec.status === "captive" ? "captive" : "resident";
    if (custom && custom[mode]) return custom[mode];
    return mode === "captive"
      ? "is kept securely within this chamber, looking up as your footsteps draw near."
      : "has settled comfortably into this chamber, pausing to greet you as you enter.";
  }

  class UnderfortAdapter {
    constructor({
      win,
      residentStore,
      memoryStore,
      worldSim,
      getProfiles,
      getSettings,
      onTalkToResident,
      onOpenEchoEvents,
    }) {
      this.win = win || window;
      this.residentStore = residentStore;
      this.memoryStore = memoryStore || null;
      this.worldSim = worldSim || null;
      this.getProfiles = getProfiles || (() => ({}));
      this.getSettings = getSettings || (() => ({}));
      this.onTalkToResident = onTalkToResident || (() => {});
      this.onOpenEchoEvents = onOpenEchoEvents || (() => {});

      this.inUnderfort = false;
      this.currentRoomId = UnderfortMap.ENTRY_ROOM_ID;
      this.focusedResidentId = null;
      this._outerSnapshot = null;
      this._entryPill = null;
      this._pollTimer = null;
    }

    get ui() {
      return this.win && this.win.ui ? this.win.ui : null;
    }

    getContext() {
      if (!this.inUnderfort) return { inUnderfort: false };
      const room = UnderfortMap.getRoom(this.currentRoomId);
      return {
        inUnderfort: true,
        roomId: this.currentRoomId,
        roomName: room ? room.name : this.currentRoomId,
        roomDescription: room ? room.description : "",
      };
    }

    canEnterHere() {
      if (this.inUnderfort) return false;
      const inCombat = Boolean(this.win.CombatManager && this.win.CombatManager.inCombat);
      if (inCombat) return false;

      // Official Wayfort Jail entry: WAYFORT_R8 (Armory & Vault)
      const loc = String(this.win.currentLocation || "");
      return loc === "WAYFORT_R8";
    }

    mountEntryMonitor() {
      const doc = this.win.document;
      if (!doc || this._entryPill) return;

      const pill = doc.createElement("button");
      pill.type = "button";
      pill.setAttribute("data-coc2-ai-mod", "true");
      pill.textContent = "⬇ Descend to Underfort";
      pill.style.cssText =
        "position:fixed;right:14px;bottom:50px;z-index:99979;display:none;" +
        "background:rgba(28,36,54,0.95);color:#f0d28c;border:1px solid rgba(212,175,55,0.6);" +
        "border-radius:999px;padding:6px 13px;font-size:12px;font-weight:700;cursor:pointer;" +
        "box-shadow:0 3px 12px rgba(0,0,0,0.5);font-family:system-ui,-apple-system,sans-serif;";
      pill.addEventListener("click", () => this.enter());
      doc.body.appendChild(pill);
      this._entryPill = pill;

      this._pollTimer = setInterval(() => this.refreshEntryPill(), 800);
    }

    refreshEntryPill() {
      if (!this._entryPill) return;
      this._entryPill.style.display = this.canEnterHere() ? "inline-block" : "none";
    }

    enter(startRoomId = UnderfortMap.ENTRY_ROOM_ID) {
      if (this.inUnderfort || !this.ui || !this.ui.state) return false;
      const st = this.ui.state;
      this._outerSnapshot = {
        preText: st.preText,
        buttons: Array.isArray(st.buttons) ? st.buttons.map((b) => (b ? { ...b } : b)) : [],
        image: Array.isArray(st.image) ? [...st.image] : st.image,
        rightHeader: st.rightHeader,
        saveEnable: st.saveEnable,
        canOptions: st.canOptions,
        showMap: st.showMap,
        author: st.author,
      };
      this.inUnderfort = true;
      this.currentRoomId = UnderfortMap.isValidRoom(startRoomId)
        ? startRoomId
        : UnderfortMap.ENTRY_ROOM_ID;
      this.focusedResidentId = null;
      this.refreshEntryPill();
      this.renderRoom();
      return true;
    }

    exit() {
      if (!this.inUnderfort || !this.ui || !this.ui.state) return false;
      const snap = this._outerSnapshot;
      if (snap) {
        const st = this.ui.state;
        st.preText = snap.preText;
        st.buttons = snap.buttons;
        st.image = snap.image;
        st.rightHeader = snap.rightHeader;
        st.saveEnable = snap.saveEnable;
        st.canOptions = snap.canOptions;
        st.showMap = snap.showMap;
        st.author = snap.author;
      }
      this._outerSnapshot = null;
      this.inUnderfort = false;
      this.focusedResidentId = null;
      this.ui.render();
      this.refreshEntryPill();
      return true;
    }

    resetOnLoad() {
      this._outerSnapshot = null;
      this.inUnderfort = false;
      this.focusedResidentId = null;
      this.currentRoomId = UnderfortMap.ENTRY_ROOM_ID;
      this.refreshEntryPill();
    }

    moveDirection(dir) {
      if (!this.inUnderfort) return false;
      const next = UnderfortMap.move(this.currentRoomId, dir);
      if (!next) return false;
      this.currentRoomId = next.id;
      this.focusedResidentId = null;
      this.renderRoom();
      return true;
    }

    _clearButtons() {
      if (typeof this.ui.clearMenu === "function") this.ui.clearMenu();
      else this.ui.state.buttons = [];
    }

    _addButton(slot, title, func, ttH = "", ttB = "") {
      if (typeof this.ui.addButton === "function") {
        this.ui.addButton(slot, title, func, ttH, ttB);
      } else {
        this.ui.state.buttons[slot] = { title, func, disable: false, ttH, ttB };
      }
    }

    renderRoom() {
      if (!this.inUnderfort || !this.ui) return;
      const room = UnderfortMap.getRoom(this.currentRoomId);
      if (!room) return;

      const residentsHere = this.residentStore.getResidentsInRoom(room.id);
      const assignedButAway = this.residentStore
        .getResidentsAssignedToRoom(room.id)
        .filter((r) => (r.roamRoomId || r.roomId) !== room.id);
      const byRoom = this.residentStore.getResidentsByRoomMap();
      const svg = UnderfortMap.renderMinimapSvg(room.id, byRoom);
      const gmView = Boolean(this.getSettings()?.worldSim?.gmView);
      const WorldSimMod = this.win.Coc2AI && this.win.Coc2AI.WorldSim;

      const authLabels = {
        strict_captive: "Strict Captive",
        lax_captive: "Lax Captive",
        free_resident: "Free Resident",
        trusted_aide: "Trusted Aide",
      };

      const residentListHtml = residentsHere.length
        ? residentsHere
            .map((r) => {
              const blurb = buildResidentBlurb(r, room.id);
              const authKey = r.authority || (r.status === "captive" ? "strict_captive" : "free_resident");
              const authLabel = authLabels[authKey] || (r.status === "captive" ? "Captive" : "Resident");
              const corr = this.worldSim ? this.worldSim.getCorruption(r.charId) : null;
              const isTag = this.worldSim ? this.worldSim.isCorruptor(r.charId) : false;
              const stageInfo =
                corr && WorldSimMod && WorldSimMod.getCorruptionStageInfo
                  ? WorldSimMod.getCorruptionStageInfo(corr.value)
                  : null;
              const gmBadge =
                gmView && (isTag || (corr && corr.value > 0))
                  ? ` <span style="color:#ff8fa8;font-size:0.85em;">&#91;${isTag ? "🔥 Corruptor" : `Corruption ${corr.value}/100 · ${stageInfo ? stageInfo.label : ""}`}&#93;</span>`
                  : "";
              const subtleHint =
                !gmView && stageInfo && stageInfo.rumorHint
                  ? ` <em style="color:#c9a6d8;">(${escapeHtml(r.displayName)} ${escapeHtml(stageInfo.rumorHint)})</em>`
                  : "";
              return (
                `<p style="margin:6px 0;"><strong>${escapeHtml(r.displayName)}</strong> ` +
                `<span style="color:${r.status === "captive" ? "#ff9e9e" : "#9ee6b8"};font-size:0.9em;">(${escapeHtml(authLabel)})</span>${gmBadge} ` +
                `${escapeHtml(blurb)}${subtleHint}` +
                `${r.notes ? ` <em style="color:#a9b6cc;">&#91;${escapeHtml(r.notes)}&#93;</em>` : ""}</p>`
              );
            })
            .join("") +
          (residentsHere.length >= 2
            ? `<p style="color:#c5cfdf;font-style:italic;margin-top:8px;">Quiet conversation drifts between the occupants, lending the subterranean hall a lived-in warmth.</p>`
            : "")
        : `<p style="color:#9aa7bd;font-style:italic;">Only the crackle of the wall sconces and distant echoes answer your footsteps here.</p>`;

      const awayHtml = assignedButAway.length
        ? `<p style="color:#8ea0bd;font-size:0.88em;margin-top:6px;"><em>Out wandering Wayfort:</em> ${assignedButAway
            .map((r) => `${escapeHtml(r.displayName)} (${escapeHtml(r.roamRoomId || "")})`)
            .join(", ")}</p>`
        : "";

      const cellEvents = this.worldSim
        ? this.worldSim.getEventsForRoom(room.id, { onlyUnviewed: false })
        : [];
      const unviewedCount = cellEvents.filter((e) => !e.viewed).length;
      const echoHtml =
        unviewedCount > 0
          ? `<p style="color:#e4b5ff;font-size:0.9em;margin-top:8px;">👁️ <em>A lingering trace of unseen events hangs over this chamber (${unviewedCount} new). Click <strong>Echo Scene</strong> to glimpse what happened while you were away.</em></p>`
          : "";

      const html =
        `<div style="display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap;margin-bottom:12px;">` +
        `<div style="flex:1;min-width:260px;">` +
        `<h2 style="color:#f0d28c;margin:0 0 6px 0;">Wayfort Underfort — ${escapeHtml(room.name)}</h2>` +
        `<p>${escapeHtml(room.description)}</p>` +
        `<div style="margin-top:10px;padding-top:8px;border-top:1px dashed rgba(212,175,55,0.28);">` +
        `${residentListHtml}${awayHtml}${echoHtml}` +
        `</div>` +
        `<p style="color:#9aa7bd;font-size:0.86em;margin-top:10px;">Use WASD or directional buttons to explore. Ascend at Entrance &amp; Holding Cells before saving.</p>` +
        `</div>` +
        `<div style="flex:0 0 auto;background:rgba(12,15,24,0.85);border:1px solid rgba(212,175,55,0.4);border-radius:8px;padding:8px;">` +
        `<div style="font-size:11px;color:#d4af37;text-align:center;margin-bottom:4px;font-weight:700;">UNDERFORT MAP</div>` +
        `${svg}` +
        `</div>` +
        `</div>`;

      this.ui.state.preText = html;
      this.ui.state.rightHeader = `Underfort: ${room.name}`;
      this.ui.state.image = [];
      this.ui.state.showMap = false;
      this.ui.state.canOptions = false;
      this._clearButtons();

      // Resident buttons
      residentsHere.slice(0, RESIDENT_SLOTS.length).forEach((rec, idx) => {
        const label = rec.status === "captive" ? `${rec.displayName} (C)` : rec.displayName;
        this._addButton(
          RESIDENT_SLOTS[idx],
          label,
          () => this.renderResidentView(rec.residentId),
          rec.displayName,
          `Interact with ${rec.displayName} (${rec.authority || rec.status})`
        );
      });

      // Native N/E/S/W slots for WASD keyboard movement!
      for (const [dir, slot] of Object.entries(DIR_SLOTS)) {
        const nextId = room.exits[dir];
        if (!nextId) continue;
        const nextRoom = UnderfortMap.getRoom(nextId);
        const cap = dir.charAt(0).toUpperCase() + dir.slice(1);
        this._addButton(
          slot,
          cap,
          () => this.moveDirection(dir),
          cap,
          nextRoom ? `Go ${dir} to ${nextRoom.name}` : ""
        );
      }

      // On-demand 3rd-person Echo Vignette button in slot 13 if this chamber has off-screen events
      if (cellEvents.length > 0) {
        this._addButton(
          13,
          unviewedCount > 0 ? `Echo (${unviewedCount})` : "Past Scenes",
          () => this.onOpenEchoEvents(cellEvents),
          "Unseen Past Scenes",
          "Glimpse a 3rd-person flashback of what occurred in this chamber while you were away."
        );
      }

      // Ascend button at Entry Room (slot 14)
      if (room.id === UnderfortMap.ENTRY_ROOM_ID) {
        this._addButton(
          14,
          "Ascend",
          () => this.exit(),
          "Return to Wayfort",
          "Climb back up to Wayfort's Armory & Vault and restore your previous CoC2 screen."
        );
      }

      this.ui.render();
    }

    renderResidentView(residentId) {
      if (!this.inUnderfort || !this.ui) return;
      const rec = this.residentStore.getById(residentId);
      if (!rec) return this.renderRoom();
      this.focusedResidentId = rec.residentId;

      const room = UnderfortMap.getRoom(rec.roamRoomId || rec.roomId) || UnderfortMap.getRoom(rec.roomId);
      const authOrder = ["strict_captive", "lax_captive", "free_resident", "trusted_aide"];
      const authLabels = {
        strict_captive: "Strict Captive (엄격 감금)",
        lax_captive: "Lax Captive (느슨한 감금)",
        free_resident: "Free Resident (자유 주민)",
        trusted_aide: "Trusted Aide (신뢰·권한 부여)",
      };
      const curAuth = rec.authority || (rec.status === "captive" ? "strict_captive" : "free_resident");
      const statusText = authLabels[curAuth] || curAuth;
      const dp = this.memoryStore ? this.memoryStore.getDynamicProfile(rec.charId) : null;
      const m = dp && dp.metrics ? dp.metrics : null;
      const metricHtml = m
        ? `<p><strong>Attitude:</strong> Impression ${m.impression >= 0 ? "+" : ""}${m.impression} | Credibility ${m.credibility >= 0 ? "+" : ""}${m.credibility} | Deference ${m.deference >= 0 ? "+" : ""}${m.deference}</p>`
        : "";

      const WorldSimMod = this.win.Coc2AI && this.win.Coc2AI.WorldSim;
      const profiles = this.getProfiles() || {};
      const actorInfo = {
        profile: profiles[rec.charId] || null,
        runtimeChar: (this.win.CHARS && this.win.CHARS[rec.charId]) || null,
        resident: rec,
        emergentCard: this.memoryStore ? this.memoryStore.getEmergentCard(rec.charId) : null,
      };
      const isDemon = WorldSimMod && WorldSimMod.isDemonCharacter
        ? WorldSimMod.isDemonCharacter(rec.charId, actorInfo)
        : false;
      const isTaggedCorruptor = this.worldSim ? this.worldSim.isCorruptor(rec.charId) : false;
      const gmView = Boolean(this.getSettings()?.worldSim?.gmView);
      const corr = this.worldSim ? this.worldSim.getCorruption(rec.charId) : null;
      const corrHtml =
        gmView && corr && corr.value > 0
          ? `<p><strong>Corruption (GM):</strong> ${corr.value}/100 (Checkpoint: ${corr.checkpoint})</p>`
          : "";
      const demonHtml = isDemon
        ? `<p><strong>Demon Tag:</strong> ${isTaggedCorruptor ? "🔥 Active Corruption Spreader" : "Inactive (Normal Demon Ally)"}</p>`
        : "";

      const html =
        `<h2 style="color:#f0d28c;margin:0 0 8px 0;">${escapeHtml(rec.displayName)}</h2>` +
        `<p><strong>Authority:</strong> ${escapeHtml(statusText)} | <strong>Chamber:</strong> ${escapeHtml(room ? room.name : rec.roomId)}</p>` +
        `<p>${escapeHtml(rec.displayName)} ${escapeHtml(buildResidentBlurb(rec, rec.roomId))}</p>` +
        (dp && dp.status ? `<p><strong>Bond:</strong> ${escapeHtml(dp.status)}</p>` : "") +
        metricHtml +
        demonHtml +
        corrHtml +
        (rec.originalLocation
          ? `<p><strong>Original Post/Home:</strong> ${escapeHtml(rec.originalLocation)} <em>(Shared identity &amp; memory active)</em></p>`
          : "") +
        (rec.appearanceSnapshot
          ? `<p><strong>Appearance:</strong> ${escapeHtml(rec.appearanceSnapshot)}</p>`
          : "") +
        (rec.notes ? `<p><strong>Notes:</strong> ${escapeHtml(rec.notes)}</p>` : "") +
        `<p style="color:#9aa7bd;font-size:0.9em;margin-top:10px;">Click <strong>Talk (AI)</strong> or press <strong>F8</strong> to converse.</p>`;

      this.ui.state.preText = html;
      this.ui.state.rightHeader = rec.displayName;
      this.ui.state.image = rec.bustKey ? [rec.bustKey] : [];
      this._clearButtons();

      this._addButton(
        0,
        "Talk (AI)",
        () => this.onTalkToResident(rec),
        "AI Dialogue",
        `Start an AI conversation with ${rec.displayName}`
      );

      const nextAuth = authOrder[(authOrder.indexOf(curAuth) + 1) % authOrder.length];
      this._addButton(
        1,
        "Cycle Authority",
        () => {
          this.residentStore.setAuthority(rec.residentId, nextAuth);
          this.renderResidentView(rec.residentId);
        },
        "Change Autonomy / Authority Tier",
        `Switch to: ${authLabels[nextAuth]}`
      );

      this._addButton(
        2,
        "Relocate",
        () => this.renderRelocateMenu(rec.residentId),
        "Move to Another Room",
        "Assign this resident to a different Underfort chamber."
      );

      if (isDemon && this.worldSim) {
        this._addButton(
          3,
          isTaggedCorruptor ? "Untag Corruptor" : "Tag Corruptor",
          () => {
            this.worldSim.setCorruptorTag(rec.charId, !isTaggedCorruptor, actorInfo);
            this.renderResidentView(rec.residentId);
          },
          "Demon Corruption Spreader Tag",
          "Toggle whether this demon actively plots to corrupt Wayfort when 2+ tagged demons have freedom."
        );
      }

      this._addButton(
        14,
        "Back",
        () => {
          this.focusedResidentId = null;
          this.renderRoom();
        },
        "Back to Chamber",
        "Return to the current Underfort room."
      );

      this.ui.render();
    }

    renderRelocateMenu(residentId) {
      const rec = this.residentStore.getById(residentId);
      if (!rec) return this.renderRoom();
      const rooms = UnderfortMap.listRooms();

      this.ui.state.preText =
        `<h2 style="color:#f0d28c;margin:0 0 8px 0;">Relocate ${escapeHtml(rec.displayName)}</h2>` +
        `<p>Choose a chamber in the Underfort (page 1 — full room list also available in F9 → Underfort tab):</p>`;
      this._clearButtons();

      rooms.slice(0, 14).forEach((r, idx) => {
        this._addButton(
          idx,
          r.name.slice(0, 14),
          () => {
            this.residentStore.moveResident(rec.residentId, r.id);
            this.currentRoomId = r.id;
            this.renderResidentView(rec.residentId);
          },
          r.name,
          `Move ${rec.displayName} to ${r.name}`
        );
      });

      this._addButton(14, "Cancel", () => this.renderResidentView(rec.residentId));
      this.ui.render();
    }
  }

  return { UnderfortAdapter, DIR_SLOTS };
});
