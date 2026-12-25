"use strict";

const { spawnSync } = require("child_process");
const path = require("path");
const fs = require("fs");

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

module.exports = {
  isEncryptionAvailable,
  encryptString,
  decryptString,
};
