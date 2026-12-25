"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_MAX_RETENTION = 50;

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Immutable sidecar snapshot store bound to TiTS vanilla save fingerprints.
 * Never mutates vanilla save JSON.
 *
 * Supports:
 * - Atomic writes (.tmp -> renameSync) with .bak backup & automatic recovery
 * - Composite (slotKey, fingerprint) slotBindings to prevent slot collisions
 * - Fingerprint-only fallback for .json save imports/exports
 * - Autosave/orphan retention cap (default 50)
 */
class SnapshotStore {
  constructor(baseDir, opts) {
    const options = opts || {};
    this.baseDir = baseDir;
    this.snapshotsDir = path.join(baseDir, "snapshots");
    this.indexPath = path.join(baseDir, "snapshot-index.json");
    this.maxRetention =
      typeof options.maxRetention === "number" && options.maxRetention > 0
        ? Math.floor(options.maxRetention)
        : DEFAULT_MAX_RETENTION;
    fs.mkdirSync(this.snapshotsDir, { recursive: true });
    this._index = this._loadIndex();
  }

  static makeEntryKey(slotKey, fingerprint) {
    const fp = String(fingerprint || "").trim();
    const sk = slotKey ? String(slotKey).trim() : "";
    return sk ? "slot:" + sk + "::fp:" + fp : "fp:" + fp;
  }

  static isAutosaveSlot(slotKey) {
    return typeof slotKey === "string" && slotKey.indexOf("autosave_") === 0;
  }

  _readJsonWithBakFallback(filePath) {
    const candidates = [filePath, filePath + ".bak"];
    for (let i = 0; i < candidates.length; i++) {
      const p = candidates[i];
      if (!fs.existsSync(p)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        if (parsed && typeof parsed === "object") {
          return parsed;
        }
      } catch (_err) {
        // Fall through to .bak
      }
    }
    return null;
  }

