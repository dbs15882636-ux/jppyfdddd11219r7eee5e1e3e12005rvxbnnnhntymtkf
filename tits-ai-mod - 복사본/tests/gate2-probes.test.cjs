"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const Module = require("node:module");

const REPO = path.resolve(__dirname, "..");

const risupCodec = require(path.join(REPO, "src/main/risup-codec.cjs"));
const { SnapshotStore } = require(path.join(REPO, "src/main/snapshot-store.cjs"));
const WardrobeStore = require(path.join(REPO, "src/core/wardrobe-store.js"));
const WorldLedger = require(path.join(REPO, "src/core/world-ledger.js"));
const SessionController = require(path.join(REPO, "src/core/session-controller.js"));
const ExtensionRegistry = require(path.join(REPO, "src/core/extension-registry.js"));
const ProfileCompiler = require(path.join(REPO, "src/core/profile-compiler.js"));
const ConditionEval = require(path.join(REPO, "src/core/condition-eval.js"));
const StateReader = require(path.join(REPO, "src/adapter/state-reader.js"));
const WardrobeWatcher = require(path.join(REPO, "src/adapter/wardrobe-watcher.js"));
const SaveHook = require(path.join(REPO, "src/adapter/save-hook.js"));

describe("Gate 2 Probe 1: .risup / .risupreset Codec Boundary Probes", () => {
  it("rejects corrupted, empty, non-object, and truncated zlib/.risup buffers", () => {
    const badInputs = [
      Buffer.alloc(0),
      Buffer.from([0x78]),
      Buffer.from([0x78, 0x9c]),
      Buffer.from([0x00, 0x01]),
      crypto.randomBytes(64),
      crypto.randomBytes(256),
      Buffer.from("not-a-valid-risup", "utf8"),
    ];
    for (const bad of badInputs) {
      assert.throws(() => risupCodec.decodeRisupBuffer(bad));
    }
    assert.throws(() => risupCodec.decodeRisupBuffer(null), TypeError);
    assert.throws(() => risupCodec.decodeRisupBuffer("string"), TypeError);

    const samplePreset = {
      name: "Truncate Probe",
      promptTemplate: [{ type: "plain", role: "system", text: "Hello {{char}}" }],
    };

    const resetBuf = risupCodec.encodeRisupBuffer(samplePreset, { rawZlib: true });
    assert.equal(resetBuf[0], 0x78);
    assert.equal(risupCodec.isZlibMagic(resetBuf), true);
    for (let cut = 2; cut < resetBuf.length; cut += Math.max(1, Math.floor(resetBuf.length / 6))) {
      assert.throws(() => risupCodec.decodeRisupBuffer(resetBuf.subarray(0, cut)));
    }
    assert.throws(() => risupCodec.decodeRisupBuffer(resetBuf.subarray(0, resetBuf.length - 1)));

    const risupBuf = risupCodec.encodeRisupBuffer(samplePreset, { rawZlib: false });
    assert.notEqual(risupBuf[0], 0x78);
    assert.equal(risupCodec.isZlibMagic(risupBuf), false);
    for (let cut = 2; cut < risupBuf.length; cut += Math.max(1, Math.floor(risupBuf.length / 6))) {
      assert.throws(() => risupCodec.decodeRisupBuffer(risupBuf.subarray(0, cut)));
    }
    assert.throws(() => risupCodec.decodeRisupBuffer(risupBuf.subarray(0, risupBuf.length - 1)));

    const nonObjBuf = risupCodec.encodeRPack(zlib.deflateSync(risupCodec.encodeMsgpack([1, 2, 3])));
    assert.throws(() => risupCodec.decodeRisupBuffer(nonObjBuf));

    const missingPayload = risupCodec.encodeRPack(
      zlib.deflateSync(risupCodec.encodeMsgpack({ presetVersion: 2, type: "preset" }))
    );
    assert.throws(() => risupCodec.decodeRisupBuffer(missingPayload));
  });

  it("supports presetVersion: 0 `pres`, 0x78 .risupreset vs RPack .risup, and empty/unicode/large nested round-trip", () => {
    const bigStr = "한글テスト🚀𐐷".repeat(5000); // > 65535 bytes -> str32
    const bigBin = crypto.randomBytes(70000); // > 65535 bytes -> bin32
    const sample = {
      name: "V0 & Unicode",
      promptTemplate: [
        { type: "plain", type2: "main", role: "system", text: bigStr },
        { type: "chatML", text: "<|im_start|>user\nTest 𐐷<|im_end|>" },
        { type: "memory", innerFormat: "{{slot}}", role2: "system" },
        { type: "authornote", defaultText: "", role2: "system" },
        { type: "chat", rangeStart: -5, rangeEnd: "end" },
        { type: "cache", name: "c", depth: 1, role: "all" },
      ],
      promptSettings: {
        assistantPrefill: "응답: ",
        postEndInnerFormat: "\n[End]",
        sendChatAsSystem: true,
        sendName: false,
        nested: { emptyArr: [], emptyObj: {}, zero: 0, neg: -2147483649, maxSafe: Number.MAX_SAFE_INTEGER },
      },
      extraBin: bigBin,
    };

    const emptyRound = risupCodec.decodeRisupBuffer(risupCodec.encodeRisupBuffer({}));
    assert.deepEqual(emptyRound, {});

    const v0Buf = risupCodec.encodeRisupBuffer(sample, { presetVersion: 0 });
    const v0Outer = risupCodec.decodeMsgpack(zlib.inflateSync(risupCodec.decodeRPack(v0Buf)));
    assert.equal(v0Outer.presetVersion, 0);
    assert.equal(v0Outer.type, "preset");
    assert.ok(Buffer.isBuffer(v0Outer.pres));
    assert.equal(v0Outer.preset, undefined);

    const v0Decoded = risupCodec.decodeRisupBuffer(v0Buf);
    assert.equal(v0Decoded.promptTemplate[0].text, bigStr);
    assert.deepEqual(v0Decoded.promptSettings, sample.promptSettings);
    assert.deepEqual(Buffer.from(v0Decoded.extraBin), bigBin);

    const v0ResetBuf = risupCodec.encodeRisupBuffer(sample, { presetVersion: 0, rawZlib: true });
    assert.equal(v0ResetBuf[0], 0x78);
    assert.equal(risupCodec.decodeRisupBuffer(v0ResetBuf).name, "V0 & Unicode");
  });

  it("REGRESSION: strips sensitive keys (apiKey, token, password, Authorization) even when nested deeper than 24 levels", () => {
    let deep = {
      apiKey: "LEAKED_DEEP_API_KEY",
      token: "LEAKED_DEEP_TOKEN",
      password: "LEAKED_DEEP_PASSWORD",
      headers: { Authorization: "Bearer LEAKED", "X-Safe": "keep" },
      keep: "ok",
    };
    for (let i = 0; i < 28; i++) {
      deep = { child: deep };
    }
    const sanitized = risupCodec.sanitizePresetForExport({ name: "DeepNest", deep });
    let cur = sanitized.deep;
    for (let i = 0; i < 28; i++) cur = cur.child;

    assert.equal(cur.apiKey, undefined);
    assert.equal(cur.token, undefined);
    assert.equal(cur.password, undefined);
    assert.equal(cur.headers.Authorization, undefined);
    assert.equal(cur.headers["X-Safe"], "keep");
    assert.equal(cur.keep, "ok");
  });
});

