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

const StateReader = require("../src/adapter/state-reader.js");
const WardrobeWatcher = require("../src/adapter/wardrobe-watcher.js");
const SceneDetector = require("../src/adapter/scene-detector.js");
const UIAdapter = require("../src/adapter/ui-adapter.js");
const SaveHook = require("../src/adapter/save-hook.js");
const Bootstrap = require("../src/adapter/bootstrap.js");

const HudToolbar = require("../src/ui/hud-toolbar.js");
const ChatBar = require("../src/ui/chat-bar.js");
const WardrobeDrawer = require("../src/ui/wardrobe-drawer.js");
const LedgerDrawer = require("../src/ui/ledger-drawer.js");
const InspectorModal = require("../src/ui/inspector-modal.js");
const StudioModal = require("../src/ui/studio-modal.js");

// ---- Lightweight Mock DOM for Node Tests ----

function createMockDOM() {
  function matchesSimpleSelector(el, sel) {
    if (!el || !el.tagName) return false;
    var s = String(sel || "").trim();
    if (!s) return false;

    // Handle :not(...) suffix lightly
    var notParts = [];
    s = s.replace(/:not\(([^)]+)\)/g, function (_m, inner) {
      notParts.push(inner.trim());
      return "";
    });

    for (var n = 0; n < notParts.length; n++) {
      if (matchesSimpleSelector(el, notParts[n])) return false;
    }

    var tagMatch = s.match(/^[a-zA-Z0-9_-]+/);
    if (tagMatch && tagMatch[0].toUpperCase() !== el.tagName.toUpperCase()) {
      return false;
    }

    var idMatch = s.match(/#([a-zA-Z0-9_-]+)/);
    if (idMatch && el.id !== idMatch[1]) return false;

    var clsMatches = s.match(/\.([a-zA-Z0-9_-]+)/g);
    if (clsMatches) {
      var clsTokens = String(el.className || "").split(/\s+/).filter(Boolean);
      for (var c = 0; c < clsMatches.length; c++) {
        if (clsTokens.indexOf(clsMatches[c].slice(1)) === -1) return false;
      }
    }

    var attrRx = /\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
    var am;
    while ((am = attrRx.exec(s)) !== null) {
      var attrName = am[1];
      var expectedVal = am[2] !== undefined ? am[2] : am[3] !== undefined ? am[3] : am[4];
      var actualVal = el.getAttribute(attrName);
      if (actualVal === null || actualVal === undefined) return false;
      if (expectedVal !== undefined && String(actualVal) !== String(expectedVal)) return false;
    }

    return true;
  }

  function matchesSelector(el, selector) {
    var parts = String(selector || "").split(",");
    for (var i = 0; i < parts.length; i++) {
      if (matchesSimpleSelector(el, parts[i])) return true;
    }
    return false;
  }

  class MockElement {
    constructor(tagName, ownerDoc) {
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.ownerDocument = ownerDoc;
      this.attributes = Object.create(null);
      this.style = {};
      this.children = [];
      this.parentNode = null;
      this.listeners = Object.create(null);
      this._textContent = "";
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.selected = false;
      this.className = "";
      this.id = "";
      this.type = "";
      this.placeholder = "";
      this.rows = 2;
      this.min = "";
      this.max = "";
      this.step = "";
      this.readOnly = false;
      this.draggable = false;
      this.offsetParent = {};
    }

    get childNodes() {
      return this.children;
    }

    get firstChild() {
      return this.children[0] || null;
    }

    get parentElement() {
      return this.parentNode;
    }

    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return (
        this._textContent +
        this.children
          .map(function (c) {
            return c.textContent;
          })
          .join("")
      );
    }

    set textContent(v) {
      this._textContent = String(v === undefined || v === null ? "" : v);
      this.children = [];
    }

    setAttribute(k, v) {
      var str = String(v);
      this.attributes[k] = str;
      if (k === "id") this.id = str;
      if (k === "class") this.className = str;
    }

    getAttribute(k) {
      if (k === "id" && this.id) return this.id;
      if (k === "class" && this.className) return this.className;
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }

    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attributes, k);
    }

    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      if (this.tagName === "SELECT" && child.tagName === "OPTION" && child.selected) {
        this.value = child.value;
      }
      return child;
    }

    removeChild(child) {
      var idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }

    removeEventListener(type, fn) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter(function (f) {
        return f !== fn;
      });
    }

    dispatchEvent(ev) {
      var eventObj = ev && typeof ev === "object" ? ev : { type: String(ev) };
      if (!eventObj.target) eventObj.target = this;
      var stopped = false;
      if (typeof eventObj.stopPropagation !== "function") {
        eventObj.stopPropagation = function () {
          stopped = true;
          eventObj._stopped = true;
        };
      } else {
        var origStop = eventObj.stopPropagation;
        eventObj.stopPropagation = function () {
          stopped = true;
          eventObj._stopped = true;
          origStop.call(eventObj);
        };
      }
      if (typeof eventObj.preventDefault !== "function") {
        eventObj.preventDefault = function () {
          eventObj.defaultPrevented = true;
        };
      }

      var cur = this;
      while (cur && !stopped) {
        var list = (cur.listeners && cur.listeners[eventObj.type]) || [];
        for (var i = 0; i < list.length; i++) {
          list[i].call(cur, eventObj);
          if (stopped || eventObj._stopped) break;
        }
        cur = cur.parentNode || (cur === this.ownerDocument ? null : this.ownerDocument);
      }
      return !eventObj.defaultPrevented;
    }

    click() {
      this.dispatchEvent({ type: "click", target: this });
    }

    closest(sel) {
      var cur = this;
      while (cur && cur.tagName) {
        if (matchesSelector(cur, sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }

    querySelectorAll(sel) {
      var out = [];
      function walk(node) {
        for (var i = 0; i < node.children.length; i++) {
          var ch = node.children[i];
          if (matchesSelector(ch, sel)) out.push(ch);
          walk(ch);
        }
      }
      walk(this);
      return out;
    }

    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  class MockDocument extends MockElement {
    constructor() {
      super("DOCUMENT", null);
      this.ownerDocument = this;
      this.hidden = false;
      this.readyState = "complete";
      this.documentElement = new MockElement("HTML", this);
      this.head = new MockElement("HEAD", this);
      this.body = new MockElement("BODY", this);
      this.documentElement.appendChild(this.head);
      this.documentElement.appendChild(this.body);
      this.appendChild(this.documentElement);
    }

    createElement(tag) {
      return new MockElement(tag, this);
    }

    createTextNode(text) {
      var t = new MockElement("#TEXT", this);
      t._textContent = String(text || "");
      return t;
    }

    getElementById(id) {
      return this.querySelector("#" + id);
    }
  }

  const doc = new MockDocument();
  const winListeners = Object.create(null);
  return {
    document: doc,
    window: {
      document: doc,
      addEventListener(t, fn) {
        if (!winListeners[t]) winListeners[t] = [];
        winListeners[t].push(fn);
      },
      removeEventListener(t, fn) {
        if (!winListeners[t]) return;
        winListeners[t] = winListeners[t].filter(function (f) {
          return f !== fn;
        });
      },
      dispatchEvent(ev) {
        var list = winListeners[ev.type] || [];
        for (var i = 0; i < list.length; i++) list[i](ev);
      },
    },
  };
}

// ---- Mock TiTS Runtime + Bridge ----

function createMockTiTSWorld() {
  const dom = createMockDOM();
  const GLOBAL = {
    ITEM_FLAG_NO_REMOVE: 32,
    ITEM_FLAG_EXPOSE_CHEST: 64,
    ITEM_FLAG_EXPOSE_GROIN: 128,
    ITEM_FLAG_TRANSPARENT: 256,
    ITEM_FLAG_SWIMWEAR: 512,
    ITEM_FLAG_VAGINAL_CHASTITY: 1024,
  };

  function makeItem(opts) {
    const flagSet = new Set(opts.flags || []);
    return {
      shortName: opts.shortName || opts.name || "Item",
      longName: opts.longName || opts.shortName || "Item",
      description: opts.description || "",
      vanillaClassName: opts.className || "MockItem",
      version: opts.version || 1,
      hasFlag(f) {
        return flagSet.has(f);
      },
      getClassName() {
        return opts.className || "MockItem";
      },
    };
  }

  const pc = {
    short: "Steele",
    originalRace: "Human",
    tallness: 70,
    femininity: 45,
    skinTone: "tan",
    hairColor: "brown",
    eyeColor: "blue",
    credits: 1250,
    level: 5,
    physiqueRaw: 999, // deliberately different from physique() method!
    reflexesRaw: 999,
    intelligenceRaw: 999,
    physique() { return 24; },
    reflexes() { return 20; },
    intelligence() { return 28; },
    aim() { return 16; },
    willpower() { return 18; },
    libido() { return 30; },
    HP() { return 80; },
    HPMax() { return 100; },
    shields() { return 40; },
    shieldsMax() { return 50; },
    lust() { return 15; },
    hasCock() { return true; },
    hasVagina() { return false; },
    hasBreasts() { return false; },
    inventory: {
      armor: makeItem({ shortName: "Flight Suit", className: "FlightSuit", flags: [] }),
      upperUndergarment: null,
      lowerUndergarment: null,
      accessory: null,
      shield: null,
      meleeWeapon: makeItem({ shortName: "Plasma Blade", className: "PlasmaBlade" }),
      rangedWeapon: null,
      combatImplant: null,
      utilityImplant: null,
      equippedPiercings: {
        lip: makeItem({ shortName: "Silver Lip Ring", className: "SilverLipRing" }),
      },
      storage: [
        makeItem({ shortName: "Master Keycard", className: "MasterKeycard" }),
      ],
    },
  };

  const syri = {
    short: "Syri",
    uniqueName: "Syri",
    originalRace: "Naleen",
    isRecruited() { return true; },
    bustString() { return "SYRI_BUST"; },
    inventory: {
      armor: makeItem({ shortName: "Lab Coat", className: "LabCoat" }),
      storage: [],
    },
  };

  const anno = {
    short: "Anno",
    uniqueName: "Anno",
    originalRace: "Ausar",
    isRecruited() { return false; },
    bustDisplay: "ANNO_BUST",
    inventory: { storage: [] },
  };

  const chars = { PC: pc, SYRI: syri, ANNO: anno };
  const flags = { ANNO_MET: 1, TAVROS_VISITED: true };

  class MockGameState {
    constructor() {
      this.gameInstanceInfo = { name: "Steele" };
      this.days = 3;
      this.hours = 14;
      this.minutes = 20;
      this.currentLocation = "Tavros_DockingBay";
      this.shipLocation = "Tavros_Hangar";
      this.characters = chars;
      this.flags = flags;
      this.inSceneBlockSaving = false;
    }
    getSaveObject() {
      return {
        days: this.days,
        hours: this.hours,
        minutes: this.minutes,
        characters: {},
      };
    }
    postLoad() {
      this.days = 9;
      this.hours = 21;
      this.minutes = 45;
      this.currentLocation = "ZhengShi_Brig";
    }
  }

  class MockUI {
    constructor() {
      this.state = {
        preText: "<p>Original vanilla scene.</p>",
        postText: "",
        previousText: "",
        buttons: [{ caption: "Vanilla Choice", func: () => {} }],
        busts: ["SYRI_BUST"],
        nameShown: "Syri",
        author: "Fenoxo",
        mainElement: 1,
        modalType: 0,
        showAutosaveSlots: false,
        savedBlockSaving: false,
        planetName: "Tavros Station",
        systemName: "Tavros",
        name: "Docking Bay",
      };
      this.renders = 0;
    }
    isModalVisible() {
      return this.state.modalType !== 0;
    }
    render() {
      this.renders += 1;
    }
    saveGameToSlot(_slot, _note, _confirmed) {}
    saveCompleted() {}
    loadGameFromSlot(_slot, _confirmed) {}
    loadCompleted() {}
    deleteGameFromSlot(_slot, _confirmed) {}
  }

  class MockGame {
    constructor(gs) {
      this.gamestate = gs;
      this.version = "0.9.170";
      this.gameOptions = { loadSlotOverwritePrompt: false };
    }
    loadGame() {
      this.gamestate.postLoad();
    }
    newGame() {
      this.gamestate.days = 0;
      this.gamestate.hours = 8;
      this.gamestate.minutes = 0;
      this.gamestate.currentLocation = "Ship_Bridge";
    }
  }

  const gamestate = new MockGameState();
  const ui = new MockUI();
  const game = new MockGame(gamestate);

  const calls = {
    clearMenu: 0,
    clearOutput: 0,
    outputs: [],
    busts: [],
    names: [],
    processTime: [],
    mainGameMenu: 0,
  };

  const win = Object.assign(dom.window, {
    GLOBAL: GLOBAL,
    game: game,
    ui: ui,
    pc: pc,
    chars: chars,
    flags: flags,
    days: gamestate.days,
    hours: gamestate.hours,
    minutes: gamestate.minutes,
    currentLocation: gamestate.currentLocation,
    shipLocation: gamestate.shipLocation,
    GetGameTimestamp() {
      return gamestate.days * 1440 + gamestate.hours * 60 + gamestate.minutes;
    },
    processTime(mins) {
      calls.processTime.push(mins);
      gamestate.minutes += mins;
    },
    mainGameMenu() {
      calls.mainGameMenu += 1;
    },
    clearMenu() {
      calls.clearMenu += 1;
      ui.state.buttons = [];
    },
    clearOutput() {
      calls.clearOutput += 1;
      ui.state.preText = "";
    },
    output(html) {
      calls.outputs.push(html);
      ui.state.preText += String(html);
    },
    showBust(id) {
      calls.busts.push(id);
      ui.state.busts = [id];
    },
    clearBust() {
      ui.state.busts = [];
    },
    showName(name) {
      calls.names.push(name);
      ui.state.nameShown = name;
    },
    crewRecruited() {
      return ["syri"];
    },
    crewOnboard() {
      return ["syri"];
    },
  });

  // Wire mock bridge
  const savedSnapshots = [];
  const deletedSlots = [];
  const loadedRequests = [];
  const chatCalls = [];

  const titsAI = {
    version: "1.0.0",
    async getConfig() {
      return {
        settings: {
          stateExtractionMode: "inline",
          auxExtractionPrompt: RisuPromptEngine.DEFAULT_AUX_EXTRACTION_PROMPT,
          autoSummarizeOnReturn: false,
          autoSummarizeOnFinish: true,
          hud: { toastDurationMs: 4000 },
          providers: {
            main: { kind: "copilot", model: "gpt-4o", sendSamplingParams: false },
            aux: { kind: "copilot", model: "gpt-4o-mini", sendSamplingParams: false },
          },
        },
        presets: { default: RisuPromptEngine.createDefaultPreset() },
        activePresetId: "default",
        personas: [{ id: "default", username: "Steele", userNote: "", personaPrompt: "", userIcon: "" }],
        activePersonaId: "default",
        hypav3Presets: [HypaV3Engine.createDefaultPreset("Default HypaV3")],
        activeHypaPresetId: "default",
        hasMainToken: true,
        hasAuxToken: true,
        hasSharedToken: false,
        dataDir: "C:\\mock\\tits-ai-mod",
      };
    },
    async saveConfig(patch) { return patch; },
    async setToken(slot) { return { saved: true, mode: "dpapi", slot, hasMainToken: true, hasAuxToken: true }; },
    async copilotStartAuth() { return { deviceCode: "dc_1", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device" }; },
    async copilotPollAuth() { return { status: "authorized", slot: "main" }; },
    async listModels() { return { models: ["gpt-4o", "claude-3.5-sonnet"] }; },
    async completeChat(requestId, messages, opts) {
      chatCalls.push({ requestId, messages, opts });
      return { ok: true, text: "Syri nods warmly at you." };
    },
    async cancelRequest() { return { cancelled: true }; },
    async importRisupFile() { return { imported: false }; },
    async exportRisupFile() { return { exported: true, filePath: "mock.risup" }; },
    async importHypaPreset() { return { imported: false }; },
    async exportHypaPreset() { return { exported: true, filePath: "mock-hypa.json" }; },
    async loadProfiles() {
      return {
        profiles: {
          syri: {
            charId: "syri",
            shortName: "Syri",
            bustKeys: ["SYRI_BUST"],
            locationHints: ["Tavros_DockingBay"],
            base: { displayName: "Syri", race: "Naleen", role: "Scientist" },
            milestones: [
              { id: "secret_m", when: { flag: "SECRET_DONE" }, section: "secret", content: ["Hidden spoiler"] },
            ],
          },
          anno: {
            charId: "anno",
            shortName: "Anno",
            bustKeys: ["ANNO_BUST"],
            locationHints: ["ZhengShi_Brig"],
            base: { displayName: "Anno", race: "Ausar", role: "Tech" },
          },
        },
      };
    },
    async saveUserProfile(p) { return { saved: true, charId: p.charId }; },
    async saveSnapshot(payload) {
      savedSnapshots.push(payload);
      return { saved: true, fingerprint: payload.fingerprint };
    },
    async loadSnapshot(payload) {
      loadedRequests.push(payload);
      if (payload && payload.slotKey) {
        for (let i = savedSnapshots.length - 1; i >= 0; i--) {
          if (
            savedSnapshots[i].fingerprint === payload.fingerprint &&
            savedSnapshots[i].slotKey === payload.slotKey
          ) {
            return savedSnapshots[i];
          }
        }
      }
      for (let i = savedSnapshots.length - 1; i >= 0; i--) {
        if (savedSnapshots[i].fingerprint === payload.fingerprint) {
          return savedSnapshots[i];
        }
      }
      return null;
    },
    async deleteSlotSnapshot(payload) {
      deletedSlots.push(payload);
      return { deleted: true };
    },
    async listSnapshots() { return savedSnapshots.slice(); },
    async exportSnapshots() { return { exported: true, count: savedSnapshots.length }; },
    async importSnapshots() { return { imported: 0 }; },
    async openDataDir() { return { opened: true }; },
  };

  win.titsAI = titsAI;

  return {
    win,
    document: dom.document,
    GLOBAL,
    pc,
    syri,
    anno,
    chars,
    flags,
    gamestate,
    ui,
    game,
    calls,
    titsAI,
    savedSnapshots,
    deletedSlots,
    loadedRequests,
    chatCalls,
    makeItem,
  };
}

// ---- Tests ----

describe("M5 UMD browser globalThis loading", () => {
  it("loads all 6 UI modules and Bootstrap cleanly in browser globalThis", () => {
    const dom = createMockDOM();
    const sandbox = {
      globalThis: {},
      window: dom.window,
      document: dom.document,
      __TITS_AI_NO_AUTOBOOT__: true,
      setTimeout: setTimeout,
      clearTimeout: clearTimeout,
      setInterval: setInterval,
      clearInterval: clearInterval,
    };
    sandbox.globalThis = sandbox;
    sandbox.window.document = dom.document;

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
      "../src/adapter/state-reader.js",
      "../src/adapter/wardrobe-watcher.js",
      "../src/adapter/scene-detector.js",
      "../src/adapter/ui-adapter.js",
      "../src/adapter/save-hook.js",
      "../src/ui/hud-toolbar.js",
      "../src/ui/chat-bar.js",
      "../src/ui/wardrobe-drawer.js",
      "../src/ui/ledger-drawer.js",
      "../src/ui/inspector-modal.js",
      "../src/ui/studio-modal.js",
      "../src/adapter/bootstrap.js",
    ];
    for (const rel of files) {
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, rel), "utf8"), sandbox);
    }

    assert.ok(sandbox.TiTSAI);
    assert.equal(typeof sandbox.TiTSAI.HudToolbar.createHudToolbar, "function");
    assert.equal(typeof sandbox.TiTSAI.ChatBar.createChatBar, "function");
    assert.equal(typeof sandbox.TiTSAI.WardrobeDrawer.createWardrobeDrawer, "function");
    assert.equal(typeof sandbox.TiTSAI.LedgerDrawer.createLedgerDrawer, "function");
    assert.equal(typeof sandbox.TiTSAI.InspectorModal.createInspectorModal, "function");
    assert.equal(typeof sandbox.TiTSAI.StudioModal.createStudioModal, "function");
    assert.equal(typeof sandbox.TiTSAI.Bootstrap.init, "function");
    assert.equal(typeof sandbox.TiTSAI.Bootstrap.autoBoot, "function");
    assert.equal(typeof sandbox.TiTSAI.Bootstrap.cancelAutoBoot, "function");
    assert.equal(sandbox.TiTSAI.app, undefined);

    // Verify autoBoot + cancelAutoBoot cleans up scheduled timer cleanly
    sandbox.TiTSAI.Bootstrap.autoBoot();
    sandbox.TiTSAI.Bootstrap.cancelAutoBoot();
    if (sandbox.TiTSAI.app) {
      sandbox.TiTSAI.app.destroy();
    }
  });
});

