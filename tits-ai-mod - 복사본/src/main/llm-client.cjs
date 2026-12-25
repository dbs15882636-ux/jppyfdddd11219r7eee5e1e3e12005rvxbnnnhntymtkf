"use strict";

const https = require("https");
const http = require("http");

// Official GitHub Copilot VS Code OAuth Client ID for Device Flow
const COPILOT_CLIENT_ID = "Iv1.b507a08c87ecfe98";
const COPILOT_EDITOR_VERSION = "vscode/1.96.0";
const COPILOT_PLUGIN_VERSION = "copilot-chat/0.24.0";

const DEFAULT_GITHUB_BASE = "https://github.com";
const DEFAULT_GITHUB_API_BASE = "https://api.github.com";
const DEFAULT_COPILOT_API_BASE = "https://api.githubcopilot.com";

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function createCancelToken() {
  const listeners = new Set();
  const signal = {
    aborted: false,
    addEventListener(type, fn) {
      if (type !== "abort" || typeof fn !== "function") return;
      if (signal.aborted) fn();
      else listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "abort") listeners.delete(fn);
    },
  };
  return {
    signal,
    abort() {
      if (signal.aborted) return;
      signal.aborted = true;
      for (const fn of Array.from(listeners)) {
        try {
          fn();
        } catch {
          // ignore listener errors on abort
        }
      }
      listeners.clear();
    },
  };
}

function validateURL(raw) {
  const u = new URL(raw);
  const host = u.hostname;
  const isLocal =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal)) {
    throw new Error("Only HTTPS URLs or localhost HTTP gateways are allowed.");
  }
  if (u.username || u.password) {
    throw new Error("Credentials must not be embedded in URLs.");
  }
  return u;
}

function redactSecrets(text, headers) {
  let out = String(text || "");
  if (headers && typeof headers === "object") {
    for (const entry of Object.entries(headers)) {
      const k = entry[0];
      const v = entry[1];
      if (/authorization|api.?key|token/i.test(k) && v) {
        out = out.split(String(v)).join("[REDACTED]");
        const bare = String(v).replace(/^Bearer\s+/i, "").replace(/^token\s+/i, "");
        if (bare) out = out.split(bare).join("[REDACTED]");
      }
    }
  }
  return out
    .replace(/Bearer\s+[^\s"<>]+/gi, "Bearer [REDACTED]")
    .replace(/token\s+[^\s"<>]+/gi, "token [REDACTED]")
    .replace(/([?&]key=)[^&\s"<>]+/gi, "$1[REDACTED]")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .slice(0, 1600);
}

function parseErrorDetail(raw, headers) {
  let detail;
  try {
    const data = JSON.parse(raw);
    const e = data && data.error;
    if (typeof e === "string") {
      detail = e;
    } else {
      const parts = [
        e && e.code,
        e && e.param,
        (e && e.message) || (data && data.message) || (data && data.error_description),
      ].filter((x) => typeof x === "string" && x);
      detail = parts.join(" · ");
    }
  } catch {
    detail = String(raw || "").replace(/<[^>]*>/g, " ").trim();
  }
  return redactSecrets(detail || "Provider did not supply an error message.", headers);
}

function requestJSON(url, opts) {
  const options = opts || {};
  const method = options.method;
  const headers = options.headers || {};
  const body = options.body;
  const signal = options.signal;
  const timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : 120000;

  return new Promise((resolve, reject) => {
    let u;
    try {
      u = validateURL(url);
    } catch (err) {
      reject(err);
      return;
    }
    const payload = body === undefined ? null : JSON.stringify(body);
    const reqMethod = method || (payload ? "POST" : "GET");
    const transport = u.protocol === "https:" ? https : http;

    const reqHeaders = {
      Accept: "application/json",
      "User-Agent": "TiTS-AI-Mod/1.0",
    };
    if (payload !== null) {
      reqHeaders["Content-Type"] = "application/json";
      reqHeaders["Content-Length"] = Buffer.byteLength(payload);
    }
    for (const entry of Object.entries(headers)) {
      reqHeaders[entry[0]] = entry[1];
    }

    const req = transport.request(
      u,
      {
        method: reqMethod,
        headers: reqHeaders,
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
          if (raw.length > 8 * 1024 * 1024) {
            req.destroy(new Error("API response exceeded 8MB safety limit."));
          }
        });
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(
              new Error(`API HTTP ${res.statusCode}: ${parseErrorDetail(raw, reqHeaders)}`)
            );
            return;
          }
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error("Provider returned non-JSON response."));
          }
        });
      }
    );

    const onAbort = () => req.destroy(new Error("Request cancelled"));
    if (signal && signal.aborted) {
      onAbort();
      return;
    }
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
      req.on("close", () => {
        if (typeof signal.removeEventListener === "function") {
          signal.removeEventListener("abort", onAbort);
        }
      });
    }
    req.on("error", (err) => {
      reject(new Error(redactSecrets(err && err.message ? err.message : String(err), reqHeaders)));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error("API request timed out.")));
    req.end(payload);
  });
}

