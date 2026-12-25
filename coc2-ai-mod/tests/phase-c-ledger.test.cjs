"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { WorldLedger } = require("../src/core/world-ledger.js");
const { MemoryStore } = require("../src/core/memory-store.js");
const { buildDialogueMessages } = require("../src/core/prompt-builder.js");
const { SessionController } = require("../src/core/session-controller.js");
const { StatOverlayAdapter } = require("../src/adapter/stat-overlay.js");
const { SaveHook } = require("../src/adapter/save-hook.js");

test("WorldLedger enforces Private Traits vs Conditionally Visible Marks (race/party/chars)", () => {
  const wl = new WorldLedger();

  // Private Trait -> MUST NEVER appear in NPC prompts!
  wl.addTrait({
    name: "Secret Iron Will",
    description: "Hidden internal resilience.",
    statMods: { willpower: 4 },
  });

  // Race-restricted Mark -> ONLY visible to Demons!
  wl.addMark({
    name: "Abyssal Sigil",
    description: "A faint demonic brand glowing beneath the collarbone.",
    visibility: { scope: "races", values: ["Demon", "Succubus"] },
    statMods: { physique: 3, libido: 5 },
  });

  // Party-only Mark -> ONLY visible to party members or followers!
  wl.addMark({
    name: "Vanguard Knot",
    description: "A braided charm recognized by sworn party companions.",
    visibility: { scope: "party" },
  });

  const profiles = {
    azyrran: { charId: "azyrran", base: { displayName: "Azyrran", race: "Demon" }, milestones: [] },
    brint: { charId: "brint", base: { displayName: "Brint", race: "Minotaur" }, milestones: [] },
    evergreen: { charId: "evergreen", base: { displayName: "Evergreen", race: "Alraune" }, milestones: [] },
  };

  // 1) Demon NPC (Azyrran, not in party) sees Abyssal Sigil ONLY, NOT Vanguard Knot, NOT Private Trait
  const azSys = buildDialogueMessages({
    participants: [{ charId: "azyrran", displayName: "Azyrran" }],
    profilesById: profiles,
    evalContext: { flags: {}, quests: {}, partyIds: ["brint"], chars: {} },
    liveState: { locationName: "Hawkethorne", partyIds: ["brint"], player: { name: "Champ" } },
    worldLedger: wl,
    settings: { language: "en" },
    recentTurns: [],
    userInput: "Hello Azyrran.",
  }).messages[0].content;

  assert.ok(azSys.includes("Abyssal Sigil"), "Demon NPC must perceive Demon-visible Mark");
  assert.ok(!azSys.includes("Vanguard Knot"), "Non-party NPC must NOT perceive party-only Mark");
  assert.ok(!azSys.includes("Secret Iron Will"), "Private Trait must NEVER leak to NPC prompts");

  // 2) Party Minotaur (Brint, in party) sees Vanguard Knot ONLY, NOT Abyssal Sigil
  const brSys = buildDialogueMessages({
    participants: [{ charId: "brint", displayName: "Brint" }],
    profilesById: profiles,
    evalContext: { flags: {}, quests: {}, partyIds: ["brint"], chars: {} },
    liveState: { locationName: "Camp", partyIds: ["brint"], player: { name: "Champ" } },
    worldLedger: wl,
    settings: { language: "en" },
    recentTurns: [],
    userInput: "Hey Brint.",
  }).messages[0].content;

  assert.ok(brSys.includes("Vanguard Knot"), "Party companion must perceive party-only Mark");
  assert.ok(!brSys.includes("Abyssal Sigil"), "Non-demon must NOT perceive Demon-only Mark");
  assert.ok(!brSys.includes("Secret Iron Will"));

  // 3) Unrelated Alraune (Evergreen) sees NEITHER mark
  const evSys = buildDialogueMessages({
    participants: [{ charId: "evergreen", displayName: "Evergreen" }],
    profilesById: profiles,
    evalContext: { flags: {}, quests: {}, partyIds: ["brint"], chars: {} },
    liveState: { locationName: "Greenhouse", partyIds: ["brint"], player: { name: "Champ" } },
    worldLedger: wl,
    settings: { language: "en" },
    recentTurns: [],
    userInput: "Hi Evergreen.",
  }).messages[0].content;

  assert.ok(!evSys.includes("VISIBLE MARKS"), "Unmatched NPC must not receive Marks block at all");
});

