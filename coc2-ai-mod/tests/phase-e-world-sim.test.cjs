"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const UnderfortMap = require("../src/core/underfort-map.js");
const { ResidentStore } = require("../src/core/resident-store.js");
const { MemoryStore } = require("../src/core/memory-store.js");
const { WorldLedger } = require("../src/core/world-ledger.js");
const WorldSimMod = require("../src/core/world-sim.js");
const { WorldSim, buildUnifiedSpatialGraph, getNearbyRooms, isDemonCharacter } = WorldSimMod;
const PromptBuilder = require("../src/core/prompt-builder.js");
const { SessionController } = require("../src/core/session-controller.js");
const { WorldSimAdapter } = require("../src/adapter/world-sim-adapter.js");

function makeSampleVanillaRooms() {
  return {
    WAYFORT_R8: { name: "Wayfort Armory & Vault", westExit: "WAYFORT_P8", southExit: "WAYFORT_R10" },
    WAYFORT_P8: { name: "Wayfort Grand Hall", eastExit: "WAYFORT_R8", southExit: "WAYFORT_P10" },
    WAYFORT_R10: { name: "Wayfort Quarters", northExit: "WAYFORT_R8", westExit: "WAYFORT_P10" },
    WAYFORT_P10: { name: "Wayfort Mess", northExit: "WAYFORT_P8", eastExit: "WAYFORT_R10" },
    HAWK_E26: { name: "Hawkethorne Desire Stylists", southExit: "HAWK_E28", eastExit: "HAWK_G26" },
    HAWK_G26: { name: "Hawkethorne Market", westExit: "HAWK_E26" },
    HAWK_E28: { name: "Hawkethorne North Square", northExit: "HAWK_E26", southExit: "HAWK_E30" },
    HAWK_E30: { name: "Hawkethorne Town Square", northExit: "HAWK_E28" },
  };
}

function makeSampleProfiles() {
  return {
    caera: {
      schemaVersion: "1.1",
      charId: "caera",
      aliases: ["Caera"],
      base: {
        displayName: "Caera",
        pronouns: "she/her",
        race: "Demon",
        role: "Scheming Demon",
        appearanceSummary: ["Horned demoness with ember eyes."],
        personality: ["Cunning, seductive, patient."],
        speechStyle: { tone: "Velvet and teasing", tics: [], guidelines: [], sampleLines: [] },
        background: ["A demon encountered in Savarra."],
        valuesAndLikes: { likes: ["control"], dislikes: ["chains"] },
      },
      milestones: [],
      relationships: {},
    },
    sandre: {
      schemaVersion: "1.1",
      charId: "sandre",
      aliases: ["Sandre"],
      base: {
        displayName: "Sandre",
        pronouns: "she/her",
        race: "Demon",
        role: "Demonic Partner",
        appearanceSummary: ["Sleek demoness with wicked grin."],
        personality: ["Bold, manipulative."],
        speechStyle: { tone: "Playful and sharp", tics: [], guidelines: [], sampleLines: [] },
        background: ["Partner of Caera."],
        valuesAndLikes: { likes: ["mischief"], dislikes: ["boredom"] },
      },
      milestones: [],
      relationships: {},
    },
    cait: {
      schemaVersion: "1.1",
      charId: "cait",
      aliases: ["Cait"],
      base: {
        displayName: "Cait",
        pronouns: "she/her",
        race: "Catfolk",
        role: "Healer & Wayfort Companion",
        appearanceSummary: ["Warm-eyed catfolk healer."],
        personality: ["Kind, devoted, earnest."],
        speechStyle: { tone: "Gentle and warm", tics: [], guidelines: [], sampleLines: [] },
        background: ["Companion at Wayfort."],
        valuesAndLikes: { likes: ["herbs"], dislikes: ["cruelty"] },
      },
      milestones: [],
      relationships: {},
    },
    brint: {
      schemaVersion: "1.1",
      charId: "brint",
      aliases: ["Brint"],
      base: {
        displayName: "Brint",
        pronouns: "he/him",
        race: "Minotaur",
        role: "Warrior",
        appearanceSummary: ["Tall minotaur warrior."],
        personality: ["Stalwart and jolly."],
        speechStyle: { tone: "Hearty", tics: [], guidelines: [], sampleLines: [] },
        background: ["Wandering warrior."],
        valuesAndLikes: { likes: ["sparring"], dislikes: ["deceit"] },
      },
      milestones: [],
      relationships: {},
    },
    evergreen: {
      schemaVersion: "1.1",
      charId: "evergreen",
      aliases: ["Evergreen"],
      base: {
        displayName: "Evergreen",
        pronouns: "she/her",
        race: "Alraune",
        role: "Hawkethorne Shopkeeper",
        appearanceSummary: ["Flowering alraune."],
        personality: ["Cheerful and teasing."],
        speechStyle: { tone: "Sunny", tics: [], guidelines: [], sampleLines: [] },
        background: ["Runs a shop in Hawkethorne."],
        valuesAndLikes: { likes: ["sunlight"], dislikes: ["frost"] },
      },
      milestones: [],
      relationships: {},
    },
  };
}