describe("Gate 2 Probe 2: Node v16.13.0 Compatibility Static & Runtime Probe", () => {
  it("contains zero Node >=17-only APIs in src/main/*.cjs and src/preload/*.cjs and runs with them removed", async () => {
    const targetFiles = [
      ...fs.readdirSync(path.join(REPO, "src/main")).filter((f) => f.endsWith(".cjs")).map((f) => path.join(REPO, "src/main", f)),
      ...fs.readdirSync(path.join(REPO, "src/preload")).filter((f) => f.endsWith(".cjs")).map((f) => path.join(REPO, "src/preload", f)),
    ];

    const bannedPatterns = [
      { name: "global fetch", rx: /\bfetch\s*\(/g },
      { name: "structuredClone", rx: /\bstructuredClone\b/g },
      { name: "Object.hasOwn", rx: /\bObject\.hasOwn\b/g },
      { name: "String.prototype.replaceAll", rx: /\.replaceAll\s*\(/g },
      { name: "Array.prototype.findLast", rx: /\.findLast(?:Index)?\s*\(/g },
      { name: "node:test", rx: /["']node:test["']/g },
      { name: "AbortSignal.timeout", rx: /\bAbortSignal\.timeout\b/g },
      { name: "toSorted/toReversed/toSpliced", rx: /\.(?:toSorted|toReversed|toSpliced)\s*\(/g },
      { name: "Object.groupBy/Map.groupBy", rx: /\b(?:Object|Map)\.groupBy\b/g },
    ];

    for (const filePath of targetFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      for (const pat of bannedPatterns) {
        pat.rx.lastIndex = 0;
        assert.equal(pat.rx.test(content), false, `Found ${pat.name} in ${path.relative(REPO, filePath)}`);
      }
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tits-node16-probe-"));
    const saved = {
      fetch: globalThis.fetch,
      structuredClone: globalThis.structuredClone,
      hasOwn: Object.hasOwn,
      findLast: Array.prototype.findLast,
      findLastIndex: Array.prototype.findLastIndex,
      replaceAll: String.prototype.replaceAll,
    };

    try {
      delete globalThis.fetch;
      delete globalThis.structuredClone;
      delete Object.hasOwn;
      delete Array.prototype.findLast;
      delete Array.prototype.findLastIndex;
      delete String.prototype.replaceAll;

      for (const k of Object.keys(require.cache)) {
        if (k.startsWith(path.join(REPO, "src"))) delete require.cache[k];
      }

      const cred = require(path.join(REPO, "src/main/credentials.cjs"));
      const llm = require(path.join(REPO, "src/main/llm-client.cjs"));
      const codec = require(path.join(REPO, "src/main/risup-codec.cjs"));
      const snapMod = require(path.join(REPO, "src/main/snapshot-store.cjs"));
      const idxMod = require(path.join(REPO, "src/main/index.cjs"));

      const cs = new cred.CredentialStore(path.join(tempDir, "cred.json"), {
        dpapi: { isEncryptionAvailable: () => false },
      });
      cs.setToken("main", "tok_test", { sessionOnly: true });
      assert.equal(cs.getToken("main"), "tok_test");

      const ss = new snapMod.SnapshotStore(tempDir);
      ss.saveSnapshot({ fingerprint: "fp1", slotKey: "manual_1", state: { ok: true } });
      assert.equal(ss.loadSnapshot({ fingerprint: "fp1", slotKey: "manual_1" }).state.ok, true);

      const enc = codec.encodeRisupBuffer({ name: "Node16", promptTemplate: [] });
      assert.equal(codec.decodeRisupBuffer(enc).name, "Node16");
      assert.equal(typeof llm.createCancelToken().abort, "function");

      const handlers = {};
      idxMod.registerHandlers(
        { getPath: () => tempDir },
        { handle: (ch, fn) => { handlers[ch] = fn; } },
        { showOpenDialog: async () => ({ canceled: true }), showSaveDialog: async () => ({ canceled: true }) },
        { openExternal: async () => {}, openPath: async () => {} }
      );
      const cfg = await handlers["titsai:getConfig"]();
      assert.ok(cfg.settings);

      const origLoad = Module._load;
      const exposed = {};
      Module._load = function (request) {
        if (request === "electron") {
          return {
            contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
            ipcRenderer: { invoke: async (ch, arg) => ({ ch, arg }) },
          };
        }
        return origLoad.apply(this, arguments);
      };
      try {
        require(path.join(REPO, "src/preload/bridge.cjs"));
        assert.equal(exposed.titsAI.version, "1.0.0");
      } finally {
        Module._load = origLoad;
      }
    } finally {
      if (saved.fetch !== undefined) globalThis.fetch = saved.fetch;
      if (saved.structuredClone !== undefined) globalThis.structuredClone = saved.structuredClone;
      if (saved.hasOwn !== undefined) Object.hasOwn = saved.hasOwn;
      if (saved.findLast !== undefined) Array.prototype.findLast = saved.findLast;
      if (saved.findLastIndex !== undefined) Array.prototype.findLastIndex = saved.findLastIndex;
      if (saved.replaceAll !== undefined) String.prototype.replaceAll = saved.replaceAll;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("Gate 2 Probe 3: Group HypaV3 + turnDeltaSnapshot Multi-Step Rollback Probe", () => {
  it("rolls back alert_clear, outfit_lock, relation_delta, trait_add, quest_add on deleteTurn and regenerateTurn while keeping [syri, anno, penny] synced and naleen untouched", async () => {
    let callStep = 0;
    const ctrl = SessionController.createSessionController({
      completeChat: async () => {
        callStep += 1;
        if (callStep <= 2) {
          return (
            "Group banter unfolds.\n<tits_delta>" +
            JSON.stringify({
              ops: [
                { op: "alert_clear", charId: "syri", alertId: "alert_syri_1" },
                { op: "outfit_lock", ownerId: "pc", slot: "armor", lockedBy: "anno", dc: 16 },
                { op: "relation_delta", charId: "penny", impression: 20, credibility: 15, deference: -5, note: "Helped Penny." },
                { op: "trait_add", id: "tr_group_bond", name: "Squad Bond", visibility: "mark", visibleTo: ["syri", "anno", "penny"] },
                { op: "quest_add", id: "q_group_1", title: "Calibrate Thrusters", giverCharId: "anno" },
              ],
            }) +
            "</tits_delta>"
          );
        }
        return 'Regenerated calm response.\n<tits_delta>{"ops":[{"op":"relation_delta","charId":"syri","impression":5}]}</tits_delta>';
      },
    });

    ctrl.wardrobe.equipItem("pc", { id: "flight_suit", name: "Flight Suit", slot: "armor", tags: ["cover:body"] });
    ctrl.ledger.setRelation("syri", { impression: 10, credibility: 20, deference: 5 });
    ctrl.ledger.enqueueAlert("syri", { id: "alert_syri_1", message: "Tamper detected earlier" });
    ctrl.ledger.enqueueAlert("syri", { id: "alert_syri_2", message: "Second alert stays" });
    ctrl.ledger.setRelation("penny", { impression: 0, credibility: 0, deference: 0 });
    ctrl.hypaV3.recordTurn({
      turnId: "naleen_old",
      role: "assistant",
      name: "Naleen",
      content: "Jungle hiss.",
      participants: ["naleen"],
      timestamp: 500,
    });
    ctrl.ledger.setRelation("naleen", { impression: -10, credibility: 5, deference: 0 });

    const preWardrobeSnap = ctrl.wardrobe.serialize();
    const preLedgerSnap = ctrl.ledger.serialize();
    const preNaleenHypa = ctrl.hypaV3.getCharacterData("naleen");

    const t1 = await ctrl.sendTurn("Let's fix the thrusters together.", {
      participants: ["syri", "anno", "penny"],
      nowTimestamp: 1000,
    });
    assert.equal(t1.deltaResult.applied.length, 5);
    assert.equal(ctrl.wardrobe.isSlotLocked("pc", "armor"), true);
    assert.equal(ctrl.ledger.getDynamicProfile("syri").alertQueue.length, 1);

    const delRes = ctrl.deleteTurn(t1.turnId);
    assert.deepEqual(delRes.deletedFromCharIds.sort(), ["anno", "penny", "syri"]);
    assert.deepEqual(ctrl.wardrobe.serialize(), preWardrobeSnap);
    assert.deepEqual(ctrl.ledger.getDynamicProfile("syri").alertQueue, preLedgerSnap.dynamicProfiles.syri.alertQueue);
    assert.deepEqual(ctrl.ledger.getDynamicProfile("penny"), preLedgerSnap.dynamicProfiles.penny);
    assert.equal(ctrl.ledger.listTraits().length, 0);
    assert.equal(ctrl.ledger.listQuests().length, 0);
    assert.deepEqual(ctrl.hypaV3.getCharacterData("naleen"), preNaleenHypa);

    const t2 = await ctrl.sendTurn("Try again carefully.", {
      participants: ["syri", "anno", "penny"],
      nowTimestamp: 2000,
    });
    assert.equal(t2.deltaResult.applied.length, 5);

    const regen = await ctrl.regenerateTurn(t2.turnId, { nowTimestamp: 2010 });
    assert.equal(regen.ok, true);
    assert.deepEqual(regen.participants.sort(), ["anno", "penny", "syri"]);
    assert.deepEqual(ctrl.wardrobe.serialize(), preWardrobeSnap);
    assert.deepEqual(ctrl.ledger.getDynamicProfile("syri").alertQueue, preLedgerSnap.dynamicProfiles.syri.alertQueue);
    assert.deepEqual(ctrl.ledger.getDynamicProfile("penny"), preLedgerSnap.dynamicProfiles.penny);
    assert.equal(ctrl.ledger.listTraits().length, 0);
    assert.equal(ctrl.ledger.listQuests().length, 0);
    assert.equal(ctrl.ledger.getDynamicProfile("syri").impression, 15);
    const tailTurns = ["syri", "anno", "penny"].map((c) => ctrl.hypaV3.getCharacterData(c).chatLog.slice(-1)[0]);
    assert.equal(tailTurns[0].turnId, regen.turnId);
    assert.equal(tailTurns[1].turnId, regen.turnId);
    assert.equal(tailTurns[2].turnId, regen.turnId);
    assert.deepEqual(ctrl.hypaV3.getCharacterData("naleen"), preNaleenHypa);
    assert.deepEqual(ctrl.ledger.getDynamicProfile("naleen"), preLedgerSnap.dynamicProfiles.naleen);
  });
});

describe("Gate 2 Probe 4: Unlock / Lockpick Stealth, Re-Lock Guard & Slot Collision Probe", () => {
  beforeEach(() => ExtensionRegistry.clear());
  afterEach(() => ExtensionRegistry.clear());

  it("enforces lockpick stealth/cooldown, hack/force alerts+hooks, ITEM_FLAG_NO_REMOVE re-lock guard, and Return->Slot2 non-collision", () => {
    const hookEvents = [];
    ExtensionRegistry.registerExtension({
      id: "probe4-ext",
      onLockAttemptFailed: (ev) => hookEvents.push(ev),
    });

    const store = WardrobeStore.createWardrobeStore();
    const ledger = WorldLedger.createWorldLedger();
    const GLOBAL = { ITEM_FLAG_NO_REMOVE: 32, ITEM_FLAG_EXPOSE_CHEST: 64 };

    function makeVanillaItem(name, cls, flags, version) {
      const fSet = new Set(flags || []);
      return {
        shortName: name,
        longName: name,
        vanillaClassName: cls,
        version: version || 1,
        hasFlag: (f) => fSet.has(f),
        getClassName: () => cls,
      };
    }

    const pc = {
      short: "Steele",
      inventory: {
        armor: makeVanillaItem("Slave Harness", "SlaveHarness", [32, 64], 1),
        storage: [],
      },
    };
    class ProbeGameState {
      constructor() {
        this.gameInstanceInfo = { name: "Steele" };
        this.days = 1;
        this.hours = 10;
        this.minutes = 0;
        this.currentLocation = "Brig";
        this.shipLocation = "Dock";
        this.characters = { PC: pc };
        this.flags = { A: 1 };
      }
      getSaveObject() { return {}; }
    }
    class ProbeGame {
      constructor() { this.gamestate = new ProbeGameState(); }
      loadGame() {}
      newGame() {}
    }
    class ProbeUI {
      constructor() { this.state = { showAutosaveSlots: false }; }
      saveGameToSlot() {}
      saveCompleted() {}
      loadCompleted() {}
      deleteGameFromSlot() {}
    }

    const mockWin = {
      GLOBAL,
      pc,
      chars: { PC: pc },
      game: new ProbeGame(),
      ui: new ProbeUI(),
      crewRecruited: () => [],
      crewOnboard: () => [],
    };

    const watcher = WardrobeWatcher.createWardrobeWatcher({ wardrobeStore: store, win: mockWin });
    const s1 = watcher.scanAll({ force: true, nowTimestamp: 500 });
    assert.equal(s1.locksTriggered.length, 1);
    assert.equal(store.isSlotLocked("pc", "armor"), true);

    const lpFail = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "lockpick",
      pcStats: { reflexes: 4 },
      rng: () => 0,
      ledger,
      extRegistry: ExtensionRegistry,
      nowTimestamp: 500,
    });
    assert.equal(lpFail.unlocked, false);
    assert.equal(lpFail.alerted, false);
    assert.equal(hookEvents.length, 0);
    assert.equal(ledger.getDynamicProfile("vanilla"), null);

    const lpCool = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "lockpick",
      pcStats: { reflexes: 100 },
      rng: () => 0.99,
      nowTimestamp: 559,
    });
    assert.equal(lpCool.reason, "cooldown");

    const hackFail = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "hack",
      pcStats: { intelligence: 4 },
      rng: () => 0,
      ledger,
      extRegistry: ExtensionRegistry,
      nowTimestamp: 510,
    });
    assert.equal(hackFail.alerted, true);
    assert.equal(hookEvents.length, 1);
    assert.equal(ledger.getDynamicProfile("vanilla").alertQueue.length, 1);

    const forceFail = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "force",
      pcStats: { physique: 4 },
      rng: () => 0,
      ledger,
      extRegistry: ExtensionRegistry,
      nowTimestamp: 520,
    });
    assert.equal(forceFail.alerted, true);
    assert.equal(hookEvents.length, 2);
    assert.equal(ledger.getDynamicProfile("vanilla").alertQueue.length, 2);

    const lpOk = store.attemptUnlock({
      ownerId: "pc",
      slot: "armor",
      method: "lockpick",
      pcStats: { reflexes: 40 },
      rng: () => 0.9,
      nowTimestamp: 560,
    });
    assert.equal(lpOk.unlocked, true);

    for (let i = 0; i < 10; i++) {
      watcher.resetCache();
      const rep = watcher.scanAll({ force: true, nowTimestamp: 600 + i });
      assert.equal(rep.locksTriggered.length, 0);
      assert.equal(store.isSlotLocked("pc", "armor"), false);
    }

    pc.inventory.armor = makeVanillaItem("Collar Harness", "CollarHarness", [32], 1);
    const sNew = watcher.scanAll({ force: true, nowTimestamp: 700 });
    assert.equal(sNew.locksTriggered.length, 1);
    assert.equal(store.isSlotLocked("pc", "armor"), true);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tits-snap-probe4-"));
    try {
      const snapStore = new SnapshotStore(tmpDir);
      let currentState = { tag: "slot1-pre-chat" };
      const hook = SaveHook.createSaveHook({
        win: mockWin,
        titsAI: {
          saveSnapshot: (p) => snapStore.saveSnapshot(p),
          loadSnapshot: (p) => snapStore.loadSnapshot(p),
          deleteSlotSnapshot: (p) => snapStore.deleteBySlot(p),
        },
        sessionController: {
          serialize: () => JSON.parse(JSON.stringify(currentState)),
          deserialize: (s) => { currentState = s; },
          reset: () => { currentState = { tag: "reset" }; },
        },
      });
      hook.installHooks();

      mockWin.ui.saveGameToSlot(1, "Slot 1", true);
      mockWin.game.gamestate.getSaveObject();
      mockWin.ui.saveCompleted();
      const fp1 = StateReader.computeSaveFingerprint(mockWin);

      // Simulate Return (0 minutes elapsed -> identical fingerprint)
      currentState = { tag: "slot2-after-return" };
      const fp2 = StateReader.computeSaveFingerprint(mockWin);
      assert.equal(fp1, fp2);

      mockWin.ui.saveGameToSlot(2, "Slot 2", true);
      mockWin.game.gamestate.getSaveObject();
      mockWin.ui.saveCompleted();

      assert.equal(snapStore.loadSnapshot({ fingerprint: fp1, slotKey: "manual_1" }).state.tag, "slot1-pre-chat");
      assert.equal(snapStore.loadSnapshot({ fingerprint: fp2, slotKey: "manual_2" }).state.tag, "slot2-after-return");
      assert.equal(snapStore.listSnapshots().length, 2);

      mockWin.ui.deleteGameFromSlot(1, true);
      assert.equal(snapStore.loadSnapshot({ fingerprint: fp1, slotKey: "manual_1" }), null);
      assert.equal(snapStore.loadSnapshot({ fingerprint: fp2, slotKey: "manual_2" }).state.tag, "slot2-after-return");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Gate 2 Probe 5: All 204 Extracted Profiles Integrity & Spoiler Suppression Probe", () => {
  it("compiles all 204 profiles cleanly across empty, recruited, and high-flag contexts with 0 [object Object] and strict `when` spoiler suppression", () => {
    const profilesDir = path.join(REPO, "profiles");
    const files = fs.readdirSync(profilesDir).filter((f) => f.endsWith(".profile.json")).sort();
    assert.ok(files.length >= 204);

    const spoilerLeaks = [];

    for (const file of files) {
      const profile = JSON.parse(fs.readFileSync(path.join(profilesDir, file), "utf8"));
      const cid = profile.charId;

      const emptyRes = ProfileCompiler.compileProfile(profile, {}, { includeAllRelationships: true });
      assert.equal(emptyRes.text.includes("[object Object]"), false, `[object Object] in ${file} (empty)`);
      assert.equal(/\bNaN\b/.test(emptyRes.text), false, `NaN in ${file} (empty)`);

      // Under empty {} context, no post-recruitment/post-unlock conditional milestone (like codex_unlocked) may activate
      if (emptyRes.activeMilestoneIds.length > 0 || emptyRes.activeForms.length > 0) {
        spoilerLeaks.push(
          `${file}: active under empty {} -> milestones=${JSON.stringify(emptyRes.activeMilestoneIds)}, forms=${JSON.stringify(emptyRes.activeForms)}`
        );
      }

      const recRes = ProfileCompiler.compileProfile(
        profile,
        {
          recruitedIds: [cid],
          crewIds: [cid],
          partyIds: [cid],
          chars: { [cid]: { isRecruited: true, isCrew: true } },
        },
        { includeAllRelationships: true }
      );
      assert.equal(recRes.text.includes("[object Object]"), false, `[object Object] in ${file} (recruited)`);

      const highCtx = {
        flags: {},
        recruitedIds: [cid],
        crewIds: [cid],
        partyIds: [cid],
        chars: { [cid]: { isRecruited: true, isCrew: true } },
        dynamicProfiles: {
          [cid]: { impression: 85, credibility: 80, deference: 75, dynamicNotes: ["High trust"], alertQueue: [] },
        },
      };
      for (const f of profile.relatedFlags || []) highCtx.flags[f] = 1;
      for (const f of profile.crewFlags || []) highCtx.flags[f] = 1;
      const highRes = ProfileCompiler.compileProfile(profile, highCtx, { includeAllRelationships: true });
      assert.equal(highRes.text.includes("[object Object]"), false, `[object Object] in ${file} (high-flag)`);
    }

    assert.deepEqual(spoilerLeaks, []);
  });
});
