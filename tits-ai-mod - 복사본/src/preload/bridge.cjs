"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("titsAI", {
  version: "1.0.0",

  // Config & Credentials
  getConfig: function () {
    return ipcRenderer.invoke("titsai:getConfig");
  },
  saveConfig: function (patch) {
    return ipcRenderer.invoke("titsai:saveConfig", patch);
  },
  setToken: function (slot, token, opts) {
    const options = opts || {};
    return ipcRenderer.invoke("titsai:setToken", {
      slot: slot,
      token: token,
      sessionOnly: Boolean(options.sessionOnly),
    });
  },
  copilotStartAuth: function () {
    return ipcRenderer.invoke("titsai:copilotStartAuth");
  },
  copilotPollAuth: function (deviceCode, opts) {
    const options = opts || {};
    return ipcRenderer.invoke("titsai:copilotPollAuth", {
      deviceCode: deviceCode,
      slot: options.slot || "main",
      sessionOnly: Boolean(options.sessionOnly),
    });
  },

  // LLM Routing (role: 'main' | 'aux')
  listModels: function (role, providerOverride) {
    return ipcRenderer.invoke("titsai:listModels", {
      role: role,
      providerOverride: providerOverride,
    });
  },
  completeChat: function (requestId, messages, opts) {
    const options = opts || {};
    return ipcRenderer.invoke("titsai:completeChat", {
      requestId: requestId,
      messages: messages,
      role: options.role || "main",
      providerOverride: options.providerOverride,
    });
  },
  cancelRequest: function (requestId) {
    return ipcRenderer.invoke("titsai:cancelRequest", { requestId: requestId });
  },

  // .risup / .risupreset Codec & Dialogs
  importRisupFile: function () {
    return ipcRenderer.invoke("titsai:importRisupFile");
  },
  exportRisupFile: function (preset) {
    return ipcRenderer.invoke("titsai:exportRisupFile", preset);
  },

  // HypaV3 .json Preset File Dialogs
  importHypaPreset: function () {
    return ipcRenderer.invoke("titsai:importHypaPreset");
  },
  exportHypaPreset: function (preset) {
    return ipcRenderer.invoke("titsai:exportHypaPreset", preset);
  },

  // Profiles
  loadProfiles: function () {
    return ipcRenderer.invoke("titsai:loadProfiles");
  },
  saveUserProfile: function (profile) {
    return ipcRenderer.invoke("titsai:saveUserProfile", profile);
  },

  // Sidecar Snapshots
  saveSnapshot: function (payload) {
    return ipcRenderer.invoke("titsai:saveSnapshot", payload);
  },
  loadSnapshot: function (payload) {
    return ipcRenderer.invoke("titsai:loadSnapshot", payload);
  },
  deleteSlotSnapshot: function (payload) {
    return ipcRenderer.invoke("titsai:deleteSlotSnapshot", payload);
  },
  listSnapshots: function () {
    return ipcRenderer.invoke("titsai:listSnapshots");
  },
  exportSnapshots: function () {
    return ipcRenderer.invoke("titsai:exportSnapshots");
  },
  importSnapshots: function () {
    return ipcRenderer.invoke("titsai:importSnapshots");
  },
  openDataDir: function () {
    return ipcRenderer.invoke("titsai:openDataDir");
  },
});
