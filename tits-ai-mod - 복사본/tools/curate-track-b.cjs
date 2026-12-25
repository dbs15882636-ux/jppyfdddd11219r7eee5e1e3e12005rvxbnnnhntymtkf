#!/usr/bin/env node
"use strict";

/**
 * TiTS AI Mod — Deterministic Track B Curation Script
 *
 * Reads `profiles/*.profile.json` + `tools/catalog-v1.1.json`, excludes the
 * 37 completed Batch 1 v1.1 profiles and 4 technical storage stubs, folds
 * exact duplicate/alias entries into their canonical owners, excludes
 * non-character props/turrets/group-CGs/locked stubs, and emits
 * `tools/track-b-manifest.json` with 4 cleanly typed batches:
 *   - batch2  : Tier 1 Core Persistent NPCs / high-flag story chars
 *   - batch3a : All remaining real v1.0 profiles (< 12 flags)
 *   - batch3b : Curated new Bosses + Recurring Enemies + Named Persistent NPCs
 *   - batch4  : Curated Tier 3 Generic Enemy archetypes
 */

const fs = require("fs");
const path = require("path");

const PROFILES_DIR = path.resolve(__dirname, "..", "profiles");
const CATALOG_PATH = path.join(__dirname, "catalog-v1.1.json");
const OUT_PATH = path.join(__dirname, "track-b-manifest.json");

const TECHNICAL_STUBS = new Set([
  "pc",
  "pc_baby",
  "hardlightnagasuitstorage",
  "hardlighttaursuitstorage",
]);

const BATCH2_MEGA_EXTRAS = new Set([
  "able",
  "big_t",
  "bizzy",
  "don",
  "erra",
  "hand_so",
  "josie",
  "karrah",
  "kiki",
  "kimber",
  "monika",
  "quinn",
  "shou",
  "station_mistress",
  "strict_9",
]);

const BATCH2_CATEGORY_OVERRIDE = {
  rival: "Recurring Enemy",
  khorgan: "Boss",
  naleen: "Recurring Enemy",
  venus: "Recurring Enemy",
  sela: "Persistent NPC",
  kiki: "Persistent NPC",
  station_mistress: "Boss",
};

const BATCH3A_CATEGORY_TIER_OVERRIDE = {
  agrosh: { category: "Boss", tier: 2 },
  queenofthedeep: { category: "Boss", tier: 2 },
  zil9tail: { category: "Boss", tier: 2 },
  doctorlash: { category: "Boss", tier: 2 },
  defilednursedroid1: { category: "Boss", tier: 2 },
  defilednursedroid2: { category: "Boss", tier: 2 },
  defilednursedroid3: { category: "Boss", tier: 2 },
  rusher: { category: "Recurring Enemy", tier: 2 },
  zilfemale: { category: "Generic Enemy", tier: 3 },
  zilmale: { category: "Generic Enemy", tier: 3 },
  zilpack: { category: "Generic Enemy", tier: 3 },
  myrredfemaledeserter: { category: "Generic Enemy", tier: 3 },
  myrgoldfemaledeserter: { category: "Generic Enemy", tier: 3 },
  goocubator: { category: "Generic Enemy", tier: 3 },
  leyak: { category: "Generic Enemy", tier: 3 },
};

const BATCH3B_BOSSES = new Set([
  "dr_illustria_po",
  "hyraxi_warmistress",
  "sky_mother",
  "guardian_of_flame",
  "blanc",
  "abomination",
  "chimera",
  "broodmother",
  "dr_khan",
  "xo_kui_tan_boss",
  "fungal_myr_queen",
  "pump_king",
  "queen_irellia",
  "queen_marsail",
  "queen_scalla",
  "queen_fuzzlebottom",
  "behemoth_alpha",
  "korg_chief",
  "sydian_queen",
  "chief_neykkar",
  "overqueen_ysolte",
  "dollmaker",
  "nimue",
  "landrailer",
  "daer_worm",
  "black_void_juggernaut",
]);

const BATCH3B_RECURRING = new Set([
  "selene",
  "neil",
  "arrette",
  "raoh",
  "maike",
]);

