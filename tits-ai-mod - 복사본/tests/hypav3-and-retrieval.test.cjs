"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const LocalRetrieval = require("../src/core/local-retrieval.js");
const HypaV3Engine = require("../src/core/hypav3-engine.js");

describe("UMD dual-environment loading", () => {
  it("exposes TiTSAI.LocalRetrieval and TiTSAI.HypaV3Engine in browser-like globalThis", () => {
    const sandbox = { globalThis: {} };
    sandbox.globalThis = sandbox;

    const retrievalCode = fs.readFileSync(
      path.join(__dirname, "../src/core/local-retrieval.js"),
      "utf8"
    );
    const hypaCode = fs.readFileSync(
      path.join(__dirname, "../src/core/hypav3-engine.js"),
      "utf8"
    );

    vm.runInNewContext(retrievalCode, sandbox);
    vm.runInNewContext(hypaCode, sandbox);

    assert.ok(sandbox.TiTSAI);
    assert.equal(typeof sandbox.TiTSAI.LocalRetrieval.createIndex, "function");
    assert.equal(typeof sandbox.TiTSAI.HypaV3Engine.createHypaV3Engine, "function");

    const engine = sandbox.TiTSAI.HypaV3Engine.createHypaV3Engine();
    engine.recordTurn({
      turnId: "t1",
      role: "assistant",
      name: "Anno",
      content: "We repaired the starship reactor on Tarkus.",
      participants: ["anno"]
    });
    assert.equal(engine.getCharacterData("anno").chatLog.length, 1);
  });
});

describe("LocalRetrieval (BM25 + 2~3-gram cosine + simpleRRF)", () => {
  it("tokenizes Korean, English, and mixed Unicode cleanly", () => {
    const tokens = LocalRetrieval.tokenize("Hello, Anno! 아노가 Tarkus-09 우주선에서 수리했다.");
    assert.deepEqual(tokens, [
      "hello",
      "anno",
      "아노가",
      "tarkus",
      "09",
      "우주선에서",
      "수리했다"
    ]);
    assert.deepEqual(LocalRetrieval.tokenize(null), []);
    assert.deepEqual(LocalRetrieval.tokenize("   ... "), []);
  });

  it("extracts character 2~3-grams supporting Korean agglutination and English morphology", () => {
    const grams = LocalRetrieval.extractNgrams("우주선에서", 2, 3);
    assert.ok(grams.includes("우주"));
    assert.ok(grams.includes("주선"));
    assert.ok(grams.includes("우주선"));

    const simKorean = LocalRetrieval.ngramCosineSimilarity(
      "아노가 우주선에서 원자로를 수리했다",
      "우주선 원자로 수리"
    );
    const simUnrelated = LocalRetrieval.ngramCosineSimilarity(
      "아노가 우주선에서 원자로를 수리했다",
      "바닷가 모래사장에서 휴가를 보냈다"
    );
    assert.ok(simKorean > simUnrelated);
    assert.ok(simKorean > 0.2);

    const simEnglish = LocalRetrieval.ngramCosineSimilarity(
      "engineering bay calibration",
      "engineer calibration"
    );
    assert.ok(simEnglish > 0.4);
  });

  it("computes simpleRRF accurately with k=60 and deduplicates within a single list", () => {
    const list1 = [{ id: "docA" }, { id: "docB" }, { id: "docA" }]; // duplicate docA ignored
    const list2 = [{ id: "docB" }, { id: "docC" }, { id: "docA" }];

    const fused = LocalRetrieval.simpleRRF([list1, list2], 60);
    // docA: 1/61 + 1/63
    // docB: 1/62 + 1/61 -> identical to docA? Wait: 1/61 + 1/62 > 1/61 + 1/63!
    assert.equal(fused[0].id, "docB");
    assert.ok(Math.abs(fused[0].score - (1 / 62 + 1 / 61)) < 1e-12);
    assert.equal(fused[1].id, "docA");
    assert.ok(Math.abs(fused[1].score - (1 / 61 + 1 / 63)) < 1e-12);
    assert.equal(fused[2].id, "docC");
    assert.ok(Math.abs(fused[2].score - 1 / 62) < 1e-12);
  });

  it("ranks Korean & English documents via BM25 + n-gram RRF and supports rebuild/add/remove", () => {
    const docs = [
      { id: "d1", text: "Went shopping at Tavros Station market for rations." },
      { id: "d2", text: "Anno fixed the Tarkus fusion reactor after the explosion." },
      { id: "d3", text: "아노와 함께 타르쿠스 행성의 붕괴된 연구소에서 데이터를 복구했다." },
      { id: "d4", text: "Shared quiet tea in the ship lounge." }
    ];

    const index = LocalRetrieval.createIndex(docs);
    assert.equal(index.size(), 4);

    const resEn = index.search("Tarkus reactor explosion", 2);
    assert.equal(resEn.length, 2);
    assert.equal(resEn[0].id, "d2");
    assert.ok(resEn[0].bm25Score > 0);
    assert.ok(resEn[0].cosineScore > 0);

    const resKo = index.search("타르쿠스 연구소 데이터 복구", 2);
    assert.ok(resKo.length >= 1);
    assert.equal(resKo[0].id, "d3");

    // Unrelated query returns empty
    assert.deepEqual(index.search("zzzzqxxyy", 3), []);

    // Stateful add/remove/rebuild
    index.addDocument({ id: "d5", text: "New Texas ranch cattle auction with Penny." });
    assert.equal(index.size(), 5);
    assert.equal(index.search("New Texas cattle", 1)[0].id, "d5");

    index.removeDocument("d5");
    assert.equal(index.size(), 4);
    assert.equal(
      index.search("New Texas ranch cattle auction", 5).some((r) => r.id === "d5"),
      false
    );

    index.rebuild([{ id: "r1", text: "Vesperia orbital dock repair" }]);
    assert.equal(index.size(), 1);
    assert.equal(index.search("Vesperia dock", 1)[0].id, "r1");
  });
});