describe("StateReader", () => {
  it("reads stats via creature methods (not Raw props), inventory.*, deterministic fingerprint, and key items", () => {
    const world = createMockTiTSWorld();

    const stats = StateReader.readCreatureStats(world.pc);
    assert.equal(stats.physique, 24);
    assert.equal(stats.reflexes, 20);
    assert.equal(stats.intelligence, 28);
    assert.equal(stats.aim, 16);
    assert.equal(stats.willpower, 18);
    assert.equal(stats.libido, 30);

    const gear = StateReader.readEquippedGear(world.pc, world.GLOBAL);
    assert.equal(gear.armor.shortName, "Flight Suit");
    assert.equal(gear.meleeWeapon.shortName, "Plasma Blade");
    assert.equal(gear.equippedPiercings.length, 1);
    assert.equal(gear.equippedPiercings[0].shortName, "Silver Lip Ring");

    const fp1 = StateReader.computeSaveFingerprint(world.win);
    const fp2 = StateReader.computeSaveFingerprint(world.win);
    assert.equal(fp1, fp2);
    assert.equal(fp1.length, 64);

    world.gamestate.minutes += 1;
    const fp3 = StateReader.computeSaveFingerprint(world.win);
    assert.notEqual(fp3, fp1);

    assert.equal(StateReader.hasVanillaKeyItem("MasterKeycard", world.win), true);
    assert.equal(StateReader.hasVanillaKeyItem("NonexistentKey", world.win), false);
  });
});