test("Unified Spatial Graph bridges WAYFORT_R8 <-> UF_R8, roams ONLY in Wayfort, and evolves relations in ALL towns", () => {
  const graph = buildUnifiedSpatialGraph(makeSampleVanillaRooms());
  const nearBridge = getNearbyRooms(graph, "WAYFORT_R8", 3);

  assert.equal(nearBridge.WAYFORT_R8.distance, 0);
  assert.equal(nearBridge.UF_R8.distance, 1, "WAYFORT_R8 should bridge directly to UF_R8");
  assert.equal(nearBridge.UF_P8.distance, 2);
  assert.equal(nearBridge.UF_R10.distance, 2);
  assert.equal(nearBridge.HAWK_E26, undefined, "Disconnected town rooms should not appear in Wayfort radius");

  const ws = new WorldSim();
  const rs = new ResidentStore();
  rs.registerResident({ charId: "caera", displayName: "Caera", authority: "free_resident", roomId: "UF_R8" });

  // Observe 2 Hawkethorne NPCs 1 hop apart + 1 Wayfort surface NPC
  ws.observeNpcLocation({ charId: "evergreen", displayName: "Evergreen", roomId: "HAWK_E26", timestamp: 0 });
  ws.observeNpcLocation({ charId: "brint", displayName: "Brint", roomId: "HAWK_G26", timestamp: 0 });
  ws.observeNpcLocation({ charId: "cait", displayName: "Cait", roomId: "WAYFORT_P8", timestamp: 0 });

  // Verify 2-3 tile proximity in Hawkethorne
  const hawkProx = ws.getProximityContext(graph, "HAWK_E26", { residentStore: rs, maxHops: 3 });
  assert.equal(hawkProx.here.length, 1);
  assert.equal(hawkProx.here[0].charId, "evergreen");
  assert.equal(hawkProx.nearby.length, 1);
  assert.equal(hawkProx.nearby[0].charId, "brint");
  assert.equal(hawkProx.nearby[0].distance, 1);

  // Advance 5 days (20 ticks)
  let movedInWayfort = false;
  for (let i = 1; i <= 10; i++) {
    ws.advanceToTimestamp(i * 360, {
      graph,
      residentStore: rs,
      profiles: makeSampleProfiles(),
      settings: { tickHours: 6, speedMultiplier: 2.0 },
    });
    if (rs.getByCharId("caera").roamRoomId !== "UF_R8" || ws.npcLocations.cait.roomId !== "WAYFORT_P8") {
      movedInWayfort = true;
    }
  }

  assert.equal(movedInWayfort, true, "Wayfort/Underfort free NPCs should autonomously roam");
  assert.equal(ws.npcLocations.evergreen.roomId, "HAWK_E26", "Non-Wayfort NPCs MUST NOT autonomously move rooms");
  assert.equal(ws.npcLocations.brint.roomId, "HAWK_G26", "Non-Wayfort NPCs MUST NOT autonomously move rooms");

  // Autonomous NPC-to-NPC relationship should still evolve in Hawkethorne!
  const hawkRel = ws.getRelation("evergreen", "brint");
  assert.ok(hawkRel, "Hawkethorne nearby NPCs should autonomously develop a relationship over time");
});

