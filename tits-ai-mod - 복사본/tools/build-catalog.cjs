#!/usr/bin/env node
"use strict";

/**
 * TiTS AI Mod — Read-Only Master Catalog Builder (v1.1)
 *
 * Scans TiTS-0.9.170 bundles (`main.*.js` + `content_*.js`) and existing
 * `profiles/*.profile.json` baseline files to produce `tools/catalog-v1.1.json`.
 *
 * Strictly READ-ONLY against the game directory.
 * Zero external npm dependencies.
 */

const fs = require("fs");
const path = require("path");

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

const CHUNK_TO_LOCATION = {
  dhaal: "Dhaal",
  first14: "Misc",
  follower: "Ship / Crew",
  gastigoth: "Gastigoth",
  mhenga: "Mhen'ga",
  myrellion: "Myrellion",
  new_texas: "New Texas",
  phaedra: "Phaedra",
  poea: "Misc",
  tarkus: "Tarkus",
  tavros: "Tavros Station",
  uveto: "Uveto",
  vesperia: "Vesperia",
  zhengshi: "Zheng Shi",
};

const TAGGED_GENDER_MAP = {
  U: "Unspecified",
  M: "Male",
  F: "Female",
  MI: "Herm (Male-leaning)",
  FI: "Herm (Female-leaning)",
  N: "Neuter",
  MAX: "Unspecified",
};

// Explicit non-character combat sub-parts, UI entries, or duplicate meta-entries to skip
const EXCLUDE_PATTERNS = [
  /^(?:bulbous|twitchy|veiny)\s+tail$/i,
  /^heavy\s+gun\s+turret$/i,
  /^turret$/i,
  /^vr\s+manifestations$/i,
  /^pc$/i,
  /^test/i,
  /^unknown$/i,
];

// Explicit Phase 2 Abandoned Station Settlement VIPs (Tier 1, settlementCandidate: true)
const PHASE2_VIP_SPECS = [
  {
    charId: "tivf",
    displayName: "Tivf",
    aliases: ["Tivf", "TIVF"],
    matchNames: ["tivf"],
    primaryLocation: "Zheng Shi",
    category: "Persistent NPC",
    tier: 1,
    bustKeys: ["tivf"],
    flags: [],
    note: "Phase 2 Settlement VIP (Zheng Shi Station; name/lore expandable in Phase 2)",
  },
  {
    charId: "hyraxi_alpha",
    displayName: "Hyraxi Alpha",
    aliases: ["Hyraxi Alpha", "Hyrax Alpha"],
    matchNames: ["hyraxi alpha", "hyrax alpha"],
    primaryLocation: "Phaedra",
    category: "Recurring Enemy",
    tier: 1,
    bustKeys: ["hyrax_alpha"],
    flags: [],
    note: "Phase 2 Settlement VIP (Phaedra; name/lore expandable in Phase 2)",
  },
  {
    charId: "shock_hopper",
    displayName: "Shock Hopper",
    aliases: ["Shock Hopper"],
    matchNames: ["shock hopper"],
    primaryLocation: "Zheng Shi",
    category: "Generic Enemy",
    tier: 1,
    bustKeys: ["shock_hopper"],
    flags: [],
    note: "Phase 2 Settlement VIP (Zheng Shi Station; name/lore expandable in Phase 2)",
  },
  {
    charId: "jezzy",
    displayName: "Jezzy",
    aliases: ["Jezzy"],
    matchNames: ["jezzy"],
    primaryLocation: "Dhaal",
    category: "Persistent NPC",
    tier: 1,
    bustKeys: ["jezzy"],
    flags: [],
    note: "Phase 2 Settlement VIP (Dhaal / Narc's dungeon; name/lore expandable in Phase 2)",
  },
  {
    charId: "advanced_sexbot",
    displayName: "Advanced Sexbot (A.H.S.)",
    aliases: ["Advanced Sexbot", "Adv.Sexbot", "A.H.S."],
    matchNames: ["advanced sexbot", "a.h.s.", "ahs"],
    primaryLocation: "Ship / Crew",
    category: "Boss",
    tier: 1,
    bustKeys: ["kq_sexdoll_laquine"],
    flags: ["KQ_MINIBOSS_DOWNED"],
    note: "Phase 2 Settlement VIP (Kiro Quest miniboss; KQ_MINIBOSS_DOWNED; name/lore expandable in Phase 2)",
  },
  {
    charId: "the_twins",
    displayName: "The Twins (Model 17 & Model 18)",
    aliases: ["The Twins", "Ausar Twins", "Model 17", "Model 18"],
    matchNames: ["the twins", "model 17", "model 18", "ausar twins"],
    primaryLocation: "Ship / Crew",
    category: "Boss",
    tier: 1,
    bustKeys: ["kq_twin_a", "kq_twin_b"],
    flags: ["KQ_TWINS_DOWNED"],
    note: "Phase 2 Settlement VIP (Kiro Quest twins boss; KQ_TWINS_DOWNED; name/lore expandable in Phase 2)",
  },
];

