"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

const extractor = require("../tools/extract-tits-profiles.cjs");
const ProfileCompiler = require("../src/core/profile-compiler.js");

describe("tools/extract-tits-profiles.cjs", () => {
  const tempDirs = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("extracts NPCs from a synthetic TiTS bundle fixture and respects --char filter", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tits-ext-test-"));
    tempDirs.push(tmpRoot);
    const appDir = path.join(tmpRoot, "resources", "app");
    const outDir = path.join(tmpRoot, "out");
    fs.mkdirSync(appDir, { recursive: true });

    const syntheticMain = [
      "(self.webpackChunktits_html=self.webpackChunktits_html||[]).push([[179],{",
      "10001:(e,t,o)=>{\"use strict\";o.d(t,{n:()=>N});",
      "function N(){",
      "this.short=\"Lyra\";this.originalRace=\"kaithrit\";this.long=\"A nimble feline scout.\";",
      "this.femininity=78;this.tallness=66;this.eyeColor=\"amber\";this.hairColor=\"silver\";",
      "this.skinTone=\"tan\";this.furColor=\"charcoal\";this.skinType=GLOBAL.SKIN_TYPE_FUR;",
      "}",
      "N.prototype={key:\"bustString\",value:function(){return\"LYRA_SCOUT\"}};",
      "N.checks=[{key:\"isCrew\",value:function(){return 1===flags.LYRA_CREWMEMBER}},",
      "{key:\"isRecruited\",value:function(){return flags.LYRA_CREWMEMBER>=1}}];",
      "},",
      "38814:(e,t,o)=>{\"use strict\";var L=o(10001);",
      "var B=function(e){function o(){var e=this;e.short=\"Bram\";e.originalRace=\"human\";",
      "e.long=\"A gruff dock mechanic.\";e.femininity=10;e.tallness=74;e.eyeColor=\"brown\";",
      "e.hairColor=\"black\";e.skinTone=\"olive\";e.skinType=GLOBAL.SKIN_TYPE_SKIN;return e}",
      "return o}(Object);",
      "var th=[",
      "{displayName:\"Lyra\",taggedGender:$l.F,galleryCharacterName:\"Lyra\",indexingBust:\"lyra\",lockedDescription:\"A catlike scout seen near Tavros Station.\",unlockedDescription:\"Joined the ship after rescuing her on Tavros Station.\"},",
      "{displayName:\"Bram\",taggedGender:$l.M,galleryCharacterName:\"Bram\",indexingBust:\"bram\",lockedDescription:\"A mechanic on Tavros Station.\",unlockedDescription:\"Bram fixed your thruster.\"}",
      "];",
      "GameState.prototype={key:\"initializeNPCs\",value:function(){for(var e=this,t=[[\"lyra\",\"LYRA\",L.n],[\"bram\",\"BRAM\",B]],o=0;o<t.length;o++){}}}",
      "}]);",
    ].join("\n");

    const syntheticChunk = [
      "// Tavros Station chunk",
      "if(flags.LYRA_CREWMEMBER>=1){lyra.short=\"Lyra\";}",
      "if(flags.LYRA_SPECIAL_GEAR){lyra.long=\"Equipped\";}",
    ].join("\n");

    fs.writeFileSync(path.join(appDir, "main.deadbeef.js"), syntheticMain, "utf8");
    fs.writeFileSync(path.join(appDir, "content_tavros.12345678.js"), syntheticChunk, "utf8");

    const result = extractor.extractProfiles({
      gamePath: tmpRoot,
      outDir: outDir,
    });

    assert.equal(result.totalRegistryTuples, 2);
    assert.equal(result.extractedCount, 2);
    assert.ok(fs.existsSync(path.join(outDir, "_SCHEMA.md")));
    assert.ok(fs.existsSync(path.join(outDir, "lyra.profile.json")));
    assert.ok(fs.existsSync(path.join(outDir, "bram.profile.json")));

    const lyra = JSON.parse(fs.readFileSync(path.join(outDir, "lyra.profile.json"), "utf8"));
    assert.equal(lyra.shortName, "Lyra");
    assert.equal(lyra.race, "kaithrit");
    assert.equal(lyra.gender, "Female");
    assert.equal(lyra.appearance.furColor, "charcoal");
    assert.equal(lyra.appearance.skinType, "fur");
    assert.ok(lyra.bustKeys.includes("LYRA"));
    assert.ok(lyra.bustKeys.includes("LYRA_SCOUT"));
    assert.ok(lyra.crewFlags.includes("LYRA_CREWMEMBER"));
    assert.ok(lyra.relatedFlags.includes("LYRA_SPECIAL_GEAR"));
    assert.ok(lyra.locationHints.includes("Tavros Station"));

    // Verify spoiler suppression on extracted profile before recruitment vs after recruitment
    const beforeRecruit = ProfileCompiler.compileProfile(lyra, { flags: {} });
    assert.equal(beforeRecruit.text.includes("rescuing her on Tavros Station"), false);
    const afterRecruit = ProfileCompiler.compileProfile(lyra, {
      flags: { LYRA_CREWMEMBER: 1 },
    });
    assert.equal(afterRecruit.text.includes("rescuing her on Tavros Station"), true);

    // Verify CLI --char filter
    const filteredOut = path.join(tmpRoot, "out-filtered");
    execFileSync(
      process.execPath,
      [
        path.join(__dirname, "../tools/extract-tits-profiles.cjs"),
        "--game",
        tmpRoot,
        "--out",
        filteredOut,
        "--char",
        "bram",
      ],
      { encoding: "utf8" }
    );
    const filteredFiles = fs.readdirSync(filteredOut).filter((f) => f.endsWith(".profile.json"));
    assert.deepEqual(filteredFiles, ["bram.profile.json"]);
  });

  it("verifies generated profiles/_SCHEMA.md and all 204 profiles/*.profile.json compile cleanly", () => {
    const profilesDir = path.join(__dirname, "../profiles");
    assert.ok(fs.existsSync(path.join(profilesDir, "_SCHEMA.md")));
    const schemaText = fs.readFileSync(path.join(profilesDir, "_SCHEMA.md"), "utf8");
    assert.ok(schemaText.includes("Total Extracted Profiles"));

    const files = fs
      .readdirSync(profilesDir)
      .filter((f) => f.endsWith(".profile.json"))
      .sort();

    assert.ok(files.length >= 204, "Expected at least the 204 baseline TiTS 0.9.170 registered NPCs");

    let compileErrors = 0;
    let jsonErrors = 0;
    const byId = new Map();

    for (const file of files) {
      const fullPath = path.join(profilesDir, file);
      let doc;
      try {
        doc = JSON.parse(fs.readFileSync(fullPath, "utf8"));
      } catch (_err) {
        jsonErrors++;
        continue;
      }

      assert.equal(typeof doc.charId, "string");
      assert.equal(file, doc.charId + ".profile.json");
      assert.equal(typeof doc.globalVar, "string");
      assert.equal(typeof doc.charKey, "string");
      assert.equal(typeof doc.shortName, "string");
      assert.ok(doc.base && typeof doc.base === "object");
      assert.ok(Array.isArray(doc.bustKeys));
      assert.ok(Array.isArray(doc.crewFlags));
      assert.ok(Array.isArray(doc.locationHints));
      assert.ok(Array.isArray(doc.milestones));

      byId.set(doc.charId, doc);

      try {
        const compiled = ProfileCompiler.compileProfile(doc, {
          flags: {},
          crewIds: [],
          recruitedIds: [],
        });
        assert.ok(compiled.text.includes("=== [CHARACTER 1:"));
        assert.equal(
          compiled.activeMilestoneIds.length,
          0,
          `${file} leaked milestones under empty context: ${compiled.activeMilestoneIds.join(",")}`
        );
      } catch (_err) {
        compileErrors++;
      }
    }

    assert.equal(jsonErrors, 0);
    assert.equal(compileErrors, 0);

    // Regression: ardia.profile.json must NOT leak crew/spoiler content under empty {} or ARDIA_CREW: 0
    const ardia = byId.get("ardia");
    assert.ok(ardia);
    const ardiaEmpty = ProfileCompiler.compileProfile(ardia, {});
    assert.equal(ardiaEmpty.activeMilestoneIds.length, 0);
    assert.equal(ardiaEmpty.activeForms.length, 0);
    assert.equal(ardiaEmpty.text.includes("Rescued from slavery"), false);
    const ardiaZero = ProfileCompiler.compileProfile(ardia, { flags: { ARDIA_CREW: 0 } });
    assert.equal(ardiaZero.activeMilestoneIds.includes("crew_recruited"), false);
    const ardiaCrew = ProfileCompiler.compileProfile(ardia, { flags: { ARDIA_CREW: 1 } });
    assert.equal(ardiaCrew.activeMilestoneIds.includes("crew_recruited"), true);
    assert.ok(ardiaCrew.activeForms.includes("ship_crew_sub"));

    // Spot-check key TiTS characters extracted from TiTS-0.9.170
    const anno = byId.get("anno");
    assert.ok(anno);
    assert.equal(anno.shortName, "Anno");
    assert.equal(anno.race, "ausar");
    assert.ok(anno.crewFlags.includes("ANNO_CREWMEMBER"));
    assert.ok(anno.bustKeys.includes("ANNO"));
    assert.ok(anno.locationHints.includes("Tarkus"));

    const saendra = byId.get("saendra");
    assert.ok(saendra);
    assert.equal(saendra.shortName, "Saendra");
    assert.equal(saendra.race, "ausar-kaithrit hybrid");
    assert.ok(saendra.locationHints.includes("Tavros Station"));

    const agrosh = byId.get("agrosh");
    assert.ok(agrosh);
    assert.equal(agrosh.race, "thraggen");
    assert.equal(agrosh.appearance.skinTone, "green");

    const pc = byId.get("pc");
    assert.ok(pc);
    assert.equal(pc.globalVar, "pc");
  });
});
