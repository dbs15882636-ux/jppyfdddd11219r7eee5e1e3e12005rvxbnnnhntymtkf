"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

/**
 * Immutable sidecar snapshot store bound to CoC2 vanilla save fingerprints.
 * Never mutates vanilla save JSON. Each save/autosave/checkpoint/dungeon backup
 * is keyed by its deterministic (savestamp, hash) fingerprint.
 */
class SnapshotStore {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.snapshotsDir = path.join(baseDir, "snapshots");
    this.indexPath = path.join(baseDir, "snapshot-index.json");
    fs.mkdirSync(this.snapshotsDir, { recursive: true });
    this._index = this._loadIndex();
  }

  static makeFingerprintKey(savestamp, hash) {
    const ts = String(savestamp || "0").replace(/[^0-9A-Za-z_-]/g, "");
    const h = String(hash || "nohash").replace(/[^0-9A-Za-z_-]/g, "");
    return `${ts}_${h}`;
  }

  _loadIndex() {
    try {
      if (fs.existsSync(this.indexPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.indexPath, "utf8"));
        if (parsed && typeof parsed === "object" && parsed.entries) {
          return parsed;
        }
      }
    } catch {
      // Fall through to clean index
    }
    return { version: 1, entries: {} };
  }

  _saveIndex() {
    const tmp = `${this.indexPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this._index, null, 2), "utf8");
    fs.renameSync(tmp, this.indexPath);
  }

  _snapshotFilePath(key) {
    const safeHash = crypto.createHash("sha256").update(key).digest("hex").slice(0, 32);
    return path.join(this.snapshotsDir, `${safeHash}.json`);
  }

  saveSnapshot({ savestamp, hash, source = "save", location = "", timestamp = 0, state }) {
    if (!savestamp && !hash) {
      throw new Error("saveSnapshot requires savestamp or hash");
    }
    const key = SnapshotStore.makeFingerprintKey(savestamp, hash);
    const filePath = this._snapshotFilePath(key);
    const payload = {
      schemaVersion: 1,
      key,
      savestamp: savestamp || 0,
      hash: hash || "",
      source,
      location,
      gameTimestamp: timestamp,
      savedAt: Date.now(),
      state,
    };

    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmp, filePath);

    this._index.entries[key] = {
      key,
      file: path.basename(filePath),
      savestamp: payload.savestamp,
      hash: payload.hash,
      source,
      location,
      gameTimestamp: timestamp,
      savedAt: payload.savedAt,
    };
    this._saveIndex();
    return { key, savedAt: payload.savedAt };
  }

  loadSnapshot({ savestamp, hash }) {
    const key = SnapshotStore.makeFingerprintKey(savestamp, hash);
    const entry = this._index.entries[key];
    const filePath = entry
      ? path.join(this.snapshotsDir, entry.file)
      : this._snapshotFilePath(key);

    if (!fs.existsSync(filePath)) {
      // Fallback: match by hash alone if savestamp drifted slightly
      if (hash) {
        const match = Object.values(this._index.entries).find((e) => e.hash === hash);
        if (match) {
          const fallbackPath = path.join(this.snapshotsDir, match.file);
          if (fs.existsSync(fallbackPath)) {
            return JSON.parse(fs.readFileSync(fallbackPath, "utf8"));
          }
        }
      }
      return null;
    }
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      return null;
    }
  }

  listSnapshots() {
    return Object.values(this._index.entries).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  }

  exportBundle() {
    const snapshots = {};
    for (const [key, meta] of Object.entries(this._index.entries)) {
      const p = path.join(this.snapshotsDir, meta.file);
      if (fs.existsSync(p)) {
        try {
          snapshots[key] = JSON.parse(fs.readFileSync(p, "utf8"));
        } catch {
          // skip corrupt file
        }
      }
    }
    return {
      format: "coc2-ai-mod-bundle",
      version: 1,
      exportedAt: Date.now(),
      count: Object.keys(snapshots).length,
      snapshots,
    };
  }

  importBundle(bundle) {
    if (!bundle || bundle.format !== "coc2-ai-mod-bundle" || typeof bundle.snapshots !== "object") {
      throw new Error("Invalid coc2-ai-mod snapshot bundle.");
    }
    let imported = 0;
    for (const snap of Object.values(bundle.snapshots)) {
      if (!snap || typeof snap !== "object" || !snap.state) continue;
      this.saveSnapshot({
        savestamp: snap.savestamp,
        hash: snap.hash,
        source: snap.source || "import",
        location: snap.location || "",
        timestamp: snap.gameTimestamp || 0,
        state: snap.state,
      });
      imported++;
    }
    return { imported };
  }
}

module.exports = { SnapshotStore };