/**
 * GitHub Copilot OAuth Device Flow + Short-Lived Session Token Exchange
 */
class CopilotAuthManager {
  constructor(opts) {
    const o = opts || {};
    this._githubBase = String(o.githubBaseUrl || DEFAULT_GITHUB_BASE).replace(/\/+$/, "");
    this._apiBase = String(o.apiBaseUrl || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, "");
    this._defaultCopilotBase = String(
      o.copilotApiBaseUrl || DEFAULT_COPILOT_API_BASE
    ).replace(/\/+$/, "");
    this._cachedSession = null; // { token, expiresAt, apiBase }
  }

  async startDeviceFlow() {
    const data = await requestJSON(`${this._githubBase}/login/device/code`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Editor-Version": COPILOT_EDITOR_VERSION,
        "Editor-Plugin-Version": COPILOT_PLUGIN_VERSION,
      },
      body: {
        client_id: COPILOT_CLIENT_ID,
        scope: "read:user",
      },
      timeoutMs: 30000,
    });
    return {
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri: data.verification_uri || `${this._githubBase}/login/device`,
      expiresIn: data.expires_in || 900,
      interval: data.interval || 5,
    };
  }

  async pollDeviceFlowOnce(deviceCode) {
    const data = await requestJSON(`${this._githubBase}/login/oauth/access_token`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Editor-Version": COPILOT_EDITOR_VERSION,
        "Editor-Plugin-Version": COPILOT_PLUGIN_VERSION,
      },
      body: {
        client_id: COPILOT_CLIENT_ID,
        device_code: deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      },
      timeoutMs: 30000,
    });
    if (data.access_token) {
      this._cachedSession = null;
      return { status: "authorized", oauthToken: data.access_token };
    }
    return {
      status: data.error || "authorization_pending",
      description: data.error_description || "",
    };
  }

  async getCopilotSessionToken(githubOAuthToken, signal) {
    if (!githubOAuthToken) {
      throw new Error("GitHub Copilot token is missing. Please sign in via AI Studio (F9).");
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (this._cachedSession && this._cachedSession.expiresAt - 90 > nowSec) {
      return this._cachedSession;
    }

    // If user pasted an already-exchanged Copilot session token (tid=...), use it directly
    if (/tid=/.test(githubOAuthToken)) {
      return {
        token: githubOAuthToken,
        expiresAt: nowSec + 1500,
        apiBase: this._defaultCopilotBase,
      };
    }

    const data = await requestJSON(`${this._apiBase}/copilot_internal/v2/token`, {
      method: "GET",
      headers: {
        Authorization: `token ${githubOAuthToken}`,
        Accept: "application/json",
        "Editor-Version": COPILOT_EDITOR_VERSION,
        "Editor-Plugin-Version": COPILOT_PLUGIN_VERSION,
      },
      signal,
      timeoutMs: 30000,
    });

    if (!data.token) {
      throw new Error("Failed to exchange GitHub OAuth token for a Copilot session token.");
    }

    const apiBase =
      (data.endpoints && data.endpoints.api) || this._defaultCopilotBase;
    this._cachedSession = {
      token: data.token,
      expiresAt: Number(data.expires_at) || nowSec + 1500,
      apiBase: String(apiBase).replace(/\/+$/, ""),
    };
    return this._cachedSession;
  }

  clearCache() {
    this._cachedSession = null;
  }
}

