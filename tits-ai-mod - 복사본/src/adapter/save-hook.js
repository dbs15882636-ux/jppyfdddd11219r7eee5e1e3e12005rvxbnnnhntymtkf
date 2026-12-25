(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./state-reader.js"));
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.SaveHook = factory(root.TiTSAI.StateReader);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (StateReader) {
  "use strict";

  function getWin(win) {
    if (win && typeof win === "object") return win;
    if (typeof window !== "undefined") return window;
    return globalThis;
  }

  function buildSaveMeta(w, note) {
    var snap = StateReader.readSnapshot(w);
    return {
      charName: snap.pcName || "",
      location: snap.locationLabel || snap.locationId || "",
      days: snap.days,
      hours: snap.hours,
      minutes: snap.minutes,
      timestamp: snap.timestamp,
      note: note ? String(note) : "",
    };
  }

  function markWrapped(fn) {
    try {
      Object.defineProperty(fn, "__titsAiModHooked", {
        value: true,
        enumerable: false,
        configurable: true,
      });
    } catch (_err) {
      fn.__titsAiModHooked = true;
    }
    return fn;
  }

  function isWrapped(fn) {
    return Boolean(fn && fn.__titsAiModHooked === true);
  }

  function createSaveHook(deps) {
    var cfg = deps && typeof deps === "object" ? deps : {};
    var installed = false;
    var pendingSaveFingerprint = null;
    var pendingManualSave = null;
    var pendingLoadSlotKey = null;
    var lastBoundFingerprint = null;
    var loadHandledInCycle = false;

    function consumePendingLoadSlotKey() {
      var sk = pendingLoadSlotKey;
      pendingLoadSlotKey = null;
      return sk || null;
    }

    function resolveDeps(overrideDeps) {
      var o = overrideDeps && typeof overrideDeps === "object" ? overrideDeps : {};
      var w = getWin(o.win || cfg.win);
      return {
        win: w,
        titsAI: o.titsAI || cfg.titsAI || w.titsAI || null,
        sessionController: o.sessionController || cfg.sessionController || null,
        wardrobeWatcher: o.wardrobeWatcher || cfg.wardrobeWatcher || null,
        uiAdapter: o.uiAdapter || cfg.uiAdapter || null,
        onAfterLoad: o.onAfterLoad || cfg.onAfterLoad || null,
        onAfterSave: o.onAfterSave || cfg.onAfterSave || null,
        onNewGame: o.onNewGame || cfg.onNewGame || null,
        onError: o.onError || cfg.onError || null,
      };
    }

    function reportError(err, ctx, d) {
      if (d && typeof d.onError === "function") {
        try {
          d.onError(err, ctx);
          return;
        } catch (_e) {}
      }
      if (typeof console !== "undefined" && typeof console.warn === "function") {
        console.warn("[TiTS-AI-Mod][SaveHook] " + ctx + ":", err);
      }
    }

    function persistSnapshot(d, payload) {
      if (!d.titsAI || typeof d.titsAI.saveSnapshot !== "function") return Promise.resolve(null);
      lastBoundFingerprint = {
        fingerprint: payload.fingerprint,
        slotKey: payload.slotKey,
        source: payload.source,
      };
      try {
        var res = d.titsAI.saveSnapshot(payload);
        if (res && typeof res.then === "function") {
          return res
            .then(function (r) {
              if (typeof d.onAfterSave === "function") d.onAfterSave(payload, r);
              return r;
            })
            .catch(function (err) {
              reportError(err, "saveSnapshot", d);
              return null;
            });
        }
        if (typeof d.onAfterSave === "function") d.onAfterSave(payload, res);
        return Promise.resolve(res);
      } catch (err) {
        reportError(err, "saveSnapshot", d);
        return Promise.resolve(null);
      }
    }

    function restoreAfterLoad(d, slotKey) {
      var fp = StateReader.computeSaveFingerprint(d.win);

      if (d.uiAdapter && typeof d.uiAdapter.reset === "function") {
        try {
          d.uiAdapter.reset();
        } catch (_err) {}
      }

      if (!d.titsAI || typeof d.titsAI.loadSnapshot !== "function") {
        if (d.sessionController && typeof d.sessionController.reset === "function") {
          d.sessionController.reset();
        }
        if (d.wardrobeWatcher && typeof d.wardrobeWatcher.scanAll === "function") {
          d.wardrobeWatcher.scanAll({ win: d.win, force: true });
        }
        return Promise.resolve({ fingerprint: fp, restored: false });
      }

      function applyLoadedSnapshot(snap) {
        if (snap && snap.state) {
          if (d.sessionController && typeof d.sessionController.deserialize === "function") {
            d.sessionController.deserialize(snap.state);
          }
          lastBoundFingerprint = {
            fingerprint: fp,
            slotKey: snap.slotKey || slotKey || null,
            source: "loaded",
          };
          if (d.wardrobeWatcher && typeof d.wardrobeWatcher.resetCache === "function") {
            d.wardrobeWatcher.resetCache();
          }
          if (d.wardrobeWatcher && typeof d.wardrobeWatcher.scanAll === "function") {
            d.wardrobeWatcher.scanAll({
              win: d.win,
              force: true,
              preserveExistingEquipped: true,
            });
          }
          if (typeof d.onAfterLoad === "function") {
            d.onAfterLoad({ fingerprint: fp, restored: true, snapshot: snap });
          }
          return { fingerprint: fp, restored: true, snapshot: snap };
        }

        if (d.sessionController && typeof d.sessionController.reset === "function") {
          d.sessionController.reset();
        }
        if (d.wardrobeWatcher && typeof d.wardrobeWatcher.resetCache === "function") {
          d.wardrobeWatcher.resetCache();
        }
        if (d.wardrobeWatcher && typeof d.wardrobeWatcher.scanAll === "function") {
          d.wardrobeWatcher.scanAll({ win: d.win, force: true });
        }
        lastBoundFingerprint = null;
        if (typeof d.onAfterLoad === "function") {
          d.onAfterLoad({ fingerprint: fp, restored: false, snapshot: null });
        }
        return { fingerprint: fp, restored: false, snapshot: null };
      }

      try {
        var reqPayload = { fingerprint: fp };
        if (slotKey) reqPayload.slotKey = slotKey;
        var res = d.titsAI.loadSnapshot(reqPayload);
        if (res && typeof res.then === "function") {
          return res.then(applyLoadedSnapshot).catch(function (err) {
            reportError(err, "loadSnapshot", d);
            return applyLoadedSnapshot(null);
          });
        }
        return Promise.resolve(applyLoadedSnapshot(res));
      } catch (err) {
        reportError(err, "loadSnapshot", d);
        return Promise.resolve(applyLoadedSnapshot(null));
      }
    }

    function isManualSavePending() {
      return Boolean(
        pendingManualSave && Date.now() - pendingManualSave.startedAt < 5000
      );
    }

    function installHooks(overrideDeps) {
      var d = resolveDeps(overrideDeps);
      if (installed) {
        return { installed: true, alreadyInstalled: true, hooks: {} };
      }

      var w = d.win;
      var game = w && w.game;
      var gamestate = game && game.gamestate;
      var ui = w && w.ui;

      var hookResults = {
        getSaveObject: false,
        saveGameToSlot: false,
        saveCompleted: false,
        loadGameFromSlot: false,
        loadGame: false,
        loadCompleted: false,
        deleteGameFromSlot: false,
        newGame: false,
      };

      // 1. Object.getPrototypeOf(win.game.gamestate).getSaveObject
      if (gamestate && typeof gamestate === "object") {
        var gsProto = Object.getPrototypeOf(gamestate);
        if (gsProto && typeof gsProto.getSaveObject === "function") {
          if (!isWrapped(gsProto.getSaveObject)) {
            var origGetSaveObject = gsProto.getSaveObject;
            gsProto.getSaveObject = markWrapped(function () {
              var saveObj = origGetSaveObject.apply(this, arguments);
              try {
                var fp = StateReader.computeSaveFingerprint(d.win);
                pendingSaveFingerprint = fp;
                var state =
                  d.sessionController && typeof d.sessionController.serialize === "function"
                    ? d.sessionController.serialize()
                    : null;

                if (isManualSavePending()) {
                  if (!pendingManualSave.saved || pendingManualSave.fingerprint !== fp) {
                    pendingManualSave.saved = true;
                    pendingManualSave.fingerprint = fp;
                    persistSnapshot(d, {
                      fingerprint: fp,
                      slotKey: pendingManualSave.slotKey,
                      source: "manual",
                      meta: buildSaveMeta(d.win, pendingManualSave.note),
                      state: state,
                    });
                  }
                } else {
                  pendingManualSave = null;
                  persistSnapshot(d, {
                    fingerprint: fp,
                    slotKey: "autosave",
                    source: "autosave",
                    meta: buildSaveMeta(d.win, ""),
                    state: state,
                  });
                }
              } catch (err) {
                reportError(err, "getSaveObject", d);
              }
              return saveObj;
            });
          }
          hookResults.getSaveObject = true;
        }
      }

      // 2. Object.getPrototypeOf(win.ui).saveGameToSlot(slot, note, confirmed) & saveCompleted()
      if (ui && typeof ui === "object") {
        var uiProto = Object.getPrototypeOf(ui);

        if (uiProto && typeof uiProto.saveGameToSlot === "function") {
          if (!isWrapped(uiProto.saveGameToSlot)) {
            var origSaveGameToSlot = uiProto.saveGameToSlot;
            uiProto.saveGameToSlot = markWrapped(function (slot, note, confirmed) {
              var isConfirmed = arguments.length > 2 && arguments[2] === true;
              if (!isConfirmed) {
                return origSaveGameToSlot.apply(this, arguments);
              }

              var isAutosave = Boolean(this.state && this.state.showAutosaveSlots);
              var slotKey = (isAutosave ? "autosave_" : "manual_") + String(slot);
              pendingManualSave = {
                slot: slot,
                slotKey: slotKey,
                note: note ? String(note) : "",
                startedAt: Date.now(),
                saved: false,
                fingerprint: null,
              };

              var res = origSaveGameToSlot.apply(this, arguments);

              try {
                if (pendingManualSave && !pendingManualSave.saved) {
                  var fp = StateReader.computeSaveFingerprint(d.win);
                  pendingSaveFingerprint = fp;
                  pendingManualSave.saved = true;
                  pendingManualSave.fingerprint = fp;
                  var state =
                    d.sessionController && typeof d.sessionController.serialize === "function"
                      ? d.sessionController.serialize()
                      : null;
                  persistSnapshot(d, {
                    fingerprint: fp,
                    slotKey: slotKey,
                    source: "manual",
                    meta: buildSaveMeta(d.win, note),
                    state: state,
                  });
                }
              } catch (err) {
                reportError(err, "saveGameToSlot", d);
              }

              return res;
            });
          }
          hookResults.saveGameToSlot = true;
        }

        if (uiProto && typeof uiProto.saveCompleted === "function") {
          if (!isWrapped(uiProto.saveCompleted)) {
            var origSaveCompleted = uiProto.saveCompleted;
            uiProto.saveCompleted = markWrapped(function () {
              var res = origSaveCompleted.apply(this, arguments);
              try {
                if (pendingManualSave && !pendingManualSave.saved) {
                  var fp = pendingSaveFingerprint || StateReader.computeSaveFingerprint(d.win);
                  var state =
                    d.sessionController && typeof d.sessionController.serialize === "function"
                      ? d.sessionController.serialize()
                      : null;
                  persistSnapshot(d, {
                    fingerprint: fp,
                    slotKey: pendingManualSave.slotKey,
                    source: "manual",
                    meta: buildSaveMeta(d.win, pendingManualSave.note),
                    state: state,
                  });
                }
              } catch (err) {
                reportError(err, "saveCompleted", d);
              } finally {
                pendingManualSave = null;
              }
              return res;
            });
          }
          hookResults.saveCompleted = true;
        }

        // 3a. Object.getPrototypeOf(win.ui).loadGameFromSlot(slot, confirmed)
        if (uiProto && typeof uiProto.loadGameFromSlot === "function") {
          if (!isWrapped(uiProto.loadGameFromSlot)) {
            var origLoadGameFromSlot = uiProto.loadGameFromSlot;
            uiProto.loadGameFromSlot = markWrapped(function (slot, confirmed) {
              var isConfirmed = arguments.length > 1 && arguments[1] === true;
              var gs = d.win && d.win.game && d.win.game.gamestate;
              var opts = d.win && d.win.game && d.win.game.gameOptions;
              var promptsOverwrite = Boolean(
                gs &&
                  gs.gameOverEvent !== true &&
                  gs._hasTakenActionSinceInit === true &&
                  opts &&
                  opts.loadSlotOverwritePrompt &&
                  !isConfirmed
              );

              if (!promptsOverwrite) {
                var isAutosave = Boolean(this.state && this.state.showAutosaveSlots);
                pendingLoadSlotKey = (isAutosave ? "autosave_" : "manual_") + String(slot);
              }

              return origLoadGameFromSlot.apply(this, arguments);
            });
          }
          hookResults.loadGameFromSlot = true;
        }

        // 3b. Object.getPrototypeOf(win.ui).loadCompleted()
        if (uiProto && typeof uiProto.loadCompleted === "function") {
          if (!isWrapped(uiProto.loadCompleted)) {
            var origLoadCompleted = uiProto.loadCompleted;
            uiProto.loadCompleted = markWrapped(function () {
              loadHandledInCycle = false;
              var res = origLoadCompleted.apply(this, arguments);
              if (!loadHandledInCycle) {
                restoreAfterLoad(d, consumePendingLoadSlotKey());
              }
              loadHandledInCycle = false;
              return res;
            });
          }
          hookResults.loadCompleted = true;
        }

        // 4. Object.getPrototypeOf(win.ui).deleteGameFromSlot(slot, confirmed)
        if (uiProto && typeof uiProto.deleteGameFromSlot === "function") {
          if (!isWrapped(uiProto.deleteGameFromSlot)) {
            var origDeleteGameFromSlot = uiProto.deleteGameFromSlot;
            uiProto.deleteGameFromSlot = markWrapped(function (slot, confirmed) {
              var isConfirmed = arguments.length > 1 && arguments[1] === true;
              var res = origDeleteGameFromSlot.apply(this, arguments);
              if (!isConfirmed) {
                return res;
              }

              try {
                var isAutosave = Boolean(this.state && this.state.showAutosaveSlots);
                var slotKey = (isAutosave ? "autosave_" : "manual_") + String(slot);
                if (d.titsAI && typeof d.titsAI.deleteSlotSnapshot === "function") {
                  var delRes = d.titsAI.deleteSlotSnapshot({
                    slotKey: slotKey,
                    isAutosave: isAutosave,
                  });
                  if (delRes && typeof delRes.catch === "function") {
                    delRes.catch(function (err) {
                      reportError(err, "deleteSlotSnapshot", d);
                    });
                  }
                }
              } catch (err) {
                reportError(err, "deleteGameFromSlot", d);
              }

              return res;
            });
          }
          hookResults.deleteGameFromSlot = true;
        }
      }

      // 3c. Object.getPrototypeOf(win.game).loadGame() & 5. Object.getPrototypeOf(win.game).newGame()
      if (game && typeof game === "object") {
        var gameProto = Object.getPrototypeOf(game);

        if (gameProto && typeof gameProto.loadGame === "function") {
          if (!isWrapped(gameProto.loadGame)) {
            var origLoadGame = gameProto.loadGame;
            gameProto.loadGame = markWrapped(function () {
              var res = origLoadGame.apply(this, arguments);
              loadHandledInCycle = true;
              restoreAfterLoad(d, consumePendingLoadSlotKey());
              return res;
            });
          }
          hookResults.loadGame = true;
        }

        if (gameProto && typeof gameProto.newGame === "function") {
          if (!isWrapped(gameProto.newGame)) {
            var origNewGame = gameProto.newGame;
            gameProto.newGame = markWrapped(function () {
              var res = origNewGame.apply(this, arguments);
              try {
                pendingSaveFingerprint = null;
                pendingManualSave = null;
                pendingLoadSlotKey = null;
                lastBoundFingerprint = null;
                if (d.sessionController && typeof d.sessionController.reset === "function") {
                  d.sessionController.reset();
                }
                if (d.uiAdapter && typeof d.uiAdapter.reset === "function") {
                  d.uiAdapter.reset();
                }
                if (d.wardrobeWatcher && typeof d.wardrobeWatcher.resetCache === "function") {
                  d.wardrobeWatcher.resetCache();
                }
                if (d.wardrobeWatcher && typeof d.wardrobeWatcher.scanAll === "function") {
                  d.wardrobeWatcher.scanAll({ win: d.win, force: true });
                }
                if (typeof d.onNewGame === "function") {
                  d.onNewGame();
                }
              } catch (err) {
                reportError(err, "newGame", d);
              }
              return res;
            });
          }
          hookResults.newGame = true;
        }
      }

      installed = true;
      return {
        installed: true,
        alreadyInstalled: false,
        hooks: hookResults,
      };
    }

    return {
      installHooks: installHooks,
      isInstalled: function () {
        return installed;
      },
      getPendingSaveFingerprint: function () {
        return pendingSaveFingerprint;
      },
      getPendingLoadSlotKey: function () {
        return pendingLoadSlotKey;
      },
      getLastBoundFingerprint: function () {
        return lastBoundFingerprint ? Object.assign({}, lastBoundFingerprint) : null;
      },
    };
  }

  var defaultInstance = null;

  function installHooks(deps) {
    if (!defaultInstance) {
      defaultInstance = createSaveHook(deps);
    }
    return defaultInstance.installHooks(deps);
  }

  return {
    createSaveHook: createSaveHook,
    installHooks: installHooks,
    getPendingSaveFingerprint: function () {
      return defaultInstance ? defaultInstance.getPendingSaveFingerprint() : null;
    },
    getLastBoundFingerprint: function () {
      return defaultInstance ? defaultInstance.getLastBoundFingerprint() : null;
    },
  };
});
