"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ExtensionRegistry = require("../src/core/extension-registry.js");
const ConditionEval = require("../src/core/condition-eval.js");
const ProfileCompiler = require("../src/core/profile-compiler.js");

describe("ExtensionRegistry (Phase 1 empty + Phase 2 hooks)", () => {
  beforeEach(() => {
    ExtensionRegistry.clear();
  });

  afterEach(() => {
    ExtensionRegistry.clear();
  });

  it("behaves as an empty no-op registry in Phase 1 by default", () => {
    assert.equal(ExtensionRegistry.count(), 0);
    assert.deepEqual(ExtensionRegistry.listExtensions(), []);
    assert.deepEqual(ExtensionRegistry.getExtraLocations({}), []);
    assert.deepEqual(ExtensionRegistry.getExtraContextBlocks({ charIds: ["anno"] }), []);
    assert.equal(ExtensionRegistry.getCharacterMetadata("anno"), null);
    assert.equal(ExtensionRegistry.onLockAttemptFailed({ targetCharId: "pc" }), 0);
    assert.equal(ExtensionRegistry.onTurnApplied({ turnId: "t1" }), 0);
    assert.equal(ExtensionRegistry.canChangeCrewOutfit({ charId: "anno" }), null);
  });

  it("attaches globalThis.TiTSAI.registerExtension / unregisterExtension and sorts by priority", () => {
    assert.equal(typeof globalThis.TiTSAI.registerExtension, "function");
    assert.equal(typeof globalThis.TiTSAI.unregisterExtension, "function");

    globalThis.TiTSAI.registerExtension({
      id: "ext-low",
      name: "Low Priority",
      priority: 200,
      getExtraLocations: () => [{ id: "loc2", name: "Dock B" }],
      getCharacterMetadata: (charId) =>
        charId === "anno"
          ? { role: "Quartermaster", assignment: "Bay 2", sharedKey: "from-low" }
          : null,
    });

    globalThis.TiTSAI.registerExtension({
      id: "ext-high",
      name: "High Priority",
      priority: 10,
      getExtraLocations: () => [{ id: "loc1", name: "Command Deck" }],
      getCharacterMetadata: (charId) =>
        charId === "anno"
          ? { settlementStatus: "Officer", sharedKey: "from-high" }
          : null,
    });

    const list = ExtensionRegistry.listExtensions();
    assert.deepEqual(
      list.map((e) => e.id),
      ["ext-high", "ext-low"]
    );

    const locs = ExtensionRegistry.getExtraLocations({});
    assert.deepEqual(
      locs.map((l) => l.id),
      ["loc1", "loc2"]
    );

    const meta = ExtensionRegistry.getCharacterMetadata("anno");
    assert.equal(meta.sharedKey, "from-high");
    assert.equal(meta.settlementStatus, "Officer");
    assert.equal(meta.assignment, "Bay 2");

    assert.equal(globalThis.TiTSAI.unregisterExtension("ext-high"), true);
    assert.equal(ExtensionRegistry.count(), 1);
    assert.equal(ExtensionRegistry.getCharacterMetadata("anno").sharedKey, "from-low");
  });

  it("isolates errors from faulty extension providers and supports crew/turn/lock hooks", () => {
    const events = [];
    ExtensionRegistry.registerExtension({
      id: "broken-ext",
      priority: 5,
      getExtraLocations: () => {
        throw new Error("boom locations");
      },
      getCharacterMetadata: () => {
        throw new Error("boom meta");
      },
      onLockAttemptFailed: () => {
        throw new Error("boom lock");
      },
      onTurnApplied: () => {
        throw new Error("boom turn");
      },
      canChangeCrewOutfit: () => {
        throw new Error("boom outfit");
      },
    });

    ExtensionRegistry.registerExtension({
      id: "healthy-ext",
      priority: 50,
      getExtraContextBlocks: (ctx) => [{ title: "Settlement", content: "Alert at " + ctx.location }],
      onLockAttemptFailed: (ev) => events.push({ kind: "lock", ev }),
      onTurnApplied: (d) => events.push({ kind: "turn", d }),
      canChangeCrewOutfit: (req) =>
        req.toOutfit && req.toOutfit.tags && req.toOutfit.tags.includes("slave")
          ? { allowed: false, reason: "Settlement dress code forbids slave gear." }
          : { allowed: true },
    });

    assert.deepEqual(ExtensionRegistry.getExtraLocations({}), []);
    assert.equal(ExtensionRegistry.getExtraContextBlocks({ location: "Tavros" }).length, 1);
    assert.equal(ExtensionRegistry.getCharacterMetadata("anno"), null);
    assert.equal(ExtensionRegistry.onLockAttemptFailed({ method: "hack" }), 1);
    assert.equal(ExtensionRegistry.onTurnApplied({ turnId: "t99" }), 1);
    assert.equal(events.length, 2);

    const denied = ExtensionRegistry.canChangeCrewOutfit({
      charId: "anno",
      toOutfit: { tags: ["slave"] },
    });
    assert.equal(denied.allowed, false);
    assert.equal(denied.providerId, "healthy-ext");

    const allowed = ExtensionRegistry.canChangeCrewOutfit({
      charId: "anno",
      toOutfit: { tags: ["casual"] },
    });
    assert.equal(allowed.allowed, true);
    assert.ok(ExtensionRegistry.getRecentErrors().length >= 4);
  });
});

