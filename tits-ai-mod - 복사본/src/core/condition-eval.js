(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.ConditionEval = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function normStr(v) {
    return v === undefined || v === null ? "" : String(v).trim().toLowerCase();
  }

  function toNum(v) {
    if (v === undefined || v === null || v === "" || v === false) return 0;
    if (v === true) return 1;
    return Number(v);
  }

  function looseEqual(actual, expected) {
    if (expected === undefined || expected === null) {
      return actual === undefined || actual === null;
    }
    if (actual === undefined || actual === null) return false;
    if (typeof actual === typeof expected) return actual === expected;
    if (typeof actual === "boolean" || typeof expected === "boolean") {
      return Boolean(actual) === Boolean(expected);
    }
    return actual == expected; // eslint-disable-line eqeqeq
  }

  function compareValue(actual, rule) {
    if (!rule || typeof rule !== "object") return Boolean(actual);
    if (rule.truthy === true) return Boolean(actual);
    if (rule.falsy === true) return !actual;
    if ("equals" in rule) return actual === rule.equals;
    if ("eq" in rule) return looseEqual(actual, rule.eq);
    if ("neq" in rule) return !looseEqual(actual, rule.neq);

    const num = toNum(actual);
    let matched = false;
    if ("gt" in rule) {
      if (!(num > Number(rule.gt))) return false;
      matched = true;
    }
    if ("gte" in rule) {
      if (!(num >= Number(rule.gte))) return false;
      matched = true;
    }
    if ("lt" in rule) {
      if (!(num < Number(rule.lt))) return false;
      matched = true;
    }
    if ("lte" in rule) {
      if (!(num <= Number(rule.lte))) return false;
      matched = true;
    }
    if ("includes" in rule) {
      if (Array.isArray(actual)) {
        const target = normStr(rule.includes);
        return actual.some(function (item) {
          return normStr(item) === target || String(item) === String(rule.includes);
        });
      }
      return normStr(actual).includes(normStr(rule.includes));
    }
    if (matched) return true;
    return Boolean(actual);
  }

  function matchStringOrList(actual, expected) {
    const got = normStr(actual);
    if (Array.isArray(expected)) {
      return expected.some(function (x) {
        return normStr(x) === got && got !== "";
      });
    }
    if (expected && typeof expected === "object") {
      return compareValue(actual, expected);
    }
    const want = normStr(expected);
    return want !== "" && got === want;
  }

  function getFlagValue(ctx, key) {
    if (!ctx || !ctx.flags || typeof ctx.flags !== "object") return undefined;
    if (Object.prototype.hasOwnProperty.call(ctx.flags, key)) {
      return ctx.flags[key];
    }
    return undefined;
  }

  function evalFlagComparison(ctx, spec, op) {
    if (Array.isArray(spec) && spec.length >= 2) {
      const val = getFlagValue(ctx, String(spec[0]));
      const rule = {};
      rule[op] = spec[1];
      return compareValue(val, rule);
    }
    if (spec && typeof spec === "object") {
      if (typeof spec.flag === "string" && "value" in spec) {
        const val = getFlagValue(ctx, spec.flag);
        const rule = {};
        rule[op] = spec.value;
        return compareValue(val, rule);
      }
      const keys = Object.keys(spec);
      if (keys.length === 0) return false;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const val = getFlagValue(ctx, k);
        const rule = {};
        rule[op] = spec[k];
        if (!compareValue(val, rule)) return false;
      }
      return true;
    }
    return false;
  }

  function getCharEntry(ctx, targetId) {
    if (!ctx || !ctx.chars || typeof ctx.chars !== "object" || !targetId) return null;
    if (Object.prototype.hasOwnProperty.call(ctx.chars, targetId)) {
      return ctx.chars[targetId];
    }
    const lower = targetId.toLowerCase();
    const keys = Object.keys(ctx.chars);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return ctx.chars[keys[i]];
    }
    return null;
  }

  function listContainsId(list, id) {
    if (!Array.isArray(list) || !id) return false;
    const lower = id.toLowerCase();
    for (let i = 0; i < list.length; i++) {
      if (normStr(list[i]) === lower) return true;
    }
    return false;
  }

  function checkIsRecruited(ctx, targetId, expectVal) {
    const id = typeof expectVal === "string" ? normStr(expectVal) : targetId;
    const want = typeof expectVal === "boolean" ? expectVal : true;
    if (!id) return false;

    let actual = null;
    if (Array.isArray(ctx.recruitedIds)) {
      actual = listContainsId(ctx.recruitedIds, id);
    } else {
      const ch = getCharEntry(ctx, id);
      if (ch && typeof ch.isRecruited === "boolean") {
        actual = ch.isRecruited;
      } else if (ch && ch.methods && typeof ch.methods.isRecruited === "boolean") {
        actual = ch.methods.isRecruited;
      } else if (Array.isArray(ctx.crewIds)) {
        actual = listContainsId(ctx.crewIds, id);
      } else {
        actual = false;
      }
    }
    return actual === want;
  }

  function checkIsCrew(ctx, targetId, expectVal) {
    const id = typeof expectVal === "string" ? normStr(expectVal) : targetId;
    const want = typeof expectVal === "boolean" ? expectVal : true;
    if (!id) return false;

    let actual = null;
    if (Array.isArray(ctx.crewIds)) {
      actual = listContainsId(ctx.crewIds, id);
    } else {
      const ch = getCharEntry(ctx, id);
      if (ch && typeof ch.isCrew === "boolean") {
        actual = ch.isCrew;
      } else if (ch && ch.methods && typeof ch.methods.isCrew === "boolean") {
        actual = ch.methods.isCrew;
      } else if (Array.isArray(ctx.partyIds)) {
        actual = listContainsId(ctx.partyIds, id);
      } else {
        actual = false;
      }
    }
    return actual === want;
  }

  function collectTokensFromCollection(col) {
    const out = [];
    if (!Array.isArray(col)) return out;
    for (let i = 0; i < col.length; i++) {
      const entry = col[i];
      if (typeof entry === "string") {
        out.push(normStr(entry));
      } else if (entry && typeof entry === "object") {
        if (entry.id) out.push(normStr(entry.id));
        if (entry.name) out.push(normStr(entry.name));
        if (entry.shortName) out.push(normStr(entry.shortName));
        if (entry.vanillaClassName) out.push(normStr(entry.vanillaClassName));
        if (entry.className) out.push(normStr(entry.className));
      }
    }
    return out;
  }

  function checkHasTrait(ctx, targetId, expected) {
    const ch = getCharEntry(ctx, targetId);
    const pool = [].concat(
      collectTokensFromCollection(ctx.traits),
      collectTokensFromCollection(ctx.pcTraits),
      collectTokensFromCollection(ctx.ledger && ctx.ledger.traits),
      collectTokensFromCollection(ch && ch.traits)
    );
    const wants = Array.isArray(expected) ? expected : [expected];
    return wants.some(function (w) {
      const nw = normStr(w);
      return nw !== "" && pool.indexOf(nw) !== -1;
    });
  }

  function checkHasItem(ctx, expected) {
    const pool = [].concat(
      collectTokensFromCollection(ctx.items),
      collectTokensFromCollection(ctx.inventory),
      collectTokensFromCollection(ctx.pcItems),
      collectTokensFromCollection(ctx.ledger && ctx.ledger.items)
    );
    const wants = Array.isArray(expected) ? expected : [expected];
    return wants.some(function (w) {
      const nw = normStr(w);
      return nw !== "" && pool.indexOf(nw) !== -1;
    });
  }

  function findQuest(ctx, questId) {
    if (!ctx || !ctx.quests || !questId) return null;
    const lower = normStr(questId);
    if (Array.isArray(ctx.quests)) {
      for (let i = 0; i < ctx.quests.length; i++) {
        const q = ctx.quests[i];
        if (q && (normStr(q.id) === lower || normStr(q.title) === lower)) {
          return q;
        }
      }
      return null;
    }
    if (typeof ctx.quests === "object") {
      if (Object.prototype.hasOwnProperty.call(ctx.quests, questId)) {
        const q = ctx.quests[questId];
        return typeof q === "string" ? { status: q } : q;
      }
      const keys = Object.keys(ctx.quests);
      for (let i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === lower) {
          const q = ctx.quests[keys[i]];
          return typeof q === "string" ? { status: q } : q;
        }
      }
    }
    return null;
  }

  function matchSingleQuestStatus(ctx, questId, expectedStatus, expectedState) {
    const q = findQuest(ctx, questId);
    const want = normStr(expectedStatus);
    if (!q) {
      if (want === "locked" || want === "not_started") return true;
      return false;
    }
    if (want) {
      const got = normStr(q.status || "locked");
      if (want === "unlocked") {
        if (got === "locked" || got === "not_started") return false;
      } else if (want === "not_completed") {
        if (got === "completed") return false;
      } else if (got !== want) {
        return false;
      }
    }
    if (expectedState !== undefined) {
      if (expectedState && typeof expectedState === "object") {
        if (!compareValue(q.state, expectedState)) return false;
      } else if (Number(q.state) !== Number(expectedState)) {
        return false;
      }
    }
    return true;
  }

  function checkQuestStatus(ctx, spec) {
    if (Array.isArray(spec) && spec.length >= 2) {
      return matchSingleQuestStatus(ctx, spec[0], spec[1], spec[2]);
    }
    if (spec && typeof spec === "object") {
      if (typeof spec.id === "string" || typeof spec.quest === "string") {
        return matchSingleQuestStatus(
          ctx,
          spec.id || spec.quest,
          spec.status,
          spec.state
        );
      }
      const keys = Object.keys(spec);
      if (keys.length === 0) return false;
      for (let i = 0; i < keys.length; i++) {
        const qid = keys[i];
        const val = spec[qid];
        if (val && typeof val === "object") {
          if (!matchSingleQuestStatus(ctx, qid, val.status, val.state)) return false;
        } else {
          if (!matchSingleQuestStatus(ctx, qid, val, undefined)) return false;
        }
      }
      return true;
    }
    return false;
  }

  function getRelationMetric(ctx, targetId, metric) {
    const id = normStr(targetId);
    const mKey = normStr(metric);
    const sources = [
      ctx && ctx.relations,
      ctx && ctx.dynamicProfiles,
      ctx && ctx.ledger && ctx.ledger.dynamicProfiles,
    ];
    for (let i = 0; i < sources.length; i++) {
      const map = sources[i];
      if (!map || typeof map !== "object") continue;
      let profile = null;
      if (id && Object.prototype.hasOwnProperty.call(map, id)) {
        profile = map[id];
      } else if (id) {
        const keys = Object.keys(map);
        for (let j = 0; j < keys.length; j++) {
          if (keys[j].toLowerCase() === id) {
            profile = map[keys[j]];
            break;
          }
        }
      }
      if (profile && typeof profile === "object") {
        const pKeys = Object.keys(profile);
        for (let k = 0; k < pKeys.length; k++) {
          if (pKeys[k].toLowerCase() === mKey) {
            return Number(profile[pKeys[k]] || 0);
          }
        }
      }
    }
    return 0;
  }

  function checkRelationBound(ctx, defaultCharId, spec, op) {
    if (Array.isArray(spec) && spec.length >= 2) {
      const metric = String(spec[0]);
      const val = Number(spec[1]);
      const cid = spec[2] ? normStr(spec[2]) : defaultCharId;
      const got = getRelationMetric(ctx, cid, metric);
      return op === "gte" ? got >= val : got <= val;
    }
    if (spec && typeof spec === "object") {
      const cid = spec.charId ? normStr(spec.charId) : defaultCharId;
      if (typeof spec.metric === "string" && "value" in spec) {
        const got = getRelationMetric(ctx, cid, spec.metric);
        const val = Number(spec.value);
        return op === "gte" ? got >= val : got <= val;
      }
      const keys = Object.keys(spec).filter(function (k) {
        return k !== "charId";
      });
      if (keys.length === 0) return false;
      for (let i = 0; i < keys.length; i++) {
        const metric = keys[i];
        const val = Number(spec[metric]);
        const got = getRelationMetric(ctx, cid, metric);
        if (op === "gte" ? !(got >= val) : !(got <= val)) return false;
      }
      return true;
    }
    return false;
  }

  /**
   * Evaluates a declarative `when` condition against a read-only runtime context.
   * Purely declarative: never uses dynamic code evaluation.
   */
  function evaluateWhen(when, ctx, charId) {
    if (!when || typeof when !== "object") return true;
    const keys = Object.keys(when);
    if (keys.length === 0) return true;

    if (when.always === true) return true;
    if (when.always === false) return false;

    if (Array.isArray(when.all)) {
      return when.all.every(function (sub) {
        return evaluateWhen(sub, ctx, charId);
      });
    }
    if (Array.isArray(when.any)) {
      return when.any.some(function (sub) {
        return evaluateWhen(sub, ctx, charId);
      });
    }
    if (when.not && typeof when.not === "object") {
      return !evaluateWhen(when.not, ctx, charId);
    }

    const safeCtx = ctx && typeof ctx === "object" ? ctx : {};
    const targetId = normStr(when.charId || charId);

    // Every specified predicate on the condition object must pass (implicit AND for combined leaf fields)
    let matchedOperator = false;

    if (typeof when.flag === "string") {
      matchedOperator = true;
      if (!compareValue(getFlagValue(safeCtx, when.flag), when)) return false;
    }
    if ("flagGt" in when) {
      matchedOperator = true;
      if (!evalFlagComparison(safeCtx, when.flagGt, "gt")) return false;
    }
    if ("flagGte" in when) {
      matchedOperator = true;
      if (!evalFlagComparison(safeCtx, when.flagGte, "gte")) return false;
    }
    if ("flagLt" in when) {
      matchedOperator = true;
      if (!evalFlagComparison(safeCtx, when.flagLt, "lt")) return false;
    }
    if ("flagLte" in when) {
      matchedOperator = true;
      if (!evalFlagComparison(safeCtx, when.flagLte, "lte")) return false;
    }
    if ("flagEq" in when) {
      matchedOperator = true;
      if (!evalFlagComparison(safeCtx, when.flagEq, "eq")) return false;
    }
    if ("isRecruited" in when) {
      matchedOperator = true;
      if (!checkIsRecruited(safeCtx, targetId, when.isRecruited)) return false;
    }
    if ("isCrew" in when) {
      matchedOperator = true;
      if (!checkIsCrew(safeCtx, targetId, when.isCrew)) return false;
    }
    if ("location" in when) {
      matchedOperator = true;
      const loc = safeCtx.location || safeCtx.currentLocation || safeCtx.room || "";
      if (!matchStringOrList(loc, when.location)) return false;
    }
    if ("planet" in when) {
      matchedOperator = true;
      const planet = safeCtx.planet || safeCtx.planetName || "";
      if (!matchStringOrList(planet, when.planet)) return false;
    }
    if ("pcRace" in when) {
      matchedOperator = true;
      const race =
        safeCtx.pcRace ||
        (safeCtx.pc && (safeCtx.pc.race || safeCtx.pc.originalRace)) ||
        "";
      if (!matchStringOrList(race, when.pcRace)) return false;
    }
    if ("hasTrait" in when) {
      matchedOperator = true;
      if (!checkHasTrait(safeCtx, targetId, when.hasTrait)) return false;
    }
    if ("hasItem" in when) {
      matchedOperator = true;
      if (!checkHasItem(safeCtx, when.hasItem)) return false;
    }
    if ("questStatus" in when) {
      matchedOperator = true;
      if (!checkQuestStatus(safeCtx, when.questStatus)) return false;
    }
    if (typeof when.quest === "string") {
      matchedOperator = true;
      if (!matchSingleQuestStatus(safeCtx, when.quest, when.status, when.state)) {
        return false;
      }
    }
    if ("relationGte" in when) {
      matchedOperator = true;
      if (!checkRelationBound(safeCtx, targetId, when.relationGte, "gte")) return false;
    }
    if ("relationLte" in when) {
      matchedOperator = true;
      if (!checkRelationBound(safeCtx, targetId, when.relationLte, "lte")) return false;
    }
    if (typeof when.party === "string") {
      matchedOperator = true;
      const partyIds = Array.isArray(safeCtx.partyIds)
        ? safeCtx.partyIds.map(normStr)
        : [];
      const inParty = partyIds.indexOf(targetId) !== -1;
      if (when.party === "notInParty") {
        if (inParty) return false;
      } else if (!inParty) {
        return false;
      }
    }
    if (typeof when.charMethod === "string") {
      matchedOperator = true;
      const ch = getCharEntry(safeCtx, targetId);
      const val = ch && ch.methods ? ch.methods[when.charMethod] : undefined;
      if (!compareValue(val, when)) return false;
    }
    if (typeof when.charProp === "string") {
      matchedOperator = true;
      const ch = getCharEntry(safeCtx, targetId);
      const val = ch && ch.props ? ch.props[when.charProp] : undefined;
      if (!compareValue(val, when)) return false;
    }

    return matchedOperator;
  }

  return {
    evaluateWhen: evaluateWhen,
    compareValue: compareValue,
  };
});
