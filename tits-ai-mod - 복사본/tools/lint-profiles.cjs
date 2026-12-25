#!/usr/bin/env node
"use strict";

/**
 * TiTS AI Mod — Profile Schema, Spoiler, Pink-Elephant & Parenthesis Linter (v1.1)
 */

const fs = require("fs");
const path = require("path");
const ProfileCompiler = require("../src/core/profile-compiler.js");

const CANONICAL_LOCATIONS = [
  "Ship / Crew",
  "Mhen'ga",
  "Tavros Station",
  "Tarkus",
  "New Texas",
  "Myrellion",
  "Uveto",
  "Zheng Shi",
  "Dhaal",
  "Phaedra",
  "Vesperia",
  "Gastigoth",
  "Misc",
];

const CANONICAL_CATEGORIES = [
  "Recruitable",
  "Persistent NPC",
  "Recurring Enemy",
  "Boss",
  "Generic Enemy",
];

// Pink Elephant negation patterns inside prose bullets
const PINK_ELEPHANT_RXES = [
  { name: "rather than", rx: /\brather than\b/i },
  { name: "instead of", rx: /\binstead of\b/i },
  { name: "not quite", rx: /\bnot quite\b/i },
  { name: "comma-not", rx: /,\s*not\s+(?:a|an|the|merely|just|only|actually|very|too|really|overly)\b/i },
  { name: "without overly", rx: /\bwithout overly\b/i },
  { name: "distinct from", rx: /\bdistinct from\b/i },
];

function parseArgs(argv) {
  let v11Only = false;
  let chars = [];
  let dir = path.resolve(__dirname, "..", "profiles");
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--v11-only") v11Only = true;
    else if (argv[i] === "--dir" && argv[i + 1]) dir = path.resolve(argv[++i]);
    else if (argv[i] === "--chars" && argv[i + 1]) {
      chars = argv[++i]
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    }
  }
  return { v11Only, chars, dir };
}

function collectProseLines(base) {
  const lines = [];
  if (!base || typeof base !== "object") return lines;
  const listFields = ["appearanceSummary", "personality", "background", "goals", "combatBehavior"];
  for (const field of listFields) {
    if (Array.isArray(base[field])) {
      for (let i = 0; i < base[field].length; i++) {
        lines.push({ field: `${field}[${i}]`, text: String(base[field][i] || "") });
      }
    }
  }
  if (base.speechStyle && typeof base.speechStyle === "object") {
    if (base.speechStyle.tone) {
      lines.push({ field: "speechStyle.tone", text: String(base.speechStyle.tone) });
    }
    if (Array.isArray(base.speechStyle.guidelines)) {
      for (let i = 0; i < base.speechStyle.guidelines.length; i++) {
        lines.push({ field: `speechStyle.guidelines[${i}]`, text: String(base.speechStyle.guidelines[i] || "") });
      }
    }
  }
  return lines;
}

