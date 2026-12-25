(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("../core/wardrobe-store.js"),
      require("./state-reader.js")
    );
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.WardrobeWatcher = factory(
      root.TiTSAI.WardrobeStore,
      root.TiTSAI.StateReader
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (WardrobeStore, StateReader) {
  "use strict";

  var ALL_SLOTS = WardrobeStore ? WardrobeStore.ALL_SLOTS : StateReader.ALL_SLOTS;

  function getWin(win) {
    if (win && typeof win === "object") return win;
    if (typeof window !== "undefined") return window;
    return globalThis;
  }

  function hasOwn(obj, key) {
    return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function getGlobalFlags(win) {
    var w = getWin(win);
    return w.GLOBAL && typeof w.GLOBAL === "object" ? w.GLOBAL : {};
  }

  function extractSemanticTags(item, globalFlagsMap) {
    var flagInfo = StateReader.extractItemFlagsAndTags(item, globalFlagsMap);
    var mapped =
      WardrobeStore && typeof WardrobeStore.mapItemFlags === "function"
        ? WardrobeStore.mapItemFlags(flagInfo.itemFlags, globalFlagsMap)
        : { tags: [], flagNames: [] };

    var seen = Object.create(null);
    var combined = [];
    var all = flagInfo.tags.concat(mapped.tags || []);
    for (var i = 0; i < all.length; i++) {
      var t = String(all[i] || "").trim().toLowerCase();
      if (t && !seen[t]) {
        seen[t] = true;
        combined.push(t);
      }
    }
    return {
      tags: combined,
      itemFlags: flagInfo.itemFlags,
    };
  }

  function resolveCharObject(chars, charId) {
    if (!chars || typeof chars !== "object" || !charId) return null;
    if (hasOwn(chars, charId)) return chars[charId];
    var upper = String(charId).toUpperCase();
    if (hasOwn(chars, upper)) return chars[upper];
    var lower = String(charId).toLowerCase();
    var keys = Object.keys(chars);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return chars[keys[i]];
    }
    return null;
  }

  function makeVanillaInput(desc) {
    return {
      id: desc.id,
      name: desc.name,
      shortName: desc.shortName,
      longName: desc.longName,
      description: desc.description,
      tooltip: desc.tooltip,
      slot: desc.slot,
      vanillaClassName: desc.vanillaClassName,
      itemFlags: desc.itemFlags,
      tags: desc.tags,
      source: "vanilla",
      instanceKey: desc.instanceKey,
    };
  }

  function createWardrobeWatcher(deps) {
    var cfg = deps && typeof deps === "object" ? deps : {};
    var wardrobeStore = cfg.wardrobeStore || null;
    var lastObservedByOwnerSlot = Object.create(null);
    var lastScanAt = 0;
    var timerId = null;

    function getStore(opts) {
      return (opts && opts.wardrobeStore) || wardrobeStore;
    }

    function scanCreature(ownerId, creature, opts) {
      var options = opts && typeof opts === "object" ? opts : {};
      var store = getStore(options);
      if (!store || !creature || !creature.inventory) {
        return {
          ownerId: String(ownerId || "pc").toLowerCase(),
          storageCount: 0,
          equippedObserved: 0,
          locksTriggered: [],
        };
      }

      var normOwner = String(ownerId || "pc").trim().toLowerCase() || "pc";
      var gFlags = options.globalFlags || getGlobalFlags(options.win);
      var nowTs =
        typeof options.nowTimestamp === "number"
          ? options.nowTimestamp
          : StateReader.readTimeInfo(options.win).timestamp;

      // 1. Scan storage items into WardrobeStore (without altering equipped slots)
      var storageItems = StateReader.readStorageItems(creature, gFlags);
      for (var i = 0; i < storageItems.length; i++) {
        var stItem = storageItems[i];
        var stTags = extractSemanticTags(stItem, gFlags);
        var stInput = makeVanillaInput(stItem);
        stInput.tags = stTags.tags;
        stInput.itemFlags = stTags.itemFlags;
        store.registerItem(normOwner, stInput, { globalFlags: gFlags });
      }

      // 2. Scan equipped slots via observeVanillaEquipped (honoring vanillaLockInitialized / vanillaLockBroken)
      var gear = StateReader.readEquippedGear(creature, gFlags);
      var ownerWardrobe = store.getOwnerWardrobe(normOwner);
      var equippedObserved = 0;
      var locksTriggered = [];

      for (var s = 0; s < ALL_SLOTS.length; s++) {
        var slot = ALL_SLOTS[s];

        if (slot === "equippedPiercings") {
          var piercings = Array.isArray(gear.equippedPiercings) ? gear.equippedPiercings : [];
          for (var p = 0; p < piercings.length; p++) {
            var pDesc = piercings[p];
            var pRes = store.observeVanillaEquipped(normOwner, slot, makeVanillaInput(pDesc), {
              globalFlags: gFlags,
              nowTimestamp: nowTs,
            });
            if (pRes && pRes.observed) {
              equippedObserved += 1;
              if (pRes.lockTriggered) {
                locksTriggered.push({ ownerId: normOwner, slot: slot, item: pRes.item });
              }
            }
          }
          continue;
        }

        var slotDesc = gear[slot];
        var cacheKey = normOwner + "::" + slot;
        var sig = slotDesc ? String(slotDesc.id) + "@" + String(slotDesc.instanceKey) : "";
        var prevSig = lastObservedByOwnerSlot[cacheKey] || "";

        if (!slotDesc) {
          lastObservedByOwnerSlot[cacheKey] = "";
          continue;
        }

        var curEqId = ownerWardrobe.equipped ? ownerWardrobe.equipped[slot] : null;
        var curEqItem = curEqId && ownerWardrobe.items ? ownerWardrobe.items[curEqId] : null;
        var isAiOrManualEquipped = Boolean(
          curEqItem && curEqItem.source && curEqItem.source !== "vanilla"
        );
        var vanillaInput = makeVanillaInput(slotDesc);

        if (isAiOrManualEquipped) {
          // Only overwrite an active AI/manual Wardrobe outfit when the player actively
          // changed vanilla gear after the initial baseline was recorded.
          var shouldAutoEquipOverAi =
            !options.preserveExistingEquipped && prevSig !== "" && sig !== prevSig;
          if (!shouldAutoEquipOverAi) {
            store.registerItem(normOwner, vanillaInput, { globalFlags: gFlags });
            lastObservedByOwnerSlot[cacheKey] = sig;
            continue;
          }
        }

        var obsRes = store.observeVanillaEquipped(normOwner, slot, vanillaInput, {
          globalFlags: gFlags,
          nowTimestamp: nowTs,
        });
        lastObservedByOwnerSlot[cacheKey] = sig;

        if (obsRes && obsRes.observed) {
          equippedObserved += 1;
          if (obsRes.lockTriggered) {
            locksTriggered.push({ ownerId: normOwner, slot: slot, item: obsRes.item });
          }
        }
      }

      return {
        ownerId: normOwner,
        storageCount: storageItems.length,
        equippedObserved: equippedObserved,
        locksTriggered: locksTriggered,
      };
    }

    function scanAll(opts) {
      var options = opts && typeof opts === "object" ? opts : {};
      var win = options.win || cfg.win;
      var w = getWin(win);
      var doc = w && w.document;

      // Browser idle safety: skip background polling when tab/window is hidden unless forced
      if (!options.force && options.respectHidden !== false && doc && doc.hidden === true) {
        return { skipped: true, reason: "document_hidden", ownersScanned: [], locksTriggered: [] };
      }

      var nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
      var minIntervalMs =
        typeof options.minIntervalMs === "number"
          ? options.minIntervalMs
          : typeof cfg.minIntervalMs === "number"
            ? cfg.minIntervalMs
            : 400;

      if (!options.force && minIntervalMs > 0 && nowMs - lastScanAt < minIntervalMs) {
        return { skipped: true, reason: "throttled", ownersScanned: [], locksTriggered: [] };
      }
      lastScanAt = nowMs;

      var store = getStore(options);
      if (!store) {
        return { skipped: true, reason: "no_store", ownersScanned: [], locksTriggered: [] };
      }

      var gFlags = options.globalFlags || getGlobalFlags(w);
      var nowTs =
        typeof options.nowTimestamp === "number"
          ? options.nowTimestamp
          : StateReader.readTimeInfo(w).timestamp;
      var crewInfo = StateReader.readCrewInfo(w);
      var chars = crewInfo.chars || {};

      var ownersScanned = [];
      var allLocks = [];

      // 1. Scan PC
      var pc = w.pc || resolveCharObject(chars, "PC");
      if (pc) {
        var pcRes = scanCreature("pc", pc, {
          wardrobeStore: store,
          win: w,
          globalFlags: gFlags,
          nowTimestamp: nowTs,
          force: Boolean(options.force),
          preserveExistingEquipped: Boolean(options.preserveExistingEquipped),
        });
        ownersScanned.push(pcRes);
        allLocks = allLocks.concat(pcRes.locksTriggered);
      }

      // 2. Scan recruited & onboard crew
      var crewSet = Object.create(null);
      var crewList = crewInfo.recruitedIds.concat(crewInfo.onboardIds);
      for (var c = 0; c < crewList.length; c++) {
        var cid = String(crewList[c] || "").trim().toLowerCase();
        if (!cid || cid === "pc" || crewSet[cid]) continue;
        crewSet[cid] = true;
        var crewObj = resolveCharObject(chars, cid);
        if (!crewObj) continue;
        var crewRes = scanCreature(cid, crewObj, {
          wardrobeStore: store,
          win: w,
          globalFlags: gFlags,
          nowTimestamp: nowTs,
          force: Boolean(options.force),
          preserveExistingEquipped: Boolean(options.preserveExistingEquipped),
        });
        ownersScanned.push(crewRes);
        allLocks = allLocks.concat(crewRes.locksTriggered);
      }

      if (allLocks.length > 0 && typeof cfg.onLocksTriggered === "function") {
        try {
          cfg.onLocksTriggered(allLocks);
        } catch (_err) {}
      }

      return {
        skipped: false,
        ownersScanned: ownersScanned,
        locksTriggered: allLocks,
      };
    }

    function startPolling(opts) {
      stopPolling();
      var options = opts && typeof opts === "object" ? opts : {};
      var intervalMs =
        typeof options.intervalMs === "number" && options.intervalMs >= 200
          ? options.intervalMs
          : 2000;
      timerId = setInterval(function () {
        try {
          scanAll({
            win: options.win || cfg.win,
            minIntervalMs: options.minIntervalMs,
            respectHidden: true,
          });
        } catch (_err) {}
      }, intervalMs);
      return timerId;
    }

    function stopPolling() {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    }

    function resetCache() {
      lastObservedByOwnerSlot = Object.create(null);
      lastScanAt = 0;
    }

    return {
      scanCreature: scanCreature,
      scanAll: scanAll,
      pollOnce: scanAll,
      startPolling: startPolling,
      stopPolling: stopPolling,
      resetCache: resetCache,
    };
  }

  return {
    extractSemanticTags: extractSemanticTags,
    createWardrobeWatcher: createWardrobeWatcher,
  };
});