function slugifyId(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function decodeJsStr(raw) {
  if (!raw) return "";
  try {
    return JSON.parse('"' + raw.replace(/\r/g, "\\r").replace(/\n/g, "\\n") + '"');
  } catch {
    return raw.replace(/\\n/g, "\n").replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
}

function matchLocationFromText(text) {
  const s = String(text || "").toLowerCase();
  if (!s) return "";
  if (s.includes("mhen’ga") || s.includes("mhen'ga") || s.includes("mhenga")) return "Mhen'ga";
  if (s.includes("tavros")) return "Tavros Station";
  if (s.includes("tarkus")) return "Tarkus";
  if (s.includes("new texas")) return "New Texas";
  if (s.includes("myrellion")) return "Myrellion";
  if (s.includes("uveto")) return "Uveto";
  if (s.includes("zhèng shi") || s.includes("zheng shi") || s.includes("zheng’shi") || s.includes("zhengshi")) return "Zheng Shi";
  if (s.includes("dhaal")) return "Dhaal";
  if (s.includes("phaedra")) return "Phaedra";
  if (s.includes("vesperia")) return "Vesperia";
  if (s.includes("gastigoth")) return "Gastigoth";
  if (s.includes("kiro") && (s.includes("quest") || s.includes("ship") || s.includes("event"))) return "Ship / Crew";
  if (s.includes("ship travel") || s.includes("aboard your ship") || s.includes("crew")) return "Ship / Crew";
  return "";
}

function resolveAppDir(gamePath) {
  const candidates = [
    path.join(gamePath, "resources", "app"),
    path.join(gamePath, "app"),
    gamePath,
  ];
  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir);
    if (files.some((f) => /^main\.[a-f0-9]+\.js$/i.test(f))) {
      return dir;
    }
  }
  throw new Error("Could not find main.<hash>.js under " + gamePath);
}

function parseGalleryEntries(mainJs) {
  const entries = [];
  const rx = /\{displayName:"((?:\\.|[^"\\])*)",taggedGender:(?:\$[a-zA-Z0-9_]+\.)?([A-Z0-9_]+),galleryCharacterName:"((?:\\.|[^"\\])*)",indexingBust:"((?:\\.|[^"\\])*)"(?:,lockedDescription:"((?:\\.|[^"\\])*)")?(?:,unlockedDescription:"((?:\\.|[^"\\])*)")?[^}]{0,300}\}/g;
  let m;
  while ((m = rx.exec(mainJs)) !== null) {
    const displayName = decodeJsStr(m[1]).trim();
    const genderCode = m[2];
    const galleryName = decodeJsStr(m[3]).trim();
    const bust = decodeJsStr(m[4]).trim();
    const lockedDesc = decodeJsStr(m[5] || "").trim();
    const unlockedDesc = decodeJsStr(m[6] || "").trim();
    if (!displayName) continue;
    entries.push({
      displayName,
      galleryName,
      gender: TAGGED_GENDER_MAP[genderCode] || "Unspecified",
      bustKey: bust,
      lockedDescription: lockedDesc,
      unlockedDescription: unlockedDesc,
    });
  }
  return entries;
}

