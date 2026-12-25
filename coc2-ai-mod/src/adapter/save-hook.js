(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.SaveHook = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /**
   * Zero-Contamination Sidecar Save Synchronization.
   *
   * Hooks SaveLoad.prototype non-invasively:
   * - NEVER mutates vanilla saveObj or recalculates MD5.
   * - Captures AI memory state into a WeakMap at getCheckpointBaseSaveObject()
   *   and binds it when getCheckpointDeferredSaveObject() produces the final hash
   *   1000ms later (eliminating the deferred checkpoint race condition).
   * - Restores the exact sidecar snapshot on loadSaveObject() via (savestamp, hash).
   */
  class SaveHook {
    constructor(win, { bridge, memoryStore, statOverlay, onBeforeLoad, onAfterLoad }) {
      this.win = win || window;
      this.bridge = bridge;
      this.memoryStore = memoryStore;
      this.statOverlay = statOverlay || null;
      this.onBeforeLoad = onBeforeLoad || (() => {});
      this.onAfterLoad = onAfterLoad || (() => {});
      this._installed = false;
      this._pendingCheckpoints = new WeakMap(); // baseSaveObj -> { state, location, timestamp }
      this.lastBoundFingerprint = null;
    }

    install() {
      if (this._installed) return true;
      const sl = this.win.SaveLoad;
      const proto = sl && Object.getPrototypeOf(sl);
      if (!proto || typeof proto.getSaveObject !== "function" || typeof proto.loadSaveObject !== "function") {
        return false;
      }

      const self = this;

      // 1. Regular save / autosave / file save / immediate checkpoint
      // Unapply Track B volatile stat overlay BEFORE vanilla serialization & reapply immediately after!
      const origGetSave = proto.getSaveObject;
      proto.getSaveObject = function (...args) {
        const run = () => origGetSave.apply(this, args);
        const saveObj = self.statOverlay ? self.statOverlay.withUnapplied(run) : run();
        if (saveObj && typeof saveObj === "object") {
          self._persistSidecar(saveObj, self.memoryStore.serialize(), "save");
        }
        return saveObj;
      };

      // 2. Deferred checkpoint phase 1 (captures AI state immediately)
      if (typeof proto.getCheckpointBaseSaveObject === "function") {
        const origBase = proto.getCheckpointBaseSaveObject;
        proto.getCheckpointBaseSaveObject = function (...args) {
          const run = () => origBase.apply(this, args);
          const baseObj = self.statOverlay ? self.statOverlay.withUnapplied(run) : run();
          if (baseObj && typeof baseObj === "object") {
            self._pendingCheckpoints.set(baseObj, {
              state: self.memoryStore.serialize(),
              location: String(baseObj.currentLocation || self.win.currentLocation || ""),
              timestamp: Number(baseObj.timestamp || self.win.timestamp || 0),
            });
          }
          return baseObj;
        };
      }

      // 3. Deferred checkpoint phase 2 (1000ms later, binds final hash -> captured AI state)
      if (typeof proto.getCheckpointDeferredSaveObject === "function") {
        const origDeferred = proto.getCheckpointDeferredSaveObject;
        proto.getCheckpointDeferredSaveObject = function (baseObj, ...rest) {
          const captured = baseObj ? self._pendingCheckpoints.get(baseObj) : null;
          const run = () => origDeferred.call(this, baseObj, ...rest);
          const finalObj = self.statOverlay ? self.statOverlay.withUnapplied(run) : run();
          if (finalObj && typeof finalObj === "object") {
            const state = captured ? captured.state : self.memoryStore.serialize();
            self._persistSidecar(finalObj, state, "checkpoint");
          }
          return finalObj;
        };
      }

      // 4. Load (local slot, autosave, .coc2 file, checkpoint, dungeon restore)
      const origLoad = proto.loadSaveObject;
      proto.loadSaveObject = async function (saveObj, ...rest) {
        try {
          if (self.statOverlay) self.statOverlay.unapply();
          self.onBeforeLoad(saveObj);
        } catch {
          // never block vanilla load
        }
        const result = await origLoad.apply(this, [saveObj, ...rest]);
        try {
          await self._restoreSidecar(saveObj);
          if (self.statOverlay) self.statOverlay.sync({ renderUI: true });
          self.onAfterLoad(saveObj);
        } catch (err) {
          console.warn("[CoC2-AI-Mod] Sidecar restore failed:", err);
        }
        return result;
      };

      this._installed = true;
      return true;
    }

    _persistSidecar(saveObj, state, source) {
      if (!this.bridge || typeof this.bridge.saveSnapshot !== "function") return;
      const payload = {
        savestamp: saveObj.savestamp || 0,
        hash: saveObj.hash || "",
        source,
        location: String(saveObj.currentLocation || this.win.currentLocation || ""),
        timestamp: Number(saveObj.timestamp || this.win.timestamp || 0),
        state,
      };
      this.lastBoundFingerprint = { savestamp: payload.savestamp, hash: payload.hash, source };
      this.bridge.saveSnapshot(payload).catch((err) => {
        console.warn("[CoC2-AI-Mod] Failed to write sidecar snapshot:", err);
      });
    }

    async _restoreSidecar(saveObj) {
      if (!this.bridge || typeof this.bridge.loadSnapshot !== "function") return;
      if (!saveObj || typeof saveObj !== "object") {
        this.memoryStore.reset();
        return;
      }
      const snap = await this.bridge.loadSnapshot({
        savestamp: saveObj.savestamp || 0,
        hash: saveObj.hash || "",
      });
      if (snap && snap.state) {
        this.memoryStore.deserialize(snap.state);
        this.lastBoundFingerprint = {
          savestamp: saveObj.savestamp || 0,
          hash: saveObj.hash || "",
          source: "loaded",
        };
      } else {
        // Fresh vanilla save with no prior AI memory
        this.memoryStore.reset();
        this.lastBoundFingerprint = null;
      }
    }
  }

  return { SaveHook };
});
