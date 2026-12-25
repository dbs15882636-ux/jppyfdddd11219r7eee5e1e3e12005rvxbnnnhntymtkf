(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.ConditionEval = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function compareValue(actual, rule) {
    if (rule.truthy === true) return Boolean(actual);
    if (rule.falsy === true) return !actual;
    if ("equals" in rule) return actual === rule.equals;
    if ("eq" in rule) return actual == rule.eq; // intentional loose eq for number/string flags
    if ("neq" in rule) return actual != rule.neq;

    const num = Number(actual || 0);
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
      if (Array.isArray(actual)) return actual.includes(rule.includes);
      return String(actual || "").includes(String(rule.includes));
    }
    if (matched) return true;
    return Boolean(actual);
  }

  /**
   * Evaluates a declarative v1.1 `when` condition against a read-only runtime context.
   * Zero eval() usage.
   *
   * ctx shape:
   * {
   *   flags: { [key]: any },
   *   quests: { [questKey]: { status: 'locked'|'active'|'completed'|'failed', state: number } },
   *   partyIds: string[],
   *   chars: { [charId]: { props: {...}, methods: {...} } }
   * }
   */
  function evaluateWhen(when, ctx, charId) {
    if (!when || typeof when !== "object") return true;
    if (when.always === true) return true;
    if (when.always === false) return false;

    if (Array.isArray(when.all)) {
      return when.all.every((sub) => evaluateWhen(sub, ctx, charId));
    }
    if (Array.isArray(when.any)) {
      return when.any.some((sub) => evaluateWhen(sub, ctx, charId));
    }
    if (when.not && typeof when.not === "object") {
      return !evaluateWhen(when.not, ctx, charId);
    }

    const safeCtx = ctx || {};
    const targetId = String(when.charId || charId || "").toLowerCase();

    if (typeof when.flag === "string") {
      const val = safeCtx.flags ? safeCtx.flags[when.flag] : undefined;
      return compareValue(val, when);
    }

    if (typeof when.quest === "string") {
      const q = safeCtx.quests ? safeCtx.quests[when.quest] : null;
      if (!q) {
        if (when.status === "locked" || when.status === "not_started") return true;
        return false;
      }
      if (typeof when.status === "string") {
        const want = when.status.toLowerCase();
        const got = String(q.status || "locked").toLowerCase();
        if (want === "unlocked") {
          if (got === "locked") return false;
        } else if (want === "not_completed") {
          if (got === "completed") return false;
        } else if (got !== want) {
          return false;
        }
      }
      if (when.state !== undefined) {
        if (typeof when.state === "object" && when.state !== null) {
          if (!compareValue(q.state, when.state)) return false;
        } else if (Number(q.state) !== Number(when.state)) {
          return false;
        }
      }
      return true;
    }

    if (typeof when.party === "string") {
      const partyIds = Array.isArray(safeCtx.partyIds)
        ? safeCtx.partyIds.map((x) => String(x).toLowerCase())
        : [];
      const inParty = partyIds.includes(targetId);
      if (when.party === "inParty" || when.party === "active") return inParty;
      if (when.party === "notInParty") return !inParty;
      return inParty;
    }

    if (typeof when.charMethod === "string") {
      const charInfo = safeCtx.chars ? safeCtx.chars[targetId] : null;
      const val = charInfo && charInfo.methods ? charInfo.methods[when.charMethod] : undefined;
      return compareValue(val, when);
    }

    if (typeof when.charProp === "string") {
      const charInfo = safeCtx.chars ? safeCtx.chars[targetId] : null;
      const val = charInfo && charInfo.props ? charInfo.props[when.charProp] : undefined;
      return compareValue(val, when);
    }

    return false;
  }

  return { evaluateWhen, compareValue };
});
