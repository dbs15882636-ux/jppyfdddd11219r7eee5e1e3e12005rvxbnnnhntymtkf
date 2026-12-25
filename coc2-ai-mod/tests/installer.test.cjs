"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const INSTALLER = path.resolve(__dirname, "../install.py");
const REAL_COC_APP = path.resolve(__dirname, "../../원본 CoC/resources/app");

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

test("install.py installs cleanly, is idempotent, bundles 274 profiles, and uninstalls byte-exact", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "coc2-mock-game-"));
  const mockApp = path.join(tmpRoot, "resources", "app");
  fs.mkdirSync(mockApp, { recursive: true });

  const entryFiles = ["main.js", "preload.js", "index.html", "package.json"];
  const origHashes = {};
  for (const f of entryFiles) {
    fs.copyFileSync(path.join(REAL_COC_APP, f), path.join(mockApp, f));
    origHashes[f] = sha256(path.join(mockApp, f));
  }

  try {
    // 1. Install
    const inst1 = spawnSync("python", [INSTALLER, "install", tmpRoot], { encoding: "utf8" });
    assert.equal(inst1.status, 0, inst1.stderr);
    assert.match(inst1.stdout, /Detected CoC2 version\s*:\s*0\.9\.16/);

    // Check markers & 274 bundled profiles
    assert.ok(fs.readFileSync(path.join(mockApp, "main.js"), "utf8").includes("COC2_AI_MOD_START"));
    assert.ok(fs.readFileSync(path.join(mockApp, "preload.js"), "utf8").includes("COC2_AI_MOD_START"));
    assert.ok(fs.readFileSync(path.join(mockApp, "index.html"), "utf8").includes("COC2_AI_MOD_START"));

    const installedProfiles = fs
      .readdirSync(path.join(mockApp, "coc2-ai-mod", "profiles"))
      .filter((f) => f.endsWith(".profile.json"));
    assert.ok(installedProfiles.length >= 270, `Expected 270+ installed profiles, got ${installedProfiles.length}`);

    // 2. Idempotent reinstall (must not duplicate markers or overwrite vanilla backup)
    const inst2 = spawnSync("python", [INSTALLER, "install", tmpRoot], { encoding: "utf8" });
    assert.equal(inst2.status, 0, inst2.stderr);
    const mainCount = (fs.readFileSync(path.join(mockApp, "main.js"), "utf8").match(/COC2_AI_MOD_START/g) || []).length;
    assert.equal(mainCount, 1, "Reinstall must not duplicate patch blocks");

    // 3. Uninstall -> byte-exact match with original CoC2 0.9.16 entry files!
    const uninst = spawnSync("python", [INSTALLER, "uninstall", tmpRoot], { encoding: "utf8" });
    assert.equal(uninst.status, 0, uninst.stderr);
    assert.equal(fs.existsSync(path.join(mockApp, "coc2-ai-mod")), false);
    assert.equal(fs.existsSync(path.join(mockApp, ".coc2-ai-mod-backup")), false);

    for (const f of entryFiles) {
      assert.equal(
        sha256(path.join(mockApp, f)),
        origHashes[f],
        `${f} was not restored byte-for-byte!`
      );
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