const copilotAuth = new CopilotAuthManager();

function buildCustomHeaders(rawHeaders) {
  const out = {};
  if (!rawHeaders || typeof rawHeaders !== "object") return out;
  for (const entry of Object.entries(rawHeaders)) {
    const k = entry[0];
    const v = entry[1];
    if (typeof v !== "string" || /[\r\n]/.test(k + v)) continue;
    if (/^(host|content-length|connection)$/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Strip prompt cache hints and any internal/non-wire metadata from messages.
 */
function sanitizeMessagesForWire(messages) {
  if (!Array.isArray(messages)) return [];
  const clean = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || typeof m !== "object") continue;
    if (m.type === "cache" || m.role === "cache") continue;
    let role = String(m.role || "user").toLowerCase();
    if (role === "bot" || role === "model") role = "assistant";
    if (role !== "system" && role !== "user" && role !== "assistant") {
      role = "user";
    }
    const content = typeof m.content === "string" ? m.content : String(m.content || "");
    const item = { role, content };
    if (typeof m.name === "string" && m.name.trim()) {
      item.name = m.name.trim();
    }
    clean.push(item);
  }
  return clean;
}

function readOptionalNumber(obj, keys) {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (hasOwn(obj, k) && typeof obj[k] === "number" && Number.isFinite(obj[k])) {
      return obj[k];
    }
  }
  return undefined;
}

function buildOpenAISamplingParams(provider) {
  if (!provider || provider.sendSamplingParams !== true) {
    return {};
  }
  const out = {};
  const temp = readOptionalNumber(provider, ["temperature"]);
  const topP = readOptionalNumber(provider, ["topP", "top_p"]);
  const freqPen = readOptionalNumber(provider, ["frequencyPenalty", "frequency_penalty"]);
  const presPen = readOptionalNumber(provider, ["presencePenalty", "presence_penalty"]);

  if (temp !== undefined) out.temperature = temp;
  if (topP !== undefined) out.top_p = topP;
  if (freqPen !== undefined) out.frequency_penalty = freqPen;
  if (presPen !== undefined) out.presence_penalty = presPen;
  return out;
}

function buildGeminiGenerationConfig(provider) {
  const cfg = {};
  const maxTokens = readOptionalNumber(provider, ["maxOutput", "maxTokens", "max_tokens"]);
  if (maxTokens !== undefined && maxTokens > 0) {
    cfg.maxOutputTokens = maxTokens;
  }
  if (provider && provider.sendSamplingParams === true) {
    const temp = readOptionalNumber(provider, ["temperature"]);
    const topP = readOptionalNumber(provider, ["topP", "top_p"]);
    if (temp !== undefined) cfg.temperature = temp;
    if (topP !== undefined) cfg.topP = topP;
  }
  return cfg;
}

/**
 * Resolve provider config for dual-model routing (`main` vs `aux`).
 */
function resolveProviderForRole(settings, role, override) {
  const safeSettings = settings && typeof settings === "object" ? settings : {};
  const providersMap =
    safeSettings.providers && typeof safeSettings.providers === "object"
      ? safeSettings.providers
      : null;

  let base = {};
  if (providersMap) {
    if (role === "aux" && providersMap.aux && typeof providersMap.aux === "object") {
      base = providersMap.aux;
    } else if (providersMap.main && typeof providersMap.main === "object") {
      base = providersMap.main;
    }
  } else if (safeSettings.provider && typeof safeSettings.provider === "object") {
    base = safeSettings.provider;
  }

  const merged = Object.assign({}, base, override && typeof override === "object" ? override : {});
  if (base.headers || (override && override.headers)) {
    merged.headers = Object.assign({}, base.headers || {}, (override && override.headers) || {});
  }
  return merged;
}

