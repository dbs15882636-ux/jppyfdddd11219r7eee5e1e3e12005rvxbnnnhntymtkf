"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const UnderfortMap = require("../src/core/underfort-map.js");
const { ResidentStore } = require("../src/core/resident-store.js");
const { MemoryStore } = require("../src/core/memory-store.js");
const { buildDialogueMessages } = require("../src/core/prompt-builder.js");
const { SessionController } = require("../src/core/session-controller.js");
const { UnderfortAdapter, DIR_SLOTS } = require("../src/adapter/underfort-adapter.js");

test("UnderfortMap has 17 keep rooms, valid exits, and renders SVG minimap", () => {
  const rooms = UnderfortMap.listRooms();
  assert.equal(rooms.length, 17);

  const start = UnderfortMap.getRoom(UnderfortMap.ENTRY_ROOM_ID);
  assert.equal(start.id, "UF_R8");
  const west = UnderfortMap.move("UF_R8", "west");
  assert.equal(west.id, "UF_P8");
  assert.equal(UnderfortMap.move("UF_R8", "north"), null);

  const svg = UnderfortMap.renderMinimapSvg("UF_R8", { UF_R10: [{ displayName: "Evergreen" }] });
  assert.match(svg, /^<svg /);
  assert.ok(svg.includes('data-uf-room="UF_R8"'));
  assert.ok(svg.includes('data-uf-room="UF_R10"'));
});

test("ResidentStore Shared-Identity shares charId/memory/Residency Context between Underfort and original town", () => {
  const mem = new MemoryStore();
  const resStore = new ResidentStore();
  mem.attachResidentStore(resStore);

  // Register Hawkethorne's Evergreen -> MUST keep canonical charId "evergreen" (zero split!)
  const { record, created } = resStore.registerResident({
    charId: "evergreen",
    displayName: "Evergreen",
    sourceKind: "npc",
    originalLocation: "Hawkethorne",
    status: "resident",
    roomId: "UF_R10",
    bustKey: "evergreen",
    notes: "Visits Underfort after closing her greenhouse.",
  });
  assert.equal(created, true);
  assert.equal(record.charId, "evergreen");
  assert.equal(record.residentId, "evergreen");

  // Generic combat enemies (scene:bandit) get distinct persistent IDs
  const b1 = resStore.registerResident({
    charId: "scene:bandit",
    displayName: "Bandit Scout",
    sourceKind: "combat",
    enemyClass: "BanditEnemy",
    status: "captive",
  });
  const b2 = resStore.registerResident({
    charId: "scene:bandit",
    displayName: "Bandit Archer",
    sourceKind: "combat",
    enemyClass: "BanditEnemy",
    status: "captive",
  });
  assert.notEqual(b1.record.charId, b2.record.charId);
  assert.equal(b1.record.roomId, "UF_R8"); // default captive room

  // Add a memory from Underfort -> MUST appear when talking to Evergreen in Hawkethorne too!
  mem.addSummary({
    knownBy: ["evergreen"],
    location: "Wayfort Underfort — Living Quarters",
    gameTime: "Day 12",
    text: "Evergreen planted glow-moss in her Underfort quarters.",
  });

  const baseArgs = {
    participants: [{ charId: "evergreen", displayName: "Evergreen" }],
    profilesById: {
      evergreen: { charId: "evergreen", base: { displayName: "Evergreen", race: "Alraune" }, milestones: [] },
    },
    evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
    liveState: { locationName: "Hawkethorne", timeText: "Day 13", player: { name: "Champ" } },
    memoryStore: mem,
    residentStore: resStore,
    settings: { language: "en" },
    recentTurns: [],
    userInput: "How is the glow-moss doing?",
  };

  // 1) Prompt at original town (Hawkethorne)
  const townPrompt = buildDialogueMessages({ ...baseArgs, underfortContext: { inUnderfort: false } }).messages[0].content;
  assert.ok(townPrompt.includes("Location: Hawkethorne"));
  assert.ok(townPrompt.includes("Residency Context:"));
  assert.ok(townPrompt.includes("exact same person with full memory of both places"));
  assert.ok(townPrompt.includes("glow-moss"));

  // 2) Prompt inside Underfort
  const ufPrompt = buildDialogueMessages({
    ...baseArgs,
    underfortContext: { inUnderfort: true, roomId: "UF_R10", roomName: "Living Quarters" },
  }).messages[0].content;
  assert.ok(ufPrompt.includes("Location: Wayfort Underfort — Living Quarters (UF_R10)"));
  assert.ok(ufPrompt.includes("travels between here and their original post/home in Hawkethorne"));
  assert.ok(ufPrompt.includes("glow-moss"));

  // 3) Atomic sidecar serialize/deserialize roundtrip
  const snap = mem.serialize();
  const mem2 = new MemoryStore();
  const resStore2 = new ResidentStore();
  mem2.attachResidentStore(resStore2);
  mem2.deserialize(snap);
  assert.equal(resStore2.getByCharId("evergreen").roomId, "UF_R10");
  assert.equal(resStore2.listAll().length, 3);
});