function parseArgs(argv) {
  let gamePath = path.resolve(__dirname, "..", "..", "TiTS-0.9.170");
  let outPath = path.join(__dirname, "catalog-v1.1.json");
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--game" && argv[i + 1]) gamePath = path.resolve(argv[++i]);
    else if (argv[i] === "--out" && argv[i + 1]) outPath = path.resolve(argv[++i]);
  }
  return { gamePath, outPath };
}

function isPaletteOnlyDuplicate(name) {
  // Collapse pure color-swap enemy variants into a single archetype where appropriate
  if (/^(?:red|blue|green|purple|pink|black|white|gold|silver)\s+kerokora$/i.test(name)) {
    return "Kerokora";
  }
  if (/^(?:blue|green|pink|purple|red|yellow|black|white)\s+slime$/i.test(name)) {
    return "Slime";
  }
  return null;
}

function inferCategory(entry, desc, existingProfile) {
  if (entry.vipCategory) return entry.vipCategory;
  if (existingProfile) {
    if (Array.isArray(existingProfile.crewFlags) && existingProfile.crewFlags.length > 0) {
      return "Recruitable";
    }
    const role = (existingProfile.base && existingProfile.base.role) || "";
    if (/crew|companion|follower|recruitable/i.test(role)) {
      return "Recruitable";
    }
  }
  const combined = ((entry.displayName || "") + " " + (desc || "")).toLowerCase();
  if (
    /\b(boss|warmistress|overlord|matriarch|patriarch|guardian of flame|alpha behemoth|behemoth alpha|queen|king|chief|warden|director|admiral)\b/.test(combined) &&
    !/bar|shop|owner|bartender|vendor/.test(combined)
  ) {
    return "Boss";
  }
  if (/\b(recurring|rival|bounty hunter|ambush)\b/.test(combined)) {
    return "Recurring Enemy";
  }
  if (
    /\b(hostile encounters|encountered across|patrolling|raider|ganger|bandit|pirate|grenadier|gunner|heavy|rioter|techie|trooper|thrall|savant|jumper|hopper|sexdoll|slime|goo|drone|hound|wolf|beetle|spider|crab|beast|creature|goon squad|eater|clone|rancher|brute|thraggen|cockvine)\b/.test(combined) &&
    !/^(dr\.|doctor|captain|lady|lord|sir|miss)\b/i.test(entry.displayName) &&
    !existingProfile
  ) {
    return "Generic Enemy";
  }
  if (existingProfile) return "Persistent NPC";
  return "Persistent NPC";
}

function inferTier(category, isVip, existingProfile) {
  if (isVip) return 1;
  if (category === "Recruitable") return 1;
  if (category === "Persistent NPC") {
    const flagCount = existingProfile && Array.isArray(existingProfile.relatedFlags) ? existingProfile.relatedFlags.length : 0;
    return flagCount >= 12 ? 1 : 2;
  }
  if (category === "Recurring Enemy" || category === "Boss") return 2;
  return 3;
}