async function resolveProviderRequest(provider, messages, token, signal, opts) {
  const options = opts || {};
  const authMgr = options.copilotAuth || copilotAuth;
  const p = provider || {};
  const kind = p.kind || "copilot";
  const model = String(p.model || "").trim();
  if (!model) {
    throw new Error("Please select or enter a model ID in AI Studio (F9).");
  }

  const wireMessages = sanitizeMessagesForWire(messages);
  const maxTokens = readOptionalNumber(p, ["maxOutput", "maxTokens", "max_tokens"]);
  const samplingParams = buildOpenAISamplingParams(p);
  const customHeaders = buildCustomHeaders(p.headers);

  if (kind === "copilot") {
    const session = await authMgr.getCopilotSessionToken(token, signal);
    const endpoint =
      String(p.endpoint || "").trim() || `${session.apiBase}/chat/completions`;
    const body = Object.assign(
      {
        model,
        messages: wireMessages,
        stream: false,
      },
      maxTokens !== undefined && maxTokens > 0 ? { max_tokens: maxTokens } : {},
      samplingParams
    );
    return {
      kind: "openai",
      url: endpoint,
      headers: Object.assign({}, customHeaders, {
        Authorization: `Bearer ${session.token}`,
        "Copilot-Integration-Id": "vscode-chat",
        "Editor-Version": COPILOT_EDITOR_VERSION,
        "Editor-Plugin-Version": COPILOT_PLUGIN_VERSION,
        "Openai-Intent": "conversation-panel",
      }),
      body,
    };
  }

  if (kind === "gemini") {
    if (!token) throw new Error("Gemini API key is required.");
    const base =
      String(p.endpoint || "").trim() ||
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const url = base.indexOf("key=") !== -1
      ? base
      : `${base}${base.indexOf("?") !== -1 ? "&" : "?"}key=${encodeURIComponent(token)}`;

    const systemParts = [];
    const contents = [];
    let seenNonSystem = false;
    for (let i = 0; i < wireMessages.length; i++) {
      const m = wireMessages[i];
      if (m.role === "system" && !seenNonSystem) {
        systemParts.push(m.content);
      } else {
        seenNonSystem = true;
        const role = m.role === "assistant" ? "model" : "user";
        const text = m.role === "system" ? `[System Note]\n${m.content}` : m.content;
        const prev = contents[contents.length - 1];
        if (prev && prev.role === role) {
          prev.parts.push({ text });
        } else {
          contents.push({ role, parts: [{ text }] });
        }
      }
    }
    if (contents.length === 0) {
      contents.push({
        role: "user",
        parts: [{ text: "[Proceed strictly according to the system direction above.]" }],
      });
    }

    const generationConfig = buildGeminiGenerationConfig(p);
    const body = { contents };
    if (systemParts.length > 0) {
      body.systemInstruction = { parts: [{ text: systemParts.join("\n\n") }] };
    }
    if (Object.keys(generationConfig).length > 0) {
      body.generationConfig = generationConfig;
    }

    return {
      kind: "gemini",
      url,
      headers: customHeaders,
      body,
    };
  }

  // Standard OpenAI-compatible (OpenRouter, OpenAI, Local LLM, Copilot Proxy, etc.)
  const endpoint = String(p.endpoint || "").trim();
  if (!endpoint) throw new Error("Please configure an API endpoint URL.");
  const host = validateURL(endpoint).hostname;
  const headers = Object.assign({}, customHeaders);
  if (/^api(?:\.(?:individual|business|enterprise))?\.githubcopilot\.com$/.test(host)) {
    headers["Copilot-Integration-Id"] = headers["Copilot-Integration-Id"] || "vscode-chat";
  }
  if (token) headers.Authorization = `Bearer ${token}`;

  const body = Object.assign(
    {
      model,
      messages: wireMessages,
      stream: false,
    },
    maxTokens !== undefined && maxTokens > 0 ? { max_tokens: maxTokens } : {},
    samplingParams
  );

  return {
    kind: "openai",
    url: endpoint,
    headers,
    body,
  };
}