describe("WardrobeWatcher", () => {
  it("locks ITEM_FLAG_NO_REMOVE on first observation and respects vanillaLockBroken against re-locking", () => {
    const world = createMockTiTSWorld();
    const store = WardrobeStore.createWardrobeStore();
    const triggered = [];

    world.pc.inventory.armor = world.makeItem({
      shortName: "Slave Collar Suit",
      className: "SlaveCollarSuit",
      flags: [world.GLOBAL.ITEM_FLAG_NO_REMOVE, world.GLOBAL.ITEM_FLAG_EXPOSE_CHEST],
      version: 1,
    });

    const watcher = WardrobeWatcher.createWardrobeWatcher({
      wardrobeStore: store,
      win: world.win,
      onLocksTriggered(list) {
        triggered.push(list);
      },
    });

    const first = watcher.scanAll({ force: true });
    assert.equal(first.skipped, false);
    assert.equal(first.locksTriggered.length, 1);
    assert.equal(triggered.length, 1);
    assert.equal(store.isSlotLocked("pc", "armor"), true);

    const w1 = store.getOwnerWardrobe("pc");
    const armorId = w1.equipped.armor;
    assert.ok(w1.items[armorId].tags.includes("expose:chest"));
    assert.equal(w1.items[armorId].vanillaLockInitialized, true);

    // Unlock in Wardrobe -> sets vanillaLockBroken: true
    store.forceUnlock("pc", armorId);
    assert.equal(store.isSlotLocked("pc", "armor"), false);

    // Subsequent scan of same item instance must NOT re-lock
    const second = watcher.scanAll({ force: true });
    assert.equal(second.locksTriggered.length, 0);
    assert.equal(store.isSlotLocked("pc", "armor"), false);

    // Respects document.hidden unless forced
    world.document.hidden = true;
    const hiddenRes = watcher.scanAll({ force: false });
    assert.equal(hiddenRes.skipped, true);
    assert.equal(hiddenRes.reason, "document_hidden");
  });
});