function main() {
  const { v11Only, chars, dir } = parseArgs(process.argv);
  let files = fs.readdirSync(dir).filter((f) => f.endsWith(".profile.json")).sort();
  if (chars.length > 0) {
    const wanted = new Set(chars.map((c) => c + ".profile.json"));
    files = files.filter((f) => wanted.has(f.toLowerCase()));
  }

  let errorCount = 0;
  let warnCount = 0;
  let checked = 0;

  for (const file of files) {
    const fullPath = path.join(dir, file);
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    } catch (err) {
      console.error(`[ERROR] ${file}: Invalid JSON (${err.message})`);
      errorCount++;
      continue;
    }

    if (v11Only && doc.schemaVersion !== "1.1") continue;
    checked++;

    const errs = [];
    const warns = [];
    const expectedId = file.replace(/\.profile\.json$/i, "");

    if (typeof doc.charId !== "string" || doc.charId !== expectedId) {
      errs.push(`charId (${doc.charId}) must match filename (${expectedId})`);
    }
    for (const sField of ["globalVar", "charKey", "shortName"]) {
      if (typeof doc[sField] !== "string") errs.push(`missing string field ${sField}`);
    }
    if (doc.schemaVersion === "1.1") {
      if (!CANONICAL_LOCATIONS.includes(doc.primaryLocation)) {
        errs.push(`invalid primaryLocation: ${doc.primaryLocation}`);
      }
      if (!CANONICAL_CATEGORIES.includes(doc.category)) {
        errs.push(`invalid category: ${doc.category}`);
      }
      if (![1, 2, 3].includes(doc.tier)) {
        errs.push(`invalid tier: ${doc.tier}`);
      }
      if (typeof doc.settlementCandidate !== "boolean") {
        errs.push(`settlementCandidate must be boolean`);
      }
    }
    for (const aField of ["bustKeys", "crewFlags", "locationHints", "milestones"]) {
      if (!Array.isArray(doc[aField])) errs.push(`missing array field ${aField}`);
    }
    if (!doc.base || typeof doc.base !== "object") {
      errs.push("missing base object");
    }

    // Compile empty & high-flag
    let emptyRes = { text: "", estimatedTokens: 0, activeMilestoneIds: [], activeForms: [] };
    try {
      emptyRes = ProfileCompiler.compileProfile(doc, {}, { includeAllRelationships: true });
      if (emptyRes.text.includes("[object Object]")) errs.push("empty compile contains [object Object]");
      if (/\bNaN\b/.test(emptyRes.text)) errs.push("empty compile contains NaN");
      if (emptyRes.activeMilestoneIds.length > 0 || emptyRes.activeForms.length > 0) {
        errs.push(
          `spoiler leak under empty {}: milestones=${JSON.stringify(emptyRes.activeMilestoneIds)} forms=${JSON.stringify(emptyRes.activeForms)}`
        );
      }
    } catch (err) {
      errs.push(`compileProfile threw: ${err.message}`);
    }

    const highCtx = { flags: {}, recruitedIds: [doc.charId], crewIds: [doc.charId], partyIds: [doc.charId], chars: { [doc.charId]: { isRecruited: true, isCrew: true } } };
    for (const f of doc.relatedFlags || []) highCtx.flags[f] = 1;
    for (const f of doc.crewFlags || []) highCtx.flags[f] = 1;
    let highTokens = 0;
    try {
      const highRes = ProfileCompiler.compileProfile(doc, highCtx, { includeAllRelationships: true });
      if (highRes.text.includes("[object Object]")) errs.push("high-flag compile contains [object Object]");
      highTokens = highRes.estimatedTokens;
    } catch (err) {
      errs.push(`high-flag compileProfile threw: ${err.message}`);
    }

    // Prose rules check on v1.1 profiles
    if (doc.schemaVersion === "1.1" && doc.base) {
      const proseLines = collectProseLines(doc.base);
      let totalParens = 0;
      for (const item of proseLines) {
        for (const pe of PINK_ELEPHANT_RXES) {
          if (pe.rx.test(item.text)) {
            warns.push(`Pink-Elephant (${pe.name}) in ${item.field}`);
          }
        }
        const parenHits = (item.text.match(/\([^)]{1,120}\)/g) || []).length;
        totalParens += parenHits;
        if (parenHits >= 2) {
          warns.push(`Multiple parentheses (${parenHits}) in ${item.field}`);
        }
      }
      if (totalParens > 3) {
        warns.push(`Too many parentheses in base prose (${totalParens} > 3)`);
      }
    }

    const msCount = Array.isArray(doc.milestones) ? doc.milestones.length : 0;
    const foCount = Array.isArray(doc.formOverrides) ? doc.formOverrides.length : 0;
    const tag = errs.length > 0 ? "ERR " : warns.length > 0 ? "WARN" : "OK  ";
    console.log(
      `[${tag}] ${file.padEnd(28)} v${doc.schemaVersion || "?"} T${doc.tier || "-"} base=${String(emptyRes.estimatedTokens).padStart(4)}tok high=${String(highTokens).padStart(4)}tok ms=${String(msCount).padStart(2)} fo=${foCount}`
    );
    for (const e of errs) {
      console.error(`       ERROR: ${e}`);
      errorCount++;
    }
    for (const w of warns) {
      console.warn(`       WARN : ${w}`);
      warnCount++;
    }
  }

  console.log(`\nLint Summary: checked=${checked}, errors=${errorCount}, warnings=${warnCount}`);
  process.exit(errorCount > 0 ? 1 : 0);
}

main();