test("Demon-only Corruptor tagging, 4-tier authority gating, 5-stage checkpointed corruption, domino spread, and takeover banner", () => {
  const graph = buildUnifiedSpatialGraph(makeSampleVanillaRooms());
  const profiles = makeSampleProfiles();
  const ws = new WorldSim();
  const rs = new ResidentStore();

  // 1. Non-demons CANNOT be tagged as corruptors
  assert.equal(isDemonCharacter("cait", { profile: profiles.cait }), false);
  const badTag = ws.setCorruptorTag("cait", true, { profile: profiles.cait });
  assert.equal(badTag.ok, false);
  assert.equal(ws.isCorruptor("cait"), false);

  // 2. Demons CAN be tagged
  assert.equal(ws.setCorruptorTag("caera", true, { profile: profiles.caera }).ok, true);
  assert.equal(ws.setCorruptorTag("sandre", true, { profile: profiles.sandre }).ok, true);

  // 3. Register both demons as strict_captive -> conspiracy must remain DORMANT
  rs.registerResident({ charId: "caera", displayName: "Caera", authority: "strict_captive", roomId: "UF_R8" });
  rs.registerResident({ charId: "sandre", displayName: "Sandre", authority: "strict_captive", roomId: "UF_R8" });
  ws.observeNpcLocation({ charId: "cait", displayName: "Cait", roomId: "WAYFORT_R8", timestamp: 0 });
  ws.observeNpcLocation({ charId: "brint", displayName: "Brint", roomId: "WAYFORT_P8", timestamp: 0 });

  let status = ws.evaluateConspiracyStatus({ residentStore: rs, graph, profiles, settings: { minCorruptors: 2 } });
  assert.equal(status.active, false, "Strict captives must NOT activate the conspiracy");

  // 4. Grant freedom/authority to only 1 demon -> still dormant (needs 2+ tagged demons)
  rs.setAuthority("caera", "trusted_aide");
  status = ws.evaluateConspiracyStatus({ residentStore: rs, graph, profiles, settings: { minCorruptors: 2 } });
  assert.equal(status.active, false, "Only 1 free tagged demon should not activate when minCorruptors=2");

  // 5. Grant freedom to 2nd tagged demon -> conspiracy ACTIVATES!
  rs.setAuthority("sandre", "free_resident");
  status = ws.evaluateConspiracyStatus({ residentStore: rs, graph, profiles, settings: { minCorruptors: 2 } });
  assert.equal(status.active, true, "2+ free/trusted tagged demons must activate the conspiracy");
  assert.equal(status.totalPower, 6.5);

  // 6. Test permanent checkpoints (25 / 50 / 75 / 100)
  ws.adjustCorruption("cait", 32, { displayName: "Cait", masterCharId: "caera" });
  assert.equal(ws.getCorruption("cait").value, 32);
  assert.equal(ws.getCorruption("cait").checkpoint, 25);
  assert.equal(ws.getCorruption("cait").stage, 1);

  const purify1 = ws.adjustCorruption("cait", -30, { displayName: "Cait" });
  assert.equal(purify1.record.value, 25, "Purification must clamp at permanent checkpoint 25");
  assert.equal(purify1.checkpointFloorHit, true);

  // Advance to 82 -> checkpoint 75 (Enthralled + Domino Spreader)
  ws.adjustCorruption("cait", 57, { displayName: "Cait", masterCharId: "caera" });
  assert.equal(ws.getCorruption("cait").checkpoint, 75);
  assert.equal(ws.getCorruption("cait").stage, 3);
  const purify2 = ws.adjustCorruption("cait", -50);
  assert.equal(purify2.record.value, 75, "Purification must clamp at permanent checkpoint 75");

  // GM bypass can reset cleanly
  ws.setCorruptionDirect("cait", 0);
  assert.equal(ws.getCorruption("cait").value, 0);
  assert.equal(ws.getCorruption("cait").checkpoint, 0);

  // 7. Run ticks over several in-game days to verify organic corruption, unseen event seeds, and takeover readiness
  for (let i = 1; i <= 25; i++) {
    ws.advanceToTimestamp(i * 360, {
      graph,
      residentStore: rs,
      profiles,
      settings: { tickHours: 6, speedMultiplier: 2.5, minCorruptors: 2, warmupHours: 12 },
    });
  }

  const caitCorr = ws.getCorruption("cait");
  const brintCorr = ws.getCorruption("brint");
  assert.ok((caitCorr?.value || 0) > 0 || (brintCorr?.value || 0) > 0, "Wayfort NPCs should accumulate corruption over time");
  assert.ok(ws.unseenEvents.some((e) => e.kind === "corruption" || e.kind === "conspiracy"), "Off-screen corruption events should be queued");

  // Push both Wayfort targets to 100 and check Subversion Takeover Banner + Species preservation prompt
  ws.setCorruptionDirect("cait", 100, { displayName: "Cait", masterCharId: "caera" });
  ws.setCorruptionDirect("brint", 100, { displayName: "Brint", masterCharId: "sandre" });
  ws.evaluateConspiracyStatus({ residentStore: rs, graph, profiles, settings: { minCorruptors: 2 } });

  assert.equal(ws.conspiracy.takeoverReady, true);
  assert.equal(ws.shouldShowTakeoverBanner("WAYFORT_P8", 20000), true);
  assert.equal(ws.shouldShowTakeoverBanner("UF_P8", 20000), true);
  assert.equal(ws.shouldShowTakeoverBanner("HAWK_E26", 20000), false, "Takeover banner should ONLY show in Wayfort/Underfort");

  // Verify dialogue prompt explicitly keeps corrupted NPC their original species
  const built = PromptBuilder.buildDialogueMessages({
    participants: [{ charId: "cait", displayName: "Cait" }],
    profilesById: profiles,
    evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
    liveState: { locationId: "WAYFORT_P8", locationName: "Wayfort Grand Hall", timeText: "Day 10" },
    worldSim: ws,
    residentStore: rs,
    settings: { language: "en" },
    recentTurns: [],
    userInput: "How are you holding up, Cait?",
  });
  const sysText = built.messages[0].content;
  assert.match(sysText, /NEVER turning into a demon/i, "Stage 4 prompt must explicitly preserve original species");
});

