(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("../core/wardrobe-store.js"),
      require("../adapter/state-reader.js"),
      require("./hud-toolbar.js")
    );
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.WardrobeDrawer = factory(
      root.TiTSAI.WardrobeStore,
      root.TiTSAI.StateReader,
      root.TiTSAI.HudToolbar
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (WardrobeStore, StateReader, HudToolbar) {
  "use strict";

  var CORE_SLOTS = WardrobeStore
    ? WardrobeStore.CORE_SLOTS
    : ["armor", "upperUndergarment", "lowerUndergarment", "accessory", "shield"];
  var EXTENDED_SLOTS = WardrobeStore
    ? WardrobeStore.EXTENDED_SLOTS
    : ["meleeWeapon", "rangedWeapon", "combatImplant", "utilityImplant", "equippedPiercings"];
  var ALL_SLOTS = CORE_SLOTS.concat(EXTENDED_SLOTS);

  var SLOT_META = {
    armor: { label: "Armor / Outfit", icon: "🛡" },
    upperUndergarment: { label: "Upper Undergarment", icon: "👚" },
    lowerUndergarment: { label: "Lower Undergarment", icon: "🩲" },
    accessory: { label: "Accessory", icon: "📿" },
    shield: { label: "Shield Generator", icon: "🔰" },
    meleeWeapon: { label: "Melee Weapon", icon: "⚔" },
    rangedWeapon: { label: "Ranged Weapon", icon: "🔫" },
    combatImplant: { label: "Combat Implant", icon: "🧬" },
    utilityImplant: { label: "Utility Implant", icon: "🔌" },
    equippedPiercings: { label: "Piercings", icon: "💎" },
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

  function normalizeId(id) {
    return String(id === undefined || id === null ? "pc" : id).trim().toLowerCase() || "pc";
  }

  function getAllowedMethods(lock) {
    if (WardrobeStore && typeof WardrobeStore.getAllowedUnlockMethods === "function") {
      return WardrobeStore.getAllowedUnlockMethods(lock);
    }
    var lt = String((lock && lock.lockType) || "electronic").toLowerCase();
    if (lt === "hybrid") return ["hack", "lockpick", "force", "beg", "key"];
    if (lt === "mechanical" || lt === "restraint") return ["lockpick", "force", "beg", "key"];
    return ["hack", "force", "beg", "key"];
  }

  function createWardrobeDrawer(opts) {
    var cfg = opts && typeof opts === "object" ? opts : {};
    var doc = getDoc(cfg.document);

    var rootEl = null;
    var headerControlsEl = null;
    var bodyEl = null;
    var unlockModalEl = null;
    var slotModalEl = null;
    var addModalEl = null;
    var removeIsolation = null;

    var visible = false;
    var activeOwnerId = "pc";
    var lastCrewCheckResult = null;
    var lastUnlockMessage = "";

    // Slot Inventory Grid Popup state
    var activeSlotPopup = null;
    var slotSearchQuery = "";
    var slotShowAll = false;
    var selectedGridItemId = null;

    function getHost() {
      return cfg.hostElement || (doc && (doc.body || doc.documentElement)) || null;
    }

    function getStore() {
      return cfg.wardrobeStore || null;
    }

    function getLedger() {
      return cfg.worldLedger || null;
    }

    function getWin() {
      return cfg.win || (typeof window !== "undefined" ? window : globalThis);
    }

    function getCrewCandidates() {
      var list = [];
      var seen = Object.create(null);
      function pushId(id, label) {
        var norm = normalizeId(id);
        if (!norm || norm === "pc" || seen[norm]) return;
        seen[norm] = true;
        list.push({ charId: norm, label: label || norm });
      }

      if (typeof cfg.getCrewList === "function") {
        var custom = cfg.getCrewList();
        if (Array.isArray(custom)) {
          for (var i = 0; i < custom.length; i++) {
            var c = custom[i];
            if (typeof c === "string") pushId(c, c);
            else if (c && c.charId) pushId(c.charId, c.displayName || c.label || c.charId);
          }
        }
      }

      var store = getStore();
      if (store && typeof store.listOwners === "function") {
        var owners = store.listOwners();
        for (var j = 0; j < owners.length; j++) {
          pushId(owners[j], owners[j]);
        }
      }

      if (StateReader && typeof StateReader.readCrewInfo === "function") {
        var crewInfo = StateReader.readCrewInfo(getWin());
        var rec = (crewInfo && crewInfo.recruitedIds) || [];
        var onb = (crewInfo && crewInfo.onboardIds) || [];
        for (var r = 0; r < rec.length; r++) pushId(rec[r], rec[r]);
        for (var o = 0; o < onb.length; o++) pushId(onb[o], onb[o]);
      }

      return list;
    }

    function getPcStats() {
      if (typeof cfg.getPcStats === "function") {
        return cfg.getPcStats() || {};
      }
      var w = getWin();
      var pc = w && (w.pc || (w.chars && w.chars.PC));
      if (StateReader && typeof StateReader.readCreatureStats === "function" && pc) {
        return StateReader.readCreatureStats(pc);
      }
      return { physique: 10, reflexes: 10, intelligence: 10 };
    }

    function getNowTimestamp() {
      if (typeof cfg.getNowTimestamp === "function") return cfg.getNowTimestamp();
      if (StateReader && typeof StateReader.readTimeInfo === "function") {
        return StateReader.readTimeInfo(getWin()).timestamp;
      }
      return 0;
    }

    function hasKeyHeld(keyItemId) {
      if (!keyItemId) return false;
      var target = String(keyItemId).trim().toLowerCase();
      var ledger = getLedger();
      if (ledger && typeof ledger.listItems === "function") {
        var items = ledger.listItems();
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (
            it &&
            (String(it.id || "").toLowerCase() === target ||
              String(it.name || "").toLowerCase() === target)
          ) {
            return true;
          }
        }
      }
      if (StateReader && typeof StateReader.hasVanillaKeyItem === "function") {
        return StateReader.hasVanillaKeyItem(keyItemId, getWin());
      }
      return false;
    }

    function getSlotEquippedItems(ownerData, slot) {
      if (!ownerData || !ownerData.equipped) return [];
      if (slot === "equippedPiercings") {
        var ids = Array.isArray(ownerData.equipped[slot]) ? ownerData.equipped[slot] : [];
        var list = [];
        for (var i = 0; i < ids.length; i++) {
          if (ownerData.items[ids[i]]) list.push(ownerData.items[ids[i]]);
        }
        return list;
      }
      var eqId = ownerData.equipped[slot];
      return eqId && ownerData.items[eqId] ? [ownerData.items[eqId]] : [];
    }

    function closeUnlockModal() {
      if (
        unlockModalEl &&
        unlockModalEl.parentNode &&
        typeof unlockModalEl.parentNode.removeChild === "function"
      ) {
        unlockModalEl.parentNode.removeChild(unlockModalEl);
      }
      unlockModalEl = null;
    }

    function closeSlotModal() {
      if (
        slotModalEl &&
        slotModalEl.parentNode &&
        typeof slotModalEl.parentNode.removeChild === "function"
      ) {
        slotModalEl.parentNode.removeChild(slotModalEl);
      }
      slotModalEl = null;
      activeSlotPopup = null;
    }

    function closeAddModal() {
      if (
        addModalEl &&
        addModalEl.parentNode &&
        typeof addModalEl.parentNode.removeChild === "function"
      ) {
        addModalEl.parentNode.removeChild(addModalEl);
      }
      addModalEl = null;
    }

    // ---- Locked Item Action Popup (NEVER shows wardrobe inventory grid) ----

    function openUnlockModal(ownerId, item) {
      if (!doc || !item || !item.lock) return null;
      closeSlotModal();
      closeUnlockModal();

      var store = getStore();
      var ledger = getLedger();
      var lock = item.lock;
      var lockedBy = lock.lockedBy || "unknown";
      var keyHeld = lock.keyItemId ? hasKeyHeld(lock.keyItemId) : false;
      var allowedMethods = getAllowedMethods(lock);

      var backdrop = doc.createElement("div");
      backdrop.className = "titsai-modal-backdrop";
      backdrop.setAttribute("data-tits-ai-mod", "true");
      backdrop.setAttribute("data-tits-modal", "unlock-attempt");
      backdrop.style.zIndex = "9740";
      backdrop.addEventListener("click", function (ev) {
        if (ev && ev.target === backdrop) closeUnlockModal();
      });

      var modal = doc.createElement("div");
      modal.className = "titsai-modal";
      modal.setAttribute("data-tits-ai-mod", "true");
      modal.style.width = "min(560px, 95vw)";

      var hdr = doc.createElement("div");
      hdr.className = "titsai-panel-hdr";
      var hdrTitle = doc.createElement("span");
      hdrTitle.textContent = "🔒 Locked Equipment: " + item.name;
      var lockTypeBadge = doc.createElement("span");
      lockTypeBadge.className = "titsai-badge titsai-badge-warn";
      lockTypeBadge.textContent = String(lock.lockType || "electronic").toUpperCase();
      hdr.appendChild(hdrTitle);
      hdr.appendChild(lockTypeBadge);

      var body = doc.createElement("div");
      body.style.padding = "14px";
      body.style.fontSize = "13px";
      body.style.display = "flex";
      body.style.flexDirection = "column";
      body.style.gap = "10px";

      // Detailed Item View ("상세 보기")
      var detailCard = doc.createElement("div");
      detailCard.setAttribute("data-tits-unlock-details", "true");
      detailCard.style.padding = "10px 12px";
      detailCard.style.background = "#1b2332";
      detailCard.style.border = "1px solid #3D5174";
      detailCard.style.borderRadius = "8px";
      detailCard.style.display = "flex";
      detailCard.style.flexDirection = "column";
      detailCard.style.gap = "5px";

      var detHdr = doc.createElement("div");
      detHdr.style.fontWeight = "700";
      detHdr.style.color = "#e8eef7";
      detHdr.textContent = "Item Details (" + (item.slot || "slot") + ")";
      detailCard.appendChild(detHdr);

      var metaDiv = doc.createElement("div");
      metaDiv.style.fontSize = "12px";
      metaDiv.style.color = "#c7d4e8";
      metaDiv.textContent =
        "Locked By: " +
        lockedBy +
        " | Type: " +
        (lock.lockType || "electronic") +
        " | DC: " +
        (lock.dc !== undefined ? lock.dc : 14);
      detailCard.appendChild(metaDiv);

      if (item.description || item.tooltip) {
        var itemDesc = doc.createElement("div");
        itemDesc.style.fontSize = "12px";
        itemDesc.style.color = "#b7c7e0";
        itemDesc.textContent = item.description || item.tooltip;
        detailCard.appendChild(itemDesc);
      }

      if (lock.reason) {
        var reasonDiv = doc.createElement("div");
        reasonDiv.style.fontSize = "12px";
        reasonDiv.style.color = "#ffd17a";
        reasonDiv.textContent = "Lock Note: " + lock.reason;
        detailCard.appendChild(reasonDiv);
      }

      if (item.tags && item.tags.length > 0) {
        var tagsRow = doc.createElement("div");
        tagsRow.style.display = "flex";
        tagsRow.style.flexWrap = "wrap";
        tagsRow.style.gap = "4px";
        for (var ti = 0; ti < item.tags.length; ti++) {
          var tBadge = doc.createElement("span");
          tBadge.className = "titsai-badge";
          tBadge.textContent = item.tags[ti];
          tagsRow.appendChild(tBadge);
        }
        detailCard.appendChild(tagsRow);
      }
      body.appendChild(detailCard);

      var resultBanner = doc.createElement("div");
      resultBanner.setAttribute("data-tits-unlock-result", "true");
      resultBanner.style.fontSize = "12px";
      resultBanner.style.minHeight = "18px";
      resultBanner.style.color = "#ffd17a";
      resultBanner.textContent = lastUnlockMessage || "";
      body.appendChild(resultBanner);

      function runMethod(method) {
        if (!store) return;
        var res = store.attemptUnlock({
          ownerId: ownerId,
          itemId: item.id,
          method: method,
          pcStats: getPcStats(),
          nowTimestamp: getNowTimestamp(),
          ledger: ledger,
          hasVanillaItem: function (kId) {
            return StateReader ? StateReader.hasVanillaKeyItem(kId, getWin()) : false;
          },
          rng: cfg.rng,
        });

        if (res.mode === "beg") {
          closeUnlockModal();
          if (typeof cfg.onBegUnlock === "function") {
            cfg.onBegUnlock({
              ownerId: ownerId,
              item: item,
              lockedBy: lockedBy,
              intentHint: res.intentHint,
            });
          }
          return;
        }

        if (res.unlocked) {
          lastUnlockMessage = "Unlocked " + item.name + " via " + method + "!";
          closeUnlockModal();
          if (typeof cfg.onToast === "function") {
            cfg.onToast({
              type: "info",
              title: "Unlocked",
              message: lastUnlockMessage,
            });
          }
          render();
        } else {
          var failText =
            res.reason === "cooldown"
              ? "Lockpick on cooldown (" + res.cooldownRemainingMinutes + " min left)."
              : res.reason === "missing_key"
                ? "Missing required key: " + (res.keyItemId || "none")
                : res.reason === "method_not_allowed"
                  ? "This lock type does not support " + method + "."
                  : "Attempt failed (" +
                    method +
                    (res.roll !== undefined ? ", roll " + res.roll + " vs DC " + res.dc : "") +
                    ")" +
                    (res.alerted ? " — " + lockedBy + " was alerted!" : " — No alert triggered.");
          lastUnlockMessage = failText;
          resultBanner.textContent = failText;
          if (typeof cfg.onToast === "function") {
            cfg.onToast({
              type: res.alerted ? "warning" : "info",
              title: res.alerted ? "Lock Alert Triggered" : "Unlock Failed",
              message: failText,
            });
          }
          render();
        }
      }

      var methodDefs = [
        {
          method: "hack",
          label: "💻 Hack (INT) — ⚠ Alerts " + lockedBy + " on fail",
        },
        {
          method: "lockpick",
          label: "🗝 Lockpick (REF) — Stealth, NO alert on fail (60m cooldown)",
        },
        {
          method: "force",
          label: "💪 Force Open (PHY) — ⚠ Alerts " + lockedBy + " on fail",
        },
        {
          method: "beg",
          label: "🙏 Beg / Negotiate with " + lockedBy + " (Opens AI Chat)",
        },
        {
          method: "key",
          label:
            "🔑 Use Key (" +
            (lock.keyItemId
              ? lock.keyItemId + " — " + (keyHeld ? "Held" : "Not Held")
              : "No key specified") +
            ")",
        },
      ];

      var actionsHdr = doc.createElement("div");
      actionsHdr.style.fontWeight = "700";
      actionsHdr.style.fontSize = "12px";
      actionsHdr.style.color = "#b7c7e0";
      actionsHdr.textContent = "Available Unlock Actions";
      body.appendChild(actionsHdr);

      for (var i = 0; i < methodDefs.length; i++) {
        var def = methodDefs[i];
        if (allowedMethods.indexOf(def.method) === -1) continue;
        (function (p) {
          var btn = doc.createElement("button");
          btn.type = "button";
          btn.className = "titsai-btn-secondary";
          btn.setAttribute("data-tits-ai-mod", "true");
          btn.setAttribute("data-tits-unlock-method", p.method);
          btn.style.textAlign = "left";
          btn.style.padding = "8px 10px";
          btn.textContent = p.label;
          btn.addEventListener("click", function () {
            runMethod(p.method);
          });
          body.appendChild(btn);
        })(def);
      }

      if (Array.isArray(lock.attemptHistory) && lock.attemptHistory.length > 0) {
        var histBox = doc.createElement("div");
        histBox.style.fontSize = "11px";
        histBox.style.color = "#9ab0d1";
        histBox.style.background = "#18202e";
        histBox.style.padding = "6px 8px";
        histBox.style.borderRadius = "6px";
        var recent = lock.attemptHistory.slice(-3);
        histBox.textContent =
          "Recent attempts: " +
          recent
            .map(function (h) {
              return (
                h.method +
                (h.roll !== undefined ? "(" + h.roll + "/" + h.dc + ")" : "") +
                (h.success ? " OK" : h.alerted ? " FAIL+ALERT" : " fail")
              );
            })
            .join(" · ");
        body.appendChild(histBox);
      }

      var footer = doc.createElement("div");
      footer.style.display = "flex";
      footer.style.justifyContent = "space-between";
      footer.style.padding = "10px 14px";
      footer.style.borderTop = "1px solid #3D5174";
      footer.style.background = "#232c3d";

      var gmBtn = doc.createElement("button");
      gmBtn.type = "button";
      gmBtn.className = "titsai-btn-danger";
      gmBtn.setAttribute("data-tits-ai-mod", "true");
      gmBtn.setAttribute("data-tits-unlock-method", "gm-force");
      gmBtn.textContent = "GM Force Unlock";
      gmBtn.addEventListener("click", function () {
        if (store) {
          store.forceUnlock(ownerId, item.id);
          lastUnlockMessage = "GM force-unlocked " + item.name + ".";
        }
        closeUnlockModal();
        render();
      });

      var closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "titsai-btn-secondary";
      closeBtn.setAttribute("data-tits-ai-mod", "true");
      closeBtn.textContent = "Close";
      closeBtn.addEventListener("click", closeUnlockModal);

      footer.appendChild(gmBtn);
      footer.appendChild(closeBtn);
      modal.appendChild(hdr);
      modal.appendChild(body);
      modal.appendChild(footer);
      backdrop.appendChild(modal);

      installIsolation(backdrop);
      var host = getHost();
      if (host && typeof host.appendChild === "function") {
        host.appendChild(backdrop);
      }
      unlockModalEl = backdrop;
      return backdrop;
    }

    // ---- Custom Item Add Modal ----

    function openAddItemModal(defaultSlot) {
      if (!doc) return null;
      closeAddModal();
      var store = getStore();
      if (!store) return null;

      var backdrop = doc.createElement("div");
      backdrop.className = "titsai-modal-backdrop";
      backdrop.setAttribute("data-tits-ai-mod", "true");
      backdrop.setAttribute("data-tits-modal", "wardrobe-add-item");
      backdrop.style.zIndex = "9760";
      backdrop.addEventListener("click", function (ev) {
        if (ev && ev.target === backdrop) closeAddModal();
      });

      var modal = doc.createElement("div");
      modal.className = "titsai-modal";
      modal.setAttribute("data-tits-ai-mod", "true");
      modal.style.width = "min(480px, 95vw)";

      var hdr = doc.createElement("div");
      hdr.className = "titsai-panel-hdr";
      hdr.textContent = "+ Add Custom Item (" + activeOwnerId + ")";

      var form = doc.createElement("div");
      form.setAttribute("data-tits-wardrobe-add-form", "true");
      form.style.padding = "14px";
      form.style.display = "flex";
      form.style.flexDirection = "column";
      form.style.gap = "8px";

      var nameIn = doc.createElement("input");
      nameIn.type = "text";
      nameIn.placeholder = "Item name (required)";
      nameIn.setAttribute("data-tits-ai-mod", "true");
      nameIn.setAttribute("data-tits-wardrobe-add-name", "true");

      var slotSel = doc.createElement("select");
      slotSel.setAttribute("data-tits-ai-mod", "true");
      slotSel.setAttribute("data-tits-wardrobe-add-slot", "true");
      for (var sl = 0; sl < ALL_SLOTS.length; sl++) {
        var so = doc.createElement("option");
        so.value = ALL_SLOTS[sl];
        so.textContent = (SLOT_META[ALL_SLOTS[sl]] && SLOT_META[ALL_SLOTS[sl]].label) || ALL_SLOTS[sl];
        if (defaultSlot && ALL_SLOTS[sl] === defaultSlot) so.selected = true;
        slotSel.appendChild(so);
      }

      var descIn = doc.createElement("textarea");
      descIn.rows = 3;
      descIn.placeholder = "Appearance / description...";
      descIn.setAttribute("data-tits-ai-mod", "true");

      var tagsIn = doc.createElement("input");
      tagsIn.type = "text";
      tagsIn.placeholder = "Tags (comma-separated, e.g. casual, expose:chest)";
      tagsIn.setAttribute("data-tits-ai-mod", "true");

      form.appendChild(nameIn);
      form.appendChild(slotSel);
      form.appendChild(descIn);
      form.appendChild(tagsIn);

      var footer = doc.createElement("div");
      footer.style.display = "flex";
      footer.style.justifyContent = "flex-end";
      footer.style.gap = "8px";
      footer.style.padding = "10px 14px";
      footer.style.background = "#232c3d";
      footer.style.borderTop = "1px solid #3D5174";

      var cancelBtn = doc.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "titsai-btn-secondary";
      cancelBtn.setAttribute("data-tits-ai-mod", "true");
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", closeAddModal);

      var regOnlyBtn = doc.createElement("button");
      regOnlyBtn.type = "button";
      regOnlyBtn.className = "titsai-btn-secondary";
      regOnlyBtn.setAttribute("data-tits-ai-mod", "true");
      regOnlyBtn.textContent = "Register Only";
      regOnlyBtn.addEventListener("click", function () {
        var nm = String(nameIn.value || "").trim();
        if (!nm) return;
        var tags = String(tagsIn.value || "")
          .split(",")
          .map(function (t) { return t.trim(); })
          .filter(Boolean);
        store.registerItem(activeOwnerId, {
          name: nm,
          slot: slotSel.value || "armor",
          description: descIn.value || "",
          tags: tags,
          source: "manual",
        });
        closeAddModal();
        if (slotModalEl) renderSlotInventoryContents();
        render();
      });

      var saveItemBtn = doc.createElement("button");
      saveItemBtn.type = "button";
      saveItemBtn.className = "titsai-btn-primary";
      saveItemBtn.setAttribute("data-tits-ai-mod", "true");
      saveItemBtn.setAttribute("data-tits-wardrobe-add-submit", "true");
      saveItemBtn.textContent = "Register & Equip";
      saveItemBtn.addEventListener("click", function () {
        var nm = String(nameIn.value || "").trim();
        if (!nm) return;
        var tags = String(tagsIn.value || "")
          .split(",")
          .map(function (t) { return t.trim(); })
          .filter(Boolean);
        store.equipItem(activeOwnerId, {
          name: nm,
          slot: slotSel.value || "armor",
          description: descIn.value || "",
          tags: tags,
          source: "manual",
        });
        closeAddModal();
        if (slotModalEl) renderSlotInventoryContents();
        render();
      });

      footer.appendChild(cancelBtn);
      footer.appendChild(regOnlyBtn);
      footer.appendChild(saveItemBtn);
      modal.appendChild(hdr);
      modal.appendChild(form);
      modal.appendChild(footer);
      backdrop.appendChild(modal);

      installIsolation(backdrop);
      var host = getHost();
      if (host && typeof host.appendChild === "function") host.appendChild(backdrop);
      addModalEl = backdrop;
      return backdrop;
    }

    // ---- Unlocked Slot Grid Inventory Popup ----

    var slotBodyHost = null;

    function renderSlotInventoryContents() {
      if (!doc || !slotBodyHost || !activeSlotPopup) return;
      while (slotBodyHost.firstChild) {
        slotBodyHost.removeChild(slotBodyHost.firstChild);
      }

      var store = getStore();
      var ledger = getLedger();
      if (!store) return;

      var ownerData = store.getOwnerWardrobe(activeOwnerId);
      var eqItems = getSlotEquippedItems(ownerData, activeSlotPopup);
      var eqIdSet = Object.create(null);
      for (var ei = 0; ei < eqItems.length; ei++) {
        eqIdSet[eqItems[ei].id] = true;
      }

      // Top bar inside popup: Search + Show all toggle + Add item
      var bar = doc.createElement("div");
      bar.style.display = "flex";
      bar.style.flexWrap = "wrap";
      bar.style.alignItems = "center";
      bar.style.gap = "8px";
      bar.style.marginBottom = "10px";

      var searchIn = doc.createElement("input");
      searchIn.type = "text";
      searchIn.placeholder = "Search items or tags...";
      searchIn.value = slotSearchQuery;
      searchIn.setAttribute("data-tits-ai-mod", "true");
      searchIn.setAttribute("data-tits-wardrobe-search", "true");
      searchIn.style.flex = "1";
      searchIn.addEventListener("input", function () {
        slotSearchQuery = searchIn.value || "";
        renderSlotInventoryContents();
      });

      var showAllBtn = doc.createElement("button");
      showAllBtn.type = "button";
      showAllBtn.className = slotShowAll ? "titsai-tab-pill active" : "titsai-tab-pill";
      showAllBtn.setAttribute("data-tits-ai-mod", "true");
      showAllBtn.textContent = slotShowAll ? "Showing: All Slots" : "Showing: " + activeSlotPopup;
      showAllBtn.addEventListener("click", function () {
        slotShowAll = !slotShowAll;
        renderSlotInventoryContents();
      });

      var addBtn = doc.createElement("button");
      addBtn.type = "button";
      addBtn.className = "titsai-btn-secondary";
      addBtn.setAttribute("data-tits-ai-mod", "true");
      addBtn.setAttribute("data-tits-wardrobe-add-toggle", "true");
      addBtn.textContent = "+ Add Item";
      addBtn.addEventListener("click", function () {
        openAddItemModal(activeSlotPopup);
      });

      bar.appendChild(searchIn);
      bar.appendChild(showAllBtn);
      bar.appendChild(addBtn);
      slotBodyHost.appendChild(bar);

      // Filter items
      var qLower = slotSearchQuery.trim().toLowerCase();
      var allIds = Object.keys(ownerData.items || {});
      var filtered = [];
      for (var i = 0; i < allIds.length; i++) {
        var it = ownerData.items[allIds[i]];
        if (!it) continue;
        if (!slotShowAll && it.slot !== activeSlotPopup) continue;
        if (qLower) {
          var hay = (
            it.name +
            " " +
            (it.description || "") +
            " " +
            (it.tags || []).join(" ") +
            " " +
            it.slot
          ).toLowerCase();
          if (hay.indexOf(qLower) === -1) continue;
        }
        filtered.push(it);
      }

      if (!selectedGridItemId || !ownerData.items[selectedGridItemId]) {
        selectedGridItemId =
          (eqItems[0] && eqItems[0].id) || (filtered[0] && filtered[0].id) || null;
      }

      // 2-pane: Left grid, Right detail inspector
      var split = doc.createElement("div");
      split.className = "titsai-twopane";
      split.style.flex = "1";

      var gridPane = doc.createElement("div");
      gridPane.className = "titsai-pane";

      if (filtered.length === 0) {
        var emptyMsg = doc.createElement("div");
        emptyMsg.style.color = "#9ab0d1";
        emptyMsg.style.fontStyle = "italic";
        emptyMsg.textContent = "No registered items for this slot yet.";
        gridPane.appendChild(emptyMsg);
      } else {
        var grid = doc.createElement("div");
        grid.className = "titsai-item-grid";
        for (var fi = 0; fi < filtered.length; fi++) {
          (function (item) {
            var isEq = Boolean(eqIdSet[item.id]);
            var isSel = item.id === selectedGridItemId;
            var card = doc.createElement("button");
            card.type = "button";
            card.className =
              "titsai-item-card" +
              (isEq ? " equipped" : "") +
              (isSel ? " selected" : "");
            card.setAttribute("data-tits-ai-mod", "true");
            card.setAttribute("data-tits-grid-item", item.id);

            var nm = doc.createElement("strong");
            nm.style.fontSize = "12px";
            nm.textContent = (item.lock && item.lock.locked ? "🔒 " : "") + item.name;
            card.appendChild(nm);

            var sub = doc.createElement("div");
            sub.style.display = "flex";
            sub.style.flexWrap = "wrap";
            sub.style.gap = "4px";
            sub.style.fontSize = "10px";

            var srcB = doc.createElement("span");
            srcB.className = "titsai-badge";
            srcB.textContent = item.source || "manual";
            sub.appendChild(srcB);

            if (isEq) {
              var eqB = doc.createElement("span");
              eqB.className = "titsai-badge titsai-badge-purple";
              eqB.textContent = "Equipped";
              sub.appendChild(eqB);
            }
            card.appendChild(sub);

            card.addEventListener("click", function () {
              selectedGridItemId = item.id;
              renderSlotInventoryContents();
            });
            grid.appendChild(card);
          })(filtered[fi]);
        }
        gridPane.appendChild(grid);
      }

      var detailPane = doc.createElement("div");
      detailPane.className = "titsai-pane";
      detailPane.setAttribute("data-tits-slot-detail", "true");

      var selItem = selectedGridItemId ? ownerData.items[selectedGridItemId] : null;
      if (!selItem) {
        var noSel = doc.createElement("div");
        noSel.style.color = "#9ab0d1";
        noSel.style.fontStyle = "italic";
        noSel.textContent = "Select an item card on the left to inspect, equip, or unequip.";
        detailPane.appendChild(noSel);
      } else {
        var dTitle = doc.createElement("div");
        dTitle.style.fontSize = "16px";
        dTitle.style.fontWeight = "700";
        dTitle.textContent = selItem.name;
        detailPane.appendChild(dTitle);

        var dMeta = doc.createElement("div");
        dMeta.style.fontSize = "12px";
        dMeta.style.color = "#9ab0d1";
        dMeta.textContent =
          "Slot: " + selItem.slot + " | Source: " + (selItem.source || "manual") +
          (selItem.fittedBy ? " | Fitted by: " + selItem.fittedBy : "");
        detailPane.appendChild(dMeta);

        if (selItem.description || selItem.tooltip) {
          var dDesc = doc.createElement("div");
          dDesc.style.fontSize = "12px";
          dDesc.style.lineHeight = "1.45";
          dDesc.style.color = "#d6e2f3";
          dDesc.textContent = selItem.description || selItem.tooltip;
          detailPane.appendChild(dDesc);
        }

        if (selItem.tags && selItem.tags.length > 0) {
          var dTags = doc.createElement("div");
          dTags.style.display = "flex";
          dTags.style.flexWrap = "wrap";
          dTags.style.gap = "4px";
          for (var ti = 0; ti < selItem.tags.length; ti++) {
            var tb = doc.createElement("span");
            tb.className = "titsai-badge";
            tb.textContent = selItem.tags[ti];
            dTags.appendChild(tb);
          }
          detailPane.appendChild(dTags);
        }

        var btnCol = doc.createElement("div");
        btnCol.style.display = "flex";
        btnCol.style.flexWrap = "wrap";
        btnCol.style.gap = "8px";
        btnCol.style.marginTop = "auto";
        btnCol.style.paddingTop = "10px";
        btnCol.style.borderTop = "1px solid #3D5174";

        var isSelEq = Boolean(eqIdSet[selItem.id]);
        if (isSelEq) {
          var unBtn = doc.createElement("button");
          unBtn.type = "button";
          unBtn.className = "titsai-btn-secondary";
          unBtn.setAttribute("data-tits-ai-mod", "true");
          unBtn.setAttribute("data-tits-slot-unequip", activeSlotPopup);
          unBtn.textContent = "Unequip";
          unBtn.addEventListener("click", function () {
            store.unequipSlot(activeOwnerId, activeSlotPopup, { itemId: selItem.id });
            renderSlotInventoryContents();
            render();
          });
          btnCol.appendChild(unBtn);
        } else {
          var eqBtn = doc.createElement("button");
          eqBtn.type = "button";
          eqBtn.className = "titsai-btn-primary";
          eqBtn.setAttribute("data-tits-ai-mod", "true");
          eqBtn.setAttribute("data-tits-slot-equip-btn", selItem.id);
          eqBtn.textContent = activeOwnerId === "pc" ? "Equip" : "Request Equip";
          eqBtn.addEventListener("click", function () {
            if (activeOwnerId !== "pc") {
              lastCrewCheckResult = store.evaluateCrewOutfitChange({
                charId: activeOwnerId,
                toOutfit: selItem,
                ledger: ledger,
                requester: "pc",
              });
              if (lastCrewCheckResult.allowed) {
                store.equipItem(activeOwnerId, selItem.id, { slot: activeSlotPopup });
              }
            } else {
              store.equipItem(activeOwnerId, selItem.id, { slot: activeSlotPopup });
            }
            renderSlotInventoryContents();
            render();
          });
          btnCol.appendChild(eqBtn);

          if (selItem.source !== "vanilla") {
            var rmBtn = doc.createElement("button");
            rmBtn.type = "button";
            rmBtn.className = "titsai-btn-danger";
            rmBtn.setAttribute("data-tits-ai-mod", "true");
            rmBtn.textContent = "Delete Item";
            rmBtn.addEventListener("click", function () {
              store.removeItem(activeOwnerId, selItem.id);
              selectedGridItemId = null;
              renderSlotInventoryContents();
              render();
            });
            btnCol.appendChild(rmBtn);
          }
        }

        detailPane.appendChild(btnCol);
      }

      split.appendChild(gridPane);
      split.appendChild(detailPane);
      slotBodyHost.appendChild(split);
    }

    function openSlotInventoryModal(slot) {
      if (!doc || !slot) return null;
      closeUnlockModal();
      closeSlotModal();
      activeSlotPopup = slot;
      slotSearchQuery = "";
      slotShowAll = false;
      selectedGridItemId = null;

      var meta = SLOT_META[slot] || { label: slot, icon: "🎒" };

      var backdrop = doc.createElement("div");
      backdrop.className = "titsai-fullscreen-backdrop";
      backdrop.setAttribute("data-tits-ai-mod", "true");
      backdrop.setAttribute("data-tits-modal", "slot-inventory");
      backdrop.style.zIndex = "9730";
      backdrop.addEventListener("click", function (ev) {
        if (ev && ev.target === backdrop) closeSlotModal();
      });

      var modal = doc.createElement("div");
      modal.className = "titsai-fullscreen-window";
      modal.setAttribute("data-tits-ai-mod", "true");
      modal.style.width = "min(1040px, 94vw)";
      modal.style.height = "min(700px, 86vh)";

      var hdr = doc.createElement("div");
      hdr.className = "titsai-panel-hdr";
      var hdrTitle = doc.createElement("span");
      hdrTitle.textContent = meta.icon + " " + meta.label + " — Wardrobe Grid";
      var closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "titsai-btn-secondary";
      closeBtn.setAttribute("data-tits-ai-mod", "true");
      closeBtn.textContent = "✕ Close";
      closeBtn.addEventListener("click", closeSlotModal);
      hdr.appendChild(hdrTitle);
      hdr.appendChild(closeBtn);

      slotBodyHost = doc.createElement("div");
      slotBodyHost.style.padding = "12px 14px";
      slotBodyHost.style.display = "flex";
      slotBodyHost.style.flexDirection = "column";
      slotBodyHost.style.flex = "1";
      slotBodyHost.style.minHeight = "0";

      modal.appendChild(hdr);
      modal.appendChild(slotBodyHost);
      backdrop.appendChild(modal);

      installIsolation(backdrop);
      var host = getHost();
      if (host && typeof host.appendChild === "function") {
        host.appendChild(backdrop);
      }
      slotModalEl = backdrop;
      renderSlotInventoryContents();
      return backdrop;
    }

    // ---- Main Full-Screen MMORPG 10-Slot Wardrobe View ----

    function renderSlotTile(slot, ownerData) {
      var meta = SLOT_META[slot] || { label: slot, icon: "◻" };
      var eqItems = getSlotEquippedItems(ownerData, slot);
      var primaryItem = eqItems[0] || null;
      var lockedItem = null;
      for (var i = 0; i < eqItems.length; i++) {
        if (eqItems[i].lock && eqItems[i].lock.locked) {
          lockedItem = eqItems[i];
          break;
        }
      }

      var tile = doc.createElement("button");
      tile.type = "button";
      tile.className =
        "titsai-slot-tile" +
        (lockedItem ? " locked" : primaryItem ? "" : " empty");
      tile.setAttribute("data-tits-ai-mod", "true");
      tile.setAttribute("data-tits-wardrobe-slot", slot);
      if (lockedItem) {
        tile.setAttribute("data-tits-slot-unlock", slot);
      }

      var hdrLine = doc.createElement("div");
      hdrLine.style.display = "flex";
      hdrLine.style.justifyContent = "space-between";
      hdrLine.style.alignItems = "center";
      hdrLine.style.gap = "6px";

      var slotLbl = doc.createElement("span");
      slotLbl.style.fontSize = "11px";
      slotLbl.style.color = "#9ab0d1";
      slotLbl.style.fontWeight = "600";
      slotLbl.textContent = meta.icon + " " + meta.label;
      hdrLine.appendChild(slotLbl);

      if (lockedItem) {
        var lkBadge = doc.createElement("span");
        lkBadge.className = "titsai-badge titsai-badge-warn";
        lkBadge.textContent = "🔒 " + (lockedItem.lock.lockType || "LOCKED");
        hdrLine.appendChild(lkBadge);
      } else if (slot === "equippedPiercings" && eqItems.length > 1) {
        var cntBadge = doc.createElement("span");
        cntBadge.className = "titsai-badge";
        cntBadge.textContent = eqItems.length + " worn";
        hdrLine.appendChild(cntBadge);
      }

      var nameDiv = doc.createElement("div");
      nameDiv.style.fontSize = "14px";
      nameDiv.style.fontWeight = "700";
      if (!primaryItem) {
        nameDiv.style.color = "#7c91b0";
        nameDiv.textContent = "(Empty — click to equip)";
      } else if (slot === "equippedPiercings" && eqItems.length > 1) {
        nameDiv.textContent = eqItems.map(function (it) { return it.name; }).join(", ");
      } else {
        nameDiv.textContent = primaryItem.name;
      }

      tile.appendChild(hdrLine);
      tile.appendChild(nameDiv);

      if (primaryItem && (primaryItem.fittedBy || (primaryItem.tags && primaryItem.tags.length > 0))) {
        var metaDiv = doc.createElement("div");
        metaDiv.style.fontSize = "11px";
        metaDiv.style.color = "#9ab0d1";
        var parts = [];
        if (primaryItem.fittedBy) parts.push("fittedBy: " + primaryItem.fittedBy);
        if (primaryItem.tags && primaryItem.tags.length > 0) parts.push(primaryItem.tags.slice(0, 4).join(", "));
        metaDiv.textContent = parts.join(" · ");
        tile.appendChild(metaDiv);
      }

      tile.addEventListener("click", function () {
        if (lockedItem) {
          lastUnlockMessage = "";
          openUnlockModal(activeOwnerId, lockedItem);
        } else {
          openSlotInventoryModal(slot);
        }
      });

      return tile;
    }

    function render() {
      if (!doc || !rootEl || !bodyEl || !headerControlsEl) return;
      while (headerControlsEl.firstChild) {
        headerControlsEl.removeChild(headerControlsEl.firstChild);
      }
      while (bodyEl.firstChild) {
        bodyEl.removeChild(bodyEl.firstChild);
      }

      var store = getStore();
      var ledger = getLedger();
      var crewList = getCrewCandidates();

      // Header Controls: PC / Crew selector / Projection Toggle / + Add Item
      var pcBtn = doc.createElement("button");
      pcBtn.type = "button";
      pcBtn.className = activeOwnerId === "pc" ? "titsai-btn-primary" : "titsai-btn-secondary";
      pcBtn.setAttribute("data-tits-ai-mod", "true");
      pcBtn.setAttribute("data-tits-wardrobe-owner", "pc");
      pcBtn.textContent = "PC";
      pcBtn.addEventListener("click", function () {
        activeOwnerId = "pc";
        lastCrewCheckResult = null;
        render();
      });
      headerControlsEl.appendChild(pcBtn);

      var crewSelect = doc.createElement("select");
      crewSelect.setAttribute("data-tits-ai-mod", "true");
      crewSelect.setAttribute("data-tits-wardrobe-crew-select", "true");
      var defaultOpt = doc.createElement("option");
      defaultOpt.value = "";
      defaultOpt.textContent = "Crew (" + crewList.length + ")...";
      crewSelect.appendChild(defaultOpt);
      for (var c = 0; c < crewList.length; c++) {
        var opt = doc.createElement("option");
        opt.value = crewList[c].charId;
        opt.textContent = crewList[c].label;
        if (crewList[c].charId === activeOwnerId) opt.selected = true;
        crewSelect.appendChild(opt);
      }
      crewSelect.addEventListener("change", function () {
        if (crewSelect.value) {
          activeOwnerId = normalizeId(crewSelect.value);
          lastCrewCheckResult = null;
          render();
        }
      });
      headerControlsEl.appendChild(crewSelect);

      var projOn = store ? store.getUseWardrobeProjection() : true;
      var projBtn = doc.createElement("button");
      projBtn.type = "button";
      projBtn.className = projOn ? "titsai-btn-primary" : "titsai-btn-secondary";
      projBtn.setAttribute("data-tits-ai-mod", "true");
      projBtn.setAttribute("data-tits-wardrobe-projection", "true");
      projBtn.textContent = "Wardrobe Projection: " + (projOn ? "ON" : "OFF");
      projBtn.addEventListener("click", function () {
        if (store) {
          store.setUseWardrobeProjection(!store.getUseWardrobeProjection());
          render();
        }
      });
      headerControlsEl.appendChild(projBtn);

      var addGlobalBtn = doc.createElement("button");
      addGlobalBtn.type = "button";
      addGlobalBtn.className = "titsai-btn-secondary";
      addGlobalBtn.setAttribute("data-tits-ai-mod", "true");
      addGlobalBtn.textContent = "+ Add Custom Item";
      addGlobalBtn.addEventListener("click", function () {
        openAddItemModal("armor");
      });
      headerControlsEl.appendChild(addGlobalBtn);

      if (!store) {
        var noStore = doc.createElement("div");
        noStore.textContent = "WardrobeStore not initialized.";
        bodyEl.appendChild(noStore);
        return;
      }

      var ownerData = store.getOwnerWardrobe(activeOwnerId);

      // 3-Column MMORPG Paperdoll Layout
      var paperdoll = doc.createElement("div");
      paperdoll.className = "titsai-mmorpg-paperdoll";

      // Left Column: 5 Core Apparel / Defense Slots
      var leftCol = doc.createElement("div");
      leftCol.className = "titsai-slot-col";
      var leftHdr = doc.createElement("div");
      leftHdr.style.fontWeight = "700";
      leftHdr.style.fontSize = "12px";
      leftHdr.style.color = "#b7c7e0";
      leftHdr.textContent = "Apparel & Defense (5 Slots)";
      leftCol.appendChild(leftHdr);
      for (var cs = 0; cs < CORE_SLOTS.length; cs++) {
        leftCol.appendChild(renderSlotTile(CORE_SLOTS[cs], ownerData));
      }

      // Center Column: Character Summary / Presets / Crew Check / Lock Summary
      var centerCol = doc.createElement("div");
      centerCol.className = "titsai-pane";
      centerCol.style.gap = "12px";

      var ownerTitle = doc.createElement("div");
      ownerTitle.style.fontSize = "18px";
      ownerTitle.style.fontWeight = "700";
      ownerTitle.style.textAlign = "center";
      ownerTitle.textContent = activeOwnerId === "pc" ? "Player Character" : activeOwnerId.toUpperCase();
      centerCol.appendChild(ownerTitle);

      var totalRegistered = Object.keys(ownerData.items || {}).length;
      var lockCount = 0;
      for (var si = 0; si < ALL_SLOTS.length; si++) {
        var eq = getSlotEquippedItems(ownerData, ALL_SLOTS[si]);
        for (var q = 0; q < eq.length; q++) {
          if (eq[q].lock && eq[q].lock.locked) lockCount++;
        }
      }

      var statsLine = doc.createElement("div");
      statsLine.style.textAlign = "center";
      statsLine.style.fontSize = "12px";
      statsLine.style.color = "#9ab0d1";
      statsLine.textContent =
        "Registered Items: " + totalRegistered + " | Locked Slots: " + lockCount;
      centerCol.appendChild(statsLine);

      var hintP = doc.createElement("div");
      hintP.style.fontSize = "12px";
      hintP.style.color = "#b7c7e0";
      hintP.style.textAlign = "center";
      hintP.style.lineHeight = "1.4";
      hintP.textContent =
        "Click an unlocked slot to open the Wardrobe Grid Popup. Click a 🔒 locked slot to inspect & attempt Hack / Lockpick / Force.";
      centerCol.appendChild(hintP);

      if (activeOwnerId === "pc") {
        // PC Outfit Presets
        var presets = store.listPresets();
        var presetBox = doc.createElement("div");
        presetBox.style.padding = "10px";
        presetBox.style.background = "#232c3d";
        presetBox.style.border = "1px solid #3D5174";
        presetBox.style.borderRadius = "8px";
        presetBox.style.display = "flex";
        presetBox.style.flexDirection = "column";
        presetBox.style.gap = "8px";

        var pHdr = doc.createElement("div");
        pHdr.style.fontWeight = "700";
        pHdr.style.fontSize = "12px";
        pHdr.textContent = "Outfit Presets (" + presets.length + ")";
        presetBox.appendChild(pHdr);

        var presetSel = doc.createElement("select");
        presetSel.setAttribute("data-tits-ai-mod", "true");
        presetSel.setAttribute("data-tits-wardrobe-preset-select", "true");
        var pEmpty = doc.createElement("option");
        pEmpty.value = "";
        pEmpty.textContent = "Select Preset...";
        presetSel.appendChild(pEmpty);
        for (var pi = 0; pi < presets.length; pi++) {
          var po = doc.createElement("option");
          po.value = presets[pi].name;
          po.textContent = presets[pi].name;
          presetSel.appendChild(po);
        }
        presetBox.appendChild(presetSel);

        var presetNameInput = doc.createElement("input");
        presetNameInput.type = "text";
        presetNameInput.placeholder = "New preset name...";
        presetNameInput.setAttribute("data-tits-ai-mod", "true");
        presetNameInput.setAttribute("data-tits-wardrobe-preset-input", "true");
        presetBox.appendChild(presetNameInput);

        var pBtnRow = doc.createElement("div");
        pBtnRow.style.display = "flex";
        pBtnRow.style.gap = "6px";

        var applyPBtn = doc.createElement("button");
        applyPBtn.type = "button";
        applyPBtn.className = "titsai-btn-primary";
        applyPBtn.setAttribute("data-tits-ai-mod", "true");
        applyPBtn.style.flex = "1";
        applyPBtn.textContent = "Apply";
        applyPBtn.addEventListener("click", function () {
          if (presetSel.value) {
            store.applyPreset(presetSel.value);
            render();
          }
        });

        var savePBtn = doc.createElement("button");
        savePBtn.type = "button";
        savePBtn.className = "titsai-btn-secondary";
        savePBtn.setAttribute("data-tits-ai-mod", "true");
        savePBtn.style.flex = "1";
        savePBtn.textContent = "+ Save";
        savePBtn.addEventListener("click", function () {
          var nm = String(presetNameInput.value || presetSel.value || "").trim();
          if (nm) {
            store.savePreset(nm);
            render();
          }
        });

        var delPBtn = doc.createElement("button");
        delPBtn.type = "button";
        delPBtn.className = "titsai-btn-danger";
        delPBtn.setAttribute("data-tits-ai-mod", "true");
        delPBtn.textContent = "Del";
        delPBtn.addEventListener("click", function () {
          if (presetSel.value) {
            store.deletePreset(presetSel.value);
            render();
          }
        });

        pBtnRow.appendChild(applyPBtn);
        pBtnRow.appendChild(savePBtn);
        pBtnRow.appendChild(delPBtn);
        presetBox.appendChild(pBtnRow);
        centerCol.appendChild(presetBox);
      } else {
        // Crew Relation 3 Metrics + Conditional Outfit Change Request
        var dyn = ledger && typeof ledger.getDynamicProfile === "function"
          ? ledger.getDynamicProfile(activeOwnerId)
          : null;
        var imp = dyn ? dyn.impression : 0;
        var cred = dyn ? dyn.credibility : 0;
        var def = dyn ? dyn.deference : 0;

        var crewBox = doc.createElement("div");
        crewBox.style.padding = "10px";
        crewBox.style.background = "#232c3d";
        crewBox.style.borderRadius = "8px";
        crewBox.style.border = "1px solid #3D5174";
        crewBox.style.display = "flex";
        crewBox.style.flexDirection = "column";
        crewBox.style.gap = "8px";

        var relLine = doc.createElement("div");
        relLine.setAttribute("data-tits-crew-relations", "true");
        relLine.style.fontSize = "12px";
        relLine.textContent =
          "Relation Metrics — Impression: " + imp + " | Credibility: " + cred + " | Deference: " + def;
        crewBox.appendChild(relLine);

        var targetItemSel = doc.createElement("select");
        targetItemSel.setAttribute("data-tits-ai-mod", "true");
        targetItemSel.setAttribute("data-tits-crew-outfit-select", "true");
        var itemKeys = Object.keys(ownerData.items || {});
        if (itemKeys.length === 0) {
          var noOpt = doc.createElement("option");
          noOpt.value = "";
          noOpt.textContent = "(Register an outfit first)";
          targetItemSel.appendChild(noOpt);
        } else {
          for (var ik = 0; ik < itemKeys.length; ik++) {
            var itObj = ownerData.items[itemKeys[ik]];
            var io = doc.createElement("option");
            io.value = itObj.id;
            io.textContent = itObj.name + " [" + itObj.slot + "]";
            targetItemSel.appendChild(io);
          }
        }
        crewBox.appendChild(targetItemSel);

        var reqBtn = doc.createElement("button");
        reqBtn.type = "button";
        reqBtn.className = "titsai-btn-primary";
        reqBtn.setAttribute("data-tits-ai-mod", "true");
        reqBtn.setAttribute("data-tits-crew-request-btn", "true");
        reqBtn.textContent = "Request Outfit Change";
        reqBtn.addEventListener("click", function () {
          var chosen = ownerData.items[targetItemSel.value] || {
            name: "Requested Outfit",
            slot: "armor",
            tags: [],
          };
          lastCrewCheckResult = store.evaluateCrewOutfitChange({
            charId: activeOwnerId,
            toOutfit: chosen,
            ledger: ledger,
            requester: "pc",
          });
          if (lastCrewCheckResult.allowed && chosen && chosen.id) {
            store.equipItem(activeOwnerId, chosen.id);
          }
          render();
        });
        crewBox.appendChild(reqBtn);

        if (lastCrewCheckResult) {
          var checkResEl = doc.createElement("div");
          checkResEl.setAttribute("data-tits-crew-check-result", "true");
          checkResEl.style.fontSize = "12px";
          checkResEl.style.color = lastCrewCheckResult.allowed ? "#9ff0b8" : "#ff9b9b";
          checkResEl.textContent =
            "[" +
            String(lastCrewCheckResult.decision || "").toUpperCase() +
            "] " +
            (lastCrewCheckResult.reason || "");
          crewBox.appendChild(checkResEl);
        }

        centerCol.appendChild(crewBox);
      }

      // Right Column: 5 Extended Equipment Slots
      var rightCol = doc.createElement("div");
      rightCol.className = "titsai-slot-col";
      var rightHdr = doc.createElement("div");
      rightHdr.style.fontWeight = "700";
      rightHdr.style.fontSize = "12px";
      rightHdr.style.color = "#b7c7e0";
      rightHdr.textContent = "Weapons, Implants & Piercings (5 Slots)";
      rightCol.appendChild(rightHdr);
      for (var es = 0; es < EXTENDED_SLOTS.length; es++) {
        rightCol.appendChild(renderSlotTile(EXTENDED_SLOTS[es], ownerData));
      }

      paperdoll.appendChild(leftCol);
      paperdoll.appendChild(centerCol);
      paperdoll.appendChild(rightCol);
      bodyEl.appendChild(paperdoll);
    }

    function buildDom() {
      if (!doc || rootEl) return rootEl;
      if (HudToolbar && typeof HudToolbar.ensureBaseStyles === "function") {
        HudToolbar.ensureBaseStyles(doc);
      }

      rootEl = doc.createElement("div");
      rootEl.className = "titsai-fullscreen-backdrop";
      rootEl.setAttribute("data-tits-ai-mod", "true");
      rootEl.setAttribute("data-tits-ai-role", "wardrobe-drawer");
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
      title.textContent = "👗 Wardrobe & Equipment (Alt+W)";

      headerControlsEl = doc.createElement("div");
      headerControlsEl.style.display = "flex";
      headerControlsEl.style.flexWrap = "wrap";
      headerControlsEl.style.alignItems = "center";
      headerControlsEl.style.gap = "6px";
      headerControlsEl.style.marginLeft = "auto";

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
      hdr.appendChild(headerControlsEl);
      hdr.appendChild(closeBtn);

      bodyEl = doc.createElement("div");
      bodyEl.style.padding = "16px";
      bodyEl.style.overflowY = "auto";
      bodyEl.style.flex = "1";
      bodyEl.style.minHeight = "0";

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

    function closeTopSubmodal() {
      if (addModalEl) {
        closeAddModal();
        return true;
      }
      if (unlockModalEl) {
        closeUnlockModal();
        return true;
      }
      if (slotModalEl) {
        closeSlotModal();
        return true;
      }
      return false;
    }

    function show(ownerId) {
      if (!rootEl) buildDom();
      if (ownerId) activeOwnerId = normalizeId(ownerId);
      visible = true;
      if (rootEl && rootEl.style) rootEl.style.display = "flex";
      render();
    }

    function hide() {
      visible = false;
      closeAddModal();
      closeSlotModal();
      closeUnlockModal();
      if (rootEl && rootEl.style) rootEl.style.display = "none";
    }

    function toggle() {
      if (visible) hide();
      else show();
    }

    function destroy() {
      closeAddModal();
      closeSlotModal();
      closeUnlockModal();
      if (removeIsolation) {
        removeIsolation();
        removeIsolation = null;
      }
      if (rootEl && rootEl.parentNode && typeof rootEl.parentNode.removeChild === "function") {
        rootEl.parentNode.removeChild(rootEl);
      }
      rootEl = null;
      headerControlsEl = null;
      bodyEl = null;
      visible = false;
    }

    return {
      mount: buildDom,
      show: show,
      hide: hide,
      toggle: toggle,
      render: render,
      isVisible: function () {
        return visible;
      },
      setActiveOwner: function (id) {
        activeOwnerId = normalizeId(id);
        if (visible) render();
      },
      getActiveOwner: function () {
        return activeOwnerId;
      },
      openSlotInventoryModal: openSlotInventoryModal,
      closeSlotModal: closeSlotModal,
      openUnlockModal: openUnlockModal,
      closeUnlockModal: closeUnlockModal,
      closeTopSubmodal: closeTopSubmodal,
      destroy: destroy,
      getRootElement: function () {
        return rootEl;
      },
    };
  }

  return {
    createWardrobeDrawer: createWardrobeDrawer,
  };
});
