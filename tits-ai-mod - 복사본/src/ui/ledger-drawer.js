(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("../adapter/state-reader.js"),
      require("./hud-toolbar.js")
    );
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.LedgerDrawer = factory(
      root.TiTSAI.StateReader,
      root.TiTSAI.HudToolbar
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (StateReader, HudToolbar) {
  "use strict";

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

  function formatRemainingTime(effect, nowTs) {
    if (!effect || effect.expiresAt === null || effect.expiresAt === undefined) {
      return "Conditional / Permanent";
    }
    var rem = Math.max(0, Math.round(Number(effect.expiresAt) - Number(nowTs || 0)));
    var hrs = Math.floor(rem / 60);
    var mins = rem % 60;
    if (hrs > 0) return hrs + "h " + mins + "m remaining";
    return mins + "m remaining";
  }

  function getRemainingRatio(effect, nowTs) {
    if (
      !effect ||
      effect.expiresAt === null ||
      effect.expiresAt === undefined ||
      !effect.durationMinutes ||
      effect.durationMinutes <= 0
    ) {
      return null;
    }
    var rem = Math.max(0, Number(effect.expiresAt) - Number(nowTs || 0));
    return Math.max(0, Math.min(1, rem / Number(effect.durationMinutes)));
  }

  function createLedgerDrawer(opts) {
    var cfg = opts && typeof opts === "object" ? opts : {};
    var doc = getDoc(cfg.document);

    var rootEl = null;
    var tabsHostEl = null;
    var bodyEl = null;
    var removeIsolation = null;
    var visible = false;
    var activeTab = "items"; // "items" | "traits" | "effects" | "quests"
    var showAddForm = false;
    var editingEntry = null; // { tab, id }

    // Section UI states
    var itemCategoryFilter = "all";
    var itemSearch = "";
    var selectedItemId = null;
    var questStatusFilter = "all";
    var selectedQuestId = null;

    function getHost() {
      return cfg.hostElement || (doc && (doc.body || doc.documentElement)) || null;
    }

    function getLedger() {
      return cfg.worldLedger || null;
    }

    function getNowTimestamp() {
      if (typeof cfg.getNowTimestamp === "function") return cfg.getNowTimestamp();
      if (StateReader && typeof StateReader.readTimeInfo === "function") {
        var w = cfg.win || (typeof window !== "undefined" ? window : globalThis);
        return StateReader.readTimeInfo(w).timestamp;
      }
      return 0;
    }

    function renderAddOrEditForm(ledger, existing) {
      var form = doc.createElement("div");
      form.setAttribute("data-tits-ledger-form", "true");
      form.style.padding = "12px";
      form.style.marginBottom = "12px";
      form.style.background = "#1f2839";
      form.style.border = "1px solid #8D31B0";
      form.style.borderRadius = "8px";
      form.style.display = "flex";
      form.style.flexDirection = "column";
      form.style.gap = "8px";

      var heading = doc.createElement("div");
      heading.style.fontWeight = "700";
      heading.style.fontSize = "13px";
      heading.textContent = existing ? "GM Edit (" + activeTab + ")" : "+ Add (" + activeTab + ")";
      form.appendChild(heading);

      var nameInput = doc.createElement("input");
      nameInput.type = "text";
      nameInput.placeholder = activeTab === "quests" ? "Quest title..." : "Name...";
      nameInput.setAttribute("data-tits-ai-mod", "true");
      nameInput.setAttribute("data-tits-ledger-field", "name");
      nameInput.value = existing ? existing.title || existing.name || "" : "";
      form.appendChild(nameInput);

      var descInput = doc.createElement("textarea");
      descInput.rows = 3;
      descInput.placeholder = "Description...";
      descInput.setAttribute("data-tits-ai-mod", "true");
      descInput.setAttribute("data-tits-ledger-field", "description");
      descInput.value = existing ? existing.description || "" : "";
      form.appendChild(descInput);

      var visSel = null;
      var visToIn = null;
      var durIn = null;
      var statusSel = null;
      var catIn = null;

      if (activeTab === "items") {
        catIn = doc.createElement("input");
        catIn.type = "text";
        catIn.placeholder = "Category (e.g. equipment, consumable, key, misc)";
        catIn.setAttribute("data-tits-ai-mod", "true");
        catIn.setAttribute("data-tits-ledger-field", "category");
        catIn.value = existing ? existing.category || "misc" : "misc";
        form.appendChild(catIn);
      } else if (activeTab === "traits") {
        visSel = doc.createElement("select");
        visSel.setAttribute("data-tits-ai-mod", "true");
        visSel.setAttribute("data-tits-ledger-field", "visibility");
        ["private", "mark"].forEach(function (v) {
          var o = doc.createElement("option");
          o.value = v;
          o.textContent = v === "mark" ? "mark (visible)" : "private (hidden from NPCs)";
          if (existing && existing.visibility === v) o.selected = true;
          visSel.appendChild(o);
        });
        form.appendChild(visSel);

        visToIn = doc.createElement("input");
        visToIn.type = "text";
        visToIn.placeholder = "visibleTo (all | party | charId1,charId2)";
        visToIn.setAttribute("data-tits-ai-mod", "true");
        visToIn.setAttribute("data-tits-ledger-field", "visibleTo");
        visToIn.value = existing
          ? Array.isArray(existing.visibleTo)
            ? existing.visibleTo.join(",")
            : existing.visibleTo || "all"
          : "all";
        form.appendChild(visToIn);
      } else if (activeTab === "effects") {
        durIn = doc.createElement("input");
        durIn.type = "number";
        durIn.placeholder = "Duration minutes (blank = conditional)";
        durIn.setAttribute("data-tits-ai-mod", "true");
        durIn.setAttribute("data-tits-ledger-field", "durationMinutes");
        if (existing && existing.durationMinutes !== null && existing.durationMinutes !== undefined) {
          durIn.value = String(existing.durationMinutes);
        }
        form.appendChild(durIn);
      } else if (activeTab === "quests") {
        statusSel = doc.createElement("select");
        statusSel.setAttribute("data-tits-ai-mod", "true");
        statusSel.setAttribute("data-tits-ledger-field", "status");
        ["active", "completed", "failed"].forEach(function (st) {
          var o = doc.createElement("option");
          o.value = st;
          o.textContent = st;
          if (existing && existing.status === st) o.selected = true;
          statusSel.appendChild(o);
        });
        form.appendChild(statusSel);
      }

      var btnRow = doc.createElement("div");
      btnRow.style.display = "flex";
      btnRow.style.gap = "8px";

      var saveBtn = doc.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "titsai-btn-primary";
      saveBtn.setAttribute("data-tits-ai-mod", "true");
      saveBtn.setAttribute("data-tits-ledger-save", "true");
      saveBtn.textContent = existing ? "Save Changes" : "Add Entry";
      saveBtn.addEventListener("click", function () {
        var nm = String(nameInput.value || "").trim();
        if (!nm) return;
        var nowTs = getNowTimestamp();

        if (activeTab === "items") {
          var created = ledger.upsertItem(
            {
              id: existing ? existing.id : undefined,
              name: nm,
              description: descInput.value || "",
              category: (catIn && catIn.value) || "misc",
            },
            nowTs
          );
          if (created && created.id) selectedItemId = created.id;
        } else if (activeTab === "traits") {
          var rawVt = visToIn ? String(visToIn.value || "all").trim() : "all";
          var parsedVt =
            rawVt === "all" || rawVt === "party"
              ? rawVt
              : rawVt
                  .split(",")
                  .map(function (s) { return s.trim(); })
                  .filter(Boolean);
          ledger.upsertTrait(
            {
              id: existing ? existing.id : undefined,
              name: nm,
              description: descInput.value || "",
              visibility: visSel ? visSel.value : "private",
              visibleTo: parsedVt,
            },
            nowTs
          );
        } else if (activeTab === "effects") {
          var rawDur = durIn ? String(durIn.value || "").trim() : "";
          var durVal = rawDur === "" ? null : Number(rawDur);
          ledger.upsertEffect(
            {
              id: existing ? existing.id : undefined,
              name: nm,
              description: descInput.value || "",
              durationMinutes: durVal !== null && Number.isFinite(durVal) ? durVal : null,
            },
            nowTs
          );
        } else if (activeTab === "quests") {
          var qCreated = ledger.upsertQuest(
            {
              id: existing ? existing.id : undefined,
              title: nm,
              description: descInput.value || "",
              status: statusSel ? statusSel.value : "active",
            },
            nowTs
          );
          if (qCreated && qCreated.id) selectedQuestId = qCreated.id;
        }

        showAddForm = false;
        editingEntry = null;
        render();
      });

      var cancelBtn = doc.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "titsai-btn-secondary";
      cancelBtn.setAttribute("data-tits-ai-mod", "true");
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", function () {
        showAddForm = false;
        editingEntry = null;
        render();
      });

      btnRow.appendChild(saveBtn);
      btnRow.appendChild(cancelBtn);
      form.appendChild(btnRow);
      return form;
    }

    function makeEditDeleteButtons(ledger, tabId, entryId) {
      var actions = doc.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "6px";

      var editBtn = doc.createElement("button");
      editBtn.type = "button";
      editBtn.className = "titsai-btn-secondary";
      editBtn.setAttribute("data-tits-ai-mod", "true");
      editBtn.setAttribute("data-tits-ledger-edit", entryId);
      editBtn.style.fontSize = "11px";
      editBtn.style.padding = "3px 8px";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", function () {
        showAddForm = false;
        editingEntry = { tab: tabId, id: entryId };
        render();
      });

      var delBtn = doc.createElement("button");
      delBtn.type = "button";
      delBtn.className = "titsai-btn-danger";
      delBtn.setAttribute("data-tits-ai-mod", "true");
      delBtn.setAttribute("data-tits-ledger-delete", entryId);
      delBtn.style.fontSize = "11px";
      delBtn.style.padding = "3px 8px";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", function () {
        if (tabId === "items") {
          ledger.removeItem(entryId);
          if (selectedItemId === entryId) selectedItemId = null;
        } else if (tabId === "traits") {
          ledger.removeTrait(entryId);
        } else if (tabId === "effects") {
          ledger.removeEffect(entryId);
        } else if (tabId === "quests") {
          ledger.removeQuest(entryId);
          if (selectedQuestId === entryId) selectedQuestId = null;
        }
        render();
      });

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      return actions;
    }

    // ---- 1. MMORPG Inventory 2-Pane Grid ----

    function renderItemsView(ledger, items) {
      var cats = ["all", "equipment", "consumable", "key", "misc"];
      var filterBar = doc.createElement("div");
      filterBar.style.display = "flex";
      filterBar.style.flexWrap = "wrap";
      filterBar.style.gap = "6px";
      filterBar.style.marginBottom = "10px";

      for (var c = 0; c < cats.length; c++) {
        (function (cat) {
          var b = doc.createElement("button");
          b.type = "button";
          b.className = itemCategoryFilter === cat ? "titsai-tab-pill active" : "titsai-tab-pill";
          b.setAttribute("data-tits-ai-mod", "true");
          b.style.fontSize = "11px";
          b.style.padding = "4px 10px";
          b.textContent = cat.toUpperCase();
          b.addEventListener("click", function () {
            itemCategoryFilter = cat;
            render();
          });
          filterBar.appendChild(b);
        })(cats[c]);
      }

      var searchIn = doc.createElement("input");
      searchIn.type = "text";
      searchIn.placeholder = "Search items...";
      searchIn.value = itemSearch;
      searchIn.setAttribute("data-tits-ai-mod", "true");
      searchIn.style.marginLeft = "auto";
      searchIn.style.minWidth = "200px";
      searchIn.addEventListener("input", function () {
        itemSearch = searchIn.value || "";
        render();
      });
      filterBar.appendChild(searchIn);

      var qLower = itemSearch.trim().toLowerCase();
      var filtered = items.filter(function (it) {
        if (!it) return false;
        var itCat = String(it.category || "misc").toLowerCase();
        if (itemCategoryFilter !== "all" && itCat !== itemCategoryFilter) return false;
        if (!qLower) return true;
        return (String(it.name || "") + " " + String(it.description || "") + " " + itCat)
          .toLowerCase()
          .indexOf(qLower) !== -1;
      });

      if (!selectedItemId && filtered.length > 0) {
        selectedItemId = filtered[0].id;
      }

      var wrap = doc.createElement("div");
      wrap.setAttribute("data-tits-ledger-view", "items");
      wrap.style.display = "flex";
      wrap.style.flexDirection = "column";
      wrap.style.height = "100%";
      wrap.style.minHeight = "0";
      wrap.appendChild(filterBar);

      var split = doc.createElement("div");
      split.className = "titsai-twopane";
      split.style.flex = "1";

      var gridPane = doc.createElement("div");
      gridPane.className = "titsai-pane";

      if (filtered.length === 0) {
        var empty = doc.createElement("div");
        empty.style.color = "#9ab0d1";
        empty.style.fontStyle = "italic";
        empty.textContent = "No items in inventory.";
        gridPane.appendChild(empty);
      } else {
        var grid = doc.createElement("div");
        grid.className = "titsai-item-grid";
        for (var i = 0; i < filtered.length; i++) {
          (function (entry) {
            var card = doc.createElement("button");
            card.type = "button";
            card.className =
              "titsai-item-card" + (entry.id === selectedItemId ? " selected" : "");
            card.setAttribute("data-tits-ai-mod", "true");
            card.setAttribute("data-tits-ledger-entry", entry.id);

            var nm = doc.createElement("strong");
            nm.style.fontSize = "13px";
            nm.textContent = entry.name || entry.id;
            card.appendChild(nm);

            var catB = doc.createElement("span");
            catB.className = "titsai-badge";
            catB.style.alignSelf = "flex-start";
            catB.textContent = entry.category || "misc";
            card.appendChild(catB);

            card.addEventListener("click", function () {
              selectedItemId = entry.id;
              render();
            });
            grid.appendChild(card);
          })(filtered[i]);
        }
        gridPane.appendChild(grid);
      }

      var detailPane = doc.createElement("div");
      detailPane.className = "titsai-pane";
      var sel = null;
      for (var s = 0; s < filtered.length; s++) {
        if (filtered[s].id === selectedItemId) {
          sel = filtered[s];
          break;
        }
      }
      if (!sel) {
        var noSel = doc.createElement("div");
        noSel.style.color = "#9ab0d1";
        noSel.style.fontStyle = "italic";
        noSel.textContent = "Select an item to inspect details.";
        detailPane.appendChild(noSel);
      } else {
        var t = doc.createElement("div");
        t.style.fontSize = "18px";
        t.style.fontWeight = "700";
        t.textContent = sel.name || sel.id;
        detailPane.appendChild(t);

        var meta = doc.createElement("div");
        meta.style.fontSize = "12px";
        meta.style.color = "#9ab0d1";
        meta.textContent =
          "Category: " + (sel.category || "misc") +
          (sel.originCharId ? " | Origin: " + sel.originCharId : "");
        detailPane.appendChild(meta);

        var desc = doc.createElement("div");
        desc.style.fontSize = "13px";
        desc.style.lineHeight = "1.5";
        desc.style.color = "#d6e2f3";
        desc.textContent = sel.description || "(No description)";
        detailPane.appendChild(desc);

        var foot = doc.createElement("div");
        foot.style.marginTop = "auto";
        foot.style.paddingTop = "10px";
        foot.style.borderTop = "1px solid #3D5174";
        foot.appendChild(makeEditDeleteButtons(ledger, "items", sel.id));
        detailPane.appendChild(foot);
      }

      split.appendChild(gridPane);
      split.appendChild(detailPane);
      wrap.appendChild(split);
      return wrap;
    }

    // ---- 2. Traits & Marks 2-Column Split Board ----

    function renderTraitsView(ledger, traits) {
      var privList = [];
      var markList = [];
      for (var i = 0; i < traits.length; i++) {
        var tr = traits[i];
        if (!tr) continue;
        if (tr.visibility === "mark") markList.push(tr);
        else privList.push(tr);
      }

      var cols = doc.createElement("div");
      cols.className = "titsai-twocol";
      cols.setAttribute("data-tits-ledger-view", "traits");

      function buildColumn(colTitle, list, isMark) {
        var pane = doc.createElement("div");
        pane.className = "titsai-pane";

        var hdr = doc.createElement("div");
        hdr.style.fontWeight = "700";
        hdr.style.fontSize = "14px";
        hdr.style.paddingBottom = "6px";
        hdr.style.borderBottom = "1px solid #3D5174";
        hdr.textContent = colTitle + " (" + list.length + ")";
        pane.appendChild(hdr);

        if (list.length === 0) {
          var empty = doc.createElement("div");
          empty.style.color = "#9ab0d1";
          empty.style.fontStyle = "italic";
          empty.textContent = isMark ? "No visible marks yet." : "No private traits yet.";
          pane.appendChild(empty);
          return pane;
        }

        for (var j = 0; j < list.length; j++) {
          var entry = list[j];
          var card = doc.createElement("div");
          card.setAttribute("data-tits-ledger-entry", entry.id);
          card.style.padding = "10px 12px";
          card.style.background = "#232c3d";
          card.style.border = isMark ? "1px solid #8D31B0" : "1px solid #3D5174";
          card.style.borderRadius = "8px";
          card.style.display = "flex";
          card.style.flexDirection = "column";
          card.style.gap = "6px";

          var row = doc.createElement("div");
          row.style.display = "flex";
          row.style.justifyContent = "space-between";
          row.style.alignItems = "center";
          row.style.gap = "8px";

          var left = doc.createElement("div");
          left.style.display = "flex";
          left.style.alignItems = "center";
          left.style.gap = "6px";
          left.style.flexWrap = "wrap";

          var nm = doc.createElement("strong");
          nm.textContent = entry.name || entry.id;
          left.appendChild(nm);

          var visBadge = doc.createElement("span");
          visBadge.className = isMark ? "titsai-badge titsai-badge-purple" : "titsai-badge";
          visBadge.setAttribute("data-tits-visibility-badge", entry.visibility || "private");
          var vtLabel = Array.isArray(entry.visibleTo)
            ? entry.visibleTo.join(",")
            : entry.visibleTo || "all";
          visBadge.textContent = isMark ? "mark (" + vtLabel + ")" : "private";
          left.appendChild(visBadge);

          row.appendChild(left);
          row.appendChild(makeEditDeleteButtons(ledger, "traits", entry.id));
          card.appendChild(row);

          if (entry.description) {
            var d = doc.createElement("div");
            d.style.fontSize = "12px";
            d.style.color = "#c7d4e8";
            d.style.lineHeight = "1.45";
            d.textContent = entry.description;
            card.appendChild(d);
          }

          pane.appendChild(card);
        }
        return pane;
      }

      cols.appendChild(buildColumn("🔒 Private Traits (Hidden from NPCs)", privList, false));
      cols.appendChild(buildColumn("✨ Visible Marks (Conditional Exposure)", markList, true));
      return cols;
    }

    // ---- 3. Temporary Effects Buff/Debuff Board ----

    function renderEffectsView(ledger, effects) {
      var wrap = doc.createElement("div");
      wrap.className = "titsai-pane";
      wrap.setAttribute("data-tits-ledger-view", "effects");
      wrap.style.height = "100%";

      if (effects.length === 0) {
        var empty = doc.createElement("div");
        empty.style.color = "#9ab0d1";
        empty.style.fontStyle = "italic";
        empty.textContent = "No active temporary effects.";
        wrap.appendChild(empty);
        return wrap;
      }

      var nowTs = getNowTimestamp();
      var grid = doc.createElement("div");
      grid.className = "titsai-item-grid";
      grid.style.gridTemplateColumns = "repeat(auto-fill, minmax(260px, 1fr))";

      for (var i = 0; i < effects.length; i++) {
        var eff = effects[i];
        var card = doc.createElement("div");
        card.setAttribute("data-tits-ledger-entry", eff.id);
        card.style.padding = "12px";
        card.style.background = "#232c3d";
        card.style.border = "1px solid #48608a";
        card.style.borderTop = "3px solid #8D31B0";
        card.style.borderRadius = "8px";
        card.style.display = "flex";
        card.style.flexDirection = "column";
        card.style.gap = "8px";

        var top = doc.createElement("div");
        top.style.display = "flex";
        top.style.justifyContent = "space-between";
        top.style.alignItems = "flex-start";
        top.style.gap = "8px";

        var nm = doc.createElement("strong");
        nm.style.fontSize = "14px";
        nm.textContent = eff.name || eff.id;
        top.appendChild(nm);

        var remBadge = doc.createElement("span");
        remBadge.className = "titsai-badge titsai-badge-purple";
        remBadge.setAttribute("data-tits-effect-remaining", "true");
        remBadge.textContent = formatRemainingTime(eff, nowTs);
        top.appendChild(remBadge);
        card.appendChild(top);

        var ratio = getRemainingRatio(eff, nowTs);
        if (ratio !== null) {
          var barBg = doc.createElement("div");
          barBg.style.height = "6px";
          barBg.style.background = "#141a26";
          barBg.style.borderRadius = "3px";
          barBg.style.overflow = "hidden";
          var barFill = doc.createElement("div");
          barFill.style.height = "100%";
          barFill.style.width = Math.round(ratio * 100) + "%";
          barFill.style.background = "#a848cf";
          barBg.appendChild(barFill);
          card.appendChild(barBg);
        }

        if (eff.description) {
          var desc = doc.createElement("div");
          desc.style.fontSize = "12px";
          desc.style.color = "#c7d4e8";
          desc.style.lineHeight = "1.45";
          desc.textContent = eff.description;
          card.appendChild(desc);
        }

        var foot = doc.createElement("div");
        foot.style.display = "flex";
        foot.style.justifyContent = "space-between";
        foot.style.alignItems = "center";
        foot.style.marginTop = "auto";
        var srcSpan = doc.createElement("span");
        srcSpan.style.fontSize = "11px";
        srcSpan.style.color = "#9ab0d1";
        srcSpan.textContent = eff.sourceCharId ? "Source: " + eff.sourceCharId : "Active Buff/Debuff";
        foot.appendChild(srcSpan);
        foot.appendChild(makeEditDeleteButtons(ledger, "effects", eff.id));
        card.appendChild(foot);

        grid.appendChild(card);
      }

      wrap.appendChild(grid);
      return wrap;
    }

    // ---- 4. MMORPG 2-Pane Quest Journal ----

    function renderQuestsView(ledger, quests) {
      var statuses = ["all", "active", "completed", "failed"];
      var filterBar = doc.createElement("div");
      filterBar.style.display = "flex";
      filterBar.style.gap = "6px";
      filterBar.style.marginBottom = "10px";
      for (var s = 0; s < statuses.length; s++) {
        (function (st) {
          var b = doc.createElement("button");
          b.type = "button";
          b.className = questStatusFilter === st ? "titsai-tab-pill active" : "titsai-tab-pill";
          b.setAttribute("data-tits-ai-mod", "true");
          b.style.fontSize = "11px";
          b.style.padding = "4px 10px";
          b.textContent = st.toUpperCase();
          b.addEventListener("click", function () {
            questStatusFilter = st;
            render();
          });
          filterBar.appendChild(b);
        })(statuses[s]);
      }

      var filtered = quests.filter(function (q) {
        return q && (questStatusFilter === "all" || (q.status || "active") === questStatusFilter);
      });

      if (!selectedQuestId && filtered.length > 0) {
        selectedQuestId = filtered[0].id;
      }

      var wrap = doc.createElement("div");
      wrap.setAttribute("data-tits-ledger-view", "quests");
      wrap.style.display = "flex";
      wrap.style.flexDirection = "column";
      wrap.style.height = "100%";
      wrap.style.minHeight = "0";
      wrap.appendChild(filterBar);

      var split = doc.createElement("div");
      split.className = "titsai-twopane";
      split.style.gridTemplateColumns = "minmax(260px, 0.95fr) minmax(0, 1.5fr)";
      split.style.flex = "1";

      var listPane = doc.createElement("div");
      listPane.className = "titsai-pane";

      if (filtered.length === 0) {
        var empty = doc.createElement("div");
        empty.style.color = "#9ab0d1";
        empty.style.fontStyle = "italic";
        empty.textContent = "No quests logged.";
        listPane.appendChild(empty);
      } else {
        for (var i = 0; i < filtered.length; i++) {
          (function (q) {
            var btn = doc.createElement("button");
            btn.type = "button";
            btn.className =
              "titsai-item-card" + (q.id === selectedQuestId ? " selected" : "");
            btn.setAttribute("data-tits-ai-mod", "true");
            btn.setAttribute("data-tits-ledger-entry", q.id);

            var top = doc.createElement("div");
            top.style.display = "flex";
            top.style.justifyContent = "space-between";
            top.style.gap = "6px";

            var tt = doc.createElement("strong");
            tt.textContent = q.title || q.id;
            top.appendChild(tt);

            var badge = doc.createElement("span");
            badge.className =
              q.status === "completed"
                ? "titsai-badge titsai-badge-purple"
                : q.status === "failed"
                  ? "titsai-badge titsai-badge-warn"
                  : "titsai-badge";
            badge.textContent = q.status || "active";
            top.appendChild(badge);
            btn.appendChild(top);

            btn.addEventListener("click", function () {
              selectedQuestId = q.id;
              render();
            });
            listPane.appendChild(btn);
          })(filtered[i]);
        }
      }

      var detailPane = doc.createElement("div");
      detailPane.className = "titsai-pane";
      var sel = null;
      for (var k = 0; k < filtered.length; k++) {
        if (filtered[k].id === selectedQuestId) {
          sel = filtered[k];
          break;
        }
      }

      if (!sel) {
        var noSel = doc.createElement("div");
        noSel.style.color = "#9ab0d1";
        noSel.style.fontStyle = "italic";
        noSel.textContent = "Select a quest from the journal to view its briefing.";
        detailPane.appendChild(noSel);
      } else {
        var qTitle = doc.createElement("div");
        qTitle.style.fontSize = "18px";
        qTitle.style.fontWeight = "700";
        qTitle.textContent = sel.title || sel.id;
        detailPane.appendChild(qTitle);

        var qMeta = doc.createElement("div");
        qMeta.style.fontSize = "12px";
        qMeta.style.color = "#9ab0d1";
        qMeta.textContent =
          "Status: " + (sel.status || "active") +
          (sel.giverCharId ? " | Giver: " + sel.giverCharId : "");
        detailPane.appendChild(qMeta);

        var qDesc = doc.createElement("div");
        qDesc.style.fontSize = "13px";
        qDesc.style.lineHeight = "1.55";
        qDesc.style.color = "#d6e2f3";
        qDesc.textContent = sel.description || "(No briefing text)";
        detailPane.appendChild(qDesc);

        if (Array.isArray(sel.objectives) && sel.objectives.length > 0) {
          var objHdr = doc.createElement("div");
          objHdr.style.fontWeight = "700";
          objHdr.style.fontSize = "12px";
          objHdr.textContent = "Objectives";
          detailPane.appendChild(objHdr);
          for (var oi = 0; oi < sel.objectives.length; oi++) {
            var oLine = doc.createElement("div");
            oLine.style.fontSize = "12px";
            oLine.style.color = "#c7d4e8";
            var obj = sel.objectives[oi];
            oLine.textContent = "• " + (typeof obj === "string" ? obj : obj.text || JSON.stringify(obj));
            detailPane.appendChild(oLine);
          }
        }

        var foot = doc.createElement("div");
        foot.style.marginTop = "auto";
        foot.style.paddingTop = "10px";
        foot.style.borderTop = "1px solid #3D5174";
        foot.appendChild(makeEditDeleteButtons(ledger, "quests", sel.id));
        detailPane.appendChild(foot);
      }

      split.appendChild(listPane);
      split.appendChild(detailPane);
      wrap.appendChild(split);
      return wrap;
    }

    function render() {
      if (!doc || !rootEl || !bodyEl || !tabsHostEl) return;
      while (tabsHostEl.firstChild) tabsHostEl.removeChild(tabsHostEl.firstChild);
      while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);

      var ledger = getLedger();
      var counts = {
        items: ledger ? ledger.listItems().length : 0,
        traits: ledger ? ledger.listTraits().length : 0,
        effects: ledger ? ledger.listEffects().length : 0,
        quests: ledger ? ledger.listQuests().length : 0,
      };

      var tabs = [
        { id: "items", label: "Items (" + counts.items + ")" },
        { id: "traits", label: "Traits & Marks (" + counts.traits + ")" },
        { id: "effects", label: "Temp Effects (" + counts.effects + ")" },
        { id: "quests", label: "Quests (" + counts.quests + ")" },
      ];

      for (var t = 0; t < tabs.length; t++) {
        (function (tab) {
          var b = doc.createElement("button");
          b.type = "button";
          b.className = activeTab === tab.id ? "titsai-tab-pill active" : "titsai-tab-pill";
          b.setAttribute("data-tits-ai-mod", "true");
          b.setAttribute("data-tits-ledger-tab", tab.id);
          b.textContent = tab.label;
          b.addEventListener("click", function () {
            activeTab = tab.id;
            showAddForm = false;
            editingEntry = null;
            render();
          });
          tabsHostEl.appendChild(b);
        })(tabs[t]);
      }

      var addBtn = doc.createElement("button");
      addBtn.type = "button";
      addBtn.className = "titsai-btn-primary";
      addBtn.setAttribute("data-tits-ai-mod", "true");
      addBtn.setAttribute("data-tits-ledger-add", "true");
      addBtn.textContent = "+ Add";
      addBtn.addEventListener("click", function () {
        editingEntry = null;
        showAddForm = !showAddForm;
        render();
      });
      tabsHostEl.appendChild(addBtn);

      if (!ledger) {
        var missing = doc.createElement("div");
        missing.textContent = "WorldLedger not initialized.";
        bodyEl.appendChild(missing);
        return;
      }

      var list =
        activeTab === "items"
          ? ledger.listItems()
          : activeTab === "traits"
            ? ledger.listTraits()
            : activeTab === "effects"
              ? ledger.listEffects()
              : ledger.listQuests();

      var editingObj = null;
      if (editingEntry && editingEntry.tab === activeTab) {
        for (var e = 0; e < list.length; e++) {
          if (list[e].id === editingEntry.id) {
            editingObj = list[e];
            break;
          }
        }
      }

      if (showAddForm || editingObj) {
        bodyEl.appendChild(renderAddOrEditForm(ledger, editingObj));
      }

      var sectionWrap = doc.createElement("div");
      sectionWrap.style.flex = "1";
      sectionWrap.style.minHeight = "0";
      if (activeTab === "items") sectionWrap.appendChild(renderItemsView(ledger, list));
      else if (activeTab === "traits") sectionWrap.appendChild(renderTraitsView(ledger, list));
      else if (activeTab === "effects") sectionWrap.appendChild(renderEffectsView(ledger, list));
      else sectionWrap.appendChild(renderQuestsView(ledger, list));

      bodyEl.appendChild(sectionWrap);
    }

    function buildDom() {
      if (!doc || rootEl) return rootEl;
      if (HudToolbar && typeof HudToolbar.ensureBaseStyles === "function") {
        HudToolbar.ensureBaseStyles(doc);
      }

      rootEl = doc.createElement("div");
      rootEl.className = "titsai-fullscreen-backdrop";
      rootEl.setAttribute("data-tits-ai-mod", "true");
      rootEl.setAttribute("data-tits-ai-role", "ledger-drawer");
      rootEl.style.display = "none";
      rootEl.addEventListener("click", function (ev) {
        if (ev && ev.target === rootEl) {
          hide();
          if (typeof cfg.onClose === "function") cfg.onClose();
        }
      });

      var winEl = doc.createElement("div");
      winEl.className = "titsai-fullscreen-window";
      winEl.setAttribute("data-tits-ai-mod", "true");

      var hdr = doc.createElement("div");
      hdr.className = "titsai-panel-hdr";
      hdr.style.gap = "10px";
      hdr.style.flexWrap = "wrap";

      var title = doc.createElement("span");
      title.style.fontSize = "15px";
      title.textContent = "🎒 World Ledger (Alt+L)";

      tabsHostEl = doc.createElement("div");
      tabsHostEl.style.display = "flex";
      tabsHostEl.style.flexWrap = "wrap";
      tabsHostEl.style.alignItems = "center";
      tabsHostEl.style.gap = "6px";
      tabsHostEl.style.marginLeft = "auto";

      var closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "titsai-btn-secondary";
      closeBtn.setAttribute("data-tits-ai-mod", "true");
      closeBtn.textContent = "✕ Close";
      closeBtn.addEventListener("click", function () {
        hide();
        if (typeof cfg.onClose === "function") cfg.onClose();
      });

      hdr.appendChild(title);
      hdr.appendChild(tabsHostEl);
      hdr.appendChild(closeBtn);

      bodyEl = doc.createElement("div");
      bodyEl.style.padding = "14px";
      bodyEl.style.display = "flex";
      bodyEl.style.flexDirection = "column";
      bodyEl.style.flex = "1";
      bodyEl.style.minHeight = "0";
      bodyEl.style.overflowY = "auto";

      winEl.appendChild(hdr);
      winEl.appendChild(bodyEl);
      rootEl.appendChild(winEl);

      removeIsolation = installIsolation(rootEl);

      var host = getHost();
      if (host && typeof host.appendChild === "function") {
        host.appendChild(rootEl);
      }
      return rootEl;
    }

    function show(tabName) {
      if (!rootEl) buildDom();
      if (tabName) activeTab = tabName;
      visible = true;
      if (rootEl && rootEl.style) rootEl.style.display = "flex";
      render();
    }

    function hide() {
      visible = false;
      showAddForm = false;
      editingEntry = null;
      if (rootEl && rootEl.style) rootEl.style.display = "none";
    }

    function toggle() {
      if (visible) hide();
      else show();
    }

    function destroy() {
      if (removeIsolation) {
        removeIsolation();
        removeIsolation = null;
      }
      if (rootEl && rootEl.parentNode && typeof rootEl.parentNode.removeChild === "function") {
        rootEl.parentNode.removeChild(rootEl);
      }
      rootEl = null;
      tabsHostEl = null;
      bodyEl = null;
      visible = false;
    }

    return {
      mount: buildDom,
      show: show,
      hide: hide,
      toggle: toggle,
      render: render,
      setActiveTab: function (tab) {
        activeTab = tab;
        if (visible) render();
      },
      getActiveTab: function () {
        return activeTab;
      },
      isVisible: function () {
        return visible;
      },
      destroy: destroy,
      getRootElement: function () {
        return rootEl;
      },
    };
  }

  return {
    createLedgerDrawer: createLedgerDrawer,
  };
});
