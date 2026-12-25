(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./extension-registry.js"));
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.WardrobeStore = factory(root.TiTSAI.ExtensionRegistry);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (ExtensionRegistry) {
  "use strict";

  var CORE_SLOTS = Object.freeze([
    "armor",
    "upperUndergarment",
    "lowerUndergarment",
    "accessory",
    "shield",
  ]);

  var EXTENDED_SLOTS = Object.freeze([
    "meleeWeapon",
    "rangedWeapon",
    "combatImplant",
    "utilityImplant",
    "equippedPiercings",
  ]);

  var ALL_SLOTS = Object.freeze(CORE_SLOTS.concat(EXTENDED_SLOTS));

  var LOCKPICK_COOLDOWN_MINUTES = 60;

  var ITEM_FLAG_TAG_MAP = Object.freeze({
    ITEM_FLAG_NO_REMOVE: "locked:vanilla",
    ITEM_FLAG_FIXED_EQUIPMENT: "fixed",
    ITEM_FLAG_UNDROPPABLE: "undroppable",
    ITEM_FLAG_UNSELLABLE: "unsellable",
    ITEM_FLAG_EXPOSE_CHEST: "expose:chest",
    ITEM_FLAG_EXPOSE_GROIN: "expose:groin",
    ITEM_FLAG_EXPOSE_ASS: "expose:ass",
    ITEM_FLAG_EXPOSE_FULL: "expose:full",
    ITEM_FLAG_TRANSPARENT: "transparent",
    ITEM_FLAG_SKIN_TIGHT: "skintight",
    ITEM_FLAG_SKIRT: "skirt",
    ITEM_FLAG_SWIMWEAR: "swimwear",
    ITEM_FLAG_CLASSY_DRESS_CLOTHES: "classy",
    ITEM_FLAG_STRETCHY: "stretchy",
    ITEM_FLAG_COVER_BODY: "cover:body",
    ITEM_FLAG_VAGINAL_CHASTITY: "chastity",
    ITEM_FLAG_VAGINALLY_SEALED: "chastity",
    ITEM_FLAG_ANAL_CHASTITY: "chastity",
    ITEM_FLAG_ANALLY_SEALED: "chastity",
    ITEM_FLAG_COCKRING: "cockring",
    ITEM_FLAG_COCKSOCK: "cocksock",
    ITEM_FLAG_AUTO_MILKING: "auto_milking",
    ITEM_FLAG_LIGHT_AUTOSTIM: "autostim",
    ITEM_FLAG_POWER_ARMOR: "power_armor",
    ITEM_FLAG_AIRTIGHT: "airtight",
    ITEM_FLAG_PRESSURIZED: "pressurized",
    ITEM_FLAG_RAD_HARDENED: "rad_hardened",
    ITEM_FLAG_ANTIGRAV: "antigrav",
    ITEM_FLAG_HEATBELT: "heatbelt",
  });

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function deepClone(value) {
    if (value === null || typeof value !== "object") {
      return value;
    }
    if (Array.isArray(value)) {
      var arr = new Array(value.length);
      for (var i = 0; i < value.length; i++) {
        arr[i] = deepClone(value[i]);
      }
      return arr;
    }
    var out = {};
    var keys = Object.keys(value);
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      out[k] = deepClone(value[k]);
    }
    return out;
  }

  function normalizeOwnerId(ownerId) {
    var raw = String(ownerId === undefined || ownerId === null ? "pc" : ownerId)
      .trim()
      .toLowerCase();
    return raw || "pc";
  }

  function normalizeSlot(slot) {
    if (!slot) return "";
    var s = String(slot).trim();
    for (var i = 0; i < ALL_SLOTS.length; i++) {
      if (ALL_SLOTS[i].toLowerCase() === s.toLowerCase()) {
        return ALL_SLOTS[i];
      }
    }
    return s;
  }

  function uniqueStrings(list) {
    var seen = Object.create(null);
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var val = String(list[i] || "").trim();
      if (!val) continue;
      var lower = val.toLowerCase();
      if (!seen[lower]) {
        seen[lower] = true;
        out.push(val);
      }
    }
    return out;
  }

  /**
   * Maps TiTS GLOBAL.ITEM_FLAG_* names or numeric constants (via optional globalFlags lookup)
   * into normalized semantic wardrobe tags.
   */
  function mapItemFlags(rawFlags, globalFlagsMap) {
    var tags = [];
    var flagNames = [];
    if (!Array.isArray(rawFlags)) return { tags: [], flagNames: [] };

    // Build reverse lookup for numeric GLOBAL.ITEM_FLAG_* constants if provided
    var numToName = null;
    if (globalFlagsMap && typeof globalFlagsMap === "object") {
      numToName = Object.create(null);
      var gKeys = Object.keys(globalFlagsMap);
      for (var g = 0; g < gKeys.length; g++) {
        var gk = gKeys[g];
        if (gk.indexOf("ITEM_FLAG_") === 0) {
          var gv = globalFlagsMap[gk];
          if (typeof gv === "number" || typeof gv === "string") {
            numToName[String(gv)] = gk;
          }
        }
      }
    }

    for (var i = 0; i < rawFlags.length; i++) {
      var f = rawFlags[i];
      if (f === null || f === undefined) continue;
      var name = "";
      if (typeof f === "string") {
        var trimmed = f.trim();
        if (trimmed.indexOf("ITEM_FLAG_") === 0) {
          name = trimmed;
        } else if (numToName && hasOwn(numToName, trimmed)) {
          name = numToName[trimmed];
        } else if (hasOwn(ITEM_FLAG_TAG_MAP, "ITEM_FLAG_" + trimmed.toUpperCase())) {
          name = "ITEM_FLAG_" + trimmed.toUpperCase();
        } else {
          // Already a tag or custom string flag
          tags.push(trimmed.toLowerCase());
          continue;
        }
      } else if (typeof f === "number" && numToName && hasOwn(numToName, String(f))) {
        name = numToName[String(f)];
      }

      if (name) {
        flagNames.push(name);
        if (hasOwn(ITEM_FLAG_TAG_MAP, name)) {
          tags.push(ITEM_FLAG_TAG_MAP[name]);
        }
      }
    }

    return {
      tags: uniqueStrings(tags),
      flagNames: uniqueStrings(flagNames),
    };
  }

  function hasNoRemoveFlag(item, globalFlagsMap) {
    if (!item || typeof item !== "object") return false;
    var tags = Array.isArray(item.tags) ? item.tags : [];
    for (var i = 0; i < tags.length; i++) {
      if (String(tags[i]).toLowerCase() === "locked:vanilla") return true;
    }
    var mapped = mapItemFlags(item.itemFlags || item.flags || [], globalFlagsMap);
    return (
      mapped.flagNames.indexOf("ITEM_FLAG_NO_REMOVE") !== -1 ||
      mapped.tags.indexOf("locked:vanilla") !== -1
    );
  }

  function getAllowedUnlockMethods(lockInput) {
    var lock = lockInput && typeof lockInput === "object" ? lockInput : {};
    // Explicit unlockMethods override wins when provided as a non-empty array
    if (Array.isArray(lock.unlockMethods) && lock.unlockMethods.length > 0) {
      return uniqueStrings(
        lock.unlockMethods.map(function (m) {
          return String(m || "").trim().toLowerCase();
        })
      );
    }
    var lockType = String(lock.lockType || "electronic").trim().toLowerCase();
    var methods = [];
    if (lockType === "hybrid") {
      methods.push("hack", "lockpick");
    } else if (lockType === "mechanical" || lockType === "restraint") {
      methods.push("lockpick");
    } else {
      // electronic, biometric, or default tech lock
      methods.push("hack");
    }
    methods.push("force", "beg", "key");
    return methods;
  }

  function rngInt(min, max, rng) {
    var fn = typeof rng === "function" ? rng : Math.random;
    var r = Number(fn());
    if (!Number.isFinite(r) || r < 0) r = 0;
    if (r >= 1) r = 0.999999999999;
    return Math.floor(r * (max - min + 1)) + min;
  }

  function rollUnlockCheck(statValue, dc, rng) {
    var d20 = rngInt(1, 20, rng);
    var stat = Number(statValue || 0);
    if (!Number.isFinite(stat)) stat = 0;
    var bonus = Math.floor(stat / 4);
    var total = d20 + bonus;
    var targetDc = Number(dc !== undefined && dc !== null ? dc : 12);
    if (!Number.isFinite(targetDc)) targetDc = 12;
    return {
      d20: d20,
      bonus: bonus,
      roll: total,
      dc: targetDc,
      success: total >= targetDc,
    };
  }

  function createEmptyEquipped() {
    var eq = {};
    for (var i = 0; i < ALL_SLOTS.length; i++) {
      var s = ALL_SLOTS[i];
      eq[s] = s === "equippedPiercings" ? [] : null;
    }
    return eq;
  }

  function createEmptyOwnerState(ownerId) {
    return {
      ownerId: ownerId,
      items: {},
      equipped: createEmptyEquipped(),
      presets: {},
    };
  }

  function getTagSet(item) {
    var set = Object.create(null);
    if (!item || typeof item !== "object") return set;
    var tags = Array.isArray(item.tags) ? item.tags : [];
    for (var i = 0; i < tags.length; i++) {
      var t = String(tags[i] || "").trim().toLowerCase();
      if (t) set[t] = true;
    }
    return set;
  }

  function createWardrobeStore(initialState) {
    var owners = Object.create(null);
    var useWardrobeProjection = true;
    var idSeq = 0;

    function nextId(prefix) {
      idSeq += 1;
      return prefix + "_" + idSeq;
    }

    function ensureOwner(ownerId) {
      var id = normalizeOwnerId(ownerId);
      if (!hasOwn(owners, id)) {
        owners[id] = createEmptyOwnerState(id);
      }
      return owners[id];
    }

    function getOwnerWardrobe(ownerId) {
      var id = normalizeOwnerId(ownerId);
      return hasOwn(owners, id) ? deepClone(owners[id]) : createEmptyOwnerState(id);
    }

    function listOwners() {
      return Object.keys(owners);
    }

    function findItemInOwner(owner, itemIdOrName) {
      if (!owner || !itemIdOrName) return null;
      var key = String(itemIdOrName).trim();
      if (hasOwn(owner.items, key)) return owner.items[key];
      var lower = key.toLowerCase();
      var ids = Object.keys(owner.items);
      for (var i = 0; i < ids.length; i++) {
        var it = owner.items[ids[i]];
        if (!it) continue;
        if (
          it.id.toLowerCase() === lower ||
          String(it.name || "").toLowerCase() === lower ||
          String(it.shortName || "").toLowerCase() === lower ||
          String(it.vanillaClassName || "").toLowerCase() === lower
        ) {
          return it;
        }
      }
      return null;
    }

    function buildItemRecord(rawItem, existing, globalFlagsMap) {
      var src = rawItem && typeof rawItem === "object" ? rawItem : {};
      var base = existing ? deepClone(existing) : {};
      var id = String(src.id || base.id || nextId("item")).trim();
      var slot = normalizeSlot(src.slot || base.slot || "armor") || "armor";
      var rawFlags = src.itemFlags || src.flags || base.itemFlags || [];
      var mapped = mapItemFlags(rawFlags, globalFlagsMap);
      var combinedTags = uniqueStrings(
        (Array.isArray(base.tags) ? base.tags : [])
          .concat(Array.isArray(src.tags) ? src.tags : [])
          .concat(mapped.tags)
      );

      var name = String(
        src.name ||
          src.longName ||
          src.shortName ||
          base.name ||
          base.shortName ||
          id
      ).trim();

      var rec = {
        id: id,
        name: name,
        shortName: String(src.shortName || base.shortName || name),
        longName: String(src.longName || base.longName || name),
        description: String(src.description !== undefined ? src.description : base.description || ""),
        tooltip: String(src.tooltip !== undefined ? src.tooltip : base.tooltip || ""),
        slot: slot,
        tags: combinedTags,
        itemFlags: mapped.flagNames.length > 0 ? mapped.flagNames : Array.isArray(base.itemFlags) ? base.itemFlags : [],
        vanillaClassName: String(src.vanillaClassName || src.className || base.vanillaClassName || ""),
        source: String(src.source || base.source || "manual"),
        fittedBy:
          src.fittedBy !== undefined
            ? src.fittedBy
              ? String(src.fittedBy).trim().toLowerCase()
              : null
            : base.fittedBy || null,
        instanceKey:
          src.instanceKey !== undefined
            ? src.instanceKey
            : base.instanceKey !== undefined
              ? base.instanceKey
              : null,
        vanillaLockInitialized: Boolean(
          src.vanillaLockInitialized !== undefined
            ? src.vanillaLockInitialized
            : base.vanillaLockInitialized
        ),
        vanillaLockBroken: Boolean(
          src.vanillaLockBroken !== undefined ? src.vanillaLockBroken : base.vanillaLockBroken
        ),
        lock:
          src.lock !== undefined
            ? src.lock
              ? normalizeLockData(src.lock)
              : null
            : base.lock
              ? deepClone(base.lock)
              : null,
      };
      return rec;
    }

    function normalizeLockData(lockInput) {
      if (!lockInput || typeof lockInput !== "object") return null;
      var methods = getAllowedUnlockMethods(lockInput);
      return {
        locked: lockInput.locked !== false,
        lockedBy: lockInput.lockedBy ? String(lockInput.lockedBy).trim().toLowerCase() : "unknown",
        lockType: String(lockInput.lockType || "electronic"),
        dc: Number.isFinite(Number(lockInput.dc)) ? Number(lockInput.dc) : 14,
        unlockMethods: methods,
        keyItemId: lockInput.keyItemId ? String(lockInput.keyItemId).trim() : null,
        reason: String(lockInput.reason || "Equipped item is locked."),
        lockedAt: Number.isFinite(Number(lockInput.lockedAt)) ? Number(lockInput.lockedAt) : 0,
        lockpickCooldownUntil: Number.isFinite(Number(lockInput.lockpickCooldownUntil))
          ? Number(lockInput.lockpickCooldownUntil)
          : 0,
        attemptHistory: Array.isArray(lockInput.attemptHistory)
          ? deepClone(lockInput.attemptHistory)
          : [],
      };
    }

    function registerItem(ownerId, itemInput, opts) {
      var owner = ensureOwner(ownerId);
      var options = opts && typeof opts === "object" ? opts : {};
      var existing =
        itemInput && itemInput.id && hasOwn(owner.items, itemInput.id)
          ? owner.items[itemInput.id]
          : null;
      var rec = buildItemRecord(itemInput, existing, options.globalFlags);
      owner.items[rec.id] = rec;
      return deepClone(rec);
    }

    function removeItem(ownerId, itemId) {
      var owner = ensureOwner(ownerId);
      if (!hasOwn(owner.items, itemId)) return false;
      var item = owner.items[itemId];
      if (item && item.lock && item.lock.locked) {
        return false;
      }
      // Clear from equipped slots
      for (var i = 0; i < ALL_SLOTS.length; i++) {
        var s = ALL_SLOTS[i];
        if (s === "equippedPiercings") {
          owner.equipped[s] = owner.equipped[s].filter(function (id) {
            return id !== itemId;
          });
        } else if (owner.equipped[s] === itemId) {
          owner.equipped[s] = null;
        }
      }
      delete owner.items[itemId];
      return true;
    }

    function getEquippedItemForSlot(owner, slot) {
      var s = normalizeSlot(slot);
      if (!owner || !s) return null;
      if (s === "equippedPiercings") {
        var ids = Array.isArray(owner.equipped[s]) ? owner.equipped[s] : [];
        return ids.length > 0 ? owner.items[ids[0]] || null : null;
      }
      var itemId = owner.equipped[s];
      return itemId ? owner.items[itemId] || null : null;
    }

    function isSlotLocked(ownerId, slot) {
      var owner = ensureOwner(ownerId);
      var s = normalizeSlot(slot);
      if (s === "equippedPiercings") {
        var ids = Array.isArray(owner.equipped[s]) ? owner.equipped[s] : [];
        for (var i = 0; i < ids.length; i++) {
          var it = owner.items[ids[i]];
          if (it && it.lock && it.lock.locked) return true;
        }
        return false;
      }
      var item = getEquippedItemForSlot(owner, s);
      return Boolean(item && item.lock && item.lock.locked);
    }

    function equipItem(ownerId, itemIdOrObj, opts) {
      var owner = ensureOwner(ownerId);
      var options = opts && typeof opts === "object" ? opts : {};
      var item = null;

      if (typeof itemIdOrObj === "string") {
        item = findItemInOwner(owner, itemIdOrObj);
        if (!item) {
          return { ok: false, reason: "item_not_found" };
        }
      } else if (itemIdOrObj && typeof itemIdOrObj === "object") {
        var existing = itemIdOrObj.id ? findItemInOwner(owner, itemIdOrObj.id) : null;
        item = buildItemRecord(itemIdOrObj, existing, options.globalFlags);
        owner.items[item.id] = item;
      } else {
        return { ok: false, reason: "invalid_item" };
      }

      var slot = normalizeSlot(options.slot || item.slot || "armor");
      item.slot = slot;

      if (!options.bypassLock && slot !== "equippedPiercings") {
        var current = getEquippedItemForSlot(owner, slot);
        if (current && current.id !== item.id && current.lock && current.lock.locked) {
          return {
            ok: false,
            reason: "slot_locked",
            lockedItemId: current.id,
            lockedItemName: current.name,
            lockedBy: current.lock.lockedBy,
          };
        }
      }

      if (options.fittedBy !== undefined) {
        item.fittedBy = options.fittedBy ? String(options.fittedBy).trim().toLowerCase() : null;
      }

      if (slot === "equippedPiercings") {
        if (!Array.isArray(owner.equipped[slot])) owner.equipped[slot] = [];
        if (owner.equipped[slot].indexOf(item.id) === -1) {
          owner.equipped[slot].push(item.id);
        }
      } else {
        owner.equipped[slot] = item.id;
      }

      // Apply ITEM_FLAG_NO_REMOVE first-observation lock if requested or vanilla-flagged
      if (
        hasNoRemoveFlag(item, options.globalFlags) &&
        !item.vanillaLockInitialized &&
        !item.vanillaLockBroken
      ) {
        item.vanillaLockInitialized = true;
        item.lock = normalizeLockData(
          Object.assign(
            {
              locked: true,
              lockedBy: options.lockedBy || item.fittedBy || "vanilla",
              lockType: options.lockType || "hybrid",
              dc: options.dc !== undefined ? options.dc : 14,
              reason:
                options.reason ||
                item.name + " cannot be removed normally (ITEM_FLAG_NO_REMOVE).",
              lockedAt: options.nowTimestamp !== undefined ? options.nowTimestamp : 0,
            },
            options.lock || {}
          )
        );
      }

      return { ok: true, slot: slot, item: deepClone(item) };
    }

    function unequipSlot(ownerId, slot, opts) {
      var owner = ensureOwner(ownerId);
      var options = opts && typeof opts === "object" ? opts : {};
      var s = normalizeSlot(slot);
      if (!s) return { ok: false, reason: "invalid_slot" };

      if (s === "equippedPiercings") {
        var ids = Array.isArray(owner.equipped[s]) ? owner.equipped[s] : [];
        if (options.itemId) {
          var target = owner.items[options.itemId];
          if (target && target.lock && target.lock.locked && !options.bypassLock) {
            return { ok: false, reason: "slot_locked", lockedItemId: target.id };
          }
          owner.equipped[s] = ids.filter(function (id) {
            return id !== options.itemId;
          });
          return { ok: true, slot: s };
        }
        if (!options.bypassLock && isSlotLocked(owner.ownerId, s)) {
          return { ok: false, reason: "slot_locked" };
        }
        owner.equipped[s] = [];
        return { ok: true, slot: s };
      }

      var cur = getEquippedItemForSlot(owner, s);
      if (!cur) return { ok: true, slot: s, removed: null };
      if (cur.lock && cur.lock.locked && !options.bypassLock) {
        return {
          ok: false,
          reason: "slot_locked",
          lockedItemId: cur.id,
          lockedBy: cur.lock.lockedBy,
        };
      }
      owner.equipped[s] = null;
      return { ok: true, slot: s, removed: cur.id };
    }

    /**
     * Observes a vanilla-equipped item on a slot.
     * - Auto-registers the item and maps ITEM_FLAG_* tags.
     * - On first observation of an ITEM_FLAG_NO_REMOVE instance (vanillaLockInitialized !== true),
     *   initializes a lock and marks vanillaLockInitialized: true.
     * - Once unlocked in Wardrobe (vanillaLockBroken: true), re-observing the same equipped instance
     *   will NOT re-lock it.
     */
    function observeVanillaEquipped(ownerId, slot, vanillaItem, opts) {
      var owner = ensureOwner(ownerId);
      var options = opts && typeof opts === "object" ? opts : {};
      var s = normalizeSlot(slot);

      if (!vanillaItem) {
        // Unequipped in vanilla: clear vanilla-broken guard only if explicitly replacing/unequipping
        return { ok: true, observed: false, slot: s };
      }

      var rawId =
        vanillaItem.id ||
        vanillaItem.vanillaClassName ||
        vanillaItem.className ||
        vanillaItem.shortName ||
        vanillaItem.longName ||
        s + "_vanilla";

      var existing = findItemInOwner(owner, rawId);
      var sameInstance =
        existing &&
        (vanillaItem.instanceKey === undefined ||
          existing.instanceKey === undefined ||
          existing.instanceKey === vanillaItem.instanceKey);

      var mergedInput = Object.assign({}, vanillaItem, {
        id: existing ? existing.id : String(rawId),
        slot: s,
        source: vanillaItem.source || "vanilla",
      });

      if (existing && !sameInstance) {
        // Brand-new equipped instance -> reset first-observation lock flags
        mergedInput.vanillaLockInitialized = false;
        mergedInput.vanillaLockBroken = false;
      }

      var rec = buildItemRecord(
        mergedInput,
        sameInstance ? existing : null,
        options.globalFlags
      );
      owner.items[rec.id] = rec;

      if (s === "equippedPiercings") {
        if (owner.equipped[s].indexOf(rec.id) === -1) {
          owner.equipped[s].push(rec.id);
        }
      } else {
        owner.equipped[s] = rec.id;
      }

      var lockTriggered = false;
      if (
        hasNoRemoveFlag(rec, options.globalFlags) &&
        !rec.vanillaLockInitialized &&
        !rec.vanillaLockBroken
      ) {
        rec.vanillaLockInitialized = true;
        rec.lock = normalizeLockData(
          Object.assign(
            {
              locked: true,
              lockedBy: options.lockedBy || rec.fittedBy || "vanilla",
              lockType: options.lockType || "hybrid",
              dc: options.dc !== undefined ? options.dc : 14,
              reason:
                options.reason ||
                rec.name + " is fixed via ITEM_FLAG_NO_REMOVE.",
              lockedAt: options.nowTimestamp !== undefined ? options.nowTimestamp : 0,
            },
            options.lock || {}
          )
        );
        lockTriggered = true;
      }

      return {
        ok: true,
        observed: true,
        slot: s,
        item: deepClone(rec),
        lockTriggered: lockTriggered,
      };
    }

    function lockItem(ownerId, slotOrItemId, lockConfig) {
      var owner = ensureOwner(ownerId);
      var item = resolveTargetItem(owner, slotOrItemId);
      if (!item) return { ok: false, reason: "item_not_found" };
      item.vanillaLockBroken = false;
      item.lock = normalizeLockData(Object.assign({}, lockConfig || {}, { locked: true }));
      return { ok: true, item: deepClone(item) };
    }

    function resolveTargetItem(owner, slotOrItemId) {
      if (!owner || !slotOrItemId) return null;
      var s = normalizeSlot(slotOrItemId);
      if (ALL_SLOTS.indexOf(s) !== -1) {
        return getEquippedItemForSlot(owner, s);
      }
      return findItemInOwner(owner, slotOrItemId);
    }

    // ---- PC Outfit Presets & Wardrobe Projection ----

    function setUseWardrobeProjection(enabled) {
      useWardrobeProjection = Boolean(enabled);
      return useWardrobeProjection;
    }

    function getUseWardrobeProjection() {
      return useWardrobeProjection;
    }

    function savePreset(name, slotMapOverride) {
      var presetName = String(name || "").trim();
      if (!presetName) throw new Error("WardrobeStore.savePreset: preset name is required");
      var pc = ensureOwner("pc");
      var snapshot = {};
      if (slotMapOverride && typeof slotMapOverride === "object") {
        for (var i = 0; i < ALL_SLOTS.length; i++) {
          var s = ALL_SLOTS[i];
          if (hasOwn(slotMapOverride, s)) {
            snapshot[s] = deepClone(slotMapOverride[s]);
          } else {
            snapshot[s] = deepClone(pc.equipped[s]);
          }
        }
      } else {
        snapshot = deepClone(pc.equipped);
      }
      pc.presets[presetName] = {
        name: presetName,
        slots: snapshot,
      };
      return deepClone(pc.presets[presetName]);
    }

    function applyPreset(name) {
      var presetName = String(name || "").trim();
      var pc = ensureOwner("pc");
      if (!hasOwn(pc.presets, presetName)) {
        return { ok: false, reason: "preset_not_found", applied: [], skippedLocked: [] };
      }
      var presetSlots = pc.presets[presetName].slots || {};
      var applied = [];
      var skippedLocked = [];

      for (var i = 0; i < ALL_SLOTS.length; i++) {
        var s = ALL_SLOTS[i];
        if (!hasOwn(presetSlots, s)) continue;
        if (isSlotLocked("pc", s)) {
          skippedLocked.push(s);
          continue;
        }
        var targetVal = presetSlots[s];
        if (s === "equippedPiercings") {
          pc.equipped[s] = Array.isArray(targetVal)
            ? targetVal.filter(function (id) {
                return hasOwn(pc.items, id);
              })
            : [];
          applied.push(s);
        } else if (!targetVal) {
          pc.equipped[s] = null;
          applied.push(s);
        } else if (hasOwn(pc.items, targetVal)) {
          pc.equipped[s] = targetVal;
          applied.push(s);
        }
      }

      return {
        ok: true,
        name: presetName,
        applied: applied,
        skippedLocked: skippedLocked,
      };
    }

    function deletePreset(name) {
      var presetName = String(name || "").trim();
      var pc = ensureOwner("pc");
      if (!hasOwn(pc.presets, presetName)) return false;
      delete pc.presets[presetName];
      return true;
    }

    function listPresets() {
      var pc = ensureOwner("pc");
      return Object.keys(pc.presets).map(function (k) {
        return deepClone(pc.presets[k]);
      });
    }

    function formatOwnerEquippedLines(ownerId) {
      var owner = ensureOwner(ownerId);
      var parts = [];
      for (var i = 0; i < CORE_SLOTS.length; i++) {
        var s = CORE_SLOTS[i];
        var item = getEquippedItemForSlot(owner, s);
        if (!item) continue;
        var meta = [];
        if (item.tags && item.tags.length > 0) {
          meta.push("tags: " + item.tags.join(", "));
        }
        if (item.fittedBy) {
          meta.push("fittedBy: " + item.fittedBy);
        }
        if (item.lock && item.lock.locked) {
          meta.push("LOCKED by " + item.lock.lockedBy + " (" + item.lock.lockType + ", DC " + item.lock.dc + ")");
        }
        parts.push(s + ": " + item.name + (meta.length ? " [" + meta.join("; ") + "]" : ""));
      }
      for (var j = 0; j < EXTENDED_SLOTS.length; j++) {
        var es = EXTENDED_SLOTS[j];
        if (es === "equippedPiercings") {
          var pIds = Array.isArray(owner.equipped[es]) ? owner.equipped[es] : [];
          if (pIds.length > 0) {
            var pNames = pIds
              .map(function (id) {
                return owner.items[id] ? owner.items[id].name : id;
              })
              .filter(Boolean);
            if (pNames.length > 0) parts.push(es + ": " + pNames.join(", "));
          }
        } else {
          var eItem = getEquippedItemForSlot(owner, es);
          if (eItem) {
            var eLock = eItem.lock && eItem.lock.locked ? " [LOCKED by " + eItem.lock.lockedBy + "]" : "";
            parts.push(es + ": " + eItem.name + eLock);
          }
        }
      }
      return parts;
    }

    function formatPcOutfitPrompt(pcBodySummary, actualEquippedSummary) {
      var body = String(pcBodySummary || "").trim();
      var outfitStr = "";
      if (!useWardrobeProjection) {
        outfitStr = String(actualEquippedSummary || "").trim() || "None equipped (actual vanilla gear)";
      } else {
        var parts = formatOwnerEquippedLines("pc");
        outfitStr = parts.length > 0 ? parts.join("; ") : "Unclothed / nothing equipped in Wardrobe";
      }
      if (body) {
        return "Body: " + body + "\nOutfit" + (useWardrobeProjection ? " (Wardrobe Projection)" : " (Actual Equipped)") + ": " + outfitStr;
      }
      return outfitStr;
    }

    function formatCrewOutfitsPrompt(crewIds) {
      var list = Array.isArray(crewIds) ? crewIds : [];
      var lines = [];
      var seen = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var cid = normalizeOwnerId(list[i]);
        if (cid === "pc" || seen[cid]) continue;
        seen[cid] = true;
        if (!hasOwn(owners, cid)) continue;
        var parts = formatOwnerEquippedLines(cid);
        if (parts.length > 0) {
          lines.push(cid + ": " + parts.join("; "));
        }
      }
      return lines.join("\n");
    }

    // ---- Crew 4-Step Conditional Outfit Change Evaluation ----

    function evaluateCrewOutfitChange(params) {
      var p = params && typeof params === "object" ? params : {};
      var charId = normalizeOwnerId(p.charId || "");
      var requester = p.requester ? String(p.requester).trim().toLowerCase() : "pc";
      var slot = normalizeSlot((p.toOutfit && p.toOutfit.slot) || (p.fromOutfit && p.fromOutfit.slot) || p.slot || "armor");
      var owner = hasOwn(owners, charId) ? owners[charId] : null;
      var currentEquipped = owner ? getEquippedItemForSlot(owner, slot) : null;
      var fromOutfit = p.fromOutfit || currentEquipped || null;
      var toOutfit = p.toOutfit || {};

      // Step 1: Locked check
      if (fromOutfit && fromOutfit.lock && fromOutfit.lock.locked) {
        return {
          allowed: false,
          decision: "reject",
          reason:
            (fromOutfit.name || "Current outfit") +
            " is locked (" +
            (fromOutfit.lock.lockType || "restraint") +
            ") by " +
            (fromOutfit.lock.lockedBy || "unknown") +
            ".",
          hint: "Cannot change outfits while the current item is locked; unlock it first.",
        };
      }

      // Step 2: fittedBy authority check
      var fittedBy =
        fromOutfit && fromOutfit.fittedBy ? String(fromOutfit.fittedBy).trim().toLowerCase() : "";
      var dyn = null;
      if (p.ledger && typeof p.ledger.getDynamicProfile === "function") {
        dyn = p.ledger.getDynamicProfile(charId);
      } else if (p.ledger && p.ledger.dynamicProfiles) {
        dyn = p.ledger.dynamicProfiles[charId] || null;
      }
      var impression = dyn && Number.isFinite(Number(dyn.impression)) ? Number(dyn.impression) : 0;
      var credibility = dyn && Number.isFinite(Number(dyn.credibility)) ? Number(dyn.credibility) : 0;
      var deference = dyn && Number.isFinite(Number(dyn.deference)) ? Number(dyn.deference) : 0;

      if (fittedBy && fittedBy !== requester && fittedBy !== charId) {
        var fittedByAuthority =
          p.ledger && typeof p.ledger.getDynamicProfile === "function"
            ? p.ledger.getDynamicProfile(fittedBy)
            : null;
        var authorityFearOrDef =
          fittedByAuthority && Number.isFinite(Number(fittedByAuthority.deference))
            ? Number(fittedByAuthority.deference)
            : 0;
        if (deference < 50 && (authorityFearOrDef >= 0 || impression < 40)) {
          return {
            allowed: false,
            decision: "reject",
            reason: "Current outfit was fitted by " + fittedBy + ", and " + charId + " is reluctant to defy their authority.",
            hint: "Defer to " + fittedBy + " or build much higher trust/deference before asking to remove their outfit.",
          };
        }
      }

      // Step 3: Relation 3 metrics & character flags/traits
      var traitsPool = [];
      if (p.ledger && Array.isArray(p.ledger.traits)) {
        for (var t = 0; t < p.ledger.traits.length; t++) {
          var tr = p.ledger.traits[t];
          if (!tr) continue;
          if (!tr.targetCharId || String(tr.targetCharId).toLowerCase() === charId) {
            traitsPool.push(String(tr.id || tr.name || "").toLowerCase());
          }
        }
      }
      if (p.profile && Array.isArray(p.profile.traits)) {
        for (var pt = 0; pt < p.profile.traits.length; pt++) {
          traitsPool.push(String(p.profile.traits[pt]).toLowerCase());
        }
      }
      var flags = (p.profile && p.profile.flags) || p.flags || {};

      if (impression <= -25 || (credibility <= -30 && deference < 20)) {
        return {
          allowed: false,
          decision: "reject",
          reason: charId + " refuses the wardrobe request due to poor standing (Impression " + impression + ", Credibility " + credibility + ").",
          hint: "Improve impression or credibility before requesting an outfit change.",
        };
      }

      // Step 4: Exposure/restraint tags & ExtensionProvider.canChangeCrewOutfit
      var toTags = getTagSet(toOutfit);
      var isRevealing = Boolean(
        toTags["expose:chest"] ||
          toTags["expose:groin"] ||
          toTags["expose:ass"] ||
          toTags["expose:full"] ||
          toTags["transparent"] ||
          toTags["swimwear"]
      );
      var isRestraintOrSlave = Boolean(
        toTags["chastity"] || toTags["slave"] || toTags["locked:vanilla"] || toTags["restraint"]
      );
      var isExhibitionist =
        traitsPool.indexOf("exhibitionist") !== -1 ||
        traitsPool.indexOf("corrupted") !== -1 ||
        Boolean(flags.exhibitionist);
      var isPrudish = traitsPool.indexOf("prudish") !== -1 || traitsPool.indexOf("shy") !== -1;

      var ext = p.extRegistry || ExtensionRegistry;
      if (ext && typeof ext.canChangeCrewOutfit === "function") {
        var extRes = ext.canChangeCrewOutfit({
          charId: charId,
          fromOutfit: fromOutfit,
          toOutfit: toOutfit,
          requester: requester,
        });
        if (extRes && extRes.allowed === false) {
          return {
            allowed: false,
            decision: "reject",
            reason: extRes.reason || "Extension policy forbids this outfit change.",
            hint: extRes.reason || "Blocked by active extension rule.",
          };
        }
      }

      if (isRestraintOrSlave && deference < 40 && impression < 50 && !isExhibitionist) {
        return {
          allowed: false,
          decision: "reject",
          reason: charId + " refuses to wear restrictive/slave attire at current trust/deference.",
          hint: "Requires higher Deference (>= 40) or Impression (>= 50).",
        };
      }

      if (isRevealing) {
        if (isPrudish && impression < 30 && deference < 30) {
          return {
            allowed: false,
            decision: "reject",
            reason: charId + " feels too uncomfortable with revealing attire right now.",
            hint: "Raise Impression/Deference >= 30 for revealing outfits.",
          };
        }
        if (impression < 30 && deference < 30 && !isExhibitionist) {
          return {
            allowed: true,
            decision: "conditional",
            reason: charId + " agrees hesitantly to wear the revealing outfit, expressing embarrassment.",
            hint: "Roleplay mild reluctance or a conditional request in return.",
          };
        }
      }

      if (impression < 0 || deference < 0) {
        return {
          allowed: true,
          decision: "conditional",
          reason: charId + " reluctantly complies despite lukewarm rapport.",
          hint: "CharId complies grudgingly; reflect mild friction in dialogue.",
        };
      }

      return {
        allowed: true,
        decision: "accept",
        reason: charId + " willingly accepts the requested outfit change.",
        hint: "Outfit change accepted smoothly.",
      };
    }

    // ---- 5 Unlock Paths + GM Force Unlock ----

    function hasKeyInLedgerOrVanilla(keyItemId, ledger, hasVanillaItem) {
      if (!keyItemId) return false;
      var target = String(keyItemId).trim().toLowerCase();
      if (!target) return false;

      if (ledger) {
        var items = Array.isArray(ledger.items)
          ? ledger.items
          : typeof ledger.listItems === "function"
            ? ledger.listItems()
            : [];
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (!it) continue;
          if (
            String(it.id || "").toLowerCase() === target ||
            String(it.name || "").toLowerCase() === target
          ) {
            return true;
          }
        }
      }

      if (typeof hasVanillaItem === "function") {
        return Boolean(hasVanillaItem(keyItemId));
      }
      return false;
    }

    function attemptUnlock(params) {
      var p = params && typeof params === "object" ? params : {};
      var ownerId = normalizeOwnerId(p.ownerId || "pc");
      var owner = ensureOwner(ownerId);
      var item = resolveTargetItem(owner, p.itemId || p.slot);
      var method = String(p.method || "").trim().toLowerCase();
      var nowTimestamp = Number.isFinite(Number(p.nowTimestamp)) ? Number(p.nowTimestamp) : 0;

      if (!item) {
        return { ok: false, unlocked: false, reason: "item_not_found" };
      }
      if (!item.lock || !item.lock.locked) {
        return { ok: true, unlocked: true, alreadyUnlocked: true, itemId: item.id };
      }

      var lock = item.lock;
      if (
        Array.isArray(lock.unlockMethods) &&
        lock.unlockMethods.length > 0 &&
        lock.unlockMethods.indexOf(method) === -1
      ) {
        return {
          ok: false,
          unlocked: false,
          reason: "method_not_allowed",
          method: method,
          allowedMethods: lock.unlockMethods.slice(),
        };
      }

      var lockedBy = lock.lockedBy || "unknown";
      var dc = p.dc !== undefined ? Number(p.dc) : Number(lock.dc || 14);
      var pcStats = p.pcStats && typeof p.pcStats === "object" ? p.pcStats : {};
      var ext = p.extRegistry || ExtensionRegistry;

      // Path 4: beg
      if (method === "beg") {
        return {
          ok: true,
          unlocked: false,
          mode: "beg",
          method: "beg",
          ownerId: ownerId,
          itemId: item.id,
          itemName: item.name,
          lockedBy: lockedBy,
          alerted: false,
          intentHint:
            ownerId +
            " is begging/negotiating with " +
            lockedBy +
            " to unlock [" +
            item.name +
            "].",
        };
      }

      // Path 5: key
      if (method === "key") {
        var keyId = p.keyItemId || lock.keyItemId;
        var held = hasKeyInLedgerOrVanilla(keyId, p.ledger, p.hasVanillaItem);
        if (!held) {
          return {
            ok: false,
            unlocked: false,
            method: "key",
            reason: "missing_key",
            keyItemId: keyId || null,
            alerted: false,
          };
        }
        lock.locked = false;
        item.vanillaLockBroken = true;
        lock.attemptHistory.push({
          method: "key",
          success: true,
          alerted: false,
          timestamp: nowTimestamp,
        });
        return {
          ok: true,
          unlocked: true,
          method: "key",
          ownerId: ownerId,
          itemId: item.id,
          itemName: item.name,
          keyItemId: keyId,
          alerted: false,
        };
      }

      // Path 3: lockpick (cooldown check first)
      if (method === "lockpick") {
        if (lock.lockpickCooldownUntil && nowTimestamp < lock.lockpickCooldownUntil) {
          return {
            ok: false,
            unlocked: false,
            method: "lockpick",
            reason: "cooldown",
            cooldownUntil: lock.lockpickCooldownUntil,
            cooldownRemainingMinutes: lock.lockpickCooldownUntil - nowTimestamp,
            alerted: false,
          };
        }
        var refStat = pcStats.reflexes !== undefined ? pcStats.reflexes : pcStats.ref || 0;
        var lpCheck = rollUnlockCheck(refStat, dc, p.rng);
        if (lpCheck.success) {
          lock.locked = false;
          item.vanillaLockBroken = true;
          lock.attemptHistory.push({
            method: "lockpick",
            roll: lpCheck.roll,
            dc: lpCheck.dc,
            success: true,
            alerted: false,
            timestamp: nowTimestamp,
          });
          return {
            ok: true,
            unlocked: true,
            method: "lockpick",
            ownerId: ownerId,
            itemId: item.id,
            itemName: item.name,
            d20: lpCheck.d20,
            bonus: lpCheck.bonus,
            roll: lpCheck.roll,
            dc: lpCheck.dc,
            alerted: false,
          };
        }
        var cooldownUntil = nowTimestamp + LOCKPICK_COOLDOWN_MINUTES;
        lock.lockpickCooldownUntil = cooldownUntil;
        lock.attemptHistory.push({
          method: "lockpick",
          roll: lpCheck.roll,
          dc: lpCheck.dc,
          success: false,
          alerted: false,
          timestamp: nowTimestamp,
          cooldownUntil: cooldownUntil,
        });
        return {
          ok: false,
          unlocked: false,
          method: "lockpick",
          reason: "check_failed",
          ownerId: ownerId,
          itemId: item.id,
          itemName: item.name,
          d20: lpCheck.d20,
          bonus: lpCheck.bonus,
          roll: lpCheck.roll,
          dc: lpCheck.dc,
          alerted: false,
          cooldownUntil: cooldownUntil,
        };
      }

      // Path 1 & 2: hack (INT) / force (PHY)
      if (method === "hack" || method === "force") {
        var statVal =
          method === "hack"
            ? pcStats.intelligence !== undefined
              ? pcStats.intelligence
              : pcStats.int || 0
            : pcStats.physique !== undefined
              ? pcStats.physique
              : pcStats.phy || 0;
        var check = rollUnlockCheck(statVal, dc, p.rng);
        if (check.success) {
          lock.locked = false;
          item.vanillaLockBroken = true;
          lock.attemptHistory.push({
            method: method,
            roll: check.roll,
            dc: check.dc,
            success: true,
            alerted: false,
            timestamp: nowTimestamp,
          });
          return {
            ok: true,
            unlocked: true,
            method: method,
            ownerId: ownerId,
            itemId: item.id,
            itemName: item.name,
            d20: check.d20,
            bonus: check.bonus,
            roll: check.roll,
            dc: check.dc,
            alerted: false,
          };
        }

        // Failure -> alert lockedBy + invoke ExtensionProvider.onLockAttemptFailed
        lock.attemptHistory.push({
          method: method,
          roll: check.roll,
          dc: check.dc,
          success: false,
          alerted: true,
          timestamp: nowTimestamp,
        });

        var eventPayload = {
          targetCharId: ownerId,
          itemId: item.id,
          itemName: item.name,
          method: method,
          lockedBy: lockedBy,
          timestamp: nowTimestamp,
          roll: check.roll,
          dc: check.dc,
        };

        if (ext && typeof ext.onLockAttemptFailed === "function") {
          ext.onLockAttemptFailed(eventPayload);
        }

        var alertPayload = {
          id: nextId("alert"),
          type: "lock_attempt_failed",
          method: method,
          targetCharId: ownerId,
          actorCharId: ownerId,
          lockedBy: lockedBy,
          itemId: item.id,
          itemName: item.name,
          roll: check.roll,
          dc: check.dc,
          timestamp: nowTimestamp,
          message:
            "[" +
            method.toUpperCase() +
            " ALERT] " +
            ownerId +
            " failed to unlock " +
            item.name +
            " (roll " +
            check.roll +
            " vs DC " +
            check.dc +
            ").",
        };

        var alertEnqueued = false;
        if (p.ledger && typeof p.ledger.enqueueAlert === "function") {
          p.ledger.enqueueAlert(lockedBy, alertPayload);
          alertEnqueued = true;
        }

        return {
          ok: false,
          unlocked: false,
          method: method,
          reason: "check_failed",
          ownerId: ownerId,
          itemId: item.id,
          itemName: item.name,
          lockedBy: lockedBy,
          d20: check.d20,
          bonus: check.bonus,
          roll: check.roll,
          dc: check.dc,
          alerted: true,
          alert: alertPayload,
          alertEnqueued: alertEnqueued,
        };
      }

      return { ok: false, unlocked: false, reason: "unknown_method", method: method };
    }

    function forceUnlock(ownerId, slotOrItemId) {
      var id = normalizeOwnerId(ownerId);
      var owner = ensureOwner(id);
      var item = resolveTargetItem(owner, slotOrItemId);
      if (!item) return { ok: false, unlocked: false, reason: "item_not_found" };
      if (!item.lock) {
        item.vanillaLockBroken = true;
        return { ok: true, unlocked: true, gmForced: true, itemId: item.id };
      }
      item.lock.locked = false;
      item.vanillaLockBroken = true;
      return {
        ok: true,
        unlocked: true,
        gmForced: true,
        ownerId: id,
        itemId: item.id,
        itemName: item.name,
      };
    }

    // ---- Turn Delta Snapshot / Rollback Support ----

    function captureSlotSnapshot(ownerId, slot) {
      var id = normalizeOwnerId(ownerId);
      var owner = ensureOwner(id);
      var s = normalizeSlot(slot || "armor");
      var equippedVal = deepClone(owner.equipped[s]);
      var itemSnapshots = {};

      if (s === "equippedPiercings" && Array.isArray(equippedVal)) {
        for (var i = 0; i < equippedVal.length; i++) {
          var pid = equippedVal[i];
          if (hasOwn(owner.items, pid)) {
            itemSnapshots[pid] = deepClone(owner.items[pid]);
          }
        }
      } else if (typeof equippedVal === "string" && hasOwn(owner.items, equippedVal)) {
        itemSnapshots[equippedVal] = deepClone(owner.items[equippedVal]);
      }

      return {
        ownerId: id,
        slot: s,
        equippedValue: equippedVal,
        items: itemSnapshots,
      };
    }

    function restoreSlotSnapshot(snapshot) {
      if (!snapshot || typeof snapshot !== "object") return false;
      var id = normalizeOwnerId(snapshot.ownerId || "pc");
      var owner = ensureOwner(id);
      var s = normalizeSlot(snapshot.slot || "armor");

      owner.equipped[s] = deepClone(snapshot.equippedValue);

      if (snapshot.addedItemId && hasOwn(owner.items, snapshot.addedItemId)) {
        delete owner.items[snapshot.addedItemId];
      }

      if (snapshot.items && typeof snapshot.items === "object") {
        var keys = Object.keys(snapshot.items);
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (snapshot.items[k] === null) {
            delete owner.items[k];
          } else {
            owner.items[k] = deepClone(snapshot.items[k]);
          }
        }
      }

      return true;
    }

    function applyWardrobeOp(op, nowTimestamp) {
      if (!op || typeof op !== "object") return { ok: false, reason: "invalid_op" };
      var opType = String(op.op || "").trim();
      var ownerId = normalizeOwnerId(op.ownerId || op.charId || "pc");
      var owner = ensureOwner(ownerId);
      var slot = normalizeSlot(op.slot || (op.item && op.item.slot) || "armor");

      if (opType === "outfit_change") {
        var snapBefore = captureSlotSnapshot(ownerId, slot);
        var itemSpec =
          op.item && typeof op.item === "object"
            ? op.item
            : {
                id: op.itemId || nextId("outfit"),
                name: op.itemName || op.name || op.itemId || "Outfit",
                slot: slot,
                tags: Array.isArray(op.tags) ? op.tags : [],
                fittedBy: op.fittedBy,
                source: op.source || "ai",
              };
        var existedBefore = Boolean(itemSpec.id && hasOwn(owner.items, itemSpec.id));
        var prevTargetItem = existedBefore ? deepClone(owner.items[itemSpec.id]) : null;
        var res = equipItem(ownerId, itemSpec, {
          slot: slot,
          fittedBy: op.fittedBy,
          bypassLock: Boolean(op.bypassLock),
          nowTimestamp: nowTimestamp,
        });
        if (!res.ok) return res;
        if (!existedBefore) {
          snapBefore.addedItemId = res.item.id;
        } else {
          snapBefore.items[res.item.id] = prevTargetItem;
        }
        return {
          ok: true,
          op: opType,
          ownerId: ownerId,
          slot: slot,
          item: res.item,
          snapshot: snapBefore,
        };
      }

      if (opType === "outfit_lock") {
        var target = resolveTargetItem(owner, op.itemId || slot);
        if (!target) return { ok: false, reason: "item_not_found" };
        var lockSnap = captureSlotSnapshot(ownerId, target.slot || slot);
        lockSnap.items[target.id] = deepClone(target);
        var lockRes = lockItem(ownerId, target.id, {
          lockedBy: op.lockedBy || "unknown",
          lockType: op.lockType || "electronic",
          dc: op.dc,
          unlockMethods: op.unlockMethods,
          keyItemId: op.keyItemId,
          reason: op.reason,
          lockedAt: nowTimestamp !== undefined ? nowTimestamp : 0,
        });
        return Object.assign({}, lockRes, {
          op: opType,
          ownerId: ownerId,
          snapshot: lockSnap,
        });
      }

      if (opType === "outfit_unlock") {
        var uTarget = resolveTargetItem(owner, op.itemId || slot);
        if (!uTarget) return { ok: false, reason: "item_not_found" };
        var unlockSnap = captureSlotSnapshot(ownerId, uTarget.slot || slot);
        unlockSnap.items[uTarget.id] = deepClone(uTarget);
        var uRes = forceUnlock(ownerId, uTarget.id);
        return Object.assign({}, uRes, {
          op: opType,
          ownerId: ownerId,
          snapshot: unlockSnap,
        });
      }

      return { ok: false, reason: "unsupported_op" };
    }

    function serialize() {
      var serializedOwners = {};
      var keys = Object.keys(owners);
      for (var i = 0; i < keys.length; i++) {
        serializedOwners[keys[i]] = deepClone(owners[keys[i]]);
      }
      return {
        version: 1,
        useWardrobeProjection: Boolean(useWardrobeProjection),
        owners: serializedOwners,
      };
    }

    function deserialize(data) {
      owners = Object.create(null);
      useWardrobeProjection = true;
      if (!data || typeof data !== "object") return;
      if (typeof data.useWardrobeProjection === "boolean") {
        useWardrobeProjection = data.useWardrobeProjection;
      }
      var rawOwners =
        data.owners && typeof data.owners === "object" ? data.owners : {};
      var keys = Object.keys(rawOwners);
      for (var i = 0; i < keys.length; i++) {
        var normId = normalizeOwnerId(keys[i]);
        var entry = rawOwners[keys[i]];
        if (!entry || typeof entry !== "object") continue;
        var empty = createEmptyOwnerState(normId);
        empty.items = entry.items && typeof entry.items === "object" ? deepClone(entry.items) : {};
        if (entry.equipped && typeof entry.equipped === "object") {
          for (var s = 0; s < ALL_SLOTS.length; s++) {
            var slotName = ALL_SLOTS[s];
            if (hasOwn(entry.equipped, slotName)) {
              empty.equipped[slotName] = deepClone(entry.equipped[slotName]);
            }
          }
        }
        empty.presets =
          entry.presets && typeof entry.presets === "object" ? deepClone(entry.presets) : {};
        owners[normId] = empty;
      }
    }

    function reset() {
      owners = Object.create(null);
      useWardrobeProjection = true;
    }

    if (initialState) {
      deserialize(initialState);
    }

    return {
      ensureOwner: ensureOwner,
      getOwnerWardrobe: getOwnerWardrobe,
      listOwners: listOwners,
      registerItem: registerItem,
      removeItem: removeItem,
      equipItem: equipItem,
      unequipSlot: unequipSlot,
      observeVanillaEquipped: observeVanillaEquipped,
      lockItem: lockItem,
      isSlotLocked: isSlotLocked,
      savePreset: savePreset,
      applyPreset: applyPreset,
      deletePreset: deletePreset,
      listPresets: listPresets,
      setUseWardrobeProjection: setUseWardrobeProjection,
      getUseWardrobeProjection: getUseWardrobeProjection,
      formatPcOutfitPrompt: formatPcOutfitPrompt,
      formatCrewOutfitsPrompt: formatCrewOutfitsPrompt,
      evaluateCrewOutfitChange: evaluateCrewOutfitChange,
      attemptUnlock: attemptUnlock,
      forceUnlock: forceUnlock,
      captureSlotSnapshot: captureSlotSnapshot,
      restoreSlotSnapshot: restoreSlotSnapshot,
      applyWardrobeOp: applyWardrobeOp,
      serialize: serialize,
      deserialize: deserialize,
      reset: reset,
    };
  }

  return {
    CORE_SLOTS: CORE_SLOTS,
    EXTENDED_SLOTS: EXTENDED_SLOTS,
    ALL_SLOTS: ALL_SLOTS,
    ITEM_FLAG_TAG_MAP: ITEM_FLAG_TAG_MAP,
    LOCKPICK_COOLDOWN_MINUTES: LOCKPICK_COOLDOWN_MINUTES,
    mapItemFlags: mapItemFlags,
    getAllowedUnlockMethods: getAllowedUnlockMethods,
    rollUnlockCheck: rollUnlockCheck,
    createWardrobeStore: createWardrobeStore,
  };
});
