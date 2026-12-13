(function (root) {
  'use strict';

  const TAG_RED   = new Uint8Array([0x1A, 0x07, 0x00, 0x00, 0x00, 0x00, 0x03]);
  const TAG_BLUE  = new Uint8Array([0x1A, 0x07, 0x00, 0x00, 0x00, 0x00, 0x02]);
  const TAG_BLACK = new Uint8Array([0x1A, 0x07, 0x00, 0x00, 0x00, 0x00, 0x01]);

  const sjisDecoder = new TextDecoder('shift_jis');
  let sjisEncodeMap = null;

  function buildSjisEncodeMap() {
    if (sjisEncodeMap) return sjisEncodeMap;
    const map = new Map();

    // 1-byte ASCII & half-width katakana
    for (let b = 0x00; b <= 0x7F; b++) {
      const ch = sjisDecoder.decode(new Uint8Array([b]));
      if (!map.has(ch)) map.set(ch, new Uint8Array([b]));
    }
    for (let b = 0xA1; b <= 0xDF; b++) {
      const ch = sjisDecoder.decode(new Uint8Array([b]));
      if (ch !== '\uFFFD' && !map.has(ch)) map.set(ch, new Uint8Array([b]));
    }

    // 2-byte Shift-JIS (CP932 / Windows-31J via browser TextDecoder)
    const pair = new Uint8Array(2);
    for (let lead = 0x81; lead <= 0xFC; lead++) {
      if (lead > 0x9F && lead < 0xE0) continue;
      pair[0] = lead;
      for (let trail = 0x40; trail <= 0xFC; trail++) {
        if (trail === 0x7F) continue;
        pair[1] = trail;
        const ch = sjisDecoder.decode(pair);
        if (ch.length === 1 && ch !== '\uFFFD' && !map.has(ch)) {
          map.set(ch, new Uint8Array([lead, trail]));
        }
      }
    }

    // Common fullwidth tilde / wave dash fallback
    if (map.has('\uFF5E') && !map.has('\u301C')) map.set('\u301C', map.get('\uFF5E'));
    if (map.has('\u301C') && !map.has('\uFF5E')) map.set('\uFF5E', map.get('\u301C'));
    if (map.has('\u2212') && !map.has('\uFF0D')) map.set('\uFF0D', map.get('\u2212'));
    if (map.has('\uFF0D') && !map.has('\u2212')) map.set('\u2212', map.get('\uFF0D'));

    sjisEncodeMap = map;
    return map;
  }

  function encodeSjisChar(ch) {
    const map = buildSjisEncodeMap();
    const hit = map.get(ch);
    if (hit) return hit;
    return new Uint8Array([0x3F]); // '?' fallback
  }

  function encodeSjisString(str) {
    const out = [];
    for (const ch of str) {
      const bytes = encodeSjisChar(ch);
      for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
    }
    return new Uint8Array(out);
  }

  function bytesToHex(arr, start, len) {
    let s = '';
    for (let i = 0; i < len; i++) {
      s += arr[start + i].toString(16).toUpperCase().padStart(2, '0');
    }
    return s;
  }

  function bytesToEditorText(buf, start, limit) {
    let out = '';
    let p = start;
    while (p < limit) {
      const c = buf[p];
      if (c === 0x00) break;
      if (c === 0x1A && p + 1 < limit) {
        const tlen = buf[p + 1];
        if (tlen >= 2 && p + tlen <= limit) {
          const hex = bytesToHex(buf, p, tlen);
          if (hex === '1A070000000003') out += '[赤]';
          else if (hex === '1A070000000002') out += '[青]';
          else if (hex === '1A070000000001') out += '[黒]';
          else out += `[HEX:${hex}]`;
          p += tlen;
          continue;
        }
      }
      if (c === 0x0A) {
        out += '\n';
        p++;
        continue;
      }
      if (((c >= 0x81 && c <= 0x9F) || (c >= 0xE0 && c <= 0xFC)) && p + 1 < limit) {
        out += sjisDecoder.decode(buf.subarray(p, p + 2));
        p += 2;
      } else {
        out += sjisDecoder.decode(buf.subarray(p, p + 1));
        p += 1;
      }
    }
    return out;
  }

  function editorTextToBytes(text, maxBytes) {
    const norm = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const out = [];
    const cap = typeof maxBytes === 'number' ? maxBytes : Infinity;
    let i = 0;
    let truncated = false;

    const pushChunk = (bytes) => {
      if (out.length + bytes.length > cap) {
        truncated = true;
        return false;
      }
      for (let k = 0; k < bytes.length; k++) out.push(bytes[k]);
      return true;
    };

    while (i < norm.length) {
      if (norm[i] === '[') {
        const sub = norm.slice(i);
        if (sub.startsWith('[赤]')) {
          if (!pushChunk(TAG_RED)) break;
          i += 3;
          continue;
        } else if (sub.startsWith('[青]')) {
          if (!pushChunk(TAG_BLUE)) break;
          i += 3;
          continue;
        } else if (sub.startsWith('[黒]')) {
          if (!pushChunk(TAG_BLACK)) break;
          i += 3;
          continue;
        } else {
          const m = sub.match(/^\[HEX:([0-9A-Fa-f]+)\]/);
          if (m && m[1].length % 2 === 0) {
            const hex = m[1];
            const arr = new Uint8Array(hex.length / 2);
            for (let h = 0; h < hex.length; h += 2) {
              arr[h / 2] = parseInt(hex.slice(h, h + 2), 16);
            }
            if (!pushChunk(arr)) break;
            i += m[0].length;
            continue;
          }
        }
      }
      if (norm[i] === '\n') {
        if (!pushChunk([0x0A])) break;
        i++;
        continue;
      }
      const cb = encodeSjisChar(norm[i]);
      if (!pushChunk(cb)) break;
      i++;
    }

    return { bytes: new Uint8Array(out), truncated };
  }

  function toKatakana(str) {
    const clean = str
      .replace(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]/g, '')
      .replace(/\r\n|\r|\n/g, ' ');
    let out = '';
    for (const ch of clean) {
      const code = ch.charCodeAt(0);
      if (code >= 0x3041 && code <= 0x3096) {
        out += String.fromCharCode(code + 0x60);
      } else if (ch === '！' || ch === '？') {
        out += '。';
      } else {
        out += ch;
      }
    }
    return out.trim();
  }

  function readU32BE(buf, off) {
    return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
  }
  function readU16BE(buf, off) {
    return ((buf[off] << 8) | buf[off + 1]) >>> 0;
  }
  function readU32LE(buf, off) {
    return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
  }

  function findBmgBlocks(buf) {
    const blocks = [];
    // Search all "MESGbmg1" headers on 4-byte boundary
    for (let i = 0; i <= buf.length - 0x40; i += 4) {
      if (
        buf[i] === 0x4D && buf[i + 1] === 0x45 && buf[i + 2] === 0x53 && buf[i + 3] === 0x47 &&
        buf[i + 4] === 0x62 && buf[i + 5] === 0x6D && buf[i + 6] === 0x67 && buf[i + 7] === 0x31
      ) {
        const infOff = i + 0x20;
        if (
          buf[infOff] === 0x49 && buf[infOff + 1] === 0x4E &&
          buf[infOff + 2] === 0x46 && buf[infOff + 3] === 0x31
        ) {
          const infSize = readU32BE(buf, infOff + 4);
          const infEntries = readU16BE(buf, infOff + 8);
          const datOff = infOff + infSize;
          if (
            datOff + 8 <= buf.length &&
            buf[datOff] === 0x44 && buf[datOff + 1] === 0x41 &&
            buf[datOff + 2] === 0x54 && buf[datOff + 3] === 0x31
          ) {
            blocks.push({
              bmgOff: i,
              bmgAddr: (0x02000000 + i) >>> 0,
              infEntries,
            });
          }
        }
      }
    }
    // Prefer 0x2F8790 if present, otherwise largest entry count
    blocks.sort((a, b) => {
      if (a.bmgOff === 0x2F8790) return -1;
      if (b.bmgOff === 0x2F8790) return 1;
      return b.infEntries - a.infEntries;
    });
    return blocks;
  }

  function parseBmgBlock(buf, bmgOff) {
    const infOff = bmgOff + 0x20;
    const infSize = readU32BE(buf, infOff + 4);
    const infEntries = readU16BE(buf, infOff + 8);
    const infStride = readU16BE(buf, infOff + 10);

    const datOff = infOff + infSize;
    const datSize = readU32BE(buf, datOff + 4);
    const datStart = datOff + 8;
    const datEnd = Math.min(buf.length, datOff + datSize);

    const rawList = [];
    for (let i = 0; i < infEntries; i++) {
      const eOff = infOff + 16 + i * infStride;
      const rel = readU32BE(buf, eOff);
      rawList.push({ idx: i, off: datStart + rel });
    }

    const entries = [];
    for (let i = 0; i < infEntries; i++) {
      const curOff = rawList[i].off;
      const nextOff = i + 1 < infEntries ? rawList[i + 1].off : datEnd;
      const maxLen = Math.max(0, nextOff - curOff - 1);
      const origText = bytesToEditorText(buf, curOff, nextOff);
      entries.push({
        idx: i,
        off: curOff,
        addr: (0x02000000 + curOff) >>> 0,
        maxLen,
        origText,
      });
    }

    // Detect page pairs (screen body + individual voice)
    let pagePairs = [];
    let headIndices = [];

    // Heuristic: find voice block starting from the tail (entries containing voice markers like ’ or ＿ or ／ or クダサ)
    let voiceStart = -1;
    if (entries.length === 76) {
      voiceStart = 56;
    } else {
      for (let i = Math.floor(entries.length / 2); i < entries.length; i++) {
        const t = entries[i].origText;
        if (/[’＿／％]|クダサ|マ’０ス/.test(t)) {
          voiceStart = i;
          break;
        }
      }
    }

    if (voiceStart > 0) {
      const pageCount = entries.length - voiceStart;
      const screenStart = voiceStart - pageCount;
      if (screenStart >= 2) {
        for (let p = 0; p < pageCount; p++) {
          pagePairs.push({
            pageNum: p + 1,
            totalPages: pageCount,
            screenIdx: screenStart + p,
            voiceIdx: voiceStart + p,
          });
        }
        for (let i = 2; i < screenStart; i++) {
          if (entries[i].maxLen > 0) headIndices.push(i);
        }
      }
    }

    return {
      bmgOff,
      bmgAddr: (0x02000000 + bmgOff) >>> 0,
      entries,
      pagePairs,
      headIndices,
    };
  }

  function generatePar(origBytes, entries, editsMap, forceVoiceOpts) {
    const lines = [];
    const warnings = [];

    if (origBytes && entries && editsMap && editsMap.size > 0) {
      const buf = new Uint8Array(origBytes);
      let minOff = buf.length;
      let maxOff = 0;

      for (const [idx, val] of editsMap.entries()) {
        const e = entries[idx];
        if (!e) continue;
        const { bytes: fullBytes } = editorTextToBytes(val);
        let writeBytes = fullBytes;
        if (fullBytes.length > e.maxLen) {
          warnings.push(
            `${e.addr.toString(16).toUpperCase().padStart(8, '0')} が上限超過 (${fullBytes.length}B > ${e.maxLen}B) のため文字単位で切り詰めました`
          );
          writeBytes = editorTextToBytes(val, e.maxLen).bytes;
        }
        for (let i = 0; i < e.maxLen; i++) {
          buf[e.off + i] = i < writeBytes.length ? writeBytes[i] : 0x00;
        }
        buf[e.off + e.maxLen] = 0x00;
        if (e.off < minOff) minOff = e.off;
        if (e.off + e.maxLen + 1 > maxOff) maxOff = e.off + e.maxLen + 1;
      }

      if (minOff < maxOff) {
        const scanStart = minOff - (minOff % 4);
        const scanEnd = Math.ceil(maxOff / 4) * 4;
        for (let off = scanStart; off < scanEnd; off += 4) {
          const wOrig = readU32LE(origBytes, off);
          const wNew = readU32LE(buf, off);
          if (wOrig !== wNew) {
            lines.push(
              `02${off.toString(16).toUpperCase().padStart(6, '0')} ${wNew.toString(16).toUpperCase().padStart(8, '0')}`
            );
          }
        }
      }
    }

    if (forceVoiceOpts && forceVoiceOpts.enabled) {
      lines.push('020C0DD0 E59F101C');
      lines.push('020C0DF4 023F8400');
      lines.push('020C0DD8 E3A02000');
      const cleanVoice = (forceVoiceOpts.text || '').replace(/\r\n|\r|\n/g, '');
      const vBytes = encodeSjisString(cleanVoice);
      const vPadLen = Math.floor((vBytes.length + 1 + 3) / 4) * 4;
      const vBuf = new Uint8Array(vPadLen);
      vBuf.set(vBytes, 0);
      for (let i = 0; i < vBuf.length; i += 4) {
        const addrOff = (0x3F8400 + i) & 0x00FFFFFF;
        const w = readU32LE(vBuf, i);
        lines.push(
          `02${addrOff.toString(16).toUpperCase().padStart(6, '0')} ${w.toString(16).toUpperCase().padStart(8, '0')}`
        );
      }
    }

    return {
      code: lines.join('\n'),
      lineCount: lines.length,
      warnings,
    };
  }

  const api = {
    encodeSjisString,
    bytesToEditorText,
    editorTextToBytes,
    toKatakana,
    findBmgBlocks,
    parseBmgBlock,
    generatePar,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.DsNaviCore = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);