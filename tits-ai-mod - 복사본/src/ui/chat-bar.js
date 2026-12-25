(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./hud-toolbar.js"));
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.ChatBar = factory(root.TiTSAI.HudToolbar);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (HudToolbar) {
  "use strict";

  var CANONICAL_LOCATIONS = [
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

  var CANONICAL_CATEGORIES = [
    "Recruitable",
    "Persistent NPC",
    "Recurring Enemy",
    "Boss",
    "Generic Enemy",
  ];

  var HIDDEN_TECHNICAL_IDS = {
    pc: true,
    pc_baby: true,
    hardlightnagasuitstorage: true,
    hardlighttaursuitstorage: true,
  };

  function getDoc(doc) {
    if (doc) return doc;
    if (typeof document !== "undefined") return document;
    return null;
  }

  function installIsolation(el) {
    if (HudToolbar && typeof HudToolbar.installKeyboardIsolation === "function") {
      return HudToolbar.installKeyboardIsolation(el);
    }
    return function () {};
  }

  function normalizeCharId(id) {
    return String(id === undefined || id === null ? "" : id).trim().toLowerCase();
  }

  function normalizeLocation(sp) {
    if (sp && sp.primaryLocation && CANONICAL_LOCATIONS.indexOf(sp.primaryLocation) !== -1) {
      return sp.primaryLocation;
    }
    var raw = String((sp && sp.primaryLocation) || "").trim().toLowerCase();
    if (raw) {
      if (raw.indexOf("ship") !== -1 || raw.indexOf("crew") !== -1) return "Ship / Crew";
      if (raw.indexOf("mhen") !== -1) return "Mhen'ga";
      if (raw.indexOf("tavros") !== -1) return "Tavros Station";
      if (raw.indexOf("tarkus") !== -1) return "Tarkus";
      if (raw.indexOf("new texas") !== -1 || raw.indexOf("newtexas") !== -1) return "New Texas";
      if (raw.indexOf("myrellion") !== -1) return "Myrellion";
      if (raw.indexOf("uveto") !== -1) return "Uveto";
      if (raw.indexOf("zheng") !== -1) return "Zheng Shi";
      if (raw.indexOf("dhaal") !== -1) return "Dhaal";
      if (raw.indexOf("phaedra") !== -1) return "Phaedra";
      if (raw.indexOf("vesperia") !== -1) return "Vesperia";
      if (raw.indexOf("gastigoth") !== -1) return "Gastigoth";
    }
    return "Misc";
  }

  function normalizeCategory(sp) {
    if (sp && sp.category && CANONICAL_CATEGORIES.indexOf(sp.category) !== -1) {
      return sp.category;
    }
    return "Persistent NPC";
  }

  function categoryBadgeClass(cat) {
    if (cat === "Recruitable") return "titsai-badge titsai-badge-purple";
    if (cat === "Boss") return "titsai-badge titsai-badge-danger";
    if (cat === "Recurring Enemy") return "titsai-badge titsai-badge-warn";
    return "titsai-badge";
  }

  function createChatBar(opts) {
    var cfg = opts && typeof opts === "object" ? opts : {};
    var doc = getDoc(cfg.document);

    var rootEl = null;
    var speakerSelectEl = null;
    var browseBtnEl = null;
    var groupBtnEl = null;
    var participantsSummaryEl = null;
    var npcFirstBtnEl = null;
    var inspectorBtnEl = null;
    var returnBtnEl = null;
    var finishBtnEl = null;
    var textareaEl = null;
    var sendBtnEl = null;
    var cancelBtnEl = null;
    var closeBtnEl = null;
    var statusEl = null;
    var pickerModalBackdropEl = null;
    var finishModalBackdropEl = null;
    var editModalBackdropEl = null;
    var removeIsolation = null;

    var visible = false;
    var generating = false;
    var availableSpeakers = []; // [{ charId, displayName, bustId?, primaryLocation?, category?, detected? }]
    var primaryCharId = "";
    var extraParticipants = []; // charId[]

    // Character Picker state
    var pickerMode = "primary"; // "primary" | "group"
    var pickerLocation = "All";
    var pickerCategory = "All";
    var pickerSearch = "";

    function getHost() {
      return cfg.hostElement || (doc && (doc.body || doc.documentElement)) || null;
    }

    function getParticipants() {
      var list = [];
      var seen = Object.create(null);
      if (primaryCharId) {
        var p = normalizeCharId(primaryCharId);
        if (p) {
          seen[p] = true;
          list.push(p);
        }
      }
      for (var i = 0; i < extraParticipants.length; i++) {
        var ep = normalizeCharId(extraParticipants[i]);
        if (ep && !seen[ep]) {
          seen[ep] = true;
          list.push(ep);
        }
      }
      return list;
    }

    function getSpeakerLabel(charId) {
      var cid = normalizeCharId(charId);
      for (var i = 0; i < availableSpeakers.length; i++) {
        if (normalizeCharId(availableSpeakers[i].charId) === cid) {
          return availableSpeakers[i].displayName || availableSpeakers[i].charId;
        }
      }
      return charId || "Unknown";
    }

    function updateParticipantsSummary() {
      if (!participantsSummaryEl) return;
      var parts = getParticipants();
      if (parts.length <= 1) {
        participantsSummaryEl.textContent = "";
        participantsSummaryEl.style.display = "none";
      } else {
        participantsSummaryEl.style.display = "inline-block";
        participantsSummaryEl.textContent =
          "Group (" + parts.length + "): " + parts.map(getSpeakerLabel).join(", ");
      }
    }

    function renderSpeakerOptions() {
      if (!doc || !speakerSelectEl) return;
      while (speakerSelectEl.firstChild) {
        speakerSelectEl.removeChild(speakerSelectEl.firstChild);
      }

      if (availableSpeakers.length === 0) {
        var optEmpty = doc.createElement("option");
        optEmpty.value = "";
        optEmpty.textContent = "(Select Speaker)";
        speakerSelectEl.appendChild(optEmpty);
      } else {
        for (var i = 0; i < availableSpeakers.length; i++) {
          var sp = availableSpeakers[i];
          var opt = doc.createElement("option");
          opt.value = normalizeCharId(sp.charId);
          opt.textContent = sp.displayName || sp.charId;
          if (opt.value === normalizeCharId(primaryCharId)) {
            opt.selected = true;
          }
          speakerSelectEl.appendChild(opt);
        }
      }
      speakerSelectEl.value = normalizeCharId(primaryCharId);
      updateParticipantsSummary();
      if (pickerModalBackdropEl) {
        renderCharacterPickerContents();
      }
    }

    // ---- Categorized Character Picker Modal (Location × Category) ----

    var pickerBodyHost = null;

    function closeCharacterPicker() {
      if (
        pickerModalBackdropEl &&
        pickerModalBackdropEl.parentNode &&
        typeof pickerModalBackdropEl.parentNode.removeChild === "function"
      ) {
        pickerModalBackdropEl.parentNode.removeChild(pickerModalBackdropEl);
      }
      pickerModalBackdropEl = null;
      pickerBodyHost = null;
    }

    function renderCharacterPickerContents() {
      if (!doc || !pickerBodyHost) return;
      while (pickerBodyHost.firstChild) {
        pickerBodyHost.removeChild(pickerBodyHost.firstChild);
      }

      // Compute normalized list & counts
      var normalized = [];
      var locCounts = Object.create(null);
      locCounts.All = 0;
      for (var li = 0; li < CANONICAL_LOCATIONS.length; li++) {
        locCounts[CANONICAL_LOCATIONS[li]] = 0;
      }

      for (var i = 0; i < availableSpeakers.length; i++) {
        var raw = availableSpeakers[i];
        var cid = normalizeCharId(raw.charId);
        if (!cid || HIDDEN_TECHNICAL_IDS[cid]) continue;
        var loc = normalizeLocation(raw);
        var cat = normalizeCategory(raw);
        locCounts.All += 1;
        locCounts[loc] = (locCounts[loc] || 0) + 1;
        normalized.push({
          charId: cid,
          displayName: raw.displayName || raw.charId,
          bustId: raw.bustId || "",
          primaryLocation: loc,
          category: cat,
          detected: Boolean(raw.detected),
        });
      }

      // Top row: mode switch + search
      var ctrlBar = doc.createElement("div");
      ctrlBar.style.display = "flex";
      ctrlBar.style.flexWrap = "wrap";
      ctrlBar.style.alignItems = "center";
      ctrlBar.style.gap = "8px";
      ctrlBar.style.marginBottom = "10px";

      var modePrimaryBtn = doc.createElement("button");
      modePrimaryBtn.type = "button";
      modePrimaryBtn.className = pickerMode === "primary" ? "titsai-tab-pill active" : "titsai-tab-pill";
      modePrimaryBtn.setAttribute("data-tits-ai-mod", "true");
      modePrimaryBtn.setAttribute("data-tits-picker-mode", "primary");
      modePrimaryBtn.textContent = "Primary Speaker";
      modePrimaryBtn.addEventListener("click", function () {
        pickerMode = "primary";
        renderCharacterPickerContents();
      });

      var modeGroupBtn = doc.createElement("button");
      modeGroupBtn.type = "button";
      modeGroupBtn.className = pickerMode === "group" ? "titsai-tab-pill active" : "titsai-tab-pill";
      modeGroupBtn.setAttribute("data-tits-ai-mod", "true");
      modeGroupBtn.setAttribute("data-tits-picker-mode", "group");
      modeGroupBtn.textContent = "Group Invite (" + getParticipants().length + ")";
      modeGroupBtn.addEventListener("click", function () {
        pickerMode = "group";
        renderCharacterPickerContents();
      });

      var searchInput = doc.createElement("input");
      searchInput.type = "text";
      searchInput.placeholder = "Search character name, ID, location, or tag...";
      searchInput.value = pickerSearch;
      searchInput.setAttribute("data-tits-ai-mod", "true");
      searchInput.setAttribute("data-tits-picker-search", "true");
      searchInput.style.flex = "1";
      searchInput.style.minWidth = "220px";
      searchInput.addEventListener("input", function () {
        pickerSearch = searchInput.value || "";
        renderCharacterPickerContents();
      });

      ctrlBar.appendChild(modePrimaryBtn);
      ctrlBar.appendChild(modeGroupBtn);
      ctrlBar.appendChild(searchInput);
      pickerBodyHost.appendChild(ctrlBar);

      // Location Tabs (1st-level grouping)
      var locBar = doc.createElement("div");
      locBar.setAttribute("data-tits-picker-locations", "true");
      locBar.style.display = "flex";
      locBar.style.flexWrap = "wrap";
      locBar.style.gap = "5px";
      locBar.style.marginBottom = "8px";
      locBar.style.paddingBottom = "8px";
      locBar.style.borderBottom = "1px solid #3D5174";

      var locTabNames = ["All"].concat(CANONICAL_LOCATIONS);
      for (var lt = 0; lt < locTabNames.length; lt++) {
        (function (locName) {
          var cnt = locCounts[locName] || 0;
          if (locName !== "All" && cnt === 0) return;
          var btn = doc.createElement("button");
          btn.type = "button";
          btn.className = pickerLocation === locName ? "titsai-tab-pill active" : "titsai-tab-pill";
          btn.setAttribute("data-tits-ai-mod", "true");
          btn.setAttribute("data-tits-picker-location", locName);
          btn.style.fontSize = "11px";
          btn.style.padding = "4px 9px";
          btn.textContent = locName + " (" + cnt + ")";
          btn.addEventListener("click", function () {
            pickerLocation = locName;
            renderCharacterPickerContents();
          });
          locBar.appendChild(btn);
        })(locTabNames[lt]);
      }
      pickerBodyHost.appendChild(locBar);

      // Category Filter Pills (2nd-level tag filter)
      var catBar = doc.createElement("div");
      catBar.setAttribute("data-tits-picker-categories", "true");
      catBar.style.display = "flex";
      catBar.style.flexWrap = "wrap";
      catBar.style.gap = "5px";
      catBar.style.marginBottom = "12px";

      var catFilteredByLoc = normalized.filter(function (sp) {
        return pickerLocation === "All" || sp.primaryLocation === pickerLocation;
      });
      var catCounts = Object.create(null);
      catCounts.All = catFilteredByLoc.length;
      for (var ci = 0; ci < catFilteredByLoc.length; ci++) {
        var cName = catFilteredByLoc[ci].category;
        catCounts[cName] = (catCounts[cName] || 0) + 1;
      }

      var catNames = ["All"].concat(CANONICAL_CATEGORIES);
      for (var ct = 0; ct < catNames.length; ct++) {
        (function (catName) {
          var cnt = catCounts[catName] || 0;
          var btn = doc.createElement("button");
          btn.type = "button";
          btn.className = pickerCategory === catName ? "titsai-tab-pill active" : "titsai-tab-pill";
          btn.setAttribute("data-tits-ai-mod", "true");
          btn.setAttribute("data-tits-picker-category", catName);
          btn.style.fontSize = "11px";
          btn.style.padding = "3px 9px";
          btn.textContent = catName + " (" + cnt + ")";
          btn.addEventListener("click", function () {
            pickerCategory = catName;
            renderCharacterPickerContents();
          });
          catBar.appendChild(btn);
        })(catNames[ct]);
      }
      pickerBodyHost.appendChild(catBar);

      // Filter by location, category, and search query
      var qLower = String(pickerSearch || "").trim().toLowerCase();
      var visibleList = catFilteredByLoc.filter(function (sp) {
        if (pickerCategory !== "All" && sp.category !== pickerCategory) return false;
        if (!qLower) return true;
        var hay = (
          sp.displayName +
          " " +
          sp.charId +
          " " +
          sp.primaryLocation +
          " " +
          sp.category
        ).toLowerCase();
        return hay.indexOf(qLower) !== -1;
      });

      // Scroll area grouped by Category in canonical order
      var scrollArea = doc.createElement("div");
      scrollArea.setAttribute("data-tits-picker-results", "true");
      scrollArea.style.flex = "1";
      scrollArea.style.overflowY = "auto";
      scrollArea.style.minHeight = "0";
      scrollArea.style.paddingRight = "4px";
      scrollArea.style.display = "flex";
      scrollArea.style.flexDirection = "column";
      scrollArea.style.gap = "14px";

      if (visibleList.length === 0) {
        var emptyEl = doc.createElement("div");
        emptyEl.style.color = "#9ab0d1";
        emptyEl.style.fontStyle = "italic";
        emptyEl.style.padding = "20px";
        emptyEl.style.textAlign = "center";
        emptyEl.textContent = "No characters match the current filters.";
        scrollArea.appendChild(emptyEl);
        pickerBodyHost.appendChild(scrollArea);
        return;
      }

      var grouped = Object.create(null);
      for (var vi = 0; vi < visibleList.length; vi++) {
        var item = visibleList[vi];
        if (!grouped[item.category]) grouped[item.category] = [];
        grouped[item.category].push(item);
      }

      var normPrimary = normalizeCharId(primaryCharId);

      for (var g = 0; g < CANONICAL_CATEGORIES.length; g++) {
        var groupCat = CANONICAL_CATEGORIES[g];
        var members = grouped[groupCat];
        if (!members || members.length === 0) continue;

        members.sort(function (a, b) {
          if (a.detected !== b.detected) return a.detected ? -1 : 1;
          return String(a.displayName).localeCompare(String(b.displayName));
        });

        var sec = doc.createElement("div");
        sec.setAttribute("data-tits-picker-section", groupCat);

        var secHdr = doc.createElement("div");
        secHdr.style.display = "flex";
        secHdr.style.alignItems = "center";
        secHdr.style.gap = "8px";
        secHdr.style.marginBottom = "8px";
        secHdr.style.paddingBottom = "4px";
        secHdr.style.borderBottom = "1px solid rgba(61, 81, 116, 0.7)";

        var secBadge = doc.createElement("span");
        secBadge.className = categoryBadgeClass(groupCat);
        secBadge.textContent = groupCat;

        var secCnt = doc.createElement("span");
        secCnt.style.fontSize = "12px";
        secCnt.style.color = "#9ab0d1";
        secCnt.textContent = members.length + " character(s)";

        secHdr.appendChild(secBadge);
        secHdr.appendChild(secCnt);
        sec.appendChild(secHdr);

        var grid = doc.createElement("div");
        grid.className = "titsai-picker-grid";

        for (var m = 0; m < members.length; m++) {
          (function (sp) {
            var isPrimary = sp.charId === normPrimary;
            var isExtra = extraParticipants.indexOf(sp.charId) !== -1;

            var card = doc.createElement("button");
            card.type = "button";
            card.className =
              "titsai-picker-card" + (isPrimary || isExtra ? " active" : "");
            card.setAttribute("data-tits-ai-mod", "true");
            card.setAttribute("data-tits-picker-char", sp.charId);
            if (pickerMode === "group") {
              card.setAttribute("data-tits-group-char", sp.charId);
            }

            var topLine = doc.createElement("div");
            topLine.style.display = "flex";
            topLine.style.alignItems = "center";
            topLine.style.justifyContent = "space-between";
            topLine.style.gap = "6px";

            var nameSpan = doc.createElement("strong");
            nameSpan.style.fontSize = "13px";
            nameSpan.textContent =
              (pickerMode === "group" ? (isPrimary ? "★ " : isExtra ? "☑ " : "☐ ") : "") +
              sp.displayName;
            topLine.appendChild(nameSpan);

            if (sp.detected) {
              var detBadge = doc.createElement("span");
              detBadge.className = "titsai-badge titsai-badge-purple";
              detBadge.textContent = "Scene";
              topLine.appendChild(detBadge);
            } else if (isPrimary) {
              var priBadge = doc.createElement("span");
              priBadge.className = "titsai-badge titsai-badge-purple";
              priBadge.textContent = "Active";
              topLine.appendChild(priBadge);
            }

            var metaLine = doc.createElement("div");
            metaLine.style.display = "flex";
            metaLine.style.flexWrap = "wrap";
            metaLine.style.gap = "4px";
            metaLine.style.fontSize = "11px";
            metaLine.style.color = "#9ab0d1";

            var locTag = doc.createElement("span");
            locTag.className = "titsai-badge";
            locTag.textContent = sp.primaryLocation;
            metaLine.appendChild(locTag);

            var idTag = doc.createElement("span");
            idTag.textContent = sp.charId;
            metaLine.appendChild(idTag);

            card.appendChild(topLine);
            card.appendChild(metaLine);

            card.addEventListener("click", function () {
              if (pickerMode === "group") {
                if (sp.charId === normPrimary) return;
                if (extraParticipants.indexOf(sp.charId) === -1) {
                  extraParticipants.push(sp.charId);
                } else {
                  extraParticipants = extraParticipants.filter(function (x) {
                    return x !== sp.charId;
                  });
                }
                updateParticipantsSummary();
                if (typeof cfg.onParticipantsChange === "function") {
                  cfg.onParticipantsChange(getParticipants(), primaryCharId);
                }
                renderCharacterPickerContents();
              } else {
                primaryCharId = sp.charId;
                extraParticipants = extraParticipants.filter(function (x) {
                  return x !== primaryCharId;
                });
                if (speakerSelectEl) speakerSelectEl.value = primaryCharId;
                updateParticipantsSummary();
                closeCharacterPicker();
                if (typeof cfg.onSpeakerChange === "function") {
                  cfg.onSpeakerChange(primaryCharId, getParticipants());
                }
              }
            });

            grid.appendChild(card);
          })(members[m]);
        }

        sec.appendChild(grid);
        scrollArea.appendChild(sec);
      }

      pickerBodyHost.appendChild(scrollArea);
    }

    function openCharacterPicker(mode) {
      if (!doc) return null;
      closeCharacterPicker();
      pickerMode = mode === "group" ? "group" : "primary";

      var backdrop = doc.createElement("div");
      backdrop.className = "titsai-fullscreen-backdrop";
      backdrop.setAttribute("data-tits-ai-mod", "true");
      backdrop.setAttribute("data-tits-modal", "character-picker");
      backdrop.style.zIndex = "9720";
      backdrop.addEventListener("click", function (ev) {
        if (ev && ev.target === backdrop) {
          closeCharacterPicker();
        }
      });

      var winEl = doc.createElement("div");
      winEl.className = "titsai-fullscreen-window";
      winEl.setAttribute("data-tits-ai-mod", "true");
      winEl.style.width = "min(1120px, 95vw)";
      winEl.style.height = "min(780px, 90vh)";

      var hdr = doc.createElement("div");
      hdr.className = "titsai-panel-hdr";
      var title = doc.createElement("span");
      title.textContent = "👥 Character Picker — By Location & Category";
      var closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "titsai-btn-secondary";
      closeBtn.setAttribute("data-tits-ai-mod", "true");
      closeBtn.textContent = "✕ Close";
      closeBtn.addEventListener("click", closeCharacterPicker);
      hdr.appendChild(title);
      hdr.appendChild(closeBtn);

      pickerBodyHost = doc.createElement("div");
      pickerBodyHost.style.padding = "12px 14px";
      pickerBodyHost.style.display = "flex";
      pickerBodyHost.style.flexDirection = "column";
      pickerBodyHost.style.flex = "1";
      pickerBodyHost.style.minHeight = "0";

      var footer = doc.createElement("div");
      footer.style.display = "flex";
      footer.style.justifyContent = "flex-end";
      footer.style.gap = "8px";
      footer.style.padding = "10px 14px";
      footer.style.background = "#232c3d";
      footer.style.borderTop = "1px solid #3D5174";

      var doneBtn = doc.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "titsai-btn-primary";
      doneBtn.setAttribute("data-tits-ai-mod", "true");
      doneBtn.setAttribute("data-tits-picker-done", "true");
      doneBtn.textContent = "Done";
      doneBtn.addEventListener("click", closeCharacterPicker);
      footer.appendChild(doneBtn);

      winEl.appendChild(hdr);
      winEl.appendChild(pickerBodyHost);
      winEl.appendChild(footer);
      backdrop.appendChild(winEl);

      installIsolation(backdrop);
      var host = getHost();
      if (host && typeof host.appendChild === "function") {
        host.appendChild(backdrop);
      }
      pickerModalBackdropEl = backdrop;
      renderCharacterPickerContents();
      return backdrop;
    }

    function setGenerating(flag) {
      generating = Boolean(flag);
      if (sendBtnEl) {
        sendBtnEl.disabled = generating;
        sendBtnEl.style.display = generating ? "none" : "inline-block";
      }
      if (cancelBtnEl) {
        cancelBtnEl.style.display = generating ? "inline-block" : "none";
      }
      if (npcFirstBtnEl) npcFirstBtnEl.disabled = generating;
      if (statusEl) {
        statusEl.textContent = generating ? "Generating reply..." : "";
      }
    }

    function closeFinishModal() {
      if (
        finishModalBackdropEl &&
        finishModalBackdropEl.parentNode &&
        typeof finishModalBackdropEl.parentNode.removeChild === "function"
      ) {
        finishModalBackdropEl.parentNode.removeChild(finishModalBackdropEl);
      }
      finishModalBackdropEl = null;
    }

    function openFinishWarningModal() {
      if (!doc) return null;
      closeFinishModal();

      var backdrop = doc.createElement("div");
      backdrop.className = "titsai-modal-backdrop";
      backdrop.setAttribute("data-tits-ai-mod", "true");
      backdrop.setAttribute("data-tits-modal", "finish-warning");

      var modal = doc.createElement("div");
      modal.className = "titsai-modal";
      modal.setAttribute("data-tits-ai-mod", "true");
      modal.style.width = "min(460px, 95vw)";

      var hdr = doc.createElement("div");
      hdr.className = "titsai-panel-hdr";
      hdr.style.color = "#ffd17a";
      hdr.textContent = "⚠ Finish AI Scene Warning";

      var body = doc.createElement("div");
      body.style.padding = "14px";
      body.style.fontSize = "13px";
      body.style.lineHeight = "1.45";

      var warnP = doc.createElement("p");
      warnP.style.margin = "0 0 10px 0";
      warnP.style.color = "#ffe2a8";
      warnP.textContent =
        "WARNING: Do NOT use Finish during post-combat scenes or mid-scenario events — calling mainGameMenu() can skip key items, rewards, or story flags. Use Return instead for those scenes. Use Finish only to end casual interactions.";

      var minsRow = doc.createElement("div");
      minsRow.style.display = "flex";
      minsRow.style.alignItems = "center";
      minsRow.style.gap = "8px";
      minsRow.style.marginBottom = "8px";

      var minsLbl = doc.createElement("label");
      minsLbl.textContent = "Advance In-Game Time (minutes):";
      var minsInput = doc.createElement("input");
      minsInput.type = "number";
      minsInput.min = "0";
      minsInput.step = "5";
      minsInput.value = "30";
      minsInput.setAttribute("data-tits-ai-mod", "true");
      minsInput.setAttribute("data-tits-finish-minutes", "true");
      minsInput.style.width = "84px";
      minsRow.appendChild(minsLbl);
      minsRow.appendChild(minsInput);

      var hypaNote = doc.createElement("p");
      hypaNote.style.margin = "0";
      hypaNote.style.color = "#a9bbd6";
      hypaNote.style.fontSize = "12px";
      hypaNote.textContent =
        "Finishing will automatically run HypaMemory v3 summarization for active participants.";

      body.appendChild(warnP);
      body.appendChild(minsRow);
      body.appendChild(hypaNote);

      var footer = doc.createElement("div");
      footer.style.display = "flex";
      footer.style.justifyContent = "flex-end";
      footer.style.gap = "8px";
      footer.style.padding = "10px 14px";
      footer.style.borderTop = "1px solid #3D5174";
      footer.style.background = "#232c3d";

      var cancelBtn = doc.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "titsai-btn-secondary";
      cancelBtn.setAttribute("data-tits-ai-mod", "true");
      cancelBtn.setAttribute("data-tits-finish-action", "cancel");
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", function () {
        closeFinishModal();
      });

      var confirmBtn = doc.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "titsai-btn-danger";
      confirmBtn.setAttribute("data-tits-ai-mod", "true");
      confirmBtn.setAttribute("data-tits-finish-action", "confirm");
      confirmBtn.textContent = "Finish Anyway";
      confirmBtn.addEventListener("click", function () {
        var mins = parseInt(minsInput.value, 10);
        if (!Number.isFinite(mins) || mins < 0) mins = 30;
        closeFinishModal();
        if (typeof cfg.onFinishConfirmed === "function") {
          cfg.onFinishConfirmed(mins, getParticipants());
        }
      });

      footer.appendChild(cancelBtn);
      footer.appendChild(confirmBtn);
      modal.appendChild(hdr);
      modal.appendChild(body);
      modal.appendChild(footer);
      backdrop.appendChild(modal);

      installIsolation(backdrop);

      var host = getHost();
      if (host && typeof host.appendChild === "function") {
        host.appendChild(backdrop);
      }
      finishModalBackdropEl = backdrop;
      return backdrop;
    }

    function closeEditTurnModal() {
      if (
        editModalBackdropEl &&
        editModalBackdropEl.parentNode &&
        typeof editModalBackdropEl.parentNode.removeChild === "function"
      ) {
        editModalBackdropEl.parentNode.removeChild(editModalBackdropEl);
      }
      editModalBackdropEl = null;
    }

    function openEditTurnModal(turnId, initialContent, onSave) {
      if (!doc) return null;
      closeEditTurnModal();

      var backdrop = doc.createElement("div");
      backdrop.className = "titsai-modal-backdrop";
      backdrop.setAttribute("data-tits-ai-mod", "true");
      backdrop.setAttribute("data-tits-modal", "edit-turn");

      var modal = doc.createElement("div");
      modal.className = "titsai-modal";
      modal.setAttribute("data-tits-ai-mod", "true");
      modal.style.width = "min(560px, 95vw)";

      var hdr = doc.createElement("div");
      hdr.className = "titsai-panel-hdr";
      hdr.textContent = "Edit Turn (" + turnId + ")";

      var body = doc.createElement("div");
      body.style.padding = "12px";

      var area = doc.createElement("textarea");
      area.setAttribute("data-tits-ai-mod", "true");
      area.setAttribute("data-tits-edit-textarea", "true");
      area.rows = 8;
      area.style.width = "100%";
      area.style.resize = "vertical";
      area.value = String(initialContent || "");
      body.appendChild(area);

      var footer = doc.createElement("div");
      footer.style.display = "flex";
      footer.style.justifyContent = "flex-end";
      footer.style.gap = "8px";
      footer.style.padding = "10px 14px";
      footer.style.borderTop = "1px solid #3D5174";
      footer.style.background = "#232c3d";

      var cancelBtn = doc.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "titsai-btn-secondary";
      cancelBtn.setAttribute("data-tits-ai-mod", "true");
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", closeEditTurnModal);

      var saveBtn = doc.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "titsai-btn-primary";
      saveBtn.setAttribute("data-tits-ai-mod", "true");
      saveBtn.setAttribute("data-tits-edit-save", "true");
      saveBtn.textContent = "Save Turn";
      saveBtn.addEventListener("click", function () {
        var nextText = area.value;
        closeEditTurnModal();
        if (typeof onSave === "function") {
          onSave(nextText);
        }
      });

      footer.appendChild(cancelBtn);
      footer.appendChild(saveBtn);
      modal.appendChild(hdr);
      modal.appendChild(body);
      modal.appendChild(footer);
      backdrop.appendChild(modal);

      installIsolation(backdrop);

      var host = getHost();
      if (host && typeof host.appendChild === "function") {
        host.appendChild(backdrop);
      }
      editModalBackdropEl = backdrop;
      return backdrop;
    }

    function buildDom() {
      if (!doc || rootEl) return rootEl;
      if (HudToolbar && typeof HudToolbar.ensureBaseStyles === "function") {
        HudToolbar.ensureBaseStyles(doc);
      }

      rootEl = doc.createElement("div");
      rootEl.setAttribute("data-tits-ai-mod", "true");
      rootEl.setAttribute("data-tits-ai-role", "chat-bar");
      rootEl.style.position = "fixed";
      rootEl.style.left = "50%";
      rootEl.style.bottom = "12px";
      rootEl.style.transform = "translateX(-50%)";
      rootEl.style.width = "min(920px, calc(100vw - 24px))";
      rootEl.style.zIndex = "9550";
      rootEl.style.background = "rgba(44, 54, 73, 0.97)";
      rootEl.style.border = "1px solid #3D5174";
      rootEl.style.borderTop = "2px solid #8D31B0";
      rootEl.style.borderRadius = "10px";
      rootEl.style.boxShadow = "0 10px 30px rgba(0,0,0,0.6)";
      rootEl.style.padding = "8px 10px";
      rootEl.style.display = "none";

      // Top row controls
      var topRow = doc.createElement("div");
      topRow.style.display = "flex";
      topRow.style.flexWrap = "wrap";
      topRow.style.alignItems = "center";
      topRow.style.gap = "6px";
      topRow.style.marginBottom = "6px";
      topRow.style.position = "relative";

      var spLbl = doc.createElement("span");
      spLbl.style.fontSize = "12px";
      spLbl.style.color = "#b7c7e0";
      spLbl.textContent = "Speaker:";

      speakerSelectEl = doc.createElement("select");
      speakerSelectEl.setAttribute("data-tits-ai-mod", "true");
      speakerSelectEl.setAttribute("data-tits-chat-ctrl", "speaker");
      speakerSelectEl.style.maxWidth = "180px";
      speakerSelectEl.addEventListener("change", function () {
        primaryCharId = normalizeCharId(speakerSelectEl.value);
        extraParticipants = extraParticipants.filter(function (x) {
          return x !== primaryCharId;
        });
        updateParticipantsSummary();
        if (typeof cfg.onSpeakerChange === "function") {
          cfg.onSpeakerChange(primaryCharId, getParticipants());
        }
      });

      browseBtnEl = doc.createElement("button");
      browseBtnEl.type = "button";
      browseBtnEl.className = "titsai-btn-primary";
      browseBtnEl.setAttribute("data-tits-ai-mod", "true");
      browseBtnEl.setAttribute("data-tits-chat-ctrl", "browse-speakers");
      browseBtnEl.textContent = "👥 Browse";
      browseBtnEl.addEventListener("click", function () {
        openCharacterPicker("primary");
      });

      groupBtnEl = doc.createElement("button");
      groupBtnEl.type = "button";
      groupBtnEl.className = "titsai-btn-secondary";
      groupBtnEl.setAttribute("data-tits-ai-mod", "true");
      groupBtnEl.setAttribute("data-tits-chat-ctrl", "group");
      groupBtnEl.textContent = "Group +";
      groupBtnEl.addEventListener("click", function () {
        openCharacterPicker("group");
      });

      npcFirstBtnEl = doc.createElement("button");
      npcFirstBtnEl.type = "button";
      npcFirstBtnEl.className = "titsai-btn-secondary";
      npcFirstBtnEl.setAttribute("data-tits-ai-mod", "true");
      npcFirstBtnEl.setAttribute("data-tits-chat-ctrl", "npc-first");
      npcFirstBtnEl.textContent = "NPC First";
      npcFirstBtnEl.addEventListener("click", function () {
        if (typeof cfg.onNpcFirst === "function") {
          cfg.onNpcFirst(getParticipants());
        }
      });

      inspectorBtnEl = doc.createElement("button");
      inspectorBtnEl.type = "button";
      inspectorBtnEl.className = "titsai-btn-secondary";
      inspectorBtnEl.setAttribute("data-tits-ai-mod", "true");
      inspectorBtnEl.setAttribute("data-tits-chat-ctrl", "inspector");
      inspectorBtnEl.textContent = "🔍 Inspector";
      inspectorBtnEl.addEventListener("click", function () {
        if (typeof cfg.onOpenInspector === "function") {
          cfg.onOpenInspector(textareaEl ? textareaEl.value : "", getParticipants());
        }
      });

      returnBtnEl = doc.createElement("button");
      returnBtnEl.type = "button";
      returnBtnEl.className = "titsai-btn-secondary";
      returnBtnEl.setAttribute("data-tits-ai-mod", "true");
      returnBtnEl.setAttribute("data-tits-chat-ctrl", "return");
      returnBtnEl.textContent = "Return";
      returnBtnEl.addEventListener("click", function () {
        if (typeof cfg.onReturn === "function") {
          cfg.onReturn(getParticipants());
        }
      });

      finishBtnEl = doc.createElement("button");
      finishBtnEl.type = "button";
      finishBtnEl.className = "titsai-btn-danger";
      finishBtnEl.setAttribute("data-tits-ai-mod", "true");
      finishBtnEl.setAttribute("data-tits-chat-ctrl", "finish");
      finishBtnEl.textContent = "Finish ⚠";
      finishBtnEl.addEventListener("click", function () {
        openFinishWarningModal();
      });

      participantsSummaryEl = doc.createElement("span");
      participantsSummaryEl.className = "titsai-badge titsai-badge-purple";
      participantsSummaryEl.style.display = "none";

      statusEl = doc.createElement("span");
      statusEl.style.marginLeft = "auto";
      statusEl.style.fontSize = "11px";
      statusEl.style.color = "#b7c7e0";

      topRow.appendChild(spLbl);
      topRow.appendChild(speakerSelectEl);
      topRow.appendChild(browseBtnEl);
      topRow.appendChild(groupBtnEl);
      topRow.appendChild(npcFirstBtnEl);
      topRow.appendChild(inspectorBtnEl);
      topRow.appendChild(returnBtnEl);
      topRow.appendChild(finishBtnEl);
      topRow.appendChild(participantsSummaryEl);
      topRow.appendChild(statusEl);

      // Bottom input row
      var bottomRow = doc.createElement("div");
      bottomRow.style.display = "flex";
      bottomRow.style.alignItems = "flex-end";
      bottomRow.style.gap = "6px";

      textareaEl = doc.createElement("textarea");
      textareaEl.setAttribute("data-tits-ai-mod", "true");
      textareaEl.setAttribute("data-tits-chat-ctrl", "input");
      textareaEl.rows = 2;
      textareaEl.placeholder = "Type dialogue or action... (Enter to Send, Shift+Enter for newline)";
      textareaEl.style.flex = "1";
      textareaEl.style.resize = "vertical";
      textareaEl.style.minHeight = "44px";
      textareaEl.addEventListener("keydown", function (ev) {
        if (!ev) return;
        if (ev.key === "Enter" && !ev.shiftKey) {
          if (typeof ev.preventDefault === "function") ev.preventDefault();
          triggerSend();
        }
      });

      sendBtnEl = doc.createElement("button");
      sendBtnEl.type = "button";
      sendBtnEl.className = "titsai-btn-primary";
      sendBtnEl.setAttribute("data-tits-ai-mod", "true");
      sendBtnEl.setAttribute("data-tits-chat-ctrl", "send");
      sendBtnEl.textContent = "Send";
      sendBtnEl.addEventListener("click", triggerSend);

      cancelBtnEl = doc.createElement("button");
      cancelBtnEl.type = "button";
      cancelBtnEl.className = "titsai-btn-danger";
      cancelBtnEl.setAttribute("data-tits-ai-mod", "true");
      cancelBtnEl.setAttribute("data-tits-chat-ctrl", "cancel");
      cancelBtnEl.textContent = "Cancel";
      cancelBtnEl.style.display = "none";
      cancelBtnEl.addEventListener("click", function () {
        if (typeof cfg.onCancel === "function") {
          cfg.onCancel();
        }
        setGenerating(false);
      });

      closeBtnEl = doc.createElement("button");
      closeBtnEl.type = "button";
      closeBtnEl.className = "titsai-btn-secondary";
      closeBtnEl.setAttribute("data-tits-ai-mod", "true");
      closeBtnEl.setAttribute("data-tits-chat-ctrl", "close");
      closeBtnEl.textContent = "✕";
      closeBtnEl.addEventListener("click", function () {
        hide();
        if (typeof cfg.onClose === "function") {
          cfg.onClose();
        }
      });

      bottomRow.appendChild(textareaEl);
      bottomRow.appendChild(sendBtnEl);
      bottomRow.appendChild(cancelBtnEl);
      bottomRow.appendChild(closeBtnEl);

      rootEl.appendChild(topRow);
      rootEl.appendChild(bottomRow);

      removeIsolation = installIsolation(rootEl);

      var host = getHost();
      if (host && typeof host.appendChild === "function") {
        host.appendChild(rootEl);
      }

      renderSpeakerOptions();
      return rootEl;
    }

    function triggerSend() {
      if (generating) return;
      var text = textareaEl ? String(textareaEl.value || "") : "";
      if (!text.trim()) return;
      if (textareaEl) textareaEl.value = "";
      if (typeof cfg.onSend === "function") {
        cfg.onSend(text, getParticipants());
      }
    }

    function setSpeakers(speakersList, selectedCharId) {
      availableSpeakers = Array.isArray(speakersList) ? speakersList.slice() : [];
      if (selectedCharId !== undefined && selectedCharId !== null) {
        primaryCharId = normalizeCharId(selectedCharId);
      } else if (!primaryCharId && availableSpeakers.length > 0) {
        primaryCharId = normalizeCharId(availableSpeakers[0].charId);
      }
      renderSpeakerOptions();
    }

    function setParticipants(list) {
      var arr = Array.isArray(list) ? list.map(normalizeCharId).filter(Boolean) : [];
      if (arr.length > 0) {
        primaryCharId = arr[0];
        extraParticipants = arr.slice(1);
      }
      renderSpeakerOptions();
    }

    function show() {
      if (!rootEl) buildDom();
      visible = true;
      if (rootEl && rootEl.style) rootEl.style.display = "block";
    }

    function hide() {
      visible = false;
      closeCharacterPicker();
      closeFinishModal();
      closeEditTurnModal();
      if (rootEl && rootEl.style) rootEl.style.display = "none";
    }

    function destroy() {
      closeCharacterPicker();
      closeFinishModal();
      closeEditTurnModal();
      if (removeIsolation) {
        removeIsolation();
        removeIsolation = null;
      }
      if (rootEl && rootEl.parentNode && typeof rootEl.parentNode.removeChild === "function") {
        rootEl.parentNode.removeChild(rootEl);
      }
      rootEl = null;
      visible = false;
    }

    return {
      mount: buildDom,
      show: show,
      hide: hide,
      isVisible: function () {
        return visible;
      },
      setSpeakers: setSpeakers,
      setParticipants: setParticipants,
      getParticipants: getParticipants,
      getPrimaryCharId: function () {
        return primaryCharId;
      },
      setGenerating: setGenerating,
      openCharacterPicker: openCharacterPicker,
      closeCharacterPicker: closeCharacterPicker,
      isPickerOpen: function () {
        return Boolean(pickerModalBackdropEl);
      },
      openFinishWarningModal: openFinishWarningModal,
      closeFinishModal: closeFinishModal,
      openEditTurnModal: openEditTurnModal,
      closeEditTurnModal: closeEditTurnModal,
      setInputValue: function (v) {
        if (textareaEl) textareaEl.value = String(v || "");
      },
      destroy: destroy,
      getRootElement: function () {
        return rootEl;
      },
    };
  }

  return {
    CANONICAL_LOCATIONS: CANONICAL_LOCATIONS,
    CANONICAL_CATEGORIES: CANONICAL_CATEGORIES,
    createChatBar: createChatBar,
  };
});