const BATCH3B_NPCS = new Set([
  // Dhaal
  "azariah", "iyla", "cerulleyan", "peer", "sauwinn", "lithium_flower", "scikoh",
  "bl00m", "brat", "pa_x", "t4l0n", "ambassador_leithan", "ehura", "elyrrin",
  "corellah_dova", "harper", "myssah", "jaqui_fassbin", "rizzon_zau", "qailla",
  "darius", "nilekke", "zenn", "kellah", "harem_twins",
  // Gastigoth
  "brandt", "kasmiran",
  // Mhen'ga
  "carry", "prai", "yoma", "mica", "tanis", "valden", "tetra", "thyvara", "mia",
  "dr_calnor", "dr_haswell", "fetch", "milly", "darnock", "myrra", "commander_schora",
  // Myrellion
  "steph", "sellera", "fazian", "briha", "dally", "nehzara", "sierva", "yarasta",
  "liliana", "lyralla", "asennia", "juro", "anzhela", "lys", "mayren", "shiare",
  "estallia", "fei_an", "crystal_shopkeeper", "nyrea_princess", "ambassador",
  "matron_oserre", "hepane", "orryx", "ehstraffe", "giala", "charles", "byron",
  "megrez", "antrias", "zodee",
  // New Texas
  "brandy", "zephyr", "carrie", "tara", "cora", "cameron", "yancy", "thalia",
  "amma", "quenton", "millie", "bronco", "ogram", "naomi", "peck", "niddhy",
  "sunmi", "canada", "chia", "yzi", "james", "bixia", "herman", "horisha", "reathe",
  // Phaedra
  "rummi", "gayll", "crimson", "cyan", "syne", "actuator", "vermillion",
  "elystiel", "deesl", "captain_leoric",
  // Ship / Crew & Misc
  "alexandra", "angel", "babe", "cass", "ithzan", "krissy", "elenora", "mai",
  "boshra", "cleantha", "marik", "chupacabro", "miko", "midee", "salire", "connie",
  "logan", "captain_holmes", "commander_henderson", "berwyn", "alvella", "karnissa_pauug",
  // Tarkus
  "edan", "una", "godi", "relly", "nessa", "lilybelle", "bt", "lg", "horace_decker",
  // Tavros Station
  "stella", "akane", "alex", "fix", "bhakar", "starz", "calia", "briget", "jardi",
  "gil", "beth", "tamani", "kat", "attica", "teron", "servant", "callgirl",
  "kirlarwe", "vaande", "jarvis", "valeria", "dohrahn_matron", "mirian",
  // Uveto
  "ula", "grimald", "belle", "shalena", "holiday", "nayna", "shierra", "myrna",
  "dr_lessau", "maja", "chrissy", "sloan", "dahlia", "saec", "krym", "dreghan",
  "cynthia", "cruff", "estie", "amara", "walt", "hana", "eimear", "galina",
  "astra", "tlako", "marina", "natalie", "ziresh", "tank_kannon", "luna", "kyris",
  "uveto_taxi_vendor",
  // Vesperia
  "suze", "atha", "terence", "jesse", "mags", "lino", "nilo", "tamara",
  // Zheng Shi
  "rat", "roo", "ahsha", "roz", "vivi", "walnut", "chestnut", "chiaki", "siobhan",
  "ohrskun", "ldc", "dahnahys",
]);

