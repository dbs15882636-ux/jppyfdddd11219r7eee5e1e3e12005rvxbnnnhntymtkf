#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const CHUNK_LOCATION_LABELS = {
  dhaal: "Dhaal",
  first14: "First 14 / Starting Zone",
  follower: "Ship / Crew",
  gastigoth: "Gastigoth",
  mhenga: "Mhen'ga",
  myrellion: "Myrellion",
  new_texas: "New Texas",
  phaedra: "Phaedra",
  poea: "Poea",
  tarkus: "Tarkus",
  tavros: "Tavros Station",
  uveto: "Uveto",
  vesperia: "Vesperia",
  zhengshi: "Zheng Shi Station",
};

const TAGGED_GENDER_MAP = {
  U: "Unspecified",
  M: "Male",
  F: "Female",
  MI: "Herm (Male-leaning)",
  FI: "Herm (Female-leaning)",
  N: "Neuter",
  MAX: "Unspecified",
  "0": "Unspecified",
  "1": "Male",
  "2": "Female",
  "3": "Herm (Male-leaning)",
  "4": "Herm (Female-leaning)",
  "5": "Neuter",
};

const SKIN_TYPE_MAP = {
  SKIN_TYPE_SKIN: "skin",
  SKIN_TYPE_FUR: "fur",
  SKIN_TYPE_SCALES: "scales",
  SKIN_TYPE_CHITIN: "chitin",
  SKIN_TYPE_GOO: "goo",
  SKIN_TYPE_FEATHERS: "feathers",
  SKIN_TYPE_BARK: "bark",
  SKIN_TYPE_LATEX: "latex",
  SKIN_TYPE_PLANT: "plant",
};

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveAppDir(gamePath) {
  const candidates = [
    path.join(gamePath, "resources", "app"),
    path.join(gamePath, "app"),
    gamePath,
  ];
  for (let i = 0; i < candidates.length; i++) {
    const dir = candidates[i];
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir);
    if (files.some((f) => /^main\.[a-f0-9]+\.js$/i.test(f))) {
      return dir;
    }
  }
  throw new Error("Could not locate main.<hash>.js under: " + gamePath);
}

/**
 * Scans balanced brackets/braces starting at `openIndex` while respecting JS strings.
 */