test("Track B StatOverlayAdapter applies live PC stat buffs and GUARANTEES 0% vanilla save contamination", async () => {
  const mem = new MemoryStore();
  const wl = new WorldLedger();
  mem.attachWorldLedger(wl);

  wl.addTrait({ name: "Iron Body", statMods: { physique: 5, willpower: -2 } });
  wl.addItem({ name: "Scholar Ring", statMods: { mind: 3 }, equipped: true });
  wl.addItem({ name: "Unequipped Amulet", statMods: { finesse: 10 }, equipped: false });

  const mockPc = { physiqueRaw: 20, mindRaw: 15, willpowerRaw: 18, finesseRaw: 12 };
  let capturedVanillaPhysique = null;
  let capturedVanillaMind = null;

  class MockSaveLoad {
    getSaveObject() {
      // Simulate CoC2 serializing pc stats into vanilla save JSON
      capturedVanillaPhysique = mockPc.physiqueRaw;
      capturedVanillaMind = mockPc.mindRaw;
      return { savestamp: 999, hash: "vanilla_clean", currentLocation: "HAWK", timestamp: 100 };
    }
    async loadSaveObject() {
      return true;
    }
  }

  const mockWin = { pc: mockPc, SaveLoad: new MockSaveLoad(), currentLocation: "HAWK", timestamp: 100 };
  const overlay = new StatOverlayAdapter({ win: mockWin, worldLedger: wl, isEnabled: () => true });
  const hook = new SaveHook(mockWin, {
    bridge: { saveSnapshot: async () => ({}), loadSnapshot: async () => null },
    memoryStore: mem,
    statOverlay: overlay,
  });
  hook.install();

  // Apply live overlay during gameplay
  overlay.sync();
  assert.equal(mockPc.physiqueRaw, 25, "Live physique must include +5 Track B buff");
  assert.equal(mockPc.mindRaw, 18, "Live mind must include +3 equipped item buff");
  assert.equal(mockPc.willpowerRaw, 16, "Live willpower must include -2 debuff");
  assert.equal(mockPc.finesseRaw, 12, "Unequipped item must not modify finesse");

  // Save game -> vanilla SaveLoad MUST see pure vanilla stats (20, 15), then immediately reapply (25, 18)!
  mockWin.SaveLoad.getSaveObject();
  assert.equal(capturedVanillaPhysique, 20, "Vanilla save JSON MUST have uncontaminated physiqueRaw (20)");
  assert.equal(capturedVanillaMind, 15, "Vanilla save JSON MUST have uncontaminated mindRaw (15)");
  assert.equal(mockPc.physiqueRaw, 25, "Live physique must be reapplied right after save");
  assert.equal(mockPc.mindRaw, 18, "Live mind must be reapplied right after save");
});

test("Proactive Greeting (NPC First) and Finish ledgerProposals work without auto-applying", async () => {
  const mem = new MemoryStore();
  const wl = new WorldLedger();
  mem.attachWorldLedger(wl);
  wl.addQuest({ title: "Deliver the Herb Bundle", description: "Bring moonpetal to Cait.", giverCharId: "evergreen" });

  let sawSceneTrigger = false;
  let sawQuestInPrompt = false;

  const session = new SessionController({
    memoryStore: mem,
    worldLedger: wl,
    getProfiles: () => ({}),
    getSettings: () => ({ language: "en" }),
    getRuntimeContext: () => ({
      evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
      liveState: { locationName: "Hawkethorne", timeText: "Day 8", player: { name: "Champ" } },
    }),
    llmComplete: async (_reqId, msgs) => {
      if (msgs[0].content.includes("memory archivist")) {
        return {
          ok: true,
          text: JSON.stringify({
            summary: "Cait received the herb bundle and gifted a lucky ribbon.",
            dynamicUpdates: [],
            residencyProposals: [],
            ledgerProposals: [
              { kind: "quest_complete", name: "Deliver the Herb Bundle", description: "Delivered safely to Cait." },
              { kind: "item", name: "Cait's Lucky Ribbon", description: "A warm red ribbon.", statMods: { willpower: 2 } },
            ],
          }),
        };
      }
      if (msgs[msgs.length - 1].content.includes("[SCENE CONTINUATION:")) {
        sawSceneTrigger = true;
        sawQuestInPrompt = msgs[0].content.includes("Deliver the Herb Bundle");
        return { ok: true, text: "Oh! You brought the moonpetal bundle from Evergreen!" };
      }
      return { ok: true, text: "Thank you so much, take this ribbon!" };
    },
  });

  session.startSession([{ charId: "cait", displayName: "Cait" }]);
  const greeting = await session.requestProactiveGreeting();
  assert.equal(greeting.ok, true);
  assert.equal(sawSceneTrigger, true);
  assert.equal(sawQuestInPrompt, true);
  assert.ok(greeting.text.includes("moonpetal"));

  await session.sendUserTurn("Here you go, Cait.");
  const finishRes = await session.finishSession({ summarize: true });
  assert.equal(finishRes.ledgerProposals.length, 2);
  assert.equal(finishRes.ledgerProposals[0].kind, "quest_complete");
  assert.equal(finishRes.ledgerProposals[1].kind, "item");
  assert.equal(wl.items.length, 0, "Must NEVER auto-apply ledgerProposals before user clicks Approve!");
});
