"use strict";

const zlib = require("zlib");
const crypto = require("crypto");

const RISUP_KEY = crypto.createHash("sha256").update("risupreset", "utf8").digest();
const RISUP_ZERO_IV = Buffer.alloc(12, 0);

// Official kwaroran/Risuai 512-byte rpack_map.bin (256-byte encode table + 256-byte decode table)
const RPACK_MAP = Buffer.from(
  "xA0eC70rP1X8RW71ZlNPGuC7MJSGumu/QVBvm+/etxBhFyDfMomonW2ryZAADF2v0sFW5RZkkYJldJfKI9ZS0f+0oOgvilg4WmAZlknb18g7PkNLpWNHqmopkvQVz2I0eNMdPOIFjipXDhvNTC3yQCwleUgPsnq1p2w35px7VH7+h9yaAuQzouuxLgPdmaaw59WIGIN89r7hXJ/DIUYfCE7QdhJf7v2PROqjXosoCTWeacwKx4UHrUrzd+ln1NqEgJO2TXP6JyZ/BMb78XI5UcI2qWis+O3FucvOdaQ9gdlCcByVEbzYjJj5WaET9xR9s+xxwOON8AGuWzEGJCI6uCz3hIvJZfu2n66zAy0BaXQf5KPs7lw0IZNKD2riYgKeIpz9PPxxx8atWWcFcG2KRBL6JIZfr9F6R87+UGPdUQZvGOBSqAmdVnNMuFNsw6AOGc8+DX4HMmhG6kj5mS6rpEkgXlU1OAy807FYFnkoChrh8s3EOduiumBydn2V73/IwN43lL+1FIGSJUWs5/Vmpys2WsET40s66I2DG3wnsJpC64eq3FSOeCbSVynUt/gvj4l18EF3wh7/2BUR5QSXF/Mx0JsA18q0Tyo72bJr2l2hPzBhvZE9Tubfvk2CjB0jEJhk9IUze5BDu6mI8dalHPbMbrlbC5bt1enFywimgEA=",
  "base64"
);
const RPACK_ENCODE = RPACK_MAP.subarray(0, 256);
const RPACK_DECODE = RPACK_MAP.subarray(256, 512);

function toBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) {
    return Buffer.from(input);
  }
  throw new TypeError("Expected Buffer, Uint8Array, or ArrayBuffer.");
}

function encodeRPack(input) {
  const src = toBuffer(input);
  const out = Buffer.allocUnsafe(src.length);
  for (let i = 0; i < src.length; i++) {
    out[i] = RPACK_ENCODE[src[i]];
  }
  return out;
}

