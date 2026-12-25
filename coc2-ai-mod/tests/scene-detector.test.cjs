"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { SceneDetector } = require("../src/adapter/scene-detector.js");
const { UIAdapter } = require("../src/adapter/ui-adapter.js");

const SAMPLE_PROFILES = {
  evergreen: { charId: "evergreen", base: { displayName: "Evergreen" }, aliases: ["Evergreen"] },
  brint: { charId: "brint", base: { displayName: "Brint" }, linkedIds: ["brienne"], aliases: ["Brint", "Brienne"] },
  cait: { charId: "cait", base: { displayName: "Cait" }, aliases: ["Cait"] },
  vacia: { charId: "vacia", base: { displayName: "Vacia" }, enemyClasses: ["VaciaEnemy"], combatAliases: ["Vacia"] },
};

test("UIAdapter does NOT treat empty string textInputDefault as a blocking modal", () => {
  const mockWin = {
    ui: {
      state: {
        preText: "Hello",
        textInputDefault: "", // CoC2 default when no input is shown!
        showInventory: false,
        canOptions: true,
      },
      render: () => {},
    },
    document: { getElementById: () => null, querySelector: () => null },
  };
  const adapter = new UIAdapter(mockWin);
  assert.equal(adapter.isBlockingOverlayOpen(), false);
});

test("SceneDetector Scenario 1: Town 1:1 NPC via rightHeader, bust image, or button callback", () => {
  // 1a. Via bust image when rightHeader is empty
  const winBust = {
    ui: { state: { rightHeader: "", image: ["evergreen_happy"], canOptions: false, buttons: [] } },
    CHARS: {},
  };
  const detBust = new SceneDetector(winBust, () => SAMPLE_PROFILES);
  const s1 = detBust.detectCurrentSpeakers();
  assert.equal(s1.length, 1);
  assert.equal(s1[0].charId, "evergreen");
  assert.equal(s1[0].matchedBy, "bust");

  // 1b. Via 1:1 button callback name when both rightHeader and image are empty
  function evergreenTalk() {}
  const winBtn = {
    ui: {
      state: {
        rightHeader: "",
        image: [],
        canOptions: false,
        buttons: [{ title: "Talk", disable: false, func: evergreenTalk }],
      },
    },
    CHARS: {},
  };
  const detBtn = new SceneDetector(winBtn, () => SAMPLE_PROFILES);
  const s2 = detBtn.detectCurrentSpeakers();
  assert.equal(s2.length, 1);
  assert.equal(s2[0].charId, "evergreen");
});

test("SceneDetector Scenario 2: Post-victory choice screen AFTER cleanupCombat()", () => {
  class VaciaEnemy {
    constructor() {
      this.name = "Vacia";
    }
    isSummon() {
      return false;
    }
  }
  class MockCombatManager {
    constructor() {
      this.inCombat = true;
      this._enemies = [new VaciaEnemy()];
    }
    getEnemyParty() {
      return this._enemies;
    }
    handleFightFinished() {}
    cleanupCombat() {
      this.inCombat = false;
      this._enemies = [];
    }
  }

  const win = {
    currentLocation: "WILD_01",
    CombatManager: new MockCombatManager(),
    ui: { state: { rightHeader: "", image: [], canOptions: false, buttons: [] }, render: () => {} },
    document: { getElementById: () => null, querySelector: () => null },
  };

  const det = new SceneDetector(win, () => SAMPLE_PROFILES);
  const adapter = new UIAdapter(win);
  det.installCombatHook();

  // Fight finishes -> Victory button screen (inCombat still true)
  win.CombatManager.handleFightFinished(false);
  assert.equal(det.getAvailability(adapter).allowed, true);
  assert.equal(det.detectCurrentSpeakers()[0].charId, "vacia");

  // User clicks Victory -> CoC2 calls cleanupCombat(), then shows post-victory choice menu (canOptions still false)
  win.CombatManager.cleanupCombat();
  assert.equal(det.getAvailability(adapter).allowed, true);
  assert.equal(det.detectCurrentSpeakers()[0].charId, "vacia");

  // User clicks Leave -> returns to mainGameMenu (canOptions = true) -> post-combat clears
  win.ui.state.canOptions = true;
  assert.equal(det.isInPostCombatScene(), false);
});

test("SceneDetector Scenario 3: Wilderness exploration auto-detects active party companions", () => {
  const pc = { name: "Hero" };
  const cait = { name: "Cait" };
  const brint = { name: "Brint" };
  const win = {
    pc,
    PlayerParty: { members: [pc, cait, brint] },
    ui: { state: { rightHeader: "", image: [], canOptions: true, buttons: [] }, render: () => {} },
    CHARS: { pc, cait, brint },
  };
  const det = new SceneDetector(win, () => SAMPLE_PROFILES);
  const speakers = det.detectCurrentSpeakers();
  assert.deepEqual(
    speakers.map((s) => s.charId),
    ["cait", "brint"]
  );
});
