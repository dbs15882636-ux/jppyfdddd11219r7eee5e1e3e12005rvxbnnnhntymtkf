"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const vm = require("node:vm");
const crypto = require("node:crypto");
const zlib = require("node:zlib");

const risupCodec = require("../src/main/risup-codec.cjs");
const llmClient = require("../src/main/llm-client.cjs");
const mainIndex = require("../src/main/index.cjs");
const promptEngine = require("../src/core/risu-prompt-engine.js");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function startMockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let jsonBody = null;
      try {
        if (rawBody) jsonBody = JSON.parse(rawBody);
      } catch {
        // leave null
      }
      await handler(req, res, { rawBody, jsonBody });
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

// ===========================================================================
// 1. risup-codec.cjs Tests
// ===========================================================================

test("risup-codec: RPack table uses official rpack_map.bin, is bijective across all 256 bytes, and masks 0x78", () => {
  const allBytes = Buffer.alloc(256);
  for (let i = 0; i < 256; i++) allBytes[i] = i;

  assert.deepEqual(
    risupCodec.encodeRPack(Buffer.from([0, 1, 2])),
    Buffer.from([196, 13, 30])
  );

  const encoded = risupCodec.encodeRPack(allBytes);
  assert.equal(encoded.length, 256);
  const seen = new Set(encoded);
  assert.equal(seen.size, 256, "RPack mapping must be a bijection of 0..255");
  assert.notEqual(encoded[0x78], 0x78, "RPack must mask zlib magic byte 0x78");

  const decoded = risupCodec.decodeRPack(encoded);
  assert.deepEqual(decoded, allBytes);
});

test("risup-codec: MsgPack round-trips all primitive and container types", () => {
  const longStr = "A".repeat(400) + " 한국어 테스트 🚀";
  const bigArr = Array.from({ length: 25 }, (_, i) => i - 10);
  const bigMap = {};
  for (let i = 0; i < 20; i++) bigMap[`k_${i}`] = i * 1.5;

  const sample = {
    nilVal: null,
    boolTrue: true,
    boolFalse: false,
    posFix: 42,
    negFix: -15,
    uint8Val: 200,
    uint16Val: 50000,
    uint32Val: 3000000000,
    int8Val: -100,
    int16Val: -20000,
    int32Val: -1000000000,
    floatVal: 3.14159265,
    shortStr: "hello",
    longStr,
    binData: Buffer.from([1, 2, 3, 250, 255]),
    bigArr,
    bigMap,
  };

  const packed = risupCodec.encodeMsgpack(sample);
  const unpacked = risupCodec.decodeMsgpack(packed);

  assert.equal(unpacked.nilVal, null);
  assert.equal(unpacked.boolTrue, true);
  assert.equal(unpacked.boolFalse, false);
  assert.equal(unpacked.posFix, 42);
  assert.equal(unpacked.negFix, -15);
  assert.equal(unpacked.uint8Val, 200);
  assert.equal(unpacked.uint16Val, 50000);
  assert.equal(unpacked.uint32Val, 3000000000);
  assert.equal(unpacked.int8Val, -100);
  assert.equal(unpacked.int16Val, -20000);
  assert.equal(unpacked.int32Val, -1000000000);
  assert.ok(Math.abs(unpacked.floatVal - 3.14159265) < 1e-7);
  assert.equal(unpacked.shortStr, "hello");
  assert.equal(unpacked.longStr, longStr);
  assert.deepEqual(Buffer.from(unpacked.binData), sample.binData);
  assert.deepEqual(unpacked.bigArr, bigArr);
  assert.deepEqual(unpacked.bigMap, bigMap);
});