const BATCH4_GENERIC = new Set([
  // Mhen'ga
  "cunt_snake", "mimbrane", "naleen_male", "huntress_vanae", "maiden_vanae",
  "frog_girl", "tarratch", "tarratch_slaver", "venus_ziltrap", "zil_hornet", "zil_hoverfly",
  // Tarkus
  "raskvel_male", "raskvel_female", "raskvel_trap", "soaked_raskvel",
  "sydian_male", "sydian_female", "sydian_herm", "sydian_cboy",
  "sexbot_male", "sexbot_female", "lapinara", "gabilani", "tam_wolf",
  "nym_foe", "sandworm", "pyrotech",
  // Myrellion
  "ganrael", "ganrael_knight", "cockvine", "quadomme", "honeypot_myr",
  "gold_myr_soldier", "gold_remnant_fighter", "red_myr_commando",
  "nyrean_alpha", "nyrean_beta", "queensguard", "bothrioc_pidemme",
  "wetraxxel_brawler", "wetra_hound", "infected_myrmedion",
  // Uveto
  "korgonne_male", "korgonne_female", "dosed_korgonne",
  "milodan_male", "milodan_amazon", "milodan_fertility_priestess",
  "milodan_war_alpha", "milodan_war_lion", "milodan_temptress",
  "milodan_bruiser", "milodan_infiltrator", "stormguard_male", "lureling",
  // Dhaal
  "zaika_heavy", "zaika_gunner", "zaika_grenadier", "zaika_techie", "zaika_rioter",
  "zaika_hydra", "zaika_bangtail", "zaika_enhanced_xo", "zaika_goon_squad",
  "zaika_hazardsuit_trooper", "zaika_tech_savant", "zaika_tech_thrall",
  "zaika_bruiser", "zaika_milkthief", "zaika_riot_leader", "zaika_sergeant",
  "gabilani_cyborg", "kaithrit_mercenary", "cream_cow", "drink_cow",
  "the_silicone_eater", "goopleganger", "goopleroozer", "security_droid", "gryvain_techie",
  // New Texas
  "large_cow", "whiskey_cow",
  // Phaedra
  "hyraxi_raider", "glowing_hyraxi_raider", "hyraxi_biker", "hyraxi_grenadier",
  "hyraxi_witch", "hyraxi_warbitch", "hyraxi_drugmonger", "hyraxi_wrenchguard",
  "nuka_raider", "nuka_rancher", "nuka_psyker",
  "behemoth_female", "behemoth_male", "behemoth_hermaphrodite", "behemoth_beta",
  "divrani_cultist", "divrani_gardener", "divrani_chorus", "irradiated_divrani",
  "tentacle_gardener", "shalin_hunter", "shalin_shaman", "radglow", "liferoot", "psi_clone",
  // Zheng Shi
  "gryvain", "jumper_interceptor", "slyveren_slavebreaker", "wall_dragon",
  "corona_flamer", "rodenian_mechanic", "star_viper_pilot", "forge_hound",
  // Ship / Crew / Misc
  "black_void_grunt", "black_void_engineer", "bimbo", "thraggen", "consentacle",
  "salvager_lion", "salvager_tiger", "salvager_brute", "cyberpunk_cheetah_pirate",
  "infected_crewmember", "halloween_demon", "cum_withdrawal_laquine",
  "ovir_dancer", "security_guard", "merc_guard", "daer_wormling",
]);

// Fold map: canonical owner -> array of duplicate/alias catalog charIds
const FOLD_MAP = {
  rival: ["jack_rival", "jill_rival"],
  naleen: ["naleen_futa"],
  defilednursedroid1: ["nurse_mask"],
  defilednursedroid2: ["nurse_defile"],
  defilednursedroid3: ["nurse_burn"],
  rusher: ["tainted_rusher"],
  johana: ["johana_creed"],
  blanc: ["dr_blanc"],
  behemoth_alpha: ["alpha_behemoth"],
  maike: ["overseer", "overseer_maike"],
  rummi: ["rummaiyael"],
  gold_myr_soldier: ["gold_myr_guard", "gold_myr_pilot", "gold_myr_rebel", "gold_myr_bandit"],
  gold_remnant_fighter: ["gold_remnant_brute", "gold_remnant_officer"],
  red_myr_commando: ["red_myr_front_guard", "red_myr_bandit"],
  the_silicone_eater: ["silicone_eater"],
  hyraxi_biker: ["hyraxi_bike_raider"],
  divrani_cultist: ["cultist"],
  divrani_gardener: ["gardener"],
  consentacle: ["consentacle_vines"],
  zaika_bangtail: ["bangtail"],
  zaika_enhanced_xo: ["enhanced_xo"],
  zaika_goon_squad: ["goon_squad"],
  zaika_grenadier: ["ganger_grenadier"],
  zaika_gunner: ["ganger_gunner"],
  zaika_heavy: ["ganger_heavy"],
  zaika_rioter: ["ganger_rioter"],
  zaika_techie: ["ganger_techie"],
  zaika_hazardsuit_trooper: ["hazard_trooper"],
  zaika_tech_savant: ["tech_savant"],
  zaika_tech_thrall: ["tech_thrall"],
  bored_jumper: ["jumper"],
  bess: ["ben"],
  dahlia: ["dahlia_sloan"],
};

