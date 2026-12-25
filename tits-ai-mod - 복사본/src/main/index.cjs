"use strict";

const fs = require("fs");
const path = require("path");
const {
  CopilotAuthManager,
  copilotAuth: defaultCopilotAuth,
  createCancelToken,
  resolveProviderForRole,
  completeChat,
  listModels,
} = require("./llm-client.cjs");
const { decodeRisupBuffer, encodeRisupBuffer } = require("./risup-codec.cjs");
const {
  DEFAULT_AUX_EXTRACTION_PROMPT,
  createDefaultPreset,
  migrateDefaultLiveContextBlock,
} = require("../core/risu-prompt-engine.js");

const VALID_SLOTS = ["main", "aux", "shared"];

const DEFAULT_SETTINGS = {
  version: 1,
  language: "en",
  stateExtractionMode: "inline", // "inline" | "aux" | "off"
  auxExtractionPrompt: DEFAULT_AUX_EXTRACTION_PROMPT,
  autoSummarizeOnReturn: false,
  autoSummarizeOnFinish: true,
  activePresetId: "default",
  activePersonaId: "default",
  activeHypaPresetId: "default",
  hotkeys: {
    chat: "F8",
    studio: "F9",
    wardrobe: "Alt+W",
    ledger: "Alt+L",
  },
  hud: {
    toastDurationMs: 4000,
  },
  providers: {
    main: {
      kind: "copilot", // "copilot" | "openai" | "gemini"
      endpoint: "",
      model: "gpt-4o",
      sendSamplingParams: false,
      temperature: 0.8,
      maxOutput: 1200,
      topP: 1.0,
      frequencyPenalty: 0,
      presencePenalty: 0,
      headers: {},
    },
    aux: {
      kind: "copilot",
      endpoint: "",
      model: "gpt-4o-mini",
      sendSamplingParams: false,
      temperature: 0.3,
      maxOutput: 800,
      topP: 1.0,
      frequencyPenalty: 0,
      presencePenalty: 0,
      headers: {},
    },
  },
};

const DEFAULT_PERSONAS = [
  {
    id: "default",
    username: "Captain",
    userNote: "",
    personaPrompt: "",
    userIcon: "",
  },
];

const DEFAULT_HYPAV3_PRESETS = [
  {
    id: "default",
    name: "Default HypaMemory v3",
    settings: {
      summarizationModel: "",
      summarizationPrompt:
        "Summarize the following roleplay turns concisely, preserving key events, promises, location changes, acquired items, and relationship shifts.",
      reSummarizationPrompt:
        "Merge and condense the following summaries while preserving important facts, emotional beats, and ongoing plot threads.",
      memoryTokensRatio: 0.25,
      extraSummarizationRatio: 0.2,
      maxChatsPerSummary: 12,
      recentMemoryRatio: 0.4,
      similarMemoryRatio: 0.4,
      enableSimilarityCorrection: false,
      preserveOrphanedMemory: true,
      processRegexScript: false,
      doNotSummarizeUserMessage: false,
      summaryChunkSeparator: "\n\n",
      queryChatCount: 4,
      alwaysToggleOn: true,
    },
  },
];

function cloneData(val) {
  if (val === null || val === undefined || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(cloneData);
  const out = {};
  const keys = Object.keys(val);
  for (let i = 0; i < keys.length; i++) {
    out[keys[i]] = cloneData(val[keys[i]]);
  }
  return out;
}

function deepMerge(base, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return base;
  const out = Object.assign({}, base);
  const keys = Object.keys(patch);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = patch[k];
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      base &&
      base[k] &&
      typeof base[k] === "object" &&
      !Array.isArray(base[k])
    ) {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      out[k] = cloneData(v);
    }
  }
  return out;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

function safeId(raw, fallback) {
  const cleaned = String(raw || fallback || "default")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "_");
  return cleaned || "default";
}

function loadOptionalSibling(relPath) {
  try {
    return require(relPath);
  } catch {
    return null;
  }
}

function createNoopSnapshotStore() {
  return {
    saveSnapshot() {
      throw new Error("SnapshotStore is unavailable.");
    },
    loadSnapshot() {
      return null;
    },
    deleteBySlot() {
      return { deleted: false };
    },
    deleteSlotSnapshot() {
      return { deleted: false };
    },
    listSnapshots() {
      return [];
    },
    exportAll() {
      return { format: "tits-ai-mod-bundle", version: 1, exportedAt: Date.now(), count: 0, snapshots: {} };
    },
    exportBundle() {
      return { format: "tits-ai-mod-bundle", version: 1, exportedAt: Date.now(), count: 0, snapshots: {} };
    },
    importBundle() {
      return { imported: 0 };
    },
  };
}

