(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.ChatOverlay = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STYLES = `
    .coc2ai-launcher {
      position: fixed;
      right: 14px;
      bottom: 14px;
      z-index: 99980;
      display: flex;
      gap: 6px;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    .coc2ai-pill {
      background: rgba(20, 24, 34, 0.92);
      color: #f0d28c;
      border: 1px solid rgba(212, 175, 55, 0.55);
      border-radius: 999px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 3px 12px rgba(0, 0, 0, 0.45);
    }
    .coc2ai-pill:hover {
      background: rgba(34, 41, 58, 0.98);
    }
    .coc2ai-bar {
      position: fixed;
      left: 50%;
      bottom: 14px;
      transform: translateX(-50%);
      width: min(860px, calc(100vw - 28px));
      z-index: 99985;
      background: rgba(16, 19, 27, 0.96);
      color: #e9edf5;
      border: 1px solid rgba(212, 175, 55, 0.55);
      border-radius: 10px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.65);
      padding: 10px 12px;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      display: none;
      flex-direction: column;
      gap: 8px;
    }
    .coc2ai-bar.open {
      display: flex;
    }
    .coc2ai-bar-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .coc2ai-chips {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .coc2ai-chip {
      background: rgba(212, 175, 55, 0.16);
      border: 1px solid rgba(212, 175, 55, 0.45);
      color: #f4dc9b;
      border-radius: 999px;
      padding: 2px 9px;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .coc2ai-chip button {
      background: none;
      border: none;
      color: #f4dc9b;
      cursor: pointer;
      padding: 0;
      font-size: 13px;
      line-height: 1;
    }
    .coc2ai-invite-select {
      background: #1d2332;
      color: #dbe3f0;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 6px;
      padding: 3px 6px;
      font-size: 12px;
      max-width: 170px;
    }
    .coc2ai-bar-actions {
      display: flex;
      gap: 6px;
      align-items: center;
    }
    .coc2ai-btn {
      background: #252d40;
      color: #e9edf5;
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 6px;
      padding: 5px 10px;
      font-size: 12px;
      cursor: pointer;
    }
    .coc2ai-btn:hover {
      background: #313c54;
    }
    .coc2ai-btn.primary {
      background: #b68c2e;
      color: #10131b;
      border-color: #d4af37;
      font-weight: 700;
    }
    .coc2ai-btn.primary:hover {
      background: #cca03a;
    }
    .coc2ai-btn.danger {
      background: #5a2229;
      border-color: #9e3d49;
    }
    .coc2ai-input-row {
      display: flex;
      gap: 8px;
      align-items: flex-end;
    }
    .coc2ai-textarea {
      flex: 1;
      min-height: 40px;
      max-height: 120px;
      resize: vertical;
      background: #10141f;
      color: #f2f5fa;
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 13px;
      font-family: inherit;
      outline: none;
    }
    .coc2ai-textarea:focus {
      border-color: #d4af37;
    }
    .coc2ai-status {
      font-size: 11px;
      color: #9aa7bd;
      display: flex;
      justify-content: space-between;
    }
    .coc2ai-status .err {
      color: #ff8c94;
    }
  `;

  class ChatOverlay {
    constructor({
      win,
      uiAdapter,
      sceneDetector,
      session,
      residentStore,
      worldLedger,
      worldSim,
      underfortMap,
      onOpenSettings,
    }) {
      this.win = win || window;
      this.uiAdapter = uiAdapter;
      this.sceneDetector = sceneDetector;
      this.session = session;
      this.residentStore = residentStore || null;
      this.worldLedger = worldLedger || null;
      this.worldSim = worldSim || null;
      this.underfortMap = underfortMap || null;
      this.onOpenSettings = onOpenSettings || (() => {});
      this._open = false;
      this._inputRole = "user"; // "user" (Chat) | "system" (System / Director)
      this._el = null;
      this._launcher = null;
      this._proposalEl = null;
      this._echoModalEl = null;
    }

    mount() {
      const doc = this.win.document;
      if (!doc || doc.getElementById("coc2ai-chat-style")) return;

      const style = doc.createElement("style");
      style.id = "coc2ai-chat-style";
      style.textContent = STYLES;
      doc.head.appendChild(style);

      // Subtle floating launcher pills
      const launcher = doc.createElement("div");
      launcher.className = "coc2ai-launcher";
      launcher.setAttribute("data-coc2-ai-mod", "true");
      launcher.innerHTML = `
        <button type="button" class="coc2ai-pill" data-act="npc-first" title="Let the present NPC initiate AI dialogue first">💬 NPC First</button>
        <button type="button" class="coc2ai-pill" data-act="toggle-chat">AI Talk (F8)</button>
        <button type="button" class="coc2ai-pill" data-act="open-settings">⚙ (F9)</button>
      `;
      launcher.addEventListener("click", (e) => {
        const act = e.target?.getAttribute("data-act");
        if (act === "toggle-chat") this.toggle();
        if (act === "npc-first") {
          this.open();
          this.handleNpcFirst();
        }
        if (act === "open-settings") this.onOpenSettings();
      });
      doc.body.appendChild(launcher);
      this._launcher = launcher;

      // Bottom chat bar
      const bar = doc.createElement("div");
      bar.className = "coc2ai-bar";
      bar.setAttribute("data-coc2-ai-mod", "true");
      bar.innerHTML = `
        <div class="coc2ai-bar-top">
          <div class="coc2ai-chips" data-role="chips"></div>
          <div class="coc2ai-bar-actions">
            <button type="button" class="coc2ai-btn" data-act="npc-first" title="Let the NPC speak first based on scene, Marks, quests & memories">💬 NPC First</button>
            <button type="button" class="coc2ai-btn" data-act="redetect" title="Re-detect active speaker(s) from current scene">↻</button>
            <select class="coc2ai-invite-select" data-role="invite" title="Invite another character">
              <option value="">+ Invite NPC...</option>
            </select>
            <button type="button" class="coc2ai-btn" data-act="finish" title="Summarize to Scoped Memory and return to game">Finish</button>
            <button type="button" class="coc2ai-btn" data-act="return" title="Restore original game screen immediately">Return</button>
            <button type="button" class="coc2ai-btn" data-act="settings">⚙</button>
          </div>
        </div>
        <div class="coc2ai-input-row">
          <button type="button" class="coc2ai-btn" data-act="toggle-role" title="Switch message prompt type between Chat (user) and System (system / OOC / scene direction)" style="min-width:86px;height:40px;font-weight:700;">💬 Chat</button>
          <textarea class="coc2ai-textarea" data-role="input" rows="2" placeholder="Speak or act... (Enter to send, Shift+Enter for newline)"></textarea>
          <button type="button" class="coc2ai-btn primary" data-act="send">Send</button>
          <button type="button" class="coc2ai-btn danger" data-act="cancel" style="display:none;">Cancel</button>
        </div>
        <div class="coc2ai-status" data-role="status">
          <span data-role="status-text">Ready</span>
          <span>F8: Toggle | F9: Settings & Dynamic Profile</span>
        </div>
      `;

      // Prevent CoC2 hotkeys from firing while typing inside the chat bar
      bar.addEventListener("keydown", (e) => {
        if (e.key !== "F8" && e.key !== "F9") {
          e.stopPropagation();
        }
      });
      bar.addEventListener("keyup", (e) => e.stopPropagation());
      bar.addEventListener("keypress", (e) => e.stopPropagation());

      const input = bar.querySelector('[data-role="input"]');
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          this.handleSend();
        }
      });

      const invite = bar.querySelector('[data-role="invite"]');
      invite.addEventListener("change", () => {
        const val = invite.value;
        if (!val) return;
        const label = invite.options[invite.selectedIndex]?.textContent || val;
        const actor = { charId: val, displayName: label.replace(/^\[.*?\]\s*/, "") };
        if (this.session.status === "idle" || !this.session.participants.length) {
          this.session.startSession([actor]);
          this.uiAdapter.captureAndEnterDialogue([actor]);
        } else {
          this.session.addParticipant(actor);
        }
        invite.value = "";
        this.syncState();
      });

      bar.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-act]");
        if (!btn) return;
        const act = btn.getAttribute("data-act");
        if (act === "send") this.handleSend();
        else if (act === "toggle-role") this.toggleInputRole();
        else if (act === "npc-first") this.handleNpcFirst();
        else if (act === "cancel") this.session.cancelGeneration();
        else if (act === "return") this.handleReturn(false);
        else if (act === "finish") this.handleReturn(true);
        else if (act === "settings") this.onOpenSettings();
        else if (act === "redetect") this.handleRedetect();
        else if (act === "remove-chip") {
          const cid = btn.getAttribute("data-char-id");
          if (cid) {
            this.session.removeParticipant(cid);
            this.syncState();
          }
        }
      });

      doc.body.appendChild(bar);
      this._el = bar;

      this.session.onStateChange = () => this.syncState();
    }

    isOpen() {
      return this._open;
    }

    open() {
      const avail = this.sceneDetector.getAvailability(this.uiAdapter);
      if (!avail.allowed) {
        this._setStatus(avail.reason, true);
        if (this._el) {
          this._el.classList.add("open");
          this._open = true;
        }
        return;
      }

      if (this.session.status === "idle") {
        const speakers = this.sceneDetector.detectCurrentSpeakers();
        if (speakers.length) {
          this.session.startSession(speakers);
          this.uiAdapter.captureAndEnterDialogue(speakers);
        }
      }

      this._populateInviteSelect();
      this._open = true;
      this._el.classList.add("open");
      if (this._launcher) this._launcher.style.display = "none";
      this.syncState();

      if (!this.session.participants.length) {
        this._setStatus(
          "No NPC or party companion detected here — use '+ Invite NPC...' to pick someone to talk to.",
          false
        );
      }

      const input = this._el.querySelector('[data-role="input"]');
      if (input) input.focus();
    }

    handleRedetect() {
      const speakers = this.sceneDetector.detectCurrentSpeakers();
      if (speakers.length) {
        this.session.startSession(speakers);
        this.uiAdapter.captureAndEnterDialogue(speakers);
        this.syncState();
      } else {
        this._setStatus("No NPC or party companion detected in this scene.", true);
      }
    }

    close() {
      this._open = false;
      if (this._el) this._el.classList.remove("open");
      if (this._launcher) this._launcher.style.display = "flex";
    }

    toggle() {
      if (this._open) this.close();
      else this.open();
    }

    _populateInviteSelect() {
      const select = this._el?.querySelector('[data-role="invite"]');
      if (!select) return;
      const list = this.sceneDetector.getInvitableCharacters();
      select.innerHTML = `<option value="">+ Invite NPC...</option>`;
      for (const item of list) {
        const opt = this.win.document.createElement("option");
        opt.value = item.charId;
        opt.textContent = `[${item.group}] ${item.displayName}`;
        select.appendChild(opt);
      }
    }

    _setStatus(text, isError = false) {
      const el = this._el?.querySelector('[data-role="status-text"]');
      if (!el) return;
      el.textContent = text;
      el.className = isError ? "err" : "";
    }

    syncState() {
      if (!this._el) return;
      const chipsEl = this._el.querySelector('[data-role="chips"]');
      const sendBtn = this._el.querySelector('[data-act="send"]');
      const cancelBtn = this._el.querySelector('[data-act="cancel"]');
      const isGen = this.session.status === "generating";

      chipsEl.innerHTML = "";
      for (const p of this.session.participants) {
        const chip = this.win.document.createElement("span");
        chip.className = "coc2ai-chip";
        chip.textContent = p.displayName || p.charId;
        if (this.session.participants.length > 1) {
          const rm = this.win.document.createElement("button");
          rm.type = "button";
          rm.textContent = "×";
          rm.setAttribute("data-act", "remove-chip");
          rm.setAttribute("data-char-id", p.charId);
          chip.appendChild(rm);
        }
        chipsEl.appendChild(chip);
      }

      if (sendBtn) sendBtn.style.display = isGen ? "none" : "inline-block";
      if (cancelBtn) cancelBtn.style.display = isGen ? "inline-block" : "none";

      if (isGen) {
        this._setStatus("Generating response...");
      } else if (this.session.lastError) {
        this._setStatus(`Error: ${this.session.lastError}`, true);
      } else {
        const diag = this.session.lastDiagnostics;
        const tok = diag ? ` · ~${diag.estimatedSystemTokens} sys tokens` : "";
        this._setStatus(`Turns: ${Math.floor(this.session.sessionTurns.length / 2)}${tok}`);
      }
    }

    toggleInputRole() {
      this._inputRole = this._inputRole === "system" ? "user" : "system";
      this._syncRoleButton();
      const input = this._el?.querySelector('[data-role="input"]');
      if (input) input.focus();
    }

    _syncRoleButton() {
      if (!this._el) return;
      const btn = this._el.querySelector('[data-act="toggle-role"]');
      const input = this._el.querySelector('[data-role="input"]');
      const isSys = this._inputRole === "system";
      if (btn) {
        btn.textContent = isSys ? "⚙ System" : "💬 Chat";
        btn.style.background = isSys ? "rgba(116,58,176,0.5)" : "#252d40";
        btn.style.borderColor = isSys ? "rgba(210,145,255,0.8)" : "rgba(255,255,255,0.18)";
        btn.style.color = isSys ? "#f2dcff" : "#e9edf5";
      }
      if (input) {
        input.placeholder = isSys
          ? "System / Director / OOC prompt (sent as role: system)... (Enter to send)"
          : "Speak or act... (Enter to send, Shift+Enter for newline)";
        input.style.borderColor = isSys ? "rgba(210,145,255,0.65)" : "rgba(255,255,255,0.18)";
      }
    }

    async handleSend() {
      const input = this._el?.querySelector('[data-role="input"]');
      if (!input) return;
      const text = input.value.trim();
      if (!text) return;

      if (!this.session.participants.length) {
        const speakers = this.sceneDetector.detectCurrentSpeakers();
        if (speakers.length) {
          this.session.startSession(speakers);
          this.uiAdapter.captureAndEnterDialogue(speakers);
          this.syncState();
        } else {
          this._setStatus("No speaker selected — pick someone from '+ Invite NPC...' first.", true);
          return;
        }
      }

      const role = this._inputRole === "system" ? "system" : "user";
      const isSystem = role === "system";
      input.value = "";
      this.uiAdapter.appendTurn({
        speaker: isSystem ? "⚙ System" : (this.win.pc && this.win.pc.name) || "You",
        text,
        isPlayer: !isSystem,
        isSystem,
      });

      const res = await this.session.sendUserTurn(text, { role });
      if (res.ok) {
        this.uiAdapter.appendTurn({
          speaker: res.speaker,
          text: res.text,
          isPlayer: false,
        });
        if (res.truncated) {
          this.uiAdapter.appendSystemNotice(
            "Response reached max output tokens. Increase Max Output in F9 Settings if needed."
          );
        }
      } else if (!res.stale && res.error) {
        this.uiAdapter.appendSystemNotice(`Error: ${res.error}`);
      }
      this.syncState();
      input.focus();
    }

    async handleNpcFirst() {
      if (!this.session.participants.length) {
        const speakers = this.sceneDetector.detectCurrentSpeakers();
        if (speakers.length) {
          this.session.startSession(speakers);
          this.uiAdapter.captureAndEnterDialogue(speakers);
          this.syncState();
        } else {
          this._setStatus("No speaker detected — pick someone from '+ Invite NPC...' first.", true);
          return;
        }
      }
      const res = await this.session.requestProactiveGreeting();
      if (res.ok) {
        this.uiAdapter.appendTurn({
          speaker: res.speaker,
          text: res.text,
          isPlayer: false,
        });
      } else if (!res.stale && res.error) {
        this.uiAdapter.appendSystemNotice(`Error: ${res.error}`);
      }
      this.syncState();
    }

    async handleReturn(summarize) {
      if (summarize) {
        this._setStatus("Summarizing conversation into Scoped Memory...");
      }
      const res = await this.session.finishSession({ summarize });
      this.uiAdapter.restoreSnapshot();
      this.close();
      const residencyProposals =
        res && Array.isArray(res.residencyProposals) && res.residencyProposals.length
          ? res.residencyProposals
          : res && res.residencyProposal
            ? [res.residencyProposal]
            : [];
      const ledgerProposals =
        res && Array.isArray(res.ledgerProposals) ? res.ledgerProposals : [];
      const authorityProposals =
        res && Array.isArray(res.authorityProposals) ? res.authorityProposals : [];
      const corruptionProposals =
        res && Array.isArray(res.corruptionProposals) ? res.corruptionProposals : [];
      const npcRelationUpdates =
        res && Array.isArray(res.npcRelationUpdates) ? res.npcRelationUpdates : [];

      if (
        (residencyProposals.length ||
          ledgerProposals.length ||
          authorityProposals.length ||
          corruptionProposals.length ||
          npcRelationUpdates.length) &&
        this.win.document
      ) {
        this.showUnifiedProposals({
          residencyProposals,
          ledgerProposals,
          authorityProposals,
          corruptionProposals,
          npcRelationUpdates,
        });
      }
    }

    openWithSpeakers(speakers, { confrontationContext = null } = {}) {
      if (!speakers || !speakers.length) return this.open();
      this.session.startSession(speakers, { confrontationContext });
      this.uiAdapter.captureAndEnterDialogue(speakers);
      this._populateInviteSelect();
      this._open = true;
      this._el.classList.add("open");
      if (this._launcher) this._launcher.style.display = "none";
      this.syncState();
      const input = this._el.querySelector('[data-role="input"]');
      if (input) input.focus();
    }

    async openConfrontation(roster, confrontationContext) {
      if (!Array.isArray(roster) || !roster.length) return;
      this.openWithSpeakers(roster, { confrontationContext });
      const res = await this.session.requestProactiveGreeting({ confrontationContext });
      if (res.ok) {
        this.uiAdapter.appendTurn({
          speaker: res.speaker,
          text: res.text,
          isPlayer: false,
        });
      } else if (!res.stale && res.error) {
        this.uiAdapter.appendSystemNotice(`Error: ${res.error}`);
      }
      this.syncState();
    }

    /**
     * Phase E: 3rd-Person Unseen Off-Screen Event ("Echo Vignette") Modal.
     * Lets the player generate a 3rd-person retrospective scene of what happened while away,
     * optionally imprint it into participating NPCs' Scoped Memory, or step into present AI Talk.
     */
    openEchoModal(events) {
      const doc = this.win && this.win.document;
      if (!doc) return;
      const list = Array.isArray(events) ? events.filter(Boolean) : events ? [events] : [];
      if (!list.length) return;

      if (this._echoModalEl) this._echoModalEl.remove();

      const escHtml = (s) =>
        String(s || "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");

      let selectedIdx = 0;
      let generatedById = {};

      const backdrop = doc.createElement("div");
      backdrop.setAttribute("data-coc2-ai-mod", "true");
      backdrop.style.cssText =
        "position:fixed;inset:0;z-index:99994;background:rgba(7,6,14,0.82);" +
        "display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;";

      const dialog = doc.createElement("div");
      dialog.setAttribute("data-coc2-ai-mod", "true");
      dialog.style.cssText =
        "width:min(760px,calc(100vw - 28px));max-height:min(640px,calc(100vh - 36px));" +
        "background:#161322;color:#efeaf8;border:1px solid rgba(206,132,255,0.62);border-radius:12px;" +
        "box-shadow:0 20px 60px rgba(0,0,0,0.85);display:flex;flex-direction:column;overflow:hidden;";
      backdrop.appendChild(dialog);

      backdrop.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        } else {
          e.stopPropagation();
        }
      });
      backdrop.addEventListener("keyup", (e) => e.stopPropagation());
      backdrop.addEventListener("keypress", (e) => e.stopPropagation());
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) close();
      });

      const close = () => {
        backdrop.remove();
        this._echoModalEl = null;
      };

      const render = () => {
        if (!list.length) {
          close();
          return;
        }
        if (selectedIdx >= list.length) selectedIdx = list.length - 1;
        const cur = list[selectedIdx] || list[0];
        const generated = generatedById[cur.id] || "";
        const kindLabels = {
          conspiracy: "🩸 Conspiracy Milestone",
          corruption: "🟣 Demonic Temptation",
          intimate: "💕 Intimate Tryst",
          flirt: "💋 Flirty Dare",
          comedy: "🎭 Playful Chaos",
          rivalry: "⚡ Jealous Clash",
          social: "💬 Autonomous Interaction",
        };
        const kindTag = kindLabels[cur.kind] || "💬 Autonomous Interaction";
        const partNames = (cur.participants || []).map((p) => p.displayName || p.charId).join(", ");

        dialog.innerHTML = `
          <div style="padding:11px 16px;background:#201a33;border-bottom:1px solid rgba(255,255,255,0.1);display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span style="font-weight:700;color:#e6b8ff;font-size:15px;">👁️ Unseen Past Scene — 3rd-Person Echo Vignette</span>
            <div style="display:flex;gap:6px;">
              <button type="button" class="coc2ai-btn danger" data-echo-act="delete" title="Remove this event without viewing">🗑 Delete</button>
              ${list.length > 1 ? `<button type="button" class="coc2ai-btn danger" data-echo-act="clear-room" title="Remove all past events in this room">Clear Room</button>` : ""}
              <button type="button" class="coc2ai-btn" data-echo-act="close">Close</button>
            </div>
          </div>
          <div style="padding:14px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:10px;font-size:13px;">
            ${
              list.length > 1
                ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                    ${list
                      .slice(0, 8)
                      .map(
                        (ev, i) =>
                          `<button type="button" class="coc2ai-btn ${i === selectedIdx ? "primary" : ""}" data-echo-idx="${i}">
                            ${ev.viewed ? "" : "• "}${escHtml(ev.gameTime)} (${escHtml(ev.kind)})
                          </button>`
                      )
                      .join("")}
                  </div>`
                : ""
            }
            <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(206,132,255,0.28);border-radius:8px;padding:10px 12px;">
              <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:12px;color:#cbb8e6;">
                <span><strong>${kindTag}</strong> · ${escHtml(cur.roomName)} · ${escHtml(cur.gameTime)}</span>
                <span>Participants: <strong>${escHtml(partNames || "Unknown")}</strong></span>
              </div>
              <div style="margin-top:6px;color:#f5effd;">${escHtml(cur.summary)}</div>
              ${cur.detail ? `<div style="margin-top:4px;font-size:12px;color:#b2a4ca;">${escHtml(cur.detail)}</div>` : ""}
            </div>

            <div style="min-height:150px;background:#0f0d19;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:12px 14px;line-height:1.65;white-space:pre-wrap;" data-role="echo-prose">
              ${
                generated
                  ? escHtml(generated)
                  : `<span style="color:#9a8eb3;font-style:italic;">Click <strong>✨ Generate 3rd-Person Flashback</strong> to render what unfolded here while the Champion was away.</span>`
              }
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <span style="font-size:12px;color:#bfaee0;" data-role="echo-status">
                ${cur.imprinted ? "📌 Imprinted into participating NPCs' Scoped Memory." : "3rd-person POV — the Champion was not present during this scene."}
              </span>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="coc2ai-btn primary" data-echo-act="generate">${generated ? "↻ Regenerate Scene" : "✨ Generate 3rd-Person Flashback"}</button>
                <button type="button" class="coc2ai-btn" data-echo-act="imprint" ${cur.imprinted ? "disabled" : ""}>${cur.imprinted ? "📌 Imprinted ✓" : "📌 Imprint to NPC Memory"}</button>
                <button type="button" class="coc2ai-btn" data-echo-act="continue">💬 Continue in Present (AI Talk)</button>
              </div>
            </div>
          </div>
        `;

        dialog.querySelector('[data-echo-act="close"]').addEventListener("click", close);
        dialog.querySelector('[data-echo-act="delete"]').addEventListener("click", () => {
          if (this.worldSim && cur.id) this.worldSim.removeUnseenEvent(cur.id);
          list.splice(selectedIdx, 1);
          render();
        });
        const clearRoomBtn = dialog.querySelector('[data-echo-act="clear-room"]');
        if (clearRoomBtn) {
          clearRoomBtn.addEventListener("click", () => {
            if (this.worldSim && cur.roomId) this.worldSim.dismissRoomEvents(cur.roomId);
            close();
          });
        }
        for (const tabBtn of dialog.querySelectorAll("[data-echo-idx]")) {
          tabBtn.addEventListener("click", () => {
            selectedIdx = Number(tabBtn.getAttribute("data-echo-idx")) || 0;
            render();
          });
        }

        const genBtn = dialog.querySelector('[data-echo-act="generate"]');
        genBtn.addEventListener("click", async () => {
          const statusEl = dialog.querySelector('[data-role="echo-status"]');
          const proseEl = dialog.querySelector('[data-role="echo-prose"]');
          genBtn.disabled = true;
          if (statusEl) statusEl.textContent = "Generating 3rd-person unseen flashback...";
          if (proseEl) proseEl.innerHTML = `<span style="color:#d6b2ff;">Channeling echoes of the past...</span>`;
          const res = await this.session.generateEchoVignette(cur);
          if (res.ok) {
            generatedById[cur.id] = res.text;
            render();
          } else {
            genBtn.disabled = false;
            if (statusEl) statusEl.textContent = `Error: ${res.error || "Failed"}`;
          }
        });

        const impBtn = dialog.querySelector('[data-echo-act="imprint"]');
        impBtn.addEventListener("click", () => {
          this.session.imprintEchoToMemory(cur, generatedById[cur.id] || "");
          render();
        });

        dialog.querySelector('[data-echo-act="continue"]').addEventListener("click", () => {
          const speakers = (cur.participants || []).map((p) => ({
            charId: p.charId,
            displayName: p.displayName || p.charId,
          }));
          close();
          if (speakers.length) {
            this.openWithSpeakers(speakers);
          } else {
            this.open();
          }
        });
      };

      render();
      doc.body.appendChild(backdrop);
      this._echoModalEl = backdrop;
    }

    showUnifiedProposals({
      residencyProposals = [],
      ledgerProposals = [],
      authorityProposals = [],
      corruptionProposals = [],
      npcRelationUpdates = [],
    }) {
      const doc = this.win.document;
      if (!doc) return;
      if (this._proposalEl) this._proposalEl.remove();

      const rooms = this.underfortMap ? this.underfortMap.listRooms() : [];
      const box = doc.createElement("div");
      box.setAttribute("data-coc2-ai-mod", "true");
      box.style.cssText =
        "position:fixed;right:18px;bottom:64px;z-index:99990;width:min(480px,calc(100vw - 36px));" +
        "max-height:74vh;overflow-y:auto;background:#161b29;color:#edf1f8;border:1px solid #d4af37;" +
        "border-radius:10px;padding:12px 14px;box-shadow:0 12px 32px rgba(0,0,0,0.7);" +
        "font-family:system-ui,-apple-system,sans-serif;font-size:13px;";

      const resRows =
        this.residentStore && this.underfortMap
          ? residencyProposals
              .map((proposal, idx) => {
                const defaultRoom =
                  proposal.suggestedStatus === "captive"
                    ? this.underfortMap.DEFAULT_CAPTIVE_ROOM
                    : this.underfortMap.DEFAULT_RESIDENT_ROOM;
                const defaultAuth =
                  proposal.suggestedStatus === "captive" ? "strict_captive" : "free_resident";
                return `
                  <div style="border-top:${idx > 0 ? "1px solid rgba(255,255,255,0.1)" : "none"};padding-top:${idx > 0 ? "8px" : "0"};margin-top:${idx > 0 ? "8px" : "0"};">
                    <label style="display:flex;align-items:flex-start;gap:6px;margin-bottom:6px;cursor:pointer;">
                      <input type="checkbox" data-res-check="${idx}" checked style="margin-top:3px;" />
                      <span><strong>[Underfort] ${proposal.displayName}</strong> — ${proposal.reason || "Agreed to stay at Wayfort Underfort."}</span>
                    </label>
                    <div style="display:flex;gap:8px;">
                      <select data-res-status="${idx}" style="flex:1;background:#0f131f;color:#fff;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:5px;">
                        <option value="free_resident" ${defaultAuth === "free_resident" ? "selected" : ""}>Free Resident</option>
                        <option value="trusted_aide">Trusted Aide (High Authority)</option>
                        <option value="lax_captive">Lax Captive</option>
                        <option value="strict_captive" ${defaultAuth === "strict_captive" ? "selected" : ""}>Strict Captive (Cells)</option>
                      </select>
                      <select data-res-room="${idx}" style="flex:1.4;background:#0f131f;color:#fff;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:5px;">
                        ${rooms
                          .map(
                            (r) =>
                              `<option value="${r.id}" ${r.id === defaultRoom ? "selected" : ""}>${r.name}</option>`
                          )
                          .join("")}
                      </select>
                    </div>
                  </div>
                `;
              })
              .join("")
          : "";

      const kindLabels = {
        trait: "Private Trait",
        trait_remove: "Remove Trait",
        mark: "Visible Mark",
        mark_remove: "Remove Mark",
        item: "Gift / Item",
        item_remove: "Remove Item",
        vanilla_item_give: "Give Vanilla Item",
        quest: "AI Quest",
        quest_complete: "Complete Quest",
        quest_fail: "Fail Quest",
        follower: "Follower",
      };

      const ledgerRows = this.worldLedger
        ? ledgerProposals
            .map((lp, idx) => {
              const statStr = Object.entries(lp.statMods || {})
                .filter(([, v]) => Number(v) !== 0)
                .map(([k, v]) => `${k} ${v > 0 ? "+" : ""}${v}`)
                .join(", ");
              const durParts = [];
              if (lp.durationHours > 0) durParts.push(`${lp.durationHours}h`);
              if (lp.expireOnCombatEnd) durParts.push("until combat ends");
              const durStr = durParts.length ? ` · ⏱ ${durParts.join(", ")}` : "";
              const visStr =
                lp.kind === "mark" && lp.visibility
                  ? ` · Visible: ${lp.visibility.scope}${lp.visibility.values?.length ? ` (${lp.visibility.values.join(", ")})` : ""}`
                  : "";
              const isRemoval = lp.kind.endsWith("_remove") || lp.kind === "vanilla_item_give" || lp.kind === "quest_fail";
              return `
                <div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:8px;margin-top:8px;">
                  <label style="display:flex;align-items:flex-start;gap:6px;cursor:pointer;">
                    <input type="checkbox" data-led-check="${idx}" checked style="margin-top:3px;" />
                    <span>
                      <strong style="color:${isRemoval ? "#ff9e9e" : "#f0d28c"};">[${kindLabels[lp.kind] || lp.kind}] ${lp.name}</strong>
                      ${statStr ? `<span style="color:#9ee6b8;"> (${statStr})</span>` : ""}
                      <span style="color:#9aa7bd;">${durStr}${visStr}</span>
                      ${lp.description ? `<div style="color:#c5cfdf;font-size:12px;margin-top:2px;">${lp.description}</div>` : ""}
                    </span>
                  </label>
                </div>
              `;
            })
            .join("")
        : "";

      const authLabels = {
        strict_captive: "Strict Captive (엄격 감금)",
        lax_captive: "Lax Captive (느슨한 감금)",
        free_resident: "Free Resident (자유 주민)",
        trusted_aide: "Trusted Aide (신뢰·권한 부여)",
      };

      const authRows = this.residentStore
        ? authorityProposals
            .map(
              (ap, idx) => `
                <div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:8px;margin-top:8px;">
                  <label style="display:flex;align-items:flex-start;gap:6px;cursor:pointer;">
                    <input type="checkbox" data-auth-check="${idx}" checked style="margin-top:3px;" />
                    <span>
                      <strong style="color:#8fd3ff;">[Authority] ${ap.displayName} → ${authLabels[ap.authority] || ap.authority}</strong>
                      ${ap.reason ? `<div style="color:#c5cfdf;font-size:12px;margin-top:2px;">${ap.reason}</div>` : ""}
                    </span>
                  </label>
                </div>
              `
            )
            .join("")
        : "";

      const corrRows = this.worldSim
        ? corruptionProposals
            .map(
              (cp, idx) => `
                <div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:8px;margin-top:8px;">
                  <label style="display:flex;align-items:flex-start;gap:6px;cursor:pointer;">
                    <input type="checkbox" data-corr-check="${idx}" checked style="margin-top:3px;" />
                    <span>
                      <strong style="color:${cp.delta > 0 ? "#e6a8ff" : "#9ee6b8"};">[Corruption ${cp.delta > 0 ? "+" : ""}${cp.delta}] ${cp.displayName}</strong>
                      ${cp.delta < 0 ? `<span style="color:#9aa7bd;"> (clamped at checkpoint)</span>` : ""}
                      ${cp.reason ? `<div style="color:#c5cfdf;font-size:12px;margin-top:2px;">${cp.reason}</div>` : ""}
                    </span>
                  </label>
                </div>
              `
            )
            .join("")
        : "";

      const relRows = this.worldSim
        ? npcRelationUpdates
            .map(
              (ru, idx) => `
                <div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:8px;margin-top:8px;">
                  <label style="display:flex;align-items:flex-start;gap:6px;cursor:pointer;">
                    <input type="checkbox" data-rel-check="${idx}" checked style="margin-top:3px;" />
                    <span>
                      <strong style="color:#ffd48f;">[NPC Bond] ${ru.charA} ↔ ${ru.charB} (${ru.delta > 0 ? "+" : ""}${ru.delta})</strong>
                      ${ru.note ? `<div style="color:#c5cfdf;font-size:12px;margin-top:2px;">${ru.note}</div>` : ""}
                    </span>
                  </label>
                </div>
              `
            )
            .join("")
        : "";

      const total =
        residencyProposals.length +
        ledgerProposals.length +
        authorityProposals.length +
        corruptionProposals.length +
        npcRelationUpdates.length;
      box.innerHTML = `
        <div style="font-weight:700;color:#f0d28c;margin-bottom:8px;">AI Dialogue Outcomes — Approval (${total})</div>
        ${resRows}
        ${ledgerRows}
        ${authRows}
        ${corrRows}
        ${relRows}
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
          <button type="button" class="coc2ai-btn" data-prop-act="dismiss">Dismiss</button>
          <button type="button" class="coc2ai-btn primary" data-prop-act="approve">Approve Selected</button>
        </div>
      `;

      box.addEventListener("keydown", (e) => e.stopPropagation());
      box.querySelector('[data-prop-act="dismiss"]').addEventListener("click", () => {
        box.remove();
        this._proposalEl = null;
      });
      box.querySelector('[data-prop-act="approve"]').addEventListener("click", () => {
        const activeImg = Array.isArray(this.win.ui?.state?.image)
          ? this.win.ui.state.image[0] || ""
          : this.win.ui?.state?.image || "";
        const curTs = Number(this.win.timestamp || 0);

        if (this.residentStore && this.underfortMap) {
          residencyProposals.forEach((proposal, idx) => {
            const chk = box.querySelector(`[data-res-check="${idx}"]`);
            if (!chk || !chk.checked) return;
            const authVal = box.querySelector(`[data-res-status="${idx}"]`).value;
            const roomId = box.querySelector(`[data-res-room="${idx}"]`).value;
            const status = authVal.includes("captive") ? "captive" : "resident";
            const { record } = this.residentStore.registerResident({
              charId: proposal.charId,
              displayName: proposal.displayName,
              sourceKind: proposal.sourceKind,
              enemyClass: proposal.enemyClass,
              bustKey: proposal.bustKey || (residencyProposals.length === 1 ? activeImg : ""),
              appearanceSnapshot: proposal.appearanceSnapshot,
              originalLocation: proposal.originalLocation,
              status,
              authority: authVal,
              roomId,
              notes: proposal.reason,
            });
            if (record && record.charId.startsWith("res_") && this.session.memoryStore) {
              this.session.memoryStore.setEmergentCard(record.charId, {
                displayName: record.displayName,
                role: record.status === "captive" ? "Underfort Captive" : "Underfort Resident",
                appearance: record.appearanceSnapshot,
                notes: record.notes,
              });
            }
          });
        }

        if (this.worldLedger) {
          ledgerProposals.forEach((lp, idx) => {
            const chk = box.querySelector(`[data-led-check="${idx}"]`);
            if (!chk || !chk.checked) return;
            if (lp.kind === "trait") {
              this.worldLedger.addTrait({ ...lp, currentTimestamp: curTs });
            } else if (lp.kind === "trait_remove") {
              this.worldLedger.removeTraitByName(lp.name);
            } else if (lp.kind === "mark") {
              this.worldLedger.addMark({ ...lp, currentTimestamp: curTs });
            } else if (lp.kind === "mark_remove") {
              this.worldLedger.removeMarkByName(lp.name);
            } else if (lp.kind === "item") {
              this.worldLedger.addItem({
                name: lp.name,
                description: lp.description,
                giverCharId: lp.sourceCharId,
                statMods: lp.statMods,
                consumable: Boolean(lp.consumable),
                useDurationHours: lp.useDurationHours || 12,
                equipped: !lp.consumable && Object.keys(lp.statMods || {}).length > 0,
                quantity: lp.quantity || 1,
              });
            } else if (lp.kind === "item_remove") {
              this.worldLedger.removeItemByName(lp.name);
            } else if (lp.kind === "vanilla_item_give") {
              const sr = this.win.Coc2AI && this.win.Coc2AI.StateReader;
              if (sr && typeof sr.removeVanillaItem === "function") {
                sr.removeVanillaItem(this.win, lp.name, lp.quantity || 1);
              }
            } else if (lp.kind === "quest") {
              this.worldLedger.addQuest({
                title: lp.name,
                description: lp.description,
                giverCharId: lp.sourceCharId,
              });
            } else if (lp.kind === "quest_complete") {
              this.worldLedger.updateQuestStatus(lp.name, "completed", lp.description);
            } else if (lp.kind === "quest_fail") {
              this.worldLedger.updateQuestStatus(lp.name, "failed", lp.description);
            } else if (lp.kind === "follower") {
              this.worldLedger.addFollower({
                charId: lp.sourceCharId || lp.name.toLowerCase(),
                displayName: lp.name,
                notes: lp.description,
              });
            }
          });
        }

        if (this.worldSim || this.residentStore) {
          authorityProposals.forEach((ap, idx) => {
            const chk = box.querySelector(`[data-auth-check="${idx}"]`);
            if (!chk || !chk.checked) return;
            if (this.worldSim && typeof this.worldSim.setNpcAuthority === "function") {
              this.worldSim.setNpcAuthority(ap.charId, ap.authority, {
                residentStore: this.residentStore,
              });
            } else if (this.residentStore) {
              const rec = this.residentStore.getByCharId(ap.charId);
              if (rec) this.residentStore.setAuthority(rec.residentId, ap.authority);
            }
          });
        }

        if (this.worldSim) {
          corruptionProposals.forEach((cp, idx) => {
            const chk = box.querySelector(`[data-corr-check="${idx}"]`);
            if (!chk || !chk.checked) return;
            this.worldSim.adjustCorruption(cp.charId, cp.delta, {
              displayName: cp.displayName,
              note: cp.reason,
              timestamp: curTs,
              bypassCheckpoint: false,
            });
          });
          npcRelationUpdates.forEach((ru, idx) => {
            const chk = box.querySelector(`[data-rel-check="${idx}"]`);
            if (!chk || !chk.checked) return;
            this.worldSim.updateRelation(ru.charA, ru.charB, {
              delta: ru.delta,
              note: ru.note,
              timestamp: curTs,
            });
          });
        }

        box.remove();
        this._proposalEl = null;
      });

      doc.body.appendChild(box);
      this._proposalEl = box;
    }
  }

  return { ChatOverlay };
});
