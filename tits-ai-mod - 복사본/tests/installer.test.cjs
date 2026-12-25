"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const Module = require("node:module");

const REPO_ROOT = path.resolve(__dirname, "..");
const { CredentialStore, VALID_SLOTS } = require(path.join(REPO_ROOT, "src", "main", "credentials.cjs"));
const { SnapshotStore, DEFAULT_MAX_RETENTION } = require(path.join(REPO_ROOT, "src", "main", "snapshot-store.cjs"));

const EXPECTED_RENDERER_SCRIPTS = [
  "./tits-ai-mod/src/core/extension-registry.js",
  "./tits-ai-mod/src/core/condition-eval.js",
  "./tits-ai-mod/src/core/local-retrieval.js",
  "./tits-ai-mod/src/core/profile-compiler.js",
  "./tits-ai-mod/src/core/hypav3-engine.js",
  "./tits-ai-mod/src/core/wardrobe-store.js",
  "./tits-ai-mod/src/core/world-ledger.js",
  "./tits-ai-mod/src/core/risu-prompt-engine.js",
  "./tits-ai-mod/src/core/session-controller.js",
  "./tits-ai-mod/src/adapter/state-reader.js",
  "./tits-ai-mod/src/adapter/wardrobe-watcher.js",
  "./tits-ai-mod/src/adapter/scene-detector.js",
  "./tits-ai-mod/src/adapter/ui-adapter.js",
  "./tits-ai-mod/src/adapter/save-hook.js",
  "./tits-ai-mod/src/ui/hud-toolbar.js",
  "./tits-ai-mod/src/ui/chat-bar.js",
  "./tits-ai-mod/src/ui/wardrobe-drawer.js",
  "./tits-ai-mod/src/ui/ledger-drawer.js",
  "./tits-ai-mod/src/ui/inspector-modal.js",
  "./tits-ai-mod/src/ui/studio-modal.js",
  "./tits-ai-mod/src/adapter/bootstrap.js",
];

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMockTiTSGame(rootDir) {
  const appDir = path.join(rootDir, "resources", "app");
  const gameDataDir = path.join(rootDir, "GameData");
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(gameDataDir, { recursive: true });

  const mainJs = 'const { app } = require("electron");\napp.whenReady().then(() => {});\n';
  const preloadJs = 'const { contextBridge } = require("electron");\ncontextBridge.exposeInMainWorld("electronAPI", {});\n';
  const indexHtml =
    '<!doctype html><html><head><script defer="defer" src="./main.a8268763.js"></script></head><body><div id="app"></div></body></html>';
  const pkgJson = JSON.stringify({ name: "tits", version: "0.9.170", main: "main.js" }, null, 2);
  const mainBundle = "/* webpack main bundle */\nwindow.game={};";
  const contentBundle = "/* webpack content_follower */\n";
  const saveFile = JSON.stringify({ days: 3, hours: 10, minutes: 15, pc: { short: "Cap" } });

  fs.writeFileSync(path.join(appDir, "main.js"), mainJs, "utf8");
  fs.writeFileSync(path.join(appDir, "preload.js"), preloadJs, "utf8");
  fs.writeFileSync(path.join(appDir, "index.html"), indexHtml, "utf8");
  fs.writeFileSync(path.join(appDir, "package.json"), pkgJson, "utf8");
  fs.writeFileSync(path.join(appDir, "main.a8268763.js"), mainBundle, "utf8");
  fs.writeFileSync(path.join(appDir, "content_follower.js"), contentBundle, "utf8");
  fs.writeFileSync(path.join(gameDataDir, "save1.json"), saveFile, "utf8");

  return {
    rootDir,
    appDir,
    gameDataDir,
    hashes: {
      "main.js": sha256(fs.readFileSync(path.join(appDir, "main.js"))),
      "preload.js": sha256(fs.readFileSync(path.join(appDir, "preload.js"))),
      "index.html": sha256(fs.readFileSync(path.join(appDir, "index.html"))),
      "main.a8268763.js": sha256(fs.readFileSync(path.join(appDir, "main.a8268763.js"))),
      "content_follower.js": sha256(fs.readFileSync(path.join(appDir, "content_follower.js"))),
      "save1.json": sha256(fs.readFileSync(path.join(gameDataDir, "save1.json"))),
    },
  };
}