function createNoopCredentials() {
  return {
    isEncryptionAvailable() {
      return false;
    },
    encryptString() {
      throw new Error("DPAPI unavailable.");
    },
    decryptString() {
      throw new Error("DPAPI unavailable.");
    },
  };
}

/**
 * Resolve stored token with slot fallback:
 *   aux  -> aux -> shared -> main
 *   main -> main -> shared
 *   shared -> shared
 */
function resolveTokenWithFallback(roleOrSlot, getSlotToken) {
  const slot = VALID_SLOTS.indexOf(roleOrSlot) !== -1 ? roleOrSlot : "main";
  const order =
    slot === "aux"
      ? ["aux", "shared", "main"]
      : slot === "main"
      ? ["main", "shared"]
      : ["shared"];
  for (let i = 0; i < order.length; i++) {
    const t = getSlotToken(order[i]);
    if (t) return t;
  }
  return "";
}

/**
 * Create and register all TiTS AI Mod IPC handlers.
 * Supports dependency injection for pure Node unit tests.
 */
function createHandlers(app, ipcMain, dialog, shell, opts) {
  const options = opts || {};
  const modRootDir = options.modRootDir || path.resolve(__dirname, "../..");
  const modDataDir = options.dataDir || path.join(app.getPath("userData"), "tits-ai-mod");
  const configDir = path.join(modDataDir, "config");
  const presetsDir = path.join(configDir, "presets");
  const userProfilesDir = path.join(configDir, "profiles");
  const bundledProfilesDir = options.bundledProfilesDir || path.join(modRootDir, "profiles");

  const settingsPath = path.join(configDir, "settings.json");
  const personasPath = path.join(configDir, "personas.json");
  const hypaPresetsPath = path.join(configDir, "hypav3-presets.json");
  const secretPath = path.join(configDir, "credentials.enc.json");

  fs.mkdirSync(modDataDir, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(presetsDir, { recursive: true });
  fs.mkdirSync(userProfilesDir, { recursive: true });

  const credMod = loadOptionalSibling("./credentials.cjs");
  const dpapiAdapter = options.credentials || credMod || createNoopCredentials();

  let credentialStore = options.credentialStore || null;
  if (!credentialStore && credMod && typeof credMod.CredentialStore === "function") {
    credentialStore = new credMod.CredentialStore(secretPath, { dpapi: dpapiAdapter });
  }
  if (!credentialStore) {
    // Minimal fallback wrapper when credentials.cjs is unavailable
    const fallbackSession = { main: "", aux: "", shared: "" };
    credentialStore = {
      setToken(slot, token, setOpts) {
        const s = VALID_SLOTS.indexOf(slot) !== -1 ? slot : "main";
        const clean = typeof token === "string" ? token.trim() : "";
        if (!clean) {
          fallbackSession[s] = "";
          return { saved: true, cleared: true, slot: s, sessionOnly: false };
        }
        fallbackSession[s] = clean;
        return { saved: true, cleared: false, slot: s, sessionOnly: Boolean(setOpts && setOpts.sessionOnly) };
      },
      getToken(slot) {
        const s = VALID_SLOTS.indexOf(slot) !== -1 ? slot : "main";
        return fallbackSession[s] || "";
      },
      resolveToken(role) {
        const token = resolveTokenWithFallback(role, (s) => fallbackSession[s] || "");
        return { token, resolvedSlot: token ? role : null };
      },
      getStatus() {
        return {
          hasMainToken: Boolean(fallbackSession.main),
          hasAuxToken: Boolean(fallbackSession.aux),
          hasSharedToken: Boolean(fallbackSession.shared),
          dpapiAvailable: Boolean(dpapiAdapter.isEncryptionAvailable()),
          sessionOnlySlots: VALID_SLOTS.filter((s) => Boolean(fallbackSession[s])),
        };
      },
    };
  }

  let snapshotStore = options.snapshotStore || null;
  if (!snapshotStore) {
    const snapMod = loadOptionalSibling("./snapshot-store.cjs");
    if (snapMod && typeof snapMod.SnapshotStore === "function") {
      snapshotStore = new snapMod.SnapshotStore(modDataDir);
    } else {
      snapshotStore = createNoopSnapshotStore();
    }
  }

  const copilotAuth = options.copilotAuth || defaultCopilotAuth;
  const activeRequests = new Map();
  let cachedSettings = null;

  function loadSettings() {
    if (cachedSettings) return cloneData(cachedSettings);
    try {
      if (fs.existsSync(settingsPath)) {
        const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
        cachedSettings = deepMerge(DEFAULT_SETTINGS, parsed);
        return cloneData(cachedSettings);
      }
    } catch {
      // fallback to defaults
    }
    cachedSettings = cloneData(DEFAULT_SETTINGS);
    return cloneData(cachedSettings);
  }

  function saveSettings(patch) {
    const next = deepMerge(loadSettings(), patch);
    writeJsonAtomic(settingsPath, next);
    cachedSettings = next;
    return cloneData(next);
  }

  function loadPresets() {
    const presets = {};
    if (fs.existsSync(presetsDir)) {
      const files = fs.readdirSync(presetsDir);
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file.endsWith(".json")) continue;
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(presetsDir, file), "utf8"));
          if (parsed && typeof parsed === "object") {
            const id = safeId(parsed.id || file.replace(/\.json$/i, ""), "default");
            parsed.id = id;
            presets[id] = parsed;
          }
        } catch {
          // ignore corrupt preset file
        }
      }
    }
    if (!presets.default) {
      presets.default = createDefaultPreset();
    } else {
      migrateDefaultLiveContextBlock(presets.default);
    }
    return presets;
  }

  function savePresetFile(preset) {
    if (!preset || typeof preset !== "object") return null;
    const id = safeId(preset.id || preset.name, "preset");
    const clean = cloneData(preset);
    clean.id = id;
    writeJsonAtomic(path.join(presetsDir, `${id}.json`), clean);
    return clean;
  }

  function deletePresetFile(id) {
    const sid = safeId(id, "");
    if (!sid || sid === "default") return false;
    const target = path.join(presetsDir, `${sid}.json`);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      return true;
    }
    return false;
  }

  function loadPersonas() {
    try {
      if (fs.existsSync(personasPath)) {
        const parsed = JSON.parse(fs.readFileSync(personasPath, "utf8"));
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // fallback to defaults
    }
    return cloneData(DEFAULT_PERSONAS);
  }

  function savePersonas(list) {
    const arr = Array.isArray(list) && list.length > 0 ? cloneData(list) : cloneData(DEFAULT_PERSONAS);
    writeJsonAtomic(personasPath, arr);
    return arr;
  }

  function loadHypaPresets() {
    try {
      if (fs.existsSync(hypaPresetsPath)) {
        const parsed = JSON.parse(fs.readFileSync(hypaPresetsPath, "utf8"));
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // fallback to defaults
    }
    return cloneData(DEFAULT_HYPAV3_PRESETS);
  }

  function saveHypaPresets(list) {
    const arr =
      Array.isArray(list) && list.length > 0 ? cloneData(list) : cloneData(DEFAULT_HYPAV3_PRESETS);
    writeJsonAtomic(hypaPresetsPath, arr);
    return arr;
  }

  function readSlotToken(slot) {
    const s = VALID_SLOTS.indexOf(slot) !== -1 ? slot : "main";
    return credentialStore.getToken(s);
  }

  function writeSlotToken(slot, token, optsObj) {
    const s = VALID_SLOTS.indexOf(slot) !== -1 ? slot : "main";
    const sessionOnly = Boolean(optsObj && optsObj.sessionOnly);
    if (copilotAuth && typeof copilotAuth.clearCache === "function") {
      copilotAuth.clearCache();
    }
    const res = credentialStore.setToken(s, token, { sessionOnly });
    const cleared = Boolean(res && res.cleared);
    const isSession = Boolean(res && res.sessionOnly);
    return {
      saved: !cleared && Boolean(res && res.saved !== false),
      cleared,
      mode: cleared ? "cleared" : isSession ? "session" : "dpapi",
      sessionOnly: isSession,
      slot: s,
    };
  }

  function resolveToken(roleOrSlot) {
    const res = credentialStore.resolveToken(roleOrSlot);
    if (res && typeof res === "object") {
      return res.token || "";
    }
    return typeof res === "string" ? res : "";
  }

  function getConfigPayload() {
    const settings = loadSettings();
    const presets = loadPresets();
    const personas = loadPersonas();
    const hypav3Presets = loadHypaPresets();
    const status = credentialStore.getStatus();
    return {
      settings,
      presets,
      activePresetId: settings.activePresetId || "default",
      personas,
      activePersonaId: settings.activePersonaId || "default",
      hypav3Presets,
      activeHypaPresetId: settings.activeHypaPresetId || "default",
      hasMainToken: Boolean(status.hasMainToken),
      hasAuxToken: Boolean(status.hasAuxToken),
      hasSharedToken: Boolean(status.hasSharedToken),
      dpapiAvailable: Boolean(status.dpapiAvailable),
      sessionOnlySlots: status.sessionOnlySlots || [],
      dataDir: modDataDir,
      configDir,
    };
  }

  function saveConfigPayload(patch) {
    const p = patch && typeof patch === "object" ? patch : {};
    if (p.settings && typeof p.settings === "object") {
      saveSettings(p.settings);
    }
    const settingsPatch = {};
    if (typeof p.activePresetId === "string") settingsPatch.activePresetId = p.activePresetId;
    if (typeof p.activePersonaId === "string") settingsPatch.activePersonaId = p.activePersonaId;
    if (typeof p.activeHypaPresetId === "string") settingsPatch.activeHypaPresetId = p.activeHypaPresetId;
    if (Object.keys(settingsPatch).length > 0) {
      saveSettings(settingsPatch);
    }

    if (p.preset && typeof p.preset === "object") {
      savePresetFile(p.preset);
    }
    if (p.presets && typeof p.presets === "object") {
      const list = Array.isArray(p.presets) ? p.presets : Object.values(p.presets);
      for (let i = 0; i < list.length; i++) {
        if (list[i] && typeof list[i] === "object") {
          savePresetFile(list[i]);
        }
      }
    }
    if (Array.isArray(p.deletePresetIds)) {
      for (let i = 0; i < p.deletePresetIds.length; i++) {
        deletePresetFile(p.deletePresetIds[i]);
      }
    }
    if (Array.isArray(p.personas)) {
      savePersonas(p.personas);
    }
    if (Array.isArray(p.hypav3Presets)) {
      saveHypaPresets(p.hypav3Presets);
    }
    return getConfigPayload();
  }

  function loadProfilesFromDir(dir, targetMap, sourceLabel) {
    if (!dir || !fs.existsSync(dir)) return 0;
    let count = 0;
    const files = fs.readdirSync(dir);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file.endsWith(".profile.json")) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
        if (data && typeof data.charId === "string" && data.base) {
          targetMap[data.charId.toLowerCase()] = Object.assign({}, data, {
            _source: sourceLabel,
            _file: file,
          });
          count++;
        }
      } catch {
        // skip invalid profile file
      }
    }
    return count;
  }

  function loadAllProfiles() {
    const map = {};
    const bundledCount = loadProfilesFromDir(bundledProfilesDir, map, "bundled");
    const userCount = loadProfilesFromDir(userProfilesDir, map, "user");
    return {
      profiles: map,
      counts: {
        total: Object.keys(map).length,
        bundled: bundledCount,
        userOverrides: userCount,
      },
    };
  }

  // -------------------------------------------------------------------------
  // Register IPC Handlers (`titsai:*`)
  // -------------------------------------------------------------------------

  ipcMain.handle("titsai:getConfig", () => getConfigPayload());

  ipcMain.handle("titsai:saveConfig", (_evt, patch) => saveConfigPayload(patch));

  ipcMain.handle("titsai:setToken", (_evt, payload) => {
    const p = payload && typeof payload === "object" ? payload : {};
    const slot = VALID_SLOTS.indexOf(p.slot) !== -1 ? p.slot : "main";
    const res = writeSlotToken(slot, p.token, { sessionOnly: Boolean(p.sessionOnly) });
    const status = credentialStore.getStatus();
    return Object.assign({}, res, {
      hasMainToken: Boolean(status.hasMainToken),
      hasAuxToken: Boolean(status.hasAuxToken),
      hasSharedToken: Boolean(status.hasSharedToken),
    });
  });

  ipcMain.handle("titsai:copilotStartAuth", async () => {
    const info = await copilotAuth.startDeviceFlow();
    if (info && info.verificationUri && shell && typeof shell.openExternal === "function") {
      try {
        await shell.openExternal(info.verificationUri);
      } catch {
        // user can open manually
      }
    }
    return info;
  });

  ipcMain.handle("titsai:copilotPollAuth", async (_evt, payload) => {
    const p = payload && typeof payload === "object" ? payload : {};
    const deviceCode = p.deviceCode;
    const optsArg = p.opts && typeof p.opts === "object" ? p.opts : p;
    const slot = VALID_SLOTS.indexOf(optsArg.slot) !== -1 ? optsArg.slot : "main";
    const sessionOnly = Boolean(optsArg.sessionOnly);

    const res = await copilotAuth.pollDeviceFlowOnce(deviceCode);
    if (res && res.status === "authorized" && res.oauthToken) {
      const storeRes = writeSlotToken(slot, res.oauthToken, { sessionOnly });
      return { status: "authorized", slot, storedMode: storeRes.mode };
    }
    return res;
  });

  ipcMain.handle("titsai:listModels", async (_evt, payload) => {
    const p = payload && typeof payload === "object" ? payload : {};
    const role = p.role === "aux" ? "aux" : "main";
    const settings = loadSettings();
    const provider = resolveProviderForRole(settings, role, p.providerOverride);
    const token = resolveToken(role);
    const models = await listModels(provider, token, null, { copilotAuth });
    return { models, role };
  });

  ipcMain.handle("titsai:completeChat", async (_evt, payload) => {
    const p = payload && typeof payload === "object" ? payload : {};
    const role = p.role === "aux" ? "aux" : "main";
    const settings = loadSettings();
    const provider = resolveProviderForRole(settings, role, p.providerOverride);
    const token = resolveToken(role);
    const controller = createCancelToken();
    const id = String(p.requestId || `${Date.now()}_${Math.random()}`);
    activeRequests.set(id, controller);
    try {
      const result = await completeChat(provider, p.messages || [], token, controller.signal, {
        copilotAuth,
      });
      return Object.assign({ ok: true, role }, result);
    } catch (err) {
      return { ok: false, role, error: err && err.message ? err.message : String(err) };
    } finally {
      activeRequests.delete(id);
    }
  });

  ipcMain.handle("titsai:cancelRequest", (_evt, payload) => {
    const id = String((payload && payload.requestId) || "");
    const ctrl = activeRequests.get(id);
    if (ctrl) {
      ctrl.abort();
      activeRequests.delete(id);
      return { cancelled: true };
    }
    return { cancelled: false };
  });

  ipcMain.handle("titsai:importRisupFile", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Import RisuAI Preset (.risup / .risupreset / .json)",
      properties: ["openFile"],
      filters: [
        { name: "RisuAI Presets", extensions: ["risup", "risupreset", "json"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (canceled || !filePaths || !filePaths[0]) {
      return { imported: false };
    }
    const filePath = filePaths[0];
    const ext = path.extname(filePath).toLowerCase();
    let preset;
    if (ext === ".json") {
      preset = JSON.parse(fs.readFileSync(filePath, "utf8"));
    } else {
      const buf = fs.readFileSync(filePath);
      preset = decodeRisupBuffer(buf);
    }
    return { imported: true, preset, filePath };
  });

  ipcMain.handle("titsai:exportRisupFile", async (_evt, payload) => {
    const p = payload && typeof payload === "object" ? payload : {};
    const preset = p.preset && typeof p.preset === "object" ? p.preset : p;
    const rawZlib = Boolean(p.rawZlib);
    const defaultExt = rawZlib ? "risupreset" : "risup";
    const baseName = safeId(preset.name || preset.id || "preset", "preset");
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "Export RisuAI Preset",
      defaultPath: `${baseName}.${defaultExt}`,
      filters: [
        { name: "RisuAI Preset (.risup)", extensions: ["risup"] },
        { name: "RisuAI Raw Zlib Preset (.risupreset)", extensions: ["risupreset"] },
      ],
    });
    if (canceled || !filePath) {
      return { exported: false };
    }
    const useRawZlib =
      rawZlib || path.extname(filePath).toLowerCase() === ".risupreset";
    const encoded = encodeRisupBuffer(preset, { rawZlib: useRawZlib });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, encoded);
    fs.renameSync(tmp, filePath);
    return { exported: true, filePath };
  });

  ipcMain.handle("titsai:importHypaPreset", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Import HypaMemory v3 Preset (.json)",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (canceled || !filePaths || !filePaths[0]) {
      return { imported: false };
    }
    const filePath = filePaths[0];
    const preset = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!preset || typeof preset !== "object" || Array.isArray(preset)) {
      throw new Error("Invalid HypaV3 preset JSON.");
    }
    return { imported: true, preset, filePath };
  });

  ipcMain.handle("titsai:exportHypaPreset", async (_evt, preset) => {
    if (!preset || typeof preset !== "object") {
      throw new Error("Invalid HypaV3 preset.");
    }
    const baseName = safeId(preset.name || preset.id || "hypav3-preset", "hypav3-preset");
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "Export HypaMemory v3 Preset (.json)",
      defaultPath: `${baseName}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (canceled || !filePath) {
      return { exported: false };
    }
    writeJsonAtomic(filePath, preset);
    return { exported: true, filePath };
  });

  ipcMain.handle("titsai:loadProfiles", () => loadAllProfiles());

  ipcMain.handle("titsai:saveUserProfile", (_evt, profile) => {
    if (!profile || typeof profile.charId !== "string" || !profile.charId.trim()) {
      throw new Error("Invalid profile: missing charId.");
    }
    const cid = profile.charId.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const clean = cloneData(profile);
    delete clean._source;
    delete clean._file;
    const target = path.join(userProfilesDir, `${cid}.profile.json`);
    writeJsonAtomic(target, clean);
    return { saved: true, charId: cid, path: target };
  });

  ipcMain.handle("titsai:saveSnapshot", (_evt, payload) => {
    return snapshotStore.saveSnapshot(payload);
  });

  ipcMain.handle("titsai:loadSnapshot", (_evt, payload) => {
    return snapshotStore.loadSnapshot(payload);
  });

  ipcMain.handle("titsai:deleteSlotSnapshot", (_evt, payload) => {
    if (typeof snapshotStore.deleteBySlot === "function") {
      return snapshotStore.deleteBySlot(payload);
    }
    if (typeof snapshotStore.deleteSlotSnapshot === "function") {
      return snapshotStore.deleteSlotSnapshot(payload);
    }
    if (typeof snapshotStore.deleteSnapshot === "function") {
      return snapshotStore.deleteSnapshot(payload);
    }
    return { deleted: false };
  });

  ipcMain.handle("titsai:listSnapshots", () => {
    return snapshotStore.listSnapshots();
  });

  ipcMain.handle("titsai:exportSnapshots", async () => {
    const bundle =
      typeof snapshotStore.exportAll === "function"
        ? snapshotStore.exportAll()
        : snapshotStore.exportBundle();
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "Export TiTS AI Mod Snapshots",
      defaultPath: `tits-ai-snapshots-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (canceled || !filePath) return { exported: false };
    writeJsonAtomic(filePath, bundle);
    return { exported: true, filePath, count: bundle.count };
  });

  ipcMain.handle("titsai:importSnapshots", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Import TiTS AI Mod Snapshots",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (canceled || !filePaths || !filePaths[0]) return { imported: 0 };
    const raw = JSON.parse(fs.readFileSync(filePaths[0], "utf8"));
    return snapshotStore.importBundle(raw);
  });

  ipcMain.handle("titsai:openDataDir", async () => {
    if (shell && typeof shell.openPath === "function") {
      await shell.openPath(modDataDir);
    }
    return { opened: true, dataDir: modDataDir };
  });

  return {
    modDataDir,
    configDir,
    getConfig: getConfigPayload,
    saveConfig: saveConfigPayload,
    resolveToken,
    readSlotToken,
    writeSlotToken,
    loadAllProfiles,
  };
}

let defaultInitialized = false;

function registerHandlers(app, ipcMain, dialog, shell, opts) {
  // Support convenience call registerHandlers(modRootDir) inside Electron main.js
  if (typeof app === "string") {
    const modRootDir = app;
    if (defaultInitialized) return null;
    defaultInitialized = true;
    const electron = require("electron");
    return createHandlers(
      electron.app,
      electron.ipcMain,
      electron.dialog,
      electron.shell,
      Object.assign({ modRootDir }, opts || {})
    );
  }
  return createHandlers(app, ipcMain, dialog, shell, opts);
}

module.exports = {
  DEFAULT_SETTINGS,
  DEFAULT_PERSONAS,
  DEFAULT_HYPAV3_PRESETS,
  VALID_SLOTS,
  CopilotAuthManager,
  createCancelToken,
  resolveTokenWithFallback,
  createHandlers,
  registerHandlers,
  registerTiTSAIMod: registerHandlers,
};
