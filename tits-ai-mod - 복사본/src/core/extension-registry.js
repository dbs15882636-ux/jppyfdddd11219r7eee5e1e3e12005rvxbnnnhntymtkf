(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(root);
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.ExtensionRegistry = factory(root);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const DEFAULT_PRIORITY = 100;
  const MAX_RECENT_ERRORS = 20;

  function isPlainObject(val) {
    return Boolean(val) && typeof val === "object" && !Array.isArray(val);
  }

  function mergeMetadataObjects(base, overlay) {
    const out = Object.assign({}, base);
    const keys = Object.keys(overlay);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = overlay[k];
      if (v === undefined) continue;
      if (isPlainObject(v) && isPlainObject(out[k])) {
        out[k] = mergeMetadataObjects(out[k], v);
      } else if (Array.isArray(v)) {
        out[k] = v.slice();
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function createExtensionRegistry() {
    let entries = [];
    let seqCounter = 0;
    const recentErrors = [];

    function recordError(providerId, hookName, err) {
      recentErrors.push({
        providerId: String(providerId || "unknown"),
        hookName: String(hookName || "unknown"),
        message: err && err.message ? String(err.message) : String(err),
        timestamp: Date.now(),
      });
      if (recentErrors.length > MAX_RECENT_ERRORS) {
        recentErrors.splice(0, recentErrors.length - MAX_RECENT_ERRORS);
      }
    }

    function sortEntries() {
      entries.sort(function (a, b) {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return a.seq - b.seq;
      });
    }

    function registerExtension(provider) {
      if (!provider || typeof provider !== "object") {
        throw new TypeError("ExtensionProvider must be an object");
      }
      const id = typeof provider.id === "string" ? provider.id.trim() : "";
      if (!id) {
        throw new TypeError("ExtensionProvider.id must be a non-empty string");
      }

      const rawPriority = Number(provider.priority);
      const priority = Number.isFinite(rawPriority) ? rawPriority : DEFAULT_PRIORITY;
      const normalized = Object.assign({}, provider, {
        id: id,
        name: typeof provider.name === "string" && provider.name.trim() ? provider.name.trim() : id,
        priority: priority,
      });

      const existingIdx = entries.findIndex(function (e) {
        return e.id === id;
      });
      const entry = {
        id: id,
        priority: priority,
        seq: existingIdx >= 0 ? entries[existingIdx].seq : ++seqCounter,
        provider: normalized,
      };
      if (existingIdx >= 0) {
        entries[existingIdx] = entry;
      } else {
        entries.push(entry);
      }
      sortEntries();
      return normalized;
    }

    function unregisterExtension(id) {
      const targetId = typeof id === "string" ? id.trim() : "";
      if (!targetId) return false;
      const before = entries.length;
      entries = entries.filter(function (e) {
        return e.id !== targetId;
      });
      return entries.length < before;
    }

    function getProviders() {
      return entries.map(function (e) {
        return e.provider;
      });
    }

    function listExtensions() {
      return entries.map(function (e) {
        return {
          id: e.id,
          name: e.provider.name,
          priority: e.priority,
        };
      });
    }

    function count() {
      return entries.length;
    }

    function clear() {
      entries = [];
      recentErrors.length = 0;
    }

    function getRecentErrors() {
      return recentErrors.slice();
    }

    function getExtraLocations(ctx) {
      const results = [];
      for (let i = 0; i < entries.length; i++) {
        const p = entries[i].provider;
        if (typeof p.getExtraLocations !== "function") continue;
        try {
          const list = p.getExtraLocations(ctx || {});
          if (Array.isArray(list)) {
            for (let j = 0; j < list.length; j++) {
              if (list[j] && typeof list[j] === "object") {
                results.push(Object.assign({ providerId: p.id }, list[j]));
              }
            }
          }
        } catch (err) {
          recordError(p.id, "getExtraLocations", err);
        }
      }
      return results;
    }

    function getExtraContextBlocks(ctx) {
      const results = [];
      for (let i = 0; i < entries.length; i++) {
        const p = entries[i].provider;
        if (typeof p.getExtraContextBlocks !== "function") continue;
        try {
          const list = p.getExtraContextBlocks(ctx || {});
          if (Array.isArray(list)) {
            for (let j = 0; j < list.length; j++) {
              if (list[j] && typeof list[j] === "object") {
                results.push(Object.assign({ providerId: p.id }, list[j]));
              }
            }
          }
        } catch (err) {
          recordError(p.id, "getExtraContextBlocks", err);
        }
      }
      return results;
    }

    function getCharacterMetadata(charId) {
      if (!charId || entries.length === 0) return null;
      const key = String(charId).trim();
      if (!key) return null;

      let merged = null;
      // Entries are sorted highest priority (lowest number) first.
      // Merge in reverse so highest priority wins on conflicting keys.
      for (let i = entries.length - 1; i >= 0; i--) {
        const p = entries[i].provider;
        if (typeof p.getCharacterMetadata !== "function") continue;
        try {
          const meta = p.getCharacterMetadata(key);
          if (isPlainObject(meta)) {
            merged = merged ? mergeMetadataObjects(merged, meta) : mergeMetadataObjects({}, meta);
          }
        } catch (err) {
          recordError(p.id, "getCharacterMetadata", err);
        }
      }
      return merged;
    }

    function onLockAttemptFailed(event) {
      let invoked = 0;
      for (let i = 0; i < entries.length; i++) {
        const p = entries[i].provider;
        if (typeof p.onLockAttemptFailed !== "function") continue;
        try {
          p.onLockAttemptFailed(event || {});
          invoked++;
        } catch (err) {
          recordError(p.id, "onLockAttemptFailed", err);
        }
      }
      return invoked;
    }

    function onTurnApplied(delta) {
      let invoked = 0;
      for (let i = 0; i < entries.length; i++) {
        const p = entries[i].provider;
        if (typeof p.onTurnApplied !== "function") continue;
        try {
          p.onTurnApplied(delta || {});
          invoked++;
        } catch (err) {
          recordError(p.id, "onTurnApplied", err);
        }
      }
      return invoked;
    }

    function canChangeCrewOutfit(req) {
      let firstAllow = null;
      for (let i = 0; i < entries.length; i++) {
        const p = entries[i].provider;
        if (typeof p.canChangeCrewOutfit !== "function") continue;
        try {
          const decision = p.canChangeCrewOutfit(req || {});
          if (decision && typeof decision === "object") {
            if (decision.allowed === false) {
              return {
                allowed: false,
                reason: typeof decision.reason === "string" ? decision.reason : "",
                providerId: p.id,
              };
            }
            if (decision.allowed === true && !firstAllow) {
              firstAllow = {
                allowed: true,
                reason: typeof decision.reason === "string" ? decision.reason : undefined,
                providerId: p.id,
              };
            }
          }
        } catch (err) {
          recordError(p.id, "canChangeCrewOutfit", err);
        }
      }
      return firstAllow;
    }

    return {
      registerExtension: registerExtension,
      unregisterExtension: unregisterExtension,
      getProviders: getProviders,
      listExtensions: listExtensions,
      count: count,
      clear: clear,
      getRecentErrors: getRecentErrors,
      getExtraLocations: getExtraLocations,
      getExtraContextBlocks: getExtraContextBlocks,
      getCharacterMetadata: getCharacterMetadata,
      onLockAttemptFailed: onLockAttemptFailed,
      onTurnApplied: onTurnApplied,
      canChangeCrewOutfit: canChangeCrewOutfit,
    };
  }

  const defaultRegistry = createExtensionRegistry();

  if (root && typeof root === "object") {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.registerExtension = defaultRegistry.registerExtension;
    root.TiTSAI.unregisterExtension = defaultRegistry.unregisterExtension;
  }

  return Object.assign({}, defaultRegistry, {
    createExtensionRegistry: createExtensionRegistry,
  });
});
