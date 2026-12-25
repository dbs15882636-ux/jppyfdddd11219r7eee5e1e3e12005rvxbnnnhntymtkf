"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ExtensionRegistry = require("../src/core/extension-registry.js");
const ConditionEval = require("../src/core/condition-eval.js");
const LocalRetrieval = require("../src/core/local-retrieval.js");
const ProfileCompiler = require("../src/core/profile-compiler.js");
const HypaV3Engine = require("../src/core/hypav3-engine.js");
const RisuPromptEngine = require("../src/core/risu-prompt-engine.js");
const WardrobeStore = require("../src/core/wardrobe-store.js");
const WorldLedger = require("../src/core/world-ledger.js");
const SessionController = require("../src/core/session-controller.js");

describe("M4 UMD dual-environment loading", () => {
  it("exposes TiTSAI.WardrobeStore, WorldLedger, and SessionController in browser globalThis", () => {
    const sandbox = { globalThis: {} };
    sandbox.globalThis = sandbox;

    const files = [
      "../src/core/extension-registry.js",
      "../src/core/condition-eval.js",
      "../src/core/local-retrieval.js",
      "../src/core/profile-compiler.js",
      "../src/core/hypav3-engine.js",
      "../src/core/wardrobe-store.js",
      "../src/core/world-ledger.js",
      "../src/core/risu-prompt-engine.js",
      "../src/core/session-controller.js",
    ];
    for (const rel of files) {
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, rel), "utf8"), sandbox);
    }

    assert.ok(sandbox.TiTSAI);
    assert.equal(typeof sandbox.TiTSAI.WardrobeStore.createWardrobeStore, "function");
    assert.equal(typeof sandbox.TiTSAI.WorldLedger.createWorldLedger, "function");
    assert.equal(typeof sandbox.TiTSAI.SessionController.createSessionController, "function");

    const sc = sandbox.TiTSAI.SessionController.createSessionController({
      completeChat: async () => "Hello from browser UMD.",
    });
    assert.ok(sc.wardrobe);
    assert.ok(sc.ledger);
  });
});

