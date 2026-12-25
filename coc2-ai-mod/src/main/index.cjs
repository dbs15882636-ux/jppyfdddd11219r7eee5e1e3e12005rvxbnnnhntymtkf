"use strict";

const fs = require("fs");
const path = require("path");
const { app, ipcMain, dialog, shell } = require("electron");
const credentials = require("./credentials.cjs");
const { SnapshotStore } = require("./snapshot-store.cjs");
const { copilotAuth, completeChat, listModels } = require("./llm-client.cjs");

const DEFAULT_SETTINGS = {
  version: 1,
  language: "en", // Default English (matches CoC2 original prose); switchable in Settings
  autoSummarizeAfterTurns: 12,
  maxRecentTurns: 10,
  softProfileTokenTarget: 1000,
  hotkeys: {
    chat: "F8",
    settings: "F9",
  },
  provider: {
    kind: "copilot", // "copilot" | "openai" | "gemini"
    endpoint: "",
    model: "gpt-4o",
    temperature: 0.8,
    maxOutput: 1200,
    topP: 1.0,
    frequencyPenalty: 0,
    presencePenalty: 0,
    headers: {},
  },
  prompts: {
    mainPrompt: "",
    rpPrompt: "",
    globalNote: "",
    authorNote: "",
  },
  personas: [
    {
      id: "default",
      name: "Default Champion",
      description: "",
    },
  ],
  activePersonaId: "default",
  customGuidelines: "",
  playerPersonaNote: "",
  enableVolatileStatOverlay: true, // Track B: reversible runtime stat deltas (0% vanilla save contamination)
  worldSim: {
    enabled: true,
    tickHours: 6,
    speedMultiplier: 1.0,
    minCorruptors: 2,
    warmupHours: 24,
    gmView: false,
  },
};

let initialized = false;
let modDataDir = "";
let settingsPath = "";
let secretPath = "";
let userProfilesDir = "";
let bundledProfilesDir = "";
let snapshotStore = null;
let cachedSettings = null;
let sessionSecret = ""; // fallback if DPAPI unavailable
const activeRequests = new Map(); // requestId -> cancelToken

function createCancelToken() {
  const listeners = new Set();
  const signal = {
    aborted: false,
    addEventListener(type, fn) {
      if (type !== "abort" || typeof fn !== "function") return;
      if (signal.aborted) fn();
      else listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "abort") listeners.delete(fn);
    },
  };
  return {
    signal,
    abort() {
      if (signal.aborted) return;
      signal.aborted = true;
      for (const fn of Array.from(listeners)) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
      listeners.clear();
    },
  };
}

function deepMerge(base, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object") {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function loadSettings() {
  if (cachedSettings) return cachedSettings;
  try {
    if (fs.existsSync(settingsPath)) {
      const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      cachedSettings = deepMerge(DEFAULT_SETTINGS, parsed);
      return cachedSettings;
    }
  } catch {
    // fallback to defaults
  }
  cachedSettings = deepMerge(DEFAULT_SETTINGS, {});
  return cachedSettings;
}

