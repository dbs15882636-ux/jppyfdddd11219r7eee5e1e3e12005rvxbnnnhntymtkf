"use strict";

const https = require("https");
const http = require("http");

// Official GitHub Copilot VS Code OAuth Client ID for Device Flow
const COPILOT_CLIENT_ID = "Iv1.b507a08c87ecfe98";
const COPILOT_EDITOR_VERSION = "vscode/1.96.0";
const COPILOT_PLUGIN_VERSION = "copilot-chat/0.24.0";

function validateURL(raw) {
  const u = new URL(raw);
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal)) {
    throw new Error("Only HTTPS URLs or localhost HTTP gateways are allowed.");
  }
  if (u.username || u.password) {
    throw new Error("Credentials must not be embedded in URLs.");
  }
  return u;
}

function redactSecrets(text, headers = {}) {
  let out = String(text || "");
  for (const [k, v] of Object.entries(headers)) {
    if (/authorization|api.?key|token/i.test(k) && v) {
      out = out.split(v).join("[REDACTED]");
      const bare = String(v).replace(/^Bearer\s+/i, "");
      if (bare) out = out.split(bare).join("[REDACTED]");
    }
  }
  return out
    .replace(/Bearer\s+[^\s"<>]+/gi, "Bearer [REDACTED]")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .slice(0, 1600);
}

function parseErrorDetail(raw, headers) {
  let detail;
  try {
    const data = JSON.parse(raw);
    const e = data.error;
    detail =
      typeof e === "string"
        ? e
        : [e?.code, e?.param, e?.message || data.message || data.error_description]
            .filter((x) => typeof x === "string" && x)
            .join(" · ");
  } catch {
    detail = String(raw || "").replace(/<[^>]*>/g, " ").trim();
  }
  return redactSecrets(detail || "Provider did not supply an error message.", headers);
}

function requestJSON(url, { method, headers = {}, body, signal, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = validateURL(url);
    const payload = body === undefined ? null : JSON.stringify(body);
    const reqMethod = method || (payload ? "POST" : "GET");

    const req = (u.protocol === "https:" ? https : http).request(
      u,
      {
        method: reqMethod,
        headers: {
          Accept: "application/json",
          "User-Agent": "CoC2-AI-Mod/1.0",
          ...(payload
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload),
              }
            : {}),
          ...headers,
        },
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
            return reject(
              new Error(`API HTTP ${res.statusCode}: ${parseErrorDetail(raw, headers)}`)
            );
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
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("close", () => signal?.removeEventListener("abort", onAbort));
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error("API request timed out.")));
    req.end(payload);
  });
}

/**
 * GitHub Copilot OAuth Device Flow + Short-Lived Session Token Exchange
 */
class CopilotAuthManager {
  constructor() {
    this._cachedSession = null; // { token, expiresAt, apiBase }
  }

