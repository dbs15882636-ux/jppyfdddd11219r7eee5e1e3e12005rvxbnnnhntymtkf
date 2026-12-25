#!/usr/bin/env node
"use strict";

/**
 * TiTS AI Mod — Read-Only Character Source Dossier Extractor (v1.1)
 *
 * Extracts real constructors, appearance functions, dialogue lines, quotes,
 * combat AI, sexual preferences, Gallery descriptions, and flag contexts from
 * TiTS-0.9.170 into concise per-character dossiers (`tools/dossiers/<charId>.txt`)
 * capped around 28 KB so authors/agents can ground every detail directly in source.
 */

const fs = require("fs");
const path = require("path");

const MAX_DOSSIER_BYTES = 28000;

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

function cleanSnippet(raw) {
  return String(raw || "")
    .replace(/\\n/g, " ")
    .replace(/\\t/g, " ")
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseGalleryMap(mainJs) {
  const list = [];
  const rx = /\{displayName:"((?:\\.|[^"\\])*)",taggedGender:(?:\$[a-zA-Z0-9_]+\.)?([A-Z0-9_]+),galleryCharacterName:"((?:\\.|[^"\\])*)",indexingBust:"((?:\\.|[^"\\])*)"(?:,lockedDescription:"((?:\\.|[^"\\])*)")?(?:,unlockedDescription:"((?:\\.|[^"\\])*)")?[^}]{0,300}\}/g;
  let m;
  while ((m = rx.exec(mainJs)) !== null) {
    list.push({
      displayName: cleanSnippet(m[1]),
      genderCode: m[2],
      galleryName: cleanSnippet(m[3]),
      bustKey: cleanSnippet(m[4]),
      lockedDescription: cleanSnippet(m[5] || ""),
      unlockedDescription: cleanSnippet(m[6] || ""),
    });
  }
  return list;
}

function findSnippets(src, rx, maxHits, before, after) {
  const hits = [];
  const seenPos = [];
  const flags = rx.flags.includes("g") ? rx.flags : rx.flags + "g";
  const gRx = new RegExp(rx.source, flags);
  let m;
  while ((m = gRx.exec(src)) !== null) {
    if (m[0].length === 0) {
      gRx.lastIndex++;
      continue;
    }
    if (seenPos.some((p) => Math.abs(p - m.index) < Math.max(250, Math.floor(after * 0.6)))) {
      continue;
    }
    seenPos.push(m.index);
    const s = Math.max(0, m.index - before);
    const e = Math.min(src.length, m.index + m[0].length + after);
    hits.push(cleanSnippet(src.slice(s, e)));
    if (hits.length >= maxHits) break;
  }
  return hits;
}

function parseArgs(argv) {
  let gamePath = path.resolve(__dirname, "..", "..", "TiTS-0.9.170");
  let outDir = path.join(__dirname, "dossiers");
  let chars = [];
  let batch1 = false;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--game" && argv[i + 1]) gamePath = path.resolve(argv[++i]);
    else if (argv[i] === "--out" && argv[i + 1]) outDir = path.resolve(argv[++i]);
    else if (argv[i] === "--batch1") batch1 = true;
    else if (argv[i] === "--chars" && argv[i + 1]) {
      chars.push(
        ...argv[++i]
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      );
    } else if (argv[i] === "--chars-file" && argv[i + 1]) {
      const raw = fs.readFileSync(path.resolve(argv[++i]), "utf8").trim();
      let list = [];
      if (raw.startsWith("[") || raw.startsWith("{")) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed.map((x) => (typeof x === "string" ? x : x && x.charId));
        } else if (Array.isArray(parsed.entries)) {
          list = parsed.entries.map((x) => (typeof x === "string" ? x : x && x.charId));
        } else if (Array.isArray(parsed.ids)) {
          list = parsed.ids.map((x) => (typeof x === "string" ? x : x && x.charId));
        }
      } else {
        list = raw.split(/[\r\n,]+/);
      }
      chars.push(...list.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean));
    }
  }
  return { gamePath, outDir, chars: Array.from(new Set(chars)), batch1 };
}