function decodeRPack(input) {
  const src = toBuffer(input);
  const out = Buffer.allocUnsafe(src.length);
  for (let i = 0; i < src.length; i++) {
    out[i] = RPACK_DECODE[src[i]];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pure-JS MsgPack Encoder & Decoder (zero external npm dependencies)
// ---------------------------------------------------------------------------

function encodeMsgpack(value) {
  const chunks = [];

  function pushByte(b) {
    chunks.push(Buffer.from([b & 0xff]));
  }

  function pushUInt16BE(n) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16BE(n, 0);
    chunks.push(b);
  }

  function pushUInt32BE(n) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32BE(n >>> 0, 0);
    chunks.push(b);
  }

  function writeValue(v) {
    if (v === null || v === undefined) {
      pushByte(0xc0);
      return;
    }
    if (typeof v === "boolean") {
      pushByte(v ? 0xc3 : 0xc2);
      return;
    }
    if (typeof v === "number") {
      if (Number.isInteger(v) && Number.isSafeInteger(v)) {
        if (v >= 0 && v <= 0x7f) {
          pushByte(v);
          return;
        }
        if (v >= -32 && v < 0) {
          pushByte(0xe0 | (v + 32));
          return;
        }
        if (v >= 0 && v <= 0xff) {
          pushByte(0xcc);
          pushByte(v);
          return;
        }
        if (v >= 0 && v <= 0xffff) {
          pushByte(0xcd);
          pushUInt16BE(v);
          return;
        }
        if (v >= 0 && v <= 0xffffffff) {
          pushByte(0xce);
          pushUInt32BE(v);
          return;
        }
        if (v >= -128 && v <= 127) {
          const b = Buffer.allocUnsafe(2);
          b[0] = 0xd0;
          b.writeInt8(v, 1);
          chunks.push(b);
          return;
        }
        if (v >= -32768 && v <= 32767) {
          const b = Buffer.allocUnsafe(3);
          b[0] = 0xd1;
          b.writeInt16BE(v, 1);
          chunks.push(b);
          return;
        }
        if (v >= -2147483648 && v <= 2147483647) {
          const b = Buffer.allocUnsafe(5);
          b[0] = 0xd2;
          b.writeInt32BE(v, 1);
          chunks.push(b);
          return;
        }
      }
      // float64 (covers floats and large integers)
      const b = Buffer.allocUnsafe(9);
      b[0] = 0xcb;
      b.writeDoubleBE(v, 1);
      chunks.push(b);
      return;
    }
    if (typeof v === "string") {
      const strBuf = Buffer.from(v, "utf8");
      const len = strBuf.length;
      if (len <= 31) {
        pushByte(0xa0 | len);
      } else if (len <= 0xff) {
        pushByte(0xd9);
        pushByte(len);
      } else if (len <= 0xffff) {
        pushByte(0xda);
        pushUInt16BE(len);
      } else {
        pushByte(0xdb);
        pushUInt32BE(len);
      }
      chunks.push(strBuf);
      return;
    }
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) {
      const binBuf = toBuffer(v);
      const len = binBuf.length;
      if (len <= 0xff) {
        pushByte(0xc4);
        pushByte(len);
      } else if (len <= 0xffff) {
        pushByte(0xc5);
        pushUInt16BE(len);
      } else {
        pushByte(0xc6);
        pushUInt32BE(len);
      }
      chunks.push(binBuf);
      return;
    }
    if (Array.isArray(v)) {
      const len = v.length;
      if (len <= 15) {
        pushByte(0x90 | len);
      } else if (len <= 0xffff) {
        pushByte(0xdc);
        pushUInt16BE(len);
      } else {
        pushByte(0xdd);
        pushUInt32BE(len);
      }
      for (let i = 0; i < len; i++) {
        writeValue(v[i]);
      }
      return;
    }
    if (typeof v === "object") {
      const entries = [];
      const keys = Object.keys(v);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const val = v[k];
        if (val !== undefined && typeof val !== "function" && typeof val !== "symbol") {
          entries.push([k, val]);
        }
      }
      const len = entries.length;
      if (len <= 15) {
        pushByte(0x80 | len);
      } else if (len <= 0xffff) {
        pushByte(0xde);
        pushUInt16BE(len);
      } else {
        pushByte(0xdf);
        pushUInt32BE(len);
      }
      for (let i = 0; i < len; i++) {
        writeValue(entries[i][0]);
        writeValue(entries[i][1]);
      }
      return;
    }
    // Fallback for unsupported primitives
    pushByte(0xc0);
  }

  writeValue(value);
  return Buffer.concat(chunks);
}