async function completeChat(provider, messages, token, signal, opts) {
  const req = await resolveProviderRequest(provider, messages, token, signal, opts);
  const data = await requestJSON(req.url, {
    method: "POST",
    headers: req.headers,
    body: req.body,
    signal,
  });

  let text = "";
  let finishReason = "";
  if (req.kind === "gemini") {
    const cand = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
    finishReason = (cand && cand.finishReason) || "";
    const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
    text = parts
      .filter((p) => p && !p.thought)
      .map((p) => p.text || "")
      .join("");
  } else {
    const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
    finishReason = (choice && choice.finish_reason) || "";
    const content = choice && choice.message ? choice.message.content : "";
    if (typeof content === "string") {
      text = content;
    } else if (Array.isArray(content)) {
      text = content
        .filter((part) => part && part.type === "text")
        .map((part) => part.text || "")
        .join("");
    }
  }

  if (!text.trim()) {
    throw new Error("Provider returned an empty text response.");
  }

  return {
    text: text.trim(),
    finishReason,
    truncated: finishReason === "length" || finishReason === "MAX_TOKENS",
    usage: (data && (data.usage || data.usageMetadata)) || null,
  };
}

async function listModels(provider, token, signal, opts) {
  const options = opts || {};
  const authMgr = options.copilotAuth || copilotAuth;
  const p = provider || {};
  const kind = p.kind || "copilot";

  if (kind === "gemini") {
    if (!token) throw new Error("Gemini API key is required.");
    let modelsUrl = String(p.modelsEndpoint || "").trim();
    if (!modelsUrl && p.endpoint) {
      const cleaned = String(p.endpoint).trim().replace(/\/models\/[^/?]+:generateContent.*$/i, "/models");
      if (cleaned !== String(p.endpoint).trim()) {
        modelsUrl = cleaned;
      }
    }
    if (!modelsUrl) {
      modelsUrl = "https://generativelanguage.googleapis.com/v1beta/models";
    }
    const finalUrl = modelsUrl.indexOf("key=") !== -1
      ? modelsUrl
      : `${modelsUrl}${modelsUrl.indexOf("?") !== -1 ? "&" : "?"}key=${encodeURIComponent(token)}`;
    const data = await requestJSON(finalUrl, {
      method: "GET",
      headers: buildCustomHeaders(p.headers),
      signal,
      timeoutMs: 30000,
    });
    return ((data && data.models) || [])
      .map((m) => String((m && m.name) || "").replace(/^models\//, ""))
      .filter(Boolean);
  }

  if (kind === "copilot") {
    const session = await authMgr.getCopilotSessionToken(token, signal);
    const data = await requestJSON(`${session.apiBase}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${session.token}`,
        "Copilot-Integration-Id": "vscode-chat",
        "Editor-Version": COPILOT_EDITOR_VERSION,
        "Editor-Plugin-Version": COPILOT_PLUGIN_VERSION,
      },
      signal,
      timeoutMs: 30000,
    });
    return ((data && data.data) || [])
      .filter((m) => m && typeof m.id === "string")
      .map((m) => m.id);
  }

  const endpoint = String(p.endpoint || "").trim();
  const modelsUrl = String(p.modelsEndpoint || "").trim() ||
    endpoint.replace(/\/chat\/completions\/?$/, "/models");
  if (!modelsUrl || modelsUrl === endpoint) {
    throw new Error("Could not infer /models URL from endpoint. Enter model ID manually.");
  }
  const headers = buildCustomHeaders(p.headers);
  if (token) headers.Authorization = `Bearer ${token}`;
  const data = await requestJSON(modelsUrl, {
    method: "GET",
    headers,
    signal,
    timeoutMs: 30000,
  });
  return ((data && data.data) || [])
    .filter((m) => m && typeof m.id === "string")
    .map((m) => m.id);
}

module.exports = {
  COPILOT_CLIENT_ID,
  COPILOT_EDITOR_VERSION,
  COPILOT_PLUGIN_VERSION,
  CopilotAuthManager,
  copilotAuth,
  createCancelToken,
  validateURL,
  redactSecrets,
  sanitizeMessagesForWire,
  resolveProviderForRole,
  resolveProviderRequest,
  completeChat,
  listModels,
  requestJSON,
};
