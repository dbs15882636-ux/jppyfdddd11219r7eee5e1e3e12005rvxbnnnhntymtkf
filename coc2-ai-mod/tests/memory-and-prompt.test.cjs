"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { MemoryStore } = require("../src/core/memory-store.js");
const { buildDialogueMessages } = require("../src/core/prompt-builder.js");
const { escapeForCoC2Parser } = require("../src/adapter/ui-adapter.js");

test("MemoryStore enforces knownBy scoping and Dynamic Profile priority", () => {
  const mem = new MemoryStore();
  mem.setDynamicProfile("brint", {
    status: "Sworn Shield-Brother & Lover",
    bondNote: "Deeply protective after surviving the Frostwood ambush together.",
    recentChanges: ["Gave the Champion his carved horn charm."],
  });

  mem.addSummary({
    knownBy: ["cait"],
    location: "Hawkethorne",
    gameTime: "Day 5",
    text: "Cait confessed a private secret about her mentor.",
  });
  mem.addSummary({
    knownBy: ["brint", "cait"],
    location: "Frosthound Inn",
    gameTime: "Day 6",
    text: "Shared drinks and planned the journey to Wayfort.",
  });

  // Brint must NOT see Cait-only private summary
  const brintMems = mem.getScopedSummaries(["brint"]);
  assert.equal(brintMems.length, 1);
  assert.ok(brintMems[0].text.includes("Wayfort"));
  assert.ok(!brintMems[0].text.includes("mentor"));

  // Cait sees both
  const caitMems = mem.getScopedSummaries(["cait"]);
  assert.equal(caitMems.length, 2);

  // PromptBuilder places Dynamic Profile AFTER Character Profile so it has highest priority
  const built = buildDialogueMessages({
    participants: [{ charId: "brint", displayName: "Brint" }],
    profilesById: {
      brint: {
        charId: "brint",
        base: { displayName: "Brint", race: "Minotaur", role: "Warrior" },
        milestones: [
          { id: "m1", slot: "rel", priority: 10, when: { always: true }, section: "relationship", content: ["Just met."] },
        ],
      },
    },
    evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
    liveState: { locationName: "Frosthound Inn", timeText: "Day 6", player: { name: "Hero" } },
    memoryStore: mem,
    settings: { language: "en" },
    recentTurns: [],
    userInput: "Hey Brint, ready to move?",
  });

  const sys = built.messages[0].content;
  const idxChar = sys.indexOf("=== [CHARACTER 1: Brint] ===");
  const idxDyn = sys.indexOf("=== [DYNAMIC PROFILE (HIGHEST PRIORITY");
  const idxMem = sys.indexOf("=== [SCOPED MEMORY");
  assert.ok(idxChar > 0 && idxDyn > idxChar && idxMem > idxDyn, "Block ordering must be Character -> Dynamic Profile -> Scoped Memory");
  assert.ok(sys.includes("Sworn Shield-Brother & Lover"));
  assert.ok(!sys.includes("mentor"), "Private Cait summary must not leak into Brint prompt");
});

test("UIAdapter escapes CoC2 Parser brackets [ and ] safely", () => {
  const escaped = escapeForCoC2Parser("Brint grins [loudly] <script>alert(1)</script>");
  assert.ok(!escaped.includes("["));
  assert.ok(!escaped.includes("]"));
  assert.ok(!escaped.includes("<script>"));
  assert.ok(escaped.includes("&#91;loudly&#93;"));
});
