"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SnapshotStore } = require("../src/main/snapshot-store.cjs");
const { MemoryStore } = require("../src/core/memory-store.js");
const { SaveHook } = require("../src/adapter/save-hook.js");

test("SnapshotStore binds immutable snapshots to (savestamp, hash) and supports export/import", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coc2ai-snap-"));
  try {
    const store = new SnapshotStore(tmpDir);
    store.saveSnapshot({
      savestamp: 1700000001,
      hash: "abc123def456",
      source: "save",
      location: "HAWK_G32",
      timestamp: 420,
      state: { dynamicProfiles: { brint: { status: "Friend" } } },
    });
    store.saveSnapshot({
      savestamp: 1700000099,
      hash: "zzz999yyy888",
      source: "save",
      location: "WAYFORT_R1",
      timestamp: 900,
      state: { dynamicProfiles: { brint: { status: "Lover" } } },
    });

    const loadedA = store.loadSnapshot({ savestamp: 1700000001, hash: "abc123def456" });
    const loadedB = store.loadSnapshot({ savestamp: 1700000099, hash: "zzz999yyy888" });
    assert.equal(loadedA.state.dynamicProfiles.brint.status, "Friend");
    assert.equal(loadedB.state.dynamicProfiles.brint.status, "Lover");

    const bundle = store.exportBundle();
    assert.equal(bundle.count, 2);

    const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), "coc2ai-snap2-"));
    try {
      const store2 = new SnapshotStore(tmpDir2);
      const res = store2.importBundle(bundle);
      assert.equal(res.imported, 2);
      assert.equal(
        store2.loadSnapshot({ savestamp: 1700000099, hash: "zzz999yyy888" }).state.dynamicProfiles.brint.status,
        "Lover"
      );
    } finally {
      fs.rmSync(tmpDir2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("SaveHook WeakMap prevents 1000ms deferred checkpoint race condition without mutating vanilla saveObj", async () => {
  const saved = [];
  const mem = new MemoryStore();
  mem.setDynamicProfile("cait", { status: "Before-1s-State" });

  class MockSaveLoad {
    getSaveObject() {
      return { savestamp: 100, hash: "h100", currentLocation: "HAWK", timestamp: 50 };
    }
    getCheckpointBaseSaveObject() {
      return { savestamp: 200, currentLocation: "HAWK", timestamp: 60 };
    }
    getCheckpointDeferredSaveObject(base) {
      return { ...base, hash: "h200_deferred" };
    }
    async loadSaveObject() {
      return true;
    }
  }

  const mockWin = { SaveLoad: new MockSaveLoad(), currentLocation: "HAWK", timestamp: 60 };
  const mockBridge = {
    saveSnapshot: async (p) => {
      saved.push(p);
      return { key: `${p.savestamp}_${p.hash}` };
    },
    loadSnapshot: async ({ savestamp, hash }) => {
      const found = saved.find((s) => s.savestamp === savestamp && s.hash === hash);
      return found ? { state: found.state } : null;
    },
  };

  const hook = new SaveHook(mockWin, { bridge: mockBridge, memoryStore: mem });
  assert.equal(hook.install(), true);

  // Phase 1: base checkpoint captured
  const baseObj = mockWin.SaveLoad.getCheckpointBaseSaveObject();
  assert.equal(Object.keys(baseObj).includes("coc2ai"), false, "Vanilla baseObj must not be mutated");

  // Mutate AI memory DURING the 1000ms debounce window
  mem.setDynamicProfile("cait", { status: "After-1s-Mutated" });

  // Phase 2: deferred checkpoint completes
  const finalObj = mockWin.SaveLoad.getCheckpointDeferredSaveObject(baseObj);
  assert.equal(Object.keys(finalObj).includes("coc2ai"), false, "Vanilla finalObj must not be mutated");

  // Checkpoint sidecar MUST contain the state captured at Phase 1 ("Before-1s-State")
  assert.equal(saved.length, 1);
  assert.equal(saved[0].hash, "h200_deferred");
  assert.equal(saved[0].state.dynamicProfiles.cait.status, "Before-1s-State");

  // Loading that checkpoint restores "Before-1s-State"
  await mockWin.SaveLoad.loadSaveObject(finalObj);
  assert.equal(mem.getDynamicProfile("cait").status, "Before-1s-State");
});