test("risup-codec: .risup and .risupreset round-trips preserve blocks/unknown fields and strip secrets", () => {
  const original = {
    name: "Synthetic Risu Preset",
    apiKey: "sk-should-be-stripped",
    openAIKey: "sk-openai-secret",
    oauthToken: "gho_secret_token",
    headers: {
      Authorization: "Bearer super-secret",
      "X-Custom-Safe": "keep-me",
    },
    promptTemplate: [
      { type: "plain", type2: "main", role: "system", text: "System {{char}}", name: "Main" },
      { type: "chatML", text: "<|im_start|>user\nHi {{user}}<|im_end|>", name: "CML" },
      { type: "memory", innerFormat: "[Mem]\n{{slot}}", role2: "system", name: "Hypa" },
      { type: "authornote", defaultText: "Stay calm", role2: "system", name: "AN" },
      { type: "chat", rangeStart: -10, rangeEnd: "end", name: "History" },
      { type: "cache", name: "cache_main", depth: 2, role: "all" },
    ],
    promptSettings: {
      assistantPrefill: "",
      postEndInnerFormat: "",
      sendChatAsSystem: false,
      sendName: true,
    },
    presetRegex: [{ comment: "strip ooc", in: "\\(OOC:.*\\)", out: "" }],
    lua: "function onOutput(t) return t end",
    customFlags: { customMode: true },
    formatingOrder: ["main", "persona", "description", "chats"],
    promptPreprocess: true,
    unknownFutureField: { nested: [1, 2, 3] },
  };

  // .risup (RPack + zlib + AES-256-GCM)
  const risupBuf = risupCodec.encodeRisupBuffer(original);
  assert.equal(risupCodec.isZlibMagic(risupBuf), false);
  const decodedRisup = risupCodec.decodeRisupBuffer(risupBuf);

  assert.equal(decodedRisup.name, "Synthetic Risu Preset");
  assert.equal(decodedRisup.apiKey, undefined);
  assert.equal(decodedRisup.openAIKey, undefined);
  assert.equal(decodedRisup.oauthToken, undefined);
  assert.equal(decodedRisup.headers.Authorization, undefined);
  assert.equal(decodedRisup.headers["X-Custom-Safe"], "keep-me");
  assert.deepEqual(decodedRisup.promptTemplate, original.promptTemplate);
  assert.deepEqual(decodedRisup.promptSettings, original.promptSettings);
  assert.deepEqual(decodedRisup.presetRegex, original.presetRegex);
  assert.equal(decodedRisup.lua, original.lua);
  assert.deepEqual(decodedRisup.customFlags, original.customFlags);
  assert.deepEqual(decodedRisup.formatingOrder, original.formatingOrder);
  assert.equal(decodedRisup.promptPreprocess, true);
  assert.deepEqual(decodedRisup.unknownFutureField, { nested: [1, 2, 3] });

  // .risupreset (rawZlib: true -> starts with 0x78)
  const risupresetBuf = risupCodec.encodeRisupBuffer(original, { rawZlib: true });
  assert.equal(risupresetBuf[0], 0x78);
  assert.equal(risupCodec.isZlibMagic(risupresetBuf), true);
  const decodedReset = risupCodec.decodeRisupBuffer(risupresetBuf);
  assert.deepEqual(decodedReset.promptTemplate, original.promptTemplate);
});

test("risup-codec: AES-256-GCM uses SHA-256('risupreset') + 12-byte zero IV + 16-byte tag and supports v0 & unencrypted fallback", () => {
  const preset = { name: "V0 Preset", promptTemplate: [{ type: "plain", text: "Hello", role: "system" }] };
  const innerMsgpack = risupCodec.encodeMsgpack(preset);

  // Manually verify AES-256-GCM vector parameters
  const key = crypto.createHash("sha256").update("risupreset", "utf8").digest();
  const iv = Buffer.alloc(12, 0);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(innerMsgpack), cipher.final(), cipher.getAuthTag()]);

  const outerV0 = risupCodec.encodeMsgpack({
    presetVersion: 0,
    type: "preset",
    pres: encrypted,
  });
  const risupV0 = risupCodec.encodeRPack(zlib.deflateSync(outerV0));
  const decodedV0 = risupCodec.decodeRisupBuffer(risupV0);
  assert.equal(decodedV0.name, "V0 Preset");
  assert.equal(decodedV0.promptTemplate[0].text, "Hello");

  // Unencrypted inner MsgPack fallback
  const unencBuf = risupCodec.encodeRisupBuffer(preset, { encrypt: false });
  const decodedUnenc = risupCodec.decodeRisupBuffer(unencBuf);
  assert.equal(decodedUnenc.name, "V0 Preset");
});

test("risup-codec: sanitizePresetForExport strips secrets at >24 nesting depth and handles cyclic refs safely", () => {
  let deep = {
    apiKey: "deep-secret-key",
    token: "deep-token",
    password: "deep-password",
    headers: { Authorization: "Bearer deep-bearer", "X-Keep": "ok" },
    safeVal: 123,
  };
  for (let i = 0; i < 35; i++) {
    deep = { nested: deep };
  }
  const cyclic = { name: "Cyclic", apiKey: "top-secret", deep };
  cyclic.self = cyclic;

  const sanitized = risupCodec.sanitizePresetForExport(cyclic);
  assert.equal(sanitized.apiKey, undefined);
  assert.equal(sanitized.self, undefined);

  let cur = sanitized.deep;
  for (let i = 0; i < 35; i++) cur = cur.nested;
  assert.equal(cur.apiKey, undefined);
  assert.equal(cur.token, undefined);
  assert.equal(cur.password, undefined);
  assert.equal(cur.headers.Authorization, undefined);
  assert.equal(cur.headers["X-Keep"], "ok");
  assert.equal(cur.safeVal, 123);
});