function runInstaller(args) {
  return spawnSync("python", [path.join(REPO_ROOT, "install.py")].concat(args), {
    encoding: "utf8",
    env: Object.assign({}, process.env, { PYTHONUTF8: "1" }),
  });
}

test("install.py: clean install, exact 21 RENDERER_SCRIPTS, idempotent reinstall, status, and byte-exact uninstall", () => {
  const tmp = makeTempDir("tits-mock-game-");
  try {
    const mock = createMockTiTSGame(tmp);

    // 1. Clean install
    const res1 = runInstaller(["install", mock.rootDir]);
    assert.equal(res1.status, 0, res1.stderr || res1.stdout);

    const backupDir = path.join(mock.appDir, ".tits-ai-mod-backup");
    const manifestPath = path.join(backupDir, "manifest.json");
    assert.ok(fs.existsSync(manifestPath), "manifest.json should exist");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.files["main.js"].sha256, mock.hashes["main.js"]);
    assert.equal(manifest.files["preload.js"].sha256, mock.hashes["preload.js"]);
    assert.equal(manifest.files["index.html"].sha256, mock.hashes["index.html"]);

    // Verify 21 scripts in exact order in index.html
    const patchedHtml = fs.readFileSync(path.join(mock.appDir, "index.html"), "utf8");
    const scriptMatches = Array.from(patchedHtml.matchAll(/<script defer="defer" src="([^"]+)"><\/script>/g)).map(
      (m) => m[1]
    );
    // First is vanilla ./main.a8268763.js, followed by exact 21 mod scripts
    assert.deepEqual(scriptMatches.slice(1), EXPECTED_RENDERER_SCRIPTS);

    // Verify mod payload copied
    assert.ok(fs.existsSync(path.join(mock.appDir, "tits-ai-mod", "src", "main", "credentials.cjs")));
    assert.ok(fs.existsSync(path.join(mock.appDir, "tits-ai-mod", "src", "main", "snapshot-store.cjs")));
    assert.ok(fs.existsSync(path.join(mock.appDir, "tits-ai-mod", "src", "preload", "bridge.cjs")));

    // Verify bundles and saves untouched
    assert.equal(sha256(fs.readFileSync(path.join(mock.appDir, "main.a8268763.js"))), mock.hashes["main.a8268763.js"]);
    assert.equal(
      sha256(fs.readFileSync(path.join(mock.appDir, "content_follower.js"))),
      mock.hashes["content_follower.js"]
    );
    assert.equal(sha256(fs.readFileSync(path.join(mock.gameDataDir, "save1.json"))), mock.hashes["save1.json"]);

    // 2. Status check
    const statusRes = runInstaller(["status", mock.rootDir]);
    assert.equal(statusRes.status, 0, statusRes.stderr || statusRes.stdout);
    assert.match(statusRes.stdout, /INSTALLED/);

    // 3. Idempotent reinstall: must not duplicate blocks or overwrite pristine backup
    const res2 = runInstaller(["install", mock.rootDir]);
    assert.equal(res2.status, 0, res2.stderr || res2.stdout);
    const patchedMain2 = fs.readFileSync(path.join(mock.appDir, "main.js"), "utf8");
    const patchedPreload2 = fs.readFileSync(path.join(mock.appDir, "preload.js"), "utf8");
    const patchedHtml2 = fs.readFileSync(path.join(mock.appDir, "index.html"), "utf8");
    assert.equal((patchedMain2.match(/TITS_AI_MOD_START/g) || []).length, 1);
    assert.equal((patchedPreload2.match(/TITS_AI_MOD_START/g) || []).length, 1);
    assert.equal((patchedHtml2.match(/TITS_AI_MOD_START/g) || []).length, 1);
    assert.equal(sha256(fs.readFileSync(path.join(backupDir, "main.js"))), mock.hashes["main.js"]);

    // 4. Byte-exact uninstall
    const unRes = runInstaller(["uninstall", mock.rootDir]);
    assert.equal(unRes.status, 0, unRes.stderr || unRes.stdout);
    assert.equal(sha256(fs.readFileSync(path.join(mock.appDir, "main.js"))), mock.hashes["main.js"]);
    assert.equal(sha256(fs.readFileSync(path.join(mock.appDir, "preload.js"))), mock.hashes["preload.js"]);
    assert.equal(sha256(fs.readFileSync(path.join(mock.appDir, "index.html"))), mock.hashes["index.html"]);
    assert.ok(!fs.existsSync(backupDir), ".tits-ai-mod-backup should be removed");
    assert.ok(!fs.existsSync(path.join(mock.appDir, "tits-ai-mod")), "tits-ai-mod dir should be removed");
    assert.equal(sha256(fs.readFileSync(path.join(mock.appDir, "main.a8268763.js"))), mock.hashes["main.a8268763.js"]);
    assert.equal(sha256(fs.readFileSync(path.join(mock.gameDataDir, "save1.json"))), mock.hashes["save1.json"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("credentials.cjs: main/aux/shared slots, DPAPI persistence, sessionOnly fallback, and token resolution", () => {
  const tmp = makeTempDir("tits-creds-");
  try {
    assert.deepEqual(VALID_SLOTS, ["main", "aux", "shared"]);
    const credFile = path.join(tmp, "credentials.enc.json");

    // Mock DPAPI available
    const mockDpapi = {
      isEncryptionAvailable: () => true,
      encryptString: (txt) => Buffer.from("dpapi:" + txt, "utf8").toString("base64"),
      decryptString: (b64) => {
        const s = Buffer.from(b64, "base64").toString("utf8");
        assert.ok(s.startsWith("dpapi:"));
        return s.slice(6);
      },
    };

    const store1 = new CredentialStore(credFile, { dpapi: mockDpapi });
    const rMain = store1.setToken("main", "tok-main-123");
    assert.equal(rMain.sessionOnly, false);
    const rAux = store1.setToken("aux", "tok-aux-456");
    assert.equal(rAux.sessionOnly, false);
    const rShared = store1.setToken("shared", "tok-shared-789", { sessionOnly: true });
    assert.equal(rShared.sessionOnly, true);

    assert.equal(store1.getToken("main"), "tok-main-123");
    assert.equal(store1.getToken("aux"), "tok-aux-456");
    assert.equal(store1.getToken("shared"), "tok-shared-789");

    // Reload from disk: main & aux persist via DPAPI, shared was sessionOnly
    const store2 = new CredentialStore(credFile, { dpapi: mockDpapi });
    assert.equal(store2.getToken("main"), "tok-main-123");
    assert.equal(store2.getToken("aux"), "tok-aux-456");
    assert.equal(store2.getToken("shared"), "");

    // Fallback order: aux -> shared -> main, main -> shared
    store2.clearToken("aux");
    assert.deepEqual(store2.resolveToken("aux"), { token: "tok-main-123", resolvedSlot: "main" });
    store2.setToken("shared", "tok-shared-disk");
    assert.deepEqual(store2.resolveToken("aux"), { token: "tok-shared-disk", resolvedSlot: "shared" });
    assert.deepEqual(store2.resolveToken("main"), { token: "tok-main-123", resolvedSlot: "main" });
    store2.clearToken("main");
    assert.deepEqual(store2.resolveToken("main"), { token: "tok-shared-disk", resolvedSlot: "shared" });

    // Unavailable DPAPI falls back automatically to sessionOnly
    const noDpapiStore = new CredentialStore(path.join(tmp, "no-dpapi.json"), {
      dpapi: {
        isEncryptionAvailable: () => false,
        encryptString: () => {
          throw new Error("unavailable");
        },
        decryptString: () => {
          throw new Error("unavailable");
        },
      },
    });
    const fallbackRes = noDpapiStore.setToken("main", "mem-only-secret");
    assert.equal(fallbackRes.saved, true);
    assert.equal(fallbackRes.sessionOnly, true);
    assert.equal(noDpapiStore.getToken("main"), "mem-only-secret");
    assert.equal(noDpapiStore.getStatus().dpapiAvailable, false);
    assert.deepEqual(noDpapiStore.getStatus().sessionOnlySlots, ["main"]);

    assert.throws(() => store2.setToken("invalid", "x"), /Invalid token slot/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("snapshot-store.cjs: composite (slotKey, fingerprint), .bak recovery, retention cap 50, export/import/deleteBySlot", () => {
  const tmp = makeTempDir("tits-snaps-");
  try {
    const store = new SnapshotStore(tmp);
    assert.equal(DEFAULT_MAX_RETENTION, 50);

    // Composite (slotKey, fingerprint) collision avoidance (same fingerprint after Return)
    store.saveSnapshot({
      fingerprint: "fp_same_time",
      slotKey: "manual_1",
      source: "save",
      meta: { charName: "Cap", days: 5 },
      state: { slotLabel: "slot1", turns: 2 },
    });
    store.saveSnapshot({
      fingerprint: "fp_same_time",
      slotKey: "manual_2",
      source: "save",
      meta: { charName: "Cap", days: 5 },
      state: { slotLabel: "slot2", turns: 7 },
    });

    const loaded1 = store.loadSnapshot({ fingerprint: "fp_same_time", slotKey: "manual_1" });
    const loaded2 = store.loadSnapshot({ fingerprint: "fp_same_time", slotKey: "manual_2" });
    assert.equal(loaded1.state.slotLabel, "slot1");
    assert.equal(loaded2.state.slotLabel, "slot2");

    // Fingerprint-only fallback (file import without slotKey)
    const fallbackLoaded = store.loadSnapshot({ fingerprint: "fp_same_time" });
    assert.ok(fallbackLoaded && fallbackLoaded.fingerprint === "fp_same_time");

    // Overwrite manual_1 and verify .bak recovery if primary snapshot file is corrupted
    const saveRes = store.saveSnapshot({
      fingerprint: "fp_same_time",
      slotKey: "manual_1",
      source: "save",
      state: { slotLabel: "slot1_v2", turns: 9 },
    });
    const snapFile = path.join(store.snapshotsDir, saveRes.file);
    assert.ok(fs.existsSync(snapFile + ".bak"), ".bak file should exist after overwrite");
    fs.writeFileSync(snapFile, "{CORRUPT JSON", "utf8");
    const recovered = store.loadSnapshot({ fingerprint: "fp_same_time", slotKey: "manual_1" });
    assert.equal(recovered.state.slotLabel, "slot1");

    // Corrupt snapshot-index.json and verify index .bak recovery on reload
    fs.writeFileSync(store.indexPath, "{CORRUPT INDEX", "utf8");
    const storeReloaded = new SnapshotStore(tmp);
    assert.ok(storeReloaded.listSnapshots().length >= 2);

    // deleteBySlot removes only manual_1, leaving manual_2 intact
    const delRes = storeReloaded.deleteBySlot({ slotKey: "1", isAutosave: false });
    assert.equal(delRes.deleted, true);
    assert.equal(delRes.slotKey, "manual_1");
    assert.equal(storeReloaded.loadSnapshot({ fingerprint: "fp_same_time", slotKey: "manual_1" }), null);
    assert.equal(storeReloaded.loadSnapshot({ fingerprint: "fp_same_time", slotKey: "manual_2" }).state.slotLabel, "slot2");

    // Export & import bundle
    const bundle = storeReloaded.exportAll();
    assert.equal(bundle.format, "tits-ai-mod-bundle");
    assert.equal(bundle.count, 1);

    const tmp2 = makeTempDir("tits-snaps-import-");
    try {
      const storeImported = new SnapshotStore(tmp2);
      const impRes = storeImported.importBundle(bundle);
      assert.equal(impRes.imported, 1);
      assert.equal(
        storeImported.loadSnapshot({ fingerprint: "fp_same_time", slotKey: "manual_2" }).state.slotLabel,
        "slot2"
      );
    } finally {
      fs.rmSync(tmp2, { recursive: true, force: true });
    }

    // Autosave / orphan retention cap of 50
    for (let i = 0; i < 60; i++) {
      storeReloaded.saveSnapshot({
        fingerprint: "auto_fp_" + i,
        slotKey: "autosave_" + (i % 5),
        source: "autosave",
        savedAt: 100000 + i,
        state: { idx: i },
      });
    }
    const allSnaps = storeReloaded.listSnapshots();
    const autosaveOrOrphan = allSnaps.filter((e) => e.slotKey !== "manual_2");
    assert.equal(autosaveOrOrphan.length, 50);
    // Oldest (0..9) should be pruned; newest (59) must remain; manual_2 must remain
    assert.equal(storeReloaded.loadSnapshot({ fingerprint: "auto_fp_0", slotKey: "autosave_0" }), null);
    assert.equal(storeReloaded.loadSnapshot({ fingerprint: "auto_fp_59", slotKey: "autosave_4" }).state.idx, 59);
    assert.equal(storeReloaded.loadSnapshot({ fingerprint: "fp_same_time", slotKey: "manual_2" }).state.slotLabel, "slot2");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("bridge.cjs: contextBridge exposes window.titsAI with all SPEC §4.1 methods and IPC channels", () => {
  const invoked = [];
  let exposedName = null;
  let exposedApi = null;

  const mockElectron = {
    contextBridge: {
      exposeInMainWorld: (name, api) => {
        exposedName = name;
        exposedApi = api;
      },
    },
    ipcRenderer: {
      invoke: (channel, payload) => {
        invoked.push({ channel, payload });
        return Promise.resolve({ ok: true, channel, payload });
      },
    },
  };

  const bridgePath = path.join(REPO_ROOT, "src", "preload", "bridge.cjs");
  delete require.cache[bridgePath];
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return mockElectron;
    return origLoad.apply(this, arguments);
  };
  try {
    require(bridgePath);
  } finally {
    Module._load = origLoad;
  }

  assert.equal(exposedName, "titsAI");
  assert.equal(exposedApi.version, "1.0.0");

  const expectedMethods = [
    "getConfig",
    "saveConfig",
    "setToken",
    "copilotStartAuth",
    "copilotPollAuth",
    "listModels",
    "completeChat",
    "cancelRequest",
    "importRisupFile",
    "exportRisupFile",
    "importHypaPreset",
    "exportHypaPreset",
    "loadProfiles",
    "saveUserProfile",
    "saveSnapshot",
    "loadSnapshot",
    "deleteSlotSnapshot",
    "listSnapshots",
    "exportSnapshots",
    "importSnapshots",
    "openDataDir",
  ];
  for (const m of expectedMethods) {
    assert.equal(typeof exposedApi[m], "function", `missing bridge method ${m}`);
  }

  exposedApi.getConfig();
  exposedApi.saveConfig({ a: 1 });
  exposedApi.setToken("aux", "tok", { sessionOnly: true });
  exposedApi.copilotStartAuth();
  exposedApi.copilotPollAuth("dev123", { slot: "shared", sessionOnly: false });
  exposedApi.listModels("aux", { kind: "openai" });
  exposedApi.completeChat("req1", [{ role: "user", content: "hi" }], { role: "main" });
  exposedApi.cancelRequest("req1");
  exposedApi.importRisupFile();
  exposedApi.exportRisupFile({ name: "p" });
  exposedApi.importHypaPreset();
  exposedApi.exportHypaPreset({ name: "h" });
  exposedApi.loadProfiles();
  exposedApi.saveUserProfile({ charId: "anno" });
  exposedApi.saveSnapshot({ fingerprint: "fp1" });
  exposedApi.loadSnapshot({ fingerprint: "fp1" });
  exposedApi.deleteSlotSnapshot({ slotKey: "manual_1", isAutosave: false });
  exposedApi.listSnapshots();
  exposedApi.exportSnapshots();
  exposedApi.importSnapshots();
  exposedApi.openDataDir();

  assert.deepEqual(
    invoked.map((x) => x.channel),
    [
      "titsai:getConfig",
      "titsai:saveConfig",
      "titsai:setToken",
      "titsai:copilotStartAuth",
      "titsai:copilotPollAuth",
      "titsai:listModels",
      "titsai:completeChat",
      "titsai:cancelRequest",
      "titsai:importRisupFile",
      "titsai:exportRisupFile",
      "titsai:importHypaPreset",
      "titsai:exportHypaPreset",
      "titsai:loadProfiles",
      "titsai:saveUserProfile",
      "titsai:saveSnapshot",
      "titsai:loadSnapshot",
      "titsai:deleteSlotSnapshot",
      "titsai:listSnapshots",
      "titsai:exportSnapshots",
      "titsai:importSnapshots",
      "titsai:openDataDir",
    ]
  );
  assert.deepEqual(invoked[2].payload, { slot: "aux", token: "tok", sessionOnly: true });
  assert.deepEqual(invoked[4].payload, { deviceCode: "dev123", slot: "shared", sessionOnly: false });
});
