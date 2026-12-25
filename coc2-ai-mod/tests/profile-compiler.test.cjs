"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { compileProfile } = require("../src/core/profile-compiler.js");

const PROFILES_DIR = path.resolve(__dirname, "../../캐릭터 프로필");

test("ProfileCompiler compiles Brint -> Brienne override and selective relationships", () => {
  const brint = JSON.parse(
    fs.readFileSync(path.join(PROFILES_DIR, "brint.profile.json"), "utf8")
  );

  // 1. Fresh stranger state (no flags, Cait not present)
  const fresh = compileProfile(brint, { flags: {}, quests: {}, partyIds: [], chars: {} }, { index: 1 });
  assert.equal(fresh.displayName, "Brint");
  assert.match(fresh.text, /^=== \[CHARACTER 1: Brint\] ===/);
  assert.equal(fresh.activeForms.length, 0);
  assert.equal(fresh.relationshipCount, 0);
  assert.ok(!fresh.text.includes('"when"'), "Raw JSON must never leak into compiled prompt");

  // 2. Brienne form + Cait present
  const brienne = compileProfile(
    brint,
    {
      flags: { BRINT_RECRUITED: 1 },
      quests: {},
      partyIds: ["brint", "cait"],
      chars: { brint: { props: {}, methods: { isBrienne: true } } },
    },
    { index: 1, presentIds: ["brint", "cait"] }
  );
  assert.equal(brienne.displayName, "Brienne");
  assert.match(brienne.text, /^=== \[CHARACTER 1: Brienne\] ===/);
  assert.ok(brienne.activeForms.length >= 1);
  assert.ok(brienne.relationshipCount >= 1);
});

test("ProfileCompiler cleanly compiles ALL 274 bundled CoC2 0.9.16 profiles with 0 errors", () => {
  const files = fs.readdirSync(PROFILES_DIR).filter((f) => f.endsWith(".profile.json"));
  assert.ok(files.length >= 270, `Expected 270+ profiles, found ${files.length}`);

  let totalTokens = 0;
  let maxTokens = 0;
  let maxChar = "";
  const emptyCtx = { flags: {}, quests: {}, partyIds: [], chars: {} };

  for (const file of files) {
    const profile = JSON.parse(fs.readFileSync(path.join(PROFILES_DIR, file), "utf8"));
    const compiled = compileProfile(profile, emptyCtx, { index: 1 });
    assert.ok(compiled.text.startsWith("=== [CHARACTER 1: "), `Bad header in ${file}`);
    assert.ok(compiled.estimatedTokens > 20, `Suspiciously empty compile in ${file}`);
    assert.ok(!compiled.text.includes('"when"'), `Raw JSON leaked in ${file}`);
    totalTokens += compiled.estimatedTokens;
    if (compiled.estimatedTokens > maxTokens) {
      maxTokens = compiled.estimatedTokens;
      maxChar = file;
    }
  }

  const avg = Math.round(totalTokens / files.length);
  console.log(
    `  [ProfileCompiler] Verified ${files.length} profiles | avg ~${avg} tokens | max ~${maxTokens} tokens (${maxChar})`
  );
});