describe("WardrobeStore", () => {
  beforeEach(() => {
    ExtensionRegistry.clear();
  });

  afterEach(() => {
    ExtensionRegistry.clear();
  });

  it("isolates PC and per-Crew wardrobes across core and extended slots", () => {
    const store = WardrobeStore.createWardrobeStore();

    assert.deepEqual(WardrobeStore.CORE_SLOTS, [
      "armor",
      "upperUndergarment",
      "lowerUndergarment",
      "accessory",
      "shield",
    ]);
    assert.deepEqual(WardrobeStore.EXTENDED_SLOTS, [
      "meleeWeapon",
      "rangedWeapon",
      "combatImplant",
      "utilityImplant",
      "equippedPiercings",
    ]);

    store.equipItem("pc", {
      id: "jacket",
      name: "Flight Jacket",
      slot: "armor",
      tags: ["casual"],
    });
    store.equipItem("pc", {
      id: "blade",
      name: "Laser Knife",
      slot: "meleeWeapon",
    });
    store.equipItem("pc", {
      id: "ring1",
      name: "Silver Lip Stud",
      slot: "equippedPiercings",
    });

    store.equipItem("Syri", {
      id: "syri_dress",
      name: "Lab Coat",
      slot: "armor",
      fittedBy: "syri",
    });

    const pcW = store.getOwnerWardrobe("pc");
    const syriW = store.getOwnerWardrobe("SYRI");

    assert.equal(pcW.equipped.armor, "jacket");
    assert.equal(pcW.equipped.meleeWeapon, "blade");
    assert.deepEqual(pcW.equipped.equippedPiercings, ["ring1"]);
    assert.equal(syriW.ownerId, "syri");
    assert.equal(syriW.equipped.armor, "syri_dress");
    assert.equal(syriW.equipped.meleeWeapon, null);
  });

  it("maps vanilla ITEM_FLAG_* names and numeric GLOBAL constants into tags", () => {
    const GLOBAL = {
      ITEM_FLAG_EXPOSE_CHEST: 1,
      ITEM_FLAG_EXPOSE_GROIN: 2,
      ITEM_FLAG_EXPOSE_ASS: 3,
      ITEM_FLAG_EXPOSE_FULL: 4,
      ITEM_FLAG_TRANSPARENT: 5,
      ITEM_FLAG_SKIN_TIGHT: 6,
      ITEM_FLAG_SWIMWEAR: 7,
      ITEM_FLAG_VAGINAL_CHASTITY: 8,
      ITEM_FLAG_NO_REMOVE: 9,
    };

    const mapped = WardrobeStore.mapItemFlags(
      [
        "ITEM_FLAG_EXPOSE_CHEST",
        2,
        3,
        4,
        "ITEM_FLAG_TRANSPARENT",
        6,
        "ITEM_FLAG_SWIMWEAR",
        8,
        9,
      ],
      GLOBAL
    );

    assert.deepEqual(mapped.tags.sort(), [
      "chastity",
      "expose:ass",
      "expose:chest",
      "expose:full",
      "expose:groin",
      "locked:vanilla",
      "skintight",
      "swimwear",
      "transparent",
    ]);
  });

  it("applies ITEM_FLAG_NO_REMOVE first-observation lock and prevents re-locking after vanillaLockBroken", () => {
    const store = WardrobeStore.createWardrobeStore();
    const GLOBAL = { ITEM_FLAG_NO_REMOVE: 42, ITEM_FLAG_EXPOSE_CHEST: 10 };

    const slaveUniform = {
      id: "slave_uniform",
      shortName: "Slave Uniform",
      longName: "Zheng Shi Slave Uniform",
      itemFlags: [42, 10],
      instanceKey: "inst_zheng_1",
      fittedBy: "pirate_captain",
    };

    // First observation: locks automatically and sets vanillaLockInitialized: true
    const obs1 = store.observeVanillaEquipped("pc", "armor", slaveUniform, {
      globalFlags: GLOBAL,
      lockedBy: "zheng_pirate",
      dc: 12,
      nowTimestamp: 1000,
    });
    assert.equal(obs1.lockTriggered, true);
    assert.equal(obs1.item.vanillaLockInitialized, true);
    assert.equal(obs1.item.vanillaLockBroken, false);
    assert.equal(obs1.item.lock.locked, true);
    assert.ok(obs1.item.tags.includes("locked:vanilla"));
    assert.ok(obs1.item.tags.includes("expose:chest"));

    // Unlock in Wardrobe via GM forceUnlock -> sets vanillaLockBroken: true
    const unlocked = store.forceUnlock("pc", "armor");
    assert.equal(unlocked.unlocked, true);
    assert.equal(store.isSlotLocked("pc", "armor"), false);
    assert.equal(store.getOwnerWardrobe("pc").items.slave_uniform.vanillaLockBroken, true);

    // Re-observing the SAME equipped instance MUST NOT re-lock it
    const obs2 = store.observeVanillaEquipped("pc", "armor", slaveUniform, {
      globalFlags: GLOBAL,
      lockedBy: "zheng_pirate",
      nowTimestamp: 1010,
    });
    assert.equal(obs2.lockTriggered, false);
    assert.equal(store.isSlotLocked("pc", "armor"), false);

    // Observing a brand new instanceKey resets lock initialization and locks again
    const newInstance = Object.assign({}, slaveUniform, { instanceKey: "inst_zheng_2" });
    const obs3 = store.observeVanillaEquipped("pc", "armor", newInstance, {
      globalFlags: GLOBAL,
      lockedBy: "zheng_pirate",
      nowTimestamp: 1020,
    });
    assert.equal(obs3.lockTriggered, true);
    assert.equal(store.isSlotLocked("pc", "armor"), true);
  });

  it("manages PC outfit presets and useWardrobeProjection toggle", () => {
    const store = WardrobeStore.createWardrobeStore();
    store.equipItem("pc", { id: "casual_top", name: "Station Tee", slot: "armor" });
    store.equipItem("pc", { id: "silk_panties", name: "Silk Panties", slot: "lowerUndergarment" });
    store.savePreset("Station Casual");

    store.equipItem("pc", { id: "heavy_armor", name: "Power Armor", slot: "armor" });
    store.savePreset("Combat");

    assert.equal(store.listPresets().length, 2);

    // Apply Station Casual
    const res1 = store.applyPreset("Station Casual");
    assert.equal(res1.ok, true);
    assert.equal(store.getOwnerWardrobe("pc").equipped.armor, "casual_top");

    // Lock armor and try switching to Combat -> armor is skippedLocked
    store.lockItem("pc", "armor", { lockedBy: "anno", dc: 14 });
    const res2 = store.applyPreset("Combat");
    assert.deepEqual(res2.skippedLocked, ["armor"]);
    assert.equal(store.getOwnerWardrobe("pc").equipped.armor, "casual_top");

    // Projection ON vs OFF formatting
    store.setUseWardrobeProjection(true);
    const onText = store.formatPcOutfitPrompt("Human, athletic", "Vanilla Power Armor");
    assert.match(onText, /Station Tee/);
    assert.match(onText, /LOCKED by anno/);
    assert.doesNotMatch(onText, /Vanilla Power Armor/);

    store.setUseWardrobeProjection(false);
    const offText = store.formatPcOutfitPrompt("Human, athletic", "Vanilla Power Armor");
    assert.match(offText, /Vanilla Power Armor/);
    assert.doesNotMatch(offText, /Station Tee/);

    assert.equal(store.deletePreset("Combat"), true);
    assert.equal(store.listPresets().length, 1);
  });

  it("evaluates Crew 4-step conditional outfit change check (locked, fittedBy, metrics, tags, extension)", () => {
    const store = WardrobeStore.createWardrobeStore();
    const ledger = WorldLedger.createWorldLedger();

    store.equipItem("syri", {
      id: "syri_collar",
      name: "Security Collar",
      slot: "accessory",
      fittedBy: "warden",
      lock: { locked: true, lockedBy: "warden", dc: 15 },
    });

    // Step 1: Locked -> reject
    const step1 = store.evaluateCrewOutfitChange({
      charId: "syri",
      toOutfit: { id: "ribbon", name: "Silk Ribbon", slot: "accessory" },
      requester: "pc",
      ledger,
    });
    assert.equal(step1.allowed, false);
    assert.equal(step1.decision, "reject");

    // Step 2: Unlocked, but fittedBy another authority ("warden") while deference < 50
    store.forceUnlock("syri", "accessory");
    const step2 = store.evaluateCrewOutfitChange({
      charId: "syri",
      toOutfit: { id: "ribbon", name: "Silk Ribbon", slot: "accessory" },
      requester: "pc",
      ledger,
    });
    assert.equal(step2.allowed, false);
    assert.equal(step2.decision, "reject");
    assert.match(step2.reason, /warden/);

    // Clear fittedBy and test Step 3: poor relation metrics -> reject
    store.equipItem("syri", { id: "lab_coat", name: "Lab Coat", slot: "armor", fittedBy: null });
    ledger.setRelation("syri", { impression: -40, credibility: 0, deference: 0 });
    const step3 = store.evaluateCrewOutfitChange({
      charId: "syri",
      toOutfit: { id: "casual", name: "Casual Jacket", slot: "armor" },
      requester: "pc",
      ledger,
    });
    assert.equal(step3.allowed, false);
    assert.equal(step3.decision, "reject");

    // Step 4a: Revealing outfit with lukewarm metrics -> conditional
    ledger.setRelation("syri", { impression: 15, credibility: 10, deference: 10 });
    const step4Cond = store.evaluateCrewOutfitChange({
      charId: "syri",
      toOutfit: {
        id: "bikini",
        name: "Micro Bikini",
        slot: "armor",
        tags: ["swimwear", "expose:chest"],
      },
      requester: "pc",
      ledger,
    });
    assert.equal(step4Cond.allowed, true);
    assert.equal(step4Cond.decision, "conditional");

    // Step 4b: High rapport -> accept
    ledger.setRelation("syri", { impression: 60, credibility: 50, deference: 40 });
    const step4Accept = store.evaluateCrewOutfitChange({
      charId: "syri",
      toOutfit: {
        id: "bikini",
        name: "Micro Bikini",
        slot: "armor",
        tags: ["swimwear", "expose:chest"],
      },
      requester: "pc",
      ledger,
    });
    assert.equal(step4Accept.allowed, true);
    assert.equal(step4Accept.decision, "accept");

    // Step 4c: ExtensionProvider.canChangeCrewOutfit veto
    ExtensionRegistry.registerExtension({
      id: "settlement-dress-code",
      canChangeCrewOutfit: (req) =>
        req.toOutfit && req.toOutfit.tags && req.toOutfit.tags.includes("swimwear")
          ? { allowed: false, reason: "Duty shift requires full uniform." }
          : { allowed: true },
    });

    const step4Ext = store.evaluateCrewOutfitChange({
      charId: "syri",
      toOutfit: {
        id: "bikini",
        name: "Micro Bikini",
        slot: "armor",
        tags: ["swimwear", "expose:chest"],
      },
      requester: "pc",
      ledger,
      extRegistry: ExtensionRegistry,
    });
    assert.equal(step4Ext.allowed, false);
    assert.equal(step4Ext.decision, "reject");
    assert.match(step4Ext.reason, /Duty shift/);
  });

  it("supports all 5 unlock paths: hack/force (alert + extension hook), lockpick (no alert + 60m cooldown), beg, key, and GM forceUnlock", () => {
    const store = WardrobeStore.createWardrobeStore();
    const ledger = WorldLedger.createWorldLedger();
    const lockFailedEvents = [];

    ExtensionRegistry.registerExtension({
      id: "security-ext",
      onLockAttemptFailed: (ev) => lockFailedEvents.push(ev),
    });

    store.equipItem("pc", {
      id: "collar_1",
      name: "Shock Collar",
      slot: "accessory",
      lock: {
        locked: true,
        lockedBy: "warden_kael",
        lockType: "electronic",
        dc: 15,
        keyItemId: "warden_master_key",
      },
    });

    // 1. hack fail (rng=0 -> d20=1, INT=12 -> bonus=3, roll=4 < 15) -> alerts lockedBy + invokes hook
    const hackFail = store.attemptUnlock({
      ownerId: "pc",
      slot: "accessory",
      method: "hack",
      pcStats: { intelligence: 12 },
      rng: () => 0,
      ledger,
      extRegistry: ExtensionRegistry,
      nowTimestamp: 1000,
    });
    assert.equal(hackFail.unlocked, false);
    assert.equal(hackFail.roll, 4);
    assert.equal(hackFail.alerted, true);
    assert.equal(hackFail.alertEnqueued, true);
    assert.equal(lockFailedEvents.length, 1);
    assert.equal(lockFailedEvents[0].method, "hack");
    assert.equal(ledger.getDynamicProfile("warden_kael").alertQueue.length, 1);

    // 2. force fail -> alerts lockedBy + invokes hook
    const forceFail = store.attemptUnlock({
      ownerId: "pc",
      slot: "accessory",
      method: "force",
      pcStats: { physique: 8 },
      rng: () => 0.1, // d20=3 + 2 = 5 < 15
      ledger,
      extRegistry: ExtensionRegistry,
      nowTimestamp: 1005,
    });
    assert.equal(forceFail.unlocked, false);
    assert.equal(forceFail.alerted, true);
    assert.equal(lockFailedEvents.length, 2);
    assert.equal(lockFailedEvents[1].method, "force");
    assert.equal(ledger.getDynamicProfile("warden_kael").alertQueue.length, 2);

    // 3. Electronic lock rejects lockpick (method_not_allowed)
    const lpBlocked = store.attemptUnlock({
      ownerId: "pc",
      slot: "accessory",
      method: "lockpick",
      pcStats: { reflexes: 8 },
      rng: () => 0,
      ledger,
      extRegistry: ExtensionRegistry,
      nowTimestamp: 1010,
    });
    assert.equal(lpBlocked.unlocked, false);
    assert.equal(lpBlocked.reason, "method_not_allowed");
    assert.equal(lockFailedEvents.length, 2);

    // 3b. Mechanical lock allows lockpick (NO alert, NO hook, 60m cooldown) and blocks hack
    store.equipItem("pc", {
      id: "padlock_1",
      name: "Iron Shackles",
      slot: "armor",
      lock: {
        locked: true,
        lockedBy: "warden_kael",
        lockType: "mechanical",
        dc: 15,
      },
    });
    const hackBlocked = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "hack",
      pcStats: { intelligence: 40 },
      rng: () => 0.99,
      nowTimestamp: 1010,
    });
    assert.equal(hackBlocked.reason, "method_not_allowed");

    const lpFail = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "lockpick",
      pcStats: { reflexes: 8 },
      rng: () => 0, // d20=1 + 2 = 3 < 15
      ledger,
      extRegistry: ExtensionRegistry,
      nowTimestamp: 1010,
    });
    assert.equal(lpFail.unlocked, false);
    assert.equal(lpFail.alerted, false);
    assert.equal(lockFailedEvents.length, 2);
    assert.equal(ledger.getDynamicProfile("warden_kael").alertQueue.length, 2);
    assert.equal(lpFail.cooldownUntil, 1070);

    // Within 60m cooldown -> blocked
    const lpCooldown = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "lockpick",
      pcStats: { reflexes: 40 },
      rng: () => 0.99,
      nowTimestamp: 1050,
    });
    assert.equal(lpCooldown.unlocked, false);
    assert.equal(lpCooldown.reason, "cooldown");
    assert.equal(lpCooldown.cooldownRemainingMinutes, 20);

    // After 60m cooldown -> allowed & succeeds
    const lpSuccess = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "lockpick",
      pcStats: { reflexes: 20 }, // bonus 5
      rng: () => 0.6, // d20=13 + 5 = 18 >= 15
      nowTimestamp: 1070,
    });
    assert.equal(lpSuccess.unlocked, true);
    assert.equal(lpSuccess.roll, 18);
    assert.equal(store.isSlotLocked("pc", "armor"), false);

    // Re-lock accessory to test beg and key paths
    store.lockItem("pc", "accessory", {
      lockedBy: "warden_kael",
      dc: 18,
      keyItemId: "warden_master_key",
    });

    // 4. beg path
    const begRes = store.attemptUnlock({
      ownerId: "pc",
      slot: "accessory",
      method: "beg",
    });
    assert.equal(begRes.mode, "beg");
    assert.equal(begRes.lockedBy, "warden_kael");
    assert.match(begRes.intentHint, /Shock Collar/);

    // 5. key path (missing -> fail, present in WorldLedger -> immediate unlock)
    const keyFail = store.attemptUnlock({
      ownerId: "pc",
      slot: "accessory",
      method: "key",
      ledger,
    });
    assert.equal(keyFail.unlocked, false);
    assert.equal(keyFail.reason, "missing_key");

    ledger.upsertItem({ id: "warden_master_key", name: "Warden Master Key", category: "key" });
    const keyPass = store.attemptUnlock({
      ownerId: "pc",
      slot: "accessory",
      method: "key",
      ledger,
      nowTimestamp: 1100,
    });
    assert.equal(keyPass.unlocked, true);
    assert.equal(store.isSlotLocked("pc", "accessory"), false);

    // Vanilla inventory callback key check
    store.lockItem("pc", "accessory", { lockedBy: "warden_kael", keyItemId: "brass_key" });
    const vanillaKeyPass = store.attemptUnlock({
      ownerId: "pc",
      slot: "accessory",
      method: "key",
      hasVanillaItem: (id) => id === "brass_key",
    });
    assert.equal(vanillaKeyPass.unlocked, true);
  });
});