describe("SceneDetector", () => {
  beforeEach(() => ExtensionRegistry.clear());
  afterEach(() => ExtensionRegistry.clear());

  it("follows 4-tier priority (nameShown -> busts -> recentText -> location + ExtensionRegistry.getExtraLocations)", () => {
    const world = createMockTiTSWorld();
    const profiles = [
      { charId: "syri", shortName: "Syri", bustKeys: ["SYRI_BUST"], locationHints: ["Tavros_DockingBay"] },
      { charId: "anno", shortName: "Anno", bustKeys: ["ANNO_BUST"], locationHints: ["ZhengShi_Brig"] },
    ];

    // Tier 1: nameShown
    let det = SceneDetector.detectScene({ win: world.win, profiles });
    assert.equal(det.primaryCharId, "syri");
    assert.equal(det.candidates[0].source, "nameShown");

    // Tier 2: busts
    world.ui.state.nameShown = "";
    world.ui.state.busts = ["ANNO_BUST"];
    det = SceneDetector.detectScene({ win: world.win, profiles });
    assert.equal(det.primaryCharId, "anno");
    assert.equal(det.candidates[0].source, "busts");

    // Tier 3: recentText
    world.ui.state.busts = [];
    world.ui.state.preText = "You spot Anno tinkering near the terminal.";
    det = SceneDetector.detectScene({ win: world.win, profiles });
    assert.equal(det.primaryCharId, "anno");
    assert.equal(det.candidates[0].source, "recentText");

    // Tier 4: location + ExtensionRegistry.getExtraLocations
    world.ui.state.preText = "";
    world.gamestate.currentLocation = "Station_Medbay";
    ExtensionRegistry.registerExtension({
      id: "ext_station",
      getExtraLocations() {
        return [{ id: "Station_Medbay", name: "Station Medbay", residents: ["anno"] }];
      },
    });
    det = SceneDetector.detectScene({ win: world.win, profiles });
    assert.equal(det.primaryCharId, "anno");
    assert.equal(det.candidates[0].source, "extensionLocation");
  });
});

describe("UIAdapter", () => {
  it("clears menu & output, escapes brackets, emits single-line HTML, checks modal blocking, and supports Return vs Finish", () => {
    const world = createMockTiTSWorld();
    const adapter = UIAdapter.createUIAdapter(world.win);

    // Blocking check via isModalVisible / modalType
    assert.equal(adapter.isBlockingScreen(world.win), false);
    world.ui.state.modalType = 2;
    assert.equal(adapter.isBlockingScreen(world.win), true);
    world.ui.state.modalType = 0;

    // Enter Option B dialogue
    const entered = adapter.enterDialogue({
      primaryCharId: "syri",
      participants: ["syri"],
      bustId: "SYRI_BUST",
      speakerName: "Syri",
    });
    assert.equal(entered, true);
    assert.equal(world.calls.clearMenu, 1);
    assert.equal(world.calls.clearOutput, 1);
    assert.deepEqual(world.ui.state.buttons, []);

    const html = adapter.renderActiveDialogue(
      [
        { turnId: "t1", role: "user", name: "Steele", content: "Check [status] line1\nline2" },
        { turnId: "t2", role: "assistant", name: "Syri", content: "Everything is [nominal]!" },
      ],
      { speakerName: "Syri", bustId: "SYRI_BUST" }
    );

    assert.ok(!/[\r\n]/.test(html), "rendered HTML must be strictly single-line");
    assert.ok(html.includes("&#91;status&#93;"));
    assert.ok(html.includes("&#91;nominal&#93;"));
    assert.ok(html.includes("<br/>"));

    // Return restores snapshot without calling mainGameMenu or advancing time
    const returned = adapter.returnToVanilla();
    assert.equal(returned, true);
    assert.equal(world.ui.state.preText, "<p>Original vanilla scene.</p>");
    assert.equal(world.ui.state.buttons.length, 1);
    assert.equal(world.calls.mainGameMenu, 0);
    assert.equal(world.calls.processTime.length, 0);

    // Finish advances time and calls mainGameMenu
    adapter.enterDialogue({ primaryCharId: "syri" });
    adapter.finishToVanilla(30);
    assert.deepEqual(world.calls.processTime, [30]);
    assert.equal(world.calls.mainGameMenu, 1);
  });
});