// Custom search overrides for tricky characters whose internal IDs differ from display names
const CUSTOM_NEEDLES = {
  gooarmor: ["Nova", "GooArmor", "GOO_ARMOR", "gooArmor", "NOVA_"],
  wulfe: ["Siegwulfe", "Wulfe", "SIEGWULFE", "WULFE_"],
  slyv: ["Slyveren", "slyv", "SLYVEREN", "SLYV_"],
  varmintpet: ["varmint", "VARMINT", "varmintPet"],
  advanced_sexbot: ["KQ_MINIBOSS_DOWNED", "Advanced Sexbot", "Adv.Sexbot", "KQ_SEXDOLL_LAQUINE", "kq_sexdoll_laquine"],
  the_twins: ["KQ_TWINS_DOWNED", "twinSexdollEncounter", "Model 17", "Model 18", "kq_twin_a", "kq_twin_b", "Ausar “Twins”"],
  shock_hopper: ["Shock Hopper", "shockHopper", "SHOCK_HOPPER"],
  hyraxi_alpha: ["Hyraxi Alpha", "HYRAX_ALPHA", "As you take a moment to check out the yeen raider"],
  bored_jumper: ["bored Jumper", "Bored Jumper", "BORED_JUMPER_CANINE", "BORED_JUMPER_HORSE", "BJUMPER_"],
  tivf: ["Tivf", "TIVF", "tivf"],
  jezzy: ["Jezzy", "JEZZY", "jezzy"],
  zeroplus: ["Zero Plus", "zeroPlus", "ZERO_PLUS", "zeroplus", "ZPlus"],
  bess: ["Bess", "BESS_", "bess.", "Ben"],
  reaha: ["Reaha", "REAHA_", "reaha."],
  howinn: ["Howinn", "HOWINN", "howinn"],
  vko: ["V-Ko", "VKO", "vko"],
  rklah: ["R.K. Lah", "RK Lah", "RKLAH", "rklah"],
  drbadger: ["Dr. Badger", "Badger", "DR_BADGER", "BADGER_"],
  doctorlash: ["Dr. Lash", "Doctor Lash", "LASH_"],
  gabchem: ["gabilani chemist", "GABCHEM", "gabchem"],
  ginny: ["Ginny", "gabilani XO", "GINNY"],
  defilednursedroid1: ["Nurse Mask", "masked nursedroid", "defilednursedroid1", "NURSE_MASK"],
  defilednursedroid2: ["Nurse Defile", "scarred nursedroid", "defilednursedroid2", "NURSE_DEFILE"],
  defilednursedroid3: ["Nurse Burn", "burned nursedroid", "defilednursedroid3", "NURSE_BURN"],
  queenofthedeep: ["Queen of the Deep", "queen of the deep", "QUEEN_OF_THE_DEEP"],
  tamtam: ["Tam-Tam", "TAMTAM", "tamtam"],
  khorgan: ["Khorgan", "KHORGAN"],
  agrosh: ["Agrosh", "AGROSH"],
  rival: ["Jack", "Jill", "RIVAL", "rival."],
  big_t: ["Big T", "BIG_T", "bigT"],
  hand_so: ["Hand So", "HAND_SO", "handSo"],
  dr_illustria_po: ["Illustria Po", "Dr. Po", "DR_PO", "illustria"],
  hyraxi_warmistress: ["Warmistress", "Hureya", "HYRAXI_WARMISTRESS"],
  sky_mother: ["Sky Mother", "SKY_MOTHER"],
  guardian_of_flame: ["Guardian of Flame", "GUARDIAN_OF_FLAME"],
  xo_kui_tan_boss: ["Kui-Tan", "XO Kui-Tan", "KUI_TAN"],
  bl00m: ["BL00M", "bl00m"],
  t4l0n: ["T4L0N", "t4l0n"],
  pa_x: ["PA-X", "pa_x"],
  strict_9: ["Strict-9", "Strict 9", "STRICT_9"],
  ldc: ["LDC", "L.D.C."],
  bt: ["BT", "B.T."],
  lg: ["LG", "L.G."],
  cunt_snake: ["Cunt Snake", "cunt snake", "CUNT_SNAKE"],
  the_silicone_eater: ["Silicone Eater", "silicone eater", "SILICONE_EATER"],
  myrredfemaledeserter: ["red deserter", "Red Myr Deserter", "myrredfemaledeserter"],
  myrgoldfemaledeserter: ["gold deserter", "Gold Myr Deserter", "myrgoldfemaledeserter"],
  zilfemale: ["female zil", "Zil Female", "zilFemale"],
  zilmale: ["zil male", "Zil Male", "zilMale"],
  zilpack: ["two zil", "Zil Pack", "zilPack"],
  zil9tail: ["Nine-Tailed Zil", "zil9tail", "NINE_TAILED_ZIL"],
  goocubator: ["crystal goo incubator", "goocubator", "GOOCUBATOR"],
  vi: ["\"Vi\"", "VI_", "vi."],
  bt: ["\"BT\"", "BT_"],
  lg: ["\"LG\"", "LG_"],
};