describe("WorldLedger", () => {
  it("filters private traits vs conditional visible marks by participants, party, and race", () => {
    const ledger = WorldLedger.createWorldLedger();

    ledger.upsertTrait({
      id: "secret_trait",
      name: "Secret Android Core",
      visibility: "private",
      description: "Hidden cybernetics",
    });
    ledger.upsertTrait({
      id: "mark_all",
      name: "Glowing Rune",
      visibility: "mark",
      visibleTo: "all",
    });
    ledger.upsertTrait({
      id: "mark_party",
      name: "Crew Brand",
      visibility: "mark",
      visibleTo: "party",
    });
    ledger.upsertTrait({
      id: "mark_race",
      name: "Ausar Pheromone Seal",
      visibility: "mark",
      visibleTo: ["ausar", "anno"],
    });

    // Stranger (not in party, human race) -> sees ONLY mark_all; NEVER private
    const strangerView = ledger.formatActiveLedger(["stranger_npc"], {
      partyIds: ["syri"],
      crewIds: ["syri"],
      participantRaces: { stranger_npc: "human" },
    });
    assert.match(strangerView, /Glowing Rune/);
    assert.doesNotMatch(strangerView, /Secret Android Core/);
    assert.doesNotMatch(strangerView, /Crew Brand/);
    assert.doesNotMatch(strangerView, /Ausar Pheromone Seal/);

    // Party member (syri) -> sees mark_all + mark_party; NEVER private
    const partyView = ledger.formatActiveLedger(["syri"], {
      crewIds: ["syri"],
      participantRaces: { syri: "terran" },
    });
    assert.match(partyView, /Glowing Rune/);
    assert.match(partyView, /Crew Brand/);
    assert.doesNotMatch(partyView, /Secret Android Core/);
    assert.doesNotMatch(partyView, /Ausar Pheromone Seal/);

    // Race match (ausar NPC) -> sees mark_all + mark_race
    const ausarView = ledger.formatActiveLedger(["bess"], {
      crewIds: ["syri"],
      participantRaces: { bess: "ausar" },
    });
    assert.match(ausarView, /Glowing Rune/);
    assert.match(ausarView, /Ausar Pheromone Seal/);
    assert.doesNotMatch(ausarView, /Crew Brand/);
    assert.doesNotMatch(ausarView, /Secret Android Core/);
  });

  it("expires temporary effects via checkExpiredEffects and supports full turnDeltaSnapshot rollback including alert_clear & wardrobe lock state", () => {
    const ledger = WorldLedger.createWorldLedger();
    const wardrobe = WardrobeStore.createWardrobeStore();

    wardrobe.equipItem("pc", {
      id: "pilot_suit",
      name: "Pilot Suit",
      slot: "armor",
    });

    // Pre-existing alert & relation
    ledger.setRelation("anno", { impression: 90, credibility: 20, deference: -10 });
    ledger.enqueueAlert("anno", { id: "alert_1", message: "Tamper warning!" });

    // Apply turn delta with item_add, trait_add, mark_add, effect_add, quest_add, outfit_change, outfit_lock, relation_delta (with clamping), alert_clear
    const applyRes = ledger.applyTurnDelta(
      "turn_42",
      [
        { op: "item_add", id: "keycard_x", name: "Reactor Keycard", category: "key" },
        { op: "trait_add", id: "t_nervous", name: "On Edge", visibility: "private" },
        { op: "mark_add", id: "m_collar_burn", name: "Collar Mark", visibleTo: "all" },
        { op: "effect_add", id: "eff_stim", name: "Caffeine Boost", durationMinutes: 120 },
        { op: "quest_add", id: "q_reactor", title: "Fix Reactor", giverCharId: "anno" },
        {
          op: "outfit_change",
          ownerId: "pc",
          slot: "armor",
          item: { id: "infil_suit", name: "Infiltration Suit", slot: "armor", tags: ["skintight"] },
        },
        {
          op: "outfit_lock",
          ownerId: "pc",
          slot: "armor",
          lockedBy: "anno",
          dc: 16,
        },
        {
          op: "relation_delta",
          charId: "anno",
          impression: 25, // 90 + 25 -> clamped to 100
          credibility: 10,
          deference: 5,
          note: "Trusted with reactor keycard.",
        },
        {
          op: "alert_clear",
          charId: "anno",
          alertId: "alert_1",
        },
      ],
      1000,
      wardrobe
    );

    assert.equal(applyRes.applied.length, 9);
    assert.equal(ledger.listItems().length, 1);
    assert.equal(ledger.listEffects().length, 1);
    assert.equal(ledger.listEffects()[0].expiresAt, 1120);
    assert.equal(ledger.getDynamicProfile("anno").impression, 100);
    assert.equal(ledger.getDynamicProfile("anno").alertQueue.length, 0);
    assert.equal(wardrobe.getOwnerWardrobe("pc").equipped.armor, "infil_suit");
    assert.equal(wardrobe.isSlotLocked("pc", "armor"), true);

    // Not expired at 1119, expired at 1120
    assert.equal(ledger.checkExpiredEffects(1119).length, 0);
    const expired = ledger.checkExpiredEffects(1120);
    assert.equal(expired.length, 1);
    assert.equal(expired[0].id, "eff_stim");

    // Rollback turn_42 -> everything reverted including pre-clamp impression (90), alert_1 restored, and pilot_suit unlocked/restored
    const rb = ledger.rollbackTurn("turn_42", wardrobe);
    assert.equal(rb.ok, true);
    assert.equal(ledger.listItems().length, 0);
    assert.equal(ledger.listTraits().length, 0);
    assert.equal(ledger.listQuests().length, 0);
    assert.equal(ledger.getDynamicProfile("anno").impression, 90);
    assert.equal(ledger.getDynamicProfile("anno").credibility, 20);
    assert.equal(ledger.getDynamicProfile("anno").deference, -10);
    assert.equal(ledger.getDynamicProfile("anno").dynamicNotes.length, 0);
    assert.equal(ledger.getDynamicProfile("anno").alertQueue.length, 1);
    assert.equal(ledger.getDynamicProfile("anno").alertQueue[0].id, "alert_1");
    assert.equal(wardrobe.getOwnerWardrobe("pc").equipped.armor, "pilot_suit");
    assert.equal(wardrobe.isSlotLocked("pc", "armor"), false);
    assert.equal(wardrobe.getOwnerWardrobe("pc").items.infil_suit, undefined);
  });
});