describe("SaveHook", () => {
  it("gates saveGameToSlot & deleteGameFromSlot on confirmed===true, restores on loadGame postLoad, and resets on newGame", async () => {
    const world = createMockTiTSWorld();
    const hypa = HypaV3Engine.createHypaV3Engine();
    const wardrobe = WardrobeStore.createWardrobeStore();
    const ledger = WorldLedger.createWorldLedger();
    const sc = SessionController.createSessionController({
      hypaV3: hypa,
      wardrobe: wardrobe,
      ledger: ledger,
      completeChat: async () => "Reply",
    });
    const watcher = WardrobeWatcher.createWardrobeWatcher({ wardrobeStore: wardrobe, win: world.win });
    const adapter = UIAdapter.createUIAdapter(world.win);

    const hook = SaveHook.createSaveHook({
      win: world.win,
      titsAI: world.titsAI,
      sessionController: sc,
      wardrobeWatcher: watcher,
      uiAdapter: adapter,
    });
    const res = hook.installHooks();
    assert.equal(res.installed, true);
    assert.equal(res.hooks.getSaveObject, true);
    assert.equal(res.hooks.saveGameToSlot, true);
    assert.equal(res.hooks.deleteGameFromSlot, true);
    assert.equal(res.hooks.loadGame, true);
    assert.equal(res.hooks.newGame, true);

    // Record AI state
    hypa.recordTurn({ turnId: "t1", role: "user", content: "Hello Syri", participants: ["syri"] });
    ledger.upsertItem({ id: "key_1", name: "Bridge Key" });

    // Unconfirmed saveGameToSlot must NOT save snapshot
    world.ui.saveGameToSlot(1, "note", false);
    assert.equal(world.savedSnapshots.length, 0);

    // Confirmed saveGameToSlot DOES save snapshot with manual_1
    world.ui.saveGameToSlot(1, "Docking Bay", true);
    world.game.gamestate.getSaveObject();
    world.ui.saveCompleted();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(world.savedSnapshots.length, 1);
    assert.equal(world.savedSnapshots[0].slotKey, "manual_1");

    const savedFp = world.savedSnapshots[0].fingerprint;

    // Unconfirmed deleteGameFromSlot must NOT delete
    world.ui.deleteGameFromSlot(1, false);
    assert.equal(world.deletedSlots.length, 0);

    // Confirmed deleteGameFromSlot uses showAutosaveSlots
    world.ui.state.showAutosaveSlots = true;
    world.ui.deleteGameFromSlot(2, true);
    assert.deepEqual(world.deletedSlots[0], { slotKey: "autosave_2", isAutosave: true });

    // newGame resets all AI state
    world.game.newGame();
    assert.equal(hypa.getCharacterData("syri"), null);
    assert.equal(ledger.listItems().length, 0);

    // loadGame runs postLoad() THEN computes fingerprint -> restores matching snapshot
    // Force postLoad state to match savedFp for this check
    world.game.gamestate.postLoad = function () {
      this.days = 3;
      this.hours = 14;
      this.minutes = 20;
      this.currentLocation = "Tavros_DockingBay";
    };
    world.game.loadGame();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(world.loadedRequests[0].fingerprint, savedFp);
    assert.equal(hypa.getCharacterData("syri").chatLog.length, 1);
    assert.equal(ledger.listItems().length, 1);
  });

  it("preserves restored AI/manual outfits across load + scanAll and disambiguates identical fingerprints via loadGameFromSlot slotKey", async () => {
    const world = createMockTiTSWorld();
    const hypa = HypaV3Engine.createHypaV3Engine();
    const wardrobe = WardrobeStore.createWardrobeStore();
    const ledger = WorldLedger.createWorldLedger();
    const sc = SessionController.createSessionController({
      hypaV3: hypa,
      wardrobe: wardrobe,
      ledger: ledger,
      completeChat: async () => "Reply",
    });
    const watcher = WardrobeWatcher.createWardrobeWatcher({
      wardrobeStore: wardrobe,
      win: world.win,
    });
    const adapter = UIAdapter.createUIAdapter(world.win);

    const hook = SaveHook.createSaveHook({
      win: world.win,
      titsAI: world.titsAI,
      sessionController: sc,
      wardrobeWatcher: watcher,
      uiAdapter: adapter,
    });
    const hookRes = hook.installHooks();
    assert.equal(hookRes.hooks.loadGameFromSlot, true);

    // Keep postLoad on the exact same vanilla state/fingerprint (e.g., two post-Return slots)
    world.game.gamestate.postLoad = function () {
      this.days = 3;
      this.hours = 14;
      this.minutes = 20;
      this.currentLocation = "Tavros_DockingBay";
    };

    // Slot 1: AI-equipped silk dress + chat turn A
    wardrobe.equipItem("pc", {
      id: "ai_silk_dress",
      name: "Crimson Silk Dress",
      slot: "armor",
      source: "ai",
      tags: ["formal"],
    });
    hypa.recordTurn({ turnId: "slot1_t1", role: "user", content: "Slot 1 conversation", participants: ["syri"] });
    world.ui.saveGameToSlot(1, "Slot 1", true);
    world.game.gamestate.getSaveObject();
    world.ui.saveCompleted();
    await new Promise((r) => setTimeout(r, 10));

    // Slot 2 (same vanilla fingerprint!): manual-equipped tactical jumpsuit + chat turn B
    sc.reset();
    wardrobe.equipItem("pc", {
      id: "manual_jumpsuit",
      name: "Stealth Jumpsuit",
      slot: "armor",
      source: "manual",
      tags: ["stealth"],
    });
    hypa.recordTurn({ turnId: "slot2_t1", role: "user", content: "Slot 2 conversation", participants: ["syri"] });
    world.ui.saveGameToSlot(2, "Slot 2", true);
    world.game.gamestate.getSaveObject();
    world.ui.saveCompleted();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(world.savedSnapshots.length, 2);
    assert.equal(world.savedSnapshots[0].fingerprint, world.savedSnapshots[1].fingerprint);
    assert.equal(world.savedSnapshots[0].slotKey, "manual_1");
    assert.equal(world.savedSnapshots[1].slotKey, "manual_2");

    // Unconfirmed loadGameFromSlot when overwrite prompt is active must NOT record pendingLoadSlotKey
    world.game.gamestate._hasTakenActionSinceInit = true;
    world.game.gameOptions.loadSlotOverwritePrompt = true;
    world.ui.loadGameFromSlot(1, false);
    assert.equal(hook.getPendingLoadSlotKey(), null);

    // Confirmed load of Slot 1 passes slotKey: "manual_1" and preserves AI outfit across post-load scanAll
    world.ui.loadGameFromSlot(1, true);
    assert.equal(hook.getPendingLoadSlotKey(), "manual_1");
    world.game.loadGame();
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(world.loadedRequests[0].slotKey, "manual_1");
    assert.equal(hypa.getCharacterData("syri").chatLog[0].content, "Slot 1 conversation");
    let pcWardrobe = wardrobe.getOwnerWardrobe("pc");
    assert.equal(pcWardrobe.equipped.armor, "ai_silk_dress");
    assert.equal(pcWardrobe.items.ai_silk_dress.source, "ai");

    // Subsequent forced & background scans while vanilla armor hasn't changed must NOT clobber AI outfit
    watcher.scanAll({ force: true, preserveExistingEquipped: true });
    watcher.scanAll({ force: false });
    pcWardrobe = wardrobe.getOwnerWardrobe("pc");
    assert.equal(pcWardrobe.equipped.armor, "ai_silk_dress");
    // Vanilla Flight Suit is still registered in items for visibility/fallback
    assert.ok(
      Object.values(pcWardrobe.items).some((it) => it.shortName === "Flight Suit" && it.source === "vanilla")
    );

    // Confirmed load of Slot 2 (same fingerprint!) passes slotKey: "manual_2" and restores Slot 2's manual outfit
    world.ui.loadGameFromSlot(2, true);
    world.game.loadGame();
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(world.loadedRequests[1].slotKey, "manual_2");
    assert.equal(hypa.getCharacterData("syri").chatLog[0].content, "Slot 2 conversation");
    pcWardrobe = wardrobe.getOwnerWardrobe("pc");
    assert.equal(pcWardrobe.equipped.armor, "manual_jumpsuit");
    assert.equal(pcWardrobe.items.manual_jumpsuit.source, "manual");
  });
});