function main() {
  const { gamePath, outPath } = parseArgs(process.argv);
  const appDir = resolveAppDir(gamePath);
  const profilesDir = path.resolve(__dirname, "..", "profiles");

  const files = fs.readdirSync(appDir);
  const mainFile = files.find((f) => /^main\.[a-f0-9]+\.js$/i.test(f));
  const contentFiles = files.filter((f) => /^content_[a-z0-9_]+\.[a-f0-9]+\.js$/i.test(f)).sort();

  const mainJs = fs.readFileSync(path.join(appDir, mainFile), "utf8");
  const chunkSources = {};
  for (const cf of contentFiles) {
    const m = /^content_([a-z0-9_]+)\./i.exec(cf);
    const key = m ? m[1].toLowerCase() : cf;
    chunkSources[key] = fs.readFileSync(path.join(appDir, cf), "utf8");
  }

  // 1. Load existing 204 v1.0 baseline profiles
  const existingMap = new Map();
  const existingByName = new Map();
  if (fs.existsSync(profilesDir)) {
    for (const f of fs.readdirSync(profilesDir)) {
      if (!f.endsWith(".profile.json")) continue;
      try {
        const prof = JSON.parse(fs.readFileSync(path.join(profilesDir, f), "utf8"));
        if (!prof || !prof.charId) continue;
        const cid = prof.charId.toLowerCase();
        existingMap.set(cid, prof);
        if (prof.shortName) existingByName.set(prof.shortName.toLowerCase(), cid);
        if (prof.base && prof.base.displayName) existingByName.set(prof.base.displayName.toLowerCase(), cid);
      } catch {}
    }
  }

  // 2. Parse Gallery entries
  const galleryEntries = parseGalleryEntries(mainJs);
  const galleryByBust = new Map();
  const galleryByName = new Map();
  for (const g of galleryEntries) {
    if (g.bustKey) galleryByBust.set(g.bustKey.toLowerCase(), g);
    galleryByName.set(g.displayName.toLowerCase(), g);
    if (g.galleryName) galleryByName.set(g.galleryName.toLowerCase(), g);
  }

  // 3. Build unified catalog map
  const catalog = new Map();

  function ensureEntry(charId, displayName) {
    if (!catalog.has(charId)) {
      catalog.set(charId, {
        charId,
        displayName,
        aliases: [],
        bustKeys: [],
        gender: "Unspecified",
        primaryLocation: "Misc",
        locationHints: [],
        category: "Persistent NPC",
        tier: 2,
        settlementCandidate: false,
        existingProfile: false,
        relatedFlags: [],
        sourceChunks: [],
        description: "",
        notes: "",
      });
    }
    return catalog.get(charId);
  }

  function addUnique(arr, val) {
    const s = String(val || "").trim();
    if (!s) return;
    if (!arr.some((x) => x.toLowerCase() === s.toLowerCase())) arr.push(s);
  }

  // Seed with existing 204 profiles first
  for (const [cid, prof] of existingMap.entries()) {
    const e = ensureEntry(cid, (prof.base && prof.base.displayName) || prof.shortName || cid);
    e.existingProfile = true;
    if (prof.shortName) addUnique(e.aliases, prof.shortName);
    if (Array.isArray(prof.bustKeys)) {
      for (const bk of prof.bustKeys) addUnique(e.bustKeys, bk);
    }
    if (prof.gender) e.gender = prof.gender;
    if (Array.isArray(prof.locationHints)) {
      for (const lh of prof.locationHints) addUnique(e.locationHints, lh);
    }
    if (Array.isArray(prof.relatedFlags)) {
      for (const fl of prof.relatedFlags) addUnique(e.relatedFlags, fl);
    }
    if (prof.description) e.description = prof.description;

    // Match Gallery description for accurate primary location
    let gal = null;
    for (const bk of e.bustKeys) {
      if (galleryByBust.has(bk.toLowerCase())) {
        gal = galleryByBust.get(bk.toLowerCase());
        break;
      }
    }
    if (!gal && galleryByName.has(e.displayName.toLowerCase())) {
      gal = galleryByName.get(e.displayName.toLowerCase());
    }
    const galDesc = gal ? (gal.lockedDescription || gal.unlockedDescription || "") : "";
    if (!e.description && galDesc) e.description = galDesc;
    if (gal && gal.gender && (!e.gender || e.gender === "Unspecified")) e.gender = gal.gender;

    const locFromGal = matchLocationFromText(galDesc);
    const locFromBase = matchLocationFromText((prof.base && prof.base.location) || "");
    const locFromHint = e.locationHints.length ? matchLocationFromText(e.locationHints[0]) : "";
    e.primaryLocation = locFromGal || locFromBase || locFromHint || "Misc";
    e.category = inferCategory(e, galDesc || e.description, prof);
    e.tier = inferTier(e.category, false, prof);
    if (e.category === "Recruitable") e.settlementCandidate = true;
  }

  // Merge Gallery entries that are missing from existing 204 profiles
  for (const g of galleryEntries) {
    const rawName = g.displayName;
    if (EXCLUDE_PATTERNS.some((rx) => rx.test(rawName))) continue;

    // Skip if already owned by a Phase 2 VIP spec
    const lowerName = rawName.toLowerCase();
    const vipMatch = PHASE2_VIP_SPECS.find(
      (v) => v.matchNames.includes(lowerName) || v.bustKeys.some((b) => b.toLowerCase() === g.bustKey.toLowerCase())
    );
    if (vipMatch) continue;

    // Skip if already in existingMap by name or bust
    let existingCid = existingByName.get(lowerName) || existingByName.get((g.galleryName || "").toLowerCase());
    if (!existingCid && g.bustKey) {
      for (const [cid, prof] of existingMap.entries()) {
        if ((prof.bustKeys || []).some((bk) => bk.toLowerCase() === g.bustKey.toLowerCase())) {
          existingCid = cid;
          break;
        }
      }
    }
    if (existingCid) {
      const ex = catalog.get(existingCid);
      if (ex) {
        addUnique(ex.aliases, g.galleryName);
        if (g.bustKey) addUnique(ex.bustKeys, g.bustKey);
      }
      continue;
    }

    const collapsedName = isPaletteOnlyDuplicate(rawName) || rawName;
    const cid = slugifyId(collapsedName);
    if (!cid || cid.length < 2) continue;
    const e = ensureEntry(cid, collapsedName);
    addUnique(e.aliases, rawName);
    addUnique(e.aliases, g.galleryName);
    if (g.bustKey) addUnique(e.bustKeys, g.bustKey);
    if (e.gender === "Unspecified" && g.gender) e.gender = g.gender;
    const desc = g.lockedDescription || g.unlockedDescription || "";
    if (!e.description && desc) e.description = desc;
    const loc = matchLocationFromText(desc);
    if (loc) {
      if (e.primaryLocation === "Misc") e.primaryLocation = loc;
      addUnique(e.locationHints, loc);
    }
    e.category = inferCategory(e, desc, null);
    e.tier = inferTier(e.category, false, null);
  }

  // Merge missing `.short=` creature definitions from content chunks (e.g. generic enemies & local NPCs)
  for (const [chunkKey, src] of Object.entries(chunkSources)) {
    const chunkLoc = CHUNK_TO_LOCATION[chunkKey] || "Misc";
    const rx = /\b(?:this|e)\.short\s*=\s*"([^"]{2,40})"/g;
    let m;
    while ((m = rx.exec(src)) !== null) {
      const rawName = m[1].trim();
      if (!rawName || EXCLUDE_PATTERNS.some((p) => p.test(rawName))) continue;
      const lower = rawName.toLowerCase();
      if (PHASE2_VIP_SPECS.some((v) => v.matchNames.includes(lower))) continue;

      const collapsed = isPaletteOnlyDuplicate(rawName) || rawName;
      const cid = existingByName.get(lower) || slugifyId(collapsed);
      if (!cid || cid.length < 2) continue;
      const already = catalog.has(cid);
      const e = ensureEntry(cid, already ? catalog.get(cid).displayName : collapsed);
      addUnique(e.aliases, rawName);
      addUnique(e.locationHints, chunkLoc);
      if (!already) {
        e.primaryLocation = chunkLoc;
        e.category = inferCategory(e, "", null);
        e.tier = inferTier(e.category, false, null);
      }
    }
  }

  // Enforce explicit Phase 2 Settlement VIP 6 entries
  for (const vip of PHASE2_VIP_SPECS) {
    const e = ensureEntry(vip.charId, vip.displayName);
    e.displayName = vip.displayName;
    for (const a of vip.aliases) addUnique(e.aliases, a);
    for (const bk of vip.bustKeys) addUnique(e.bustKeys, bk);
    for (const fl of vip.flags) addUnique(e.relatedFlags, fl);
    e.primaryLocation = vip.primaryLocation;
    addUnique(e.locationHints, vip.primaryLocation);
    e.category = vip.category;
    e.tier = 1;
    e.settlementCandidate = true;
    e.notes = vip.note;
  }

  // Compute reference counts in main + content chunks in a single fast pass per chunk
  const allEntries = Array.from(catalog.values());
  const chunkEntries = [["main", mainJs], ...Object.entries(chunkSources)];
  const chunkWordCounts = {};

  for (const [ck, src] of chunkEntries) {
    const wc = new Map();
    const wRx = /[a-z0-9]{3,}/gi;
    let wm;
    while ((wm = wRx.exec(src)) !== null) {
      const w = wm[0].toLowerCase();
      wc.set(w, (wc.get(w) || 0) + 1);
    }
    chunkWordCounts[ck] = wc;
  }

  for (const entry of allEntries) {
    const searchName = entry.displayName.replace(/\s*\(.*?\)\s*/g, "").trim();
    const tokens = searchName
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);
    if (tokens.length === 0) continue;
    // Choose the most distinctive (longest) token for fast hit estimation; for multi-word names, use min across tokens
    const counts = [];
    for (const [ck] of chunkEntries) {
      const wc = chunkWordCounts[ck];
      let hits = Infinity;
      for (const tok of tokens) {
        const c = wc.get(tok) || 0;
        if (c < hits) hits = c;
      }
      if (hits > 0 && hits !== Infinity) {
        counts.push({ chunk: ck, hits });
      }
    }
    counts.sort((a, b) => b.hits - a.hits);
    entry.sourceChunks = counts.slice(0, 6);

    // If still Misc and has dominant content chunk hit, assign that location
    if (entry.primaryLocation === "Misc" && counts.length > 0) {
      const topContent = counts.find((c) => c.chunk !== "main" && CHUNK_TO_LOCATION[c.chunk]);
      if (topContent && CHUNK_TO_LOCATION[topContent.chunk]) {
        entry.primaryLocation = CHUNK_TO_LOCATION[topContent.chunk];
        addUnique(entry.locationHints, entry.primaryLocation);
      }
    }
  }

  // Sort deterministically by category priority -> tier -> primaryLocation -> displayName
  const catOrder = {
    Recruitable: 0,
    "Persistent NPC": 1,
    "Recurring Enemy": 2,
    Boss: 3,
    "Generic Enemy": 4,
  };
  allEntries.sort((a, b) => {
    const co = (catOrder[a.category] ?? 9) - (catOrder[b.category] ?? 9);
    if (co !== 0) return co;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.primaryLocation !== b.primaryLocation) return a.primaryLocation.localeCompare(b.primaryLocation);
    return a.displayName.localeCompare(b.displayName);
  });

  // Compute summary stats
  const byCategory = {};
  const byTier = { 1: 0, 2: 0, 3: 0 };
  const byLocation = {};
  let existingCount = 0;
  let newCount = 0;
  let settlementCount = 0;

  for (const e of allEntries) {
    byCategory[e.category] = (byCategory[e.category] || 0) + 1;
    byTier[e.tier] = (byTier[e.tier] || 0) + 1;
    byLocation[e.primaryLocation] = (byLocation[e.primaryLocation] || 0) + 1;
    if (e.existingProfile) existingCount++;
    else newCount++;
    if (e.settlementCandidate) settlementCount++;
  }

  const output = {
    schemaVersion: "1.1",
    generatedAt: new Date().toISOString(),
    source: path.basename(gamePath),
    summary: {
      total: allEntries.length,
      existingProfiles: existingCount,
      newEntries: newCount,
      settlementCandidates: settlementCount,
      byCategory,
      byTier,
      byLocation,
    },
    phase2VipIds: PHASE2_VIP_SPECS.map((v) => v.charId),
    entries: allEntries,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2), "utf8");

  console.log("=== TiTS v1.1 Master Catalog Built ===");
  console.log("Output:", outPath);
  console.log("Total:", output.summary.total, `(existing: ${existingCount}, new: ${newCount})`);
  console.log("Settlement Candidates:", settlementCount);
  console.log("By Category:", JSON.stringify(byCategory));
  console.log("By Tier:", JSON.stringify(byTier));
  console.log("By Primary Location:", JSON.stringify(byLocation));
  console.log("\n=== Phase 2 VIP 6 Verification ===");
  for (const vip of PHASE2_VIP_SPECS) {
    const found = catalog.get(vip.charId);
    console.log(
      found ? "[OK]" : "[MISSING]",
      vip.charId,
      "|",
      found.displayName,
      "|",
      found.primaryLocation,
      "|",
      found.category,
      "| tier=" + found.tier,
      "| chunks=" + found.sourceChunks.map((c) => `${c.chunk}:${c.hits}`).join(",")
    );
  }
}

main();
