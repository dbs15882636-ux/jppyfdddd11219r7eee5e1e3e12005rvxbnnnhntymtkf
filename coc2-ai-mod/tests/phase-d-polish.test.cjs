"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { WorldLedger } = require("../src/core/world-ledger.js");
const { MemoryStore } = require("../src/core/memory-store.js");
const { buildDialogueMessages } = require("../src/core/prompt-builder.js");
const { readVanillaInventory, removeVanillaItem } = require("../src/adapter/state-reader.js");

test("3-Metric Dynamic Profile (Impression, Credibility, Deference) clamps and renders attitude labels", () => {
  const mem = new MemoryStore();
  mem.setDynamicProfile("evergreen", {
    status: "Warm Ally",
    metrics: { impression: 65, credibility: 25, deference: -30 },
  });
  // Clamps per-turn delta to +/-25 and overall to -100..+100
  mem.adjustMetrics("evergreen", { impression: 99, credibility: -10, deference: -10 });
  const dp = mem.getDynamicProfile("evergreen");
  assert.equal(dp.metrics.impression, 90);
  assert.equal(dp.metrics.credibility, 15);
  assert.equal(dp.metrics.deference, -40);

  const built = buildDialogueMessages({
    participants: [{ charId: "evergreen", displayName: "Evergreen" }],
    profilesById: { evergreen: { charId: "evergreen", base: { displayName: "Evergreen" }, milestones: [] } },
    evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
    liveState: { locationName: "Hawkethorne", player: { name: "Champ" } },
    memoryStore: mem,
    settings: {
      language: "en",
      prompts: { globalNote: "Keep tone vivid.", authorNote: "Emphasize the evening rain." },
      personas: [{ id: "p1", name: "Stoic Knight", description: "Speaks concisely with quiet resolve." }],
      activePersonaId: "p1",
    },
    recentTurns: [],
    userInput: "Good evening.",
  });

  const sys = built.messages[0].content;
  assert.ok(sys.includes("Impression +90 (Deeply Fond / Adoring)"));
  assert.ok(sys.includes("Deference -40 (Condescending / Dismissive)"));
  assert.ok(sys.includes("Player Persona (Stoic Knight): Speaks concisely with quiet resolve."));
  assert.ok(sys.includes("Keep tone vivid."));
  assert.ok(
    built.messages.some((m) => m.role === "system" && m.content.includes("Emphasize the evening rain.")),
    "Author's Note must be injected right before the latest turn"
  );
});

test("WorldLedger supports timed expiry, combat-end expiry, mark removal, and consumable item Use", () => {
  const wl = new WorldLedger();

  // Add Mark A and remove it cleanly when replaced by Mark B
  wl.addMark({ name: "Curse Mark A", description: "Old hex", statMods: { willpower: -3 } });
  wl.addMark({ name: "Blessing Mark B", description: "New ward", statMods: { willpower: 4 } });
  assert.equal(wl.removeMarkByName("Curse Mark A"), true);
  assert.equal(wl.marks.length, 1);
  assert.equal(wl.marks[0].name, "Blessing Mark B");

  // Consumable item Use -> grants 6-hour timed Track B buff & decrements quantity
  const tea = wl.addItem({
    name: "Moonpetal Tea",
    description: "Sharpens focus",
    consumable: true,
    useDurationHours: 6,
    statMods: { mind: 4 },
    quantity: 2,
  });
  const used = wl.useItem(tea.id, 1000);
  assert.equal(used.used, "Moonpetal Tea");
  assert.equal(wl.items[0].quantity, 1);
  assert.equal(wl.computeTotalStatMods().mind, 4);

  // Combat-end buff
  wl.addTrait({ name: "Battle Adrenaline", statMods: { physique: 5 }, expireOnCombatEnd: true });
  assert.equal(wl.computeTotalStatMods().physique, 5);

  // Combat ends -> Battle Adrenaline expires, Tea stays (timestamp 1100 < 1360)
  const exp1 = wl.pruneExpired({ currentTimestamp: 1100, combatEnded: true });
  assert.deepEqual(exp1, ["Battle Adrenaline"]);
  assert.equal(wl.computeTotalStatMods().physique, undefined);
  assert.equal(wl.computeTotalStatMods().mind, 4);

  // 6 hours pass (timestamp 1360) -> Moonpetal Tea effect expires!
  const exp2 = wl.pruneExpired({ currentTimestamp: 1360 });
  assert.deepEqual(exp2, ["Moonpetal Tea (Effect)"]);
  assert.equal(wl.computeTotalStatMods().mind, undefined);
});

test("StateReader reads and safely removes existing vanilla items from pc.inventory", () => {
  const mockWin = {
    pc: {
      inventory: [
        { shortName: "Red Potion", quantity: 3 },
        { shortName: "Silver Locket", quantity: 1 },
      ],
    },
  };
  const inv = readVanillaInventory(mockWin);
  assert.equal(inv.length, 2);
  assert.equal(inv[0].name, "Red Potion");

  assert.equal(removeVanillaItem(mockWin, "Red Potion", 1), true);
  assert.equal(mockWin.pc.inventory[0].quantity, 2);

  assert.equal(removeVanillaItem(mockWin, "Silver Locket", 1), true);
  assert.equal(mockWin.pc.inventory.length, 1);
});