describe("ConditionEval (declarative, zero eval)", () => {
  it("contains zero eval() or Function() constructor calls", () => {
    const src = fs.readFileSync(
      path.join(__dirname, "../src/core/condition-eval.js"),
      "utf8"
    );
    assert.equal(/\beval\s*\(/.test(src), false);
    assert.equal(/\bnew\s+Function\b/.test(src), false);
    assert.equal(/\bFunction\s*\(/.test(src), false);
  });

  it("evaluates boolean combinators all, any, not, and flag comparison operators", () => {
    const ctx = {
      flags: {
        ANNO_CREWMEMBER: 1,
        TRUST_LEVEL: 5,
        SHIP_NAME: "Stormwind",
        MET_SAENDRA: true,
      },
    };

    assert.equal(ConditionEval.evaluateWhen({ flag: "MET_SAENDRA" }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ flag: "MISSING_FLAG" }, ctx), false);
    assert.equal(ConditionEval.evaluateWhen({ flagEq: { ANNO_CREWMEMBER: 1 } }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ flagEq: ["SHIP_NAME", "Stormwind"] }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ flagGt: { TRUST_LEVEL: 4 } }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ flagGt: { TRUST_LEVEL: 5 } }, ctx), false);
    assert.equal(ConditionEval.evaluateWhen({ flagGte: ["TRUST_LEVEL", 5] }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ flagLt: { TRUST_LEVEL: 6 } }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ flagLt: { UNSET_NUM: 1 } }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ flagLte: { TRUST_LEVEL: 5 } }, ctx), true);

    assert.equal(
      ConditionEval.evaluateWhen(
        {
          all: [
            { flagEq: { ANNO_CREWMEMBER: 1 } },
            { any: [{ flagGt: { TRUST_LEVEL: 10 } }, { flagGte: { TRUST_LEVEL: 5 } }] },
            { not: { flag: "BETRAYED_ANNO" } },
          ],
        },
        ctx
      ),
      true
    );

    assert.equal(
      ConditionEval.evaluateWhen(
        { not: { flagEq: { ANNO_CREWMEMBER: 1 } } },
        ctx
      ),
      false
    );
  });

  it("evaluates isRecruited, isCrew, location, planet, pcRace, hasTrait, hasItem, questStatus, relationGte, relationLte", () => {
    const ctx = {
      recruitedIds: ["anno", "saendra"],
      crewIds: ["anno"],
      location: "Merchant Deck",
      planet: "Tavros Station",
      pcRace: "Ausar",
      traits: [{ id: "t1", name: "Sharp Shooter" }],
      items: [{ id: "master_key", name: "Master Key" }],
      quests: [
        { id: "q_smuggle", status: "completed", state: 3 },
        { id: "q_bounty", status: "active", state: 1 },
      ],
      relations: {
        anno: { impression: 45, credibility: 20, deference: -10 },
      },
    };

    assert.equal(ConditionEval.evaluateWhen({ isRecruited: true }, ctx, "saendra"), true);
    assert.equal(ConditionEval.evaluateWhen({ isCrew: true }, ctx, "saendra"), false);
    assert.equal(ConditionEval.evaluateWhen({ isCrew: true }, ctx, "anno"), true);
    assert.equal(ConditionEval.evaluateWhen({ isCrew: false }, ctx, "saendra"), true);

    assert.equal(ConditionEval.evaluateWhen({ location: "merchant deck" }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ location: ["Dock", "Merchant Deck"] }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ planet: "Tavros Station" }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ planet: "Mhen'ga" }, ctx), false);
    assert.equal(ConditionEval.evaluateWhen({ pcRace: "ausar" }, ctx), true);

    assert.equal(ConditionEval.evaluateWhen({ hasTrait: "Sharp Shooter" }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ hasTrait: "Unknown Trait" }, ctx), false);
    assert.equal(ConditionEval.evaluateWhen({ hasItem: "master_key" }, ctx), true);
    assert.equal(ConditionEval.evaluateWhen({ hasItem: "Plasma Sword" }, ctx), false);

    assert.equal(
      ConditionEval.evaluateWhen({ questStatus: { id: "q_smuggle", status: "completed" } }, ctx),
      true
    );
    assert.equal(
      ConditionEval.evaluateWhen({ questStatus: ["q_bounty", "active"] }, ctx),
      true
    );
    assert.equal(
      ConditionEval.evaluateWhen({ questStatus: { q_missing: "locked" } }, ctx),
      true
    );
    assert.equal(
      ConditionEval.evaluateWhen({ questStatus: { q_bounty: "completed" } }, ctx),
      false
    );

    assert.equal(
      ConditionEval.evaluateWhen({ relationGte: { impression: 40, credibility: 20 } }, ctx, "anno"),
      true
    );
    assert.equal(
      ConditionEval.evaluateWhen({ relationGte: ["impression", 50] }, ctx, "anno"),
      false
    );
    assert.equal(
      ConditionEval.evaluateWhen({ relationLte: { metric: "deference", value: 0 } }, ctx, "anno"),
      true
    );
    assert.equal(
      ConditionEval.evaluateWhen({ relationLte: { metric: "credibility", value: 10 } }, ctx, "anno"),
      false
    );
  });
});

