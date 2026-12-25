(function (root) {
  "use strict";

  const NS = (root.Coc2AI = root.Coc2AI || {});

  function waitForCapabilities(timeoutMs = 30000) {
    return new Promise((resolve) => {
      const started = Date.now();
      function check() {
        const ready = Boolean(
          root.ui &&
            root.ui.state &&
            root.SaveLoad &&
            root.CHARS &&
            root.coc2AI
        );
        if (ready) return resolve({ ready: true });
        if (Date.now() - started >= timeoutMs) {
          return resolve({
            ready: false,
            missing: {
              ui: !root.ui,
              SaveLoad: !root.SaveLoad,
              CHARS: !root.CHARS,
              bridge: !root.coc2AI,
            },
          });
        }
        setTimeout(check, 250);
      }
      check();
    });
  }

  async function boot() {
    if (NS._booted) return;
    NS._booted = true;

    const cap = await waitForCapabilities(45000);
    if (!cap.ready) {
      console.warn("[CoC2-AI-Mod] Capability check timed out:", cap.missing);
      return;
    }

    const bridge = root.coc2AI;
    const { MemoryStore } = NS.MemoryStore;
    const { ResidentStore } = NS.ResidentStore;
    const { WorldLedger } = NS.WorldLedger;
    const { WorldSim } = NS.WorldSim;
    const UnderfortMap = NS.UnderfortMap;
    const { SessionController } = NS.SessionController;
    const StateReader = NS.StateReader;
    const { UIAdapter } = NS.UIAdapter;
    const { SceneDetector } = NS.SceneDetector;
    const { UnderfortAdapter } = NS.UnderfortAdapter;
    const { WorldSimAdapter } = NS.WorldSimAdapter;
    const { StatOverlayAdapter } = NS.StatOverlay;
    const { SaveHook } = NS.SaveHook;
    const { ChatOverlay } = NS.ChatOverlay;
    const { SettingsModal } = NS.SettingsModal;

    const memoryStore = new MemoryStore();
    const residentStore = new ResidentStore();
    const worldLedger = new WorldLedger();
    const worldSim = new WorldSim();
    memoryStore.attachResidentStore(residentStore);
    memoryStore.attachWorldLedger(worldLedger);
    memoryStore.attachWorldSim(worldSim);

    let settingsBundle = await bridge.getSettings();
    let profileBundle = await bridge.loadProfiles();

    const statOverlay = new StatOverlayAdapter({
      win: root,
      worldLedger,
      isEnabled: () => settingsBundle.settings.enableVolatileStatOverlay !== false,
    });
    worldLedger.onChange(() => statOverlay.sync({ renderUI: true }));
    statOverlay.startExpiryWatcher();

    const uiAdapter = new UIAdapter(root);
    const sceneDetector = new SceneDetector(root, () => profileBundle.profiles, {
      onCombatFinished: () => statOverlay.onCombatEnded(),
    });
    sceneDetector.installCombatHook();

    let chatOverlay = null;
    const underfortAdapter = new UnderfortAdapter({
      win: root,
      residentStore,
      memoryStore,
      worldSim,
      getProfiles: () => profileBundle.profiles,
      getSettings: () => settingsBundle.settings,
      onTalkToResident: (rec) => {
        if (!chatOverlay) return;
        chatOverlay.openWithSpeakers([
          {
            charId: rec.charId,
            displayName: rec.displayName,
            sourceKind: rec.sourceKind,
            enemyClass: rec.enemyClass,
            bustKey: rec.bustKey,
            appearanceSnapshot: rec.appearanceSnapshot,
          },
        ]);
      },
      onOpenEchoEvents: (events) => {
        if (chatOverlay) chatOverlay.openEchoModal(events);
      },
    });
    underfortAdapter.mountEntryMonitor();

    const worldSimAdapter = new WorldSimAdapter({
      win: root,
      worldSim,
      residentStore,
      memoryStore,
      underfortAdapter,
      sceneDetector,
      getProfiles: () => profileBundle.profiles,
      getSettings: () => settingsBundle.settings,
      onOpenEchoEvents: (events) => {
        if (chatOverlay) chatOverlay.openEchoModal(events);
      },
      onStartConfrontation: (roster, ctx) => {
        if (chatOverlay) chatOverlay.openConfrontation(roster, ctx);
      },
    });

    const session = new SessionController({
      memoryStore,
      residentStore,
      worldLedger,
      worldSim,
      getUnderfortContext: () => underfortAdapter.getContext(),
      getProximityContext: () => worldSimAdapter.getProximityContext(3),
      getProfiles: () => profileBundle.profiles,
      getSettings: () => settingsBundle.settings,
      getRuntimeContext: () => {
        const rawVanilla = uiAdapter.getCapturedVanillaText();
        const sceneSnippet = rawVanilla
          ? StateReader.stripHtml(rawVanilla).slice(-1400)
          : "";
        return StateReader.readRuntimeContext(root, {
          postCombatInfo: sceneDetector.postCombatInfo,
          sceneSnippet,
        });
      },
      llmComplete: (requestId, messages) => bridge.completeChat(requestId, messages),
      llmCancel: (requestId) => bridge.cancelRequest(requestId),
    });

    const saveHook = new SaveHook(root, {
      bridge,
      memoryStore,
      statOverlay,
      onBeforeLoad: () => {
        session.resetOnLoad();
        uiAdapter.resetOnLoad();
        underfortAdapter.resetOnLoad();
        worldSimAdapter.resetOnLoad();
      },
      onAfterLoad: () => {
        if (chatOverlay) chatOverlay.syncState();
        underfortAdapter.refreshEntryPill();
        worldSimAdapter.refreshIndicators();
      },
    });
    saveHook.install();

    chatOverlay = new ChatOverlay({
      win: root,
      uiAdapter,
      sceneDetector,
      session,
      residentStore,
      worldLedger,
      worldSim,
      underfortMap: UnderfortMap,
      onOpenSettings: () => settingsModal.open(),
    });
    chatOverlay.mount();
    worldSimAdapter.startWatcher();

    const settingsModal = new SettingsModal({
      win: root,
      bridge,
      memoryStore,
      residentStore,
      worldLedger,
      worldSim,
      worldSimAdapter,
      statOverlay,
      underfortAdapter,
      underfortMap: UnderfortMap,
      session,
      saveHook,
      getSettingsBundle: () => settingsBundle,
      setSettingsBundle: (next) => {
        settingsBundle = next;
      },
      getProfileBundle: () => profileBundle,
      reloadProfiles: async () => {
        profileBundle = await bridge.loadProfiles();
        return profileBundle;
      },
      onOpenEchoEvents: (events) => {
        settingsModal.close();
        chatOverlay.openEchoModal(events);
      },
    });
    settingsModal.mount();

    // Global hotkeys (F8 = toggle AI chat bar, F9 = toggle Settings/Dynamic Profile/Memory modal)
    root.addEventListener("keydown", (e) => {
      if (e.key === "F8") {
        e.preventDefault();
        chatOverlay.toggle();
      } else if (e.key === "F9") {
        e.preventDefault();
        settingsModal.toggle();
      } else if (e.key === "Escape" && settingsModal.isOpen()) {
        e.preventDefault();
        settingsModal.close();
      }
    });

    NS.runtime = {
      version: bridge.version,
      memoryStore,
      residentStore,
      worldLedger,
      worldSim,
      worldSimAdapter,
      session,
      uiAdapter,
      sceneDetector,
      saveHook,
      chatOverlay,
      settingsModal,
      getSettings: () => settingsBundle.settings,
      getProfileCounts: () => profileBundle.counts,
    };

    console.info(
      `[CoC2-AI-Mod] Ready (v${bridge.version}) — Loaded ${profileBundle.counts.total} character profiles. Press F8 to chat, F9 for Settings.`
    );
  }

  if (root.document && root.document.readyState === "loading") {
    root.document.addEventListener("DOMContentLoaded", () => boot(), { once: true });
  } else {
    boot();
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