describe("SessionController", () => {
  beforeEach(() => {
    ExtensionRegistry.clear();
  });

  afterEach(() => {
    ExtensionRegistry.clear();
  });

  it("handles inline delta extraction, group turns, edit/regenerate/delete sync across ALL participants, toasts, and extension hooks", async () => {
    const toasts = [];
    const turnAppliedEvents = [];
    ExtensionRegistry.registerExtension({
      id: "ext-test",
      onTurnApplied: (d) => turnAppliedEvents.push(d),
    });

    let callNum = 0;
    const controller = SessionController.createSessionController({
      extensionRegistry: ExtensionRegistry,
      onToast: (t) => toasts.push(t),
      completeChat: async ({ role, messages }) => {
        callNum += 1;
        assert.equal(role, "main");
        assert.ok(messages.length > 0);
        if (callNum === 1) {
          return (
            'Anno and Syri inspect the module.\n<tits_delta>{"ops":[{"op":"item_add","id":"mod_chip","name":"Nav Chip","category":"misc"},{"op":"relation_delta","charId":"anno","impression":15}]}</tits_delta>'
          );
        }
        return (
          'Anno adjusts the console instead.\n<tits_delta>{"ops":[{"op":"relation_delta","charId":"anno","credibility":10}]}</tits_delta>'
        );
      },
    });

    const turn1 = await controller.sendTurn("Check the navigation array.", {
      participants: ["Anno", "Syri"],
      nowTimestamp: 2000,
    });

    assert.equal(turn1.ok, true);
    assert.equal(turn1.narrativeText, "Anno and Syri inspect the module.");
    assert.equal(controller.ledger.listItems().length, 1);
    assert.equal(controller.ledger.getDynamicProfile("anno").impression, 15);
    assert.equal(turnAppliedEvents.length, 1);
    assert.deepEqual(turnAppliedEvents[0].charIds, ["anno", "syri"]);
    assert.ok(toasts.length >= 2);

    // Both participants received user & assistant turns; non-participant kiro has nothing
    assert.equal(controller.hypaV3.getCharacterData("anno").chatLog.length, 2);
    assert.equal(controller.hypaV3.getCharacterData("syri").chatLog.length, 2);
    assert.equal(controller.hypaV3.getCharacterData("kiro"), null);

    // editTurn syncs across ALL participants
    const editRes = controller.editTurn(turn1.userTurnId, "Check the backup array.");
    assert.equal(editRes.ok, true);
    assert.deepEqual(editRes.updatedCharIds.sort(), ["anno", "syri"]);
    assert.equal(
      controller.hypaV3.getCharacterData("syri").chatLog[0].content,
      "Check the backup array."
    );

    // regenerateTurn rolls back turn1's deltas, deletes turn1 across all participants, and generates turn2
    const regen = await controller.regenerateTurn(turn1.turnId, {
      participants: ["anno", "syri"],
      nowTimestamp: 2010,
    });
    assert.equal(regen.ok, true);
    assert.equal(regen.rollback.ok, true);
    assert.equal(controller.ledger.listItems().length, 0); // mod_chip rolled back
    assert.equal(controller.ledger.getDynamicProfile("anno").impression, 0); // rolled back
    assert.equal(controller.ledger.getDynamicProfile("anno").credibility, 10); // new regen delta applied
    assert.equal(controller.hypaV3.getCharacterData("anno").chatLog.length, 2);
    assert.equal(controller.hypaV3.getCharacterData("syri").chatLog.length, 2);

    // deleteTurn rolls back regen's deltas and removes from all participants
    const del = controller.deleteTurn(regen.turnId);
    assert.equal(del.ok, true);
    assert.equal(controller.ledger.getDynamicProfile("anno"), null);
    assert.equal(controller.hypaV3.getCharacterData("anno").chatLog.length, 1);
    assert.equal(controller.hypaV3.getCharacterData("syri").chatLog.length, 1);
  });

  it("supports aux extraction mode with graceful non-fatal fallback when aux fails or is unconfigured", async () => {
    const warnings = [];
    const controller = SessionController.createSessionController({
      stateExtractionMode: "aux",
      onWarning: (w) => warnings.push(w),
      completeChat: async ({ role }) => {
        if (role === "main") return "Syri hands you a glowing vial.";
        throw new Error("Aux endpoint offline");
      },
    });

    const res = await controller.npcFirst({
      charId: "syri",
      nowTimestamp: 3000,
    });

    assert.equal(res.ok, true);
    assert.equal(res.narrativeText, "Syri hands you a glowing vial.");
    assert.deepEqual(res.deltaOps, []);
    assert.ok(warnings.some((w) => /Aux state extraction failed/.test(w)));
    assert.equal(controller.hypaV3.getCharacterData("syri").chatLog.length, 1);

    // Working aux extraction
    const controller2 = SessionController.createSessionController({
      stateExtractionMode: "aux",
      completeChat: async ({ role }) => {
        if (role === "main") return "Syri gives you a keycard.";
        return '<tits_delta>{"ops":[{"op":"item_add","id":"lab_key","name":"Lab Keycard","category":"key"}]}</tits_delta>';
      },
    });
    const res2 = await controller2.sendTurn("Thanks!", { charId: "syri", nowTimestamp: 3010 });
    assert.equal(res2.ok, true);
    assert.equal(controller2.ledger.listItems().length, 1);
    assert.equal(controller2.ledger.listItems()[0].id, "lab_key");
  });

  it("enforces generation/cancellation guard so cancelled or superseded calls never mutate state", async () => {
    let resolveFirst;
    let callCount = 0;

    const controller = SessionController.createSessionController({
      completeChat: async () => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((resolve) => {
            resolveFirst = resolve;
          });
        }
        return 'Fresh reply.\n<tits_delta>{"ops":[{"op":"item_add","id":"fresh_item","name":"Fresh Item"}]}</tits_delta>';
      },
    });

    // Launch first request and cancel it before it resolves
    const p1 = controller.sendTurn("First prompt", { charId: "anno", nowTimestamp: 4000 });
    const cancelInfo = controller.cancelActiveRequest();
    assert.equal(cancelInfo.cancelled, true);

    resolveFirst(
      'Stale reply.\n<tits_delta>{"ops":[{"op":"item_add","id":"stale_item","name":"Stale Item"}]}</tits_delta>'
    );
    const r1 = await p1;
    assert.equal(r1.ok, false);
    assert.equal(r1.cancelled, true);
    assert.equal(controller.ledger.listItems().length, 0);
    assert.equal(controller.hypaV3.getCharacterData("anno"), null);

    // Superseded request: launch p2, then immediately launch p3 before p2 finishes
    let resolveP2;
    let seq = 0;
    const controller2 = SessionController.createSessionController({
      completeChat: async () => {
        seq += 1;
        if (seq === 1) {
          return new Promise((resolve) => {
            resolveP2 = resolve;
          });
        }
        return 'Winner reply.\n<tits_delta>{"ops":[{"op":"item_add","id":"winner","name":"Winner"}]}</tits_delta>';
      },
    });

    const p2 = controller2.sendTurn("Superseded", { charId: "anno", nowTimestamp: 4010 });
    const p3 = controller2.sendTurn("Superseding", { charId: "anno", nowTimestamp: 4020 });
    const r3 = await p3;
    resolveP2(
      'Old reply.\n<tits_delta>{"ops":[{"op":"item_add","id":"loser","name":"Loser"}]}</tits_delta>'
    );
    const r2 = await p2;

    assert.equal(r3.ok, true);
    assert.equal(r2.ok, false);
    assert.equal(r2.cancelled, true);
    assert.deepEqual(
      controller2.ledger.listItems().map((x) => x.id),
      ["winner"]
    );
    assert.equal(controller2.hypaV3.getCharacterData("anno").chatLog.length, 2);
  });

  it("handles finishSession and returnSession autoSummarizeOnReturn + serialize/deserialize roundtrip", async () => {
    let summarizeCalls = 0;
    const controller = SessionController.createSessionController({
      hypaPreset: {
        name: "Test Hypa",
        settings: {
          autoSummarizeOnReturn: false,
          maxChatsPerSummary: 2,
        },
      },
      completeChat: async ({ role }) => {
        if (role === "aux") {
          summarizeCalls += 1;
          return "Summarized memory of Anno.";
        }
        return "Anno nods warmly.";
      },
    });

    await controller.sendTurn("Hello Anno", { charId: "anno", nowTimestamp: 5000 });
    controller.ledger.upsertEffect({ id: "buff1", name: "Focus", durationMinutes: 20 }, 5000);

    // returnSession with autoSummarizeOnReturn=false -> skips summary
    const retOff = await controller.returnSession({ ctx: { charId: "anno" } });
    assert.equal(retOff.summaries.anno.skipped, true);
    assert.equal(summarizeCalls, 0);

    // returnSession with autoSummarizeOnReturn=true -> runs summary
    const retOn = await controller.returnSession({
      ctx: { charId: "anno", autoSummarizeOnReturn: true },
    });
    assert.equal(retOn.summaries.anno.ok, true);
    assert.equal(summarizeCalls, 1);

    // Add another turn and call finishSession(minutes: 30) -> expires buff1 & summarizes pending
    await controller.sendTurn("Let's wrap up.", { charId: "anno", nowTimestamp: 5010 });
    const fin = await controller.finishSession({
      minutes: 30,
      ctx: { charId: "anno", nowTimestamp: 5000 },
    });
    assert.equal(fin.ok, true);
    assert.equal(fin.expiredEffects.length, 1);
    assert.equal(fin.expiredEffects[0].id, "buff1");
    assert.equal(summarizeCalls, 2);

    // Roundtrip serialize / deserialize
    const snap = controller.serialize();
    const restored = SessionController.createSessionController();
    restored.deserialize(snap);
    assert.equal(restored.hypaV3.getCharacterData("anno").summaries.length, 2);
  });
});