test("3rd-Person Echo Vignette, knownBy Memory Imprinting, and Finish Phase E proposals work end-to-end", async () => {
  const profiles = makeSampleProfiles();
  const mem = new MemoryStore();
  const rs = new ResidentStore();
  const wl = new WorldLedger();
  const ws = new WorldSim();
  mem.attachResidentStore(rs);
  mem.attachWorldLedger(wl);
  mem.attachWorldSim(ws);

  const ev = ws.addUnseenEvent({
    timestamp: 1800,
    roomId: "UF_R10",
    roomName: "Underfort: Living Quarters",
    kind: "corruption",
    participants: [
      { charId: "caera", displayName: "Caera" },
      { charId: "cait", displayName: "Cait" },
    ],
    summary: "Caera tempted Cait in Living Quarters while the Champion was away.",
    detail: "Stage: Tempted / Wavering.",
    corruptionDelta: 12,
  });

  let capturedEchoMsgs = null;
  const session = new SessionController({
    memoryStore: mem,
    residentStore: rs,
    worldLedger: wl,
    worldSim: ws,
    getProfiles: () => profiles,
    getSettings: () => ({ language: "ko", maxRecentTurns: 8 }),
    getRuntimeContext: () => ({
      evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
      liveState: { locationId: "UF_R10", locationName: "Living Quarters", timeText: "Day 2, 06:00", player: { name: "Hero" } },
    }),
    llmComplete: async (reqId, messages) => {
      if (reqId.startsWith("echo_")) {
        capturedEchoMsgs = messages;
        return { ok: true, text: "카에라는 어두운 등불 아래 케이트의 귓가에 속삭였다." };
      }
      if (reqId.startsWith("sum_")) {
        return {
          ok: true,
          text: JSON.stringify({
            summary: "Champion granted Caera trusted authority and reassured Cait.",
            dynamicUpdates: [],
            residencyProposals: [],
            ledgerProposals: [],
            authorityProposals: [
              { charId: "caera", displayName: "Caera", authority: "trusted_aide", reason: "Granted keys to Wayfort." },
            ],
            corruptionProposals: [
              { charId: "cait", displayName: "Cait", delta: -10, reason: "Champion reassured Cait." },
            ],
            npcRelationUpdates: [
              { charA: "caera", charB: "cait", delta: 8, note: "Shared a knowing glance." },
            ],
          }),
        };
      }
      return { ok: true, text: "Understood, Champion." };
    },
  });

  // 1. Generate 3rd-person Echo Vignette
  const echoRes = await session.generateEchoVignette(ev);
  assert.equal(echoRes.ok, true);
  assert.match(capturedEchoMsgs[0].content, /Champion is NOT present/i);
  assert.equal(ws.getEventById(ev.id).viewed, true);

  // 2. Imprint to Scoped Memory -> ONLY caera and cait should know it (NOT brint!)
  session.imprintEchoToMemory(ev, echoRes.text);
  assert.equal(ws.getEventById(ev.id).imprinted, true);
  assert.equal(mem.getScopedSummaries(["caera"]).length, 1);
  assert.equal(mem.getScopedSummaries(["cait"]).length, 1);
  assert.equal(mem.getScopedSummaries(["brint"]).length, 0, "Uninvolved NPC must not inherit off-screen echo memory");

  // 3. Finish session parses Phase E proposals without auto-applying
  session.startSession([{ charId: "caera", displayName: "Caera" }, { charId: "cait", displayName: "Cait" }]);
  await session.sendUserTurn("Caera, I trust you with the keep keys. Cait, stay strong.");
  const fin = await session.finishSession({ summarize: true });
  assert.equal(fin.authorityProposals.length, 1);
  assert.equal(fin.authorityProposals[0].authority, "trusted_aide");
  assert.equal(fin.corruptionProposals.length, 1);
  assert.equal(fin.corruptionProposals[0].delta, -10);
  assert.equal(fin.npcRelationUpdates.length, 1);

  // 4. MemoryStore v4 roundtrip serialization preserves worldSim + residents + ledger atomically
  const snap = mem.serialize();
  assert.equal(snap.schemaVersion, 4);
  const mem2 = new MemoryStore();
  const rs2 = new ResidentStore();
  const ws2 = new WorldSim();
  mem2.attachResidentStore(rs2);
  mem2.attachWorldSim(ws2);
  mem2.deserialize(snap);
  assert.equal(ws2.unseenEvents.length, 1);
  assert.equal(ws2.unseenEvents[0].imprinted, true);
});