describe("ProfileCompiler (priority order, spoilers, Dynamic Profile)", () => {
  beforeEach(() => {
    ExtensionRegistry.clear();
  });

  afterEach(() => {
    ExtensionRegistry.clear();
  });

  const sampleProfile = {
    charId: "anno",
    base: {
      displayName: "Anno",
      race: "ausar",
      pronouns: "she/her",
      role: "Tech Merchant (Vanilla)",
      appearanceSummary: ["White-furred ausar with blue eyes."],
      personality: ["Cheerful and sharp-witted."],
      background: ["Runs a tech stall on Tavros Station."],
      speechStyle: { tone: "upbeat", tics: [], guidelines: [], sampleLines: [] },
      valuesAndLikes: { likes: ["gadgets"], dislikes: ["thieves"] },
    },
    formOverrides: [
      {
        id: "crew_role",
        when: { isCrew: true },
        patch: { role: "Ship Engineer & Crew" },
      },
    ],
    milestones: [
      {
        id: "tavros_secret",
        section: "secret",
        when: { flagGte: { ANNO_SECRET: 1 } },
        content: ["SPOILER_SECRET: Anno's hidden past on Uveto."],
      },
      {
        id: "mood_slot_1",
        slot: "mood",
        priority: 1,
        section: "relationship",
        when: { always: true },
        content: ["Professional acquaintance."],
      },
      {
        id: "mood_slot_2",
        slot: "mood",
        priority: 10,
        section: "relationship",
        when: { isCrew: true },
        content: ["Trusted shipmate."],
      },
    ],
    relationships: {
      saendra: [
        { when: { isCrew: true }, summary: "Friendly banter with Saendra." },
        { when: { flag: "RIVALRY" }, summary: "SPOILER_RIVALRY" },
      ],
    },
  };

  it("suppresses unfulfilled conditional blocks and relationships (zero spoilers)", () => {
    const compiled = ProfileCompiler.compileProfile(sampleProfile, {
      flags: {},
      crewIds: [],
    });

    assert.equal(compiled.text.includes("SPOILER_SECRET"), false);
    assert.equal(compiled.text.includes("Ship Engineer & Crew"), false);
    assert.equal(compiled.text.includes("Trusted shipmate."), false);
    assert.equal(compiled.text.includes("Professional acquaintance."), true);
    assert.equal(compiled.text.includes("SPOILER_RIVALRY"), false);
    assert.equal(compiled.text.includes("Friendly banter with Saendra."), false);
  });

  it("includes matching conditional blocks and enforces slot priority + presentIds filtering", () => {
    const compiled = ProfileCompiler.compileProfile(
      sampleProfile,
      {
        flags: { ANNO_SECRET: 1 },
        crewIds: ["anno"],
      },
      { presentIds: ["saendra"] }
    );

    assert.equal(compiled.text.includes("SPOILER_SECRET: Anno's hidden past on Uveto."), true);
    assert.equal(compiled.text.includes("Ship Engineer & Crew"), true);
    assert.equal(compiled.text.includes("Trusted shipmate."), true);
    assert.equal(compiled.text.includes("Professional acquaintance."), false);
    assert.equal(compiled.text.includes("Friendly banter with Saendra."), true);
    assert.equal(compiled.text.includes("SPOILER_RIVALRY"), false);
  });

  it("applies exact priority order: Dynamic Profile > User Override > Conditional Vanilla > Extension Metadata", () => {
    ExtensionRegistry.registerExtension({
      id: "settlement-mod",
      priority: 10,
      getCharacterMetadata: (charId) =>
        charId === "anno"
          ? {
              role: "Extension Role (Lowest)",
              personality: ["Extension Personality"],
              settlementStatus: "Assigned to Workshop",
            }
          : null,
    });

    const userOverride = {
      role: "User Custom Role",
      personality: ["User Override Personality"],
      notes: ["Player customized sheet note."],
    };

    const dynamicProfile = {
      role: "Dynamic Acting Captain",
      impression: 72,
      credibility: 65,
      deference: 15,
      dynamicNotes: ["Still annoyed about the failed lock hack."],
      alertQueue: [
        {
          method: "hack",
          actorCharId: "PC",
          itemName: "Collar MK-II",
          reason: "Invalid bypass signature",
        },
      ],
    };

    const compiled = ProfileCompiler.compileProfile(
      sampleProfile,
      { flags: {}, crewIds: [] },
      { userOverride, dynamicProfile }
    );

    // Dynamic Profile wins over User Override, which wins over Vanilla, which wins over Extension
    assert.equal(compiled.text.includes("Role: Dynamic Acting Captain"), true);
    assert.equal(compiled.text.includes("User Custom Role"), false);
    assert.equal(compiled.text.includes("Tech Merchant (Vanilla)"), false);
    assert.equal(compiled.text.includes("Extension Role (Lowest)"), false);

    // User Override wins over Vanilla & Extension for personality (since Dynamic didn't override personality)
    assert.equal(compiled.text.includes("User Override Personality"), true);
    assert.equal(compiled.text.includes("Cheerful and sharp-witted."), false);
    assert.equal(compiled.text.includes("Extension Personality"), false);

    // Non-overlapping Vanilla & Extension supplemental info still preserved
    assert.equal(compiled.text.includes("White-furred ausar with blue eyes."), true);
    assert.equal(compiled.text.includes("Settlement Status: Assigned to Workshop"), true);

    // 3 relation metrics + dynamicNotes + alertQueue included
    assert.equal(compiled.text.includes("Impression 72, Credibility 65, Deference 15"), true);
    assert.equal(compiled.text.includes("Still annoyed about the failed lock hack."), true);
    assert.equal(compiled.text.includes("[HACK ALERT] PC attempted to unlock Collar MK-II"), true);
    assert.equal(compiled.alertCount, 1);
    assert.deepEqual(compiled.metrics, { impression: 72, credibility: 65, deference: 15 });
  });

  it("compiles v1.1 base.goals and base.combatBehavior and merges overrides cleanly", () => {
    const v11Profile = {
      charId: "hyraxi_test",
      base: {
        displayName: "Hyraxi Test",
        race: "Hyraxi",
        goals: ["Raid desert trains for loot."],
        combatBehavior: ["Opens with a flashy draining pistol shot."],
      },
      formOverrides: [
        {
          id: "enraged",
          when: { flagEq: { ENRAGED: 1 } },
          patch: {
            combatBehavior: ["Charges recklessly with a glowing pink curved blade."],
          },
        },
      ],
    };

    const baseOut = ProfileCompiler.compileProfile(v11Profile, {});
    assert.ok(baseOut.text.includes("Goals & Motivations:\n- Raid desert trains for loot."));
    assert.ok(baseOut.text.includes("Combat & Scene Behavior:\n- Opens with a flashy draining pistol shot."));

    const formOut = ProfileCompiler.compileProfile(v11Profile, { flags: { ENRAGED: 1 } });
    assert.ok(formOut.text.includes("Charges recklessly with a glowing pink curved blade."));
    assert.equal(formOut.text.includes("Opens with a flashy draining pistol shot."), false);
  });
});