// ===========================================================================
// 2. llm-client.cjs Tests
// ===========================================================================

test("llm-client: validateURL and redactSecrets enforce security rules", () => {
  assert.ok(llmClient.validateURL("https://api.example.com/v1/chat/completions"));
  assert.ok(llmClient.validateURL("http://localhost:5000/v1/chat/completions"));
  assert.ok(llmClient.validateURL("http://127.0.0.1:8080/v1/chat/completions"));
  assert.ok(llmClient.validateURL("http://[::1]:8080/v1/chat/completions"));

  assert.throws(() => llmClient.validateURL("http://remote-server.com/v1"), /HTTPS/);
  assert.throws(() => llmClient.validateURL("https://user:pass@api.example.com/v1"), /embedded/);

  const redacted = llmClient.redactSecrets(
    "Failed with Bearer sk-12345 and https://host/v1?key=AIzaSecretKey",
    { Authorization: "Bearer sk-12345" }
  );
  assert.equal(redacted.includes("sk-12345"), false);
  assert.equal(redacted.includes("AIzaSecretKey"), false);
  assert.ok(redacted.includes("[REDACTED]"));
});

test("llm-client: OpenAI-compatible omits sampling params by default, sends when enabled, and strips cache metadata", async () => {
  const seenBodies = [];
  const srv = await startMockServer((req, res, { jsonBody }) => {
    if (req.url === "/v1/chat/completions") {
      seenBodies.push(jsonBody);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "Acknowledged." }, finish_reason: "stop" }],
          usage: { total_tokens: 42 },
        })
      );
      return;
    }
    if (req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "model-alpha" }, { id: "model-beta" }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const messagesWithCache = [
      { role: "system", content: "Be concise.", cache: { name: "c1", depth: 0, role: "system" } },
      { type: "cache", role: "cache", content: "" },
      { role: "user", content: "Status report?", cachePoint: "user_0" },
    ];

    // Default: sendSamplingParams omitted/false -> temperature/top_p/frequency_penalty/presence_penalty MUST be omitted
    const resDefault = await llmClient.completeChat(
      {
        kind: "openai",
        endpoint: `${srv.baseUrl}/v1/chat/completions`,
        model: "model-alpha",
        temperature: 0.9,
        topP: 0.85,
        frequencyPenalty: 0.5,
        presencePenalty: 0.4,
        maxOutput: 512,
      },
      messagesWithCache,
      "test-api-key"
    );
    assert.equal(resDefault.text, "Acknowledged.");
    assert.equal(seenBodies[0].temperature, undefined);
    assert.equal(seenBodies[0].top_p, undefined);
    assert.equal(seenBodies[0].frequency_penalty, undefined);
    assert.equal(seenBodies[0].presence_penalty, undefined);
    assert.equal(seenBodies[0].max_tokens, 512);
    assert.equal(seenBodies[0].messages.length, 2);
    assert.equal(seenBodies[0].messages[0].cache, undefined);
    assert.equal(seenBodies[0].messages[1].cachePoint, undefined);

    // Explicitly enabled: sendSamplingParams: true -> sampling params MUST be present
    await llmClient.completeChat(
      {
        kind: "openai",
        endpoint: `${srv.baseUrl}/v1/chat/completions`,
        model: "model-alpha",
        sendSamplingParams: true,
        temperature: 0.7,
        topP: 0.9,
        frequencyPenalty: 0.25,
        presencePenalty: 0.15,
      },
      messagesWithCache,
      "test-api-key"
    );
    assert.equal(seenBodies[1].temperature, 0.7);
    assert.equal(seenBodies[1].top_p, 0.9);
    assert.equal(seenBodies[1].frequency_penalty, 0.25);
    assert.equal(seenBodies[1].presence_penalty, 0.15);

    const models = await llmClient.listModels(
      { kind: "openai", endpoint: `${srv.baseUrl}/v1/chat/completions`, model: "model-alpha" },
      "test-api-key"
    );
    assert.deepEqual(models, ["model-alpha", "model-beta"]);
  } finally {
    await srv.close();
  }
});