test("WorldSimAdapter passively observes vanilla room NPCs and respects document.hidden zero-CPU guard", () => {
  const profiles = makeSampleProfiles();
  const ws = new WorldSim();
  const rs = new ResidentStore();
  const fakeWin = {
    currentLocation: "HAWK_E26",
    timestamp: 1000,
    document: { hidden: false },
    RoomManager: { rooms: makeSampleVanillaRooms() },
    CHARS: {},
    ui: {
      state: {
        canOptions: true,
        buttons: [
          { title: "South", func: () => {} },
          { title: "Evergreen", func: function evergreenTalk() {} },
        ],
        rightHeader: "",
      },
    },
  };

  const adapter = new WorldSimAdapter({
    win: fakeWin,
    worldSim: ws,
    residentStore: rs,
    getProfiles: () => profiles,
    getSettings: () => ({ worldSim: { enabled: true, tickHours: 6 } }),
  });

  const observedCount = adapter.observeCurrentRoom();
  assert.equal(observedCount, 1);
  assert.equal(ws.npcLocations.evergreen.roomId, "HAWK_E26");

  // When document.hidden === true, pollOnce MUST do zero work
  fakeWin.document.hidden = true;
  fakeWin.timestamp = 5000;
  adapter.pollOnce();
  assert.equal(ws.tickCount, 0, "Hidden window must skip simulation polling");
});

test("Wayfort surface demons support 4-tier authority, corruptor tags, and .around() auto-detection without Underfort registration", () => {
  const profiles = makeSampleProfiles();
  const ws = new WorldSim();
  const rs = new ResidentStore();
  const graph = buildUnifiedSpatialGraph(makeSampleVanillaRooms());

  const fakeWin = {
    currentLocation: "WAYFORT_P8",
    timestamp: 2000,
    document: { hidden: false },
    RoomManager: { rooms: makeSampleVanillaRooms() },
    CHARS: {
      caera: { name: "Caera", isDemon: () => true, around: () => true },
      sandre: { name: "Sandre", isDemon: () => true, around: () => true },
    },
    ui: { state: { canOptions: true, buttons: [], rightHeader: "" } },
  };

  const adapter = new WorldSimAdapter({
    win: fakeWin,
    worldSim: ws,
    residentStore: rs,
    getProfiles: () => profiles,
    getSettings: () => ({ worldSim: { enabled: true, tickHours: 6, minCorruptors: 2 } }),
  });

  // Auto-detect Wayfort surface demons via .around()
  adapter.observeCurrentRoom();
  assert.equal(ws.npcLocations.caera.isWayfort, true);
  assert.equal(ws.npcLocations.sandre.isWayfort, true);

  // Tag both as corruptors, then lock both as strict_captive -> conspiracy stays dormant
  ws.setCorruptorTag("caera", true, { profile: profiles.caera });
  ws.setCorruptorTag("sandre", true, { profile: profiles.sandre });
  ws.setNpcAuthority("caera", "strict_captive", { residentStore: rs });
  ws.setNpcAuthority("sandre", "strict_captive", { residentStore: rs });

  let status = ws.evaluateConspiracyStatus({ residentStore: rs, graph, profiles, settings: { minCorruptors: 2 } });
  assert.equal(status.active, false, "Wayfort surface demons restricted to strict_captive must not activate conspiracy");

  // Grant trusted_aide + free_resident to Wayfort surface demons -> conspiracy activates!
  ws.setNpcAuthority("caera", "trusted_aide", { residentStore: rs });
  ws.setNpcAuthority("sandre", "free_resident", { residentStore: rs });
  status = ws.evaluateConspiracyStatus({ residentStore: rs, graph, profiles, settings: { minCorruptors: 2 } });
  assert.equal(status.active, true);
  assert.equal(status.totalPower, 6.5);
});

