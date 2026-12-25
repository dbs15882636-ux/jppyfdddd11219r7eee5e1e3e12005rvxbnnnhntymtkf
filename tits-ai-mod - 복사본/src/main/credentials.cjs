"use strict";

const { spawnSync } = require("child_process");
const path = require("path");
const fs = require("fs");

const VALID_SLOTS = ["main", "aux", "shared"];

const powershellPath = path.join(
  process.env.SystemRoot || "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe"
);

function isEncryptionAvailable() {
  return process.platform === "win32" && fs.existsSync(powershellPath);
}

function runDpapi(mode, input) {
  if (!isEncryptionAvailable()) {
    throw new Error("Windows DPAPI encryption is unavailable on this platform.");
  }
  const body =
    mode === "encrypt"
      ? "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($value),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))"
      : "[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($value),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))";

  const script =
    '$ErrorActionPreference="Stop"; ' +
    "Add-Type -AssemblyName System.Security; " +
    "[Console]::InputEncoding=[Text.Encoding]::UTF8; " +
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); " +
    "$value=[Console]::In.ReadToEnd(); " +
    `[Console]::Out.Write((${body}))`;

  const res = spawnSync(
    powershellPath,
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      input: String(input || ""),
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    }
  );
  if (res.status !== 0 || res.error) {
    throw new Error("Windows DPAPI credential operation failed.");
  }
  return res.stdout;
}

function encryptString(plainText) {
  return runDpapi("encrypt", plainText);
}

function decryptString(base64Cipher) {
  return runDpapi("decrypt", base64Cipher);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

class CredentialStore {
  constructor(filePath, opts) {
    const options = opts || {};
    this.filePath = filePath || "";
    this._dpapi = options.dpapi || {
      isEncryptionAvailable: isEncryptionAvailable,
      encryptString: encryptString,
      decryptString: decryptString,
    };
    this._sessionTokens = {
      main: "",
      aux: "",
      shared: "",
    };
    this._persisted = this._loadFile();
  }

  _validateSlot(slot) {
    if (VALID_SLOTS.indexOf(slot) === -1) {
      throw new Error("Invalid token slot: " + String(slot));
    }
  }

  _loadFile() {
    const empty = { version: 1, slots: {} };
    if (!this.filePath) return empty;
    const candidates = [this.filePath, this.filePath + ".bak"];
    for (let i = 0; i < candidates.length; i++) {
      const p = candidates[i];
      try {
        if (fs.existsSync(p)) {
          const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
          if (parsed && typeof parsed === "object" && parsed.slots && typeof parsed.slots === "object") {
            return {
              version: 1,
              slots: Object.assign({}, parsed.slots),
            };
          }
        }
      } catch (_err) {
        // Try backup or empty
      }
    }
    return empty;
  }

  _saveFile() {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(this.filePath)) {
      try {
        JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        const bakTmp = this.filePath + ".bak.tmp";
        fs.copyFileSync(this.filePath, bakTmp);
        fs.renameSync(bakTmp, this.filePath + ".bak");
      } catch (_err) {
        // Do not overwrite good backup with corrupted primary
      }
    }
    const tmp = this.filePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this._persisted, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  setToken(slot, token, opts) {
    this._validateSlot(slot);
    const options = opts || {};
    const val = typeof token === "string" ? token.trim() : "";

    if (!val) {
      this._sessionTokens[slot] = "";
      if (this._persisted.slots && hasOwn(this._persisted.slots, slot)) {
        delete this._persisted.slots[slot];
        this._saveFile();
      }
      return { saved: true, cleared: true, slot: slot, sessionOnly: false };
    }

    const wantSessionOnly = Boolean(options.sessionOnly);
    const dpapiOk = Boolean(this._dpapi.isEncryptionAvailable());

    if (!wantSessionOnly && dpapiOk && this.filePath) {
      try {
        const encrypted = this._dpapi.encryptString(val);
        this._persisted.slots[slot] = encrypted;
        this._sessionTokens[slot] = "";
        this._saveFile();
        return { saved: true, cleared: false, slot: slot, sessionOnly: false };
      } catch (err) {
        if (options.strictDpapi) {
          throw err;
        }
        this._sessionTokens[slot] = val;
        if (hasOwn(this._persisted.slots, slot)) {
          delete this._persisted.slots[slot];
          this._saveFile();
        }
        return {
          saved: true,
          cleared: false,
          slot: slot,
          sessionOnly: true,
          fallbackReason: err && err.message ? err.message : "DPAPI encryption failed",
        };
      }
    }

    this._sessionTokens[slot] = val;
    if (wantSessionOnly && hasOwn(this._persisted.slots, slot)) {
      delete this._persisted.slots[slot];
      this._saveFile();
    }
    return {
      saved: true,
      cleared: false,
      slot: slot,
      sessionOnly: true,
    };
  }

  getToken(slot) {
    this._validateSlot(slot);
    if (this._sessionTokens[slot]) {
      return this._sessionTokens[slot];
    }
    if (this._persisted.slots && hasOwn(this._persisted.slots, slot)) {
      const cipher = this._persisted.slots[slot];
      if (typeof cipher === "string" && cipher) {
        try {
          return this._dpapi.decryptString(cipher) || "";
        } catch (_err) {
          return "";
        }
      }
    }
    return "";
  }

  resolveToken(role) {
    let order;
    if (role === "aux") {
      order = ["aux", "shared", "main"];
    } else if (role === "main") {
      order = ["main", "shared"];
    } else if (role === "shared") {
      order = ["shared"];
    } else {
      throw new Error("Invalid token role: " + String(role));
    }

    for (let i = 0; i < order.length; i++) {
      const s = order[i];
      const tok = this.getToken(s);
      if (tok) {
        return { token: tok, resolvedSlot: s };
      }
    }
    return { token: "", resolvedSlot: null };
  }

  hasToken(slot) {
    return Boolean(this.getToken(slot));
  }

  clearToken(slot) {
    return this.setToken(slot, "");
  }

  clearAll() {
    this._sessionTokens = { main: "", aux: "", shared: "" };
    this._persisted.slots = {};
    this._saveFile();
  }

  getStatus() {
    const sessionOnlySlots = [];
    for (let i = 0; i < VALID_SLOTS.length; i++) {
      const s = VALID_SLOTS[i];
      if (this._sessionTokens[s]) {
        sessionOnlySlots.push(s);
      }
    }
    return {
      hasMainToken: this.hasToken("main"),
      hasAuxToken: this.hasToken("aux"),
      hasSharedToken: this.hasToken("shared"),
      dpapiAvailable: Boolean(this._dpapi.isEncryptionAvailable()),
      sessionOnlySlots: sessionOnlySlots,
    };
  }
}

module.exports = {
  VALID_SLOTS,
  isEncryptionAvailable,
  encryptString,
  decryptString,
  CredentialStore,
};
