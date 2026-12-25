(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    var ext = null;
    try {
      ext = require("../core/extension-registry.js");
    } catch (_err) {
      ext = null;
    }
    module.exports = factory(ext, require("./state-reader.js"));
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.SceneDetector = factory(
      root.TiTSAI.ExtensionRegistry || null,
      root.TiTSAI.StateReader
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (ExtensionRegistry, StateReader) {
  "use strict";

  function getWin(win) {
    if (win && typeof win === "object") return win;
    if (typeof window !== "undefined") return window;
    return globalThis;
  }

  function hasOwn(obj, key) {
    return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function safeCall(fn, ctx, args) {
    if (typeof fn !== "function") return undefined;
    try {
      return fn.apply(ctx, args || []);
    } catch (_err) {
      return undefined;
    }
  }

  function normalizeId(val) {
    return String(val === undefined || val === null ? "" : val)
      .trim()
      .toLowerCase();
  }

  function stripHtml(html) {
    if (StateReader && typeof StateReader.stripHtml === "function") {
      return StateReader.stripHtml(html);
    }
    return String(html || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&#91;/g, "[")
      .replace(/&#93;/g, "]")
      .trim();
  }

  function normalizeProfilesList(profilesInput) {
    var resolved = typeof profilesInput === "function" ? profilesInput() : profilesInput;
    var out = [];
    if (!resolved) return out;
    if (Array.isArray(resolved)) {
      for (var i = 0; i < resolved.length; i++) {
        if (resolved[i] && typeof resolved[i] === "object") {
          out.push(resolved[i]);
        }
      }
      return out;
    }
    if (typeof resolved === "object") {
      var keys = Object.keys(resolved);
      for (var j = 0; j < keys.length; j++) {
        var prof = resolved[keys[j]];
        if (prof && typeof prof === "object") {
          if (!prof.charId) {
            out.push(Object.assign({ charId: keys[j] }, prof));
          } else {
            out.push(prof);
          }
        }
      }
    }
    return out;
  }

  function findProfile(charId, profilesInput) {
    var target = normalizeId(charId);
    if (!target) return null;
    var list = normalizeProfilesList(profilesInput);
    for (var i = 0; i < list.length; i++) {
      if (normalizeId(list[i].charId) === target) return list[i];
    }
    return null;
  }

  function getCharsMap(win) {
    var w = getWin(win);
    if (w.chars && typeof w.chars === "object") return w.chars;
    if (w.game && w.game.gamestate && w.game.gamestate.characters) {
      return w.game.gamestate.characters;
    }
    return {};
  }

  function findCharObj(charId, win) {
    var chars = getCharsMap(win);
    var target = normalizeId(charId);
    if (!target || !chars) return null;
    if (hasOwn(chars, charId)) return chars[charId];
    var keys = Object.keys(chars);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === target) return chars[keys[i]];
    }
    return null;
  }

  function getCharDisplayName(charId, prof, charObj) {
    if (charObj && (charObj.uniqueName || charObj.short)) {
      return String(charObj.uniqueName || charObj.short);
    }
    if (prof) {
      if (prof.base && prof.base.displayName) return String(prof.base.displayName);
      if (prof.shortName) return String(prof.shortName);
    }
    return String(charId || "");
  }

  function extractBustTokens(bustsInput) {
    var arr = Array.isArray(bustsInput) ? bustsInput : bustsInput ? [bustsInput] : [];
    var tokens = [];
    var seen = Object.create(null);

    function addTok(t) {
      var norm = String(t || "").trim().toLowerCase();
      if (norm && !seen[norm]) {
        seen[norm] = true;
        tokens.push(norm);
      }
    }

    for (var i = 0; i < arr.length; i++) {
      var item = arr[i];
      var raw = "";
      if (typeof item === "string") {
        raw = item;
      } else if (item && typeof item === "object") {
        raw = item.bustName || item.id || item.key || item.name || item.src || item.url || "";
      }
      if (!raw || typeof raw !== "string") continue;
      var trimmed = raw.trim();
      if (!trimmed) continue;

      addTok(trimmed);
      var base = trimmed.split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, "");
      addTok(base);
      // Strip common TiTS suffixes (_NUDE, _ALT, _1, etc.)
      var noSuffix = base.replace(/_(NUDE|ALT|ARMOR|CLOTHS|CLOTHES|PREG|DARK|LIGHT|\d+)$/i, "");
      if (noSuffix && noSuffix !== base) addTok(noSuffix);
      var head = base.split(/[_-]/)[0];
      if (head && head.length >= 2) addTok(head);
    }
    return tokens;
  }

  /**
   * Resolves the best TiTS bust key for a given charId from live chars or profile bustKeys.
   */
  function resolveBustId(charId, profilesInput, win) {
    var cid = normalizeId(charId);
    if (!cid || cid === "pc") return "";
    var w = getWin(win);
    var charObj = findCharObj(cid, w);

    if (charObj) {
      if (typeof charObj.bustString === "function") {
        var bStr = safeCall(charObj.bustString, charObj);
        if (typeof bStr === "string" && bStr.trim()) return bStr.trim();
      }
      if (typeof charObj.bustDisplay === "string" && charObj.bustDisplay.trim()) {
        return charObj.bustDisplay.trim();
      }
    }

    var prof = findProfile(cid, profilesInput);
    if (prof) {
      if (Array.isArray(prof.bustKeys) && prof.bustKeys.length > 0 && prof.bustKeys[0]) {
        return String(prof.bustKeys[0]).trim();
      }
      if (prof.base && Array.isArray(prof.base.bustKeys) && prof.base.bustKeys.length > 0) {
        return String(prof.base.bustKeys[0]).trim();
      }
    }

    return "";
  }

  function matchNameToActor(rawName, profilesList, chars) {
    var name = String(rawName || "").trim();
    if (!name) return null;
    var lower = name.toLowerCase();

    for (var i = 0; i < profilesList.length; i++) {
      var p = profilesList[i];
      var cid = normalizeId(p.charId);
      if (!cid || cid === "pc") continue;
      var aliases = [
        p.charId,
        p.globalVar,
        p.charKey,
        p.shortName,
        p.base && p.base.displayName,
      ]
        .concat(Array.isArray(p.aliases) ? p.aliases : [])
        .concat(Array.isArray(p.linkedIds) ? p.linkedIds : []);

      for (var a = 0; a < aliases.length; a++) {
        if (aliases[a] && String(aliases[a]).trim().toLowerCase() === lower) {
          return {
            charId: cid,
            displayName: getCharDisplayName(cid, p, findCharObj(cid, { chars: chars })),
            profile: p,
          };
        }
      }
    }

    var charKeys = Object.keys(chars || {});
    for (var c = 0; c < charKeys.length; c++) {
      var ck = charKeys[c];
      var ch = chars[ck];
      var normCk = normalizeId(ck);
      if (!ch || typeof ch !== "object" || normCk === "pc") continue;
      var candidates = [ck, ch.short, ch.uniqueName];
      for (var k = 0; k < candidates.length; k++) {
        if (candidates[k] && String(candidates[k]).trim().toLowerCase() === lower) {
          var prof = findProfile(normCk, profilesList);
          return {
            charId: normCk,
            displayName: getCharDisplayName(normCk, prof, ch),
            profile: prof,
          };
        }
      }
    }

    return null;
  }

  function matchBustsToActors(bustsInput, profilesList, chars, win) {
    var tokens = extractBustTokens(bustsInput);
    if (tokens.length === 0) return [];
    var found = [];
    var seen = Object.create(null);

    function addActor(cid, prof, charObj) {
      if (!cid || cid === "pc" || seen[cid]) return;
      seen[cid] = true;
      found.push({
        charId: cid,
        displayName: getCharDisplayName(cid, prof, charObj),
        bustId: resolveBustId(cid, profilesList, win) || "",
        confidence: 0.9,
        source: "busts",
      });
    }

    for (var t = 0; t < tokens.length; t++) {
      var tok = tokens[t];

      for (var i = 0; i < profilesList.length; i++) {
        var p = profilesList[i];
        var cid = normalizeId(p.charId);
        if (!cid || cid === "pc") continue;
        var bKeys = []
          .concat(Array.isArray(p.bustKeys) ? p.bustKeys : [])
          .concat(p.base && Array.isArray(p.base.bustKeys) ? p.base.bustKeys : []);

        var matched = cid === tok || normalizeId(p.globalVar) === tok;
        if (!matched) {
          for (var b = 0; b < bKeys.length; b++) {
            if (normalizeId(bKeys[b]) === tok) {
              matched = true;
              break;
            }
          }
        }
        if (matched) {
          addActor(cid, p, findCharObj(cid, win));
        }
      }

      var charKeys = Object.keys(chars || {});
      for (var c = 0; c < charKeys.length; c++) {
        var ck = charKeys[c];
        var ch = chars[ck];
        var normCk = normalizeId(ck);
        if (!ch || typeof ch !== "object" || normCk === "pc") continue;
        var cBust =
          typeof ch.bustString === "function"
            ? normalizeId(safeCall(ch.bustString, ch))
            : normalizeId(ch.bustDisplay);
        if (normCk === tok || (cBust && cBust === tok)) {
          addActor(normCk, findProfile(normCk, profilesList), ch);
        }
      }
    }

    return found;
  }

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function findRecentTextMentions(uiState, profilesList, chars, win) {
    if (!uiState || typeof uiState !== "object") return [];
    var sources = [
      { text: uiState.combatOutput, source: "combatOutput", weight: 0.72 },
      { text: uiState.text, source: "recentText", weight: 0.68 },
      { text: uiState.preText, source: "recentText", weight: 0.65 },
      { text: uiState.previousText, source: "recentText", weight: 0.6 },
    ];

    var scored = Object.create(null);

    function recordMatch(cid, displayName, source, pos, baseWeight) {
      if (!cid || cid === "pc") return;
      var cur = scored[cid];
      if (!cur) {
        scored[cid] = {
          charId: cid,
          displayName: displayName,
          source: source,
          lastPos: pos,
          count: 1,
          confidence: baseWeight,
        };
      } else {
        cur.count += 1;
        if (pos > cur.lastPos) cur.lastPos = pos;
        if (baseWeight > cur.confidence) {
          cur.confidence = baseWeight;
          cur.source = source;
        }
      }
    }

    var termsMap = [];
    var termSeen = Object.create(null);

    for (var i = 0; i < profilesList.length; i++) {
      var p = profilesList[i];
      var cid = normalizeId(p.charId);
      if (!cid || cid === "pc") continue;
      var disp = getCharDisplayName(cid, p, findCharObj(cid, win));
      var names = [p.shortName, p.base && p.base.displayName, p.globalVar];
      for (var n = 0; n < names.length; n++) {
        var nm = String(names[n] || "").trim();
        if (nm.length < 3) continue;
        var key = cid + "::" + nm.toLowerCase();
        if (!termSeen[key]) {
          termSeen[key] = true;
          termsMap.push({ cid: cid, displayName: disp, term: nm });
        }
      }
    }

    var charKeys = Object.keys(chars || {});
    for (var c = 0; c < charKeys.length; c++) {
      var ck = charKeys[c];
      var ch = chars[ck];
      var normCk = normalizeId(ck);
      if (!ch || typeof ch !== "object" || normCk === "pc") continue;
      var chDisp = getCharDisplayName(normCk, findProfile(normCk, profilesList), ch);
      var chNames = [ch.uniqueName, ch.short];
      for (var cn = 0; cn < chNames.length; cn++) {
        var cnm = String(chNames[cn] || "").trim();
        if (cnm.length < 3) continue;
        var cKey = normCk + "::" + cnm.toLowerCase();
        if (!termSeen[cKey]) {
          termSeen[cKey] = true;
          termsMap.push({ cid: normCk, displayName: chDisp, term: cnm });
        }
      }
    }

    for (var s = 0; s < sources.length; s++) {
      var raw = sources[s].text;
      if (!raw) continue;
      var clean = stripHtml(raw).slice(-2400);
      if (!clean) continue;

      for (var t = 0; t < termsMap.length; t++) {
        var entry = termsMap[t];
        var rx = new RegExp("\\b" + escapeRegex(entry.term) + "\\b", "gi");
        var m;
        while ((m = rx.exec(clean)) !== null) {
          recordMatch(
            entry.cid,
            entry.displayName,
            sources[s].source,
            m.index + (sources.length - s) * 10000,
            sources[s].weight
          );
        }
      }
    }

    var results = Object.keys(scored).map(function (k) {
      var item = scored[k];
      return {
        charId: item.charId,
        displayName: item.displayName,
        bustId: resolveBustId(item.charId, profilesList, win) || "",
        confidence: item.confidence,
        source: item.source,
        _score: item.lastPos + item.count * 250,
      };
    });

    results.sort(function (a, b) {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return b._score - a._score;
    });

    return results.map(function (r) {
      return {
        charId: r.charId,
        displayName: r.displayName,
        bustId: r.bustId,
        confidence: r.confidence,
        source: r.source,
      };
    });
  }

  function findLocationResidents(locInfo, profilesList, chars, extensionRegistry, win) {
    var reg = extensionRegistry || ExtensionRegistry;
    var locId = normalizeId(locInfo.locationId);
    var locLabel = normalizeId(locInfo.locationLabel);
    var planet = normalizeId(locInfo.planetName);

    var found = [];
    var seen = Object.create(null);

    function addCandidate(cid, source) {
      var norm = normalizeId(cid);
      if (!norm || norm === "pc" || seen[norm]) return;
      seen[norm] = true;
      var prof = findProfile(norm, profilesList);
      var ch = findCharObj(norm, win);
      found.push({
        charId: norm,
        displayName: getCharDisplayName(norm, prof, ch),
        bustId: resolveBustId(norm, profilesList, win) || "",
        confidence: 0.4,
        source: source,
      });
    }

    // 1. ExtensionRegistry.getExtraLocations() resident hints
    var extraLocs =
      reg && typeof reg.getExtraLocations === "function"
        ? reg.getExtraLocations({
            currentLocation: locInfo.locationId,
            shipLocation: locInfo.shipLocation,
            planetName: locInfo.planetName,
            systemName: locInfo.systemName,
          })
        : [];
    if (Array.isArray(extraLocs)) {
      for (var i = 0; i < extraLocs.length; i++) {
        var el = extraLocs[i];
        if (!el || !Array.isArray(el.residents)) continue;
        var elId = normalizeId(el.id);
        var elName = normalizeId(el.name);
        var elZone = normalizeId(el.zone);
        var matchesLoc =
          (locId && (elId === locId || elName === locId || locId.indexOf(elId) !== -1)) ||
          (locLabel && (elName === locLabel || (elZone && locLabel.indexOf(elZone) !== -1)));
        if (matchesLoc) {
          for (var r = 0; r < el.residents.length; r++) {
            addCandidate(el.residents[r], "extensionLocation");
          }
        }
      }
    }

    // 2. Profile locationHints matching current location/planet
    if (locId || locLabel || planet) {
      for (var p = 0; p < profilesList.length; p++) {
        var prof = profilesList[p];
        var hints = Array.isArray(prof.locationHints) ? prof.locationHints : [];
        if (prof.base && prof.base.location) hints = hints.concat([prof.base.location]);
        for (var h = 0; h < hints.length; h++) {
          var hint = normalizeId(hints[h]);
          if (!hint) continue;
          if (
            (locId && (locId.indexOf(hint) !== -1 || hint.indexOf(locId) !== -1)) ||
            (planet && (planet === hint || hint.indexOf(planet) !== -1)) ||
            (locLabel && locLabel.indexOf(hint) !== -1)
          ) {
            addCandidate(prof.charId, "location");
            break;
          }
        }
      }
    }

    return found;
  }

  function detectScene(opts) {
    var options = opts && typeof opts === "object" ? opts : {};
    var w = getWin(options.win);
    var ui = w.ui;
    var uiState = ui && ui.state ? ui.state : {};
    var profilesList = normalizeProfilesList(options.profiles);
    var chars = getCharsMap(w);
    var reg = options.extensionRegistry || ExtensionRegistry;
    var locInfo = StateReader.readLocationInfo(w, reg);

    var candidates = [];
    var seen = Object.create(null);

    function addCandidates(list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (!c || !c.charId || seen[c.charId]) continue;
        seen[c.charId] = true;
        candidates.push(c);
      }
    }

    var nameShownRaw = uiState.nameShown ? stripHtml(uiState.nameShown).trim() : "";

    // Priority 1: ui.state.nameShown
    if (nameShownRaw) {
      var splitNames = nameShownRaw
        .split(/\s*(?:&|\band\b|,|\/|\+)\s*/i)
        .map(function (s) {
          return s.trim();
        })
        .filter(Boolean);

      for (var i = 0; i < splitNames.length; i++) {
        var matched = matchNameToActor(splitNames[i], profilesList, chars);
        if (matched) {
          addCandidates([
            {
              charId: matched.charId,
              displayName: matched.displayName,
              bustId: resolveBustId(matched.charId, profilesList, w) || "",
              confidence: 1.0,
              source: "nameShown",
            },
          ]);
        }
      }
    }

    // Priority 2: ui.state.busts
    if (uiState.busts) {
      addCandidates(matchBustsToActors(uiState.busts, profilesList, chars, w));
    }

    // Priority 3: Recent ui.state.text / preText / previousText / combatOutput
    addCandidates(findRecentTextMentions(uiState, profilesList, chars, w));

    // Priority 4: Current location + ExtensionRegistry.getExtraLocations() resident hints
    addCandidates(findLocationResidents(locInfo, profilesList, chars, reg, w));

    var primary = candidates.length > 0 ? candidates[0] : null;
    var activeBust =
      (primary && primary.bustId) ||
      (Array.isArray(uiState.busts) && uiState.busts[0] ? String(uiState.busts[0]) : "") ||
      "";

    return {
      primaryCharId: primary ? primary.charId : null,
      candidates: candidates,
      bustId: activeBust,
      nameShown: nameShownRaw,
      confidence: primary ? primary.confidence : 0,
      location: locInfo.locationLabel || locInfo.locationId || "",
    };
  }

  function createSceneDetector(deps) {
    var cfg = deps && typeof deps === "object" ? deps : {};
    return {
      detectScene: function (overrideOpts) {
        return detectScene(
          Object.assign(
            {
              win: cfg.win,
              profiles: cfg.profiles,
              extensionRegistry: cfg.extensionRegistry,
            },
            overrideOpts || {}
          )
        );
      },
      resolveBustId: function (charId, profilesOverride) {
        return resolveBustId(
          charId,
          profilesOverride !== undefined ? profilesOverride : cfg.profiles,
          cfg.win
        );
      },
    };
  }

  return {
    resolveBustId: resolveBustId,
    detectScene: detectScene,
    createSceneDetector: createSceneDetector,
  };
});