const EXCLUDED_NON_CHAR = new Set([
  "vending_machine", "cocksock_vending_machine", "vending_machine_chan",
  "message_drones", "rocket_pods", "turret_bot", "loaderbot_9000", "patrol_bot",
  "hover_drone", "fenris_drone", "slamwulfe_drone", "excavation_robot",
  "mining_robot", "heavy_munitions_bot", "destruction_unit", "nuka_psyker_drone",
  "kihan_armature", "ancient_warbot", "hand_so_robot", "carls_robot",
  "cherrys_slut_wall", "laquine_gangbang", "dhaal_harem", "zaika_pets",
  "zaika_peers", "rats_raiders", "gold_myr_bathers", "taursuit",
  "bounty_gryvain", "fenraus", "male_rahn", "maki", "creation_doctor",
  "breast_boobily", "gryvain_orgy_girl", "human_orgy_girl", "saeri_orgy_girl",
  "cyberpunk_secops_female", "cyberpunk_secops_male", "zil_bow_challenger",
  "zil_spear_challenger", "nyrean_praetorians", "nyrean_cuntboy",
  "gold_myr_student", "doll", "spy",
]);

function main() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const catById = new Map((catalog.entries || []).map((e) => [e.charId, e]));

  const profileFiles = fs.readdirSync(PROFILES_DIR).filter((f) => f.endsWith(".profile.json")).sort();
  const doneV11 = new Set();
  const existingV10 = new Map();
  for (const f of profileFiles) {
    const doc = JSON.parse(fs.readFileSync(path.join(PROFILES_DIR, f), "utf8"));
    if (doc.schemaVersion === "1.1") doneV11.add(doc.charId);
    else existingV10.set(doc.charId, doc);
  }

  // Inverse fold lookup
  const foldedInto = new Map();
  for (const [owner, aliases] of Object.entries(FOLD_MAP)) {
    for (const a of aliases) foldedInto.set(a, owner);
  }

  function buildItem(charId, batch, category, tier) {
    const cat = catById.get(charId) || {};
    const v10 = existingV10.get(charId) || null;
    const aliases = FOLD_MAP[charId] || [];
    const foldedBustKeys = [];
    for (const a of aliases) {
      const ae = catById.get(a);
      if (ae && Array.isArray(ae.bustKeys)) {
        for (const bk of ae.bustKeys) {
          if (bk && !foldedBustKeys.includes(bk)) foldedBustKeys.push(bk);
        }
      }
    }
    return {
      charId,
      batch,
      category,
      tier,
      primaryLocation: cat.primaryLocation || "Misc",
      foldedAliases: aliases,
      foldedBustKeys,
      existingV10: Boolean(v10),
    };
  }

  const assigned = new Set();
  const batches = { batch2: [], batch3a: [], batch3b: [], batch4: [] };
  const skipped = [];

  // 1. Batch 2: v1.0 >= 12 flags (excluding pc) + 15 mega-hit extras
  for (const [cid, doc] of existingV10.entries()) {
    if (TECHNICAL_STUBS.has(cid)) continue;
    const fc = Array.isArray(doc.relatedFlags) ? doc.relatedFlags.length : 0;
    if (fc >= 12) {
      const cat = BATCH2_CATEGORY_OVERRIDE[cid] || (catById.get(cid) || {}).category || "Persistent NPC";
      batches.batch2.push(buildItem(cid, "batch2", cat, 1));
      assigned.add(cid);
    }
  }
  for (const cid of BATCH2_MEGA_EXTRAS) {
    if (doneV11.has(cid) || assigned.has(cid)) continue;
    const cat = BATCH2_CATEGORY_OVERRIDE[cid] || "Persistent NPC";
    batches.batch2.push(buildItem(cid, "batch2", cat, 1));
    assigned.add(cid);
  }

  // 2. Batch 3a: all remaining real v1.0 profiles
  for (const cid of existingV10.keys()) {
    if (TECHNICAL_STUBS.has(cid) || assigned.has(cid)) continue;
    const ov = BATCH3A_CATEGORY_TIER_OVERRIDE[cid] || { category: "Persistent NPC", tier: 2 };
    batches.batch3a.push(buildItem(cid, "batch3a", ov.category, ov.tier));
    assigned.add(cid);
  }

  // 3. Batch 3b: bosses + recurring + named NPCs
  for (const cid of BATCH3B_BOSSES) {
    if (doneV11.has(cid) || assigned.has(cid)) continue;
    batches.batch3b.push(buildItem(cid, "batch3b", "Boss", 2));
    assigned.add(cid);
  }
  for (const cid of BATCH3B_RECURRING) {
    if (doneV11.has(cid) || assigned.has(cid)) continue;
    batches.batch3b.push(buildItem(cid, "batch3b", "Recurring Enemy", 2));
    assigned.add(cid);
  }
  for (const cid of BATCH3B_NPCS) {
    if (doneV11.has(cid) || assigned.has(cid)) continue;
    batches.batch3b.push(buildItem(cid, "batch3b", "Persistent NPC", 2));
    assigned.add(cid);
  }

  // 4. Batch 4: Generic Enemy archetypes
  for (const cid of BATCH4_GENERIC) {
    if (doneV11.has(cid) || assigned.has(cid)) continue;
    batches.batch4.push(buildItem(cid, "batch4", "Generic Enemy", 3));
    assigned.add(cid);
  }

  // Record skipped entries + check for any uncategorized catalog entries
  const unassigned = [];
  for (const e of catalog.entries || []) {
    const cid = e.charId;
    if (doneV11.has(cid)) continue;
    if (TECHNICAL_STUBS.has(cid)) {
      skipped.push({ charId: cid, reason: "technical_stub" });
    } else if (assigned.has(cid)) {
      continue;
    } else if (foldedInto.has(cid)) {
      skipped.push({ charId: cid, reason: "folded_alias", owner: foldedInto.get(cid) });
    } else if (EXCLUDED_NON_CHAR.has(cid)) {
      skipped.push({ charId: cid, reason: "non_character_or_stub" });
    } else {
      unassigned.push(cid);
      skipped.push({ charId: cid, reason: "unassigned_review" });
    }
  }

  // Sort each batch deterministically
  for (const key of Object.keys(batches)) {
    batches[key].sort((a, b) => a.charId.localeCompare(b.charId));
  }

  const summary = {
    completedBatch1: doneV11.size,
    technicalStubs: TECHNICAL_STUBS.size,
    batch2: batches.batch2.length,
    batch3a: batches.batch3a.length,
    batch3b: batches.batch3b.length,
    batch4: batches.batch4.length,
    totalToAuthor:
      batches.batch2.length + batches.batch3a.length + batches.batch3b.length + batches.batch4.length,
    projectedFinalV11:
      doneV11.size +
      batches.batch2.length + batches.batch3a.length + batches.batch3b.length + batches.batch4.length,
    skippedCount: skipped.length,
    unassignedCount: unassigned.length,
  };

  const manifest = {
    generatedAt: new Date().toISOString(),
    summary,
    batches,
    skipped,
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log("Manifest summary:", JSON.stringify(summary, null, 2));
  if (unassigned.length > 0) {
    console.warn("WARNING — unassigned catalog entries:", unassigned);
  }
  // Check any manifest IDs missing from catalog
  for (const key of Object.keys(batches)) {
    const missingFromCat = batches[key]
      .filter((x) => !catById.has(x.charId) && !existingV10.has(x.charId))
      .map((x) => x.charId);
    if (missingFromCat.length > 0) {
      console.warn(`WARNING — ${key} IDs missing from both catalog and v1.0:`, missingFromCat);
    }
  }
}

main();
