(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.SettingsModal = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MODAL_CSS = `
    .coc2ai-modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 99995;
      background: rgba(6, 8, 13, 0.76);
      display: none;
      align-items: center;
      justify-content: center;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    .coc2ai-modal-backdrop.open { display: flex; }
    .coc2ai-modal {
      width: min(940px, calc(100vw - 28px));
      height: min(680px, calc(100vh - 36px));
      background: #131722;
      color: #e8edf6;
      border: 1px solid rgba(212, 175, 55, 0.55);
      border-radius: 12px;
      box-shadow: 0 22px 64px rgba(0, 0, 0, 0.8);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .coc2ai-modal-header {
      padding: 11px 16px;
      background: #191f2f;
      border-bottom: 1px solid rgba(255, 255, 255, 0.09);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex: 0 0 auto;
    }
    .coc2ai-modal-title { font-size: 15px; font-weight: 700; color: #f0d28c; }
    .coc2ai-shell { display: flex; flex: 1; min-height: 0; }
    .coc2ai-sidebar {
      width: 196px;
      flex: 0 0 196px;
      background: #10141f;
      border-right: 1px solid rgba(255, 255, 255, 0.08);
      padding: 10px 8px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      overflow-y: auto;
    }
    .coc2ai-nav-btn {
      text-align: left;
      background: transparent;
      color: #a6b3c9;
      border: 1px solid transparent;
      border-radius: 8px;
      padding: 9px 11px;
      font-size: 13px;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .coc2ai-nav-btn:hover { background: rgba(255, 255, 255, 0.05); color: #e8edf6; }
    .coc2ai-nav-btn.active {
      background: rgba(212, 175, 55, 0.14);
      border-color: rgba(212, 175, 55, 0.45);
      color: #f4dc9b;
      font-weight: 600;
    }
    .coc2ai-modal-body {
      flex: 1;
      padding: 16px 18px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
      font-size: 13px;
    }
    .coc2ai-field { display: flex; flex-direction: column; gap: 4px; }
    .coc2ai-field label { font-size: 12px; color: #b4c0d4; font-weight: 600; display: flex; justify-content: space-between; }
    .coc2ai-field input[type="text"],
    .coc2ai-field input[type="password"],
    .coc2ai-field input[type="number"],
    .coc2ai-field select,
    .coc2ai-field textarea {
      background: #0d111b;
      color: #f0f4fa;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 6px;
      padding: 7px 9px;
      font-size: 13px;
      font-family: inherit;
    }
    .coc2ai-field input[type="range"] { width: 100%; accent-color: #d4af37; }
    .coc2ai-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; }
    .coc2ai-row > * { flex: 1; min-width: 140px; }
    .coc2ai-card {
      background: rgba(255, 255, 255, 0.035);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 8px;
      padding: 11px 13px;
    }
    .coc2ai-code-box {
      font-size: 18px;
      font-weight: 700;
      letter-spacing: 0.18em;
      color: #f4dc9b;
      background: #0d1018;
      padding: 8px 14px;
      border-radius: 6px;
      border: 1px dashed #d4af37;
      display: inline-block;
      margin: 6px 0;
    }
    .coc2ai-note { font-size: 12px; color: #9ba8bf; }
    .coc2ai-badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      background: rgba(212, 175, 55, 0.16);
      color: #f4dc9b;
      border: 1px solid rgba(212, 175, 55, 0.35);
    }
  `;

  function escAttr(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  class SettingsModal {
    constructor({
      win,
      bridge,
      memoryStore,
      residentStore,
      worldLedger,
      worldSim,
      worldSimAdapter,
      statOverlay,
      underfortAdapter,
      underfortMap,
      session,
      saveHook,
      getSettingsBundle,
      setSettingsBundle,
      getProfileBundle,
      reloadProfiles,
      onOpenEchoEvents,
    }) {
      this.win = win || window;
      this.bridge = bridge;
      this.memoryStore = memoryStore;
      this.residentStore = residentStore || null;
      this.worldLedger = worldLedger || null;
      this.worldSim = worldSim || null;
      this.worldSimAdapter = worldSimAdapter || null;
      this.statOverlay = statOverlay || null;
      this.underfortAdapter = underfortAdapter || null;
      this.underfortMap = underfortMap || null;
      this.session = session;
      this.saveHook = saveHook;
      this.getSettingsBundle = getSettingsBundle;
      this.setSettingsBundle = setSettingsBundle;
      this.getProfileBundle = getProfileBundle;
      this.reloadProfiles = reloadProfiles;
      this.onOpenEchoEvents = onOpenEchoEvents || (() => {});

      this._open = false;
      this._activeTab = "chatbot";
      this._backdrop = null;
      this._copilotPollTimer = null;
    }

    mount() {
      const doc = this.win.document;
      if (!doc || doc.getElementById("coc2ai-modal-style")) return;

      const style = doc.createElement("style");
      style.id = "coc2ai-modal-style";
      style.textContent = MODAL_CSS;
      doc.head.appendChild(style);

      const backdrop = doc.createElement("div");
      backdrop.className = "coc2ai-modal-backdrop";
      backdrop.setAttribute("data-coc2-ai-mod", "true");
      backdrop.innerHTML = `
        <div class="coc2ai-modal" role="dialog" data-coc2-ai-mod="true">
          <div class="coc2ai-modal-header">
            <span class="coc2ai-modal-title">CoC2 AI Dialogue Mod — Settings &amp; World Ledger (F9)</span>
            <button type="button" class="coc2ai-btn" data-act="close">Close (Esc)</button>
          </div>
          <div class="coc2ai-shell">
            <div class="coc2ai-sidebar">
              <button type="button" class="coc2ai-nav-btn active" data-tab="chatbot">🤖 Chat Bot &amp; Params</button>
              <button type="button" class="coc2ai-nav-btn" data-tab="prompt">📝 Prompt Template</button>
              <button type="button" class="coc2ai-nav-btn" data-tab="persona">🎭 Persona Presets</button>
              <button type="button" class="coc2ai-nav-btn" data-tab="dynamic">💖 Dynamic Profile</button>
              <button type="button" class="coc2ai-nav-btn" data-tab="ledger">⚔️ Ledger &amp; Marks</button>
              <button type="button" class="coc2ai-nav-btn" data-tab="underfort">🏰 Underfort</button>
              <button type="button" class="coc2ai-nav-btn" data-tab="worldsim">🌐 World Sim</button>
              <button type="button" class="coc2ai-nav-btn" data-tab="memory">🧠 Memory &amp; Status</button>
            </div>
            <div class="coc2ai-modal-body" data-role="body"></div>
          </div>
        </div>
      `;

      backdrop.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" && e.key !== "F9") e.stopPropagation();
      });
      backdrop.addEventListener("keyup", (e) => e.stopPropagation());
      backdrop.addEventListener("keypress", (e) => e.stopPropagation());

      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) this.close();
        const act = e.target?.getAttribute("data-act");
        if (act === "close") this.close();
        const tab = e.target?.closest("[data-tab]")?.getAttribute("data-tab");
        if (tab) {
          this._activeTab = tab;
          this._renderTab();
        }
      });

      doc.body.appendChild(backdrop);
      this._backdrop = backdrop;
    }

    isOpen() {
      return this._open;
    }

    open(tab) {
      if (tab) this._activeTab = tab;
      this._open = true;
      this._backdrop.classList.add("open");
      this._renderTab();
    }

    close() {
      this._stopCopilotPoll();
      this._open = false;
      if (this._backdrop) this._backdrop.classList.remove("open");
    }

    toggle() {
      if (this._open) this.close();
      else this.open();
    }

    _stopCopilotPoll() {
      if (this._copilotPollTimer) {
        clearInterval(this._copilotPollTimer);
        this._copilotPollTimer = null;
      }
    }

    _renderTab() {
      if (!this._backdrop) return;
      for (const btn of this._backdrop.querySelectorAll(".coc2ai-nav-btn")) {
        btn.classList.toggle("active", btn.getAttribute("data-tab") === this._activeTab);
      }
      const body = this._backdrop.querySelector('[data-role="body"]');
      if (this._activeTab === "chatbot") this._renderChatBotTab(body);
      else if (this._activeTab === "prompt") this._renderPromptTab(body);
      else if (this._activeTab === "persona") this._renderPersonaTab(body);
      else if (this._activeTab === "dynamic") this._renderDynamicProfileTab(body);
      else if (this._activeTab === "ledger") this._renderLedgerTab(body);
      else if (this._activeTab === "underfort") this._renderUnderfortTab(body);
      else if (this._activeTab === "worldsim") this._renderWorldSimTab(body);
      else this._renderMemoryAndStatusTab(body);
    }

    // 1. RisuAI-style Chat Bot — Provider & Parameters
    _renderChatBotTab(body) {
      const bundle = this.getSettingsBundle();
      const s = bundle.settings;
      const p = s.provider || {};

      body.innerHTML = `
        <div class="coc2ai-card">
          <strong>Provider &amp; Model Connection</strong>
          <div class="coc2ai-row" style="margin-top:8px;">
            <div class="coc2ai-field">
              <label>LLM Provider</label>
              <select id="coc2ai-kind">
                <option value="copilot" ${p.kind === "copilot" ? "selected" : ""}>GitHub Copilot (Recommended)</option>
                <option value="openai" ${p.kind === "openai" ? "selected" : ""}>OpenAI-Compatible (OpenRouter / Local / OpenAI)</option>
                <option value="gemini" ${p.kind === "gemini" ? "selected" : ""}>Google Gemini API (Native)</option>
              </select>
            </div>
            <div class="coc2ai-field">
              <label>Response Language</label>
              <select id="coc2ai-lang">
                <option value="en" ${s.language === "en" ? "selected" : ""}>English (Default — matches CoC2)</option>
                <option value="ko" ${s.language === "ko" ? "selected" : ""}>한국어 (Korean)</option>
                <option value="ja" ${s.language === "ja" ? "selected" : ""}>日本語 (Japanese)</option>
              </select>
            </div>
          </div>

          <div id="coc2ai-copilot-box" style="margin-top:10px;padding:9px 11px;background:rgba(0,0,0,0.25);border-radius:6px;display:${p.kind === "copilot" ? "block" : "none"};">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
              <div>
                <strong>GitHub Copilot Account</strong>
                <div class="coc2ai-note">Status: <strong>${bundle.hasToken ? "Connected (DPAPI Encrypted)" : "Not signed in"}</strong></div>
              </div>
              <button type="button" class="coc2ai-btn primary" id="coc2ai-copilot-login">Sign in with GitHub Copilot</button>
            </div>
            <div id="coc2ai-copilot-flow" style="margin-top:6px;"></div>
          </div>

          <div class="coc2ai-field" style="margin-top:8px;">
            <label>API Endpoint URL (leave empty for GitHub Copilot / Gemini default)</label>
            <input id="coc2ai-endpoint" type="text" value="${escAttr(p.endpoint)}" placeholder="https://openrouter.ai/api/v1/chat/completions" />
          </div>

          <div class="coc2ai-row" style="margin-top:8px;">
            <div class="coc2ai-field" style="flex:2;">
              <label>Model ID</label>
              <input id="coc2ai-model" type="text" list="coc2ai-model-list" value="${escAttr(p.model)}" placeholder="e.g. gpt-4o, claude-3.5-sonnet" />
              <datalist id="coc2ai-model-list"></datalist>
            </div>
            <div style="flex:0 0 auto;">
              <button type="button" class="coc2ai-btn" id="coc2ai-fetch-models">Fetch Models</button>
            </div>
          </div>

          <div class="coc2ai-row" style="margin-top:8px;">
            <div class="coc2ai-field">
              <label>Manual API Key / Token</label>
              <input id="coc2ai-token" type="password" placeholder="${bundle.hasToken ? "(Saved securely — enter new key to replace)" : "Paste API key or token"}" />
            </div>
            <div style="flex:0 0 auto;display:flex;gap:6px;">
              <button type="button" class="coc2ai-btn" id="coc2ai-save-token">Save Key</button>
              <button type="button" class="coc2ai-btn danger" id="coc2ai-clear-token">Clear</button>
            </div>
          </div>
        </div>

        <div class="coc2ai-card">
          <strong>Sampling Parameters (RisuAI Style)</strong>
          <div class="coc2ai-row" style="margin-top:10px;">
            <div class="coc2ai-field">
              <label><span>Temperature</span><span id="val-temp">${p.temperature ?? 0.8}</span></label>
              <input id="coc2ai-temp" type="range" min="0" max="2" step="0.05" value="${p.temperature ?? 0.8}" />
            </div>
            <div class="coc2ai-field">
              <label><span>Top-P</span><span id="val-topp">${p.topP ?? 1.0}</span></label>
              <input id="coc2ai-topp" type="range" min="0.1" max="1" step="0.02" value="${p.topP ?? 1.0}" />
            </div>
          </div>
          <div class="coc2ai-row" style="margin-top:8px;">
            <div class="coc2ai-field">
              <label><span>Frequency Penalty</span><span id="val-freq">${p.frequencyPenalty ?? 0}</span></label>
              <input id="coc2ai-freq" type="range" min="-2" max="2" step="0.05" value="${p.frequencyPenalty ?? 0}" />
            </div>
            <div class="coc2ai-field">
              <label><span>Presence Penalty</span><span id="val-pres">${p.presencePenalty ?? 0}</span></label>
              <input id="coc2ai-pres" type="range" min="-2" max="2" step="0.05" value="${p.presencePenalty ?? 0}" />
            </div>
          </div>
          <div class="coc2ai-row" style="margin-top:8px;">
            <div class="coc2ai-field">
              <label><span>Max Output Tokens</span><span id="val-maxout">${p.maxOutput ?? 1200}</span></label>
              <input id="coc2ai-maxout" type="range" min="200" max="8000" step="100" value="${p.maxOutput ?? 1200}" />
            </div>
            <div class="coc2ai-field">
              <label><span>Recent Dialogue Turns Sent</span><span id="val-turns">${s.maxRecentTurns ?? 10}</span></label>
              <input id="coc2ai-turns" type="range" min="2" max="24" step="1" value="${s.maxRecentTurns ?? 10}" />
            </div>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="coc2ai-note" id="coc2ai-provider-msg"></span>
          <button type="button" class="coc2ai-btn primary" id="coc2ai-save-chatbot">Save Chat Bot Settings</button>
        </div>
      `;

      const bindSlider = (id, labelId) => {
        const el = body.querySelector(`#${id}`);
        el.addEventListener("input", () => {
          body.querySelector(`#${labelId}`).textContent = el.value;
        });
      };
      bindSlider("coc2ai-temp", "val-temp");
      bindSlider("coc2ai-topp", "val-topp");
      bindSlider("coc2ai-freq", "val-freq");
      bindSlider("coc2ai-pres", "val-pres");
      bindSlider("coc2ai-maxout", "val-maxout");
      bindSlider("coc2ai-turns", "val-turns");

      const kindEl = body.querySelector("#coc2ai-kind");
      const msgEl = body.querySelector("#coc2ai-provider-msg");
      kindEl.addEventListener("change", () => {
        body.querySelector("#coc2ai-copilot-box").style.display =
          kindEl.value === "copilot" ? "block" : "none";
      });

      body.querySelector("#coc2ai-copilot-login").addEventListener("click", async () => {
        const flowEl = body.querySelector("#coc2ai-copilot-flow");
        flowEl.innerHTML = `<span class="coc2ai-note">Requesting GitHub device code...</span>`;
        this._stopCopilotPoll();
        try {
          const info = await this.bridge.copilotStartAuth();
          flowEl.innerHTML = `
            <div>1. Browser opened to <strong>${info.verificationUri}</strong></div>
            <div>2. Enter code: <span class="coc2ai-code-box">${info.userCode}</span></div>
            <div class="coc2ai-note" id="coc2ai-poll-status">Waiting for GitHub authorization...</div>
          `;
          const intervalMs = Math.max(5, Number(info.interval || 5)) * 1000;
          this._copilotPollTimer = setInterval(async () => {
            try {
              const res = await this.bridge.copilotPollAuth(info.deviceCode);
              if (res.status === "authorized") {
                this._stopCopilotPoll();
                this.setSettingsBundle(await this.bridge.getSettings());
                this._renderTab();
              } else if (res.status === "expired_token" || res.status === "access_denied") {
                this._stopCopilotPoll();
                const ps = body.querySelector("#coc2ai-poll-status");
                if (ps) ps.textContent = `Authorization failed: ${res.status}`;
              }
            } catch (err) {
              this._stopCopilotPoll();
            }
          }, intervalMs);
        } catch (err) {
          flowEl.innerHTML = `<span style="color:#ff8c94;">${err.message}</span>`;
        }
      });

      body.querySelector("#coc2ai-fetch-models").addEventListener("click", async () => {
        msgEl.textContent = "Fetching available models...";
        try {
          const { models } = await this.bridge.listModels({
            kind: kindEl.value,
            endpoint: body.querySelector("#coc2ai-endpoint").value.trim(),
          });
          body.querySelector("#coc2ai-model-list").innerHTML = models
            .map((m) => `<option value="${escAttr(m)}"></option>`)
            .join("");
          msgEl.textContent = `Loaded ${models.length} models.`;
        } catch (err) {
          msgEl.textContent = `Model fetch failed: ${err.message}`;
        }
      });

      body.querySelector("#coc2ai-save-token").addEventListener("click", async () => {
        const val = body.querySelector("#coc2ai-token").value.trim();
        if (!val) return;
        const r = await this.bridge.setToken(val);
        this.setSettingsBundle(await this.bridge.getSettings());
        body.querySelector("#coc2ai-token").value = "";
        msgEl.textContent = `Token saved (${r.mode}).`;
      });

      body.querySelector("#coc2ai-clear-token").addEventListener("click", async () => {
        await this.bridge.setToken("");
        this.setSettingsBundle(await this.bridge.getSettings());
        msgEl.textContent = "Stored token cleared.";
      });

      body.querySelector("#coc2ai-save-chatbot").addEventListener("click", async () => {
        const patch = {
          language: body.querySelector("#coc2ai-lang").value,
          maxRecentTurns: Number(body.querySelector("#coc2ai-turns").value) || 10,
          provider: {
            kind: kindEl.value,
            endpoint: body.querySelector("#coc2ai-endpoint").value.trim(),
            model: body.querySelector("#coc2ai-model").value.trim(),
            temperature: Number(body.querySelector("#coc2ai-temp").value),
            topP: Number(body.querySelector("#coc2ai-topp").value),
            frequencyPenalty: Number(body.querySelector("#coc2ai-freq").value),
            presencePenalty: Number(body.querySelector("#coc2ai-pres").value),
            maxOutput: Number(body.querySelector("#coc2ai-maxout").value) || 1200,
          },
        };
        const { settings } = await this.bridge.saveSettings(patch);
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        msgEl.textContent = "Chat Bot settings saved!";
      });
    }

    // 2. RisuAI-style Prompt Template Tab
    _renderPromptTab(body) {
      const s = this.getSettingsBundle().settings;
      const pr = s.prompts || {};

      body.innerHTML = `
        <div class="coc2ai-note">
          <strong>Prompt Block Order:</strong>
          <code>[0: Main Prompt (System Role)]</code> → <code>[1: RP Prompt / Guidelines]</code> → <code>[WORLD &amp; LIVE GAME STATE]</code> → <code>[CHARACTER 1..N]</code> → <code>[DYNAMIC PROFILE]</code> → <code>[VISIBLE MARKS &amp; QUESTS]</code> → <code>[WORLD SIM]</code> → <code>[SCOPED MEMORY]</code> → <code>[Recent Turns]</code> → <code>[AUTHOR'S NOTE]</code> → <code>[Input]</code>.
        </div>

        <div class="coc2ai-field">
          <label>0. Main Prompt (Position 0 — fixed as <code>system</code> role, always sent first)</label>
          <textarea id="coc2ai-pr-main" rows="4" placeholder="Your top-level Main System Prompt (placed at message index 0, separate from RP Prompt)...">${escAttr(pr.mainPrompt)}</textarea>
        </div>

        <div class="coc2ai-field">
          <label>1. RP Prompt (Position 1 — leave empty for built-in CoC2 RP Guidelines: Comedy cheerful hentai PWP)</label>
          <textarea id="coc2ai-pr-rp" rows="4" placeholder="Optional custom RP Prompt replacing built-in CoC2 RP Guidelines...">${escAttr(pr.rpPrompt)}</textarea>
        </div>

        <div class="coc2ai-field">
          <label>Global Note (appended to RP Guidelines on every turn)</label>
          <textarea id="coc2ai-pr-global" rows="3" placeholder="e.g. Encourage NPCs to react vividly to marks, gifts, and offer small quests naturally...">${escAttr(pr.globalNote || s.customGuidelines)}</textarea>
        </div>

        <div class="coc2ai-field">
          <label>Author's Note / Post-History Instruction (injected right before the latest message)</label>
          <textarea id="coc2ai-pr-author" rows="3" placeholder="High-recency steering note (like RisuAI Author's Note / UJB)...">${escAttr(pr.authorNote)}</textarea>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="coc2ai-note" id="coc2ai-pr-msg"></span>
          <div style="display:flex;gap:8px;">
            <button type="button" class="coc2ai-btn" id="coc2ai-pr-reset">Reset to Defaults</button>
            <button type="button" class="coc2ai-btn primary" id="coc2ai-pr-save">Save Prompt Template</button>
          </div>
        </div>
      `;

      body.querySelector("#coc2ai-pr-reset").addEventListener("click", async () => {
        const { settings } = await this.bridge.saveSettings({
          prompts: { mainPrompt: "", rpPrompt: "", globalNote: "", authorNote: "" },
          customGuidelines: "",
        });
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        this._renderTab();
      });

      body.querySelector("#coc2ai-pr-save").addEventListener("click", async () => {
        const prompts = {
          mainPrompt: body.querySelector("#coc2ai-pr-main").value,
          rpPrompt: body.querySelector("#coc2ai-pr-rp").value,
          globalNote: body.querySelector("#coc2ai-pr-global").value,
          authorNote: body.querySelector("#coc2ai-pr-author").value,
        };
        const { settings } = await this.bridge.saveSettings({
          prompts,
          customGuidelines: prompts.globalNote,
        });
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        body.querySelector("#coc2ai-pr-msg").textContent = "Prompt template saved!";
      });
    }

    // 3. RisuAI-style Multi-Persona Preset Tab
    _renderPersonaTab(body) {
      const s = this.getSettingsBundle().settings;
      const personas =
        Array.isArray(s.personas) && s.personas.length
          ? s.personas
          : [{ id: "default", name: "Default Champion", description: s.playerPersonaNote || "" }];
      const activeId = s.activePersonaId || personas[0].id;
      const active = personas.find((p) => p.id === activeId) || personas[0];

      body.innerHTML = `
        <div class="coc2ai-note">
          <strong>Champion Persona Presets (RisuAI Style):</strong> Switch between saved Champion personalities or background notes. Live CoC2 race/appearance is always read automatically from your save.
        </div>

        <div class="coc2ai-row">
          <div class="coc2ai-field" style="flex:2;">
            <label>Active Persona</label>
            <select id="coc2ai-per-select">
              ${personas
                .map(
                  (p) =>
                    `<option value="${escAttr(p.id)}" ${p.id === active.id ? "selected" : ""}>${escAttr(p.name)}</option>`
                )
                .join("")}
            </select>
          </div>
          <div style="flex:0 0 auto;display:flex;gap:6px;">
            <button type="button" class="coc2ai-btn" id="coc2ai-per-new">+ New</button>
            <button type="button" class="coc2ai-btn danger" id="coc2ai-per-del" ${personas.length <= 1 ? "disabled" : ""}>Delete</button>
          </div>
        </div>

        <div class="coc2ai-card">
          <div class="coc2ai-field">
            <label>Persona Name</label>
            <input id="coc2ai-per-name" type="text" value="${escAttr(active.name)}" />
          </div>
          <div class="coc2ai-field" style="margin-top:8px;">
            <label>Persona Description / Personality / Backstory Note</label>
            <textarea id="coc2ai-per-desc" rows="6" placeholder="Describe your Champion's demeanor, voice, goals, or quirks...">${escAttr(active.description)}</textarea>
          </div>
          <div style="margin-top:10px;display:flex;justify-content:space-between;align-items:center;">
            <span class="coc2ai-note" id="coc2ai-per-msg"></span>
            <button type="button" class="coc2ai-btn primary" id="coc2ai-per-save">Save Persona</button>
          </div>
        </div>
      `;

      body.querySelector("#coc2ai-per-select").addEventListener("change", async (e) => {
        const nextId = e.target.value;
        const { settings } = await this.bridge.saveSettings({ activePersonaId: nextId });
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        this._renderTab();
      });

      body.querySelector("#coc2ai-per-new").addEventListener("click", async () => {
        const newId = `per_${Date.now().toString(36)}`;
        const nextList = [...personas, { id: newId, name: "New Persona", description: "" }];
        const { settings } = await this.bridge.saveSettings({
          personas: nextList,
          activePersonaId: newId,
        });
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        this._renderTab();
      });

      body.querySelector("#coc2ai-per-del").addEventListener("click", async () => {
        if (personas.length <= 1) return;
        const nextList = personas.filter((p) => p.id !== active.id);
        const { settings } = await this.bridge.saveSettings({
          personas: nextList,
          activePersonaId: nextList[0].id,
        });
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        this._renderTab();
      });

      body.querySelector("#coc2ai-per-save").addEventListener("click", async () => {
        const nextName = body.querySelector("#coc2ai-per-name").value.trim() || "Champion";
        const nextDesc = body.querySelector("#coc2ai-per-desc").value;
        const nextList = personas.map((p) =>
          p.id === active.id ? { ...p, name: nextName, description: nextDesc } : p
        );
        const { settings } = await this.bridge.saveSettings({
          personas: nextList,
          activePersonaId: active.id,
          playerPersonaNote: nextDesc,
        });
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        body.querySelector("#coc2ai-per-msg").textContent = "Persona saved!";
      });
    }

    // 4. Dynamic Profile + 3 Relationship Metrics (-100..+100)
    _renderDynamicProfileTab(body) {
      const list = this.memoryStore.listDynamicProfiles();
      body.innerHTML = `
        <div class="coc2ai-note">
          <strong>Dynamic Profile (Highest Priority):</strong> Overrides base lore. Includes 3 attitude metrics (<strong>Impression</strong>, <strong>Credibility</strong>, <strong>Deference</strong> from -100 to +100).
        </div>
        <div class="coc2ai-card">
          <div class="coc2ai-row">
            <div class="coc2ai-field">
              <label>Character ID</label>
              <input id="coc2ai-dp-id" type="text" placeholder="e.g. brint, cait, evergreen" />
            </div>
            <div class="coc2ai-field">
              <label>Current Relationship Status</label>
              <input id="coc2ai-dp-status" type="text" placeholder="e.g. Trusted Confidant / Devoted Lover" />
            </div>
          </div>
          <div class="coc2ai-row" style="margin-top:8px;">
            <div class="coc2ai-field">
              <label><span>Impression (인상)</span><span id="dp-val-imp">0</span></label>
              <input id="coc2ai-dp-imp" type="range" min="-100" max="100" step="1" value="0" />
            </div>
            <div class="coc2ai-field">
              <label><span>Credibility (신뢰)</span><span id="dp-val-crd">0</span></label>
              <input id="coc2ai-dp-crd" type="range" min="-100" max="100" step="1" value="0" />
            </div>
            <div class="coc2ai-field">
              <label><span>Deference (존중)</span><span id="dp-val-def">0</span></label>
              <input id="coc2ai-dp-def" type="range" min="-100" max="100" step="1" value="0" />
            </div>
          </div>
          <div class="coc2ai-field" style="margin-top:8px;">
            <label>Bond &amp; Attitude Note</label>
            <textarea id="coc2ai-dp-bond" rows="2"></textarea>
          </div>
          <div class="coc2ai-field" style="margin-top:6px;">
            <label>Key Developments (one per line)</label>
            <textarea id="coc2ai-dp-changes" rows="2"></textarea>
          </div>
          <div style="margin-top:8px;display:flex;justify-content:flex-end;">
            <button type="button" class="coc2ai-btn primary" id="coc2ai-dp-save">Save Dynamic Profile</button>
          </div>
        </div>
        <div id="coc2ai-dp-list" style="display:flex;flex-direction:column;gap:8px;"></div>
      `;

      for (const [id, lbl] of [
        ["coc2ai-dp-imp", "dp-val-imp"],
        ["coc2ai-dp-crd", "dp-val-crd"],
        ["coc2ai-dp-def", "dp-val-def"],
      ]) {
        const el = body.querySelector(`#${id}`);
        el.addEventListener("input", () => {
          body.querySelector(`#${lbl}`).textContent = el.value;
        });
      }

      const listEl = body.querySelector("#coc2ai-dp-list");
      if (!list.length) {
        listEl.innerHTML = `<div class="coc2ai-note">No Dynamic Profiles recorded for this save yet.</div>`;
      } else {
        for (const dp of list) {
          const m = dp.metrics || { impression: 0, credibility: 0, deference: 0 };
          const card = this.win.document.createElement("div");
          card.className = "coc2ai-card";
          card.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
              <div>
                <strong>${dp.charId}</strong>
                <span class="coc2ai-badge">Imp ${m.impression >= 0 ? "+" : ""}${m.impression}</span>
                <span class="coc2ai-badge">Crd ${m.credibility >= 0 ? "+" : ""}${m.credibility}</span>
                <span class="coc2ai-badge">Def ${m.deference >= 0 ? "+" : ""}${m.deference}</span>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="coc2ai-btn" data-edit>Edit</button>
                <button type="button" class="coc2ai-btn danger" data-del>Delete</button>
              </div>
            </div>
            <div class="coc2ai-note" style="margin-top:4px;">Status: ${dp.status || "-"}</div>
            ${dp.bondNote ? `<div style="margin-top:4px;">${dp.bondNote}</div>` : ""}
            ${
              dp.recentChanges?.length
                ? `<ul style="margin:6px 0 0 18px;padding:0;">${dp.recentChanges
                    .map((c) => `<li>${c}</li>`)
                    .join("")}</ul>`
                : ""
            }
          `;
          card.querySelector("[data-edit]").addEventListener("click", () => {
            body.querySelector("#coc2ai-dp-id").value = dp.charId;
            body.querySelector("#coc2ai-dp-status").value = dp.status || "";
            body.querySelector("#coc2ai-dp-bond").value = dp.bondNote || "";
            body.querySelector("#coc2ai-dp-changes").value = (dp.recentChanges || []).join("\n");
            body.querySelector("#coc2ai-dp-imp").value = m.impression;
            body.querySelector("#dp-val-imp").textContent = m.impression;
            body.querySelector("#coc2ai-dp-crd").value = m.credibility;
            body.querySelector("#dp-val-crd").textContent = m.credibility;
            body.querySelector("#coc2ai-dp-def").value = m.deference;
            body.querySelector("#dp-val-def").textContent = m.deference;
          });
          card.querySelector("[data-del]").addEventListener("click", () => {
            this.memoryStore.deleteDynamicProfile(dp.charId);
            this._renderTab();
          });
          listEl.appendChild(card);
        }
      }

      body.querySelector("#coc2ai-dp-save").addEventListener("click", () => {
        const id = body.querySelector("#coc2ai-dp-id").value.trim().toLowerCase();
        if (!id) return;
        const changes = body
          .querySelector("#coc2ai-dp-changes")
          .value.split("\n")
          .map((x) => x.trim())
          .filter(Boolean);
        this.memoryStore.setDynamicProfile(id, {
          status: body.querySelector("#coc2ai-dp-status").value.trim(),
          bondNote: body.querySelector("#coc2ai-dp-bond").value.trim(),
          recentChanges: changes,
          metrics: {
            impression: Number(body.querySelector("#coc2ai-dp-imp").value),
            credibility: Number(body.querySelector("#coc2ai-dp-crd").value),
            deference: Number(body.querySelector("#coc2ai-dp-def").value),
          },
        });
        this._renderTab();
      });
    }

    // 5. Ledger & Marks (with Timed Expiry, Item Use, Active/Completed Quests)
    _renderLedgerTab(body) {
      const s = this.getSettingsBundle().settings;
      const wl = this.worldLedger;
      if (!wl) return;

      const curTs = Number(this.win.timestamp || 0);
      const totalMods = wl.computeTotalStatMods();
      const modSummary = Object.entries(totalMods)
        .map(([k, v]) => `${k} ${v > 0 ? "+" : ""}${v}`)
        .join(", ");

      const fmtExpiry = (entry) => {
        const parts = [];
        if (entry.expiresAtTimestamp) {
          const remH = Math.max(0, Math.ceil((entry.expiresAtTimestamp - curTs) / 60));
          parts.push(`⏱ ${remH}h left`);
        }
        if (entry.expireOnCombatEnd) parts.push("⚔ until combat end");
        return parts.length ? ` · ${parts.join(", ")}` : "";
      };

      body.innerHTML = `
        <div class="coc2ai-card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <strong>Track B — Volatile Runtime Stat Overlay</strong>
            <div class="coc2ai-note">Live Champion stat overlay (auto-unapplied before every vanilla save — 0% contamination).</div>
            <div class="coc2ai-note" style="margin-top:4px;color:#9ee6b8;">Active Overlay: <strong>${modSummary || "None"}</strong></div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" id="coc2ai-ledger-overlay" ${s.enableVolatileStatOverlay !== false ? "checked" : ""} />
            <span>Enabled</span>
          </label>
        </div>

        <div class="coc2ai-card">
          <strong>Add Trait / Visible Mark / Item / AI Quest</strong>
          <div class="coc2ai-row" style="margin-top:6px;">
            <div class="coc2ai-field">
              <label>Kind</label>
              <select id="coc2ai-ld-kind">
                <option value="mark">Mark (Creator-only default / Conditionally Visible)</option>
                <option value="trait">Trait / Timed Buff (Private)</option>
                <option value="item">Gift / Consumable Item</option>
                <option value="quest">Dynamic AI Quest</option>
              </select>
            </div>
            <div class="coc2ai-field" style="flex:2;">
              <label>Name / Title</label>
              <input id="coc2ai-ld-name" type="text" placeholder="e.g. Abyssal Brand, Herbal Tea, Lost Relic" />
            </div>
          </div>
          <div class="coc2ai-field" style="margin-top:6px;">
            <label>Description</label>
            <input id="coc2ai-ld-desc" type="text" placeholder="Effect, appearance, or objective..." />
          </div>
          <div class="coc2ai-row" style="margin-top:6px;">
            <div class="coc2ai-field">
              <label>Mark Visibility</label>
              <select id="coc2ai-ld-vis-scope">
                <option value="creator">Creator Only (Default — 남긴 캐릭터만)</option>
                <option value="races">Specific Races</option>
                <option value="party">Party &amp; Followers</option>
                <option value="chars">Specific Char IDs</option>
                <option value="all">All NPCs</option>
              </select>
            </div>
            <div class="coc2ai-field">
              <label>Filter Values (e.g. Demon, Fae)</label>
              <input id="coc2ai-ld-vis-vals" type="text" placeholder="Optional" />
            </div>
            <div class="coc2ai-field">
              <label>Stat Mods (physique:+3, mind:-1)</label>
              <input id="coc2ai-ld-stats" type="text" placeholder="Optional" />
            </div>
            <div class="coc2ai-field" style="max-width:120px;">
              <label>Duration (hours)</label>
              <input id="coc2ai-ld-dur" type="number" min="0" max="720" value="0" />
            </div>
          </div>
          <div style="margin-top:8px;display:flex;justify-content:flex-end;">
            <button type="button" class="coc2ai-btn primary" id="coc2ai-ld-add">Add Entry</button>
          </div>
        </div>

        <div id="coc2ai-ld-sections" style="display:flex;flex-direction:column;gap:8px;"></div>
      `;

      body.querySelector("#coc2ai-ledger-overlay").addEventListener("change", async (e) => {
        const enabled = Boolean(e.target.checked);
        const { settings } = await this.bridge.saveSettings({ enableVolatileStatOverlay: enabled });
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        if (this.statOverlay) this.statOverlay.sync({ renderUI: true });
        this._renderTab();
      });

      body.querySelector("#coc2ai-ld-add").addEventListener("click", () => {
        const kind = body.querySelector("#coc2ai-ld-kind").value;
        const name = body.querySelector("#coc2ai-ld-name").value.trim();
        const desc = body.querySelector("#coc2ai-ld-desc").value.trim();
        const dur = Number(body.querySelector("#coc2ai-ld-dur").value || 0);
        if (!name) return;

        const statMods = {};
        const rawStats = body.querySelector("#coc2ai-ld-stats").value.trim();
        if (rawStats) {
          for (const part of rawStats.split(",")) {
            const [k, v] = part.split(/[:=]/).map((x) => x.trim());
            if (k && v && !Number.isNaN(Number(v))) statMods[k.toLowerCase()] = Number(v);
          }
        }

        if (kind === "mark") {
          wl.addMark({
            name,
            description: desc,
            visibility: {
              scope: body.querySelector("#coc2ai-ld-vis-scope").value,
              values: body.querySelector("#coc2ai-ld-vis-vals").value,
            },
            statMods,
            durationHours: dur,
            currentTimestamp: curTs,
          });
        } else if (kind === "trait") {
          wl.addTrait({ name, description: desc, statMods, durationHours: dur, currentTimestamp: curTs });
        } else if (kind === "item") {
          wl.addItem({
            name,
            description: desc,
            statMods,
            consumable: dur > 0,
            useDurationHours: dur || 12,
            equipped: dur === 0 && Object.keys(statMods).length > 0,
          });
        } else if (kind === "quest") {
          wl.addQuest({ title: name, description: desc });
        }
        this._renderTab();
      });

      const sec = body.querySelector("#coc2ai-ld-sections");
      const fmtMods = (m) =>
        Object.entries(m || {})
          .filter(([, v]) => Number(v) !== 0)
          .map(([k, v]) => `${k} ${v > 0 ? "+" : ""}${v}`)
          .join(", ");

      const addSection = (title, items, renderItem) => {
        const wrap = this.win.document.createElement("div");
        wrap.className = "coc2ai-card";
        wrap.innerHTML = `<strong>${title} (${items.length})</strong>`;
        if (!items.length) {
          wrap.innerHTML += `<div class="coc2ai-note" style="margin-top:4px;">None.</div>`;
        } else {
          for (const it of items) wrap.appendChild(renderItem(it));
        }
        sec.appendChild(wrap);
      };

      addSection("Visible Marks", wl.marks, (m) => {
        const row = this.win.document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-top:6px;gap:8px;";
        const vis = `${m.visibility?.scope || "creator"}${m.visibility?.values?.length ? `: ${m.visibility.values.join(", ")}` : ""}`;
        const ms = fmtMods(m.statMods);
        row.innerHTML = `
          <div><strong>${m.name}</strong> <span class="coc2ai-note">[${vis}]${ms ? ` · ${ms}` : ""}${fmtExpiry(m)}${m.active ? "" : " (Off)"}</span><div class="coc2ai-note">${m.description || ""}</div></div>
          <div style="display:flex;gap:4px;">
            <button type="button" class="coc2ai-btn" data-t>Toggle</button>
            <button type="button" class="coc2ai-btn danger" data-d>Del</button>
          </div>
        `;
        row.querySelector("[data-t]").addEventListener("click", () => { wl.toggleMark(m.id); this._renderTab(); });
        row.querySelector("[data-d]").addEventListener("click", () => { wl.removeMark(m.id); this._renderTab(); });
        return row;
      });

      addSection("Private Traits & Timed Buffs (Hidden from NPCs)", wl.traits, (t) => {
        const row = this.win.document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-top:6px;gap:8px;";
        const ms = fmtMods(t.statMods);
        row.innerHTML = `
          <div><strong>${t.name}</strong> <span class="coc2ai-note">${ms || "Flavor"}${fmtExpiry(t)}${t.active ? "" : " (Off)"}</span><div class="coc2ai-note">${t.description || ""}</div></div>
          <div style="display:flex;gap:4px;">
            <button type="button" class="coc2ai-btn" data-t>Toggle</button>
            <button type="button" class="coc2ai-btn danger" data-d>Del</button>
          </div>
        `;
        row.querySelector("[data-t]").addEventListener("click", () => { wl.toggleTrait(t.id); this._renderTab(); });
        row.querySelector("[data-d]").addEventListener("click", () => { wl.removeTrait(t.id); this._renderTab(); });
        return row;
      });

      addSection("Narrative Gifts & Consumable Items", wl.items, (it) => {
        const row = this.win.document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-top:6px;gap:8px;";
        const ms = fmtMods(it.statMods);
        row.innerHTML = `
          <div><strong>${it.name}</strong> ×${it.quantity || 1} <span class="coc2ai-note">${it.equipped ? "[Equipped]" : "[Bag]"}${ms ? ` · ${ms}` : ""}</span><div class="coc2ai-note">${it.description || ""}</div></div>
          <div style="display:flex;gap:4px;">
            <button type="button" class="coc2ai-btn primary" data-u title="Consume item to trigger timed effect">Use</button>
            <button type="button" class="coc2ai-btn" data-t>${it.equipped ? "Unequip" : "Equip"}</button>
            <button type="button" class="coc2ai-btn danger" data-d>Del</button>
          </div>
        `;
        row.querySelector("[data-u]").addEventListener("click", () => { wl.useItem(it.id, curTs); this._renderTab(); });
        row.querySelector("[data-t]").addEventListener("click", () => { wl.toggleEquipItem(it.id); this._renderTab(); });
        row.querySelector("[data-d]").addEventListener("click", () => { wl.removeItem(it.id); this._renderTab(); });
        return row;
      });

      const activeQuests = wl.quests.filter((q) => q.status === "active");
      const archivedQuests = wl.quests.filter((q) => q.status !== "active");

      addSection("Active AI Quests", activeQuests, (q) => {
        const row = this.win.document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-top:6px;gap:8px;";
        row.innerHTML = `
          <div><strong>${q.title}</strong> <span class="coc2ai-note">${q.giverCharId ? `from ${q.giverCharId}` : ""}</span><div class="coc2ai-note">${q.description || ""}</div></div>
          <div style="display:flex;gap:4px;">
            <button type="button" class="coc2ai-btn" data-c>Complete</button>
            <button type="button" class="coc2ai-btn danger" data-d>Del</button>
          </div>
        `;
        row.querySelector("[data-c]").addEventListener("click", () => { wl.updateQuestStatus(q.id, "completed"); this._renderTab(); });
        row.querySelector("[data-d]").addEventListener("click", () => { wl.removeQuest(q.id); this._renderTab(); });
        return row;
      });

      if (archivedQuests.length) {
        addSection("Completed / Failed Quest Archive", archivedQuests, (q) => {
          const row = this.win.document.createElement("div");
          row.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-top:6px;gap:8px;opacity:0.75;";
          row.innerHTML = `
            <div><strong>${q.title}</strong> <span class="coc2ai-note">[${q.status}]</span></div>
            <button type="button" class="coc2ai-btn danger" data-d>Clear</button>
          `;
          row.querySelector("[data-d]").addEventListener("click", () => { wl.removeQuest(q.id); this._renderTab(); });
          return row;
        });
      }
    }

    // 6. Underfort Tab (Production — debug toggle cleanly removed for Phase D release)
    _renderUnderfortTab(body) {
      const residents = this.residentStore ? this.residentStore.listAll() : [];
      const rooms = this.underfortMap ? this.underfortMap.listRooms() : [];
      const inUf = Boolean(this.underfortAdapter && this.underfortAdapter.inUnderfort);

      body.innerHTML = `
        <div class="coc2ai-card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <strong>Wayfort Underfort (Virtual Sub-Map)</strong>
            <div class="coc2ai-note">Accessible from <strong>Wayfort Armory &amp; Vault (WAYFORT_R8)</strong>. Uses native WASD navigation and shared charId identity with 0% vanilla save contamination.</div>
          </div>
          ${
            inUf
              ? `<button type="button" class="coc2ai-btn danger" id="coc2ai-uf-exit">Exit Underfort</button>`
              : this.underfortAdapter && this.underfortAdapter.canEnterHere()
                ? `<button type="button" class="coc2ai-btn primary" id="coc2ai-uf-enter">Descend to Underfort</button>`
                : `<span class="coc2ai-badge">Visit WAYFORT_R8 to descend</span>`
          }
        </div>
        <div class="coc2ai-note">Registered Residents &amp; Captives (${residents.length})</div>
        <div id="coc2ai-uf-list" style="display:flex;flex-direction:column;gap:8px;"></div>
      `;

      const enterBtn = body.querySelector("#coc2ai-uf-enter");
      if (enterBtn) enterBtn.addEventListener("click", () => { this.close(); this.underfortAdapter.enter(); });
      const exitBtn = body.querySelector("#coc2ai-uf-exit");
      if (exitBtn) exitBtn.addEventListener("click", () => { this.close(); this.underfortAdapter.exit(); });

      const listEl = body.querySelector("#coc2ai-uf-list");
      const WorldSimMod = this.win.Coc2AI && this.win.Coc2AI.WorldSim;
      const profiles = (this.getProfileBundle() && this.getProfileBundle().profiles) || {};
      if (!residents.length) {
        listEl.innerHTML = `<div class="coc2ai-note">No residents yet. Agree on settling at Wayfort (or capture a defeated foe) during AI dialogue and click <strong>Finish</strong>.</div>`;
      } else {
        for (const rec of residents) {
          const auth = rec.authority || (rec.status === "captive" ? "strict_captive" : "free_resident");
          const actorInfo = {
            profile: profiles[rec.charId] || null,
            runtimeChar: (this.win.CHARS && this.win.CHARS[rec.charId]) || null,
            resident: rec,
            emergentCard: this.memoryStore ? this.memoryStore.getEmergentCard(rec.charId) : null,
          };
          const isDemon =
            WorldSimMod && WorldSimMod.isDemonCharacter
              ? WorldSimMod.isDemonCharacter(rec.charId, actorInfo)
              : false;
          const isTag = this.worldSim ? this.worldSim.isCorruptor(rec.charId) : false;
          const roamHint =
            rec.roamRoomId && rec.roamRoomId !== rec.assignedRoomId
              ? ` · roaming: ${rec.roamRoomId}`
              : "";
          const card = this.win.document.createElement("div");
          card.className = "coc2ai-card";
          card.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <div>
                <strong>${rec.displayName}</strong>
                ${isTag ? `<span class="coc2ai-badge" style="border-color:#e25276;color:#ff8fa8;margin-left:4px;">🔥 Corruptor</span>` : ""}
                <span class="coc2ai-note">(${rec.charId}${roamHint}${rec.originalLocation ? ` · from ${rec.originalLocation}` : ""})</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <select data-auth style="background:#0e121c;color:#fff;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:4px 6px;font-size:12px;">
                  <option value="strict_captive" ${auth === "strict_captive" ? "selected" : ""}>Strict Captive (엄격 감금)</option>
                  <option value="lax_captive" ${auth === "lax_captive" ? "selected" : ""}>Lax Captive (느슨한 감금)</option>
                  <option value="free_resident" ${auth === "free_resident" ? "selected" : ""}>Free Resident (자유 주민)</option>
                  <option value="trusted_aide" ${auth === "trusted_aide" ? "selected" : ""}>Trusted Aide (신뢰·권한 부여)</option>
                </select>
                <select data-room style="background:#0e121c;color:#fff;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:4px 6px;font-size:12px;">
                  ${rooms.map((r) => `<option value="${r.id}" ${r.id === (rec.assignedRoomId || rec.roomId) ? "selected" : ""}>${r.name}</option>`).join("")}
                </select>
                ${
                  isDemon && this.worldSim
                    ? `<button type="button" class="coc2ai-btn" data-tag title="Toggle Demon Corruptor Tag">${isTag ? "🔥 Tagged" : "+ Corruptor"}</button>`
                    : ""
                }
                <button type="button" class="coc2ai-btn danger" data-del>Remove</button>
              </div>
            </div>
            ${rec.notes ? `<div class="coc2ai-note" style="margin-top:4px;">${rec.notes}</div>` : ""}
          `;
          card.querySelector("[data-auth]").addEventListener("change", (e) => {
            this.residentStore.setAuthority(rec.residentId, e.target.value);
            if (inUf) this.underfortAdapter.renderRoom();
            this._renderTab();
          });
          card.querySelector("[data-room]").addEventListener("change", (e) => {
            this.residentStore.moveResident(rec.residentId, e.target.value);
            if (inUf) this.underfortAdapter.renderRoom();
          });
          const tagBtn = card.querySelector("[data-tag]");
          if (tagBtn) {
            tagBtn.addEventListener("click", () => {
              this.worldSim.setCorruptorTag(rec.charId, !isTag, actorInfo);
              if (inUf) this.underfortAdapter.renderRoom();
              this._renderTab();
            });
          }
          card.querySelector("[data-del]").addEventListener("click", () => {
            this.residentStore.removeResident(rec.residentId);
            if (inUf) this.underfortAdapter.renderRoom();
            this._renderTab();
          });
          listEl.appendChild(card);
        }
      }
    }

    // 7. Phase E — Autonomous World Sim, Demon Corruptor Tags, Echo Scenes & GM View
    _renderWorldSimTab(body) {
      const ws = this.worldSim;
      if (!ws) {
        body.innerHTML = `<div class="coc2ai-note">World Simulation module not initialized.</div>`;
        return;
      }

      const bundle = this.getSettingsBundle();
      const s = bundle.settings || {};
      const simCfg = {
        enabled: true,
        tickHours: 6,
        speedMultiplier: 1.0,
        minCorruptors: 2,
        warmupHours: 24,
        gmView: false,
        ...(s.worldSim || {}),
      };
      const WorldSimMod = this.win.Coc2AI && this.win.Coc2AI.WorldSim;
      const profiles = (this.getProfileBundle() && this.getProfileBundle().profiles) || {};
      const chars = (this.win && this.win.CHARS) || {};
      const residents = this.residentStore ? this.residentStore.listAll() : [];

      // Collect all Demon-race candidates (Underfort residents + observed NPCs + 274 profiles)
      const demonMap = new Map();
      const registerDemonIfValid = (charId, displayName, actorInfo, sourceLabel) => {
        const id = String(charId || "").toLowerCase();
        if (!id) return;
        const ok =
          WorldSimMod && WorldSimMod.isDemonCharacter
            ? WorldSimMod.isDemonCharacter(id, actorInfo)
            : false;
        if (!ok) return;
        if (!demonMap.has(id)) {
          demonMap.set(id, { charId: id, displayName: displayName || id, actorInfo, sourceLabel });
        } else if (sourceLabel === "Underfort") {
          demonMap.get(id).sourceLabel = sourceLabel;
          demonMap.get(id).actorInfo = actorInfo;
        }
      };

      for (const rec of residents) {
        registerDemonIfValid(
          rec.charId,
          rec.displayName,
          {
            profile: profiles[rec.charId] || null,
            runtimeChar: chars[rec.charId] || null,
            resident: rec,
            emergentCard: this.memoryStore ? this.memoryStore.getEmergentCard(rec.charId) : null,
          },
          "Underfort"
        );
      }
      for (const [id, prof] of Object.entries(profiles)) {
        registerDemonIfValid(
          id,
          prof.base?.displayName || id,
          { profile: prof, runtimeChar: chars[id] || null },
          ws.npcLocations[id]?.isWayfort ? "Wayfort" : "Profile"
        );
      }
      const demonList = Array.from(demonMap.values()).sort((a, b) => {
        const rank = { Underfort: 0, Wayfort: 1, Profile: 2 };
        return (rank[a.sourceLabel] ?? 2) - (rank[b.sourceLabel] ?? 2) || a.displayName.localeCompare(b.displayName);
      });

      const rumors = ws.getImmersiveRumors(10);
      const recentEvents = [...(ws.unseenEvents || [])].reverse().slice(0, 14);
      const consp = ws.conspiracy || {};

      body.innerHTML = `
        <div class="coc2ai-card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <div>
              <strong>🌐 Autonomous World Simulation &amp; Wayfort Conspiracy (Phase E)</strong>
              <div class="coc2ai-note">2–3 tile proximity &amp; NPC-to-NPC relations across all towns · autonomous roaming &amp; demon corruption in Wayfort/Underfort (0 tokens per tick).</div>
            </div>
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;background:rgba(212,175,55,0.14);border:1px solid rgba(212,175,55,0.4);padding:5px 10px;border-radius:999px;">
              <input type="checkbox" id="coc2ai-ws-gm" ${simCfg.gmView ? "checked" : ""} />
              <span style="font-weight:700;color:#f4dc9b;">👁️ GM / Observer Mode</span>
            </label>
          </div>
          <div class="coc2ai-row" style="margin-top:10px;">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;flex:0 0 auto;">
              <input type="checkbox" id="coc2ai-ws-enabled" ${simCfg.enabled !== false ? "checked" : ""} />
              <span>Simulation Enabled</span>
            </label>
            <div class="coc2ai-field">
              <label><span>Speed Multiplier</span><span id="ws-val-spd">${simCfg.speedMultiplier}x</span></label>
              <input id="coc2ai-ws-spd" type="range" min="0.5" max="3" step="0.25" value="${simCfg.speedMultiplier}" />
            </div>
            <div class="coc2ai-field" style="max-width:130px;">
              <label>Min Tagged Demons</label>
              <input id="coc2ai-ws-min" type="number" min="1" max="6" value="${simCfg.minCorruptors}" />
            </div>
            <div class="coc2ai-field" style="max-width:130px;">
              <label>Warmup (hours)</label>
              <input id="coc2ai-ws-warm" type="number" min="0" max="168" value="${simCfg.warmupHours}" />
            </div>
            <div style="flex:0 0 auto;">
              <button type="button" class="coc2ai-btn primary" id="coc2ai-ws-save">Save</button>
            </div>
          </div>
          <div class="coc2ai-note" id="coc2ai-ws-msg" style="margin-top:4px;"></div>
        </div>

        <div class="coc2ai-card">
          <strong>🔥 Wayfort &amp; Underfort Demon Corruptors &amp; Authority (Demons Only · Tagged: ${ws.listCorruptorIds().length})</strong>
          <div class="coc2ai-note" style="margin-top:2px;">Applies to BOTH <strong>Wayfort surface demons</strong> (e.g. Gytha, Farrah, etc.) and <strong>Underfort residents</strong>. Tag demons as Corruptors and set their 4-tier authority here.</div>
          <div id="coc2ai-ws-demons" style="display:flex;flex-direction:column;gap:6px;margin-top:8px;"></div>
        </div>

        <div class="coc2ai-card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
            <div>
              <strong>👁️ Unseen Past Scenes &amp; Whispers (${recentEvents.length})</strong>
              <div class="coc2ai-note" style="margin-top:2px;">Click <strong>Echo Scene</strong> for a 3rd-person flashback, or <strong>×</strong> to dismiss without viewing.</div>
            </div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="coc2ai-btn" id="coc2ai-ws-clear-viewed">Clear Viewed</button>
              <button type="button" class="coc2ai-btn danger" id="coc2ai-ws-clear-all">Clear All</button>
            </div>
          </div>
          <div id="coc2ai-ws-events" style="display:flex;flex-direction:column;gap:6px;margin-top:8px;"></div>
        </div>

        <div id="coc2ai-ws-gm-panel" style="display:${simCfg.gmView ? "flex" : "none"};flex-direction:column;gap:10px;"></div>
      `;

      const spdEl = body.querySelector("#coc2ai-ws-spd");
      spdEl.addEventListener("input", () => {
        body.querySelector("#ws-val-spd").textContent = `${spdEl.value}x`;
      });

      const saveSimSettings = async (overridePatch = {}) => {
        const nextSim = {
          enabled: Boolean(body.querySelector("#coc2ai-ws-enabled").checked),
          tickHours: simCfg.tickHours || 6,
          speedMultiplier: Number(body.querySelector("#coc2ai-ws-spd").value) || 1.0,
          minCorruptors: Math.max(1, Number(body.querySelector("#coc2ai-ws-min").value) || 2),
          warmupHours: Math.max(0, Number(body.querySelector("#coc2ai-ws-warm").value) || 0),
          gmView: Boolean(body.querySelector("#coc2ai-ws-gm").checked),
          ...overridePatch,
        };
        const { settings } = await this.bridge.saveSettings({ worldSim: nextSim });
        this.setSettingsBundle({ ...this.getSettingsBundle(), settings });
        return settings;
      };

      body.querySelector("#coc2ai-ws-gm").addEventListener("change", async () => {
        await saveSimSettings();
        this._renderTab();
      });

      body.querySelector("#coc2ai-ws-save").addEventListener("click", async () => {
        await saveSimSettings();
        body.querySelector("#coc2ai-ws-msg").textContent = "World Simulation settings saved!";
      });

      // Render Demon Corruptor Tag + 4-Tier Authority rows (for BOTH Wayfort surface & Underfort demons!)
      const demonWrap = body.querySelector("#coc2ai-ws-demons");
      const activeDemons = demonList.filter(
        (d) => d.sourceLabel === "Underfort" || d.sourceLabel === "Wayfort" || ws.isCorruptor(d.charId)
      );
      const otherDemons = demonList.filter((d) => !activeDemons.includes(d));

      const renderDemonRow = (d) => {
        const tagged = ws.isCorruptor(d.charId);
        const curAuth = ws.getNpcAuthority(d.charId, { residentStore: this.residentStore });
        const inWayfort = d.sourceLabel === "Underfort" || d.sourceLabel === "Wayfort";
        const row = this.win.document.createElement("div");
        row.style.cssText =
          "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;" +
          "padding:6px 8px;background:rgba(255,255,255,0.03);border:1px solid " +
          (tagged ? "rgba(226,82,118,0.55)" : "rgba(255,255,255,0.08)") +
          ";border-radius:6px;";
        row.innerHTML = `
          <div>
            <strong>${escAttr(d.displayName)}</strong>
            <span class="coc2ai-badge" style="margin-left:4px;">${escAttr(d.sourceLabel)}</span>
            ${tagged ? `<span class="coc2ai-badge" style="border-color:#e25276;color:#ff8fa8;margin-left:4px;">🔥 Corruptor</span>` : ""}
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            ${
              !inWayfort
                ? `<button type="button" class="coc2ai-btn" data-place-wf title="Mark this demon as living on Wayfort surface so they join Wayfort simulation">+ In Wayfort</button>`
                : ""
            }
            <select data-demon-auth style="background:#0e121c;color:#fff;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:4px 6px;font-size:12px;">
              <option value="strict_captive" ${curAuth === "strict_captive" ? "selected" : ""}>Strict Captive (엄격 감금)</option>
              <option value="lax_captive" ${curAuth === "lax_captive" ? "selected" : ""}>Lax Captive (느슨한 감금)</option>
              <option value="free_resident" ${curAuth === "free_resident" ? "selected" : ""}>Free Resident (자유 주민)</option>
              <option value="trusted_aide" ${curAuth === "trusted_aide" ? "selected" : ""}>Trusted Aide (신뢰·권한 부여)</option>
            </select>
            <button type="button" class="coc2ai-btn" data-tag style="${tagged ? "background:rgba(184,51,85,0.35);border-color:#ff8fa8;color:#ffd8e2;font-weight:700;" : ""}">
              ${tagged ? "🔥 Untag" : "+ Tag Corruptor"}
            </button>
          </div>
        `;
        const placeBtn = row.querySelector("[data-place-wf]");
        if (placeBtn) {
          placeBtn.addEventListener("click", () => {
            ws.observeNpcLocation({
              charId: d.charId,
              displayName: d.displayName,
              roomId: "WAYFORT_P8",
              roomName: "Wayfort Grand Hall",
              areaKey: "WAYFORT",
              timestamp: Number((this.win && this.win.timestamp) || 0),
            });
            ws.evaluateConspiracyStatus({
              residentStore: this.residentStore,
              graph: this.worldSimAdapter ? this.worldSimAdapter.getGraph() : null,
              profiles,
              chars,
              emergentCards: (this.memoryStore && this.memoryStore.emergentCards) || {},
              settings: simCfg,
            });
            this._renderTab();
          });
        }
        row.querySelector("[data-demon-auth]").addEventListener("change", (e) => {
          ws.setNpcAuthority(d.charId, e.target.value, { residentStore: this.residentStore });
          ws.evaluateConspiracyStatus({
            residentStore: this.residentStore,
            graph: this.worldSimAdapter ? this.worldSimAdapter.getGraph() : null,
            profiles,
            chars,
            emergentCards: (this.memoryStore && this.memoryStore.emergentCards) || {},
            settings: simCfg,
          });
          this._renderTab();
        });
        row.querySelector("[data-tag]").addEventListener("click", () => {
          ws.setCorruptorTag(d.charId, !tagged, d.actorInfo);
          ws.evaluateConspiracyStatus({
            residentStore: this.residentStore,
            graph: this.worldSimAdapter ? this.worldSimAdapter.getGraph() : null,
            profiles,
            chars,
            emergentCards: (this.memoryStore && this.memoryStore.emergentCards) || {},
            settings: simCfg,
          });
          this._renderTab();
        });
        return row;
      };

      if (activeDemons.length) {
        for (const d of activeDemons) demonWrap.appendChild(renderDemonRow(d));
      } else {
        demonWrap.innerHTML = `<div class="coc2ai-note">No Wayfort/Underfort demons detected yet. Visit Wayfort or expand other demon profiles below.</div>`;
      }

      if (otherDemons.length) {
        const details = this.win.document.createElement("details");
        details.style.marginTop = "4px";
        details.innerHTML = `<summary style="cursor:pointer;color:#b4c0d4;font-size:12px;">Other Demon Profiles (${otherDemons.length}) — click to expand &amp; tag or mark in Wayfort</summary>`;
        const inner = this.win.document.createElement("div");
        inner.style.cssText = "display:flex;flex-direction:column;gap:5px;margin-top:6px;";
        for (const d of otherDemons) inner.appendChild(renderDemonRow(d));
        details.appendChild(inner);
        demonWrap.appendChild(details);
      }

      // Render Unseen Events + Rumors (with one-click delete without viewing)
      body.querySelector("#coc2ai-ws-clear-viewed").addEventListener("click", () => {
        ws.clearUnseenEvents({ onlyViewed: true });
        this._renderTab();
      });
      body.querySelector("#coc2ai-ws-clear-all").addEventListener("click", () => {
        ws.clearUnseenEvents({ onlyViewed: false });
        this._renderTab();
      });

      const evWrap = body.querySelector("#coc2ai-ws-events");
      if (!recentEvents.length && !rumors.length) {
        evWrap.innerHTML = `<div class="coc2ai-note">No autonomous events recorded yet. Explore towns, let in-game time pass, or use GM Mode to simulate a tick.</div>`;
      } else {
        const kindBadge = {
          conspiracy: "🩸",
          corruption: "🟣",
          intimate: "💕",
          flirt: "💋",
          comedy: "🎭",
          rivalry: "⚡",
          social: "💬",
        };
        for (const ev of recentEvents) {
          const row = this.win.document.createElement("div");
          row.style.cssText =
            "display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;background:rgba(255,255,255,0.03);border-radius:6px;";
          const textToShow =
            simCfg.gmView || (ev.kind !== "corruption" && ev.kind !== "conspiracy")
              ? ev.summary
              : `Unseen stirring involving ${(ev.participants || []).map((p) => p.displayName).join(" & ")} in ${ev.roomName}.`;
          row.innerHTML = `
            <div>
              <span class="coc2ai-note">${kindBadge[ev.kind] || "💬"} [${ev.gameTime} @ ${ev.roomName}]${ev.viewed ? "" : " • NEW"}</span>
              <div style="margin-top:2px;">${textToShow}</div>
            </div>
            <div style="display:flex;gap:4px;flex:0 0 auto;">
              <button type="button" class="coc2ai-btn" data-echo>👁️ Echo</button>
              <button type="button" class="coc2ai-btn danger" data-del title="Dismiss without viewing">×</button>
            </div>
          `;
          row.querySelector("[data-echo]").addEventListener("click", () => {
            this.onOpenEchoEvents([ev]);
          });
          row.querySelector("[data-del]").addEventListener("click", () => {
            ws.removeUnseenEvent(ev.id);
            this._renderTab();
          });
          evWrap.appendChild(row);
        }
      }

      // GM / Observer Mode Detailed Panel
      if (simCfg.gmView) {
        const gm = body.querySelector("#coc2ai-ws-gm-panel");
        const prox = this.worldSimAdapter ? this.worldSimAdapter.getProximityContext(3) : null;
        const corrupted = ws.listCorruptedNpcs();
        const relations = ws.listAllRelations();
        const getStage =
          WorldSimMod && WorldSimMod.getCorruptionStageInfo
            ? WorldSimMod.getCorruptionStageInfo
            : (v) => ({ label: `Stage`, stage: 0 });

        gm.innerHTML = `
          <div class="coc2ai-card" style="border-color:rgba(226,82,118,0.5);">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <div>
                <strong style="color:#ff8fa8;">👁️ GM Panel — Wayfort Conspiracy Status</strong>
                <div class="coc2ai-note" style="margin-top:4px;">
                  Status: <strong>${consp.active ? "ACTIVE" : "DORMANT"}</strong> ·
                  Active Corruptors: <strong>${(consp.activeCorruptorIds || []).join(", ") || "None"}</strong> ·
                  Autonomy Power: <strong>${consp.totalAutonomyPower || 0}</strong> ·
                  Scheme Time: <strong>${consp.schemeHours || 0}h</strong>
                </div>
                <div class="coc2ai-note" style="margin-top:2px;">
                  Subversion Progress: <strong>${consp.subversionProgress || 0}%</strong> ·
                  Takeover Ready: <strong>${consp.takeoverReady ? "YES 🩸" : "No"}</strong> ·
                  Outcome: <strong>${consp.outcome || "none"}</strong> ·
                  Total Ticks: <strong>${ws.tickCount || 0}</strong>
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="coc2ai-btn" id="coc2ai-gm-tick6">⏩ +6h Tick</button>
                <button type="button" class="coc2ai-btn" id="coc2ai-gm-tick24">⏩ +24h (4 Ticks)</button>
                <button type="button" class="coc2ai-btn danger" id="coc2ai-gm-confront">🩸 Trigger Confrontation</button>
              </div>
            </div>
          </div>

          <div class="coc2ai-card">
            <strong>NPC Corruption Ledger (0–100 · Permanent Checkpoints 25/50/75/100 · Species Unchanged)</strong>
            <div class="coc2ai-row" style="margin-top:8px;">
              <div class="coc2ai-field">
                <label>Set Corruption Manually (GM Override — charId)</label>
                <input id="coc2ai-gm-corr-id" type="text" placeholder="e.g. cait, brint, evergreen" />
              </div>
              <div class="coc2ai-field" style="max-width:120px;">
                <label>Value (0–100)</label>
                <input id="coc2ai-gm-corr-val" type="number" min="0" max="100" value="50" />
              </div>
              <div style="flex:0 0 auto;">
                <button type="button" class="coc2ai-btn primary" id="coc2ai-gm-corr-set">Set (GM)</button>
              </div>
            </div>
            <div id="coc2ai-gm-corr-list" style="display:flex;flex-direction:column;gap:6px;margin-top:8px;"></div>
          </div>

          <div class="coc2ai-card">
            <strong>Autonomous NPC-to-NPC Relationships (${relations.length})</strong>
            <div id="coc2ai-gm-rel-list" style="display:flex;flex-direction:column;gap:5px;margin-top:6px;"></div>
          </div>

          <div class="coc2ai-card">
            <strong>Spatial Radar (Current Room &amp; 1–3 Tile Radius)</strong>
            <div class="coc2ai-note" style="margin-top:4px;">
              Current Cell: <strong>${prox ? `${prox.currentRoomName} (${prox.currentRoomId})` : "Unknown"}</strong><br/>
              Same Room: ${prox && prox.here.length ? prox.here.map((a) => a.displayName).join(", ") : "None"}<br/>
              Nearby (1–3 hops): ${prox && prox.nearby.length ? prox.nearby.map((a) => `${a.displayName} (${a.distance}h @ ${a.roomName})`).join(" | ") : "None"}
            </div>
          </div>
        `;

        gm.querySelector("#coc2ai-gm-tick6").addEventListener("click", () => {
          if (this.worldSimAdapter) this.worldSimAdapter.forceSimulateHours(6);
          this._renderTab();
        });
        gm.querySelector("#coc2ai-gm-tick24").addEventListener("click", () => {
          if (this.worldSimAdapter) {
            for (let i = 0; i < 4; i++) this.worldSimAdapter.forceSimulateHours(6);
          }
          this._renderTab();
        });
        gm.querySelector("#coc2ai-gm-confront").addEventListener("click", () => {
          if (this.worldSimAdapter) {
            this.close();
            this.worldSimAdapter.triggerConfrontation();
          }
        });
        gm.querySelector("#coc2ai-gm-corr-set").addEventListener("click", () => {
          const cid = gm.querySelector("#coc2ai-gm-corr-id").value.trim().toLowerCase();
          const val = Number(gm.querySelector("#coc2ai-gm-corr-val").value || 0);
          if (!cid) return;
          ws.setCorruptionDirect(cid, val, {
            displayName: profiles[cid]?.base?.displayName || cid,
          });
          ws.evaluateConspiracyStatus({
            residentStore: this.residentStore,
            graph: this.worldSimAdapter ? this.worldSimAdapter.getGraph() : null,
            profiles,
            chars,
            emergentCards: (this.memoryStore && this.memoryStore.emergentCards) || {},
            settings: simCfg,
          });
          this._renderTab();
        });

        const corrListEl = gm.querySelector("#coc2ai-gm-corr-list");
        if (!corrupted.length) {
          corrListEl.innerHTML = `<div class="coc2ai-note">No NPCs currently have corruption progress.</div>`;
        } else {
          for (const c of corrupted) {
            const st = getStage(c.value);
            const row = this.win.document.createElement("div");
            row.style.cssText =
              "display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;background:rgba(255,255,255,0.03);border-radius:6px;";
            row.innerHTML = `
              <div>
                <strong>${c.displayName}</strong> <span class="coc2ai-badge">${c.value}/100 · ${st.label}</span>
                <span class="coc2ai-note">CP Floor: ${c.checkpoint}${c.masterCharId ? ` · Master: ${c.masterCharId}` : ""}</span>
              </div>
              <div style="display:flex;gap:4px;">
                <button type="button" class="coc2ai-btn" data-p="-15">-15 (Purify)</button>
                <button type="button" class="coc2ai-btn" data-p="+20">+20</button>
                <button type="button" class="coc2ai-btn danger" data-reset>Reset 0</button>
              </div>
            `;
            for (const btn of row.querySelectorAll("[data-p]")) {
              btn.addEventListener("click", () => {
                ws.adjustCorruption(c.charId, Number(btn.getAttribute("data-p")));
                ws.evaluateConspiracyStatus({
                  residentStore: this.residentStore,
                  graph: this.worldSimAdapter ? this.worldSimAdapter.getGraph() : null,
                  profiles,
                  chars,
                  settings: simCfg,
                });
                this._renderTab();
              });
            }
            row.querySelector("[data-reset]").addEventListener("click", () => {
              ws.setCorruptionDirect(c.charId, 0);
              this._renderTab();
            });
            corrListEl.appendChild(row);
          }
        }

        const relListEl = gm.querySelector("#coc2ai-gm-rel-list");
        if (!relations.length) {
          relListEl.innerHTML = `<div class="coc2ai-note">No autonomous NPC-to-NPC relationships recorded yet.</div>`;
        } else {
          for (const r of relations.slice(0, 20)) {
            const div = this.win.document.createElement("div");
            div.className = "coc2ai-note";
            div.innerHTML = `<strong>${r.a} ↔ ${r.b}</strong>: ${r.status} (${r.affinity >= 0 ? "+" : ""}${r.affinity})${r.dominantId ? ` [sway: ${r.dominantId}]` : ""}${r.history?.length ? ` — ${r.history[r.history.length - 1]}` : ""}`;
            relListEl.appendChild(div);
          }
        }
      }
    }

    // 7. Scoped Memory, Sidecar Snapshots & Diagnostics
    _renderMemoryAndStatusTab(body) {
      const summaries = this.memoryStore.summaries || [];
      const fp = this.saveHook.lastBoundFingerprint;
      const pb = this.getProfileBundle();
      const diag = this.session.lastDiagnostics;
      const counts = pb?.counts || { total: 0, bundled: 0, userOverrides: 0 };

      body.innerHTML = `
        <div class="coc2ai-card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <strong>Zero-Contamination Sidecar Sync &amp; Profiles</strong>
            <div class="coc2ai-note">Loaded Profiles: <strong>${counts.total}</strong> (Bundled: ${counts.bundled} · User: ${counts.userOverrides})</div>
            <div class="coc2ai-note">Last Save Fingerprint: ${fp ? `${fp.savestamp} / ${String(fp.hash).slice(0, 10)}... (${fp.source})` : "Not yet saved/loaded"}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="coc2ai-btn" id="coc2ai-reload-prof">Reload Profiles</button>
            <button type="button" class="coc2ai-btn" id="coc2ai-export-mem">Export Bundle</button>
            <button type="button" class="coc2ai-btn" id="coc2ai-import-mem">Import Bundle</button>
            <button type="button" class="coc2ai-btn" id="coc2ai-open-dir">Open Data Folder</button>
          </div>
        </div>

        ${
          diag
            ? `<div class="coc2ai-card"><strong>Last Prompt Compilation</strong><div class="coc2ai-note" style="margin-top:4px;">~${diag.estimatedSystemTokens} system tokens · ${diag.compiledCharacters.map((c) => `${c.displayName} (~${c.tokens}t, ${c.milestones} milestones)`).join(" | ")}</div></div>`
            : ""
        }

        <div class="coc2ai-note">Scoped Memories (${summaries.length}) — isolated by <code>knownBy</code>.</div>
        <div id="coc2ai-sum-list" style="display:flex;flex-direction:column;gap:8px;"></div>
      `;

      body.querySelector("#coc2ai-reload-prof").addEventListener("click", async () => { await this.reloadProfiles(); this._renderTab(); });
      body.querySelector("#coc2ai-export-mem").addEventListener("click", () => this.bridge.exportSnapshots());
      body.querySelector("#coc2ai-import-mem").addEventListener("click", () => this.bridge.importSnapshots());
      body.querySelector("#coc2ai-open-dir").addEventListener("click", () => this.bridge.openDataDir());

      const listEl = body.querySelector("#coc2ai-sum-list");
      if (!summaries.length) {
        listEl.innerHTML = `<div class="coc2ai-note">No conversation summaries yet.</div>`;
      } else {
        for (const s of [...summaries].reverse()) {
          const card = this.win.document.createElement("div");
          card.className = "coc2ai-card";
          card.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span class="coc2ai-note">${s.gameTime || ""} @ ${s.location || "Unknown"} · knownBy: <strong>${(s.knownBy || []).join(", ")}</strong></span>
              <button type="button" class="coc2ai-btn danger" data-del>Delete</button>
            </div>
            <div style="margin-top:6px;">${s.text}</div>
          `;
          card.querySelector("[data-del]").addEventListener("click", () => {
            this.memoryStore.deleteSummary(s.id);
            this._renderTab();
          });
          listEl.appendChild(card);
        }
      }
    }
  }

  return { SettingsModal };
});
