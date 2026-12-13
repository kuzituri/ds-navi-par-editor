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

  // --- カタカナ変換（漢字対応 kuromoji.js + フォールバック） ---
  const HALF_TO_FULL_KANA = {
    'ｶﾞ':'ガ','ｷﾞ':'ギ','ｸﾞ':'グ','ｹﾞ':'ゲ','ｺﾞ':'ゴ',
    'ｻﾞ':'ザ','ｼﾞ':'ジ','ｽﾞ':'ズ','ｾﾞ':'ゼ','ｿﾞ':'ゾ',
    'ﾀﾞ':'ダ','ﾁﾞ':'ヂ','ﾂﾞ':'ヅ','ﾃﾞ':'デ','ﾄﾞ':'ド',
    'ﾊﾞ':'バ','ﾋﾞ':'ビ','ﾌﾞ':'ブ','ﾍﾞ':'ベ','ﾎﾞ':'ボ',
    'ﾊﾟ':'パ','ﾋﾟ':'ピ','ﾌﾟ':'プ','ﾍﾟ':'ペ','ﾎﾟ':'ポ',
    'ｳﾞ':'ヴ','ﾜﾞ':'ヷ','ｦﾞ':'ヺ',
    'ｱ':'ア','ｲ':'イ','ｳ':'ウ','ｴ':'エ','ｵ':'オ',
    'ｶ':'カ','ｷ':'キ','ｸ':'ク','ｹ':'ケ','ｺ':'コ',
    'ｻ':'サ','ｼ':'シ','ｽ':'ス','ｾ':'セ','ｿ':'ソ',
    'ﾀ':'タ','ﾁ':'チ','ﾂ':'ツ','ﾃ':'テ','ﾄ':'ト',
    'ﾅ':'ナ','ﾆ':'ニ','ﾇ':'ヌ','ﾈ':'ネ','ﾉ':'ノ',
    'ﾊ':'ハ','ﾋ':'ヒ','ﾌ':'フ','ﾍ':'ヘ','ﾎ':'ホ',
    'ﾏ':'マ','ﾐ':'ミ','ﾑ':'ム','ﾒ':'メ','ﾓ':'モ',
    'ﾔ':'ヤ','ﾕ':'ユ','ﾖ':'ヨ',
    'ﾗ':'ラ','ﾘ':'リ','ﾙ':'ル','ﾚ':'レ','ﾛ':'ロ',
    'ﾜ':'ワ','ｦ':'ヲ','ﾝ':'ン',
    'ｧ':'ァ','ｨ':'ィ','ｩ':'ゥ','ｪ':'ェ','ｫ':'ォ',
    'ｯ':'ッ','ｬ':'ャ','ｭ':'ュ','ｮ':'ョ',
    '｡':'。','｢':'「','｣':'」','､':'、','･':'・','ｰ':'ー'
  };

  function halfKanaToFull(s) {
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const two = s.slice(i, i + 2);
      if (HALF_TO_FULL_KANA[two]) {
        out += HALF_TO_FULL_KANA[two];
        i++;
      } else if (HALF_TO_FULL_KANA[s[i]]) {
        out += HALF_TO_FULL_KANA[s[i]];
      } else {
        out += s[i];
      }
    }
    return out;
  }

  function hiraToKata(s) {
    let out = '';
    for (const ch of s) {
      const code = ch.charCodeAt(0);
      if (code >= 0x3041 && code <= 0x3096) {
        out += String.fromCharCode(code + 0x60);
      } else {
        out += ch;
      }
    }
    return out;
  }

  function numberToKatakana(numStr) {
    const n = parseInt(numStr, 10);
    if (isNaN(n)) return numStr;
    if (n === 0) return 'ゼロ';
    if (n > 9999) {
      const digits = ['ゼロ','イチ','ニ','サン','ヨン','ゴ','ロク','ナナ','ハチ','キュウ'];
      return numStr.split('').map((d) => digits[+d] || d).join('');
    }
    const ones = ['', 'イチ', 'ニ', 'サン', 'ヨン', 'ゴ', 'ロク', 'ナナ', 'ハチ', 'キュウ'];
    let res = '';
    const th = Math.floor(n / 1000);
    const hu = Math.floor((n % 1000) / 100);
    const te = Math.floor((n % 100) / 10);
    const on = n % 10;
    if (th) res += th === 1 ? 'セン' : th === 3 ? 'サンゼン' : th === 8 ? 'ハッセン' : ones[th] + 'セン';
    if (hu) res += hu === 1 ? 'ヒャク' : hu === 3 ? 'サンビャク' : hu === 6 ? 'ロッピャク' : hu === 8 ? 'ハッピャク' : ones[hu] + 'ヒャク';
    if (te) res += te === 1 ? 'ジュウ' : ones[te] + 'ジュウ';
    if (on) res += ones[on];
    return res;
  }

  function preprocessPlainText(str) {
    let s = str
      .replace(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]/g, '')
      .replace(/[◆●■▲▼★☆※・]/g, ' ')
      .replace(/[「」『』（）()【】]/g, '')
      .replace(/\r\n|\r|\n/g, '、');
    // 全角数字を半角化
    s = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    // 料理でよく出る単位を展開
    s = s
      .replace(/㎝|cm/gi, 'センチ')
      .replace(/㎜|mm/gi, 'ミリ')
      .replace(/㎖|ml/gi, 'ミリリットル')
      .replace(/℃/g, 'ド')
      .replace(/[%％]/g, 'パーセント');
    return halfKanaToFull(s);
  }

  function postprocessVoiceText(str) {
    return str
      .replace(/[！!]/g, '。')
      .replace(/[？?]/g, '。')
      .replace(/[ 　\t]+/g, '、')
      .replace(/、{2,}/g, '、')
      .replace(/。+/g, '。')
      .replace(/、。/g, '。')
      .replace(/。、/g, '。')
      .replace(/^、+|、+$/g, '');
  }

  function convertPlainBasic(str) {
    let s = preprocessPlainText(str);
    s = s.replace(/\d+/g, (m) => numberToKatakana(m));
    s = hiraToKata(s);
    return postprocessVoiceText(s);
  }

  function toKatakana(str) {
    // 音声タグ (<\...>) を保護しつつ同期変換
    const parts = str.split(/(<\\[^>]+>)/g);
    return parts.map((p) => (p.startsWith('<\\') ? p : convertPlainBasic(p))).join('');
  }

  let tokenizerPromise = null;
  let tokenizerReady = false;
  let xhrPatched = false;
  const KUROMOJI_DICT_URL = 'https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict/';
  const progressListeners = new Set();
  let dictLoadedCount = 0;
  const DICT_TOTAL_FILES = 12;

  function notifyProgress(msg) {
    for (const fn of progressListeners) {
      try { fn(msg); } catch {}
    }
  }

  function ensureKuromojiXhrPatch() {
    if (xhrPatched || typeof root.XMLHttpRequest === 'undefined') return;
    xhrPatched = true;
    const origOpen = root.XMLHttpRequest.prototype.open;
    root.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      let fixedUrl = url;
      if (typeof url === 'string') {
        // kuromoji@0.1.2 の path.join が "https://" を "https:/" に潰すバグを修正
        fixedUrl = url.replace(/^https:\/([^/])/, 'https://$1').replace(/^http:\/([^/])/, 'http://$1');
        if (fixedUrl.indexOf('/kuromoji@0.1.2/dict/') !== -1 && fixedUrl.endsWith('.dat.gz')) {
          this.addEventListener('load', () => {
            if (this.status === 200) {
              dictLoadedCount = Math.min(DICT_TOTAL_FILES, dictLoadedCount + 1);
              notifyProgress(`漢字辞書を読み込み中 (${dictLoadedCount}/${DICT_TOTAL_FILES})...`);
            }
          });
        }
      }
      return origOpen.call(this, method, fixedUrl, ...rest);
    };
  }

  function getTokenizer(onProgress) {
    if (onProgress) progressListeners.add(onProgress);
    if (tokenizerPromise) {
      if (!tokenizerReady && onProgress) {
        onProgress(`漢字辞書を読み込み中 (${dictLoadedCount}/${DICT_TOTAL_FILES})...`);
      }
      return tokenizerPromise.finally(() => {
        if (onProgress) progressListeners.delete(onProgress);
      });
    }
    if (typeof root.kuromoji === 'undefined') {
      if (onProgress) progressListeners.delete(onProgress);
      return Promise.reject(new Error('kuromoji is not loaded'));
    }

    ensureKuromojiXhrPatch();
    dictLoadedCount = 0;
    notifyProgress(`漢字辞書を読み込み中 (0/${DICT_TOTAL_FILES})...`);

    tokenizerPromise = new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          tokenizerPromise = null;
          reject(new Error('辞書の読み込みがタイムアウトしました'));
        }
      }, 25000);

      try {
        root.kuromoji.builder({ dicPath: KUROMOJI_DICT_URL }).build((err, tokenizer) => {
          clearTimeout(timer);
          if (settled) return;
          settled = true;
          if (err || !tokenizer) {
            tokenizerPromise = null;
            reject(err || new Error('辞書の初期化に失敗しました'));
          } else {
            tokenizerReady = true;
            resolve(tokenizer);
          }
        });
      } catch (e) {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          tokenizerPromise = null;
          reject(e);
        }
      }
    });

    return tokenizerPromise.finally(() => {
      if (onProgress) progressListeners.delete(onProgress);
    });
  }

  function preloadTokenizer() {
    if (typeof root.kuromoji === 'undefined' || tokenizerPromise) return;
    getTokenizer().catch(() => {});
  }

  function convertPlainWithTokenizer(str, tokenizer) {
    const pre = preprocessPlainText(str);
    const tokens = tokenizer.tokenize(pre);
    let out = '';
    for (const tok of tokens) {
      const surf = tok.surface_form || '';
      // 助詞の発音を音声合成向けに自然化（は→ワ、へ→エ、を→オ）
      if (tok.pos === '助詞') {
        if (surf === 'は') { out += 'ワ'; continue; }
        if (surf === 'へ') { out += 'エ'; continue; }
        if (surf === 'を') { out += 'オ'; continue; }
      }
      if (/^\d+$/.test(surf)) {
        out += numberToKatakana(surf);
        continue;
      }
      if (tok.reading && tok.reading !== '*') {
        out += hiraToKata(tok.reading);
      } else {
        out += hiraToKata(surf.replace(/\d+/g, (m) => numberToKatakana(m)));
      }
    }
    return postprocessVoiceText(out);
  }

  async function toKatakanaAsync(str, onProgress) {
    const parts = str.split(/(<\\[^>]+>)/g);
    try {
      const tokenizer = await getTokenizer(onProgress);
      return {
        text: parts.map((p) => (p.startsWith('<\\') ? p : convertPlainWithTokenizer(p, tokenizer))).join(''),
        usedDict: true,
      };
    } catch (err) {
      return {
        text: parts.map((p) => (p.startsWith('<\\') ? p : convertPlainBasic(p))).join(''),
        usedDict: false,
        error: err && err.message ? err.message : String(err),
      };
    }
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

    let pagePairs = [];
    let headIndices = [];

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
      const subHeadStart = screenStart - pageCount;
      const hasSubHeads = subHeadStart >= 2;
      if (screenStart >= 2) {
        for (let p = 0; p < pageCount; p++) {
          pagePairs.push({
            pageNum: p + 1,
            totalPages: pageCount,
            subHeadIdx: hasSubHeads ? (subHeadStart + p) : -1,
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

  // --- 崩壊モード（チートバグ生成エンジン） ---
  function createRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pick(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
  }

  const GLITCH_CHARS_LIGHT = 'ぁぃぅぇぉっゃゅょァィゥェォッャュョー・！？。、';
  const GLITCH_CHARS_MID = '■□▲△▼▽◆◇★☆※〒→←↑↓＝≠∞∴♂♀♪♯♭†‡¶◯＠＃＄％＆！？ぁっゃゅょァッャュョー・';
  const GLITCH_CHARS_HEAVY = '─│┌┐┘└├┬┤┴┼━┃┏┓┛┗┣┳┫┻╋ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝﾞﾟ■◆★※〒♯†‡¶＠＄％＆';
  const GLITCH_KANJI = '薔薇鬱竈麺醤油豚肉梅干包丁鍋炎爆裂崩壊異常警告調理不能宇宙次元食中毒塩胡椒砂糖油焼切混盛';

  const VOICE_KATA_POOL = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポァィゥェォッャュョー';
  const VOICE_ACCENT_POOL = ['’２', '’０', '＿', '／', '％', 'ー', 'ッ'];
  const VOICE_SPEAKERS = [
    '<\\Spk_male>', '<\\Spk_female>', '<\\Spk_admale>', '<\\Spk_adfemale>',
    '<\\Spk_emale>', '<\\Spk_efemale>', '<\\Spk_chmale>', '<\\Spk_chfemale>',
    '<\\Spk_sisters>', '<\\Spk_meimu>', '<\\Spk_space>', '<\\Spk_giant>'
  ];
  const VOICE_SPEEDS = ['<\\Hsp=0>', '<\\Hsp=1>', '<\\Hsp=2>', '<\\Hsp=3>'];
  const VOICE_FX = [
    '<\\Ring=100><\\RPrm=50>', '<\\Ring=80><\\RPrm=90>', '<\\Ring=100><\\RPrm=20>',
    '<\\Echo>', '<\\perky>', '<\\Spk_space>', '<\\Spk_giant>'
  ];
  const COLOR_TAGS = ['[赤]', '[青]', '[黒]'];

  function makeSjisShiftGlitch(plainText, rng, intensity) {
    const raw = encodeSjisString(plainText);
    if (raw.length < 2) return plainText;
    const arr = Array.from(raw);
    // バイト列を1バイトずらす or ランダムに1バイト改変（0x00, 0x0A, 0x1A は避ける）
    if (rng() < 0.6) {
      arr.shift();
      arr.push(0x82);
    }
    const edits = Math.max(1, Math.floor(arr.length * intensity * 0.45));
    for (let k = 0; k < edits; k++) {
      const idx = Math.floor(rng() * arr.length);
      let b = arr[idx];
      if (rng() < 0.5) {
        b = (b + Math.floor(rng() * 15) + 1) & 0xFF;
      } else {
        b = 0x81 + Math.floor(rng() * 0x1E);
      }
      if (b === 0x00 || b === 0x0A || b === 0x1A) b = 0x81;
      arr[idx] = b;
    }
    const decoded = sjisDecoder.decode(new Uint8Array(arr));
    let safe = '';
    for (const ch of decoded) {
      if (ch === '\uFFFD' || ch.charCodeAt(0) < 0x20) {
        safe += GLITCH_CHARS_HEAVY[Math.floor(rng() * GLITCH_CHARS_HEAVY.length)];
      } else {
        safe += ch;
      }
    }
    return safe;
  }

  function trimEditorTextToMaxBytes(text, maxLen) {
    if (typeof maxLen !== 'number' || maxLen <= 0) return '';
    // すでに収まっていればそのまま
    if (editorTextToBytes(text).bytes.length <= maxLen) return text;
    // トークン単位（タグ・音声タグ・1文字）で収まる分だけ残す
    const tokens = text.match(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>|[\s\S]/g) || [];
    let acc = '';
    let used = 0;
    for (const tok of tokens) {
      const len = editorTextToBytes(tok).bytes.length;
      if (used + len > maxLen) break;
      acc += tok;
      used += len;
    }
    return acc;
  }

  function corruptScreenText(origText, maxLen, opts) {
    const level = Math.max(1, Math.min(5, opts.level || 3));
    const rng = opts.rng || createRng(Date.now());
    const allowColor = opts.allowColor !== false;
    const allowSjisGlitch = opts.allowSjisGlitch !== false;
    const pool = opts.crossPool || [];
    const singleLine = !!opts.singleLine;

    // 既存タグと本文を分離（[HEX:...] は分量タグなどなので Lv.1-2 ではなるべく保持）
    const tokens = origText.match(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]|\n|[\s\S]/g) || [];
    const plainChars = [];
    for (const t of tokens) {
      if (!t.startsWith('[') && t !== '\n') plainChars.push(t);
    }
    if (plainChars.length === 0) return origText;

    // Lv.5: 限界破壊（maxLen 付近までカオス化）
    if (level === 5) {
      let base = allowSjisGlitch
        ? makeSjisShiftGlitch(plainChars.join(''), rng, 1.0)
        : plainChars.join('');
      let out = '';
      let byteCount = 0;
      const chars = Array.from(base);
      let idx = 0;
      while (byteCount < maxLen - 2) {
        if (allowColor && !singleLine && rng() < 0.14 && byteCount + 7 < maxLen - 2) {
          out += pick(rng, COLOR_TAGS);
          byteCount += 7;
          continue;
        }
        if (!singleLine && rng() < 0.12 && byteCount + 1 < maxLen) {
          out += '\n';
          byteCount += 1;
          continue;
        }
        let ch;
        const r = rng();
        if (r < 0.35 && chars.length > 0) {
          ch = chars[idx % chars.length];
          idx++;
        } else if (r < 0.72) {
          ch = GLITCH_CHARS_HEAVY[Math.floor(rng() * GLITCH_CHARS_HEAVY.length)];
        } else if (r < 0.90) {
          ch = GLITCH_KANJI[Math.floor(rng() * GLITCH_KANJI.length)];
        } else if (pool.length > 0) {
          const donor = pick(rng, pool);
          ch = donor[Math.floor(rng() * donor.length)] || '■';
        } else {
          ch = '■';
        }
        const cb = encodeSjisChar(ch).length;
        if (byteCount + cb > maxLen) break;
        out += ch;
        byteCount += cb;
      }
      return trimEditorTextToMaxBytes(out, maxLen);
    }

    // Lv.1〜4: 元テキストをベースに確率的に崩壊
    const rates = { 1: 0.18, 2: 0.38, 3: 0.62, 4: 0.85 };
    const rate = rates[level];

    // Lv.3-4 かつ SJIS ズレ有効なら一部または全体をシフト化け
    let workingTokens = tokens.slice();
    if (allowSjisGlitch && level >= 3 && rng() < (level === 4 ? 0.75 : 0.4)) {
      const glitched = makeSjisShiftGlitch(plainChars.join(''), rng, level === 4 ? 0.8 : 0.45);
      const gChars = Array.from(glitched);
      let gi = 0;
      workingTokens = workingTokens.map((t) => {
        if (t.startsWith('[') || t === '\n') return t;
        const ch = gChars[gi] || t;
        gi++;
        return rng() < (level === 4 ? 0.85 : 0.5) ? ch : t;
      });
    }

    // 隣接シャッフル (Lv.2+)
    if (level >= 2) {
      const swaps = Math.max(1, Math.floor(workingTokens.length * rate * 0.5));
      for (let s = 0; s < swaps; s++) {
        const i = Math.floor(rng() * workingTokens.length);
        const j = Math.floor(rng() * workingTokens.length);
        if (!workingTokens[i].startsWith('[') && !workingTokens[j].startsWith('[') &&
            workingTokens[i] !== '\n' && workingTokens[j] !== '\n') {
          const tmp = workingTokens[i];
          workingTokens[i] = workingTokens[j];
          workingTokens[j] = tmp;
        }
      }
    }

    const outTokens = [];
    let colorTagBudget = allowColor && !singleLine
      ? (maxLen < 22 ? 1 : maxLen < 36 ? 2 : 4)
      : 0;
    for (let i = 0; i < workingTokens.length; i++) {
      const tok = workingTokens[i];
      if (tok.startsWith('[HEX:')) {
        if (level <= 2 || rng() < 0.4) outTokens.push(tok);
        continue;
      }
      if (tok === '[赤]' || tok === '[青]' || tok === '[黒]') {
        if (allowColor) {
          outTokens.push(rng() < rate ? pick(rng, COLOR_TAGS) : tok);
        }
        continue;
      }
      if (tok === '\n') {
        if (!singleLine && rng() > (level >= 4 ? 0.3 : 0.1)) outTokens.push('\n');
        continue;
      }

      // 色タグ乱入
      if (colorTagBudget > 0 && rng() < (level === 1 ? 0.03 : level === 2 ? 0.06 : level === 3 ? 0.11 : 0.15)) {
        outTokens.push(pick(rng, COLOR_TAGS));
        colorTagBudget--;
      }

      if (rng() < rate) {
        const r = rng();
        if (level === 1) {
          if (r < 0.35) {
            // 濁点・文字コード微妙ズレ
            const code = tok.charCodeAt(0);
            if ((code >= 0x3042 && code <= 0x3092) || (code >= 0x30A2 && code <= 0x30F2)) {
              outTokens.push(String.fromCharCode(code + (rng() < 0.5 ? 1 : -1)));
            } else {
              outTokens.push(GLITCH_CHARS_LIGHT[Math.floor(rng() * GLITCH_CHARS_LIGHT.length)]);
            }
          } else if (r < 0.65) {
            // 文字リピート
            outTokens.push(tok, tok);
          } else if (r < 0.85 && pool.length > 0) {
            const donor = pick(rng, pool);
            outTokens.push(donor[Math.floor(rng() * donor.length)] || tok);
          } else {
            // ひらがな⇔カタカナ
            const code = tok.charCodeAt(0);
            if (code >= 0x3041 && code <= 0x3096) outTokens.push(String.fromCharCode(code + 0x60));
            else if (code >= 0x30A1 && code <= 0x30F6) outTokens.push(String.fromCharCode(code - 0x60));
            else outTokens.push(tok);
          }
        } else if (level === 2) {
          if (r < 0.3 && pool.length > 0) {
            const donor = pick(rng, pool);
            outTokens.push(donor[Math.floor(rng() * donor.length)] || tok);
          } else if (r < 0.55) {
            outTokens.push(tok, tok);
          } else if (r < 0.8) {
            outTokens.push(GLITCH_CHARS_MID[Math.floor(rng() * GLITCH_CHARS_MID.length)]);
          } else {
            outTokens.push(GLITCH_KANJI[Math.floor(rng() * GLITCH_KANJI.length)]);
          }
        } else {
          // Lv.3〜4
          if (r < 0.42) {
            outTokens.push(GLITCH_CHARS_HEAVY[Math.floor(rng() * GLITCH_CHARS_HEAVY.length)]);
          } else if (r < 0.65) {
            outTokens.push(GLITCH_KANJI[Math.floor(rng() * GLITCH_KANJI.length)]);
          } else if (r < 0.82 && pool.length > 0) {
            const donor = pick(rng, pool);
            outTokens.push(donor[Math.floor(rng() * donor.length)] || tok);
          } else if (!singleLine && r < 0.92) {
            outTokens.push('\n', tok);
          } else {
            outTokens.push(tok, tok);
          }
        }
      } else {
        outTokens.push(tok);
      }
    }

    let result = outTokens.join('');
    if (singleLine) result = result.replace(/\n/g, '');
    return trimEditorTextToMaxBytes(result, maxLen);
  }

  function corruptVoiceText(origText, maxLen, opts) {
    const level = Math.max(1, Math.min(5, opts.level || 3));
    const rng = opts.rng || createRng(Date.now());
    const allowVoiceTags = opts.allowVoiceTags !== false;
    const pool = opts.crossPool || [];
    const cap = typeof maxLen === 'number' && maxLen > 0 ? maxLen : 120;

    // 既存の [HEX:...] や <\...> タグを分離
    const tokens = origText.match(/\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>|’[０-９]|[\s\S]/g) || [];
    const plain = tokens.filter((t) => !t.startsWith('[') && !t.startsWith('<\\'));
    if (plain.length === 0) return origText;

    // Lv.5: 宇宙語＋話者/エフェクト嵐
    if (level === 5) {
      let out = '';
      if (allowVoiceTags) {
        out += pick(rng, VOICE_SPEAKERS) + pick(rng, VOICE_SPEEDS) + pick(rng, VOICE_FX);
      }
      let used = editorTextToBytes(out).bytes.length;
      while (used < cap - 2) {
        if (allowVoiceTags && rng() < 0.16 && used + 24 < cap) {
          const tag = rng() < 0.5 ? pick(rng, VOICE_SPEAKERS) : rng() < 0.75 ? pick(rng, VOICE_FX) : pick(rng, VOICE_SPEEDS);
          const tl = editorTextToBytes(tag).bytes.length;
          if (used + tl < cap - 4) {
            out += tag;
            used += tl;
            continue;
          }
        }
        const piece = rng() < 0.25
          ? pick(rng, VOICE_ACCENT_POOL)
          : VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)];
        const pl = editorTextToBytes(piece).bytes.length;
        if (used + pl > cap) break;
        out += piece;
        used += pl;
      }
      return trimEditorTextToMaxBytes(out, cap);
    }

    const rates = { 1: 0.18, 2: 0.38, 3: 0.62, 4: 0.85 };
    const rate = rates[level];

    let body = tokens.slice();
    // 音節シャッフル (Lv.2+)
    if (level >= 2) {
      const swaps = Math.max(1, Math.floor(body.length * rate * 0.45));
      for (let s = 0; s < swaps; s++) {
        const i = Math.floor(rng() * body.length);
        const j = Math.floor(rng() * body.length);
        if (!body[i].startsWith('[') && !body[i].startsWith('<\\') &&
            !body[j].startsWith('[') && !body[j].startsWith('<\\')) {
          const tmp = body[i];
          body[i] = body[j];
          body[j] = tmp;
        }
      }
    }

    const out = [];
    // 先頭に音声タグを挿入
    if (allowVoiceTags) {
      if (level === 1 && rng() < 0.5) {
        out.push(pick(rng, VOICE_SPEEDS));
      } else if (level === 2) {
        out.push(pick(rng, VOICE_SPEAKERS));
        if (rng() < 0.5) out.push(pick(rng, VOICE_SPEEDS));
      } else if (level >= 3) {
        out.push(pick(rng, VOICE_SPEAKERS));
        out.push(pick(rng, VOICE_FX));
        if (level === 4) out.push(pick(rng, VOICE_SPEEDS));
      }
    }

    let midTagBudget = allowVoiceTags ? (level === 1 ? 0 : level === 2 ? 1 : level === 3 ? 2 : 4) : 0;

    for (let i = 0; i < body.length; i++) {
      const tok = body[i];
      if (tok.startsWith('[HEX:')) {
        if (level <= 2) out.push(tok);
        continue;
      }
      if (tok.startsWith('<\\')) {
        if (level <= 2) out.push(tok);
        continue;
      }

      // 途中で話者・エフェクト切替を挟む
      if (midTagBudget > 0 && i > 2 && rng() < (level === 2 ? 0.04 : level === 3 ? 0.08 : 0.14)) {
        out.push(rng() < 0.55 ? pick(rng, VOICE_SPEAKERS) : pick(rng, VOICE_FX));
        midTagBudget--;
      }

      if (rng() < rate) {
        const r = rng();
        if (r < 0.30) {
          // ランダムカタカナへ置換
          out.push(VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)]);
        } else if (r < 0.55) {
          // アクセント・長音・促音暴走
          out.push(tok, pick(rng, VOICE_ACCENT_POOL));
        } else if (r < 0.78) {
          // 吃り・リピート（2〜3文字塊）
          const chunk = body.slice(i, Math.min(body.length, i + 2)).filter((x) => !x.startsWith('[') && !x.startsWith('<\\')).join('');
          out.push(chunk, chunk);
        } else if (pool.length > 0) {
          // 他ページ音声から断片混入
          const donor = pick(rng, pool);
          const start = Math.floor(rng() * Math.max(1, donor.length - 3));
          out.push(donor.slice(start, start + 3));
        } else {
          out.push(VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)]);
        }
      } else {
        out.push(tok);
      }
    }

    return trimEditorTextToMaxBytes(out.join(''), cap);
  }

  function corruptRecipe(parsed, opts) {
    if (!parsed || !parsed.entries) return new Map();
    const seed = typeof opts.seed === 'number' && !isNaN(opts.seed) ? opts.seed : (Date.now() & 0x7FFFFFFF);
    const rng = createRng(seed);
    const level = Math.max(1, Math.min(5, opts.level || 3));
    const edits = new Map();

    const { entries, pagePairs, headIndices } = parsed;
    const targetPage = typeof opts.onlyPageIdx === 'number' && opts.onlyPageIdx >= 0 ? opts.onlyPageIdx : -1;

    // クロスオーバー用の文字プール作成
    const screenPool = [];
    const voicePool = [];
    if (opts.allowCrossMix !== false) {
      pagePairs.forEach((p) => {
        const st = entries[p.screenIdx].origText.replace(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]|\n/g, '');
        if (st) screenPool.push(st);
        const vt = entries[p.voiceIdx].origText.replace(/\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>/g, '');
        if (vt) voicePool.push(vt);
      });
    }

    const subHeadSet = new Set();
    pagePairs.forEach((p) => { if (p.subHeadIdx >= 0) subHeadSet.add(p.subHeadIdx); });

    // 1. ページ単位（小見出し・画面本文・個別音声）
    pagePairs.forEach((pair, pIdx) => {
      if (targetPage >= 0 && targetPage !== pIdx) return;

      if (opts.targetSubHead && pair.subHeadIdx >= 0) {
        const e = entries[pair.subHeadIdx];
        if (e && e.maxLen > 0) {
          edits.set(e.idx, corruptScreenText(e.origText, e.maxLen, {
            level, rng, allowColor: false, allowSjisGlitch: opts.allowSjisGlitch, crossPool: screenPool, singleLine: true
          }));
        }
      }
      if (opts.targetScreen) {
        const e = entries[pair.screenIdx];
        if (e && e.maxLen > 0) {
          edits.set(e.idx, corruptScreenText(e.origText, e.maxLen, {
            level, rng, allowColor: opts.allowColor, allowSjisGlitch: opts.allowSjisGlitch, crossPool: screenPool, singleLine: false
          }));
        }
      }
      if (opts.targetVoice) {
        const e = entries[pair.voiceIdx];
        if (e && e.maxLen > 0) {
          const voiceFn = (opts.voicePreset && opts.voicePreset !== 'standard')
            ? corruptVoiceWithPreset
            : corruptVoiceText;
          edits.set(e.idx, voiceFn(e.origText, e.maxLen, {
            level, rng, allowVoiceTags: opts.allowVoiceTags, crossPool: voicePool, presetId: opts.voicePreset
          }));
        }
      }
    });

    // 2. 大見出し・手順タイトル（全ページモード時）
    if (opts.targetHead && targetPage < 0) {
      headIndices.forEach((idx) => {
        if (subHeadSet.has(idx)) return;
        const e = entries[idx];
        if (e && e.maxLen > 0) {
          edits.set(e.idx, corruptScreenText(e.origText, e.maxLen, {
            level, rng, allowColor: false, allowSjisGlitch: opts.allowSjisGlitch, crossPool: screenPool, singleLine: true
          }));
        }
      });
    }

    return edits;
  }

  // --- 音声崩壊プリセット & 全体ボイス特徴一括適用 ---
  const VOICE_CHAOS_PRESETS = [
    {
      id: 'alien',
      name: '全員宇宙人',
      desc: '<\\Spk_space>＋エコーをベースに、音節を宇宙語っぽく崩す',
    },
    {
      id: 'robot',
      name: '全員ロボ声',
      desc: '<\\Spk_male><\\Ring=100><\\RPrm=50>をベースに、機械的な吃りと区切りを混ぜる',
    },
    {
      id: 'hyper',
      name: '超早口カオス',
      desc: '<\\Hsp=3>をベースに、早口・音節連打・促音暴走でまくし立てる',
    },
    {
      id: 'giant_horror',
      name: 'スロー巨人ホラー',
      desc: '<\\Spk_giant><\\Hsp=0><\\Echo>をベースに、引き伸ばしと不気味な抑揚崩れを加える',
    },
    {
      id: 'roulette',
      name: '話者ルーレット',
      desc: '文中で男性・女性・子供・姉妹・宇宙人・巨人などの話者が次々に切り替わる',
    },
    {
      id: 'stutter',
      name: 'レコード飛び（吃り）',
      desc: '壊れたレコードのように同じフレーズが連続リピートし、時折リング変調が入る',
    },
    {
      id: 'pitch_hell',
      name: 'イントネーション地獄',
      desc: 'セリフの文字はほぼ残したまま、アクセント記号（’２/’０/＿/／/％）だけを過剰注入',
    },
  ];

  function buildVoicePrefixFromStyle(styleOpts) {
    let prefix = '';
    if (styleOpts.speaker) prefix += styleOpts.speaker;
    if (styleOpts.speed) prefix += styleOpts.speed;
    if (styleOpts.ring) {
      const rVal = typeof styleOpts.ringVal === 'number' ? styleOpts.ringVal : 100;
      const pVal = typeof styleOpts.rprmVal === 'number' ? styleOpts.rprmVal : 50;
      prefix += `<\\Ring=${rVal}><\\RPrm=${pVal}>`;
    }
    if (styleOpts.echo) prefix += '<\\Echo>';
    if (styleOpts.fir) prefix += '<\\Fir>';
    if (styleOpts.perky) prefix += '<\\perky>';
    if (styleOpts.customTag) prefix += styleOpts.customTag;
    return prefix;
  }

  function stripLeadingVoiceTags(text) {
    return (text || '').replace(/^(?:<\\[^>]+>)+/, '');
  }

  function applyVoiceStyleToText(text, maxLen, styleOpts) {
    const cap = typeof maxLen === 'number' && maxLen > 0 ? maxLen : 120;
    const prefix = buildVoicePrefixFromStyle(styleOpts || {});
    const body = styleOpts && styleOpts.replaceLeadingTags !== false
      ? stripLeadingVoiceTags(text)
      : (text || '');
    const combined = prefix + body;
    return trimEditorTextToMaxBytes(combined, cap);
  }

  function applyVoiceStyleToRecipe(parsed, currentEdits, styleOpts) {
    if (!parsed || !parsed.entries || !parsed.pagePairs) return new Map();
    const out = new Map();
    const onlyPageIdx = typeof styleOpts.onlyPageIdx === 'number' && styleOpts.onlyPageIdx >= 0
      ? styleOpts.onlyPageIdx
      : -1;
    const useOriginal = !!styleOpts.useOriginal;

    parsed.pagePairs.forEach((pair, pIdx) => {
      if (onlyPageIdx >= 0 && onlyPageIdx !== pIdx) return;
      const e = parsed.entries[pair.voiceIdx];
      if (!e || e.maxLen <= 0) return;
      const baseText = (!useOriginal && currentEdits && currentEdits.has(e.idx))
        ? currentEdits.get(e.idx)
        : e.origText;
      out.set(e.idx, applyVoiceStyleToText(baseText, e.maxLen, styleOpts));
    });
    return out;
  }

  function corruptVoiceWithPreset(origText, maxLen, opts) {
    const presetId = (opts && opts.presetId) || 'standard';
    if (presetId === 'standard' || !presetId) {
      return corruptVoiceText(origText, maxLen, opts || {});
    }

    const level = Math.max(1, Math.min(5, (opts && opts.level) || 3));
    const rng = (opts && opts.rng) || createRng(Date.now());
    const cap = typeof maxLen === 'number' && maxLen > 0 ? maxLen : 120;
    const bodyRaw = stripLeadingVoiceTags(origText || '');
    const tokens = bodyRaw.match(/\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>|’[０-９]|[\s\S]/g) || [];
    if (tokens.length === 0) return origText;

    const rate = { 1: 0.16, 2: 0.32, 3: 0.52, 4: 0.72, 5: 0.90 }[level];
    const out = [];

    if (presetId === 'alien') {
      out.push('<\\Spk_space>');
      if (level >= 3) out.push('<\\Echo>');
      if (level >= 4) out.push(pick(rng, ['<\\Hsp=3>', '<\\Hsp=0>']));
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { if (level <= 2) out.push(tok); continue; }
        if (tok.startsWith('<\\')) continue;
        if (rng() < rate) {
          const r = rng();
          if (r < 0.45) out.push(VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)]);
          else if (r < 0.75) out.push(tok, pick(rng, ['’２', '’０', 'ー', 'ッ']));
          else out.push(pick(rng, ['ピ', 'ポ', 'パ', 'ゥ', 'ヴ', 'ゾ', 'ギ']), 'ー');
        } else {
          out.push(tok);
        }
      }
      return trimEditorTextToMaxBytes(out.join(''), cap);
    }

    if (presetId === 'robot') {
      const rprm = level >= 4 ? pick(rng, [20, 80, 95]) : 50;
      out.push(`<\\Spk_male><\\Ring=100><\\RPrm=${rprm}>`);
      if (level >= 3) out.push('<\\Hsp=1>');
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { if (level <= 2) out.push(tok); continue; }
        if (tok.startsWith('<\\')) continue;
        if (rng() < rate) {
          const r = rng();
          if (r < 0.40) out.push(tok, '＿', tok);
          else if (r < 0.70) out.push(tok, '／');
          else out.push(tok, 'ッ', tok);
        } else {
          out.push(tok);
        }
      }
      return trimEditorTextToMaxBytes(out.join(''), cap);
    }

    if (presetId === 'hyper') {
      out.push('<\\Hsp=3>');
      if (level >= 3) out.push('<\\perky>');
      if (level >= 4) out.push(pick(rng, ['<\\Spk_chfemale>', '<\\Spk_meimu>', '<\\Spk_sisters>']));
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { if (level <= 2) out.push(tok); continue; }
        if (tok.startsWith('<\\')) continue;
        if (tok === '＿' || tok === '／') {
          if (level >= 3) continue; // 間を詰めて超早口に
        }
        if (rng() < rate) {
          const r = rng();
          if (r < 0.45) out.push(tok, tok);
          else if (r < 0.75) out.push(tok, 'ッ');
          else out.push(VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)], tok);
        } else {
          out.push(tok);
        }
      }
      return trimEditorTextToMaxBytes(out.join(''), cap);
    }

    if (presetId === 'giant_horror') {
      out.push('<\\Spk_giant><\\Hsp=0>');
      if (level >= 2) out.push('<\\Echo>');
      if (level >= 4) out.push('<\\Ring=60><\\RPrm=20>');
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { if (level <= 2) out.push(tok); continue; }
        if (tok.startsWith('<\\')) continue;
        if (rng() < rate) {
          const r = rng();
          if (r < 0.45) out.push(tok, 'ー', 'ー');
          else if (r < 0.75) out.push(tok, '’０', '＿');
          else out.push(tok, '％');
        } else {
          out.push(tok);
        }
      }
      return trimEditorTextToMaxBytes(out.join(''), cap);
    }

    if (presetId === 'roulette') {
      const interval = Math.max(2, 8 - level); // Lv.1:7文字ごと .. Lv.5:3文字ごと
      let budget = level + 2; // タグ上限で本文が消えすぎないように調整
      out.push(pick(rng, VOICE_SPEAKERS));
      let count = 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { out.push(tok); continue; }
        if (tok.startsWith('<\\')) continue;
        out.push(tok);
        count++;
        if (budget > 0 && count >= interval) {
          out.push(pick(rng, VOICE_SPEAKERS));
          if (level >= 4 && rng() < 0.4) out.push(pick(rng, VOICE_SPEEDS));
          budget--;
          count = 0;
        }
      }
      return trimEditorTextToMaxBytes(out.join(''), cap);
    }

    if (presetId === 'stutter') {
      if (level >= 3) out.push('<\\Hsp=2>');
      let fxBudget = level >= 3 ? 2 : 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { if (level <= 2) out.push(tok); continue; }
        if (tok.startsWith('<\\')) continue;
        if (rng() < rate * 0.65) {
          const chunk = tokens.slice(i, Math.min(tokens.length, i + 2))
            .filter((x) => !x.startsWith('[') && !x.startsWith('<\\'))
            .join('');
          const repeats = level >= 4 ? 4 : level >= 2 ? 3 : 2;
          if (fxBudget > 0 && rng() < 0.35) {
            out.push('<\\Ring=100><\\RPrm=50>');
            fxBudget--;
          }
          for (let r = 0; r < repeats; r++) out.push(chunk);
        } else {
          out.push(tok);
        }
      }
      return trimEditorTextToMaxBytes(out.join(''), cap);
    }

    if (presetId === 'pitch_hell') {
      const accents = ['’２', '’０', '＿', '／', '％'];
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { out.push(tok); continue; }
        if (tok.startsWith('<\\')) continue;
        out.push(tok);
        if (rng() < rate) {
          out.push(pick(rng, accents));
          if (level >= 4 && rng() < 0.5) out.push(pick(rng, accents));
        }
      }
      return trimEditorTextToMaxBytes(out.join(''), cap);
    }

    return corruptVoiceText(origText, maxLen, opts || {});
  }

  const api = {
    encodeSjisString,
    bytesToEditorText,
    editorTextToBytes,
    toKatakana,
    toKatakanaAsync,
    preloadTokenizer,
    findBmgBlocks,
    parseBmgBlock,
    generatePar,
    corruptScreenText,
    corruptVoiceText,
    corruptRecipe,
    VOICE_CHAOS_PRESETS,
    corruptVoiceWithPreset,
    applyVoiceStyleToText,
    applyVoiceStyleToRecipe,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.DsNaviCore = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);