function findBalancedEnd(src, openIndex, openChar, closeChar) {
  let depth = 0;
  let inStr = false;
  let quote = "";
  let escaped = false;
  for (let i = openIndex; i < src.length; i++) {
    const ch = src[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inStr) {
      if (ch === "\\") escaped = true;
      else if (ch === quote) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = true;
      quote = ch;
      continue;
    }
    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function decodeJsStringLiteral(raw, quote) {
  if (!raw) return "";
  try {
    if (quote === '"') {
      return JSON.parse('"' + raw.replace(/\r/g, "\\r").replace(/\n/g, "\\n") + '"');
    }
    // Single-quoted JS string
    const normalized = raw
      .replace(/\\'/g, "'")
      .replace(/([^\\])"/g, '$1\\"')
      .replace(/^"/, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n");
    return JSON.parse('"' + normalized + '"');
  } catch (_err) {
    return raw
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function extractStringProp(body, propName) {
  const re = new RegExp("\\." + escapeRegex(propName) + "\\s*=\\s*([\"'])((?:\\\\.|(?!\\1).)*)\\1");
  const m = re.exec(body);
  if (!m) return "";
  return decodeJsStringLiteral(m[2], m[1]).trim();
}

function extractNumberProp(body, propName) {
  const re = new RegExp("\\." + escapeRegex(propName) + "\\s*=\\s*(-?(?:\\d+\\.\\d*|\\.\\d+|\\d+))");
  const m = re.exec(body);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function extractBooleanProp(body, propName) {
  const re = new RegExp("\\." + escapeRegex(propName) + "\\s*=\\s*(![01]|true|false)");
  const m = re.exec(body);
  if (!m) return null;
  return m[1] === "!0" || m[1] === "true";
}

function extractSkinType(body) {
  const m = /\.skinType\s*=\s*(?:GLOBAL\.)?(SKIN_TYPE_[A-Z_]+|\d+)/.exec(body);
  if (!m) return "";
  if (SKIN_TYPE_MAP[m[1]]) return SKIN_TYPE_MAP[m[1]];
  return m[1];
}

function extractMethodBody(body, methodName) {
  const re = new RegExp("key:\\s*[\"']" + escapeRegex(methodName) + "[\"'],\\s*value:\\s*function\\([^)]*\\)\\{");
  const m = re.exec(body);
  if (!m) {
    const altRe = new RegExp(escapeRegex(methodName) + "\\s*\\([^)]*\\)\\s*\\{");
    const alt = altRe.exec(body);
    if (!alt) return "";
    const openBrace = alt.index + alt[0].length - 1;
    const endIdx = findBalancedEnd(body, openBrace, "{", "}");
    return endIdx > openBrace ? body.slice(openBrace, endIdx) : "";
  }
  const openBrace = m.index + m[0].length - 1;
  const endIdx = findBalancedEnd(body, openBrace, "{", "}");
  return endIdx > openBrace ? body.slice(openBrace, endIdx) : "";
}

function extractFlagsFromText(text) {
  const flags = new Set();
  const re = /\bflags\.([A-Z0-9_]{2,})\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    flags.add(m[1]);
  }
  return Array.from(flags);
}

function parseFlagConditionExpr(exprText) {
  if (!exprText) return null;
  // Patterns like: 1===flags.ANNO_CREWMEMBER, flags.ANNO_CREWMEMBER===1, flags.ANNO_CREWMEMBER>=1
  let m = /(\d+)\s*===?\s*flags\.([A-Z0-9_]+)/.exec(exprText);
  if (m) {
    return { flagEq: { [m[2]]: Number(m[1]) } };
  }
  m = /flags\.([A-Z0-9_]+)\s*===?\s*(\d+)/.exec(exprText);
  if (m) {
    return { flagEq: { [m[1]]: Number(m[2]) } };
  }
  m = /flags\.([A-Z0-9_]+)\s*>=\s*(-?\d+)/.exec(exprText);
  if (m) {
    const flag = m[1];
    const threshold = Number(m[2]);
    if (threshold === 0) {
      return { any: [{ flagEq: { [flag]: 0 } }, { flagGte: { [flag]: 1 } }] };
    }
    return { flagGte: { [flag]: threshold } };
  }
  m = /(-?\d+)\s*<=\s*flags\.([A-Z0-9_]+)/.exec(exprText);
  if (m) {
    const threshold = Number(m[1]);
    const flag = m[2];
    if (threshold === 0) {
      return { any: [{ flagEq: { [flag]: 0 } }, { flagGte: { [flag]: 1 } }] };
    }
    return { flagGte: { [flag]: threshold } };
  }
  m = /flags\.([A-Z0-9_]+)\s*<=\s*(-?\d+)/.exec(exprText);
  if (m) {
    const flag = m[1];
    const threshold = Number(m[2]);
    if (threshold === 0) {
      return { any: [{ flagEq: { [flag]: 0 } }, { flagLt: { [flag]: 0 } }] };
    }
    return { flagLte: { [flag]: threshold } };
  }
  m = /(-?\d+)\s*>=\s*flags\.([A-Z0-9_]+)/.exec(exprText);
  if (m) {
    const threshold = Number(m[1]);
    const flag = m[2];
    if (threshold === 0) {
      return { any: [{ flagEq: { [flag]: 0 } }, { flagLt: { [flag]: 0 } }] };
    }
    return { flagLte: { [flag]: threshold } };
  }
  m = /flags\.([A-Z0-9_]+)\s*>\s*(-?\d+)/.exec(exprText);
  if (m) {
    return { flagGt: { [m[1]]: Number(m[2]) } };
  }
  m = /return\s+(?:!0|true)\b/.exec(exprText);
  if (m) return { always: true };
  m = /flags\.([A-Z0-9_]+)/.exec(exprText);
  if (m) {
    return { flag: m[1] };
  }
  return null;
}

function extractBustKeysFromMethod(methodBody) {
  if (!methodBody) return [];
  const keys = new Set();
  const re = /(["'])([A-Z][A-Z0-9_]{2,})\1/g;
  let m;
  while ((m = re.exec(methodBody)) !== null) {
    const val = m[2];
    // Ignore artist override or internal flag strings if lowercase/mixed; keep bust-like uppercase keys
    if (val === "UNKNOWN" || val === "NONE") continue;
    keys.add(val);
  }
  return Array.from(keys);
}

/**
 * Parses `initializeNPCs` tuple table and module context from main bundle text.
 */
function parseInitializeNPCs(mainText) {
  const idx = mainText.indexOf("initializeNPCs");
  if (idx === -1) {
    throw new Error("Could not find initializeNPCs in main bundle");
  }

  // Find enclosing webpack module around initializeNPCs
  let modStart = 0;
  const modHeaderRe = /(?:^|[,{])(\d+):(?:\([^)]*\)=>|function\([^)]*\)\{)/g;
  let hm;
  let lastModMatch = null;
  const searchWindowStart = Math.max(0, idx - 900000);
  const windowSlice = mainText.slice(searchWindowStart, idx);
  while ((hm = modHeaderRe.exec(windowSlice)) !== null) {
    lastModMatch = hm;
  }
  if (lastModMatch) {
    modStart = searchWindowStart + lastModMatch.index;
  }

  const arrStart = mainText.indexOf("[[", idx);
  if (arrStart === -1) {
    throw new Error("Could not find NPC tuple array in initializeNPCs");
  }
  const arrEnd = findBalancedEnd(mainText, arrStart, "[", "]");
  if (arrEnd === -1) {
    throw new Error("Unbalanced NPC tuple array in initializeNPCs");
  }

  const arrText = mainText.slice(arrStart, arrEnd);
  const tupleRe = /\[\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']\s*,\s*([^\]]+?)\s*\]/g;
  const tuples = [];
  let tm;
  while ((tm = tupleRe.exec(arrText)) !== null) {
    tuples.push({
      globalVar: tm[1],
      charKey: tm[2],
      ctorExpr: tm[3].trim(),
    });
  }

  return {
    tuples,
    gameStateHeader: mainText.slice(modStart, idx),
  };
}

/**
 * Parses the Gallery / Codex character metadata array from main bundle text.
 */
function parseGalleryMetadata(mainText) {
  const marker = mainText.indexOf("galleryCharacterName");
  if (marker === -1) return [];

  let arrStart = -1;
  const searchFloor = Math.max(0, marker - 200000);
  const windowText = mainText.slice(searchFloor, marker);
  const startRe = /\[\s*\{\s*displayName\s*:/g;
  let sm;
  while ((sm = startRe.exec(windowText)) !== null) {
    arrStart = searchFloor + sm.index;
  }
  if (arrStart === -1) return [];
  const arrEnd = findBalancedEnd(mainText, arrStart, "[", "]");
  if (arrEnd === -1) return [];

  const arrText = mainText.slice(arrStart, arrEnd);
  const entries = [];
  let pos = 0;
  while (pos < arrText.length) {
    const objStart = arrText.indexOf("{", pos);
    if (objStart === -1) break;
    const objEnd = findBalancedEnd(arrText, objStart, "{", "}");
    if (objEnd === -1) break;
    const objText = arrText.slice(objStart, objEnd);
    pos = objEnd;

    const getStr = (key) => {
      const re = new RegExp("\\b" + key + ":\\s*([\"'])((?:\\\\.|(?!\\1).)*)\\1");
      const m = re.exec(objText);
      return m ? decodeJsStringLiteral(m[2], m[1]) : "";
    };

    let taggedGender = "";
    const tgMatch = /\btaggedGender:\s*(?:[A-Za-z0-9_$]+\.)?([A-Za-z0-9_]+)/.exec(objText);
    if (tgMatch) {
      taggedGender = TAGGED_GENDER_MAP[tgMatch[1]] || tgMatch[1];
    }

    const displayName = getStr("displayName");
    const galleryCharacterName = getStr("galleryCharacterName");
    const indexingBust = getStr("indexingBust");
    const lockedDescription = getStr("lockedDescription");
    const unlockedDescription = getStr("unlockedDescription");

    if (displayName || galleryCharacterName || indexingBust) {
      entries.push({
        displayName,
        taggedGender,
        galleryCharacterName,
        indexingBust,
        lockedDescription,
        unlockedDescription,
      });
    }
  }
  return entries;
}

function buildModuleIndex(filesWithContents, neededModIds) {
  const map = new Map();
  if (neededModIds.size === 0) return map;
  const idsList = Array.from(neededModIds);

  for (let f = 0; f < filesWithContents.length; f++) {
    const { name, content } = filesWithContents[f];
    for (let i = 0; i < idsList.length; i++) {
      const modId = idsList[i];
      if (map.has(modId)) continue;
      const re = new RegExp("(?:^|[,{]\\s*)" + escapeRegex(modId) + ":\\s*(?:\\([^)]*\\)\\s*=>\\s*\\{|function\\s*\\([^)]*\\)\\s*\\{)");
      const m = re.exec(content);
      if (!m) continue;
      const openBrace = m.index + m[0].length - 1;
      const endIdx = findBalancedEnd(content, openBrace, "{", "}");
      if (endIdx > openBrace) {
        map.set(modId, {
          file: name,
          body: content.slice(openBrace, endIdx),
        });
      }
    }
  }
  return map;
}

function extractLocalClassBody(gameStateHeader, ident) {
  const esc = escapeRegex(ident);
  const patterns = [
    new RegExp("(?:var |[,;])" + esc + "=function\\([^)]*\\)\\{"),
    new RegExp("function " + esc + "\\([^)]*\\)\\{"),
  ];
  for (let i = 0; i < patterns.length; i++) {
    const m = patterns[i].exec(gameStateHeader);
    if (!m) continue;
    const openBrace = m.index + m[0].length - 1;
    const endIdx = findBalancedEnd(gameStateHeader, openBrace, "{", "}");
    if (endIdx > openBrace) {
      return gameStateHeader.slice(openBrace, endIdx);
    }
  }
  return "";
}

function parseClassMetadata(classBody) {
  if (!classBody) {
    return {
      short: "",
      originalRace: "",
      long: "",
      femininity: null,
      tallness: null,
      eyeColor: "",
      hairColor: "",
      skinTone: "",
      furColor: "",
      scaleColor: "",
      skinType: "",
      originalAuthor: "",
      neverSerialize: null,
      bustKeys: [],
      crewFlags: [],
      crewWhen: null,
      recruitedWhen: null,
      flags: [],
      isCrewBody: "",
      isRecruitedBody: "",
    };
  }

  const bustBody = extractMethodBody(classBody, "bustString");
  const isCrewBody = extractMethodBody(classBody, "isCrew");
  const isRecruitedBody = extractMethodBody(classBody, "isRecruited");

  const crewFlags = Array.from(
    new Set(extractFlagsFromText(isCrewBody).concat(extractFlagsFromText(isRecruitedBody)))
  );

  return {
    short: extractStringProp(classBody, "short"),
    originalRace: extractStringProp(classBody, "originalRace"),
    long: extractStringProp(classBody, "long"),
    femininity: extractNumberProp(classBody, "femininity"),
    tallness: extractNumberProp(classBody, "tallness"),
    eyeColor: extractStringProp(classBody, "eyeColor"),
    hairColor: extractStringProp(classBody, "hairColor"),
    skinTone: extractStringProp(classBody, "skinTone"),
    furColor: extractStringProp(classBody, "furColor"),
    scaleColor: extractStringProp(classBody, "scaleColor"),
    skinType: extractSkinType(classBody),
    originalAuthor: extractStringProp(classBody, "originalAuthor"),
    neverSerialize: extractBooleanProp(classBody, "neverSerialize"),
    bustKeys: extractBustKeysFromMethod(bustBody),
    crewFlags: crewFlags,
    crewWhen: parseFlagConditionExpr(isCrewBody),
    recruitedWhen: parseFlagConditionExpr(isRecruitedBody),
    flags: extractFlagsFromText(classBody),
    isCrewBody: isCrewBody,
    isRecruitedBody: isRecruitedBody,
  };
}

function inferGenderAndPronouns(meta, gallery) {
  if (gallery && gallery.taggedGender && gallery.taggedGender !== "Unspecified") {
    const g = gallery.taggedGender;
    if (g === "Female" || g === "Herm (Female-leaning)") {
      return { gender: g, pronouns: "she/her" };
    }
    if (g === "Male" || g === "Herm (Male-leaning)") {
      return { gender: g, pronouns: "he/him" };
    }
    return { gender: g, pronouns: "they/them" };
  }
  if (typeof meta.femininity === "number") {
    if (meta.femininity >= 60) return { gender: "Female", pronouns: "she/her" };
    if (meta.femininity <= 35) return { gender: "Male", pronouns: "he/him" };
  }
  return { gender: "Unspecified", pronouns: "they/them" };
}

function matchGalleryEntry(tuple, meta, galleryIndex) {
  const candidates = [
    tuple.globalVar,
    tuple.charKey,
    meta.short,
  ]
    .filter(Boolean)
    .map((x) => x.toLowerCase().replace(/[^a-z0-9]/g, ""));

  for (let i = 0; i < candidates.length; i++) {
    const key = candidates[i];
    if (galleryIndex.byBust.has(key)) return galleryIndex.byBust.get(key);
  }
  for (let i = 0; i < candidates.length; i++) {
    const key = candidates[i];
    if (galleryIndex.byName.has(key)) return galleryIndex.byName.get(key);
  }
  return null;
}

function scanChunkHints(chunks, tuple) {
  const hints = [];
  const keyPrefix = tuple.charKey.toUpperCase() + "_";
  const gvarDotRe = new RegExp("\\b" + escapeRegex(tuple.globalVar) + "\\.");
  const relatedFlags = new Set();

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const hasKeyPrefix = chunk.content.indexOf(keyPrefix) !== -1;
    const hasVarRef = tuple.globalVar.length >= 3 && gvarDotRe.test(chunk.content);
    if (hasKeyPrefix || hasVarRef) {
      if (chunk.label && hints.indexOf(chunk.label) === -1) {
        hints.push(chunk.label);
      }
      if (hasKeyPrefix) {
        const flagRe = new RegExp("\\bflags\\.(" + escapeRegex(keyPrefix) + "[A-Z0-9_]+)\\b", "g");
        let fm;
        while ((fm = flagRe.exec(chunk.content)) !== null && relatedFlags.size < 30) {
          relatedFlags.add(fm[1]);
        }
      }
    }
  }
  return {
    locationHints: hints,
    chunkFlags: Array.from(relatedFlags),
  };
}

function extractLocationHintsFromText(text) {
  if (!text) return [];
  const known = [
    "Tavros Station",
    "Mhen'ga",
    "Mhen’ga",
    "Myrellion",
    "New Texas",
    "Tarkus",
    "Phaedra",
    "Uveto",
    "Dhaal",
    "Vesperia",
    "Zhèng Shi",
    "Zheng Shi",
    "Poea",
    "Gastigoth",
    "Thare Plantation",
  ];
  const out = [];
  for (let i = 0; i < known.length; i++) {
    if (text.indexOf(known[i]) !== -1) {
      const normalized = known[i].replace("’", "'").replace("Zhèng Shi", "Zheng Shi Station");
      if (out.indexOf(normalized) === -1) out.push(normalized);
    }
  }
  return out;
}

function buildAppearanceSummary(meta) {
  const parts = [];
  if (meta.originalRace) parts.push("Race: " + meta.originalRace);
  if (typeof meta.tallness === "number" && meta.tallness > 0) {
    parts.push("Height: " + meta.tallness + " inches");
  }
  if (meta.skinType && meta.skinType !== "unknown") {
    const tonePart = meta.skinTone && meta.skinTone !== "unknown" ? meta.skinTone + " " : "";
    parts.push("Skin/Covering: " + tonePart + meta.skinType);
  } else if (meta.skinTone && meta.skinTone !== "unknown") {
    parts.push("Skin Tone: " + meta.skinTone);
  }
  if (meta.furColor && meta.furColor !== "unknown") parts.push("Fur Color: " + meta.furColor);
  if (meta.scaleColor && meta.scaleColor !== "unknown") parts.push("Scale Color: " + meta.scaleColor);
  if (meta.hairColor && meta.hairColor !== "unknown") parts.push("Hair Color: " + meta.hairColor);
  if (meta.eyeColor && meta.eyeColor !== "unknown") parts.push("Eye Color: " + meta.eyeColor);
  return parts;
}

function buildProfileDocument(tuple, meta, gallery, chunkHints) {
  const charId = tuple.charKey.toLowerCase();
  const shortName = meta.short || (gallery && gallery.displayName) || tuple.charKey;
  const race = meta.originalRace || "";
  const gp = inferGenderAndPronouns(meta, gallery);

  const bustSet = new Set();
  if (gallery && gallery.indexingBust) bustSet.add(gallery.indexingBust.toUpperCase());
  for (let i = 0; i < meta.bustKeys.length; i++) bustSet.add(meta.bustKeys[i]);
  if (bustSet.size === 0) bustSet.add(tuple.charKey.toUpperCase());

  const locHints = [];
  const descLocs = extractLocationHintsFromText(
    [
      gallery && gallery.lockedDescription,
      gallery && gallery.unlockedDescription,
      meta.long,
    ]
      .filter(Boolean)
      .join(" ")
  );
  for (let i = 0; i < descLocs.length; i++) {
    if (locHints.indexOf(descLocs[i]) === -1) locHints.push(descLocs[i]);
  }
  for (let i = 0; i < chunkHints.locationHints.length; i++) {
    const h = chunkHints.locationHints[i];
    if (locHints.indexOf(h) === -1) locHints.push(h);
  }

  const allFlags = Array.from(
    new Set(meta.crewFlags.concat(meta.flags).concat(chunkHints.chunkFlags))
  ).slice(0, 40);

  const lockedDesc =
    gallery && gallery.lockedDescription && gallery.lockedDescription !== "Unreleased"
      ? gallery.lockedDescription
      : "";
  const unlockedDesc =
    gallery && gallery.unlockedDescription && gallery.unlockedDescription !== "Unreleased"
      ? gallery.unlockedDescription
      : "";
  const publicDesc = lockedDesc || meta.long || "";

  const background = [];
  if (publicDesc) background.push(publicDesc);

  const milestones = [];
  if (meta.crewWhen || meta.recruitedWhen) {
    milestones.push({
      id: "crew_recruited",
      section: "relationship",
      priority: 50,
      when: meta.crewWhen || meta.recruitedWhen,
      content: [shortName + " has joined the player's crew and travels aboard the ship."],
    });
  }
  if (unlockedDesc && unlockedDesc !== publicDesc) {
    const unlockCond = meta.recruitedWhen || meta.crewWhen || {
      any: meta.crewFlags.length
        ? meta.crewFlags.map((f) => ({ flagGte: { [f]: 1 } }))
        : [{ isRecruited: true }],
    };
    milestones.push({
      id: "codex_unlocked",
      section: "story",
      priority: 40,
      when: unlockCond,
      content: [unlockedDesc],
    });
  }

  const appearance = {
    femininity: meta.femininity,
    tallness: meta.tallness,
    eyeColor: meta.eyeColor || "",
    hairColor: meta.hairColor || "",
    skinTone: meta.skinTone || "",
    furColor: meta.furColor && meta.furColor !== "unknown" ? meta.furColor : "",
    scaleColor: meta.scaleColor && meta.scaleColor !== "unknown" ? meta.scaleColor : "",
    skinType: meta.skinType || "",
  };

  return {
    schemaVersion: "1.0",
    source: "TiTS-0.9.170",
    charId: charId,
    globalVar: tuple.globalVar,
    charKey: tuple.charKey,
    shortName: shortName,
    race: race,
    gender: gp.gender,
    pronouns: gp.pronouns,
    appearance: appearance,
    bustKeys: Array.from(bustSet),
    crewFlags: meta.crewFlags,
    relatedFlags: allFlags,
    locationHints: locHints,
    description: publicDesc,
    base: {
      displayName: shortName,
      pronouns: gp.pronouns,
      gender: gp.gender,
      race: race,
      role: meta.crewFlags.length > 0 ? "Potential Crew / NPC" : "NPC",
      location: locHints[0] || "",
      appearanceSummary: buildAppearanceSummary(meta),
      personality: [],
      background: background,
      speechStyle: {
        tone: "",
        tics: [],
        guidelines: [],
        sampleLines: [],
      },
      valuesAndLikes: {
        likes: [],
        dislikes: [],
      },
    },
    formOverrides: [],
    milestones: milestones,
    relationships: {},
  };
}

function generateSchemaMarkdown(summary) {
  return [
    "# TiTS AI Mod — Extracted Character Profile Schema (`_SCHEMA.md`)",
    "",
    `- **Generated**: ${summary.generatedAt}`,
    `- **Source**: \`${summary.sourceLabel}\``,
    `- **Total Extracted Profiles**: ${summary.count}`,
    "",
    "## Profile JSON Fields",
    "",
    "| Field | Type | Description |",
    "|---|---|---|",
    "| `schemaVersion` | `string` | Profile schema version (`\"1.0\"`). |",
    "| `source` | `string` | Game build identifier (`\"TiTS-0.9.170\"`). |",
    "| `charId` | `string` | Lowercase canonical character ID (matches filename `<charId>.profile.json`). |",
    "| `globalVar` | `string` | TiTS `window.<globalVar>` binding from `initializeNPCs`. |",
    "| `charKey` | `string` | TiTS `gamestate.characters[charKey]` registry key. |",
    "| `shortName` | `string` | Character short display name (`this.short` / Gallery `displayName`). |",
    "| `race` | `string` | `this.originalRace` from character constructor. |",
    "| `gender` | `string` | Gender inferred from Gallery `taggedGender` or `femininity`. |",
    "| `pronouns` | `string` | Default grammatical pronouns (`she/her`, `he/him`, `they/them`). |",
    "| `appearance` | `object` | Structured traits (`femininity`, `tallness`, `eyeColor`, `hairColor`, `skinTone`, `furColor`, `scaleColor`, `skinType`). |",
    "| `bustKeys` | `string[]` | Bust IDs parsed from `bustString()` and Gallery `indexingBust`. |",
    "| `crewFlags` | `string[]` | `flags.<FLAG>` referenced in `isCrew()` / `isRecruited()`. |",
    "| `relatedFlags` | `string[]` | `flags.<FLAG>` referenced in the character module and content chunks. |",
    "| `locationHints` | `string[]` | Planet/station hints from Gallery text and `content_*.js` chunks. |",
    "| `description` | `string` | Non-spoiler base description (`lockedDescription` or combat `long`). |",
    "| `base` | `object` | Structured prompt sheet (`displayName`, `race`, `appearanceSummary[]`, `background[]`, `speechStyle`, `valuesAndLikes`). |",
    "| `formOverrides` | `Array<{id, when, patch}>` | Conditional `base` overrides evaluated by `ConditionEval`. |",
    "| `milestones` | `Array<{id, section, priority, when, content[]}>` | Conditional blocks (spoiler-guarded via `when`; e.g. `codex_unlocked`, `crew_recruited`). |",
    "| `relationships` | `Record<string, Array<{when, summary}>>` | Conditional attitudes toward other characters. |",
    "",
    "## Compilation Priority Order",
    "",
    "1. **Dynamic Profile** (`impression`, `credibility`, `deference`, `dynamicNotes[]`, `alertQueue[]`)",
    "2. **User Override** (`userData/tits-ai-mod/config/profiles/*.profile.json`)",
    "3. **Conditional Vanilla Profile** (`profiles/<charId>.profile.json`, filtered by `ConditionEval.evaluateWhen`)",
    "4. **Extension Metadata** (`ExtensionRegistry.getCharacterMetadata(charId)`)",
    "",
  ].join("\n");
}

function extractProfiles(options) {
  const opts = options || {};
  const gamePath = opts.gamePath;
  const outDir = opts.outDir;
  const charFilter = opts.charFilter ? String(opts.charFilter).trim().toLowerCase() : "";

  if (!gamePath) throw new Error("--game <path> is required");
  if (!outDir) throw new Error("--out <dir> is required");

  const appDir = resolveAppDir(gamePath);
  const files = fs.readdirSync(appDir);
  const mainFileName = files.find((f) => /^main\.[a-f0-9]+\.js$/i.test(f));
  if (!mainFileName) throw new Error("main.<hash>.js not found in " + appDir);

  const mainText = fs.readFileSync(path.join(appDir, mainFileName), "utf8");
  const contentFiles = files
    .filter((f) => /^content_[^.]+\..*\.js$/i.test(f) || /^content_[^.]+\.js$/i.test(f))
    .sort();

  const chunks = contentFiles.map((f) => {
    const slugMatch = /^content_([^.]+)/i.exec(f);
    const slug = slugMatch ? slugMatch[1].toLowerCase() : "";
    return {
      name: f,
      slug: slug,
      label: CHUNK_LOCATION_LABELS[slug] || slug,
      content: fs.readFileSync(path.join(appDir, f), "utf8"),
    };
  });

  const { tuples, gameStateHeader } = parseInitializeNPCs(mainText);
  const galleryEntries = parseGalleryMetadata(mainText);

  const galleryIndex = {
    byBust: new Map(),
    byName: new Map(),
  };
  for (let i = 0; i < galleryEntries.length; i++) {
    const g = galleryEntries[i];
    if (g.indexingBust) {
      const k = g.indexingBust.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (k && !galleryIndex.byBust.has(k)) galleryIndex.byBust.set(k, g);
    }
    const nameKey = (g.galleryCharacterName || g.displayName || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (nameKey && !galleryIndex.byName.has(nameKey)) {
      galleryIndex.byName.set(nameKey, g);
    }
  }

  const filteredTuples = charFilter
    ? tuples.filter(
        (t) =>
          t.charKey.toLowerCase() === charFilter ||
          t.globalVar.toLowerCase() === charFilter
      )
    : tuples;

  // Map imported namespaces like `te.n` -> webpack module ID
  const neededModIds = new Set();
  const tupleModIds = new Map();
  for (let i = 0; i < filteredTuples.length; i++) {
    const t = filteredTuples[i];
    if (t.ctorExpr.indexOf(".") !== -1) {
      const ns = t.ctorExpr.split(".")[0];
      const impRe = new RegExp("(?:var |[,;])" + escapeRegex(ns) + "=o\\((\\d+)\\)");
      const m = impRe.exec(gameStateHeader);
      if (m) {
        neededModIds.add(m[1]);
        tupleModIds.set(t.charKey, m[1]);
      }
    }
  }

  const searchFiles = [{ name: mainFileName, content: mainText }].concat(
    chunks.map((c) => ({ name: c.name, content: c.content }))
  );
  const moduleIndex = buildModuleIndex(searchFiles, neededModIds);

  fs.mkdirSync(outDir, { recursive: true });

  const profiles = [];
  for (let i = 0; i < filteredTuples.length; i++) {
    const t = filteredTuples[i];
    let classBody = "";
    if (tupleModIds.has(t.charKey)) {
      const mod = moduleIndex.get(tupleModIds.get(t.charKey));
      classBody = mod ? mod.body : "";
    } else if (t.ctorExpr.indexOf(".") === -1) {
      classBody = extractLocalClassBody(gameStateHeader, t.ctorExpr);
    }

    const meta = parseClassMetadata(classBody);
    const gallery = matchGalleryEntry(t, meta, galleryIndex);
    const chunkHints = scanChunkHints(chunks, t);
    const profileDoc = buildProfileDocument(t, meta, gallery, chunkHints);

    const outPath = path.join(outDir, profileDoc.charId + ".profile.json");
    fs.writeFileSync(outPath, JSON.stringify(profileDoc, null, 2) + "\n", "utf8");
    profiles.push(profileDoc);
  }

  const schemaMd = generateSchemaMarkdown({
    generatedAt: new Date().toISOString(),
    sourceLabel: path.basename(appDir) === "app" ? path.basename(path.dirname(path.dirname(appDir))) : path.basename(appDir),
    count: profiles.length,
  });
  fs.writeFileSync(path.join(outDir, "_SCHEMA.md"), schemaMd, "utf8");

  return {
    appDir,
    totalRegistryTuples: tuples.length,
    extractedCount: profiles.length,
    galleryCount: galleryEntries.length,
    chunksScanned: chunks.length,
    profiles,
  };
}

function parseCliArgs(argv) {
  const args = { gamePath: "", outDir: "", charFilter: "" };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--game" && i + 1 < argv.length) {
      args.gamePath = argv[++i];
    } else if (a === "--out" && i + 1 < argv.length) {
      args.outDir = argv[++i];
    } else if (a === "--char" && i + 1 < argv.length) {
      args.charFilter = argv[++i];
    }
  }
  return args;
}

if (require.main === module) {
  const args = parseCliArgs(process.argv);
  if (!args.gamePath || !args.outDir) {
    console.error("Usage: node tools/extract-tits-profiles.cjs --game <path> --out <dir> [--char <id>]");
    process.exit(1);
  }
  const res = extractProfiles(args);
  console.log(
    JSON.stringify(
      {
        extractedCount: res.extractedCount,
        totalRegistryTuples: res.totalRegistryTuples,
        galleryCount: res.galleryCount,
        chunksScanned: res.chunksScanned,
        outDir: args.outDir,
      },
      null,
      2
    )
  );
}

module.exports = {
  extractProfiles: extractProfiles,
  parseInitializeNPCs: parseInitializeNPCs,
  parseGalleryMetadata: parseGalleryMetadata,
  parseClassMetadata: parseClassMetadata,
  buildProfileDocument: buildProfileDocument,
  generateSchemaMarkdown: generateSchemaMarkdown,
  resolveAppDir: resolveAppDir,
};