  async startDeviceFlow() {
    const data = await requestJSON("https://github.com/login/device/code", {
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
      verificationUri: data.verification_uri || "https://github.com/login/device",
      expiresIn: data.expires_in || 900,
      interval: data.interval || 5,
    };
  }

  async pollDeviceFlowOnce(deviceCode) {
    const data = await requestJSON("https://github.com/login/oauth/access_token", {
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
      throw new Error("GitHub Copilot token is missing. Please sign in via Settings (F9).");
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
        apiBase: "https://api.githubcopilot.com",
      };
    }

    const data = await requestJSON("https://api.github.com/copilot_internal/v2/token", {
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
      (data.endpoints && data.endpoints.api) || "https://api.githubcopilot.com";
    this._cachedSession = {
      token: data.token,
      expiresAt: Number(data.expires_at) || nowSec + 1500,
      apiBase: apiBase.replace(/\/+$/, ""),
    };
    return this._cachedSession;
  }

  clearCache() {
    this._cachedSession = null;
  }
}

const copilotAuth = new CopilotAuthManager();

function buildCustomHeaders(rawHeaders = {}) {
  const out = {};
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    if (typeof v !== "string" || /[\r\n]/.test(k + v)) continue;
    if (/^(host|content-length|connection)$/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

async function resolveProviderRequest(provider, messages, token, signal) {
  const kind = provider.kind || "copilot";
  const model = (provider.model || "").trim();
  if (!model) throw new Error("Please select or enter a model ID in Settings (F9).");

  const temperature =
    typeof provider.temperature === "number" ? provider.temperature : 0.8;
  const maxTokens =
    typeof provider.maxOutput === "number" ? provider.maxOutput : 1200;
  const topP = typeof provider.topP === "number" ? provider.topP : undefined;
  const frequencyPenalty =
    typeof provider.frequencyPenalty === "number" && provider.frequencyPenalty !== 0
      ? provider.frequencyPenalty
      : undefined;
  const presencePenalty =
    typeof provider.presencePenalty === "number" && provider.presencePenalty !== 0
      ? provider.presencePenalty
      : undefined;
  const customHeaders = buildCustomHeaders(provider.headers);

  if (kind === "copilot") {
    const session = await copilotAuth.getCopilotSessionToken(token, signal);
    const endpoint =
      (provider.endpoint || "").trim() || `${session.apiBase}/chat/completions`;
    return {
      kind: "openai",
      url: endpoint,
      headers: {
        ...customHeaders,
        Authorization: `Bearer ${session.token}`,
        "Copilot-Integration-Id": "vscode-chat",
        "Editor-Version": COPILOT_EDITOR_VERSION,
        "Editor-Plugin-Version": COPILOT_PLUGIN_VERSION,
        "Openai-Intent": "conversation-panel",
      },
      body: {
        model,
        messages,
        stream: false,
        temperature,
        max_tokens: maxTokens,
        ...(topP !== undefined && topP < 1 ? { top_p: topP } : {}),
        ...(frequencyPenalty !== undefined ? { frequency_penalty: frequencyPenalty } : {}),
        ...(presencePenalty !== undefined ? { presence_penalty: presencePenalty } : {}),
      },
    };
  }

  if (kind === "gemini") {
    if (!token) throw new Error("Gemini API key is required.");
    const base =
      (provider.endpoint || "").trim() ||
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const url = base.includes("key=")
      ? base
      : `${base}${base.includes("?") ? "&" : "?"}key=${encodeURIComponent(token)}`;

    const systemParts = [];
    const contents = [];
    let seenNonSystem = false;
    for (const m of messages) {
      if (m.role === "system" && !seenNonSystem) {
        systemParts.push(m.content);
      } else {
        seenNonSystem = true;
        const role = m.role === "assistant" ? "model" : "user";
        const text = m.role === "system" ? `[System Note]\n${m.content}` : m.content;
        const prev = contents[contents.length - 1];
        if (prev && prev.role === role) prev.parts.push({ text });
        else contents.push({ role, parts: [{ text }] });
      }
    }
    if (contents.length === 0) {
      contents.push({
        role: "user",
        parts: [{ text: "[Proceed strictly according to the system direction above.]" }],
      });
    }
    return {
      kind: "gemini",
      url,
      headers: customHeaders,
      body: {
        ...(systemParts.length
          ? { systemInstruction: { parts: [{ text: systemParts.join("\n\n") }] } }
          : {}),
        contents,
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          ...(topP !== undefined && topP < 1 ? { topP } : {}),
        },
      },
    };
  }

  // Standard OpenAI-compatible (OpenRouter, OpenAI, Local LLM, Copilot Proxy, etc.)
  const endpoint = (provider.endpoint || "").trim();
  if (!endpoint) throw new Error("Please configure an API endpoint URL.");
  const host = validateURL(endpoint).hostname;
  const headers = { ...customHeaders };
  if (/^api(?:\.(?:individual|business|enterprise))?\.githubcopilot\.com$/.test(host)) {
    headers["Copilot-Integration-Id"] = headers["Copilot-Integration-Id"] || "vscode-chat";
  }
  if (token) headers.Authorization = `Bearer ${token}`;

  return {
    kind: "openai",
    url: endpoint,
    headers,
    body: {
      model,
      messages,
      stream: false,
      temperature,
      max_tokens: maxTokens,
      ...(topP !== undefined && topP < 1 ? { top_p: topP } : {}),
      ...(frequencyPenalty !== undefined ? { frequency_penalty: frequencyPenalty } : {}),
      ...(presencePenalty !== undefined ? { presence_penalty: presencePenalty } : {}),
    },
  };
}

async function completeChat(provider, messages, token, signal) {
  const req = await resolveProviderRequest(provider, messages, token, signal);
  const data = await requestJSON(req.url, {
    method: "POST",
    headers: req.headers,
    body: req.body,
    signal,
  });

  let text = "";
  let finishReason = "";
  if (req.kind === "gemini") {
    const cand = data.candidates?.[0];
    finishReason = cand?.finishReason || "";
    text = (cand?.content?.parts || [])
      .filter((p) => !p.thought)
      .map((p) => p.text || "")
      .join("");
  } else {
    const choice = data.choices?.[0];
    finishReason = choice?.finish_reason || "";
    const content = choice?.message?.content;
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
    usage: data.usage || data.usageMetadata || null,
  };
}

async function listModels(provider, token, signal) {
  const kind = provider.kind || "copilot";
  if (kind === "gemini") {
    if (!token) throw new Error("Gemini API key is required.");
    const data = await requestJSON(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(token)}`,
      { method: "GET", signal, timeoutMs: 30000 }
    );
    return (data.models || [])
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter(Boolean);
  }

  if (kind === "copilot") {
    const session = await copilotAuth.getCopilotSessionToken(token, signal);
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
    return (data.data || [])
      .filter((m) => m && typeof m.id === "string")
      .map((m) => m.id);
  }

  const endpoint = (provider.endpoint || "").trim();
  const modelsUrl = endpoint.replace(/\/chat\/completions\/?$/, "/models");
  if (!modelsUrl || modelsUrl === endpoint) {
    throw new Error("Could not infer /models URL from endpoint. Enter model ID manually.");
  }
  const headers = buildCustomHeaders(provider.headers);
  if (token) headers.Authorization = `Bearer ${token}`;
  const data = await requestJSON(modelsUrl, {
    method: "GET",
    headers,
    signal,
    timeoutMs: 30000,
  });
  return (data.data || [])
    .filter((m) => m && typeof m.id === "string")
    .map((m) => m.id);
}

module.exports = {
  copilotAuth,
  completeChat,
  listModels,
  requestJSON,
  validateURL,
};