function main() {
  const { gamePath, outDir, chars, batch1 } = parseArgs(process.argv);
  const appDir = resolveAppDir(gamePath);
  const profilesDir = path.resolve(__dirname, "..", "profiles");
  const catalogPath = path.join(__dirname, "catalog-v1.1.json");
  const catalog = fs.existsSync(catalogPath)
    ? JSON.parse(fs.readFileSync(catalogPath, "utf8"))
    : { entries: [] };
  const catalogById = new Map(catalog.entries.map((e) => [e.charId.toLowerCase(), e]));

  let targetIds = chars.slice();
  if (batch1) {
    const vip = catalog.entries.filter((e) => e.settlementCandidate).map((e) => e.charId.toLowerCase());
    targetIds = Array.from(new Set([...vip, "bored_jumper"]));
  }
  if (targetIds.length === 0) {
    console.error("Usage: node tools/extract-dossiers.cjs --game <path> (--batch1 | --chars id1,id2)");
    process.exit(1);
  }

  console.log(`Loading TiTS bundles from ${appDir}...`);
  const files = fs.readdirSync(appDir);
  const mainFile = files.find((f) => /^main\.[a-f0-9]+\.js$/i.test(f));
  const contentFiles = files.filter((f) => /^content_[a-z0-9_]+\.[a-f0-9]+\.js$/i.test(f)).sort();

  const bundles = {};
  bundles.main = fs.readFileSync(path.join(appDir, mainFile), "utf8");
  for (const cf of contentFiles) {
    const m = /^content_([a-z0-9_]+)\./i.exec(cf);
    bundles[m ? m[1].toLowerCase() : cf] = fs.readFileSync(path.join(appDir, cf), "utf8");
  }
  const galleryList = parseGalleryMap(bundles.main);

  fs.mkdirSync(outDir, { recursive: true });

  for (const cid of targetIds) {
    const catEntry = catalogById.get(cid) || { charId: cid, displayName: cid, aliases: [], bustKeys: [], sourceChunks: [] };
    const profPath = path.join(profilesDir, `${cid}.profile.json`);
    const existing = fs.existsSync(profPath) ? JSON.parse(fs.readFileSync(profPath, "utf8")) : null;

    const out = [];
    out.push(`================ DOSSIER: ${cid} (${catEntry.displayName}) ================`);
    if (existing) {
      out.push(`EXISTING_PROFILE: true | globalVar=${existing.globalVar || ""} | charKey=${existing.charKey || ""} | shortName=${existing.shortName || ""}`);
      out.push(`RACE_RAW: ${existing.race || ""} | GENDER_RAW: ${existing.gender || ""} | PRONOUNS_RAW: ${existing.pronouns || ""}`);
      out.push(`APPEARANCE_RAW: ${JSON.stringify(existing.appearance || {})}`);
      out.push(`BUST_KEYS: ${JSON.stringify(existing.bustKeys || [])}`);
      out.push(`CREW_FLAGS: ${JSON.stringify(existing.crewFlags || [])}`);
      out.push(`RELATED_FLAGS: ${JSON.stringify(existing.relatedFlags || [])}`);
      out.push(`LOCATION_HINTS: ${JSON.stringify(existing.locationHints || [])}`);
    } else {
      out.push(`EXISTING_PROFILE: false | primaryLocation=${catEntry.primaryLocation} | category=${catEntry.category} | tier=${catEntry.tier}`);
      out.push(`BUST_KEYS: ${JSON.stringify(catEntry.bustKeys || [])}`);
      out.push(`RELATED_FLAGS: ${JSON.stringify(catEntry.relatedFlags || [])}`);
      if (catEntry.notes) out.push(`CATALOG_NOTE: ${catEntry.notes}`);
    }

    // Matching Gallery entries
    const matchTokens = new Set([
      cid,
      (catEntry.displayName || "").replace(/\s*\(.*?\)\s*/g, "").trim().toLowerCase(),
      ...(catEntry.aliases || []).map((a) => String(a).toLowerCase()),
      ...(existing && existing.shortName ? [existing.shortName.toLowerCase()] : []),
    ]);
    const bustSet = new Set([
      ...(catEntry.bustKeys || []).map((b) => b.toLowerCase()),
      ...(existing && existing.bustKeys ? existing.bustKeys.map((b) => b.toLowerCase()) : []),
    ]);
    const galHits = galleryList.filter(
      (g) =>
        matchTokens.has(g.displayName.toLowerCase()) ||
        matchTokens.has(g.galleryName.toLowerCase()) ||
        (g.bustKey && bustSet.has(g.bustKey.toLowerCase()))
    );
    if (galHits.length > 0) {
      out.push("\n--- GALLERY ---");
      for (const g of galHits) {
        out.push(`displayName="${g.displayName}" | gallery="${g.galleryName}" | gender=${g.genderCode} | bust="${g.bustKey}"`);
        if (g.lockedDescription) out.push(`  locked: ${g.lockedDescription}`);
        if (g.unlockedDescription) out.push(`  unlocked: ${g.unlockedDescription}`);
      }
    }

    // Build focused search regexes
    const rawNeedles = CUSTOM_NEEDLES[cid] ? [...CUSTOM_NEEDLES[cid]] : [];
    const baseName = (existing && existing.shortName) || catEntry.displayName.replace(/\s*\(.*?\)\s*/g, "").trim();
    if (baseName && baseName.length >= 3) rawNeedles.push(baseName);
    if (existing && existing.charKey && existing.charKey.length >= 3) {
      rawNeedles.push(existing.charKey + "_");
    }
    if (existing && existing.globalVar && existing.globalVar.length >= 3) {
      rawNeedles.push(existing.globalVar + ".");
    }
    const bustArr = Array.from(bustSet).filter((b) => b.length >= 4);
    for (const bk of bustArr.slice(0, 2)) rawNeedles.push(bk.toUpperCase());

    const needles = Array.from(new Set(rawNeedles.filter(Boolean)));

    // 1. Constructor & Class/Appearance/SexualPreferences/CombatAI in main.js
    out.push("\n--- MAIN.JS CONSTRUCTOR / APPEARANCE / COMBAT ---");
    const ctorPatterns = [];
    if (existing && existing.shortName) {
      ctorPatterns.push(new RegExp(`\\.short\\s*=\\s*"${escapeRegex(existing.shortName)}"`, "i"));
    }
    if (baseName && baseName.length >= 3) {
      ctorPatterns.push(new RegExp(`\\.short\\s*=\\s*"${escapeRegex(baseName)}"`, "i"));
      ctorPatterns.push(new RegExp(`getClassName[^}]{0,40}"${escapeRegex(baseName.replace(/\s+/g, ""))}"`, "i"));
    }
    for (const n of needles.slice(0, 4)) {
      if (n.endsWith(" ") || n.length < 4) continue;
      if (/^[A-Z0-9_]+$/.test(n) && n.includes("_")) {
        ctorPatterns.push(new RegExp(`"${escapeRegex(n)}"`));
      }
    }
    const mainCtorSnips = [];
    for (const rx of ctorPatterns) {
      for (const s of findSnippets(bundles.main, rx, 2, 120, 1400)) {
        mainCtorSnips.push(s);
        if (mainCtorSnips.length >= 5) break;
      }
      if (mainCtorSnips.length >= 5) break;
    }
    // Also grab customAppearance / bustDisplay near exact unique needle
    for (const n of needles.slice(0, 3)) {
      const mHits = findSnippets(bundles.main, new RegExp(escapeRegex(n), "i"), 3, 120, 950);
      for (const h of mHits) {
        if (/Appearance|CombatAI|sexualPreferences|tallness|femininity|hairColor|furColor|skinTone|cocks|vaginas|breasts|KQ_|cock|tits|ass|balls/i.test(h)) {
          mainCtorSnips.push(h);
        }
      }
      if (mainCtorSnips.length >= 9) break;
    }
    const dedupMain = Array.from(new Set(mainCtorSnips)).slice(0, 7);
    for (let i = 0; i < dedupMain.length; i++) {
      out.push(`[M${i + 1}] ${dedupMain[i].slice(0, 1800)}`);
    }

    // 2. Top content chunks (appearance, talk, past, hobby, recruit, cure, boss/combat, defeat scenes)
    const topChunks = (catEntry.sourceChunks || [])
      .map((c) => c.chunk)
      .filter((c) => c !== "main" && bundles[c]);
    if (topChunks.length === 0) {
      // Fallback: check follower + location chunk
      for (const k of Object.keys(bundles)) {
        if (k === "main") continue;
        if (bundles[k].toLowerCase().includes(baseName.toLowerCase())) {
          topChunks.push(k);
          if (topChunks.length >= 3) break;
        }
      }
    }

    const searchTokens = needles.slice(0, 4).filter((x) => x.length >= 3);
    const searchNameRx =
      searchTokens.length > 0
        ? new RegExp(
            searchTokens
              .map((x) => (x.length <= 4 && /^[a-zA-Z0-9]+$/.test(x) ? `\\b${escapeRegex(x)}\\b` : escapeRegex(x)))
              .join("|"),
            "i"
          )
        : null;

    const dialogueKeywords = [
      "Get a closer look|Appearance|eyes|hair|fur|scales|tail|ears|horns|breasts|cock|cunt|balls|taur|chitin|latex",
      "Talk|past|family|homeworld|hobby|life|story|origin|dream|want|goal|came from",
      "CREWMEMBER|CREW|RECRUIT|join|ship|leave|cured|cure|dumbfuck|amazon|preg",
      "output\\([^)]{0,40}<i>“|<i>\"|CombatAI|defeated|victory|loss|Attack|Strike",
    ];

    for (const ck of topChunks.slice(0, 3)) {
      if (!searchNameRx) break;
      const src = bundles[ck];
      out.push(`\n--- CHUNK: ${ck} ---`);
      let added = 0;
      // First grab excerpts matching needle + rich keywords
      const rawHits = findSnippets(src, searchNameRx, 18, 120, 900);
      const scored = rawHits.map((h) => {
        let sc = 0;
        for (const kw of dialogueKeywords) {
          if (new RegExp(kw, "i").test(h)) sc += 2;
        }
        if (/“|”|<i>/.test(h)) sc += 3;
        if (/output\(|combatOutput\(|combatAppend\(/.test(h)) sc += 1;
        return { h, sc };
      });
      scored.sort((a, b) => b.sc - a.sc);
      for (const item of scored.slice(0, 7)) {
        out.push(`[${ck}#${++added}] ${item.h.slice(0, 1500)}`);
      }
    }

    // 3. Key quoted sample lines across top chunks + main
    const quotes = new Set();
    const quoteSources = [bundles.main, ...topChunks.slice(0, 2).map((c) => bundles[c])];
    const gv = (existing && existing.globalVar) || "";
    const anchorToken = gv && gv.length >= 3 ? gv : baseName && baseName.length >= 4 ? baseName : "";
    const quoteAnchor = anchorToken
      ? new RegExp(`\\b${escapeRegex(anchorToken)}\\b[^<]{0,160}<i>[“"]([^”"]{18,220})[”"]`, "gi")
      : null;
    if (quoteAnchor) {
      for (const src of quoteSources) {
        let qm;
        while ((qm = quoteAnchor.exec(src)) !== null) {
          const line = cleanSnippet(qm[1]);
          if (line && !line.includes("${") && !line.includes("+")) {
            quotes.add(line);
          }
          if (quotes.size >= 16) break;
        }
        if (quotes.size >= 16) break;
      }
    }
    if (quotes.size > 0) {
      out.push("\n--- EXTRACTED QUOTES ---");
      for (const q of quotes) out.push(`- "${q}"`);
    }

    // 4. Flag list sample (up to 45 flags)
    const allFlags = new Set([
      ...(existing && existing.crewFlags ? existing.crewFlags : []),
      ...(existing && existing.relatedFlags ? existing.relatedFlags : []),
      ...(catEntry.relatedFlags || []),
    ]);
    if (allFlags.size > 0) {
      out.push("\n--- ALL KNOWN FLAGS ---");
      out.push(Array.from(allFlags).slice(0, 45).join(", "));
    }

    // Cap total size cleanly
    let text = out.join("\n");
    if (Buffer.byteLength(text, "utf8") > MAX_DOSSIER_BYTES) {
      text = text.slice(0, MAX_DOSSIER_BYTES) + "\n\n[...truncated at 28KB...]";
    }
    const dest = path.join(outDir, `${cid}.txt`);
    fs.writeFileSync(dest, text, "utf8");
    console.log(`[OK] ${cid.padEnd(18)} -> ${(Buffer.byteLength(text, "utf8") / 1024).toFixed(1)} KB (chunks: ${topChunks.slice(0, 3).join(",") || "none"})`);
  }
}

main();