describe("HypaV3Engine", () => {
  it("provides English default prompts with zero language lock and lossless .json import/export", () => {
    const def = HypaV3Engine.createDefaultPreset();
    assert.ok(def.settings.summarizationPrompt.length > 20);
    assert.ok(def.settings.reSummarizationPrompt.length > 20);
    assert.equal(/korean|한국어|japanese|日本語/i.test(def.settings.summarizationPrompt), false);
    assert.equal(/korean|한국어|japanese|日本語/i.test(def.settings.reSummarizationPrompt), false);

    // Synthetic RisuAI HypaMemory .json preset with unknown & experimental fields
    const syntheticRisuJson = JSON.stringify({
      name: "My Custom HypaV3 Preset",
      experimentalTopLevelFlag: true,
      supaMemoryType: "hypaV3-exp",
      settings: {
        summarizationModel: "gpt-4o-mini",
        summarizationPrompt: "Custom summarize: {{slot}}",
        reSummarizationPrompt: "Custom re-summarize",
        memoryTokensRatio: 0.3,
        extraSummarizationRatio: 0.25,
        maxChatsPerSummary: 8,
        recentMemoryRatio: 0.45,
        similarMemoryRatio: 0.35,
        enableSimilarityCorrection: true,
        preserveOrphanedMemory: false,
        processRegexScript: true,
        doNotSummarizeUserMessage: true,
        summaryChunkSeparator: "\n---\n",
        queryChatCount: 5,
        alwaysToggleOn: false,
        // Unknown/experimental nested fields
        experimentalCosineThreshold: 0.42,
        customHypaMetadata: { author: "tester", revision: 7 }
      }
    });

    const imported = HypaV3Engine.importPresetJson(syntheticRisuJson);
    assert.equal(imported.name, "My Custom HypaV3 Preset");
    assert.equal(imported.experimentalTopLevelFlag, true);
    assert.equal(imported.supaMemoryType, "hypaV3-exp");
    assert.equal(imported.settings.summarizationModel, "gpt-4o-mini");
    assert.equal(imported.settings.doNotSummarizeUserMessage, true);
    assert.equal(imported.settings.summaryChunkSeparator, "\n---\n");
    assert.equal(imported.settings.experimentalCosineThreshold, 0.42);
    assert.deepEqual(imported.settings.customHypaMetadata, { author: "tester", revision: 7 });

    const exportedJson = HypaV3Engine.exportPresetJson(imported);
    const reparsed = JSON.parse(exportedJson);
    assert.deepEqual(reparsed, JSON.parse(syntheticRisuJson));
  });

  it("enforces strict per-charId isolation and case-insensitive charId keys", () => {
    const engine = HypaV3Engine.createHypaV3Engine();

    engine.recordTurn({
      turnId: "t_anno_1",
      role: "user",
      name: "Captain",
      content: "Anno, let's check the stealth drive secretly.",
      participants: ["Anno"]
    });
    engine.recordTurn({
      turnId: "t_naleen_1",
      role: "assistant",
      name: "Naleen",
      content: "The jungle ruins on Mhenga shimmer.",
      participants: ["NALEEN"]
    });

    const annoData = engine.getCharacterData("anno");
    const naleenData = engine.getCharacterData("naleen");
    assert.equal(annoData.chatLog.length, 1);
    assert.equal(annoData.chatLog[0].turnId, "t_anno_1");
    assert.equal(naleenData.chatLog.length, 1);
    assert.equal(naleenData.chatLog[0].turnId, "t_naleen_1");

    // Non-existent character remains uncreated/isolated
    assert.equal(engine.getCharacterData("brint"), null);
  });

  it("replicates group turns to all participants and syncs edit/delete across all logs", () => {
    const engine = HypaV3Engine.createHypaV3Engine();

    engine.recordTurn({
      turnId: "grp_1",
      role: "user",
      name: "PC",
      content: "Anno and Brint, prepare for EVA on Tarkus.",
      participants: ["Anno", "BRINT", "anno"], // deduplicated
      timestamp: 1000,
      meta: { location: "Airlock" }
    });
    engine.recordTurn({
      turnId: "solo_1",
      role: "assistant",
      name: "Naleen",
      content: "Completely unrelated solo scene.",
      participants: ["naleen"],
      timestamp: 1100
    });

    assert.equal(engine.getCharacterData("anno").chatLog.length, 1);
    assert.equal(engine.getCharacterData("brint").chatLog.length, 1);
    assert.equal(engine.getCharacterData("naleen").chatLog.length, 1);
    assert.equal(engine.getCharacterData("naleen").chatLog[0].turnId, "solo_1");

    // Synced edit across all participating logs
    const editRes = engine.updateTurn("grp_1", {
      content: "Anno and Brint, suit up for orbital EVA!",
      meta: { urgent: true }
    });
    assert.deepEqual(editRes.updatedCharIds.sort(), ["anno", "brint"]);
    assert.equal(
      engine.getCharacterData("anno").chatLog[0].content,
      "Anno and Brint, suit up for orbital EVA!"
    );
    assert.equal(
      engine.getCharacterData("brint").chatLog[0].content,
      "Anno and Brint, suit up for orbital EVA!"
    );
    assert.equal(engine.getCharacterData("brint").chatLog[0].meta.urgent, true);
    assert.equal(engine.getCharacterData("naleen").chatLog[0].content, "Completely unrelated solo scene.");

    // Synced delete across all participating logs
    const delRes = engine.deleteTurn("grp_1");
    assert.deepEqual(delRes.deletedFromCharIds.sort(), ["anno", "brint"]);
    assert.equal(engine.getCharacterData("anno").chatLog.length, 0);
    assert.equal(engine.getCharacterData("brint").chatLog.length, 0);
    assert.equal(engine.getCharacterData("naleen").chatLog.length, 1);
  });

  it("compiles memory context with important-first, recent/similar/random ratios, dedup, and metrics", async () => {
    const engine = HypaV3Engine.createHypaV3Engine();
    const charStore = engine.ensureCharacter("anno");

    // Populate 6 summaries directly to test compileMemoryContext deterministically
    const texts = [
      "Important vow: Anno promised never to abandon the Captain.", // 0 - important
      "Ancient memory: Discussed Mhenga rainforest herbs.", // 1 - unrelated old
      "Reactor incident: Repaired the Tarkus fusion core leak together.", // 2 - similar target
      "Shipyard visit: Bought thruster coils on Tavros.", // 3 - random/other
      "Late evening: Played cards in the crew mess hall.", // 4 - recent-1
      "Just now: Checked navigation charts for New Texas." // 5 - most recent
    ];

    texts.forEach((txt, idx) => {
      charStore.summaries.push({
        id: "s_" + idx,
        text: txt,
        chatMemos: ["m_" + idx],
        isImportant: idx === 0,
        categoryId: "default",
        tags: [],
        createdAt: 1000 + idx,
        updatedAt: 1000 + idx
      });
    });

    // Add recent turn to chatLog so queryChatCount also contributes
    engine.recordTurn({
      turnId: "recent_q",
      role: "user",
      name: "PC",
      content: "Remember the Tarkus fusion core reactor leak?",
      participants: ["anno"]
    });

    const preset = HypaV3Engine.normalizePreset({
      name: "Test Split",
      settings: {
        memoryTokensRatio: 0.5, // 200 tokens * 0.5 = 100 tokens budget
        recentMemoryRatio: 0.35,
        similarMemoryRatio: 0.35,
        queryChatCount: 2,
        summaryChunkSeparator: "\n===\n"
      }
    });

    const compiled = engine.compileMemoryContext(
      "anno",
      "Tarkus fusion core",
      200,
      preset,
      LocalRetrieval,
      { rng: () => 0.1 }
    );

    assert.ok(compiled.usedTokens <= compiled.budgetTokens);
    assert.ok(compiled.budgetTokens === 100);
    // Important summary (0) must be included first
    assert.ok(compiled.metrics.lastImportantSummaries.includes(0));
    // Recent summary (5) should be selected
    assert.ok(compiled.metrics.lastRecentSummaries.includes(5));
    // Similar summary (2) should match "Tarkus fusion core reactor leak"
    assert.ok(compiled.metrics.lastSimilarSummaries.includes(2));
    // Random slot should pick from remaining unused summaries (1, 3, or 4)
    assert.ok(compiled.metrics.lastRandomSummaries.length >= 1);

    // Zero duplicate indices across all buckets
    const allSelected = [
      ...compiled.metrics.lastImportantSummaries,
      ...compiled.metrics.lastRecentSummaries,
      ...compiled.metrics.lastSimilarSummaries,
      ...compiled.metrics.lastRandomSummaries
    ];
    assert.equal(new Set(allSelected).size, allSelected.length);

    // Stored metrics on charData match returned metrics
    assert.deepEqual(engine.getCharacterData("anno").metrics, compiled.metrics);
    assert.ok(compiled.text.includes("\n===\n"));
  });

  it("respects doNotSummarizeUserMessage, summaryChunkSeparator, model fallback, and triggers", async () => {
    const engine = HypaV3Engine.createHypaV3Engine();
    const preset = HypaV3Engine.normalizePreset({
      settings: {
        summarizationModel: "",
        maxChatsPerSummary: 2,
        extraSummarizationRatio: 0.5, // threshold = 2 * 1.5 = 3
        doNotSummarizeUserMessage: true,
        summaryChunkSeparator: " || ",
        autoSummarizeOnReturn: false
      }
    });

    engine.recordTurn({ turnId: "t1", role: "user", name: "PC", content: "User 1", participants: ["anno"] });
    engine.recordTurn({ turnId: "t2", role: "assistant", name: "Anno", content: "Anno 1", participants: ["anno"] });
    engine.recordTurn({ turnId: "t3", role: "user", name: "PC", content: "User 2", participants: ["anno"] });
    engine.recordTurn({ turnId: "t4", role: "assistant", name: "Anno", content: "Anno 2", participants: ["anno"] });

    // Eligible (non-user) pending turns = 2 (t2, t4) -> not > 3
    assert.equal(engine.getPendingTurns("anno", preset).length, 2);
    assert.equal(engine.shouldTriggerAutoSummarize("anno", preset, { trigger: "turn" }), false);
    assert.equal(engine.shouldTriggerAutoSummarize("anno", preset, { trigger: "return" }), false);
    assert.equal(engine.shouldTriggerAutoSummarize("anno", preset, { trigger: "finish" }), true);

    const calls = [];
    const res = await engine.summarizePending("anno", {
      preset,
      completeChat: async (messages, meta) => {
        calls.push({ messages, meta });
        return "Summary of Anno replies.";
      }
    });

    assert.equal(res.ok, true);
    assert.equal(res.created.length, 1);
    assert.deepEqual(res.created[0].chatMemos, ["t2", "t4"]);
    assert.equal(calls[0].meta.role, "aux");
    assert.equal(calls[0].meta.model, ""); // fallback to aux default
    assert.equal(calls[0].messages[1].content, "Anno: Anno 1 || Anno: Anno 2");
    assert.equal(engine.getPendingTurns("anno", preset).length, 0);
  });

  it("handles unconfigured or failing aux gracefully without throwing or losing turns", async () => {
    const engine = HypaV3Engine.createHypaV3Engine();
    engine.recordTurn({
      turnId: "t1",
      role: "assistant",
      name: "Anno",
      content: "Important clue at the dock.",
      participants: ["anno"]
    });

    const warnings = [];
    const unconf = await engine.summarizePending("anno", {
      auxConfigured: false,
      onWarning: (w) => warnings.push(w)
    });
    assert.equal(unconf.ok, false);
    assert.equal(unconf.skipped, true);
    assert.equal(unconf.reason, "aux_unconfigured");
    assert.equal(warnings.length, 1);
    assert.equal(engine.getPendingTurns("anno").length, 1);

    const failing = await engine.summarizePending("anno", {
      completeChat: async () => {
        throw new Error("Network timeout");
      }
    });
    assert.equal(failing.ok, false);
    assert.equal(failing.reason, "llm_error");
    assert.equal(engine.getPendingTurns("anno").length, 1);
  });

  it("supports resummarizeSelected, manual CRUD, categories, and serialize/deserialize", async () => {
    const engine = HypaV3Engine.createHypaV3Engine();
    engine.recordTurn({ turnId: "t1", role: "assistant", name: "Anno", content: "Turn 1", participants: ["anno"] });
    engine.recordTurn({ turnId: "t2", role: "assistant", name: "Anno", content: "Turn 2", participants: ["anno"] });
    engine.recordTurn({ turnId: "t3", role: "assistant", name: "Anno", content: "Turn 3", participants: ["anno"] });

    const preset = HypaV3Engine.normalizePreset({
      settings: { summarizationModel: "gemini-2.5-flash", maxChatsPerSummary: 1 }
    });

    await engine.summarizePending("anno", {
      preset,
      completeChat: async (msgs) => "Sum(" + msgs[1].content + ")"
    });

    assert.equal(engine.getCharacterData("anno").summaries.length, 3);
    engine.toggleImportant("anno", 1, true);
    engine.addCategory("anno", { id: "quests", name: "Quests" });
    engine.setCategory("anno", 0, "quests");
    engine.editSummary("anno", 0, { text: "Edited summary 0", tags: ["tarkus"] });

    // Re-summarize summaries 0 and 1
    const reRes = await engine.resummarizeSelected("anno", [0, 1], {
      preset,
      completeChat: async (msgs, meta) => {
        assert.equal(meta.model, "gemini-2.5-flash");
        assert.equal(meta.purpose, "resummarize");
        return "Merged: " + msgs[1].content;
      }
    });

    assert.equal(reRes.ok, true);
    assert.equal(engine.getCharacterData("anno").summaries.length, 2);
    const merged = engine.getCharacterData("anno").summaries[0];
    assert.equal(merged.isImportant, true);
    assert.equal(merged.categoryId, "quests");
    assert.deepEqual(merged.chatMemos, ["t1", "t2"]);
    assert.deepEqual(merged.tags, ["tarkus"]);

    // Serialize & deserialize into fresh engine
    const snapshot = engine.serialize();
    const restored = HypaV3Engine.createHypaV3Engine();
    restored.deserialize(snapshot);
    assert.deepEqual(restored.serialize(), snapshot);

    // Delete summary & category
    assert.equal(restored.deleteCategory("anno", "quests"), true);
    assert.equal(restored.getCharacterData("anno").summaries[0].categoryId, "default");
    assert.equal(restored.deleteSummary("anno", 0), true);
    assert.equal(restored.getCharacterData("anno").summaries.length, 1);
  });
});