function decodeMsgpack(input) {
  const buf = toBuffer(input);
  let offset = 0;

  function ensureBytes(n) {
    if (offset + n > buf.length) {
      throw new Error("Unexpected end of MsgPack buffer.");
    }
  }

  function readUInt8() {
    ensureBytes(1);
    return buf[offset++];
  }

  function readUInt16BE() {
    ensureBytes(2);
    const val = buf.readUInt16BE(offset);
    offset += 2;
    return val;
  }

  function readUInt32BE() {
    ensureBytes(4);
    const val = buf.readUInt32BE(offset);
    offset += 4;
    return val;
  }

  function readStr(len) {
    ensureBytes(len);
    const s = buf.toString("utf8", offset, offset + len);
    offset += len;
    return s;
  }

  function readBin(len) {
    ensureBytes(len);
    const b = Buffer.from(buf.subarray(offset, offset + len));
    offset += len;
    return b;
  }

  function readArray(len) {
    const arr = new Array(len);
    for (let i = 0; i < len; i++) {
      arr[i] = readValue();
    }
    return arr;
  }

  function readMap(len) {
    const obj = {};
    for (let i = 0; i < len; i++) {
      const k = readValue();
      const val = readValue();
      const key = String(k);
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        continue;
      }
      obj[key] = val;
    }
    return obj;
  }

  function readValue() {
    const byte = readUInt8();

    if (byte <= 0x7f) return byte; // positive fixint
    if (byte >= 0xe0) return byte - 256; // negative fixint
    if (byte >= 0x80 && byte <= 0x8f) return readMap(byte & 0x0f); // fixmap
    if (byte >= 0x90 && byte <= 0x9f) return readArray(byte & 0x0f); // fixarray
    if (byte >= 0xa0 && byte <= 0xbf) return readStr(byte & 0x1f); // fixstr

    switch (byte) {
      case 0xc0:
        return null;
      case 0xc2:
        return false;
      case 0xc3:
        return true;
      case 0xc4:
        return readBin(readUInt8());
      case 0xc5:
        return readBin(readUInt16BE());
      case 0xc6:
        return readBin(readUInt32BE());
      case 0xca: {
        ensureBytes(4);
        const val = buf.readFloatBE(offset);
        offset += 4;
        return val;
      }
      case 0xcb: {
        ensureBytes(8);
        const val = buf.readDoubleBE(offset);
        offset += 8;
        return val;
      }
      case 0xcc:
        return readUInt8();
      case 0xcd:
        return readUInt16BE();
      case 0xce:
        return readUInt32BE();
      case 0xcf: {
        ensureBytes(8);
        const hi = buf.readUInt32BE(offset);
        const lo = buf.readUInt32BE(offset + 4);
        offset += 8;
        return hi * 4294967296 + lo;
      }
      case 0xd0: {
        ensureBytes(1);
        const val = buf.readInt8(offset);
        offset += 1;
        return val;
      }
      case 0xd1: {
        ensureBytes(2);
        const val = buf.readInt16BE(offset);
        offset += 2;
        return val;
      }
      case 0xd2: {
        ensureBytes(4);
        const val = buf.readInt32BE(offset);
        offset += 4;
        return val;
      }
      case 0xd3: {
        ensureBytes(8);
        const hi = buf.readInt32BE(offset);
        const lo = buf.readUInt32BE(offset + 4);
        offset += 8;
        return hi * 4294967296 + lo;
      }
      case 0xd9:
        return readStr(readUInt8());
      case 0xda:
        return readStr(readUInt16BE());
      case 0xdb:
        return readStr(readUInt32BE());
      case 0xdc:
        return readArray(readUInt16BE());
      case 0xdd:
        return readArray(readUInt32BE());
      case 0xde:
        return readMap(readUInt16BE());
      case 0xdf:
        return readMap(readUInt32BE());
      default:
        throw new Error(`Unsupported MsgPack format byte: 0x${byte.toString(16)}`);
    }
  }

  return readValue();
}

// ---------------------------------------------------------------------------
// AES-256-GCM Inner Encryption / Decryption
// ---------------------------------------------------------------------------

function encryptRisupInner(plainInput) {
  const plainBuf = toBuffer(plainInput);
  const cipher = crypto.createCipheriv("aes-256-gcm", RISUP_KEY, RISUP_ZERO_IV);
  const enc = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag(); // 16 bytes
  return Buffer.concat([enc, tag]);
}

function decryptRisupInner(cipherInput) {
  const buf = toBuffer(cipherInput);
  if (buf.length < 16) {
    throw new Error("Encrypted .risup payload is too short for GCM auth tag.");
  }
  const ciphertext = buf.subarray(0, buf.length - 16);
  const authTag = buf.subarray(buf.length - 16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", RISUP_KEY, RISUP_ZERO_IV);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

// ---------------------------------------------------------------------------
// Secret Stripping & Preset Normalization
// ---------------------------------------------------------------------------

const SECRET_KEY_PATTERN = /^(?:api.?key|openaikey|proxykey|oobakey|novelaikey|koboldkey|geminikey|anthropickey|customkey|oauthtoken|accesstoken|refreshtoken|token|password|secret|authorization)$/i;

function cloneAndSanitize(value, seen) {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return Buffer.from(value);
  }
  const visited = seen || new WeakSet();
  if (visited.has(value)) {
    return undefined;
  }
  visited.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => cloneAndSanitize(item, visited));
    }
    const out = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (SECRET_KEY_PATTERN.test(k)) {
        continue;
      }
      if (k === "headers" && value[k] && typeof value[k] === "object" && !Array.isArray(value[k])) {
        const cleanHeaders = {};
        const hKeys = Object.keys(value[k]);
        for (let j = 0; j < hKeys.length; j++) {
          const hk = hKeys[j];
          if (!/^(?:authorization|x-api-key|api-key)$/i.test(hk)) {
            cleanHeaders[hk] = cloneAndSanitize(value[k][hk], visited);
          }
        }
        out[k] = cleanHeaders;
        continue;
      }
      out[k] = cloneAndSanitize(value[k], visited);
    }
    return out;
  } finally {
    visited.delete(value);
  }
}

