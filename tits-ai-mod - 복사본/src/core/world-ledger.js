(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.WorldLedger = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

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

  function normalizeCharId(charId) {
    return String(charId === undefined || charId === null ? "" : charId)
      .trim()
      .toLowerCase();
  }

  function clampMetric(val) {
    var num = Number(val);
    if (!Number.isFinite(num)) return 0;
    return Math.max(-100, Math.min(100, Math.round(num)));
  }

  function normalizeVisibility(v) {
    return String(v || "private").trim().toLowerCase() === "mark" ? "mark" : "private";
  }

  function normalizeVisibleTo(vt) {
    if (Array.isArray(vt)) {
      return vt
        .map(function (x) {
          return String(x || "").trim().toLowerCase();
        })
        .filter(Boolean);
    }
    var s = String(vt || "all").trim().toLowerCase();
    if (s === "party" || s === "all") return s;
    return s ? [s] : "all";
  }

  function createEmptyDynamicProfile(charId) {
    return {
      charId: charId,
      impression: 0,
      credibility: 0,
      deference: 0,
      dynamicNotes: [],
      alertQueue: [],
    };
  }

  function createWorldLedger(initialState) {
    var items = [];
    var traits = [];
    var tempEffects = [];
    var quests = [];
    var dynamicProfiles = Object.create(null);
    var turnDeltaSnapshots = Object.create(null);
    var boundWardrobeStore = null;
    var seqCounter = 0;

    function nextId(prefix) {
      seqCounter += 1;
      return prefix + "_" + seqCounter;
    }

    function ensureDynamicProfile(charId) {
      var cid = normalizeCharId(charId);
      if (!cid) {
        throw new Error("WorldLedger: charId must be a non-empty string");
      }
      if (!hasOwn(dynamicProfiles, cid)) {
        dynamicProfiles[cid] = createEmptyDynamicProfile(cid);
      }
      return dynamicProfiles[cid];
    }

    function getDynamicProfile(charId) {
      var cid = normalizeCharId(charId);
      if (!cid || !hasOwn(dynamicProfiles, cid)) return null;
      return deepClone(dynamicProfiles[cid]);
    }

    function getAllDynamicProfiles() {
      var out = {};
      var keys = Object.keys(dynamicProfiles);
      for (var i = 0; i < keys.length; i++) {
        out[keys[i]] = deepClone(dynamicProfiles[keys[i]]);
      }
      return out;
    }

    // ---- GM Manual CRUD ----

    function findIndexByIdOrName(list, idOrName, nameField) {
      var key = String(idOrName || "").trim();
      if (!key) return -1;
      var lower = key.toLowerCase();
      var nf = nameField || "name";
      for (var i = 0; i < list.length; i++) {
        var entry = list[i];
        if (!entry) continue;
        if (String(entry.id || "") === key || String(entry.id || "").toLowerCase() === lower) {
          return i;
        }
        if (entry[nf] && String(entry[nf]).toLowerCase() === lower) {
          return i;
        }
      }
      return -1;
    }

    function upsertItem(input, nowTimestamp) {
      var src = input && typeof input === "object" ? input : {};
      var id = String(src.id || "").trim() || nextId("item");
      var idx = findIndexByIdOrName(items, src.id || src.name, "name");
      var existing = idx >= 0 ? items[idx] : null;
      var rec = {
        id: existing ? existing.id : id,
        name: String(src.name || (existing && existing.name) || id).trim(),
        category: String(src.category || (existing && existing.category) || "misc").trim(),
        slot: src.slot !== undefined ? src.slot : existing ? existing.slot : null,
        tags: Array.isArray(src.tags)
          ? src.tags.slice()
          : existing && Array.isArray(existing.tags)
            ? existing.tags.slice()
            : [],
        description: String(
          src.description !== undefined ? src.description : existing ? existing.description : ""
        ),
        effectOnUse:
          src.effectOnUse !== undefined
            ? deepClone(src.effectOnUse)
            : existing
              ? deepClone(existing.effectOnUse)
              : null,
        originCharId:
          src.originCharId !== undefined
            ? src.originCharId
              ? normalizeCharId(src.originCharId)
              : null
            : existing
              ? existing.originCharId
              : null,
        acquiredAt:
          src.acquiredAt !== undefined
            ? Number(src.acquiredAt)
            : existing
              ? existing.acquiredAt
              : Number.isFinite(Number(nowTimestamp))
                ? Number(nowTimestamp)
                : 0,
      };
      if (idx >= 0) {
        items[idx] = rec;
      } else {
        items.push(rec);
      }
      return deepClone(rec);
    }

    function removeItem(idOrName) {
      var idx = findIndexByIdOrName(items, idOrName, "name");
      if (idx < 0) return false;
      items.splice(idx, 1);
      return true;
    }

    function upsertTrait(input, nowTimestamp) {
      var src = input && typeof input === "object" ? input : {};
      var id = String(src.id || "").trim() || nextId("trait");
      var idx = findIndexByIdOrName(traits, src.id || src.name, "name");
      var existing = idx >= 0 ? traits[idx] : null;
      var visibility = normalizeVisibility(
        src.visibility !== undefined ? src.visibility : existing ? existing.visibility : "private"
      );
      var rec = {
        id: existing ? existing.id : id,
        name: String(src.name || (existing && existing.name) || id).trim(),
        description: String(
          src.description !== undefined ? src.description : existing ? existing.description : ""
        ),
        visibility: visibility,
        visibleTo:
          visibility === "mark"
            ? normalizeVisibleTo(
                src.visibleTo !== undefined
                  ? src.visibleTo
                  : existing
                    ? existing.visibleTo
                    : "all"
              )
            : "private",
        targetCharId:
          src.targetCharId !== undefined
            ? src.targetCharId
              ? normalizeCharId(src.targetCharId)
              : null
            : existing
              ? existing.targetCharId
              : null,
        acquiredAt:
          src.acquiredAt !== undefined
            ? Number(src.acquiredAt)
            : existing
              ? existing.acquiredAt
              : Number.isFinite(Number(nowTimestamp))
                ? Number(nowTimestamp)
                : 0,
      };
      if (idx >= 0) {
        traits[idx] = rec;
      } else {
        traits.push(rec);
      }
      return deepClone(rec);
    }

    function removeTrait(idOrName) {
      var idx = findIndexByIdOrName(traits, idOrName, "name");
      if (idx < 0) return false;
      traits.splice(idx, 1);
      return true;
    }

    function upsertEffect(input, nowTimestamp) {
      var src = input && typeof input === "object" ? input : {};
      var id = String(src.id || "").trim() || nextId("eff");
      var idx = findIndexByIdOrName(tempEffects, src.id || src.name, "name");
      var existing = idx >= 0 ? tempEffects[idx] : null;
      var appliedAt = Number.isFinite(Number(src.appliedAt))
        ? Number(src.appliedAt)
        : existing
          ? existing.appliedAt
          : Number.isFinite(Number(nowTimestamp))
            ? Number(nowTimestamp)
            : 0;
      var durationMinutes =
        src.durationMinutes === null
          ? null
          : src.durationMinutes !== undefined
            ? Number(src.durationMinutes)
            : existing
              ? existing.durationMinutes
              : null;
      var expiresAt =
        src.expiresAt !== undefined
          ? src.expiresAt === null
            ? null
            : Number(src.expiresAt)
          : durationMinutes !== null && Number.isFinite(durationMinutes)
            ? appliedAt + durationMinutes
            : null;

      var rec = {
        id: existing ? existing.id : id,
        name: String(src.name || (existing && existing.name) || id).trim(),
        description: String(
          src.description !== undefined ? src.description : existing ? existing.description : ""
        ),
        appliedAt: appliedAt,
        durationMinutes: durationMinutes,
        expiresAt: expiresAt,
        removable:
          src.removable !== undefined
            ? Boolean(src.removable)
            : existing
              ? existing.removable
              : true,
        sourceCharId:
          src.sourceCharId !== undefined
            ? src.sourceCharId
              ? normalizeCharId(src.sourceCharId)
              : null
            : existing
              ? existing.sourceCharId
              : null,
      };
      if (idx >= 0) {
        tempEffects[idx] = rec;
      } else {
        tempEffects.push(rec);
      }
      return deepClone(rec);
    }

    function removeEffect(idOrName) {
      var idx = findIndexByIdOrName(tempEffects, idOrName, "name");
      if (idx < 0) return false;
      tempEffects.splice(idx, 1);
      return true;
    }

    function upsertQuest(input, nowTimestamp) {
      var src = input && typeof input === "object" ? input : {};
      var id = String(src.id || "").trim() || nextId("quest");
      var idx = findIndexByIdOrName(quests, src.id || src.title, "title");
      var existing = idx >= 0 ? quests[idx] : null;
      var rawStatus = String(
        src.status !== undefined ? src.status : existing ? existing.status : "active"
      )
        .trim()
        .toLowerCase();
      var status =
        rawStatus === "completed" || rawStatus === "failed" ? rawStatus : "active";

      var rec = {
        id: existing ? existing.id : id,
        title: String(src.title || src.name || (existing && existing.title) || id).trim(),
        description: String(
          src.description !== undefined ? src.description : existing ? existing.description : ""
        ),
        giverCharId:
          src.giverCharId !== undefined
            ? src.giverCharId
              ? normalizeCharId(src.giverCharId)
              : null
            : existing
              ? existing.giverCharId
              : null,
        status: status,
        dueAt:
          src.dueAt !== undefined
            ? src.dueAt === null
              ? null
              : Number(src.dueAt)
            : existing
              ? existing.dueAt
              : null,
        objectives: Array.isArray(src.objectives)
          ? deepClone(src.objectives)
          : existing && Array.isArray(existing.objectives)
            ? deepClone(existing.objectives)
            : [],
        updatedAt: Number.isFinite(Number(nowTimestamp)) ? Number(nowTimestamp) : 0,
      };
      if (idx >= 0) {
        quests[idx] = rec;
      } else {
        quests.push(rec);
      }
      return deepClone(rec);
    }

    function removeQuest(idOrTitle) {
      var idx = findIndexByIdOrName(quests, idOrTitle, "title");
      if (idx < 0) return false;
      quests.splice(idx, 1);
      return true;
    }

    function setRelation(charId, patch) {
      var prof = ensureDynamicProfile(charId);
      var p = patch && typeof patch === "object" ? patch : {};
      if (hasOwn(p, "impression")) prof.impression = clampMetric(p.impression);
      if (hasOwn(p, "credibility")) prof.credibility = clampMetric(p.credibility);
      if (hasOwn(p, "deference")) prof.deference = clampMetric(p.deference);
      if (Array.isArray(p.dynamicNotes)) prof.dynamicNotes = p.dynamicNotes.slice();
      return deepClone(prof);
    }

    function addDynamicNote(charId, note) {
      var text = String(note || "").trim();
      if (!text) return null;
      var prof = ensureDynamicProfile(charId);
      prof.dynamicNotes.push(text);
      return deepClone(prof);
    }

    function enqueueAlert(charId, alert) {
      var prof = ensureDynamicProfile(charId);
      var entry =
        alert && typeof alert === "object"
          ? deepClone(alert)
          : { id: nextId("alert"), message: String(alert || "") };
      if (!entry.id) entry.id = nextId("alert");
      prof.alertQueue.push(entry);
      return deepClone(entry);
    }

    function clearAlert(charId, alertIdOrIndex) {
      var cid = normalizeCharId(charId);
      if (!cid || !hasOwn(dynamicProfiles, cid)) return [];
      var prof = dynamicProfiles[cid];
      if (!Array.isArray(prof.alertQueue) || prof.alertQueue.length === 0) return [];

      if (alertIdOrIndex === undefined || alertIdOrIndex === null || alertIdOrIndex === "") {
        var clearedAll = deepClone(prof.alertQueue);
        prof.alertQueue = [];
        return clearedAll;
      }

      if (typeof alertIdOrIndex === "number" && Number.isInteger(alertIdOrIndex)) {
        if (alertIdOrIndex < 0 || alertIdOrIndex >= prof.alertQueue.length) return [];
        return prof.alertQueue.splice(alertIdOrIndex, 1);
      }

      var targetId = String(alertIdOrIndex).trim();
      var removed = [];
      var remaining = [];
      for (var i = 0; i < prof.alertQueue.length; i++) {
        var a = prof.alertQueue[i];
        if (a && String(a.id || "") === targetId) {
          removed.push(a);
        } else {
          remaining.push(a);
        }
      }
      prof.alertQueue = remaining;
      return removed;
    }

    // ---- Expiry Watcher ----

    function checkExpiredEffects(nowTimestamp) {
      var now = Number(nowTimestamp);
      if (!Number.isFinite(now)) return [];
      var expired = [];
      var active = [];
      for (var i = 0; i < tempEffects.length; i++) {
        var eff = tempEffects[i];
        if (
          eff &&
          eff.expiresAt !== null &&
          eff.expiresAt !== undefined &&
          Number.isFinite(Number(eff.expiresAt)) &&
          now >= Number(eff.expiresAt)
        ) {
          expired.push(deepClone(eff));
        } else {
          active.push(eff);
        }
      }
      tempEffects = active;
      return expired;
    }

    // ---- Participant-aware Visibility Formatting ----

    function isMarkVisibleToParticipants(mark, participantList, opts) {
      if (!mark || mark.visibility !== "mark") return false;
      var vt = mark.visibleTo;
      if (vt === "all") return true;

      var options = opts && typeof opts === "object" ? opts : {};
      var partySet = Object.create(null);
      var partySources = []
        .concat(Array.isArray(options.partyIds) ? options.partyIds : [])
        .concat(Array.isArray(options.crewIds) ? options.crewIds : [])
        .concat(Array.isArray(options.recruitedIds) ? options.recruitedIds : []);
      for (var i = 0; i < partySources.length; i++) {
        var pid = normalizeCharId(partySources[i]);
        if (pid) partySet[pid] = true;
      }

      var raceMap = Object.create(null);
      var rawRaces = options.participantRaces || options.charRaces || {};
      if (rawRaces && typeof rawRaces === "object") {
        var rKeys = Object.keys(rawRaces);
        for (var r = 0; r < rKeys.length; r++) {
          var rk = normalizeCharId(rKeys[r]);
          if (rk && rawRaces[rKeys[r]]) {
            raceMap[rk] = String(rawRaces[rKeys[r]]).trim().toLowerCase();
          }
        }
      }
      if (options.chars && typeof options.chars === "object") {
        var cKeys = Object.keys(options.chars);
        for (var c = 0; c < cKeys.length; c++) {
          var ck = normalizeCharId(cKeys[c]);
          var ch = options.chars[cKeys[c]];
          if (ck && ch && (ch.race || ch.originalRace) && !raceMap[ck]) {
            raceMap[ck] = String(ch.race || ch.originalRace).trim().toLowerCase();
          }
        }
      }

      var hasPartyParticipant = false;
      var pSet = Object.create(null);
      var pRaces = Object.create(null);
      for (var p = 0; p < participantList.length; p++) {
        var pId = participantList[p];
        pSet[pId] = true;
        if (partySet[pId]) hasPartyParticipant = true;
        if (raceMap[pId]) pRaces[raceMap[pId]] = true;
      }

      if (vt === "party") {
        return hasPartyParticipant;
      }

      if (Array.isArray(vt)) {
        for (var t = 0; t < vt.length; t++) {
          var tok = String(vt[t] || "").trim().toLowerCase();
          if (!tok) continue;
          if (tok === "all") return true;
          if (tok === "party" && hasPartyParticipant) return true;
          if (pSet[tok]) return true;
          if (pRaces[tok]) return true;
          if (tok.indexOf("race:") === 0 && pRaces[tok.slice(5)]) return true;
        }
      }
      return false;
    }

    function getActiveLedgerView(participants, opts) {
      var pList = Array.isArray(participants)
        ? participants.map(normalizeCharId).filter(Boolean)
        : [];
      var options = opts && typeof opts === "object" ? opts : {};

      // Private traits are NEVER exposed in prompt ledger formatting
      var visibleMarks = [];
      for (var i = 0; i < traits.length; i++) {
        var tr = traits[i];
        if (!tr || tr.visibility !== "mark") continue;
        if (isMarkVisibleToParticipants(tr, pList, options)) {
          visibleMarks.push(deepClone(tr));
        }
      }

      var activeEffects = deepClone(tempEffects);
      var activeQuests = quests
        .filter(function (q) {
          return q && q.status === "active";
        })
        .map(deepClone);

      var lines = [];
      if (visibleMarks.length > 0) {
        lines.push(
          "Visible Marks: " +
            visibleMarks
              .map(function (m) {
                return m.description ? m.name + " (" + m.description + ")" : m.name;
              })
              .join("; ")
        );
      }
      if (activeEffects.length > 0) {
        lines.push(
          "Temporary Effects: " +
            activeEffects
              .map(function (e) {
                return e.description ? e.name + " (" + e.description + ")" : e.name;
              })
              .join("; ")
        );
      }
      if (activeQuests.length > 0) {
        lines.push(
          "Active Quests: " +
            activeQuests
              .map(function (q) {
                return q.description ? q.title + " - " + q.description : q.title;
              })
              .join("; ")
        );
      }
      if (options.includeItems && items.length > 0) {
        lines.push(
          "Notable Items: " +
            items
              .map(function (it) {
                return it.name;
              })
              .join(", ")
        );
      }

      return {
        text: lines.join("\n"),
        visibleMarks: visibleMarks,
        activeEffects: activeEffects,
        activeQuests: activeQuests,
        items: options.includeItems ? deepClone(items) : [],
      };
    }

    function formatActiveLedger(participants, opts) {
      return getActiveLedgerView(participants, opts).text;
    }

    // ---- Turn Delta Application & Snapshot Rollback ----

    function applyTurnDelta(turnId, ops, nowTimestamp, wardrobeStore) {
      var tid = String(turnId || "").trim();
      if (!tid) {
        throw new Error("WorldLedger.applyTurnDelta requires a non-empty turnId");
      }
      if (wardrobeStore) {
        boundWardrobeStore = wardrobeStore;
      }
      var wStore = wardrobeStore || boundWardrobeStore;
      var now = Number.isFinite(Number(nowTimestamp)) ? Number(nowTimestamp) : 0;
      var opList = Array.isArray(ops) ? ops : [];
      var inverseOps = [];
      var applied = [];
      var skipped = [];

      for (var i = 0; i < opList.length; i++) {
        var op = opList[i];
        if (!op || typeof op !== "object") continue;
        var type = String(op.op || "").trim();

        if (type === "item_add") {
          var existingIdx = findIndexByIdOrName(items, op.id || op.name, "name");
          var prevItem = existingIdx >= 0 ? deepClone(items[existingIdx]) : null;
          var addedItem = upsertItem(op, now);
          inverseOps.push({
            kind: "restore_item",
            itemId: addedItem.id,
            prevItem: prevItem,
          });
          // Auto-register wearable AI items in PC wardrobe if wardrobeStore is linked
          if (wStore && addedItem.slot && typeof wStore.registerItem === "function") {
            var pcWardrobe = wStore.getOwnerWardrobe("pc");
            var existedInWardrobe = Boolean(pcWardrobe && pcWardrobe.items && pcWardrobe.items[addedItem.id]);
            var prevWItem = existedInWardrobe ? deepClone(pcWardrobe.items[addedItem.id]) : null;
            wStore.registerItem("pc", Object.assign({}, addedItem, { source: "ai" }));
            inverseOps.push({
              kind: "wardrobe_item_restore",
              ownerId: "pc",
              itemId: addedItem.id,
              existedBefore: existedInWardrobe,
              prevItem: prevWItem,
            });
          }
          applied.push({ op: type, id: addedItem.id, name: addedItem.name });
          continue;
        }

        if (type === "item_remove") {
          var remIdx = findIndexByIdOrName(items, op.id || op.itemId || op.name, "name");
          if (remIdx < 0) {
            skipped.push({ op: type, reason: "not_found" });
            continue;
          }
          var removedItem = deepClone(items[remIdx]);
          items.splice(remIdx, 1);
          inverseOps.push({
            kind: "restore_item_at",
            index: remIdx,
            item: removedItem,
          });
          applied.push({ op: type, id: removedItem.id, name: removedItem.name });
          continue;
        }

        if (type === "trait_add" || type === "mark_add") {
          var vis = type === "mark_add" ? "mark" : normalizeVisibility(op.visibility || "private");
          var tIdx = findIndexByIdOrName(traits, op.id || op.name, "name");
          var prevTrait = tIdx >= 0 ? deepClone(traits[tIdx]) : null;
          var addedTrait = upsertTrait(
            Object.assign({}, op, {
              visibility: vis,
              visibleTo: vis === "mark" ? op.visibleTo || "all" : "private",
            }),
            now
          );
          inverseOps.push({
            kind: "restore_trait",
            traitId: addedTrait.id,
            prevTrait: prevTrait,
          });
          applied.push({ op: type, id: addedTrait.id, name: addedTrait.name, visibility: vis });
          continue;
        }

        if (type === "trait_remove" || type === "mark_remove") {
          var rtIdx = findIndexByIdOrName(traits, op.id || op.traitId || op.name, "name");
          if (rtIdx < 0) {
            skipped.push({ op: type, reason: "not_found" });
            continue;
          }
          var removedTrait = deepClone(traits[rtIdx]);
          traits.splice(rtIdx, 1);
          inverseOps.push({
            kind: "restore_trait_at",
            index: rtIdx,
            trait: removedTrait,
          });
          applied.push({ op: type, id: removedTrait.id, name: removedTrait.name });
          continue;
        }

        if (type === "effect_add") {
          var eIdx = findIndexByIdOrName(tempEffects, op.id || op.name, "name");
          var prevEff = eIdx >= 0 ? deepClone(tempEffects[eIdx]) : null;
          var addedEff = upsertEffect(op, now);
          inverseOps.push({
            kind: "restore_effect",
            effectId: addedEff.id,
            prevEffect: prevEff,
          });
          applied.push({ op: type, id: addedEff.id, name: addedEff.name });
          continue;
        }

        if (type === "effect_remove") {
          var reIdx = findIndexByIdOrName(tempEffects, op.id || op.effectId || op.name, "name");
          if (reIdx < 0) {
            skipped.push({ op: type, reason: "not_found" });
            continue;
          }
          var removedEff = deepClone(tempEffects[reIdx]);
          tempEffects.splice(reIdx, 1);
          inverseOps.push({
            kind: "restore_effect_at",
            index: reIdx,
            effect: removedEff,
          });
          applied.push({ op: type, id: removedEff.id, name: removedEff.name });
          continue;
        }

        if (type === "quest_add" || type === "quest_update") {
          var qKey = op.id || op.questId || op.title || op.name;
          var qIdx = findIndexByIdOrName(quests, qKey, "title");
          var prevQuest = qIdx >= 0 ? deepClone(quests[qIdx]) : null;
          if (type === "quest_update" && qIdx < 0) {
            skipped.push({ op: type, reason: "not_found" });
            continue;
          }
          var mergedQuest = upsertQuest(
            Object.assign({}, prevQuest || {}, op, {
              id: prevQuest ? prevQuest.id : op.id,
            }),
            now
          );
          inverseOps.push({
            kind: "restore_quest",
            questId: mergedQuest.id,
            prevQuest: prevQuest,
          });
          applied.push({ op: type, id: mergedQuest.id, title: mergedQuest.title, status: mergedQuest.status });
          continue;
        }

        if (type === "outfit_change" || type === "outfit_lock" || type === "outfit_unlock") {
          if (!wStore || typeof wStore.applyWardrobeOp !== "function") {
            skipped.push({ op: type, reason: "no_wardrobe_store" });
            continue;
          }
          var wRes = wStore.applyWardrobeOp(op, now);
          if (!wRes.ok) {
            skipped.push({ op: type, reason: wRes.reason || "wardrobe_op_failed" });
            continue;
          }
          inverseOps.push({
            kind: "wardrobe_restore",
            snapshot: wRes.snapshot,
          });
          applied.push({ op: type, ownerId: wRes.ownerId, slot: wRes.slot || op.slot });
          continue;
        }

        if (type === "relation_delta") {
          var cid = normalizeCharId(op.charId);
          if (!cid) {
            skipped.push({ op: type, reason: "missing_charId" });
            continue;
          }
          var hadBefore = hasOwn(dynamicProfiles, cid);
          var prof = ensureDynamicProfile(cid);
          var prevMetrics = {
            impression: prof.impression,
            credibility: prof.credibility,
            deference: prof.deference,
          };
          var prevNoteLen = prof.dynamicNotes.length;

          if (Number.isFinite(Number(op.impression))) {
            prof.impression = clampMetric(prof.impression + Number(op.impression));
          }
          if (Number.isFinite(Number(op.credibility))) {
            prof.credibility = clampMetric(prof.credibility + Number(op.credibility));
          }
          if (Number.isFinite(Number(op.deference))) {
            prof.deference = clampMetric(prof.deference + Number(op.deference));
          }
          if (typeof op.note === "string" && op.note.trim()) {
            prof.dynamicNotes.push(op.note.trim());
          }

          inverseOps.push({
            kind: "restore_relation",
            charId: cid,
            hadBefore: hadBefore,
            prevMetrics: prevMetrics,
            prevNoteLen: prevNoteLen,
          });
          applied.push({
            op: type,
            charId: cid,
            impression: prof.impression,
            credibility: prof.credibility,
            deference: prof.deference,
          });
          continue;
        }

        if (type === "alert_clear") {
          var aCid = normalizeCharId(op.charId || op.lockedBy);
          if (!aCid || !hasOwn(dynamicProfiles, aCid)) {
            skipped.push({ op: type, reason: "not_found" });
            continue;
          }
          var aProf = dynamicProfiles[aCid];
          var prevQueue = deepClone(aProf.alertQueue || []);
          var cleared = clearAlert(aCid, op.alertId !== undefined ? op.alertId : op.index);
          if (cleared.length === 0) {
            skipped.push({ op: type, reason: "no_matching_alerts" });
            continue;
          }
          inverseOps.push({
            kind: "restore_alerts",
            charId: aCid,
            prevQueue: prevQueue,
          });
          applied.push({ op: type, charId: aCid, clearedCount: cleared.length });
          continue;
        }

        skipped.push({ op: type, reason: "unknown_op" });
      }

      var snapshot = {
        turnId: tid,
        timestamp: now,
        inverseOps: inverseOps,
      };
      turnDeltaSnapshots[tid] = snapshot;

      return {
        turnId: tid,
        applied: applied,
        skipped: skipped,
        snapshot: deepClone(snapshot),
      };
    }

    function rollbackTurn(turnId, wardrobeStore) {
      var tid = String(turnId || "").trim();
      if (!tid || !hasOwn(turnDeltaSnapshots, tid)) {
        return { ok: false, reason: "no_snapshot", turnId: tid, rolledBack: 0 };
      }
      var snap = turnDeltaSnapshots[tid];
      var wStore = wardrobeStore || boundWardrobeStore;
      var invList = Array.isArray(snap.inverseOps) ? snap.inverseOps : [];
      var rolledBack = 0;

      for (var i = invList.length - 1; i >= 0; i--) {
        var inv = invList[i];
        if (!inv) continue;

        if (inv.kind === "restore_item") {
          var iIdx = findIndexByIdOrName(items, inv.itemId, "name");
          if (inv.prevItem) {
            if (iIdx >= 0) items[iIdx] = deepClone(inv.prevItem);
            else items.push(deepClone(inv.prevItem));
          } else if (iIdx >= 0) {
            items.splice(iIdx, 1);
          }
          rolledBack += 1;
        } else if (inv.kind === "restore_item_at") {
          items.splice(Math.min(inv.index, items.length), 0, deepClone(inv.item));
          rolledBack += 1;
        } else if (inv.kind === "wardrobe_item_restore") {
          if (wStore) {
            if (!inv.existedBefore) {
              wStore.removeItem(inv.ownerId, inv.itemId);
            } else if (inv.prevItem) {
              wStore.registerItem(inv.ownerId, inv.prevItem);
            }
          }
          rolledBack += 1;
        } else if (inv.kind === "restore_trait") {
          var tIdx = findIndexByIdOrName(traits, inv.traitId, "name");
          if (inv.prevTrait) {
            if (tIdx >= 0) traits[tIdx] = deepClone(inv.prevTrait);
            else traits.push(deepClone(inv.prevTrait));
          } else if (tIdx >= 0) {
            traits.splice(tIdx, 1);
          }
          rolledBack += 1;
        } else if (inv.kind === "restore_trait_at") {
          traits.splice(Math.min(inv.index, traits.length), 0, deepClone(inv.trait));
          rolledBack += 1;
        } else if (inv.kind === "restore_effect") {
          var eIdx = findIndexByIdOrName(tempEffects, inv.effectId, "name");
          if (inv.prevEffect) {
            if (eIdx >= 0) tempEffects[eIdx] = deepClone(inv.prevEffect);
            else tempEffects.push(deepClone(inv.prevEffect));
          } else if (eIdx >= 0) {
            tempEffects.splice(eIdx, 1);
          }
          rolledBack += 1;
        } else if (inv.kind === "restore_effect_at") {
          tempEffects.splice(Math.min(inv.index, tempEffects.length), 0, deepClone(inv.effect));
          rolledBack += 1;
        } else if (inv.kind === "restore_quest") {
          var qIdx = findIndexByIdOrName(quests, inv.questId, "title");
          if (inv.prevQuest) {
            if (qIdx >= 0) quests[qIdx] = deepClone(inv.prevQuest);
            else quests.push(deepClone(inv.prevQuest));
          } else if (qIdx >= 0) {
            quests.splice(qIdx, 1);
          }
          rolledBack += 1;
        } else if (inv.kind === "wardrobe_restore") {
          if (wStore && typeof wStore.restoreSlotSnapshot === "function") {
            wStore.restoreSlotSnapshot(inv.snapshot);
          }
          rolledBack += 1;
        } else if (inv.kind === "restore_relation") {
          if (!inv.hadBefore) {
            delete dynamicProfiles[inv.charId];
          } else if (hasOwn(dynamicProfiles, inv.charId)) {
            var p = dynamicProfiles[inv.charId];
            p.impression = inv.prevMetrics.impression;
            p.credibility = inv.prevMetrics.credibility;
            p.deference = inv.prevMetrics.deference;
            p.dynamicNotes = p.dynamicNotes.slice(0, inv.prevNoteLen);
          }
          rolledBack += 1;
        } else if (inv.kind === "restore_alerts") {
          var prof = ensureDynamicProfile(inv.charId);
          prof.alertQueue = deepClone(inv.prevQueue || []);
          rolledBack += 1;
        }
      }

      delete turnDeltaSnapshots[tid];
      return { ok: true, turnId: tid, rolledBack: rolledBack };
    }

    function listItems() {
      return deepClone(items);
    }
    function listTraits() {
      return deepClone(traits);
    }
    function listEffects() {
      return deepClone(tempEffects);
    }
    function listQuests() {
      return deepClone(quests);
    }
    function getTurnDeltaSnapshot(turnId) {
      var tid = String(turnId || "").trim();
      return tid && hasOwn(turnDeltaSnapshots, tid) ? deepClone(turnDeltaSnapshots[tid]) : null;
    }

    function serialize() {
      return {
        version: 1,
        items: deepClone(items),
        traits: deepClone(traits),
        tempEffects: deepClone(tempEffects),
        quests: deepClone(quests),
        dynamicProfiles: getAllDynamicProfiles(),
        turnDeltaSnapshots: deepClone(turnDeltaSnapshots),
      };
    }

    function deserialize(data) {
      items = [];
      traits = [];
      tempEffects = [];
      quests = [];
      dynamicProfiles = Object.create(null);
      turnDeltaSnapshots = Object.create(null);
      if (!data || typeof data !== "object") return;

      if (Array.isArray(data.items)) items = deepClone(data.items);
      if (Array.isArray(data.traits)) traits = deepClone(data.traits);
      if (Array.isArray(data.tempEffects)) tempEffects = deepClone(data.tempEffects);
      if (Array.isArray(data.quests)) quests = deepClone(data.quests);

      if (data.dynamicProfiles && typeof data.dynamicProfiles === "object") {
        var keys = Object.keys(data.dynamicProfiles);
        for (var i = 0; i < keys.length; i++) {
          var cid = normalizeCharId(keys[i]);
          if (!cid) continue;
          var src = data.dynamicProfiles[keys[i]];
          if (!src || typeof src !== "object") continue;
          var prof = createEmptyDynamicProfile(cid);
          prof.impression = clampMetric(src.impression);
          prof.credibility = clampMetric(src.credibility);
          prof.deference = clampMetric(src.deference);
          prof.dynamicNotes = Array.isArray(src.dynamicNotes) ? src.dynamicNotes.slice() : [];
          prof.alertQueue = Array.isArray(src.alertQueue) ? deepClone(src.alertQueue) : [];
          dynamicProfiles[cid] = prof;
        }
      }

      if (data.turnDeltaSnapshots && typeof data.turnDeltaSnapshots === "object") {
        var sKeys = Object.keys(data.turnDeltaSnapshots);
        for (var j = 0; j < sKeys.length; j++) {
          turnDeltaSnapshots[sKeys[j]] = deepClone(data.turnDeltaSnapshots[sKeys[j]]);
        }
      }
    }

    function reset() {
      items = [];
      traits = [];
      tempEffects = [];
      quests = [];
      dynamicProfiles = Object.create(null);
      turnDeltaSnapshots = Object.create(null);
    }

    if (initialState) {
      deserialize(initialState);
    }

    return {
      upsertItem: upsertItem,
      removeItem: removeItem,
      listItems: listItems,
      upsertTrait: upsertTrait,
      removeTrait: removeTrait,
      listTraits: listTraits,
      upsertEffect: upsertEffect,
      removeEffect: removeEffect,
      listEffects: listEffects,
      upsertQuest: upsertQuest,
      removeQuest: removeQuest,
      listQuests: listQuests,
      setRelation: setRelation,
      addDynamicNote: addDynamicNote,
      getDynamicProfile: getDynamicProfile,
      getAllDynamicProfiles: getAllDynamicProfiles,
      enqueueAlert: enqueueAlert,
      clearAlert: clearAlert,
      checkExpiredEffects: checkExpiredEffects,
      getActiveLedgerView: getActiveLedgerView,
      formatActiveLedger: formatActiveLedger,
      applyTurnDelta: applyTurnDelta,
      rollbackTurn: rollbackTurn,
      getTurnDeltaSnapshot: getTurnDeltaSnapshot,
      serialize: serialize,
      deserialize: deserialize,
      reset: reset,
    };
  }

  return {
    clampMetric: clampMetric,
    createWorldLedger: createWorldLedger,
  };
});
