(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    var ext = null;
    try {
      ext = require("../core/extension-registry.js");
    } catch (_err) {
      ext = null;
    }
    module.exports = factory(ext);
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.StateReader = factory(root.TiTSAI.ExtensionRegistry || null);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (ExtensionRegistry) {
  "use strict";

  var CORE_SLOTS = [
    "armor",
    "upperUndergarment",
    "lowerUndergarment",
    "accessory",
    "shield",
  ];

  var EXTENDED_SLOTS = [
    "meleeWeapon",
    "rangedWeapon",
    "combatImplant",
    "utilityImplant",
    "equippedPiercings",
  ];

  var ALL_SLOTS = CORE_SLOTS.concat(EXTENDED_SLOTS);

  var ITEM_FLAG_TAG_MAP = {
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
  };

  var KNOWN_ITEM_FLAGS = Object.keys(ITEM_FLAG_TAG_MAP);

  function hasOwn(obj, key) {
    return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function safeCall(fn, ctx, args) {
    if (typeof fn !== "function") return undefined;
    try {
      return fn.apply(ctx, args || []);
    } catch (_err) {
      return undefined;
    }
  }

  function getWin(win) {
    if (win && typeof win === "object") return win;
    if (typeof window !== "undefined") return window;
    return globalThis;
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

  // ---- Pure-JS Synchronous SHA-256 (Node + Browser compatible) ----

  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  function utf8ToBytes(str) {
    var input = String(str === undefined || str === null ? "" : str);
    var bytes = [];
    for (var i = 0; i < input.length; i++) {
      var code = input.charCodeAt(i);
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
        var next = input.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          var cp = 0x10000 + (((code - 0xd800) << 10) | (next - 0xdc00));
          bytes.push(
            0xf0 | (cp >> 18),
            0x80 | ((cp >> 12) & 0x3f),
            0x80 | ((cp >> 6) & 0x3f),
            0x80 | (cp & 0x3f)
          );
          i++;
          continue;
        }
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      } else {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      }
    }
    return bytes;
  }

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function sha256Hex(str) {
    var msg = utf8ToBytes(str);
    var bitLen = msg.length * 8;

    msg.push(0x80);
    while ((msg.length % 64) !== 56) {
      msg.push(0);
    }

    var highBits = Math.floor(bitLen / 0x100000000);
    var lowBits = bitLen >>> 0;
    msg.push(
      (highBits >>> 24) & 0xff,
      (highBits >>> 16) & 0xff,
      (highBits >>> 8) & 0xff,
      highBits & 0xff,
      (lowBits >>> 24) & 0xff,
      (lowBits >>> 16) & 0xff,
      (lowBits >>> 8) & 0xff,
      lowBits & 0xff
    );

    var h0 = 0x6a09e667;
    var h1 = 0xbb67ae85;
    var h2 = 0x3c6ef372;
    var h3 = 0xa54ff53a;
    var h4 = 0x510e527f;
    var h5 = 0x9b05688c;
    var h6 = 0x1f83d9ab;
    var h7 = 0x5be0cd19;

    var w = new Array(64);
    for (var offset = 0; offset < msg.length; offset += 64) {
      for (var t = 0; t < 16; t++) {
        var idx = offset + t * 4;
        w[t] =
          ((msg[idx] << 24) |
            (msg[idx + 1] << 16) |
            (msg[idx + 2] << 8) |
            msg[idx + 3]) >>>
          0;
      }
      for (var t2 = 16; t2 < 64; t2++) {
        var s0 = rotr(w[t2 - 15], 7) ^ rotr(w[t2 - 15], 18) ^ (w[t2 - 15] >>> 3);
        var s1 = rotr(w[t2 - 2], 17) ^ rotr(w[t2 - 2], 19) ^ (w[t2 - 2] >>> 10);
        w[t2] = (w[t2 - 16] + s0 + w[t2 - 7] + s1) >>> 0;
      }

      var a = h0;
      var b = h1;
      var c = h2;
      var d = h3;
      var e = h4;
      var f = h5;
      var g = h6;
      var h = h7;

      for (var j = 0; j < 64; j++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + SHA256_K[j] + w[j]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) >>> 0;

        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
      h5 = (h5 + f) >>> 0;
      h6 = (h6 + g) >>> 0;
      h7 = (h7 + h) >>> 0;
    }

    var words = [h0, h1, h2, h3, h4, h5, h6, h7];
    var hex = "";
    for (var k = 0; k < words.length; k++) {
      hex += ("00000000" + words[k].toString(16)).slice(-8);
    }
    return hex;
  }

  // ---- TiTS Globals & Helpers ----

  function getGamestate(win) {
    var w = getWin(win);
    return w.game && w.game.gamestate ? w.game.gamestate : null;
  }

  function getCharsMap(win) {
    var w = getWin(win);
    var gs = getGamestate(w);
    if (w.chars && typeof w.chars === "object") return w.chars;
    if (gs && gs.characters && typeof gs.characters === "object") return gs.characters;
    return {};
  }

  function getFlagsMap(win) {
    var w = getWin(win);
    var gs = getGamestate(w);
    if (w.flags && typeof w.flags === "object") return w.flags;
    if (gs && gs.flags && typeof gs.flags === "object") return gs.flags;
    return {};
  }

  function getPc(win) {
    var w = getWin(win);
    if (w.pc && typeof w.pc === "object") return w.pc;
    var chars = getCharsMap(w);
    return chars.PC || chars.pc || null;
  }

  function getGlobalConstants(win) {
    var w = getWin(win);
    if (w.GLOBAL && typeof w.GLOBAL === "object") return w.GLOBAL;
    if (typeof globalThis !== "undefined" && globalThis.GLOBAL && typeof globalThis.GLOBAL === "object") {
      return globalThis.GLOBAL;
    }
    return {};
  }

  function buildFlagsDigest(flagsObj) {
    if (!flagsObj || typeof flagsObj !== "object") return "";
    var keys = Object.keys(flagsObj).sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = flagsObj[k];
      if (v === undefined) continue;
      if (typeof v === "function") continue;
      try {
        parts.push(k + "=" + JSON.stringify(v));
      } catch (_err) {
        parts.push(k + "=" + String(v));
      }
    }
    return sha256Hex(parts.join("&"));
  }

  function buildFingerprintPayload(win) {
    var w = getWin(win);
    var gs = getGamestate(w) || {};
    var chars = getCharsMap(w);
    var pc = getPc(w);
    var flags = getFlagsMap(w);

    var charName = "";
    if (gs.gameInstanceInfo && gs.gameInstanceInfo.name) {
      charName = String(gs.gameInstanceInfo.name);
    } else if (pc && pc.short) {
      charName = String(pc.short);
    }

    var days = Number(gs.days !== undefined ? gs.days : w.days !== undefined ? w.days : 0) || 0;
    var hours = Number(gs.hours !== undefined ? gs.hours : w.hours !== undefined ? w.hours : 0) || 0;
    var minutes =
      Number(gs.minutes !== undefined ? gs.minutes : w.minutes !== undefined ? w.minutes : 0) || 0;

    var currentLocation = String(
      gs.currentLocation !== undefined
        ? gs.currentLocation
        : w.currentLocation !== undefined
          ? w.currentLocation
          : ""
    );
    var shipLocation = String(
      gs.shipLocation !== undefined
        ? gs.shipLocation
        : w.shipLocation !== undefined
          ? w.shipLocation
          : ""
    );

    var credits = 0;
    if (chars.PC && typeof chars.PC.credits === "number") {
      credits = chars.PC.credits;
    } else if (pc && typeof pc.credits === "number") {
      credits = pc.credits;
    }

    return {
      charName: charName,
      days: days,
      hours: hours,
      minutes: minutes,
      currentLocation: currentLocation,
      shipLocation: shipLocation,
      credits: credits,
      flagsDigest: buildFlagsDigest(flags),
    };
  }

  function computeSaveFingerprint(win) {
    var payload = buildFingerprintPayload(win);
    return sha256Hex(JSON.stringify(payload));
  }

  // ---- Creature Stats (Methods, NOT properties) ----

  function readNumericStatMethod(creature, methodName, fallbackProp) {
    if (!creature || typeof creature !== "object") return 0;
    var val;
    if (typeof creature[methodName] === "function") {
      val = safeCall(creature[methodName], creature);
    }
    if ((val === undefined || val === null) && fallbackProp && typeof creature[fallbackProp] === "number") {
      val = creature[fallbackProp];
    }
    var num = Number(val);
    return Number.isFinite(num) ? num : 0;
  }

  function readCreatureStats(creature) {
    if (!creature || typeof creature !== "object") {
      return {
        physique: 0,
        reflexes: 0,
        intelligence: 0,
        aim: 0,
        willpower: 0,
        libido: 0,
      };
    }
    return {
      physique: readNumericStatMethod(creature, "physique", "physiqueRaw"),
      reflexes: readNumericStatMethod(creature, "reflexes", "reflexesRaw"),
      intelligence: readNumericStatMethod(creature, "intelligence", "intelligenceRaw"),
      aim: readNumericStatMethod(creature, "aim", "aimRaw"),
      willpower: readNumericStatMethod(creature, "willpower", "willpowerRaw"),
      libido: readNumericStatMethod(creature, "libido", "libidoRaw"),
    };
  }

  // ---- Inventory & Item Flags (Strictly via creature.inventory.*) ----

  function getItemClassName(item) {
    if (!item || typeof item !== "object") return "";
    if (typeof item.getClassName === "function") {
      var res = safeCall(item.getClassName, item);
      if (res) return String(res);
    }
    if (item.vanillaClassName) return String(item.vanillaClassName);
    if (item.className) return String(item.className);
    if (item.classInstance) return String(item.classInstance);
    if (item.constructor && item.constructor.name && item.constructor.name !== "Object") {
      return String(item.constructor.name);
    }
    return "";
  }

  function isEmptySlotPlaceholder(item, inv, slot) {
    if (!item || typeof item !== "object") return true;
    var cls = getItemClassName(item).toLowerCase();
    if (cls === "emptyslot" || cls === "emptyslotitem" || cls === "noitem") {
      return true;
    }
    if (cls === "rock" || cls === "rockslotitem") {
      if (slot === "meleeWeapon" && inv && inv.hasMeleeWeapon === false) return true;
      if (slot === "rangedWeapon" && inv && inv.hasRangedWeapon === false) return true;
      if (inv && inv.equippedItems && !inv.equippedItems[slot]) return true;
    }
    if (
      inv &&
      inv.equippedItems &&
      typeof inv.equippedItems === "object" &&
      (slot === "armor" ||
        slot === "upperUndergarment" ||
        slot === "lowerUndergarment" ||
        slot === "accessory" ||
        slot === "shield" ||
        slot === "meleeWeapon" ||
        slot === "rangedWeapon")
    ) {
      if (!inv.equippedItems[slot] && !item.shortName && !item.longName && !item.name) {
        return true;
      }
      if (!inv.equippedItems[slot] && (cls === "emptyslot" || cls === "rock" || cls === "")) {
        // Real TiTS returns EmptySlotItem (shortName === "") or RockSlotItem
        if (!item.shortName || item.shortName === "nothing" || item.shortName === "Rock") {
          return true;
        }
      }
    }
    if (!item.shortName && !item.longName && !item.name && !cls) {
      return true;
    }
    return false;
  }

  function extractItemFlagsAndTags(item, globalFlagsMap) {
    var flagNames = [];
    var tags = [];
    var seenFlags = Object.create(null);
    var seenTags = Object.create(null);

    function addFlag(name) {
      if (!name) return;
      var s = String(name).trim();
      if (!s) return;
      if (!seenFlags[s]) {
        seenFlags[s] = true;
        flagNames.push(s);
      }
      if (hasOwn(ITEM_FLAG_TAG_MAP, s)) {
        var tag = ITEM_FLAG_TAG_MAP[s];
        if (!seenTags[tag]) {
          seenTags[tag] = true;
          tags.push(tag);
        }
      }
    }

    function addRawTag(tag) {
      var t = String(tag || "").trim().toLowerCase();
      if (t && !seenTags[t]) {
        seenTags[t] = true;
        tags.push(t);
      }
    }

    if (!item || typeof item !== "object") {
      return { itemFlags: flagNames, tags: tags };
    }

    var gMap = globalFlagsMap && typeof globalFlagsMap === "object" ? globalFlagsMap : {};
    var reverseNum = Object.create(null);
    var gKeys = Object.keys(gMap);
    for (var i = 0; i < gKeys.length; i++) {
      var gk = gKeys[i];
      if (gk.indexOf("ITEM_FLAG_") === 0) {
        var gv = gMap[gk];
        if (typeof gv === "number" || typeof gv === "string") {
          reverseNum[String(gv)] = gk;
        }
      }
    }

    // 1. Direct item.hasFlag(GLOBAL.ITEM_FLAG_*) checks
    if (typeof item.hasFlag === "function") {
      for (var k = 0; k < KNOWN_ITEM_FLAGS.length; k++) {
        var flagKey = KNOWN_ITEM_FLAGS[k];
        var constVal = hasOwn(gMap, flagKey) ? gMap[flagKey] : flagKey;
        if (safeCall(item.hasFlag, item, [constVal])) {
          addFlag(flagKey);
        } else if (constVal !== flagKey && safeCall(item.hasFlag, item, [flagKey])) {
          addFlag(flagKey);
        }
      }
    }

    // 2. Array properties (item.itemFlags / item.flags)
    var rawArr = [];
    if (Array.isArray(item.itemFlags)) rawArr = rawArr.concat(item.itemFlags);
    if (Array.isArray(item.flags)) rawArr = rawArr.concat(item.flags);
    for (var r = 0; r < rawArr.length; r++) {
      var f = rawArr[r];
      if (f === null || f === undefined) continue;
      if (typeof f === "string") {
        var trimmed = f.trim();
        if (trimmed.indexOf("ITEM_FLAG_") === 0) {
          addFlag(trimmed);
        } else if (hasOwn(reverseNum, trimmed)) {
          addFlag(reverseNum[trimmed]);
        } else if (hasOwn(ITEM_FLAG_TAG_MAP, "ITEM_FLAG_" + trimmed.toUpperCase())) {
          addFlag("ITEM_FLAG_" + trimmed.toUpperCase());
        } else {
          addRawTag(trimmed);
        }
      } else if (typeof f === "number" && hasOwn(reverseNum, String(f))) {
        addFlag(reverseNum[String(f)]);
      }
    }

    // 3. Preserve existing semantic tags array if present
    if (Array.isArray(item.tags)) {
      for (var ti = 0; ti < item.tags.length; ti++) {
        addRawTag(item.tags[ti]);
      }
    }

    return { itemFlags: flagNames, tags: tags };
  }

  function normalizeItemDescriptor(item, slot, globalFlagsMap, extraKey) {
    if (!item || typeof item !== "object") return null;
    var className = getItemClassName(item);
    var shortName = String(item.shortName || item.name || item.longName || className || "").trim();
    var longName = String(item.longName || item.shortName || item.name || className || "").trim();
    var displayName = longName || shortName || slot;
    var idBase = String(item.id || className || shortName || slot).trim();
    var id = extraKey ? idBase + ":" + extraKey : idBase;
    var flagInfo = extractItemFlagsAndTags(item, globalFlagsMap);

    var desc = "";
    if (typeof item.description === "string") desc = stripHtml(item.description);
    else if (typeof item.description_internal === "string") desc = stripHtml(item.description_internal);

    var tooltip = typeof item.tooltip === "string" ? stripHtml(item.tooltip) : "";

    return {
      id: id,
      slot: slot,
      name: displayName,
      shortName: shortName || displayName,
      longName: longName || displayName,
      description: desc,
      tooltip: tooltip,
      vanillaClassName: className,
      itemFlags: flagInfo.itemFlags,
      tags: flagInfo.tags,
      quantity: typeof item.quantity === "number" ? item.quantity : 1,
      instanceKey:
        item.instanceKey !== undefined
          ? item.instanceKey
          : (className || shortName) + "::" + (extraKey || slot) + "::" + String(item.version || 0),
    };
  }

  function readSlotRawItem(inv, slot) {
    if (!inv || typeof inv !== "object") return null;
    if (slot === "combatImplant" || slot === "utilityImplant") {
      if (inv[slot] && !isEmptySlotPlaceholder(inv[slot], inv, slot)) {
        return inv[slot];
      }
      if (inv.equippedImplants && inv.equippedImplants[slot]) {
        return inv.equippedImplants[slot];
      }
      return null;
    }

    var direct = inv[slot];
    if (direct && !isEmptySlotPlaceholder(direct, inv, slot)) {
      return direct;
    }
    if (inv.equippedItems && inv.equippedItems[slot]) {
      var eq = inv.equippedItems[slot];
      if (!isEmptySlotPlaceholder(eq, inv, slot)) {
        return eq;
      }
    }
    return null;
  }

  function readPiercingsList(inv, globalFlagsMap) {
    var out = [];
    if (!inv || !inv.equippedPiercings) return out;
    var ep = inv.equippedPiercings;
    if (Array.isArray(ep)) {
      for (var i = 0; i < ep.length; i++) {
        var pItem = ep[i];
        if (!pItem || isEmptySlotPlaceholder(pItem, inv, "equippedPiercings")) continue;
        var norm = normalizeItemDescriptor(pItem, "equippedPiercings", globalFlagsMap, "idx_" + i);
        if (norm) out.push(norm);
      }
      return out;
    }
    if (typeof ep === "object") {
      var locKeys = Object.keys(ep);
      for (var k = 0; k < locKeys.length; k++) {
        var loc = locKeys[k];
        var item = ep[loc];
        if (!item || typeof item !== "object" || isEmptySlotPlaceholder(item, inv, "equippedPiercings")) {
          continue;
        }
        var normObj = normalizeItemDescriptor(item, "equippedPiercings", globalFlagsMap, loc);
        if (normObj) {
          normObj.piercingSite = loc;
          out.push(normObj);
        }
      }
    }
    return out;
  }

  function readEquippedGear(creature, globalFlagsMap) {
    var empty = {
      armor: null,
      upperUndergarment: null,
      lowerUndergarment: null,
      accessory: null,
      shield: null,
      meleeWeapon: null,
      rangedWeapon: null,
      combatImplant: null,
      utilityImplant: null,
      equippedPiercings: [],
    };
    if (!creature || !creature.inventory || typeof creature.inventory !== "object") {
      return empty;
    }

    var inv = creature.inventory;
    var gFlags = globalFlagsMap || getGlobalConstants();

    for (var i = 0; i < ALL_SLOTS.length; i++) {
      var slot = ALL_SLOTS[i];
      if (slot === "equippedPiercings") {
        empty.equippedPiercings = readPiercingsList(inv, gFlags);
        continue;
      }
      var raw = readSlotRawItem(inv, slot);
      if (raw) {
        empty[slot] = normalizeItemDescriptor(raw, slot, gFlags);
      }
    }

    return empty;
  }

  function readStorageItems(creature, globalFlagsMap) {
    var out = [];
    if (!creature || !creature.inventory || !Array.isArray(creature.inventory.storage)) {
      return out;
    }
    var gFlags = globalFlagsMap || getGlobalConstants();
    var storage = creature.inventory.storage;
    for (var i = 0; i < storage.length; i++) {
      var item = storage[i];
      if (!item || typeof item !== "object" || isEmptySlotPlaceholder(item, creature.inventory, "storage")) {
        continue;
      }
      var norm = normalizeItemDescriptor(item, item.slot || "storage", gFlags, "st_" + i);
      if (norm) out.push(norm);
    }
    return out;
  }

  function itemMatchesKeyId(item, targetLower) {
    if (!item || typeof item !== "object" || !targetLower) return false;
    var candidates = [
      item.id,
      item.vanillaClassName,
      item.className,
      item.classInstance,
      item.shortName,
      item.longName,
      item.name,
      typeof item.getClassName === "function" ? safeCall(item.getClassName, item) : "",
    ];
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      if (c && String(c).trim().toLowerCase() === targetLower) {
        return true;
      }
    }
    return false;
  }

  function hasVanillaKeyItem(keyItemId, win) {
    var target = String(keyItemId || "").trim().toLowerCase();
    if (!target) return false;
    var w = getWin(win);
    var pc = getPc(w);
    if (!pc || !pc.inventory || typeof pc.inventory !== "object") return false;

    var inv = pc.inventory;
    if (Array.isArray(inv.storage)) {
      for (var i = 0; i < inv.storage.length; i++) {
        if (itemMatchesKeyId(inv.storage[i], target)) return true;
      }
    }

    var gFlags = getGlobalConstants(w);
    var gear = readEquippedGear(pc, gFlags);
    for (var s = 0; s < ALL_SLOTS.length; s++) {
      var slot = ALL_SLOTS[s];
      if (slot === "equippedPiercings") {
        var list = gear.equippedPiercings || [];
        for (var p = 0; p < list.length; p++) {
          if (itemMatchesKeyId(list[p], target)) return true;
        }
      } else if (gear[slot] && itemMatchesKeyId(gear[slot], target)) {
        return true;
      }
    }

    return false;
  }

  // ---- Summaries (Body, Equipped, Status, Location, Time) ----

  function readPcMetaSummary(pc, locInfo, timeInfo) {
    if (!pc || typeof pc !== "object") return "";
    var parts = [];
    var race =
      typeof pc.race === "function"
        ? safeCall(pc.race, pc)
        : pc.originalRace || pc.species || "";
    if (race) parts.push("Race: " + race);

    var gender = "";
    if (typeof pc.gender === "string" && pc.gender.trim()) {
      gender = pc.gender.trim();
    } else if (typeof pc.hasCock === "function" || typeof pc.hasVagina === "function") {
      var hasC = Boolean(safeCall(pc.hasCock, pc));
      var hasV = Boolean(safeCall(pc.hasVagina, pc));
      var hasB = Boolean(typeof pc.hasBreasts === "function" && safeCall(pc.hasBreasts, pc));
      if (hasC && hasV) gender = "Herm";
      else if (hasV) gender = "Female";
      else if (hasC) gender = hasB ? "Male (Feminine)" : "Male";
      else gender = "Androgynous";
    }
    if (gender) parts.push("Gender: " + gender);

    var pronouns = "";
    if (typeof pc.mfn === "function") {
      var subj = safeCall(pc.mfn, pc, ["he", "she", "they"]);
      var obj = safeCall(pc.mfn, pc, ["him", "her", "them"]);
      if (subj && obj) pronouns = subj + "/" + obj;
    }
    if (!pronouns && gender) {
      if (/^female$/i.test(gender)) pronouns = "she/her";
      else if (/^male$/i.test(gender)) pronouns = "he/him";
      else if (typeof pc.femininity === "number") {
        pronouns = pc.femininity >= 60 ? "she/her" : pc.femininity <= 40 ? "he/him" : "they/them";
      } else {
        pronouns = "they/them";
      }
    }
    if (pronouns) parts.push("Pronouns: " + pronouns);

    var charClass = "";
    if (typeof pc.characterClass === "number" && typeof pc.characterClassName === "function") {
      charClass = String(safeCall(pc.characterClassName, pc) || "");
    } else if (typeof pc.charClass === "string" && pc.charClass.trim()) {
      charClass = pc.charClass.trim();
    }
    if (charClass) parts.push("Class: " + charClass);

    if (typeof pc.level === "number") parts.push("Level: " + pc.level);
    if (locInfo && locInfo.locationLabel) parts.push("Location: " + locInfo.locationLabel);
    if (timeInfo && timeInfo.timeLabel) parts.push("Time: " + timeInfo.timeLabel);

    return parts.join(" | ");
  }

  function readPcBodyLines(pc) {
    if (!pc || typeof pc !== "object") return [];
    var lines = [];
    var race =
      typeof pc.race === "function"
        ? safeCall(pc.race, pc)
        : pc.originalRace || pc.species || "";
    if (race) lines.push("Race: " + race);
    if (typeof pc.tallness === "number" && pc.tallness > 0) {
      lines.push("Height: " + Math.round(pc.tallness) + " in");
    }
    if (typeof pc.femininity === "number") {
      lines.push("Femininity: " + Math.round(pc.femininity) + "/100");
    }
    if (pc.skinTone || pc.skinType) {
      lines.push("Skin: " + [pc.skinTone, pc.skinType].filter(Boolean).join(" "));
    }
    if (pc.furColor) lines.push("Fur: " + pc.furColor);
    if (pc.hairColor) lines.push("Hair: " + pc.hairColor);
    if (pc.eyeColor) lines.push("Eyes: " + pc.eyeColor);

    var anatomy = [];
    if (typeof pc.hasCock === "function" && safeCall(pc.hasCock, pc)) anatomy.push("cock");
    if (typeof pc.hasVagina === "function" && safeCall(pc.hasVagina, pc)) anatomy.push("vagina");
    if (typeof pc.hasBreasts === "function" && safeCall(pc.hasBreasts, pc)) anatomy.push("breasts");
    if (anatomy.length > 0) lines.push("Anatomy: " + anatomy.join(", "));
    return lines;
  }

  function readPcBodySummary(pc) {
    if (!pc || typeof pc !== "object") return "";
    var name = pc.short ? String(pc.short) : "Captain";
    var lines = readPcBodyLines(pc);
    if (lines.length === 0) return name;
    var race =
      typeof pc.race === "function"
        ? safeCall(pc.race, pc)
        : pc.originalRace || pc.species || "";
    var header = race ? name + " (" + race + ")" : name;
    var rest = lines.filter(function (l) {
      return l.indexOf("Race: ") !== 0;
    });
    return rest.length > 0 ? header + "; " + rest.join("; ") : header;
  }

  function readActualEquippedSummary(pc, globalFlagsMap) {
    if (!pc) return "None equipped";
    var gear = readEquippedGear(pc, globalFlagsMap);
    var parts = [];
    for (var i = 0; i < ALL_SLOTS.length; i++) {
      var slot = ALL_SLOTS[i];
      if (slot === "equippedPiercings") {
        if (gear.equippedPiercings.length > 0) {
          parts.push(
            "equippedPiercings: " +
              gear.equippedPiercings
                .map(function (p) {
                  return p.name;
                })
                .join(", ")
          );
        }
      } else if (gear[slot]) {
        var tagStr =
          gear[slot].tags && gear[slot].tags.length > 0
            ? " [" + gear[slot].tags.join(", ") + "]"
            : "";
        parts.push(slot + ": " + gear[slot].name + tagStr);
      }
    }
    return parts.length > 0 ? parts.join("; ") : "None equipped";
  }

  function readPcStatusSummary(pc) {
    if (!pc || typeof pc !== "object") return "";
    var stats = readCreatureStats(pc);
    var parts = [];
    if (typeof pc.level === "number") parts.push("Lv." + pc.level);

    var hpMax = typeof pc.HPMax === "function" ? safeCall(pc.HPMax, pc) : pc.HPMax;
    var hpCur = typeof pc.HP === "function" ? safeCall(pc.HP, pc) : pc.HPRaw;
    if (typeof hpCur === "number" && typeof hpMax === "number") {
      parts.push("HP " + Math.round(hpCur) + "/" + Math.round(hpMax));
    }

    var shMax = typeof pc.shieldsMax === "function" ? safeCall(pc.shieldsMax, pc) : pc.shieldsMax;
    var shCur = typeof pc.shields === "function" ? safeCall(pc.shields, pc) : pc.shieldsRaw;
    if (typeof shCur === "number" && typeof shMax === "number" && shMax > 0) {
      parts.push("Shields " + Math.round(shCur) + "/" + Math.round(shMax));
    }

    var lustCur = typeof pc.lust === "function" ? safeCall(pc.lust, pc) : pc.lustRaw;
    if (typeof lustCur === "number") {
      parts.push("Lust " + Math.round(lustCur));
    }

    if (typeof pc.credits === "number") {
      parts.push("Credits " + pc.credits);
    }

    parts.push(
      "Stats[PHY " +
        stats.physique +
        ", REF " +
        stats.reflexes +
        ", INT " +
        stats.intelligence +
        ", AIM " +
        stats.aim +
        ", WIL " +
        stats.willpower +
        ", LIB " +
        stats.libido +
        "]"
    );

    if (Array.isArray(pc.statusEffects) && pc.statusEffects.length > 0) {
      var effNames = [];
      for (var i = 0; i < pc.statusEffects.length; i++) {
        var se = pc.statusEffects[i];
        var n = se && (se.storageName || se.name);
        if (n) effNames.push(String(n));
      }
      if (effNames.length > 0) {
        parts.push("Effects: " + effNames.slice(0, 8).join(", "));
      }
    }

    return parts.join(" | ");
  }

  function readLocationInfo(win, extensionRegistry) {
    var w = getWin(win);
    var gs = getGamestate(w) || {};
    var reg = extensionRegistry || ExtensionRegistry;
    var locationId = String(
      gs.currentLocation !== undefined
        ? gs.currentLocation
        : w.currentLocation !== undefined
          ? w.currentLocation
          : ""
    );
    var shipLocation = String(
      gs.shipLocation !== undefined
        ? gs.shipLocation
        : w.shipLocation !== undefined
          ? w.shipLocation
          : ""
    );

    var planetName = "";
    if (typeof w.getPlanetName === "function") {
      planetName = String(safeCall(w.getPlanetName, w) || "");
    } else if (w.ui && w.ui.state && w.ui.state.planetName) {
      planetName = String(w.ui.state.planetName);
    }

    var systemName = "";
    if (typeof w.getSystemName === "function") {
      systemName = String(safeCall(w.getSystemName, w) || "");
    } else if (w.ui && w.ui.state && w.ui.state.systemName) {
      systemName = String(w.ui.state.systemName);
    }

    var extraLocations = [];
    if (reg && typeof reg.getExtraLocations === "function") {
      var list = reg.getExtraLocations({
        currentLocation: locationId,
        shipLocation: shipLocation,
        planetName: planetName,
        systemName: systemName,
      });
      if (Array.isArray(list)) extraLocations = list;
    }

    var matchedExtra = null;
    var locLower = locationId.toLowerCase();
    for (var i = 0; i < extraLocations.length; i++) {
      var el = extraLocations[i];
      if (!el) continue;
      if (
        (el.id && String(el.id).toLowerCase() === locLower) ||
        (el.name && String(el.name).toLowerCase() === locLower)
      ) {
        matchedExtra = el;
        break;
      }
    }

    var roomTitle = "";
    if (matchedExtra && matchedExtra.name) {
      roomTitle = String(matchedExtra.name);
    } else if (w.ui && w.ui.state && w.ui.state.name) {
      roomTitle = stripHtml(w.ui.state.name);
    } else if (gs._currentRoom && gs._currentRoom.name) {
      roomTitle = stripHtml(gs._currentRoom.name);
    } else {
      roomTitle = locationId;
    }

    var locParts = [];
    if (roomTitle) locParts.push(roomTitle);
    if (planetName && planetName !== roomTitle) locParts.push(planetName);
    if (systemName && systemName !== planetName) locParts.push(systemName);

    return {
      locationId: locationId,
      shipLocation: shipLocation,
      planetName: planetName,
      systemName: systemName,
      locationLabel: locParts.join(" — ") || locationId || "Unknown Location",
      extraLocation: matchedExtra,
      extraLocations: extraLocations,
    };
  }

  function readTimeInfo(win) {
    var w = getWin(win);
    var gs = getGamestate(w) || {};
    var days = Number(gs.days !== undefined ? gs.days : w.days !== undefined ? w.days : 0) || 0;
    var hours = Number(gs.hours !== undefined ? gs.hours : w.hours !== undefined ? w.hours : 0) || 0;
    var minutes =
      Number(gs.minutes !== undefined ? gs.minutes : w.minutes !== undefined ? w.minutes : 0) || 0;

    var ts;
    if (typeof w.GetGameTimestamp === "function") {
      ts = safeCall(w.GetGameTimestamp, w);
    }
    if (typeof ts !== "number" || !Number.isFinite(ts)) {
      ts = days * 1440 + hours * 60 + minutes;
    }

    var period =
      hours < 6 ? "Night" : hours < 12 ? "Morning" : hours < 18 ? "Afternoon" : "Evening";
    var hh = ("0" + Math.max(0, Math.floor(hours))).slice(-2);
    var mm = ("0" + Math.max(0, Math.floor(minutes))).slice(-2);
    var timeLabel = "Day " + days + ", " + hh + ":" + mm + " (" + period + ")";

    return {
      days: days,
      hours: hours,
      minutes: minutes,
      timestamp: ts,
      timeLabel: timeLabel,
    };
  }

  function readCrewInfo(win) {
    var w = getWin(win);
    var chars = getCharsMap(w);
    var recruitedRaw = typeof w.crewRecruited === "function" ? safeCall(w.crewRecruited, w, [true]) : null;
    var onboardRaw = typeof w.crewOnboard === "function" ? safeCall(w.crewOnboard, w, [true]) : null;

    var recruitedSet = Object.create(null);
    var recruitedIds = [];
    var onboardIds = [];

    function pushUnique(arr, seen, id) {
      var norm = String(id || "").trim().toLowerCase();
      if (!norm || norm === "pc" || seen[norm]) return;
      seen[norm] = true;
      arr.push(norm);
    }

    if (Array.isArray(recruitedRaw)) {
      for (var i = 0; i < recruitedRaw.length; i++) {
        pushUnique(recruitedIds, recruitedSet, recruitedRaw[i]);
      }
    } else {
      var charKeys = Object.keys(chars);
      for (var c = 0; c < charKeys.length; c++) {
        var k = charKeys[c];
        var ch = chars[k];
        if (!ch || typeof ch !== "object") continue;
        if (typeof ch.isRecruited === "function" && safeCall(ch.isRecruited, ch)) {
          pushUnique(recruitedIds, recruitedSet, k);
        }
      }
    }

    var onboardSet = Object.create(null);
    if (Array.isArray(onboardRaw)) {
      for (var j = 0; j < onboardRaw.length; j++) {
        pushUnique(onboardIds, onboardSet, onboardRaw[j]);
      }
    }

    return {
      recruitedIds: recruitedIds,
      onboardIds: onboardIds,
      chars: chars,
    };
  }

  function readSnapshot(win, opts) {
    var w = getWin(win);
    var options = opts && typeof opts === "object" ? opts : {};
    var pc = getPc(w);
    var flags = getFlagsMap(w);
    var gFlags = getGlobalConstants(w);
    var pcStats = readCreatureStats(pc);
    var equippedGear = readEquippedGear(pc, gFlags);
    var locInfo = readLocationInfo(w, options.extensionRegistry);
    var timeInfo = readTimeInfo(w);
    var crewInfo = readCrewInfo(w);

    var pcRace = "";
    if (pc) {
      pcRace =
        typeof pc.race === "function"
          ? String(safeCall(pc.race, pc) || "")
          : String(pc.originalRace || pc.species || "");
    }

    return {
      pcName: pc && pc.short ? String(pc.short) : "Captain",
      pcRace: pcRace,
      pcStats: pcStats,
      pcMetaSummary: readPcMetaSummary(pc, locInfo, timeInfo),
      pcBodyLines: readPcBodyLines(pc),
      pcBodySummary: readPcBodySummary(pc),
      actualEquippedSummary: readActualEquippedSummary(pc, gFlags),
      pcStatusSummary: readPcStatusSummary(pc),
      equippedGear: equippedGear,
      locationId: locInfo.locationId,
      shipLocation: locInfo.shipLocation,
      planetName: locInfo.planetName,
      systemName: locInfo.systemName,
      locationLabel: locInfo.locationLabel,
      extraLocation: locInfo.extraLocation,
      extraLocations: locInfo.extraLocations,
      days: timeInfo.days,
      hours: timeInfo.hours,
      minutes: timeInfo.minutes,
      timestamp: timeInfo.timestamp,
      timeLabel: timeInfo.timeLabel,
      recruitedIds: crewInfo.recruitedIds,
      onboardIds: crewInfo.onboardIds,
      flags: flags,
      chars: crewInfo.chars,
      fingerprint: computeSaveFingerprint(w),
    };
  }

  return {
    CORE_SLOTS: CORE_SLOTS,
    EXTENDED_SLOTS: EXTENDED_SLOTS,
    ALL_SLOTS: ALL_SLOTS,
    ITEM_FLAG_TAG_MAP: ITEM_FLAG_TAG_MAP,
    sha256Hex: sha256Hex,
    stripHtml: stripHtml,
    buildFingerprintPayload: buildFingerprintPayload,
    computeSaveFingerprint: computeSaveFingerprint,
    readCreatureStats: readCreatureStats,
    extractItemFlagsAndTags: extractItemFlagsAndTags,
    readEquippedGear: readEquippedGear,
    readStorageItems: readStorageItems,
    hasVanillaKeyItem: hasVanillaKeyItem,
    readPcMetaSummary: readPcMetaSummary,
    readPcBodyLines: readPcBodyLines,
    readPcBodySummary: readPcBodySummary,
    readActualEquippedSummary: readActualEquippedSummary,
    readPcStatusSummary: readPcStatusSummary,
    readLocationInfo: readLocationInfo,
    readTimeInfo: readTimeInfo,
    readCrewInfo: readCrewInfo,
    readSnapshot: readSnapshot,
    readState: readSnapshot,
  };
});