test("UnderfortAdapter maps native WASD slots (6/12/11/10) and restores vanilla ui.state cleanly", () => {
  const resStore = new ResidentStore();
  resStore.registerResident({ charId: "vacia", displayName: "Vacia", status: "captive", roomId: "UF_R8", bustKey: "vacia" });

  const mockWin = {
    currentLocation: "WAYFORT_R8",
    CombatManager: { inCombat: false },
    ui: {
      state: {
        preText: "ORIGINAL_WAYFORT_TEXT",
        buttons: [{ title: "OriginalBtn", func: () => {} }],
        image: ["orig"],
        rightHeader: "Armory",
        saveEnable: true,
        canOptions: true,
        showMap: true,
        author: "",
      },
      render: () => {},
    },
  };

  const uf = new UnderfortAdapter({
    win: mockWin,
    residentStore: resStore,
    getSettings: () => ({ debugUnlockUnderfort: false }),
  });

  assert.equal(uf.canEnterHere(), true);
  assert.equal(uf.enter(), true);
  assert.equal(mockWin.currentLocation, "WAYFORT_R8", "Native currentLocation must NEVER be mutated");
  assert.equal(mockWin.ui.state.buttons[DIR_SLOTS.west].title, "West");
  assert.equal(mockWin.ui.state.buttons[DIR_SLOTS.south].title, "South");
  assert.equal(mockWin.ui.state.buttons[14].title, "Ascend");

  // Move West -> Grand Hall (UF_P8)
  assert.equal(uf.moveDirection("west"), true);
  assert.equal(uf.currentRoomId, "UF_P8");
  assert.equal(mockWin.ui.state.buttons[DIR_SLOTS.north].title, "North");
  assert.equal(mockWin.ui.state.buttons[DIR_SLOTS.east].title, "East");

  // Exit -> restores exact original Wayfort ui.state
  assert.equal(uf.exit(), true);
  assert.equal(mockWin.ui.state.preText, "ORIGINAL_WAYFORT_TEXT");
  assert.equal(mockWin.ui.state.rightHeader, "Armory");
  assert.equal(mockWin.ui.state.canOptions, true);
});

test("SessionController Finish returns multiple AI residencyProposals for pair scenes without auto-registering", async () => {
  const mem = new MemoryStore();
  const resStore = new ResidentStore();
  mem.attachResidentStore(resStore);

  const session = new SessionController({
    memoryStore: mem,
    residentStore: resStore,
    getUnderfortContext: () => ({ inUnderfort: false }),
    getProfiles: () => ({}),
    getSettings: () => ({ language: "en" }),
    getRuntimeContext: () => ({
      evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
      liveState: { locationName: "Hawkethorne", timeText: "Day 5", player: { name: "Champ" } },
    }),
    llmComplete: async (_reqId, msgs) => {
      if (msgs[0].content.includes("memory archivist")) {
        return {
          ok: true,
          text: JSON.stringify({
            summary: "Caera and Sandre both agreed to keep quarters at Wayfort Underfort.",
            dynamicUpdates: [],
            residencyProposals: [
              { charId: "caera", displayName: "Caera", suggestedStatus: "resident", reason: "Agreed to stay together with Sandre." },
              { charId: "sandre", displayName: "Sandre", suggestedStatus: "resident", reason: "Agreed to stay together with Caera." },
            ],
          }),
        };
      }
      return { ok: true, text: "We'd both love to come stay at Wayfort!" };
    },
  });

  session.startSession([
    { charId: "caera", displayName: "Caera" },
    { charId: "sandre", displayName: "Sandre" },
  ]);
  await session.sendUserTurn("Would you two like a room together at Wayfort Underfort?");
  const finishRes = await session.finishSession({ summarize: true });

  assert.equal(finishRes.summarized, true);
  assert.equal(finishRes.residencyProposals.length, 2);
  assert.deepEqual(
    finishRes.residencyProposals.map((p) => p.charId),
    ["caera", "sandre"]
  );
  assert.equal(resStore.listAll().length, 0, "Must NEVER auto-register before user clicks Approve!");
});