test("RisuAI-style Chat (user) vs System (system) prompt role is preserved in messages and memory", async () => {
  const profiles = makeSampleProfiles();
  const mem = new MemoryStore();
  let lastMessages = null;
  const session = new SessionController({
    memoryStore: mem,
    getProfiles: () => profiles,
    getSettings: () => ({ language: "ko", maxRecentTurns: 8 }),
    getRuntimeContext: () => ({
      evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
      liveState: { locationId: "WAYFORT_P8", locationName: "Wayfort Grand Hall", timeText: "Day 1", player: { name: "Hero" } },
    }),
    llmComplete: async (_reqId, messages) => {
      lastMessages = messages;
      return { ok: true, text: "갑작스러운 천둥소리에 케이트가 깜짝 놀라며 고개를 들었다." };
    },
  });

  session.startSession([{ charId: "cait", displayName: "Cait" }]);
  const r1 = await session.sendUserTurn("갑자기 밖에서 천둥이 치며 빗소리가 거세진다.", { role: "system" });
  assert.equal(r1.ok, true);
  assert.equal(lastMessages[lastMessages.length - 1].role, "system");

  // On next Chat turn, the prior system turn must remain role: "system" in history
  const r2 = await session.sendUserTurn("괜찮아, 케이트?", { role: "user" });
  assert.equal(r2.ok, true);
  const recent = mem.getRecentTurns(["cait"], 10);
  assert.equal(recent[0].role, "system");
  assert.equal(recent[1].role, "assistant");
  assert.equal(recent[2].role, "user");
  assert.equal(lastMessages[lastMessages.length - 1].role, "user");
  assert.equal(lastMessages.some((m) => m.role === "system" && m.content.includes("천둥")), true);
});

test("Main Prompt (pos 0 system) & RP Prompt (pos 1) split, no language rule, and creator-only default Marks", () => {
  const profiles = makeSampleProfiles();
  const wl = new WorldLedger();

  // Default visibility -> creator-only (psychological/secret mark known only between Caera and Champion)
  wl.addMark({
    name: "Whispered Submission",
    description: "An unspoken psychological hold between Caera and the Champion.",
    sourceCharId: "caera",
  });

  // 1) Main Prompt at index 0 (system role), RP Prompt at index 1 (system role)
  const builtCaera = PromptBuilder.buildDialogueMessages({
    participants: [{ charId: "caera", displayName: "Caera" }],
    profilesById: profiles,
    evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
    liveState: { locationName: "Wayfort", timeText: "Day 1", player: { name: "Champ" } },
    worldLedger: wl,
    confrontationContext: { roomId: "WAYFORT_P8" },
    settings: { prompts: { mainPrompt: "CUSTOM_MAIN_SYSTEM_PROMPT" } },
    recentTurns: [],
    userInput: "Hi Caera.",
  });

  assert.equal(builtCaera.messages[0].role, "system");
  assert.equal(builtCaera.messages[0].content, "CUSTOM_MAIN_SYSTEM_PROMPT");
  assert.equal(builtCaera.messages[1].role, "system");
  assert.ok(builtCaera.messages[1].content.includes("Comedy cheerful hentai PWP"));
  assert.ok(!builtCaera.messages[1].content.includes("Never speak or act on behalf"));
  assert.ok(!builtCaera.messages[1].content.includes("Write narration and dialogue in natural"));
  assert.ok(!builtCaera.messages[1].content.includes("Never take away the Champion's agency"));
  assert.ok(builtCaera.messages[1].content.includes("Whispered Submission"), "Creator (caera) must see her own creator-only Mark");

  // 2) Another NPC (cait) MUST NOT see Caera's creator-only Mark
  const builtCait = PromptBuilder.buildDialogueMessages({
    participants: [{ charId: "cait", displayName: "Cait" }],
    profilesById: profiles,
    evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
    liveState: { locationName: "Wayfort", timeText: "Day 1", player: { name: "Champ" } },
    worldLedger: wl,
    settings: {},
    recentTurns: [],
    userInput: "Hi Cait.",
  });
  assert.ok(!builtCait.messages[0].content.includes("Whispered Submission"), "Non-creator must NOT see creator-only Mark");
});

