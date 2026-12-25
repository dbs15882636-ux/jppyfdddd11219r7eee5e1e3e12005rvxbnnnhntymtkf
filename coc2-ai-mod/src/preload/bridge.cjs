"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("coc2AI", {
  version: "1.0.0",

  // Settings & Credentials
  getSettings: () => ipcRenderer.invoke("coc2ai:getSettings"),
  saveSettings: (patch) => ipcRenderer.invoke("coc2ai:saveSettings", patch),
  setToken: (token, opts = {}) =>
    ipcRenderer.invoke("coc2ai:setToken", { token, sessionOnly: Boolean(opts.sessionOnly) }),

  // GitHub Copilot OAuth Device Flow
  copilotStartAuth: () => ipcRenderer.invoke("coc2ai:copilotStartAuth"),
  copilotPollAuth: (deviceCode, opts = {}) =>
    ipcRenderer.invoke("coc2ai:copilotPollAuth", {
      deviceCode,
      sessionOnly: Boolean(opts.sessionOnly),
    }),

  // LLM Calls
  listModels: (providerOverride) =>
    ipcRenderer.invoke("coc2ai:listModels", { providerOverride }),
  completeChat: (requestId, messages, providerOverride) =>
    ipcRenderer.invoke("coc2ai:completeChat", { requestId, messages, providerOverride }),
  cancelRequest: (requestId) =>
    ipcRenderer.invoke("coc2ai:cancelRequest", { requestId }),

  // Character Profiles
  loadProfiles: () => ipcRenderer.invoke("coc2ai:loadProfiles"),
  saveUserProfile: (profile) => ipcRenderer.invoke("coc2ai:saveUserProfile", profile),

  // Zero-Contamination Sidecar Snapshots
  saveSnapshot: (payload) => ipcRenderer.invoke("coc2ai:saveSnapshot", payload),
  loadSnapshot: (payload) => ipcRenderer.invoke("coc2ai:loadSnapshot", payload),
  listSnapshots: () => ipcRenderer.invoke("coc2ai:listSnapshots"),
  exportSnapshots: () => ipcRenderer.invoke("coc2ai:exportSnapshots"),
  importSnapshots: () => ipcRenderer.invoke("coc2ai:importSnapshots"),
  openDataDir: () => ipcRenderer.invoke("coc2ai:openDataDir"),
});