test("llm-client: Gemini generateContent formats systemInstruction/contents and respects sendSamplingParams", async () => {
  const seenBodies = [];
  const srv = await startMockServer((req, res, { jsonBody }) => {
    if (req.url.startsWith("/v1beta/models/gemini-test:generateContent")) {
      seenBodies.push(jsonBody);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ thought: true, text: "thinking" }, { text: "Gemini reply." }] },
            },
          ],
        })
      );
      return;
    }
    if (req.url.startsWith("/v1beta/models")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "models/gemini-test" }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const msgs = [
      { role: "system", content: "Lead system" },
      { role: "user", content: "Hello" },
      { role: "system", content: "Late system" },
      { role: "assistant", content: "Hi" },
      { role: "user", content: "Next" },
    ];

    const out = await llmClient.completeChat(
      {
        kind: "gemini",
        endpoint: `${srv.baseUrl}/v1beta/models/gemini-test:generateContent`,
        model: "gemini-test",
        temperature: 0.6,
        topP: 0.8,
        maxOutput: 600,
      },
      msgs,
      "gem-key"
    );
    assert.equal(out.text, "Gemini reply.");
    assert.equal(seenBodies[0].systemInstruction.parts[0].text, "Lead system");
    assert.equal(seenBodies[0].contents[0].role, "user");
    assert.equal(seenBodies[0].contents[0].parts.length, 2); // merged "Hello" + "[System Note]\nLate system"
    assert.equal(seenBodies[0].generationConfig.maxOutputTokens, 600);
    assert.equal(seenBodies[0].generationConfig.temperature, undefined);
    assert.equal(seenBodies[0].generationConfig.topP, undefined);

    await llmClient.completeChat(
      {
        kind: "gemini",
        endpoint: `${srv.baseUrl}/v1beta/models/gemini-test:generateContent`,
        model: "gemini-test",
        sendSamplingParams: true,
        temperature: 0.6,
        topP: 0.8,
      },
      msgs,
      "gem-key"
    );
    assert.equal(seenBodies[1].generationConfig.temperature, 0.6);
    assert.equal(seenBodies[1].generationConfig.topP, 0.8);

    const models = await llmClient.listModels(
      {
        kind: "gemini",
        endpoint: `${srv.baseUrl}/v1beta/models/gemini-test:generateContent`,
        model: "gemini-test",
      },
      "gem-key"
    );
    assert.deepEqual(models, ["gemini-test"]);
  } finally {
    await srv.close();
  }
});

test("llm-client: CopilotAuthManager device flow, session caching (expiresAt - 90), and cancellation", async () => {
  let tokenExchangeCount = 0;
  let delayNextChat = false;

  const srv = await startMockServer(async (req, res) => {
    if (req.url === "/login/device/code") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          device_code: "dev_123",
          user_code: "ABCD-1234",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 5,
        })
      );
      return;
    }
    if (req.url === "/login/oauth/access_token") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ access_token: "gho_mock_oauth" }));
      return;
    }
    if (req.url === "/copilot_internal/v2/token") {
      tokenExchangeCount++;
      const nowSec = Math.floor(Date.now() / 1000);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          token: `tid=mock_session_${tokenExchangeCount}`,
          expires_at: nowSec + (tokenExchangeCount === 1 ? 600 : 1200),
          endpoints: { api: srv.baseUrl },
        })
      );
      return;
    }
    if (req.url === "/chat/completions") {
      if (delayNextChat) {
        await new Promise((r) => setTimeout(r, 300));
        if (res.writableEnded) return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "Copilot ok" } }] }));
      return;
    }
    if (req.url === "/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "gpt-4o" }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const mgr = new llmClient.CopilotAuthManager({
      githubBaseUrl: srv.baseUrl,
      apiBaseUrl: srv.baseUrl,
      copilotApiBaseUrl: srv.baseUrl,
    });

    const dev = await mgr.startDeviceFlow();
    assert.equal(dev.deviceCode, "dev_123");
    assert.equal(dev.userCode, "ABCD-1234");

    const polled = await mgr.pollDeviceFlowOnce(dev.deviceCode);
    assert.equal(polled.status, "authorized");
    assert.equal(polled.oauthToken, "gho_mock_oauth");

    // First exchange caches session; second call reuses cache
    const s1 = await mgr.getCopilotSessionToken(polled.oauthToken);
    const s2 = await mgr.getCopilotSessionToken(polled.oauthToken);
    assert.equal(tokenExchangeCount, 1);
    assert.equal(s1.token, s2.token);

    // Force near-expiry (< 90s remaining) -> triggers refresh
    mgr._cachedSession.expiresAt = Math.floor(Date.now() / 1000) + 60;
    const s3 = await mgr.getCopilotSessionToken(polled.oauthToken);
    assert.equal(tokenExchangeCount, 2);
    assert.notEqual(s3.token, s1.token);

    const chatRes = await llmClient.completeChat(
      { kind: "copilot", model: "gpt-4o" },
      [{ role: "user", content: "Ping" }],
      polled.oauthToken,
      null,
      { copilotAuth: mgr }
    );
    assert.equal(chatRes.text, "Copilot ok");

    const models = await llmClient.listModels(
      { kind: "copilot" },
      polled.oauthToken,
      null,
      { copilotAuth: mgr }
    );
    assert.deepEqual(models, ["gpt-4o"]);

    // Cancellation test
    delayNextChat = true;
    const cancelTok = llmClient.createCancelToken();
    const pending = llmClient.completeChat(
      { kind: "copilot", model: "gpt-4o" },
      [{ role: "user", content: "Slow" }],
      polled.oauthToken,
      cancelTok.signal,
      { copilotAuth: mgr }
    );
    setTimeout(() => cancelTok.abort(), 30);
    await assert.rejects(pending, /Request cancelled/);
  } finally {
    await srv.close();
  }
});