  _writeJsonAtomicWithBak(filePath, dataObj) {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(filePath)) {
      try {
        // Only rotate to .bak if the existing primary file is valid JSON
        JSON.parse(fs.readFileSync(filePath, "utf8"));
        const bakTmp = filePath + ".bak.tmp";
        fs.copyFileSync(filePath, bakTmp);
        fs.renameSync(bakTmp, filePath + ".bak");
      } catch (_err) {
        // Preserve any previous valid .bak
      }
    }
    const tmp = filePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(dataObj, null, 2), "utf8");
    fs.renameSync(tmp, filePath);
  }

  _loadIndex() {
    const parsed = this._readJsonWithBakFallback(this.indexPath);
    if (parsed && parsed.entries && typeof parsed.entries === "object") {
      return {
        version: 1,
        entries: Object.assign({}, parsed.entries),
        slotBindings:
          parsed.slotBindings && typeof parsed.slotBindings === "object"
            ? Object.assign({}, parsed.slotBindings)
            : {},
      };
    }
    return { version: 1, entries: {}, slotBindings: {} };
  }

  _saveIndex() {
    this._writeJsonAtomicWithBak(this.indexPath, this._index);
  }

  _snapshotFilePath(entryKey) {
    const safeHash = crypto.createHash("sha256").update(entryKey).digest("hex").slice(0, 32);
    return path.join(this.snapshotsDir, safeHash + ".json");
  }

  _removeEntryFiles(entry) {
    const p = entry && entry.file ? path.join(this.snapshotsDir, entry.file) : this._snapshotFilePath(entry.key);
    const bak = p + ".bak";
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch (_err) {}
    }
    if (fs.existsSync(bak)) {
      try {
        fs.unlinkSync(bak);
      } catch (_err) {}
    }
  }

  _pruneRetention() {
    const activeManualKeys = {};
    const bindingKeys = Object.keys(this._index.slotBindings);
    for (let i = 0; i < bindingKeys.length; i++) {
      const sk = bindingKeys[i];
      const binding = this._index.slotBindings[sk];
      if (binding && binding.entryKey && !SnapshotStore.isAutosaveSlot(sk)) {
        activeManualKeys[binding.entryKey] = true;
      }
    }

    const prunable = [];
    const entryKeys = Object.keys(this._index.entries);
    for (let i = 0; i < entryKeys.length; i++) {
      const k = entryKeys[i];
      const entry = this._index.entries[k];
      if (!entry) continue;
      const isActiveManual = hasOwn(activeManualKeys, k);
      const isAutosave = entry.source === "autosave" || SnapshotStore.isAutosaveSlot(entry.slotKey);
      if (!isActiveManual || isAutosave) {
        prunable.push(entry);
      }
    }

    if (prunable.length <= this.maxRetention) {
      return;
    }

    prunable.sort(function (a, b) {
      const diff = (b.savedAt || 0) - (a.savedAt || 0);
      if (diff !== 0) return diff;
      return String(b.key).localeCompare(String(a.key));
    });

    const toRemove = prunable.slice(this.maxRetention);
    const removedSet = {};
    for (let i = 0; i < toRemove.length; i++) {
      const victim = toRemove[i];
      removedSet[victim.key] = true;
      this._removeEntryFiles(victim);
      delete this._index.entries[victim.key];
    }

    for (let i = 0; i < bindingKeys.length; i++) {
      const sk = bindingKeys[i];
      const binding = this._index.slotBindings[sk];
      if (binding && hasOwn(removedSet, binding.entryKey)) {
        delete this._index.slotBindings[sk];
      }
    }
  }

  saveSnapshot(payload) {
    const input = payload || {};
    const fp = input.fingerprint ? String(input.fingerprint).trim() : "";
    if (!fp) {
      throw new Error("saveSnapshot requires a non-empty fingerprint");
    }
    const sk = input.slotKey ? String(input.slotKey).trim() : null;
    const source = input.source || (SnapshotStore.isAutosaveSlot(sk) ? "autosave" : "save");
    const meta = input.meta && typeof input.meta === "object" ? Object.assign({}, input.meta) : {};
    const savedAt = typeof input.savedAt === "number" ? input.savedAt : Date.now();
    const entryKey = SnapshotStore.makeEntryKey(sk, fp);
    const filePath = this._snapshotFilePath(entryKey);

    const filePayload = {
      schemaVersion: 1,
      key: entryKey,
      fingerprint: fp,
      slotKey: sk,
      source: source,
      meta: meta,
      savedAt: savedAt,
      state: input.state,
    };

    this._writeJsonAtomicWithBak(filePath, filePayload);

    this._index.entries[entryKey] = {
      key: entryKey,
      file: path.basename(filePath),
      fingerprint: fp,
      slotKey: sk,
      source: source,
      meta: meta,
      savedAt: savedAt,
    };

    if (sk) {
      this._index.slotBindings[sk] = {
        slotKey: sk,
        fingerprint: fp,
        entryKey: entryKey,
        updatedAt: savedAt,
      };
    }

    this._pruneRetention();
    this._saveIndex();

    return {
      key: entryKey,
      fingerprint: fp,
      slotKey: sk,
      file: path.basename(filePath),
      savedAt: savedAt,
    };
  }

  loadSnapshot(payload) {
    const input = typeof payload === "string" ? { fingerprint: payload } : payload || {};
    const fp = input.fingerprint ? String(input.fingerprint).trim() : "";
    const sk = input.slotKey ? String(input.slotKey).trim() : "";

    // 1. Exact composite (slotKey, fingerprint) lookup — never cross-contaminate across distinct slots
    if (sk && fp) {
      const compositeKey = SnapshotStore.makeEntryKey(sk, fp);
      const entry = this._index.entries[compositeKey];
      const filePath = entry
        ? path.join(this.snapshotsDir, entry.file)
        : this._snapshotFilePath(compositeKey);
      const loaded = this._readJsonWithBakFallback(filePath);
      if (loaded) return loaded;
      return null;
    }

    // 2. Slot-only lookup when fingerprint is omitted
    if (sk && !fp) {
      const binding = this._index.slotBindings[sk];
      if (binding && binding.entryKey) {
        const entry = this._index.entries[binding.entryKey];
        const filePath = entry
          ? path.join(this.snapshotsDir, entry.file)
          : this._snapshotFilePath(binding.entryKey);
        const loaded = this._readJsonWithBakFallback(filePath);
        if (loaded) return loaded;
      }
      return null;
    }

    // 3. Fingerprint-only fallback when slotKey is omitted (e.g., .json file import/load)
    if (fp) {
      const matches = [];
      const keys = Object.keys(this._index.entries);
      for (let i = 0; i < keys.length; i++) {
        const entry = this._index.entries[keys[i]];
        if (entry && entry.fingerprint === fp) {
          matches.push(entry);
        }
      }
      matches.sort(function (a, b) {
        return (b.savedAt || 0) - (a.savedAt || 0);
      });
      for (let i = 0; i < matches.length; i++) {
        const filePath = path.join(this.snapshotsDir, matches[i].file);
        const loaded = this._readJsonWithBakFallback(filePath);
        if (loaded) return loaded;
      }
      // Also check unindexed fp-only path just in case
      const fpPath = this._snapshotFilePath(SnapshotStore.makeEntryKey(null, fp));
      const directLoaded = this._readJsonWithBakFallback(fpPath);
      if (directLoaded) return directLoaded;
    }

    return null;
  }

  deleteBySlot(payload) {
    const input = typeof payload === "string" ? { slotKey: payload } : payload || {};
    const rawSlotKey = input.slotKey ? String(input.slotKey).trim() : "";
    if (!rawSlotKey) {
      return { deleted: false, slotKey: "", removedKeys: [] };
    }

    let resolvedSlotKey = rawSlotKey;
    if (typeof input.isAutosave === "boolean" && !/^(autosave_|manual_)/.test(rawSlotKey)) {
      resolvedSlotKey = (input.isAutosave ? "autosave_" : "manual_") + rawSlotKey;
    }

    const hadBinding = hasOwn(this._index.slotBindings, resolvedSlotKey);
    if (hadBinding) {
      delete this._index.slotBindings[resolvedSlotKey];
    }

    const removedKeys = [];
    const entryKeys = Object.keys(this._index.entries);
    for (let i = 0; i < entryKeys.length; i++) {
      const k = entryKeys[i];
      const entry = this._index.entries[k];
      if (entry && entry.slotKey === resolvedSlotKey) {
        this._removeEntryFiles(entry);
        delete this._index.entries[k];
        removedKeys.push(k);
      }
    }

    if (hadBinding || removedKeys.length > 0) {
      this._saveIndex();
    }

    return {
      deleted: hadBinding || removedKeys.length > 0,
      slotKey: resolvedSlotKey,
      removedKeys: removedKeys,
    };
  }

  listSnapshots() {
    return Object.keys(this._index.entries)
      .map((k) => this._index.entries[k])
      .sort(function (a, b) {
        return (b.savedAt || 0) - (a.savedAt || 0);
      });
  }

  exportAll() {
    const snapshots = {};
    const keys = Object.keys(this._index.entries);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const meta = this._index.entries[key];
      const filePath = path.join(this.snapshotsDir, meta.file);
      const data = this._readJsonWithBakFallback(filePath);
      if (data) {
        snapshots[key] = data;
      }
    }
    return {
      format: "tits-ai-mod-bundle",
      version: 1,
      exportedAt: Date.now(),
      count: Object.keys(snapshots).length,
      slotBindings: Object.assign({}, this._index.slotBindings),
      snapshots: snapshots,
    };
  }

  importBundle(bundle) {
    if (!bundle || bundle.format !== "tits-ai-mod-bundle" || !bundle.snapshots || typeof bundle.snapshots !== "object") {
      throw new Error("Invalid tits-ai-mod snapshot bundle.");
    }
    let imported = 0;
    const keys = Object.keys(bundle.snapshots);
    for (let i = 0; i < keys.length; i++) {
      const snap = bundle.snapshots[keys[i]];
      if (!snap || typeof snap !== "object" || !snap.fingerprint || typeof snap.state === "undefined") {
        continue;
      }
      this.saveSnapshot({
        fingerprint: snap.fingerprint,
        slotKey: snap.slotKey || null,
        source: snap.source || "import",
        meta: snap.meta || {},
        savedAt: snap.savedAt,
        state: snap.state,
      });
      imported++;
    }
    return { imported: imported };
  }
}

module.exports = { SnapshotStore, DEFAULT_MAX_RETENTION };