function saveSettings(patch) {
  const next = deepMerge(loadSettings(), patch);
  const tmp = `${settingsPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, settingsPath);
  cachedSettings = next;
  return next;
}

function readStoredToken() {
  if (sessionSecret) return sessionSecret;
  try {
    if (!fs.existsSync(secretPath)) return "";
    const payload = JSON.parse(fs.readFileSync(secretPath, "utf8"));
    if (payload.mode === "dpapi" && payload.cipher) {
      return credentials.decryptString(payload.cipher);
    }
  } catch {
    // ignore corrupt credential file
  }
  return "";
}

function writeStoredToken(token, { sessionOnly = false } = {}) {
  const clean = String(token || "").trim();
  copilotAuth.clearCache();
  if (!clean) {
    sessionSecret = "";
    try {
      if (fs.existsSync(secretPath)) fs.unlinkSync(secretPath);
    } catch {
      // ignore
    }
    return { saved: false, mode: "cleared" };
  }

  if (sessionOnly || !credentials.isEncryptionAvailable()) {
    sessionSecret = clean;
    return { saved: true, mode: "session" };
  }

  const cipher = credentials.encryptString(clean);
  const tmp = `${secretPath}.tmp`;
  fs.writeFileSync(
    tmp,
    JSON.stringify({ mode: "dpapi", updatedAt: Date.now(), cipher }, null, 2),
    "utf8"
  );
  fs.renameSync(tmp, secretPath);
  sessionSecret = "";
  return { saved: true, mode: "dpapi" };
}

function loadProfilesFromDir(dir, targetMap, sourceLabel) {
  if (!dir || !fs.existsSync(dir)) return 0;
  let count = 0;
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".profile.json")) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      if (data && typeof data.charId === "string" && data.base) {
        targetMap[data.charId.toLowerCase()] = {
          ...data,
          _source: sourceLabel,
          _file: file,
        };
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

function registerCoc2AIMod(modRootDir) {
  if (initialized) return;
  initialized = true;

  modDataDir = path.join(app.getPath("userData"), "coc2-ai-mod");
  settingsPath = path.join(modDataDir, "settings.json");
  secretPath = path.join(modDataDir, "credentials.enc.json");
  userProfilesDir = path.join(modDataDir, "profiles");
  bundledProfilesDir = path.join(modRootDir, "profiles");

  fs.mkdirSync(modDataDir, { recursive: true });
  fs.mkdirSync(userProfilesDir, { recursive: true });
  snapshotStore = new SnapshotStore(modDataDir);

  // Settings & Credentials
  ipcMain.handle("coc2ai:getSettings", () => ({
    settings: loadSettings(),
    hasToken: Boolean(readStoredToken()),
    dpapiAvailable: credentials.isEncryptionAvailable(),
    dataDir: modDataDir,
  }));

  ipcMain.handle("coc2ai:saveSettings", (_evt, patch) => {
    const updated = saveSettings(patch);
    return { settings: updated };
  });

  ipcMain.handle("coc2ai:setToken", (_evt, { token, sessionOnly }) => {
    return writeStoredToken(token, { sessionOnly: Boolean(sessionOnly) });
  });

  // GitHub Copilot Device Flow OAuth
  ipcMain.handle("coc2ai:copilotStartAuth", async () => {
    const info = await copilotAuth.startDeviceFlow();
    if (info.verificationUri) {
      try {
        await shell.openExternal(info.verificationUri);
      } catch {
        // user can open manually
      }
    }
    return info;
  });

  ipcMain.handle("coc2ai:copilotPollAuth", async (_evt, { deviceCode, sessionOnly }) => {
    const res = await copilotAuth.pollDeviceFlowOnce(deviceCode);
    if (res.status === "authorized" && res.oauthToken) {
      const storeRes = writeStoredToken(res.oauthToken, { sessionOnly: Boolean(sessionOnly) });
      return { status: "authorized", storedMode: storeRes.mode };
    }
    return res;
  });

  // LLM Completion & Models
  ipcMain.handle("coc2ai:listModels", async (_evt, { providerOverride } = {}) => {
    const settings = loadSettings();
    const provider = deepMerge(settings.provider, providerOverride || {});
    const token = readStoredToken();
    const models = await listModels(provider, token);
    return { models };
  });

  ipcMain.handle("coc2ai:completeChat", async (_evt, { requestId, messages, providerOverride }) => {
    const settings = loadSettings();
    const provider = deepMerge(settings.provider, providerOverride || {});
    const token = readStoredToken();
    const controller = createCancelToken();
    const id = String(requestId || `${Date.now()}_${Math.random()}`);
    activeRequests.set(id, controller);
    try {
      const result = await completeChat(provider, messages, token, controller.signal);
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    } finally {
      activeRequests.delete(id);
    }
  });

  ipcMain.handle("coc2ai:cancelRequest", (_evt, { requestId }) => {
    const ctrl = activeRequests.get(String(requestId));
    if (ctrl) {
      ctrl.abort();
      activeRequests.delete(String(requestId));
      return { cancelled: true };
    }
    return { cancelled: false };
  });

  // Character Profiles (bundled + user overrides)
  ipcMain.handle("coc2ai:loadProfiles", () => loadAllProfiles());

  ipcMain.handle("coc2ai:saveUserProfile", (_evt, profile) => {
    if (!profile || typeof profile.charId !== "string" || !profile.charId.trim()) {
      throw new Error("Invalid profile: missing charId.");
    }
    const safeId = profile.charId.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const clean = { ...profile };
    delete clean._source;
    delete clean._file;
    const target = path.join(userProfilesDir, `${safeId}.profile.json`);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2), "utf8");
    fs.renameSync(tmp, target);
    return { saved: true, charId: safeId, path: target };
  });

  // Zero-Contamination Sidecar Snapshots
  ipcMain.handle("coc2ai:saveSnapshot", (_evt, payload) => {
    return snapshotStore.saveSnapshot(payload);
  });

  ipcMain.handle("coc2ai:loadSnapshot", (_evt, payload) => {
    return snapshotStore.loadSnapshot(payload);
  });

  ipcMain.handle("coc2ai:listSnapshots", () => {
    return snapshotStore.listSnapshots();
  });

  ipcMain.handle("coc2ai:exportSnapshots", async () => {
    const bundle = snapshotStore.exportBundle();
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "Export CoC2 AI Mod Memory Bundle",
      defaultPath: `coc2-ai-memories-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (canceled || !filePath) return { exported: false };
    fs.writeFileSync(filePath, JSON.stringify(bundle, null, 2), "utf8");
    return { exported: true, filePath, count: bundle.count };
  });

  ipcMain.handle("coc2ai:importSnapshots", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Import CoC2 AI Mod Memory Bundle",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (canceled || !filePaths || !filePaths[0]) return { imported: 0 };
    const raw = JSON.parse(fs.readFileSync(filePaths[0], "utf8"));
    return snapshotStore.importBundle(raw);
  });

  ipcMain.handle("coc2ai:openDataDir", async () => {
    await shell.openPath(modDataDir);
    return { opened: true };
  });
}

module.exports = { registerCoc2AIMod, DEFAULT_SETTINGS };
