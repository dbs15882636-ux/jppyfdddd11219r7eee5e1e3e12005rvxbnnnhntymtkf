"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateWhen } = require("../src/core/condition-eval.js");

test("ConditionEval handles always, flag, quest, party, charMethod, charProp, and logical ops", () => {
  const ctx = {
    flags: { BRINT_RECRUITED: 1, AFFECTION_BONUS: 25, ZERO_FLAG: 0 },
    quests: {
      QUEST_MAD_COW: { status: "completed", state: 5 },
      QUEST_ACTIVE: { status: "active", state: 2 },
    },
    partyIds: ["brint", "cait"],
    chars: {
      brint: {
        props: { affection: 65 },
        methods: { isBrienne: true },
      },
    },
  };

  assert.equal(evaluateWhen({ always: true }, ctx, "brint"), true);
  assert.equal(evaluateWhen({ always: false }, ctx, "brint"), false);
  assert.equal(evaluateWhen({ flag: "BRINT_RECRUITED", gte: 1 }, ctx, "brint"), true);
  assert.equal(evaluateWhen({ flag: "BRINT_RECRUITED", gt: 1 }, ctx, "brint"), false);
  assert.equal(evaluateWhen({ flag: "ZERO_FLAG", falsy: true }, ctx, "brint"), true);
  assert.equal(evaluateWhen({ quest: "QUEST_MAD_COW", status: "completed" }, ctx, "brint"), true);
  assert.equal(evaluateWhen({ quest: "QUEST_ACTIVE", status: "active", state: { gte: 2 } }, ctx, "brint"), true);
  assert.equal(evaluateWhen({ quest: "QUEST_UNKNOWN", status: "completed" }, ctx, "brint"), false);
  assert.equal(evaluateWhen({ party: "inParty" }, ctx, "brint"), true);
  assert.equal(evaluateWhen({ party: "inParty" }, ctx, "berwyn"), false);
  assert.equal(evaluateWhen({ charMethod: "isBrienne", equals: true }, ctx, "brint"), true);
  assert.equal(evaluateWhen({ charProp: "affection", gte: 50 }, ctx, "brint"), true);

  assert.equal(
    evaluateWhen(
      {
        all: [
          { flag: "BRINT_RECRUITED", gte: 1 },
          { any: [{ charMethod: "isBrienne", equals: true }, { flag: "NONEXISTENT", gte: 1 }] },
          { not: { flag: "ZERO_FLAG", truthy: true } },
        ],
      },
      ctx,
      "brint"
    ),
    true
  );
});