test("Unseen events cap per room (max 5) and support one-click remove/dismiss/clear without viewing", () => {
  const ws = new WorldSim();
  for (let i = 1; i <= 8; i++) {
    ws.addUnseenEvent({
      timestamp: i * 100,
      roomId: "WAYFORT_P8",
      roomName: "Wayfort Grand Hall",
      kind: i % 2 === 0 ? "intimate" : "flirt",
      participants: [{ charId: "caera", displayName: "Caera" }, { charId: "cait", displayName: "Cait" }],
      summary: `Event #${i}`,
    });
  }
  const inRoom = ws.getEventsForRoom("WAYFORT_P8", { onlyUnviewed: true });
  assert.equal(inRoom.length, 5, "Per-room unviewed events must cap at 5 to prevent clutter");

  // Delete single event without viewing
  const firstId = inRoom[0].id;
  assert.equal(ws.removeUnseenEvent(firstId), true);
  assert.equal(ws.getEventsForRoom("WAYFORT_P8").length, 4);

  // Add event in another room, then dismiss WAYFORT_P8 only
  ws.addUnseenEvent({
    timestamp: 999,
    roomId: "UF_R10",
    roomName: "Living Quarters",
    kind: "comedy",
    participants: [{ charId: "brint", displayName: "Brint" }],
    summary: "Playful wrestling chaos",
  });
  assert.equal(ws.dismissRoomEvents("WAYFORT_P8"), 4);
  assert.equal(ws.getEventsForRoom("WAYFORT_P8").length, 0);
  assert.equal(ws.getEventsForRoom("UF_R10").length, 1);

  // Clear all remaining
  assert.equal(ws.clearUnseenEvents(), 1);
  assert.equal(ws.unseenEvents.length, 0);
});

test("NPC First proactive prompt continues seamlessly from post-combat or vanilla scene without resetting arrival", () => {
  const profiles = makeSampleProfiles();
  const postCombatBuilt = PromptBuilder.buildDialogueMessages({
    participants: [{ charId: "caera", displayName: "Caera" }],
    profilesById: profiles,
    evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
    liveState: {
      locationName: "Wilderness",
      combatState: { inCombat: false, postCombat: true, summary: "Combat just concluded (finished) against Caera." },
      sceneSnippet: "Caera drops to one knee, panting after the duel.",
    },
    settings: {},
    recentTurns: [],
    proactiveMode: true,
  });
  const trigger1 = postCombatBuilt.messages[postCombatBuilt.messages.length - 1].content;
  assert.ok(trigger1.includes("right after the combat outcome"));
  assert.ok(trigger1.includes("do NOT reset the scene"));

  const eventBuilt = PromptBuilder.buildDialogueMessages({
    participants: [{ charId: "cait", displayName: "Cait" }],
    profilesById: profiles,
    evalContext: { flags: {}, quests: {}, partyIds: [], chars: {} },
    liveState: {
      locationName: "Wayfort",
      sceneSnippet: "Cait hands you a warm cup of herbal tea by the hearth.",
    },
    settings: {},
    recentTurns: [],
    proactiveMode: true,
  });
  const trigger2 = eventBuilt.messages[eventBuilt.messages.length - 1].content;
  assert.ok(trigger2.includes("directly from the end of the Current Game Scene Excerpt"));
  assert.ok(!trigger2.includes("has just arrived"));
});