// ===========================================================================
// 3. index.cjs IPC & Config/Token Fallback Tests
// ===========================================================================

test("index.cjs: registers all titsai:* IPC channels, manages config/, and enforces aux->shared->main token fallback", async () => {
  const tempRoot = makeTempDir("tits-ai-index-");
  const userDataDir = path.join(tempRoot, "userData");
  const bundledProfilesDir = path.join(tempRoot, "bundledProfiles");
  fs.mkdirSync(bundledProfilesDir, { recursive: true });
  fs.writeFileSync(
    path.join(bundledProfilesDir, "anno.profile.json"),
    JSON.stringify({ charId: "anno", base: { name: "Anno" } })
  );

  const receivedAuthHeaders = [];
  const srv = await startMockServer((req, res, { jsonBody }) => {
    if (req.url === "/main/chat/completions" || req.url === "/aux/chat/completions") {
      receivedAuthHeaders.push({
        url: req.url,
        auth: req.headers.authorization || "",
        model: jsonBody.model,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: `ok:${req.url}` } }] }));
      return;
    }
    if (req.url === "/login/oauth/access_token") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ access_token: "gho_from_poll" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const handlers = {};
  const mockApp = { getPath: () => userDataDir };
  const mockIpcMain = {
    handle(channel, fn) {
      handlers[channel] = fn;
    },
  };
  let nextOpenFile = "";
  let nextSaveFile = "";
  const mockDialog = {
    async showOpenDialog() {
      return { canceled: !nextOpenFile, filePaths: nextOpenFile ? [nextOpenFile] : [] };
    },
    async showSaveDialog() {
      return { canceled: !nextSaveFile, filePath: nextSaveFile };
    },
  };
  const openedPaths = [];
  const mockShell = {
    async openExternal() {},
    async openPath(p) {
      openedPaths.push(p);
    },
  };
  const mockCredentials = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s, "utf8").toString("base64"),
    decryptString: (b) => Buffer.from(b, "base64").toString("utf8"),
  };
  const copilotAuth = new llmClient.CopilotAuthManager({
    githubBaseUrl: srv.baseUrl,
    apiBaseUrl: srv.baseUrl,
  });

  try {
    mainIndex.registerHandlers(mockApp, mockIpcMain, mockDialog, mockShell, {
      bundledProfilesDir,
      credentials: mockCredentials,
      copilotAuth,
    });

    const expectedChannels = [
      "titsai:getConfig",
      "titsai:saveConfig",
      "titsai:setToken",
      "titsai:copilotStartAuth",
      "titsai:copilotPollAuth",
      "titsai:listModels",
      "titsai:completeChat",
      "titsai:cancelRequest",
      "titsai:importRisupFile",
      "titsai:exportRisupFile",
      "titsai:importHypaPreset",
      "titsai:exportHypaPreset",
      "titsai:loadProfiles",
      "titsai:saveUserProfile",
      "titsai:saveSnapshot",
      "titsai:loadSnapshot",
      "titsai:deleteSlotSnapshot",
      "titsai:listSnapshots",
      "titsai:exportSnapshots",
      "titsai:importSnapshots",
      "titsai:openDataDir",
    ];
    for (const ch of expectedChannels) {
      assert.equal(typeof handlers[ch], "function", `Missing IPC handler: ${ch}`);
    }

    // Save main & aux provider settings
    await handlers["titsai:saveConfig"](null, {
      settings: {
        providers: {
          main: { kind: "openai", endpoint: `${srv.baseUrl}/main/chat/completions`, model: "m-main" },
          aux: { kind: "openai", endpoint: `${srv.baseUrl}/aux/chat/completions`, model: "m-aux" },
        },
      },
      preset: { id: "custom1", name: "Custom 1", promptTemplate: [] },
      personas: [{ id: "p1", username: "Steele", personaPrompt: "Brave" }],
      hypav3Presets: [{ id: "h1", name: "Hypa1", settings: { memoryTokensRatio: 0.3 } }],
    });

    const configDir = path.join(userDataDir, "tits-ai-mod", "config");
    assert.ok(fs.existsSync(path.join(configDir, "settings.json")));
    assert.ok(fs.existsSync(path.join(configDir, "presets", "custom1.json")));
    assert.ok(fs.existsSync(path.join(configDir, "personas.json")));
    assert.ok(fs.existsSync(path.join(configDir, "hypav3-presets.json")));

    // Token fallback check:
    // 1) Set main only -> both main and aux fall back to main
    await handlers["titsai:setToken"](null, { slot: "main", token: "tok_main" });
    await handlers["titsai:completeChat"](null, {
      requestId: "r1",
      role: "main",
      messages: [{ role: "user", content: "hi" }],
    });
    await handlers["titsai:completeChat"](null, {
      requestId: "r2",
      role: "aux",
      messages: [{ role: "user", content: "sum" }],
    });
    assert.equal(receivedAuthHeaders[0].auth, "Bearer tok_main");
    assert.equal(receivedAuthHeaders[1].auth, "Bearer tok_main");

    // 2) Set shared -> main uses main, aux prefers shared over main
    await handlers["titsai:setToken"](null, { slot: "shared", token: "tok_shared" });
    await handlers["titsai:completeChat"](null, {
      requestId: "r3",
      role: "main",
      messages: [{ role: "user", content: "hi" }],
    });
    await handlers["titsai:completeChat"](null, {
      requestId: "r4",
      role: "aux",
      messages: [{ role: "user", content: "sum" }],
    });
    assert.equal(receivedAuthHeaders[2].auth, "Bearer tok_main");
    assert.equal(receivedAuthHeaders[3].auth, "Bearer tok_shared");

    // 3) Set aux via copilotPollAuth({ deviceCode, opts: { slot: "aux" } }) -> aux uses aux
    const pollRes = await handlers["titsai:copilotPollAuth"](null, {
      deviceCode: "dc1",
      opts: { slot: "aux" },
    });
    assert.equal(pollRes.slot, "aux");
    await handlers["titsai:completeChat"](null, {
      requestId: "r5",
      role: "aux",
      messages: [{ role: "user", content: "sum" }],
    });
    assert.equal(receivedAuthHeaders[4].auth, "Bearer gho_from_poll");

    // Verify CredentialStore schema + .bak rotation in credentials.enc.json
    const credPath = path.join(configDir, "credentials.enc.json");
    const credBakPath = `${credPath}.bak`;
    assert.ok(fs.existsSync(credPath));
    assert.ok(fs.existsSync(credBakPath), "CredentialStore must rotate previous credentials.enc.json to .bak");
    const credJson = JSON.parse(fs.readFileSync(credPath, "utf8"));
    assert.equal(credJson.version, 1);
    assert.equal(typeof credJson.slots.main, "string");
    assert.equal(typeof credJson.slots.shared, "string");
    assert.equal(typeof credJson.slots.aux, "string");
    assert.equal(mockCredentials.decryptString(credJson.slots.aux), "gho_from_poll");

    // Export & Import .risup via dialog handlers
    nextSaveFile = path.join(tempRoot, "test.risup");
    const expRes = await handlers["titsai:exportRisupFile"](null, {
      name: "Exported",
      promptTemplate: [{ type: "plain", role: "system", text: "Hi" }],
    });
    assert.equal(expRes.exported, true);
    nextOpenFile = nextSaveFile;
    const impRes = await handlers["titsai:importRisupFile"](null);
    assert.equal(impRes.imported, true);
    assert.equal(impRes.preset.name, "Exported");

    // Profiles merge
    await handlers["titsai:saveUserProfile"](null, { charId: "anno", base: { name: "Anno Override" } });
    const profRes = await handlers["titsai:loadProfiles"](null);
    assert.equal(profRes.profiles.anno.base.name, "Anno Override");
    assert.equal(profRes.profiles.anno._source, "user");

    // openDataDir
    await handlers["titsai:openDataDir"](null);
    assert.equal(openedPaths.length, 1);
  } finally {
    await srv.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("index.cjs: integrates with real SnapshotStore for save, load, deleteSlotSnapshot, and exportSnapshots/importSnapshots", async () => {
  const tempRoot = makeTempDir("tits-ai-snap-");
  const userDataDir = path.join(tempRoot, "userData");

  const handlers = {};
  const mockApp = { getPath: () => userDataDir };
  const mockIpcMain = {
    handle(channel, fn) {
      handlers[channel] = fn;
    },
  };
  let nextOpenFile = "";
  let nextSaveFile = "";
  const mockDialog = {
    async showOpenDialog() {
      return { canceled: !nextOpenFile, filePaths: nextOpenFile ? [nextOpenFile] : [] };
    },
    async showSaveDialog() {
      return { canceled: !nextSaveFile, filePath: nextSaveFile };
    },
  };
  const mockShell = { async openExternal() {}, async openPath() {} };

  try {
    mainIndex.registerHandlers(mockApp, mockIpcMain, mockDialog, mockShell);

    const saved1 = await handlers["titsai:saveSnapshot"](null, {
      fingerprint: "fp_slot1_abc",
      slotKey: "manual_1",
      meta: { charName: "Steele" },
      state: { ledger: { items: ["Keycard"] } },
    });
    assert.equal(saved1.slotKey, "manual_1");

    await handlers["titsai:saveSnapshot"](null, {
      fingerprint: "fp_slot2_def",
      slotKey: "manual_2",
      meta: { charName: "Steele" },
      state: { ledger: { items: ["Blaster"] } },
    });

    const listBefore = await handlers["titsai:listSnapshots"](null);
    assert.equal(listBefore.length, 2);

    const loaded1 = await handlers["titsai:loadSnapshot"](null, {
      fingerprint: "fp_slot1_abc",
      slotKey: "manual_1",
    });
    assert.deepEqual(loaded1.state.ledger.items, ["Keycard"]);

    nextSaveFile = path.join(tempRoot, "exported-snapshots.json");
    const exportRes = await handlers["titsai:exportSnapshots"](null);
    assert.equal(exportRes.exported, true);
    assert.equal(exportRes.count, 2);

    const delRes = await handlers["titsai:deleteSlotSnapshot"](null, {
      slotKey: "1",
      isAutosave: false,
    });
    assert.equal(delRes.deleted, true);
    assert.equal(delRes.slotKey, "manual_1");

    const loadedAfterDel = await handlers["titsai:loadSnapshot"](null, {
      fingerprint: "fp_slot1_abc",
      slotKey: "manual_1",
    });
    assert.equal(loadedAfterDel, null);

    nextOpenFile = nextSaveFile;
    const importRes = await handlers["titsai:importSnapshots"](null);
    assert.equal(importRes.imported, 2);

    const restored = await handlers["titsai:loadSnapshot"](null, {
      fingerprint: "fp_slot1_abc",
      slotKey: "manual_1",
    });
    assert.deepEqual(restored.state.ledger.items, ["Keycard"]);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

// ===========================================================================
// 4. risu-prompt-engine.js Tests
// ===========================================================================

test("risu-prompt-engine: works as UMD module in browser globalThis.TiTSAI.RisuPromptEngine", () => {
  const code = fs.readFileSync(
    path.join(__dirname, "../src/core/risu-prompt-engine.js"),
    "utf8"
  );
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  assert.ok(sandbox.TiTSAI && sandbox.TiTSAI.RisuPromptEngine);
  assert.equal(typeof sandbox.TiTSAI.RisuPromptEngine.buildPrompt, "function");
  assert.equal(typeof sandbox.TiTSAI.RisuPromptEngine.estimateTokens, "function");
});

test("risu-prompt-engine: default preset has 0% hidden prompts, zero language directive, and disables sampling params", () => {
  const preset = promptEngine.createDefaultPreset();
  assert.equal(preset.sendSamplingParams, false);

  const allText = preset.promptTemplate.map((b) => b.text || "").join("\n");
  assert.equal(/respond\s+in\s+(korean|japanese|chinese|english)/i.test(allText), false);
  assert.equal(/always\s+write\s+in/i.test(allText), false);

  // State delta block is visible/editable in inline mode, omitted in aux/off modes
  const inlineOut = promptEngine.buildPrompt({ preset, stateExtractionMode: "inline" });
  assert.ok(
    inlineOut.trace.some((t) => t.blockName === "TiTS State Delta Format"),
    "inline mode must include editable TiTS State Delta Format block"
  );
  const auxOut = promptEngine.buildPrompt({ preset, stateExtractionMode: "aux" });
  assert.equal(
    auxOut.trace.some((t) => t.blockName === "TiTS State Delta Format"),
    false,
    "aux mode must suppress inline delta block"
  );
  const offOut = promptEngine.buildPrompt({ preset, stateExtractionMode: "off" });
  assert.equal(
    offOut.trace.some((t) => t.blockName === "TiTS State Delta Format"),
    false
  );
  assert.ok(promptEngine.DEFAULT_AUX_EXTRACTION_PROMPT.includes("<tits_delta>"));
});

test("risu-prompt-engine: expands all 6 PromptItem block types, all 10 TiTS macros, trace, and system-order warnings without reordering", () => {
  const customPreset = {
    name: "Full 6-Block Test",
    promptSettings: { sendName: true },
    promptTemplate: [
      {
        type: "plain",
        type2: "main",
        role: "system",
        name: "Main",
        text: "Char={{char}}, User={{user}}, Loc={{tits_location}}, Time={{tits_time}}",
      },
      {
        type: "persona",
        name: "PersonaSlot",
        role2: "system",
        innerFormat: "[Persona]\n{{slot}}",
      },
      {
        type: "description",
        name: "DescSlot",
        role2: "system",
        innerFormat: "[Desc]\n{{slot}}",
      },
      {
        type: "lorebook",
        name: "LoreSlot",
        role2: "system",
        innerFormat: "[Lore]\n{{slot}}",
      },
      {
        type: "memory",
        name: "MemSlot",
        role2: "system",
        innerFormat: "[Hypa]\n{{slot}}",
      },
      {
        type: "plain",
        type2: "globalNote",
        role: "system",
        name: "MacrosNote",
        text: "Body={{tits_pc_body}} | Outfit={{tits_pc_outfit}} | Status={{tits_pc_status}} | Crew={{tits_crew_outfits}} | Ledger={{tits_active_ledger}}",
      },
      {
        type: "authornote",
        name: "AuthorNote",
        role2: "system",
        innerFormat: "[AN]\n{{slot}}",
        defaultText: "Default AN for {{char}}",
      },
      {
        type: "chat",
        name: "ChatSlice",
        rangeStart: -2,
        rangeEnd: "end",
      },
      {
        type: "chatML",
        name: "ChatMLBlock",
        text: "<|im_start|>user\nPing {{user}}<|im_end|>\n<|im_start|>system\nLate system after user!<|im_end|>",
      },
      {
        type: "postEverything",
        name: "PostEnd",
        role2: "system",
        innerFormat: "[Post]\n{{slot}}",
      },
      {
        type: "cache",
        name: "MainCache",
        depth: 0,
        role: "user",
      },
    ],
  };

  const context = {
    charName: "Anno",
    persona: { username: "Nova", personaPrompt: "Curious explorer ({{user}})" },
    pcBody: "Human, 5'10\"",
    pcOutfit: "Flight Suit [Locked]",
    pcStatus: "HP 100/100",
    location: "Tarkus / Nova Station",
    time: "Day 4, 14:30",
    crewOutfits: "Anno: Tech Jacket",
    activeLedger: "Quest: Repair Thrusters",
    profileText: "Anno is an ausar engineer.",
    extraContextBlocks: [{ title: "Sector", content: "Orbital dockyard" }],
    memoryText: "Previously fixed the reactor.",
    postEverythingText: "Stay in character.",
    chatLog: [
      { role: "user", content: "Old turn" },
      { role: "user", content: "Recent user turn", name: "Nova" },
      { role: "assistant", content: "Recent bot turn", name: "Anno" },
    ],
  };

  const built = promptEngine.buildPrompt({ preset: customPreset, context });

  // Verify all 10 macros expanded
  const joined = built.messages.map((m) => m.content).join("\n");
  assert.ok(joined.includes("Char=Anno, User=Nova, Loc=Tarkus / Nova Station, Time=Day 4, 14:30"));
  assert.ok(joined.includes("Curious explorer (Nova)"));
  assert.ok(joined.includes("Body=Human, 5'10\""));
  assert.ok(joined.includes("Outfit=Flight Suit [Locked]"));
  assert.ok(joined.includes("Status=HP 100/100"));
  assert.ok(joined.includes("Crew=Anno: Tech Jacket"));
  assert.ok(joined.includes("Ledger=Quest: Repair Thrusters"));

  // Verify chat slicing (-2 => last 2 turns only)
  assert.equal(joined.includes("Old turn"), false);
  assert.ok(joined.includes("Recent user turn"));
  assert.ok(joined.includes("Recent bot turn"));

  // Verify system-after-non-system warning WITHOUT reordering
  assert.ok(built.warnings.length >= 2);
  const lateSystemIdx = built.messages.findIndex((m) => m.content.includes("Late system after user!"));
  const pingUserIdx = built.messages.findIndex((m) => m.content.includes("Ping Nova"));
  assert.ok(lateSystemIdx > pingUserIdx, "Messages must NOT be silently reordered");

  // Verify trace matches messages length and carries required fields
  assert.equal(built.trace.length, built.messages.length);
  for (let i = 0; i < built.trace.length; i++) {
    const t = built.trace[i];
    assert.equal(t.index, i);
    assert.equal(t.role, built.messages[i].role);
    assert.equal(typeof t.sourceTag, "string");
    assert.equal(typeof t.blockName, "string");
    assert.ok(t.tokens > 0);
  }

  // Verify cache block attached metadata and stripCacheMetadata removes it cleanly
  assert.equal(built.cacheHints.length, 1);
  const stripped = promptEngine.stripCacheMetadata(built.messages);
  for (const m of stripped) {
    assert.equal(m.cache, undefined);
  }

  // Verify estimateTokens handles English & Korean
  assert.equal(promptEngine.estimateTokens(""), 0);
  assert.ok(promptEngine.estimateTokens("Hello world!") > 0);
  assert.ok(promptEngine.estimateTokens("안녕하세요 테스트입니다") >= 5);
});