describe("Bootstrap & All 6 Style-1 UI Modules", () => {
  it("mounts all UI modules via Bootstrap.init, isolates keyboard events, and exercises every modal/drawer flow", async () => {
    const world = createMockTiTSWorld();
    const app = await Bootstrap.init({
      win: world.win,
      document: world.document,
      titsAI: world.titsAI,
      pollIntervalMs: 0,
    });

    const doc = world.document;

    // 1. HudToolbar: 4 buttons + clickable toast + keyboard isolation
    const hudRoot = app.hudToolbar.getRootElement();
    assert.equal(hudRoot.getAttribute("data-tits-ai-mod"), "true");
    assert.ok(doc.querySelector("[data-tits-hud-btn='chat']"));
    assert.ok(doc.querySelector("[data-tits-hud-btn='wardrobe']"));
    assert.ok(doc.querySelector("[data-tits-hud-btn='ledger']"));
    assert.ok(doc.querySelector("[data-tits-hud-btn='studio']"));

    let toastClicked = false;
    const toast = app.hudToolbar.showToast({
      type: "info",
      title: "Test Toast",
      message: "Click me",
      durationMs: 0,
      onClick() {
        toastClicked = true;
      },
    });
    assert.equal(app.hudToolbar.getToasts().length, 1);
    toast.el.click();
    assert.equal(toastClicked, true);
    assert.equal(app.hudToolbar.getToasts().length, 0);

    // Keyboard isolation: keydown inside [data-tits-ai-mod="true"] input must NOT reach document listener
    let docKeyReached = false;
    doc.addEventListener("keydown", () => {
      docKeyReached = true;
    });
    const chatInput = doc.querySelector("[data-tits-chat-ctrl='input']");
    chatInput.dispatchEvent({ type: "keydown", key: "w" });
    assert.equal(docKeyReached, false, "non-hotkey keydown inside mod UI must not propagate to TiTS");

    // 2. ChatBar: F8 enters Option B dialogue, Send/NPC First/Edit/Regenerate/Delete, Finish warning modal
    doc.dispatchEvent({ type: "keydown", key: "F8" });
    assert.equal(app.chatBar.isVisible(), true);
    assert.equal(app.uiAdapter.isInDialogueView(), true);

    app.chatBar.setInputValue("Hello Syri!");
    doc.querySelector("[data-tits-chat-ctrl='send']").click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(world.chatCalls.length, 1);
    assert.equal(app.hypaV3.getCharacterData("syri").chatLog.length, 2);

    // Finish warning modal explicitly warns & confirms with minutes
    doc.querySelector("[data-tits-chat-ctrl='finish']").click();
    const finishModal = doc.querySelector("[data-tits-modal='finish-warning']");
    assert.ok(finishModal, "Finish safety warning modal must open");
    assert.ok(finishModal.textContent.includes("post-combat") || finishModal.textContent.includes("key items"));
    const minsIn = doc.querySelector("[data-tits-finish-minutes='true']");
    assert.equal(minsIn.value, "30");
    minsIn.value = "45";
    doc.querySelector("[data-tits-finish-action='confirm']").click();
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(world.calls.processTime, [45]);
    assert.equal(world.calls.mainGameMenu, 1);
    assert.equal(app.chatBar.isVisible(), false);

    // 3. WardrobeDrawer: Full-screen 10-slot paperdoll, Unlocked Slot Grid popup, Locked-type-aware Unlock modal & Crew check
    app.wardrobe.equipItem("pc", {
      id: "collar_1",
      name: "Shock Collar",
      slot: "accessory",
      lock: {
        locked: true,
        lockedBy: "syri",
        lockType: "electronic",
        dc: 12,
        keyItemId: "MasterKeycard",
      },
    });
    app.wardrobe.registerItem("pc", {
      id: "casual_jacket",
      name: "Station Jacket",
      slot: "armor",
      source: "manual",
      tags: ["casual"],
    });
    app.wardrobeDrawer.show("pc");

    // Verify all 10 slots rendered
    for (const s of ["armor", "upperUndergarment", "lowerUndergarment", "accessory", "shield", "meleeWeapon", "rangedWeapon", "combatImplant", "utilityImplant", "equippedPiercings"]) {
      assert.ok(doc.querySelector(`[data-tits-wardrobe-slot='${s}']`), `slot ${s} must exist`);
    }

    // Clicking an UNLOCKED slot opens the Wardrobe Grid Popup (NOT unlock modal)
    doc.querySelector("[data-tits-wardrobe-slot='armor']").click();
    assert.ok(doc.querySelector("[data-tits-modal='slot-inventory']"), "unlocked slot opens grid popup");
    assert.equal(doc.querySelector("[data-tits-modal='unlock-attempt']"), null);
    doc.querySelector("[data-tits-grid-item='casual_jacket']").click();
    doc.querySelector("[data-tits-slot-equip-btn='casual_jacket']").click();
    assert.equal(app.wardrobe.getOwnerWardrobe("pc").equipped.armor, "casual_jacket");
    app.wardrobeDrawer.closeSlotModal();

    // Clicking a LOCKED ELECTRONIC slot opens ONLY Unlock Attempt modal (shows hack, NOT lockpick)
    const unlockBtn = doc.querySelector("[data-tits-slot-unlock='accessory']");
    assert.ok(unlockBtn);
    unlockBtn.click();
    assert.equal(doc.querySelector("[data-tits-modal='slot-inventory']"), null, "locked slot must NOT open inventory grid");
    const unlockModal = doc.querySelector("[data-tits-modal='unlock-attempt']");
    assert.ok(unlockModal);
    assert.ok(unlockModal.textContent.includes("syri"));
    assert.ok(unlockModal.textContent.includes("DC: 12"));
    assert.ok(doc.querySelector("[data-tits-unlock-method='hack']"));
    assert.ok(doc.querySelector("[data-tits-unlock-method='force']"));
    assert.equal(doc.querySelector("[data-tits-unlock-method='lockpick']"), null, "electronic lock must hide lockpick");
    assert.ok(doc.querySelector("[data-tits-unlock-method='beg']"));
    assert.ok(doc.querySelector("[data-tits-unlock-method='key']"));
    assert.ok(doc.querySelector("[data-tits-unlock-method='gm-force']"));

    // Key unlock succeeds using MasterKeycard in vanilla storage
    doc.querySelector("[data-tits-unlock-method='key']").click();
    assert.equal(app.wardrobe.isSlotLocked("pc", "accessory"), false);

    // Mechanical lock shows lockpick and hides hack
    app.wardrobe.equipItem("pc", {
      id: "mech_cuffs",
      name: "Steel Cuffs",
      slot: "accessory",
      lock: {
        locked: true,
        lockedBy: "warden",
        lockType: "mechanical",
        dc: 14,
      },
    });
    app.wardrobeDrawer.render();
    doc.querySelector("[data-tits-slot-unlock='accessory']").click();
    assert.ok(doc.querySelector("[data-tits-unlock-method='lockpick']"));
    assert.equal(doc.querySelector("[data-tits-unlock-method='hack']"), null, "mechanical lock must hide hack");
    assert.ok(doc.querySelector("[data-tits-unlock-method='force']"));
    doc.querySelector("[data-tits-unlock-method='gm-force']").click();
    assert.equal(app.wardrobe.isSlotLocked("pc", "accessory"), false);

    // Crew check evaluation
    app.wardrobe.registerItem("syri", {
      id: "syri_bikini",
      name: "Micro Bikini",
      slot: "armor",
      tags: ["expose:chest", "swimwear"],
    });
    app.wardrobeDrawer.setActiveOwner("syri");
    doc.querySelector("[data-tits-crew-request-btn='true']").click();
    const crewCheck = doc.querySelector("[data-tits-crew-check-result='true']");
    assert.ok(crewCheck);
    assert.ok(crewCheck.textContent.includes("CONDITIONAL") || crewCheck.textContent.includes("ACCEPT"));

    // 4. LedgerDrawer: MMORPG full-screen views + private vs mark visibility badges & GM add/edit/delete
    app.ledger.upsertItem({ id: "it_1", name: "Data Pad", category: "key", description: "Encrypted pad" });
    app.ledger.upsertEffect({ id: "ef_1", name: "Caffeine Boost", description: "Alertness", durationMinutes: 120 }, 100);
    app.ledger.upsertQuest({ id: "q_1", title: "Find Key", status: "active", description: "Search dock" });
    app.ledgerDrawer.show("items");
    assert.ok(doc.querySelector("[data-tits-ledger-view='items']"));
    app.ledgerDrawer.show("effects");
    assert.ok(doc.querySelector("[data-tits-ledger-view='effects']"));
    app.ledgerDrawer.show("quests");
    assert.ok(doc.querySelector("[data-tits-ledger-view='quests']"));

    app.ledger.upsertTrait({ id: "t_priv", name: "Secret Pact", visibility: "private" });
    app.ledger.upsertTrait({ id: "t_mark", name: "Glow Brand", visibility: "mark", visibleTo: "party" });
    app.ledgerDrawer.show("traits");
    assert.ok(doc.querySelector("[data-tits-ledger-view='traits']"));
    assert.ok(doc.querySelector("[data-tits-visibility-badge='private']"));
    assert.ok(doc.querySelector("[data-tits-visibility-badge='mark']"));

    // GM Add & Delete
    doc.querySelector("[data-tits-ledger-add='true']").click();
    doc.querySelector("[data-tits-ledger-field='name']").value = "Star Tattoo";
    doc.querySelector("[data-tits-ledger-save='true']").click();
    assert.equal(app.ledger.listTraits().length, 3);
    const delButtons = doc.querySelectorAll("[data-tits-ledger-delete]");
    assert.ok(delButtons.length >= 3);
    delButtons[0].click();
    assert.equal(app.ledger.listTraits().length, 2);

    // 5. InspectorModal: temporary inline edit & one-shot resend without mutating saved preset
    const origPresetSnapshot = JSON.stringify(app.getConfigState().presets.default);
    app.openInspectorForCurrent("Inspect draft", ["syri"]);
    const inspModal = doc.querySelector("[data-tits-modal='request-inspector']");
    assert.ok(inspModal);
    const msgInput0 = doc.querySelector("[data-tits-inspector-msg-input='0']");
    assert.ok(msgInput0);
    msgInput0.value = "TEMPORARY ONE-SHOT OVERRIDE";
    msgInput0.dispatchEvent({ type: "input", target: msgInput0 });
    const prevCalls = world.chatCalls.length;
    doc.querySelector("[data-tits-inspector-resend='true']").click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(world.chatCalls.length, prevCalls + 1);
    assert.equal(world.chatCalls[world.chatCalls.length - 1].messages[0].content, "TEMPORARY ONE-SHOT OVERRIDE");
    assert.equal(JSON.stringify(app.getConfigState().presets.default), origPresetSnapshot);
    app.inspectorModal.close();

    // 6. StudioModal & HypaMemory Management Modal
    doc.dispatchEvent({ type: "keydown", key: "F9" });
    assert.equal(app.studioModal.isVisible(), true);
    assert.ok(doc.querySelector("[data-tits-studio-tab='chatbot']"));
    assert.ok(doc.querySelector("[data-tits-studio-tab='persona']"));
    assert.ok(doc.querySelector("[data-tits-studio-tab='hypav3']"));
    assert.ok(doc.querySelector("[data-tits-studio-tab='inspector']"));
    assert.ok(doc.querySelector("[data-tits-studio-tab='profiles']"));
    assert.ok(doc.querySelector("[data-tits-studio-tab='diagnostics']"));

    // Switch to HypaV3 tab and open HypaMemory Management Modal
    doc.querySelector("[data-tits-studio-tab='hypav3']").click();
    assert.ok(doc.querySelector("[data-tits-studio-hypa-sum-prompt='true']"));
    doc.querySelector("[data-tits-studio-hypa-manage='true']").click();
    const hypaModal = doc.querySelector("[data-tits-modal='hypa-management']");
    assert.ok(hypaModal, "HypaMemory Management Modal must open");
    assert.ok(doc.querySelector("[data-tits-hypa-summarize-now='true']"));
    assert.ok(doc.querySelector("[data-tits-hypa-rebuild-index='true']"));
    doc.querySelector("[data-tits-hypa-summarize-now='true']").click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(app.hypaV3.getCharacterData("syri").summaries.length, 1);

    // Pin Important + Rebuild Local Index
    doc.querySelector("[data-tits-hypa-pin='0']").click();
    assert.equal(app.hypaV3.getCharacterData("syri").summaries[0].isImportant, true);
    doc.querySelector("[data-tits-hypa-rebuild-index='true']").click();

    // Escape closes active Studio modal
    doc.dispatchEvent({ type: "keydown", key: "Escape" });
    assert.equal(app.studioModal.isVisible(), false);

    // Alt+W / Alt+L hotkeys toggle drawers
    doc.dispatchEvent({ type: "keydown", key: "w", altKey: true });
    assert.equal(app.wardrobeDrawer.isVisible(), false); // was open, toggled closed
    doc.dispatchEvent({ type: "keydown", key: "l", altKey: true });
    assert.equal(app.ledgerDrawer.isVisible(), false); // was open, toggled closed

    app.destroy();
  });

  it("keeps lastInspectorPayload isolated from aux/HypaV3 calls and updates it on NPC First", async () => {
    const world = createMockTiTSWorld();
    const origCompleteChat = world.titsAI.completeChat;
    world.titsAI.completeChat = async (requestId, messages, opts) => {
      world.chatCalls.push({ requestId, messages, opts });
      if (opts && opts.role === "aux") {
        return { ok: true, text: "<tits_delta>[]</tits_delta>" };
      }
      return { ok: true, text: "Main RP reply for " + (messages[messages.length - 1]?.content || "") };
    };

    const app = await Bootstrap.init({
      win: world.win,
      document: world.document,
      titsAI: world.titsAI,
      pollIntervalMs: 0,
    });
    const doc = world.document;

    // Switch to aux extraction mode so every main turn also fires an aux call
    app.getConfigState().settings.stateExtractionMode = "aux";

    // Enter chat and send a main user turn
    doc.dispatchEvent({ type: "keydown", key: "F8" });
    app.chatBar.setInputValue("UniqueMainPromptToken");
    doc.querySelector("[data-tits-chat-ctrl='send']").click();
    await new Promise((r) => setTimeout(r, 20));

    // Both main and aux calls ran
    assert.equal(world.chatCalls.length, 2);
    assert.equal(world.chatCalls[0].opts.role, "main");
    assert.equal(world.chatCalls[1].opts.role, "aux");

    // Inspector payload must reflect the main turn, NOT the aux extraction call
    const afterSend = app.getLastInspectorPayload();
    assert.ok(
      afterSend.messages.some((m) => String(m.content || "").includes("UniqueMainPromptToken")),
      "lastInspectorPayload.messages must retain main RP prompt"
    );
    assert.ok(
      !afterSend.messages.some((m) => String(m.content || "").includes("Extract any state changes")),
      "aux extraction prompt must not overwrite lastInspectorPayload"
    );
    assert.ok(Array.isArray(afterSend.trace) && afterSend.trace.length > 0);
    assert.ok(Array.isArray(afterSend.warnings));
    assert.ok(String(afterSend.lastResponse?.text || "").startsWith("Main RP reply"));

    // Also run a HypaV3 aux summarize call through StudioModal
    doc.dispatchEvent({ type: "keydown", key: "F9" });
    doc.querySelector("[data-tits-studio-tab='hypav3']").click();
    doc.querySelector("[data-tits-studio-hypa-manage='true']").click();
    doc.querySelector("[data-tits-hypa-summarize-now='true']").click();
    await new Promise((r) => setTimeout(r, 20));
    doc.dispatchEvent({ type: "keydown", key: "Escape" });

    assert.equal(world.chatCalls[world.chatCalls.length - 1].opts.role, "aux");
    const afterHypaAux = app.getLastInspectorPayload();
    assert.ok(
      afterHypaAux.messages.some((m) => String(m.content || "").includes("UniqueMainPromptToken")),
      "HypaV3 aux call must not overwrite lastInspectorPayload"
    );
    assert.ok(String(afterHypaAux.lastResponse?.text || "").startsWith("Main RP reply"));

    // Clear chat log & trigger NPC First -> lastInspectorPayload must update with NPC First prompt + trace/warnings
    app.hypaV3.resetAll();
    const prevTrace = afterHypaAux.trace;
    doc.querySelector("[data-tits-chat-ctrl='npc-first']").click();
    await new Promise((r) => setTimeout(r, 20));

    const afterNpcFirst = app.getLastInspectorPayload();
    assert.ok(
      !afterNpcFirst.messages.some((m) => String(m.content || "").includes("UniqueMainPromptToken")),
      "NPC First must replace stale onSend messages in lastInspectorPayload"
    );
    assert.ok(
      afterNpcFirst.messages.some((m) =>
        String(m.content || "").includes("Initiate the conversation in character")
      ),
      "NPC First prompt hint must appear in lastInspectorPayload.messages"
    );
    assert.notEqual(afterNpcFirst.trace, prevTrace, "NPC First must update trace");
    assert.ok(Array.isArray(afterNpcFirst.trace) && afterNpcFirst.trace.length > 0);
    assert.ok(Array.isArray(afterNpcFirst.warnings));

    world.titsAI.completeChat = origCompleteChat;
    app.destroy();
  });

  it("supports unified PC profile format migration and Location × Category Character Picker", async () => {
    const RisuPromptEngine = require("../src/core/risu-prompt-engine.js");
    const legacyPreset = RisuPromptEngine.createDefaultPreset();
    const liveBlk = legacyPreset.promptTemplate.find((b) => b.name === "TiTS Live Context");
    liveBlk.text = RisuPromptEngine.LEGACY_LIVE_CONTEXT_TEXT;
    assert.equal(RisuPromptEngine.migrateDefaultLiveContextBlock(legacyPreset), true);
    assert.ok(liveBlk.text.includes("=== [PLAYER CHARACTER: {{user}}] ==="));
    assert.ok(liveBlk.text.includes("=== [CREW OUTFITS] ==="));

    // Custom user-edited Live Context must NOT be overwritten by migration
    liveBlk.text = "CUSTOM USER LIVE CONTEXT";
    assert.equal(RisuPromptEngine.migrateDefaultLiveContextBlock(legacyPreset), false);
    assert.equal(liveBlk.text, "CUSTOM USER LIVE CONTEXT");

    const world = createMockTiTSWorld();
    const origGetConfig = world.titsAI.getConfig;
    const origLoadProfiles = world.titsAI.loadProfiles;
    const oldCfg = await origGetConfig();
    oldCfg.presets.default.promptTemplate.find((b) => b.name === "TiTS Live Context").text =
      RisuPromptEngine.LEGACY_LIVE_CONTEXT_TEXT;
    world.titsAI.getConfig = async () => oldCfg;
    world.titsAI.loadProfiles = async () => ({
      profiles: {
        amber: { charId: "amber", crewFlags: ["AMBER_CREWMEMBER"], base: { displayName: "Amber", location: "Mhen'ga", role: "Potential Crew" } },
        tivf: { charId: "tivf", category: "Persistent NPC", primaryLocation: "Zheng Shi", base: { displayName: "Tivf", location: "Zheng Shi" } },
        boss1: { charId: "boss1", primaryLocation: "Tarkus", base: { displayName: "Iron Warden", role: "Sector Boss" } },
        shock_hopper: { charId: "shock_hopper", primaryLocation: "Zheng Shi", base: { displayName: "Shock Hopper", role: "Generic Enemy" } },
      },
    });

    const app = await Bootstrap.init({
      win: world.win,
      document: world.document,
      titsAI: world.titsAI,
      pollIntervalMs: 0,
    });
    const doc = world.document;

    // Inspect prompt confirms unified PC profile format
    const insp = app.openInspectorForCurrent("Hello", ["amber"]);
    const liveMsg = app.getLastInspectorPayload().messages.find((m) =>
      String(m.content || "").includes("=== [PLAYER CHARACTER:")
    );
    assert.ok(liveMsg, "TiTS Live Context must use unified NPC-like PLAYER CHARACTER block");
    assert.ok(liveMsg.content.includes("Appearance:"));
    assert.ok(liveMsg.content.includes("Equipped Outfit:"));
    assert.ok(liveMsg.content.includes("Status & Stats:"));
    assert.ok(liveMsg.content.includes("Race: Human"));
    assert.ok(liveMsg.content.includes("=== [CREW OUTFITS] ==="));
    app.inspectorModal.close();

    // Character Picker Modal filters by Location and groups cleanly by Category
    doc.dispatchEvent({ type: "keydown", key: "F8" });
    doc.querySelector("[data-tits-chat-ctrl='browse-speakers']").click();
    assert.ok(doc.querySelector("[data-tits-modal='character-picker']"));
    assert.ok(doc.querySelector("[data-tits-picker-location='Zheng Shi']"));
    doc.querySelector("[data-tits-picker-location='Zheng Shi']").click();
    assert.ok(doc.querySelector("[data-tits-picker-char='tivf']"));
    assert.ok(doc.querySelector("[data-tits-picker-char='shock_hopper']"));
    assert.equal(doc.querySelector("[data-tits-picker-char='amber']"), null);
    assert.ok(doc.querySelector("[data-tits-picker-section='Persistent NPC']"));
    assert.ok(doc.querySelector("[data-tits-picker-section='Generic Enemy']"));

    // Select category filter and pick character
    doc.querySelector("[data-tits-picker-category='Generic Enemy']").click();
    assert.equal(doc.querySelector("[data-tits-picker-char='tivf']"), null);
    doc.querySelector("[data-tits-picker-char='shock_hopper']").click();
    assert.equal(app.chatBar.getPrimaryCharId(), "shock_hopper");
    assert.equal(app.chatBar.isPickerOpen(), false);

    // Group invite mode via picker
    doc.querySelector("[data-tits-chat-ctrl='group']").click();
    doc.querySelector("[data-tits-picker-location='All']").click();
    doc.querySelector("[data-tits-picker-category='All']").click();
    doc.querySelector("[data-tits-group-char='amber']").click();
    assert.ok(app.chatBar.getParticipants().includes("amber"));
    assert.ok(app.chatBar.getParticipants().includes("shock_hopper"));
    doc.querySelector("[data-tits-picker-done='true']").click();

    world.titsAI.getConfig = origGetConfig;
    world.titsAI.loadProfiles = origLoadProfiles;
    app.destroy();
  });
});