function sanitizePresetForExport(preset) {
  if (!preset || typeof preset !== "object") {
    throw new Error("Preset must be a non-null object.");
  }
  return cloneAndSanitize(preset);
}

function isZlibMagic(input) {
  const buf = toBuffer(input);
  return buf.length >= 2 && buf[0] === 0x78;
}

/**
 * Decode a .risup or .risupreset binary buffer into a preset object.
 */
function decodeRisupBuffer(input, opts) {
  const options = opts || {};
  const buf = toBuffer(input);
  if (buf.length < 2) {
    throw new Error("Invalid .risup buffer: too short.");
  }

  let inflated;
  if (buf[0] === 0x78) {
    // .risupreset raw zlib container
    try {
      inflated = zlib.inflateSync(buf);
    } catch (err) {
      // Fallback in case an RPack stream coincidentally began with 0x78
      inflated = zlib.inflateSync(decodeRPack(buf));
    }
  } else {
    // .risup RPack + zlib container
    inflated = zlib.inflateSync(decodeRPack(buf));
  }

  const outer = decodeMsgpack(inflated);
  if (!outer || typeof outer !== "object") {
    throw new Error("Invalid .risup container: root MsgPack is not an object.");
  }

  let presetObj = outer;
  const isEnvelope =
    outer.presetVersion === 0 ||
    outer.presetVersion === 2 ||
    outer.type === "preset" ||
    outer.preset !== undefined ||
    outer.pres !== undefined;

  if (isEnvelope) {
    const innerRaw = outer.preset !== undefined ? outer.preset : outer.pres;
    if (!innerRaw) {
      throw new Error("Invalid .risup envelope: missing preset payload.");
    }
    const innerBuf = toBuffer(innerRaw);
    let innerMsgpackBuf;
    if (options.encrypted === false) {
      innerMsgpackBuf = innerBuf;
    } else {
      try {
        innerMsgpackBuf = decryptRisupInner(innerBuf);
      } catch (err) {
        if (options.strictEncryption === true) {
          throw err;
        }
        // Unencrypted MsgPack fallback
        innerMsgpackBuf = innerBuf;
      }
    }
    presetObj = decodeMsgpack(innerMsgpackBuf);
  }

  if (!presetObj || typeof presetObj !== "object" || Array.isArray(presetObj)) {
    throw new Error("Decoded .risup preset is not a valid object.");
  }

  const sanitized = cloneAndSanitize(presetObj);
  if (sanitized.promptTemplate && !Array.isArray(sanitized.promptTemplate)) {
    sanitized.promptTemplate = [];
  }
  return sanitized;
}

/**
 * Encode a preset object into a .risup (RPack + zlib) or .risupreset (rawZlib) Buffer.
 */
function encodeRisupBuffer(preset, opts) {
  const options = opts || {};
  const sanitized = sanitizePresetForExport(preset);
  const innerMsgpack = encodeMsgpack(sanitized);
  const innerPayload =
    options.encrypt === false ? innerMsgpack : encryptRisupInner(innerMsgpack);

  const presetVersion = options.presetVersion === 0 ? 0 : 2;
  const outer =
    presetVersion === 0
      ? { presetVersion: 0, type: "preset", pres: innerPayload }
      : { presetVersion: 2, type: "preset", preset: innerPayload };

  const outerMsgpack = encodeMsgpack(outer);
  const deflated = zlib.deflateSync(outerMsgpack);

  if (options.rawZlib === true) {
    return deflated;
  }
  return encodeRPack(deflated);
}

module.exports = {
  encodeRPack,
  decodeRPack,
  encodeMsgpack,
  decodeMsgpack,
  encryptRisupInner,
  decryptRisupInner,
  sanitizePresetForExport,
  isZlibMagic,
  decodeRisupBuffer,
  encodeRisupBuffer,
};
