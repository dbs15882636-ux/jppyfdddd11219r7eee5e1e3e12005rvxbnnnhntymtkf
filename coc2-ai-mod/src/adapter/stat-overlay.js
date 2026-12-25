(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.StatOverlay = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // CoC2 Creature stores writable base stats as `<stat>Raw` (e.g. physiqueRaw) or `<stat>` directly.
  function resolveWritableStatKey(pc, stat) {
    if (!pc || typeof pc !== "object") return null;
    const rawKey = `${stat}Raw`;
    const candidates = [rawKey, stat];
    for (const key of candidates) {
      if (typeof pc[key] === "number" && Number.isFinite(pc[key])) {
        const desc = Object.getOwnPropertyDescriptor(pc, key);
        if (!desc || desc.writable || typeof desc.set === "function") {
          return key;
        }
      }
    }
    return null;
  }

  /**
   * Track B — Volatile Runtime Stat Overlay.
   *
   * Applies reversible numeric stat deltas from WorldLedger (active traits, marks, equipped items)
   * directly to the live `window.pc` instance during play, and GUARANTEES unapply() right before
   * vanilla SaveLoad serialization + reapply() immediately after, keeping vanilla saves 100% pure.
   */
  class StatOverlayAdapter {
    constructor({ win, worldLedger, isEnabled }) {
      this.win = win || window;
      this.worldLedger = worldLedger;
      this.isEnabled = isEnabled || (() => true);
      this._appliedByPc = new WeakMap(); // pcInstance -> { [actualKey]: appliedDelta }
      this._suspended = false;
      this._expiryTimer = null;
    }

    startExpiryWatcher() {
      if (this._expiryTimer) return;
      this._expiryTimer = setInterval(() => {
        if (this.win.document && this.win.document.hidden) return; // Zero work while minimized!
        if (!this.worldLedger) return;
        const expired = this.worldLedger.pruneExpired({
          currentTimestamp: Number(this.win.timestamp || 0),
        });
        if (expired.length > 0) {
          this.sync({ renderUI: true });
        }
      }, 5000);
    }

    onCombatEnded() {
      if (!this.worldLedger) return;
      const expired = this.worldLedger.pruneExpired({
        currentTimestamp: Number(this.win.timestamp || 0),
        combatEnded: true,
      });
      if (expired.length > 0) {
        this.sync({ renderUI: true });
      }
    }

    getPc() {
      const g = this.win;
      return (g && (g.pc || (g.CHARS && (g.CHARS.pc || g.CHARS.champ)))) || null;
    }

    getAppliedDeltas() {
      const pc = this.getPc();
      if (!pc) return {};
      return { ...(this._appliedByPc.get(pc) || {}) };
    }

    unapply() {
      const pc = this.getPc();
      if (!pc) return;
      const applied = this._appliedByPc.get(pc);
      if (!applied) return;
      for (const [key, delta] of Object.entries(applied)) {
        if (typeof pc[key] === "number" && Number.isFinite(delta)) {
          pc[key] -= delta;
        }
      }
      this._appliedByPc.delete(pc);
    }

    sync({ renderUI = false } = {}) {
      this.unapply();
      if (this._suspended || !this.isEnabled()) return {};
      const pc = this.getPc();
      if (!pc || !this.worldLedger) return {};

      const desired = this.worldLedger.computeTotalStatMods();
      const applied = {};
      for (const [stat, delta] of Object.entries(desired)) {
        if (!delta) continue;
        const actualKey = resolveWritableStatKey(pc, stat);
        if (!actualKey) continue;
        pc[actualKey] += delta;
        applied[actualKey] = (applied[actualKey] || 0) + delta;
      }

      if (Object.keys(applied).length > 0) {
        this._appliedByPc.set(pc, applied);
      }

      if (renderUI && this.win.ui && typeof this.win.ui.render === "function") {
        try {
          this.win.ui.render();
        } catch {
          // ignore
        }
      }
      return applied;
    }

    /**
     * Runs a vanilla save/checkpoint function with all volatile stat deltas temporarily removed,
     * then immediately restores them in `finally`. Guarantees 0% vanilla save contamination.
     */
    withUnapplied(fn) {
      const prevSuspended = this._suspended;
      this._suspended = true;
      this.unapply();
      try {
        return fn();
      } finally {
        this._suspended = prevSuspended;
        if (!this._suspended) {
          this.sync({ renderUI: false });
        }
      }
    }
  }

  return { StatOverlayAdapter, resolveWritableStatKey };
});
