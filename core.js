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
            // Nitro SDK ヒープの解放済みブロック ("RF" = 0x52, 0x46) は別用途で再利用されるため除外
            if (i >= 16 && buf[i - 16] === 0x52 && buf[i - 15] === 0x46) {
              continue;
            }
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

    if (directEngineOpts && typeof directEngineOpts === 'object') {
      const engLines = [];
      // #06 ピッチ倍率 上限解除パッチ (0202BDD8 EA000004)
      if (directEngineOpts.unlockPit06) {
        engLines.push('0202BDD8 EA000004');
      }
      // #03 速さ直接書き換え (123D082A 0000xxxx / 16-bit)
      if (directEngineOpts.useSpd03 && typeof directEngineOpts.spd03Val === 'number' && !isNaN(directEngineOpts.spd03Val)) {
        const v16 = Math.max(0, Math.min(0xFFFF, Math.round(directEngineOpts.spd03Val))) & 0xFFFF;
        engLines.push(`123D082A ${v16.toString(16).toUpperCase().padStart(8, '0')}`);
      }
      // #04 基準ピッチ直接書き換え (123D0822 0000xxxx / 16-bit)
      if (directEngineOpts.usePit04 && typeof directEngineOpts.pit04Val === 'number' && !isNaN(directEngineOpts.pit04Val)) {
        const v16 = Math.max(0, Math.min(0xFFFF, Math.round(directEngineOpts.pit04Val))) & 0xFFFF;
        engLines.push(`123D0822 ${v16.toString(16).toUpperCase().padStart(8, '0')}`);
      }
      // #06 ピッチ倍率 呼び出し枠3 (220C0C18 00000006 / 020C0C20 000000yy)
      if (directEngineOpts.usePit06 && typeof directEngineOpts.pit06Val === 'number' && !isNaN(directEngineOpts.pit06Val)) {
        const v8 = Math.max(0, Math.min(0xFF, Math.round(directEngineOpts.pit06Val))) & 0xFF;
        engLines.push('220C0C18 00000006');
        engLines.push(`020C0C20 ${v8.toString(16).toUpperCase().padStart(8, '0')}`);
      }
      if (engLines.length > 0) {
        lines.unshift(...engLines);
      }
    }
    return {
      code: lines.join('\n'),
      lineCount: lines.length,
      warnings,
    };
  }

  // --- イントロボイス自動検出 ---
  function findIntroSlots(buf, mainParsed) {
    const slots = [];
    const blocks = findBmgBlocks(buf);

    // 1. 開始かけ声: 「オ／ツクリマショ'２オー！」 (複数コピーをまとめて同期対象にする)
    const callTargets = [];
    for (const blk of blocks) {
      if (blk.infEntries < 300) continue;
      const p = parseBmgBlock(buf, blk.bmgOff);
      for (const e of p.entries) {
        if (e.origText.includes('ツクリマショ') && e.origText.includes('オイシー')) {
          callTargets.push({ off: e.off, addr: e.addr, maxLen: e.maxLen, origText: e.origText });
        }
      }
    }
    if (callTargets.length > 0) {
      const minMax = Math.min(...callTargets.map((t) => t.maxLen));
      slots.push({
        id: 'intro_call',
        label: '開始かけ声（「さー、おいしい〜を作りましょう！」）',
        note: `RAM内の ${callTargets.length} 箇所へ同時適用されます。[HEX:1A05060007] の位置に料理名が差し込まれます。`,
        addr: callTargets[0].addr,
        maxLen: minMax,
        origText: callTargets[0].origText,
        targets: callTargets,
      });
    }

    // 2. 料理名読み上げ: メインレシピ BMG の [0]
    if (mainParsed && mainParsed.entries && mainParsed.entries.length > 0) {
      const e0 = mainParsed.entries[0];
      if (e0 && e0.maxLen > 0) {
        slots.push({
          id: 'intro_dish',
          label: '料理名の読み上げ（かけ声の中に差し込まれる料理名）',
          note: 'レシピBMG先頭エントリ [0] の読み上げテキストです。',
          addr: e0.addr,
          maxLen: e0.maxLen,
          origText: e0.origText,
          targets: [{ off: e0.off, addr: e0.addr, maxLen: e0.maxLen, origText: e0.origText }],
          mainEntryIdx: 0,
        });
      }
    }

    // 3 & 4. 共通ナレーション BMG から「今回は〜に分けて作りましょう」「道具の用意はできましたか？」を検出
    for (const blk of blocks) {
      if (blk.infEntries < 10 || blk.infEntries > 40) continue;
      const p = parseBmgBlock(buf, blk.bmgOff);
      const introSplit = p.entries.find((e) => e.origText.includes('ンカイワ') && e.origText.includes('ワ’２ケテ'));
      const introTools = p.entries.find((e) => e.origText.includes('ドーグノ') && e.origText.includes('ヨ’２ーイワ'));
      if (introSplit) {
        slots.push({
          id: 'intro_split',
          label: '手順案内（「今回は〜なので〜に分けて作りましょう。」）',
          note: '料理開始直後に流れる工程数の案内ボイスです。[HEX:...] は動的挿入タグです。',
          addr: introSplit.addr,
          maxLen: introSplit.maxLen,
          origText: introSplit.origText,
          targets: [{ off: introSplit.off, addr: introSplit.addr, maxLen: introSplit.maxLen, origText: introSplit.origText }],
        });
      }
      const prepDone = p.entries.find((e) => e.origText.includes('コレデ／シタゴ') && e.origText.includes('オワリデ') && !e.origText.includes('ブロ'));
      if (introTools) {
        slots.push({
          id: 'intro_tools',
          kind: 'voice',
          label: '用意確認（「道具の用意はできましたか？」）',
          note: '道具確認時に流れるアナウンスボイスです。',
          addr: introTools.addr,
          maxLen: introTools.maxLen,
          origText: introTools.origText,
          targets: [{ off: introTools.off, addr: introTools.addr, maxLen: introTools.maxLen, origText: introTools.origText }],
        });
      }
      if (prepDone) {
        slots.push({
          id: 'common_prep_done',
          kind: 'voice',
          label: '下ごしらえ終了（「これで下ごしらえは終わりです。」）',
          note: '下ごしらえ工程が終わったときに流れる共通ボイスです。',
          addr: prepDone.addr,
          maxLen: prepDone.maxLen,
          origText: prepDone.origText,
          targets: [{ off: prepDone.off, addr: prepDone.addr, maxLen: prepDone.maxLen, origText: prepDone.origText }],
        });
      }
      if (introSplit || introTools || prepDone) break;
    }

    // 5. 「ありがとうございました！！」 (ARM9 固定文字列領域から自動検出)
    const thanksPat = encodeSjisString('アリ’ガトーゴザイマシ％タ');
    for (let i = 0; i <= buf.length - thanksPat.length; i++) {
      let ok = true;
      for (let j = 0; j < thanksPat.length; j++) {
        if (buf[i + j] !== thanksPat[j]) { ok = false; break; }
      }
      if (ok) {
        let end = i + thanksPat.length;
        while (end < buf.length && buf[end] !== 0x00 && (end - i) < 80) end++;
        let nextNonZero = end;
        while (nextNonZero < buf.length && buf[nextNonZero] === 0x00 && (nextNonZero - i) < 80) nextNonZero++;
        const maxLen = Math.max(end - i, nextNonZero - i - 1);
        const origText = bytesToEditorText(buf, i, end + 1);
        const addr = (0x02000000 + i) >>> 0;
        slots.push({
          id: 'common_thanks',
          kind: 'voice',
          label: '料理完了あいさつ（「ありがとうございました！！」 ）',
          note: '料理完成・終了時に流れる「ありがとうございました」の音声です（条件付きPARで安全保護）。',
          addr,
          maxLen,
          origText,
          condAddr: 0x0214EBF8,
          condVal: addr,
          targets: [{ off: i, addr, maxLen, origText }],
        });
        break;
      }
    }

    return slots;
  }

  // --- 用語解説（画面テキスト＆ボイス 379件ペア）自動検出 ---
  function extractGlossaryTitle(voiceText, screenText) {
    const cleanV = (voiceText || '')
      .replace(/\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>/g, '')
      .replace(/[’'][０-９0-9]|％/g, '');
    // 「〇〇トワ＿」形式から見出しを抽出
    let m = cleanV.match(/^[_＿／]*([^_＿／]{2,18}?)[_＿／]*トワ/);
    if (m) return m[1].replace(/[０-９0-9]+$/g, '');
    // 「デワ＿〇〇オ／」形式
    m = cleanV.match(/^デワ[_＿／]+([^_＿／]{2,16})/);
    if (m) return m[1].replace(/[０-９0-9]+$/g, '');
    // その他は画面テキストの先頭12文字
    const cleanS = (screenText || '')
      .replace(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]/g, '')
      .replace(/\n/g, ' ')
      .trim();
    return cleanS.slice(0, 14) || '(解説)';
  }

  function findGlossaryPairs(buf) {
    const blocks = findBmgBlocks(buf);
    let screenBlock = null;
    let voiceBlock = null;

    for (const blk of blocks) {
      if (blk.infEntries < 100) continue;
      const p = parseBmgBlock(buf, blk.bmgOff);
      if (!screenBlock) {
        const isGlossScreen = p.entries.some((e) => e.origText.includes('炎がなべ底に') && e.origText.includes('あたるくらいの'));
        if (isGlossScreen) screenBlock = p;
      }
      if (!voiceBlock) {
        const isGlossVoice = p.entries.some((e) => e.origText.includes('チュービト’２ワ'));
        if (isGlossVoice) voiceBlock = p;
      }
      if (screenBlock && voiceBlock) break;
    }

    if (!screenBlock || !voiceBlock) return [];
    const count = Math.min(screenBlock.entries.length, voiceBlock.entries.length);
    const pairs = [];
    for (let i = 0; i < count; i++) {
      const se = screenBlock.entries[i];
      const ve = voiceBlock.entries[i];
      if ((!se || se.maxLen <= 0) && (!ve || ve.maxLen <= 0)) continue;
      const title = extractGlossaryTitle(ve ? ve.origText : '', se ? se.origText : '');
      const cleanVoiceSearch = (ve ? ve.origText : '')
        .replace(/\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>/g, '')
        .replace(/[’'][０-９0-9]|[＿／％０-９0-9]/g, '');
      pairs.push({
        idx: i,
        title,
        searchVoiceNorm: cleanVoiceSearch,
        screen: se,
        voice: ve,
      });
    }
    return pairs;
  }

  // --- 崩壊モード（チートバグ生成エンジン・フリーズ防止安全版） ---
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

  const GLITCH_CHARS_LIGHT = 'っゃゅょッャュョー・！。、';
  const GLITCH_CHARS_MID   = '◆※！・ー～、。っゃゅょッャュョ０１２３４５６７８９ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺ';
  const GLITCH_CHARS_HEAVY = '◆※！・ー～、。０１２３４５６７８９＋－×÷％ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン';
  const GLITCH_KANJI       = '梅干豚肉包丁鍋炎爆裂異常警告調理不能宇宙次元食塩胡砂糖油焼切混盛皿水火強弱中大小上下左右前後男女親子魚野菜米飯汁酒酢味噌醤油';

  // TTS辞書に確実に存在する全角カタカナのみ（「ヲ」「ァ」「ィ」「ゥ」「ェ」「ォ」等の未収録・単独不可カナを除外）
  const VOICE_KATA_POOL   = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワンガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ';
  const VOICE_ACCENT_POOL = ['’２', '’０', '＿', '／', '％'];
  // <\Spk_emale> はROM内のマクロ定義に改行抜け(#X85#I500)がありフリーズするため除外
  const VOICE_SPEAKERS = [
    '<\\Spk_male>', '<\\Spk_female>', '<\\Spk_admale>', '<\\Spk_adfemale>',
    '<\\Spk_efemale>', '<\\Spk_chmale>', '<\\Spk_chfemale>',
    '<\\Spk_sisters>', '<\\Spk_meimu>', '<\\Spk_space>', '<\\Spk_giant>'
  ];
  const VOICE_SPEEDS = ['<\\Hsp=0>', '<\\Hsp=1>', '<\\Hsp=2>', '<\\Hsp=3>'];
  const VOICE_EXTREME_SPDS = ['<\\Spd=25>', '<\\Spd=40>', '<\\Spd=60>', '<\\Spd=180>', '<\\Spd=260>', '<\\Spd=340>'];
  const VOICE_EXTREME_PITS = ['<\\Pit=1500>', '<\\Pit=2400>', '<\\Pit=3400>', '<\\Pit=6800>', '<\\Pit=8200>', '<\\Pit=9500>'];
  const VOICE_FX = [
    '<\\perky>', '<\\Ring=100><\\RPrm=50>'
  ];
  const COLOR_TAGS = ['[赤]', '[青]', '[黒]'];

  const SAFE_SCREEN_EXTRA = new Set([...'、。・！（）ー～◆※＋－×÷％っゃゅょッャュョ０１２３４５６７８９' + GLITCH_KANJI]);

  function isSafeDsFontChar(ch) {
    if (!ch || ch.length !== 1) return false;
    if (SAFE_SCREEN_EXTRA.has(ch)) return true;
    const code = ch.charCodeAt(0);
    // 通常ひらがな (あ〜ん: 0x3042..0x3093、小書きぁぃぅぇぉを除外)
    if (code >= 0x3042 && code <= 0x3093 && !'ぁぃぅぇぉ'.includes(ch)) return true;
    // 通常カタカナ (ア〜ン: 0x30A2..0x30F3、小書きァィゥェォを除外)
    if (code >= 0x30A2 && code <= 0x30F3 && !'ァィゥェォ'.includes(ch)) return true;
    // 全角アルファベット (Ａ〜Ｚ: 0xFF21..0xFF3A, ａ〜ｚ: 0xFF41..0xFF5A)
    if ((code >= 0xFF21 && code <= 0xFF3A) || (code >= 0xFF41 && code <= 0xFF5A)) return true;
    return false;
  }

  function makeSjisShiftGlitch(plainText, rng, intensity) {
    const raw = encodeSjisString(plainText);
    if (raw.length < 2) return plainText;
    const arr = Array.from(raw);
    if (rng() < 0.55) {
      arr.shift();
      arr.push(0x82);
    }
    const edits = Math.max(1, Math.floor(arr.length * intensity * 0.4));
    for (let k = 0; k < edits; k++) {
      const idx = Math.floor(rng() * arr.length);
      let b = arr[idx];
      if (rng() < 0.5) {
        b = (b + Math.floor(rng() * 11) + 1) & 0xFF;
      } else {
        b = 0x82 + Math.floor(rng() * 0x16);
      }
      if (b === 0x00 || b === 0x0A || b === 0x1A) b = 0x82;
      arr[idx] = b;
    }
    const decoded = sjisDecoder.decode(new Uint8Array(arr));
    let safe = '';
    for (const ch of decoded) {
      if (isSafeDsFontChar(ch)) {
        safe += ch;
      } else {
        safe += GLITCH_CHARS_HEAVY[Math.floor(rng() * GLITCH_CHARS_HEAVY.length)];
      }
    }
    return safe;
  }

  function trimEditorTextToMaxBytes(text, maxLen) {
    if (typeof maxLen !== 'number' || maxLen <= 0) return '';
    if (editorTextToBytes(text).bytes.length <= maxLen) return text;
    const tokens = text.match(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]|<\\Ring=\d+><\\RPrm=\d+>|<\\[^>]+>|’[０-９]|[\s\S]/g) || [];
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

  function sanitizeScreenText(text, maxLen, singleLine, requiredHexTags) {
    const smallKanaNorm = { 'ぁ':'あ','ぃ':'い','ぅ':'う','ぇ':'え','ぉ':'お','ァ':'ア','ィ':'イ','ゥ':'ウ','ェ':'エ','ォ':'オ' };
    let s = (text || '').replace(/[ぁぃぅぇぉァィゥェォ]/g, (c) => smallKanaNorm[c] || c);
    s = trimEditorTextToMaxBytes(s, maxLen);
    if (singleLine) {
      s = s.replace(/\[赤\]|\[青\]|\[黒\]|\n/g, '');
    } else {
      s = s.replace(/(?:\[赤\]|\[青\]|\[黒\])+(?=\[赤\]|\[青\]|\[黒\])/g, '');
      // 1行あたり最大8文字に収まるよう自動折り返し（DSレシピ枠の横幅オーバーによる描画異常を防止）
      const rawTokens = s.match(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]|\n|[\s\S]/g) || [];
      let wrapped = '';
      let col = 0;
      let lineNum = 1;
      for (const t of rawTokens) {
        if (t === '\n') {
          if (lineNum >= 4) break;
          wrapped += '\n';
          col = 0;
          lineNum++;
        } else if (t.startsWith('[')) {
          wrapped += t;
          if (t.startsWith('[HEX:')) col += 2;
        } else {
          if (col >= 8) {
            if (lineNum >= 4) break;
            wrapped += '\n';
            col = 0;
            lineNum++;
          }
          wrapped += t;
          col++;
        }
      }
      s = wrapped.replace(/(?:\[赤\]|\[青\]|\[黒\]|\n)+$/g, '');
    }
    const plainCheck = s.replace(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]|\n/g, '');
    if (!plainCheck && maxLen >= 2) {
      s = '■';
    }
    let finalStr = trimEditorTextToMaxBytes(s, maxLen);
    if (Array.isArray(requiredHexTags) && requiredHexTags.length > 0) {
      const missing = requiredHexTags.some((t) => !finalStr.includes(t));
      if (missing) {
        const coreSeq = requiredHexTags.map((t) => '◆' + t).join('\n');
        finalStr = trimEditorTextToMaxBytes(coreSeq, maxLen);
      }
    }
    return finalStr;
  }

  function sanitizeVoiceText(text, maxLen, requiredHexTags) {
    const cap = typeof maxLen === 'number' && maxLen > 0 ? maxLen : 120;
    let s = text || '';
    s = s.replace(/<\\[^>]*$/g, '');
    s = s.replace(/<\\Ring=\d+>(?!<\\RPrm=\d+>)/g, '');
    s = s.replace(/(?:<\\[^>]+>)+$/g, '');

    const tokens = s.match(/\[HEX:[0-9A-Fa-f]+\]|<\\Ring=\d+><\\RPrm=\d+>|<\\[^>]+>|[’'][０-９]|[']|[\s\S]/g) || [];
    const cleaned = [];
    let lastKind = 'start'; // 'start' | 'tag' | 'kana' | 'accent'
    let kanaCount = 0;

    const isAccentOrMod = (t) =>
      t === '’２' || t === '’０' || t === '’' || t === "'２" || t === "'０" || t === "'" ||
      t === '＿' || t === '／' || t === '％' || /^[０-９0-9]$/.test(t);
    const isPunct = (t) => t === '．' || t === '。' || t === '、' || t === '？' || t === '！' || t === '.' || t === '?' || t === '!';
    const smallMap = { 'ァ':'ア','ィ':'イ','ゥ':'ウ','ェ':'エ','ォ':'オ','ャ':'ヤ','ュ':'ユ','ョ':'ヨ','ッ':'ツ','ン':'ヌ' };

    for (const tok of tokens) {
      if (tok.startsWith('<\\')) {
        if (lastKind === 'accent' && cleaned.length > 0) cleaned.pop();
        cleaned.push(tok);
        lastKind = 'tag';
      } else if (tok.startsWith('[HEX:')) {
        cleaned.push(tok);
        lastKind = 'kana';
        kanaCount++;
      } else if (isAccentOrMod(tok)) {
        if (lastKind === 'kana' && !/^[０-９0-9']$/.test(tok)) {
          const normTok = tok === '’' ? '’２' : tok.replace(/^'/, '’');
          cleaned.push(normTok);
          lastKind = 'accent';
        }
      } else if (isPunct(tok) || tok === '\n' || tok === '\r' || tok === ' ' || tok === '　') {
        // 文中の句読点や改行は読み上げ区切り扱い（直後に小書きカナ等が来ないようにする）
        if (lastKind === 'kana' && (tok === '？' || tok === '！')) {
          cleaned.push(tok);
          lastKind = 'accent';
        }
        continue;
      } else {
        // ひらがなはカタカナへ変換し、漢字や未知記号はTTSフリーズ防止のため除外
        let ch = tok;
        const code = ch.charCodeAt(0);
        if (code >= 0x3041 && code <= 0x3096) {
          ch = String.fromCharCode(code + 0x60);
        }
        if (ch === 'ヲ') ch = 'オ';
        const c2 = ch.charCodeAt(0);
        const isValidKata = (c2 >= 0x30A1 && c2 <= 0x30F4) || ch === 'ー';
        if (!isValidKata) continue;

        if ((lastKind === 'start' || lastKind === 'tag' || lastKind === 'accent') && (ch === 'ー' || ch === 'ッ')) {
          continue;
        }
        if ((lastKind === 'start' || lastKind === 'tag' || lastKind === 'accent') && smallMap[ch]) {
          ch = smallMap[ch];
        }
        // 未収録の小書きァィゥェォは通常カナへ統一
        if (ch === 'ァ' || ch === 'ィ' || ch === 'ゥ' || ch === 'ェ' || ch === 'ォ') {
          ch = smallMap[ch];
        }
        cleaned.push(ch);
        lastKind = 'kana';
        kanaCount++;
      }
    }

    while (cleaned.length > 0) {
      const last = cleaned[cleaned.length - 1];
      if (last.startsWith('<\\') || isAccentOrMod(last)) {
        cleaned.pop();
      } else {
        break;
      }
    }

    let result = trimEditorTextToMaxBytes(cleaned.join(''), cap);
    // 切り詰め後に末尾タグや末尾アクセントが残っていれば再除去
    result = result.replace(/(?:<\\[^>]+>)+$/g, '').replace(/(?:’２|’０|＿|／|％)+$/g, '');

    // 音声崩壊では [HEX:1A...] の強制復元を行わず安全を優先

    const plainCheck = result.replace(/<\\[^>]+>|\[HEX:[0-9A-Fa-f]+\]|’２|’０|＿|／|％/g, '');
    if (plainCheck.length < 2 && (!requiredHexTags || requiredHexTags.length === 0)) {
      result = trimEditorTextToMaxBytes('アアア', cap);
    }
    return trimEditorTextToMaxBytes(result, cap);
  }
  function corruptScreenText(origText, maxLen, opts) {
    const level = Math.max(1, Math.min(5, opts.level || 3));
    const rng = opts.rng || createRng(Date.now());
    const allowColor = opts.allowColor !== false && !opts.singleLine && maxLen >= 24;
    const allowSjisGlitch = opts.allowSjisGlitch !== false;
    const pool = opts.crossPool || [];
    const singleLine = !!opts.singleLine;

    const requiredHex = (origText || '').match(/\[HEX:[0-9A-Fa-f]+\]/g) || [];
    const tokens = origText.match(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]|\n|[\s\S]/g) || [];
    const plainChars = [];
    for (const t of tokens) {
      if (!t.startsWith('[') && t !== '\n') plainChars.push(t);
    }
    if (plainChars.length === 0) return origText;

    if (level === 5) {
      const base = allowSjisGlitch
        ? makeSjisShiftGlitch(plainChars.join(''), rng, 0.9)
        : plainChars.join('');
      let out = '';
      let byteCount = 0;
      let colorBudget = allowColor ? (maxLen < 36 ? 1 : 3) : 0;
      let nlBudget = singleLine ? 0 : 2;
      const chars = Array.from(base);
      let idx = 0;
      while (byteCount < maxLen - 2) {
        if (colorBudget > 0 && rng() < 0.12 && byteCount + 9 <= maxLen) {
          out += pick(rng, COLOR_TAGS);
          byteCount += 7;
          colorBudget--;
          continue;
        }
        if (nlBudget > 0 && byteCount > 2 && rng() < 0.12 && byteCount + 3 <= maxLen) {
          out += '\n';
          byteCount += 1;
          nlBudget--;
          continue;
        }
        let ch;
        const r = rng();
        if (r < 0.35 && chars.length > 0) {
          ch = chars[idx % chars.length];
          idx++;
        } else if (r < 0.70) {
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
      return sanitizeScreenText(out, maxLen, singleLine, requiredHex);
    }

    const rates = { 1: 0.18, 2: 0.38, 3: 0.62, 4: 0.85 };
    const rate = rates[level];

    let workingTokens = tokens.slice();
    if (allowSjisGlitch && level >= 3 && rng() < (level === 4 ? 0.7 : 0.38)) {
      const glitched = makeSjisShiftGlitch(plainChars.join(''), rng, level === 4 ? 0.75 : 0.45);
      const gChars = Array.from(glitched);
      let gi = 0;
      workingTokens = workingTokens.map((t) => {
        if (t.startsWith('[') || t === '\n') return t;
        const ch = gChars[gi] || t;
        gi++;
        return rng() < (level === 4 ? 0.8 : 0.5) ? ch : t;
      });
    }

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
    let colorTagBudget = allowColor ? (maxLen < 36 ? 1 : 3) : 0;
    for (let i = 0; i < workingTokens.length; i++) {
      const tok = workingTokens[i];
      if (tok.startsWith('[HEX:')) {
        outTokens.push(tok);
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

      if (colorTagBudget > 0 && rng() < (level === 1 ? 0.03 : level === 2 ? 0.06 : level === 3 ? 0.10 : 0.14)) {
        outTokens.push(pick(rng, COLOR_TAGS));
        colorTagBudget--;
      }

      if (rng() < rate) {
        const r = rng();
        if (level === 1) {
          if (r < 0.35) {
            const code = tok.charCodeAt(0);
            if ((code >= 0x3042 && code <= 0x3092) || (code >= 0x30A2 && code <= 0x30F2)) {
              outTokens.push(String.fromCharCode(code + (rng() < 0.5 ? 1 : -1)));
            } else {
              outTokens.push(GLITCH_CHARS_LIGHT[Math.floor(rng() * GLITCH_CHARS_LIGHT.length)]);
            }
          } else if (r < 0.65) {
            outTokens.push(tok, tok);
          } else if (r < 0.85 && pool.length > 0) {
            const donor = pick(rng, pool);
            outTokens.push(donor[Math.floor(rng() * donor.length)] || tok);
          } else {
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
          if (r < 0.42) {
            outTokens.push(GLITCH_CHARS_HEAVY[Math.floor(rng() * GLITCH_CHARS_HEAVY.length)]);
          } else if (r < 0.68) {
            outTokens.push(GLITCH_KANJI[Math.floor(rng() * GLITCH_KANJI.length)]);
          } else if (r < 0.85 && pool.length > 0) {
            const donor = pick(rng, pool);
            outTokens.push(donor[Math.floor(rng() * donor.length)] || tok);
          } else {
            outTokens.push(tok, tok);
          }
        }
      } else {
        outTokens.push(tok);
      }
    }

    return sanitizeScreenText(outTokens.join(''), maxLen, singleLine, requiredHex);
  }

  function pickSpeedTag(rng, level, lastSpeed) {
    const pool = level >= 3
      ? ['<\\Hsp=0>', '<\\Hsp=3>', '<\\Hsp=0>', '<\\Hsp=3>', '<\\Hsp=1>']
      : VOICE_SPEEDS;
    let spd = pick(rng, pool);
    if (lastSpeed && spd === lastSpeed) {
      spd = lastSpeed === '<\\Hsp=0>' ? '<\\Hsp=3>' : '<\\Hsp=0>';
    }
    return spd;
  }

  function pickExtremeTag(rng, level, lastTag) {
    const spds = level >= 4 ? ['<\\Spd=20>', '<\\Spd=35>', '<\\Spd=280>', '<\\Spd=360>'] : VOICE_EXTREME_SPDS;
    const pits = level >= 4 ? ['<\\Pit=1200>', '<\\Pit=2000>', '<\\Pit=8500>', '<\\Pit=9800>'] : VOICE_EXTREME_PITS;
    const usePit = rng() < 0.5;
    let tag = pick(rng, usePit ? pits : spds);
    if (lastTag && tag === lastTag) {
      tag = usePit ? pick(rng, spds) : pick(rng, pits);
    }
    return tag;
  }

  function corruptVoiceText(origText, maxLen, opts) {
    const level = Math.max(1, Math.min(5, opts.level || 3));
    const rng = opts.rng || createRng(Date.now());
    const allowVoiceTags = opts.allowVoiceTags !== false;
    const allowSpeedChaos = opts.allowSpeedChaos !== false;
    const allowExtremeSpdPit = !!opts.allowExtremeSpdPit;
    const pool = opts.crossPool || [];
    const cap = typeof maxLen === 'number' && maxLen > 0 ? maxLen : 120;

    const requiredHex = (origText || '').match(/\[HEX:[0-9A-Fa-f]+\]/g) || [];
    const bodyRaw = stripLeadingVoiceTags(origText || '');
    const tokens = bodyRaw.match(/\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>|’[０-９]|[\s\S]/g) || [];
    const plain = tokens.filter((t) => !t.startsWith('[') && !t.startsWith('<\\'));
    if (plain.length === 0) return origText;

    const maxTagBytes = Math.max(0, Math.floor(cap * 0.45));

    if (level === 5) {
      let out = '';
      let lastSpeed = '';
      if (allowVoiceTags) {
        const spk = pick(rng, VOICE_SPEAKERS);
        if (editorTextToBytes(spk).bytes.length <= maxTagBytes) out += spk;
        if (allowExtremeSpdPit) {
          lastSpeed = pickExtremeTag(rng, 5, '');
          if (editorTextToBytes(out + lastSpeed).bytes.length <= maxTagBytes) out += lastSpeed;
        } else if (allowSpeedChaos && rng() < 0.65) {
          lastSpeed = pickSpeedTag(rng, 5, '');
          if (editorTextToBytes(out + lastSpeed).bytes.length <= maxTagBytes) out += lastSpeed;
        } else {
          const fx = pick(rng, VOICE_FX);
          if (editorTextToBytes(out + fx).bytes.length <= maxTagBytes) out += fx;
        }
      } else if (allowExtremeSpdPit) {
        lastSpeed = pickExtremeTag(rng, 5, '');
        if (editorTextToBytes(lastSpeed).bytes.length <= maxTagBytes) out += lastSpeed;
      } else if (allowSpeedChaos) {
        lastSpeed = pickSpeedTag(rng, 5, '');
        if (editorTextToBytes(lastSpeed).bytes.length <= maxTagBytes) out += lastSpeed;
      }
      let used = editorTextToBytes(out).bytes.length;
      let midBudget = (allowVoiceTags || allowSpeedChaos || allowExtremeSpdPit) && cap >= 60 ? 2 : 0;
      let kanaSinceTag = 0;
      while (used < cap - 2) {
        if (midBudget > 0 && kanaSinceTag >= 4 && rng() < 0.30) {
          let tag;
          if (allowExtremeSpdPit && rng() < 0.7) {
            lastSpeed = pickExtremeTag(rng, 5, lastSpeed);
            tag = lastSpeed;
          } else if (allowSpeedChaos && (!allowVoiceTags || rng() < 0.6)) {
            lastSpeed = pickSpeedTag(rng, 5, lastSpeed);
            tag = lastSpeed;
          } else {
            tag = pick(rng, VOICE_SPEAKERS);
          }
          const tl = editorTextToBytes(tag).bytes.length;
          if (used + tl + 8 <= cap) {
            out += tag;
            used += tl;
            midBudget--;
            kanaSinceTag = 0;
            continue;
          }
        }
        const piece = (kanaSinceTag >= 1 && rng() < 0.22)
          ? pick(rng, VOICE_ACCENT_POOL)
          : VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)];
        const pl = editorTextToBytes(piece).bytes.length;
        if (used + pl > cap) break;
        out += piece;
        used += pl;
        if (!VOICE_ACCENT_POOL.includes(piece)) kanaSinceTag++;
      }
      return sanitizeVoiceText(out, cap, requiredHex);
    }

    const rates = { 1: 0.18, 2: 0.36, 3: 0.58, 4: 0.78 };
    const rate = rates[level];

    const body = tokens.slice();
    if (level >= 2) {
      const swaps = Math.max(1, Math.floor(body.length * rate * 0.4));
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
    let tagUsed = 0;
    const tryAddTag = (t) => {
      const len = editorTextToBytes(t).bytes.length;
      if (tagUsed + len <= maxTagBytes) {
        out.push(t);
        tagUsed += len;
        return true;
      }
      return false;
    };

    let lastSpeed = '';
    if (allowVoiceTags) {
      if (level === 1) {
        if (allowExtremeSpdPit && rng() < 0.75) {
          lastSpeed = pickExtremeTag(rng, level, '');
          tryAddTag(lastSpeed);
        } else if (allowSpeedChaos && rng() < 0.65) {
          lastSpeed = pickSpeedTag(rng, level, '');
          tryAddTag(lastSpeed);
        }
      } else if (level === 2) {
        tryAddTag(pick(rng, VOICE_SPEAKERS));
        if (allowExtremeSpdPit) {
          lastSpeed = pickExtremeTag(rng, level, '');
          tryAddTag(lastSpeed);
        } else if (allowSpeedChaos && rng() < 0.8) {
          lastSpeed = pickSpeedTag(rng, level, '');
          tryAddTag(lastSpeed);
        }
      } else if (level >= 3) {
        if (allowExtremeSpdPit && rng() < 0.5) {
          tryAddTag(pick(rng, VOICE_EXTREME_SPDS));
          tryAddTag(pick(rng, VOICE_EXTREME_PITS));
        } else {
          tryAddTag(pick(rng, VOICE_SPEAKERS));
          if (allowExtremeSpdPit) {
            lastSpeed = pickExtremeTag(rng, level, '');
            tryAddTag(lastSpeed);
          } else if (allowSpeedChaos && rng() < 0.65) {
            lastSpeed = pickSpeedTag(rng, level, '');
            tryAddTag(lastSpeed);
          } else {
            tryAddTag(pick(rng, VOICE_FX));
          }
        }
      }
    } else if (allowExtremeSpdPit) {
      lastSpeed = pickExtremeTag(rng, level, '');
      tryAddTag(lastSpeed);
    } else if (allowSpeedChaos) {
      lastSpeed = pickSpeedTag(rng, level, '');
      tryAddTag(lastSpeed);
    }

    let midTagBudget = (allowVoiceTags || allowSpeedChaos || allowExtremeSpdPit) && cap >= 56
      ? (level >= 4 ? 3 : level >= 3 ? 2 : level >= 2 ? 1 : 0)
      : 0;
    let kanaSinceTag = 0;

    for (let i = 0; i < body.length; i++) {
      const tok = body[i];
      if (tok.startsWith('[HEX:')) {
        // 音声崩壊時は動的展開タグと音声タグの競合を防ぐためスキップ
        continue;
      }
      if (tok.startsWith('<\\')) continue;

      if (midTagBudget > 0 && kanaSinceTag >= (level >= 4 ? 4 : 6) && rng() < (level >= 4 ? 0.22 : 0.14)) {
        let tag;
        if (allowExtremeSpdPit && rng() < 0.7) {
          lastSpeed = pickExtremeTag(rng, level, lastSpeed);
          tag = lastSpeed;
        } else if (allowSpeedChaos && (!allowVoiceTags || rng() < 0.6)) {
          lastSpeed = pickSpeedTag(rng, level, lastSpeed);
          tag = lastSpeed;
        } else {
          tag = pick(rng, VOICE_SPEAKERS);
        }
        if (editorTextToBytes(out.join('') + tag).bytes.length + 10 <= cap) {
          out.push(tag);
          midTagBudget--;
          kanaSinceTag = 0;
        }
      }

      if (rng() < rate) {
        const r = rng();
        if (r < 0.35) {
          out.push(VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)]);
          kanaSinceTag++;
        } else if (r < 0.60) {
          out.push(tok, pick(rng, VOICE_ACCENT_POOL));
          kanaSinceTag++;
        } else if (r < 0.82) {
          const chunk = body.slice(i, Math.min(body.length, i + 2)).filter((x) => !x.startsWith('[') && !x.startsWith('<\\')).join('');
          out.push(chunk, chunk);
          kanaSinceTag += 2;
        } else if (pool.length > 0) {
          const donor = pick(rng, pool);
          const start = Math.floor(rng() * Math.max(1, donor.length - 3));
          out.push(donor.slice(start, start + 3));
          kanaSinceTag += 2;
        } else {
          out.push(VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)]);
          kanaSinceTag++;
        }
      } else {
        out.push(tok);
        if (!VOICE_ACCENT_POOL.includes(tok)) kanaSinceTag++;
      }
    }

    return sanitizeVoiceText(out.join(''), cap, requiredHex);
  }
  // --- 音声崩壊プリセット & 全体ボイス特徴一括適用 ---
  const VOICE_CHAOS_PRESETS = [
    { id: 'alien', name: '全員宇宙人', desc: '<\\Spk_space>をベースに、音節を宇宙語っぽく崩す（フリーズ防止版）' },
    { id: 'robot', name: '全員ロボ声', desc: '<\\Spk_male><\\Ring=100><\\RPrm=50>をベースに、機械的な吃りと区切りを混ぜる' },
    { id: 'hyper', name: '超早口カオス', desc: '<\\Hsp=3>をベースに、早口・音節連打・促音暴走でまくし立てる' },
    { id: 'giant_horror', name: 'スロー巨人ホラー', desc: '<\\Spk_giant><\\Hsp=0>をベースに、引き伸ばしと不気味な抑揚崩れを加える（安全版）' },
    { id: 'roulette', name: '話者ルーレット', desc: '文中で男性・女性・子供・姉妹・宇宙人・巨人などの話者が次々に切り替わる' },
    { id: 'stutter', name: 'レコード飛び（吃り）', desc: '壊れたレコードのように同じフレーズが連続リピートし、時折リング変調が入る' },
    { id: 'pitch_hell', name: 'イントネーション地獄', desc: 'セリフの文字はほぼ残したまま、アクセント記号（’２/’０/＿/／/％）だけを過剰注入' },
    { id: 'speed_chaos', name: 'スピード乱高下', desc: 'セリフの途中で超ゆっくり(<\\Hsp=0>)と早口(<\\Hsp=3>)がジェットコースターのように激しく切り替わる' },
    { id: 'extreme_spd_pit', name: '極端スピード＆ピッチ崩壊', desc: '超爆速(<\\Spd=25>)⇄激遅(<\\Spd=340>)や超低音(<\\Pit=1500>)⇄超高音(<\\Pit=9500>)が文中で乱高下する' },
  ];

  function buildVoicePrefixFromStyle(styleOpts) {
    let prefix = '';
    if (styleOpts.speaker) prefix += styleOpts.speaker;
    if (styleOpts.speed) prefix += styleOpts.speed;
    if (styleOpts.useRawSpd && typeof styleOpts.rawSpdVal === 'number' && !isNaN(styleOpts.rawSpdVal)) {
      prefix += `<\\Spd=${Math.max(1, Math.min(9999, Math.round(styleOpts.rawSpdVal)))}>`;
    }
    if (styleOpts.useRawPit && typeof styleOpts.rawPitVal === 'number' && !isNaN(styleOpts.rawPitVal)) {
      prefix += `<\\Pit=${Math.max(1, Math.min(99999, Math.round(styleOpts.rawPitVal)))}>`;
    }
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
    return sanitizeVoiceText(prefix + body, cap);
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
    const requiredHex = (origText || '').match(/\[HEX:[0-9A-Fa-f]+\]/g) || [];
    const bodyRaw = stripLeadingVoiceTags(origText || '');
    const tokens = bodyRaw.match(/\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>|’[０-９]|[\s\S]/g) || [];
    if (tokens.length === 0) return origText;

    const rate = { 1: 0.16, 2: 0.32, 3: 0.52, 4: 0.72, 5: 0.88 }[level];
    const out = [];

    if (presetId === 'alien') {
      out.push('<\\Spk_space>');
      if (level >= 3 && cap >= 48) out.push('<\\perky>');
      if (level >= 4 && cap >= 56) out.push(pick(rng, ['<\\Hsp=3>', '<\\Hsp=0>']));
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
        if (tok.startsWith('<\\')) continue;
        if (rng() < rate) {
          const r = rng();
          if (r < 0.45) out.push(VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)]);
          else if (r < 0.75) out.push(tok, pick(rng, ['’２', '’０', 'ー', 'ッ']));
          else out.push(pick(rng, ['ピ', 'ポ', 'パ', 'ウ', 'ヴ', 'ゾ', 'ギ']), 'ー');
        } else {
          out.push(tok);
        }
      }
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    if (presetId === 'robot') {
      const rprm = 50;
      if (cap >= 48) out.push(`<\\Spk_male><\\Ring=100><\\RPrm=${rprm}>`);
      else out.push('<\\Spk_male>');
      if (level >= 3 && cap >= 64) out.push('<\\Hsp=1>');
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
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
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    if (presetId === 'hyper') {
      out.push('<\\Hsp=3>');
      if (level >= 3 && cap >= 48) out.push('<\\perky>');
      if (level >= 4 && cap >= 64) out.push(pick(rng, ['<\\Spk_chfemale>', '<\\Spk_meimu>', '<\\Spk_sisters>']));
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
        if (tok.startsWith('<\\')) continue;
        if ((tok === '＿' || tok === '／') && level >= 3) continue;
        if (rng() < rate) {
          const r = rng();
          if (r < 0.45) out.push(tok, tok);
          else if (r < 0.75) out.push(tok, 'ッ');
          else out.push(VOICE_KATA_POOL[Math.floor(rng() * VOICE_KATA_POOL.length)], tok);
        } else {
          out.push(tok);
        }
      }
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    if (presetId === 'giant_horror') {
      out.push('<\\Spk_giant><\\Hsp=0>');
      // <\whisper> は環境によりフリーズするため不使用
      // 巨人は <\Spk_giant><\Hsp=0> のみで安定動作させる
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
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
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    if (presetId === 'roulette') {
      const interval = Math.max(4, 9 - level);
      let budget = cap >= 80 ? Math.min(3, level) : 1;
      out.push(pick(rng, VOICE_SPEAKERS));
      let count = 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
        if (tok.startsWith('<\\')) continue;
        out.push(tok);
        count++;
        if (budget > 0 && count >= interval) {
          const allowSpeed = !opts || opts.allowSpeedChaos !== false;
          const tag = (allowSpeed && rng() < 0.45) ? pickSpeedTag(rng, level, '') : pick(rng, VOICE_SPEAKERS);
          if (editorTextToBytes(out.join('') + tag).bytes.length + 10 <= cap) {
            out.push(tag);
            budget--;
            count = 0;
          }
        }
      }
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    if (presetId === 'stutter') {
      if (level >= 3) out.push('<\\Hsp=2>');
      let fxBudget = (level >= 3 && cap >= 72) ? 1 : 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
        if (tok.startsWith('<\\')) continue;
        if (rng() < rate * 0.65) {
          const chunk = tokens.slice(i, Math.min(tokens.length, i + 2))
            .filter((x) => !x.startsWith('[') && !x.startsWith('<\\'))
            .join('');
          const repeats = level >= 4 ? 4 : level >= 2 ? 3 : 2;
          if (fxBudget > 0 && rng() < 0.35 && editorTextToBytes(out.join('') + '<\\Ring=100><\\RPrm=50>').bytes.length + 12 <= cap) {
            out.push('<\\Ring=100><\\RPrm=50>');
            fxBudget--;
          }
          for (let r = 0; r < repeats; r++) out.push(chunk);
        } else {
          out.push(tok);
        }
      }
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    if (presetId === 'pitch_hell') {
      const accents = ['’２', '’０', '＿', '／', '％'];
      const allowSpeed = !opts || opts.allowSpeedChaos !== false;
      let lastSpd = '';
      if (allowSpeed && level >= 2) {
        lastSpd = pickSpeedTag(rng, level, '');
        out.push(lastSpd);
      }
      let kanaCnt = 0;
      let spdBudget = allowSpeed && cap >= 64 ? Math.min(2, level - 1) : 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
        if (tok.startsWith('<\\')) continue;
        out.push(tok);
        kanaCnt++;
        if (spdBudget > 0 && kanaCnt >= 6 && rng() < 0.25) {
          lastSpd = pickSpeedTag(rng, level, lastSpd);
          if (editorTextToBytes(out.join('') + lastSpd).bytes.length + 10 <= cap) {
            out.push(lastSpd);
            spdBudget--;
            kanaCnt = 0;
          }
        }
        if (rng() < rate) {
          out.push(pick(rng, accents));
        }
      }
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    if (presetId === 'speed_chaos') {
      const interval = Math.max(3, 8 - level); // Lv.1:7文字 .. Lv.5:3文字ごとに話速変更
      let budget = cap >= 80 ? (level + 2) : (cap >= 56 ? Math.min(4, level + 1) : 2);
      let lastSpd = pickSpeedTag(rng, level, '');
      out.push(lastSpd);
      let count = 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
        if (tok.startsWith('<\\')) continue;
        out.push(tok);
        count++;
        if (budget > 0 && count >= interval) {
          lastSpd = pickSpeedTag(rng, level, lastSpd);
          if (editorTextToBytes(out.join('') + lastSpd).bytes.length + 10 <= cap) {
            out.push(lastSpd);
            budget--;
            count = 0;
          }
        }
      }
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    if (presetId === 'extreme_spd_pit') {
      const interval = Math.max(3, 8 - level);
      let budget = cap >= 80 ? (level + 2) : (cap >= 56 ? Math.min(4, level + 1) : 2);
      const leadSpd = pick(rng, level >= 4 ? ['<\\Spd=20>', '<\\Spd=320>'] : VOICE_EXTREME_SPDS);
      const leadPit = pick(rng, level >= 4 ? ['<\\Pit=1200>', '<\\Pit=9600>'] : VOICE_EXTREME_PITS);
      out.push(leadSpd);
      if (cap >= 48) out.push(leadPit);
      let lastTag = leadPit;
      let count = 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.startsWith('[')) { continue; }
        if (tok.startsWith('<\\')) continue;
        out.push(tok);
        count++;
        if (budget > 0 && count >= interval) {
          lastTag = pickExtremeTag(rng, level, lastTag);
          if (editorTextToBytes(out.join('') + lastTag).bytes.length + 10 <= cap) {
            out.push(lastTag);
            budget--;
            count = 0;
          }
        }
      }
      return sanitizeVoiceText(out.join(''), cap, requiredHex);
    }

    return corruptVoiceText(origText, maxLen, opts || {});
  }

  function corruptRecipe(parsed, opts) {
    if (!parsed || !parsed.entries) return new Map();
    const seed = typeof opts.seed === 'number' && !isNaN(opts.seed) ? opts.seed : (Date.now() & 0x7FFFFFFF);
    const rng = createRng(seed);
    const level = Math.max(1, Math.min(5, opts.level || 3));
    const edits = new Map();

    const { entries, pagePairs, headIndices } = parsed;
    const targetPage = typeof opts.onlyPageIdx === 'number' && opts.onlyPageIdx >= 0 ? opts.onlyPageIdx : -1;

    const screenPool = [];
    const voicePool = [];
    if (opts.allowCrossMix !== false) {
      pagePairs.forEach((p) => {
        const st = entries[p.screenIdx].origText.replace(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]|\n/g, '');
        if (st) screenPool.push(st);
        const vt = entries[p.voiceIdx].origText
          .replace(/\[HEX:[0-9A-Fa-f]+\]|<\\[^>]+>/g, '')
          .replace(/[^\u30A2-\u30F3ー]/g, '');
        if (vt) voicePool.push(vt);
      });
    }

    const subHeadSet = new Set();
    pagePairs.forEach((p) => { if (p.subHeadIdx >= 0) subHeadSet.add(p.subHeadIdx); });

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
            level, rng, allowVoiceTags: opts.allowVoiceTags, allowSpeedChaos: opts.allowSpeedChaos, allowExtremeSpdPit: opts.allowExtremeSpdPit, crossPool: voicePool, presetId: opts.voicePreset
          }));
        }
      }
    });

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

  function generateParAll(origBytes, entries, editsMap, introSlots, introEditsMap, forceVoiceOpts, extraPatches, directEngineOpts) {
    const lines = [];
    const warnings = [];
    const hasMainEdits = !!(origBytes && entries && editsMap && editsMap.size > 0);
    const hasIntroEdits = !!(origBytes && introSlots && introEditsMap && introEditsMap.size > 0);
    const hasExtraPatches = !!(origBytes && Array.isArray(extraPatches) && extraPatches.length > 0);

    if (hasMainEdits || hasIntroEdits || hasExtraPatches) {
      const buf = new Uint8Array(origBytes);
      const ranges = [];

      const writeSlice = (off, maxLen, val, addr) => {
        const { bytes: fullBytes } = editorTextToBytes(val);
        let writeBytes = fullBytes;
        if (fullBytes.length > maxLen) {
          warnings.push(
            `${addr.toString(16).toUpperCase().padStart(8, '0')} が上限超過 (${fullBytes.length}B > ${maxLen}B) のため文字単位で切り詰めました`
          );
          writeBytes = editorTextToBytes(val, maxLen).bytes;
        }
        for (let i = 0; i < maxLen; i++) {
          buf[off + i] = i < writeBytes.length ? writeBytes[i] : 0x00;
        }
        buf[off + maxLen] = 0x00;
        ranges.push([off, off + maxLen + 1]);
      };

      if (hasMainEdits) {
        for (const [idx, val] of editsMap.entries()) {
          const e = entries[idx];
          if (!e) continue;
          writeSlice(e.off, e.maxLen, val, e.addr);
        }
      }

      const condBlocks = [];
      if (hasIntroEdits) {
        for (const slot of introSlots) {
          if (!introEditsMap.has(slot.id)) continue;
          const val = introEditsMap.get(slot.id);
          if (slot.condAddr && slot.condVal) {
            const tmpBuf = new Uint8Array(origBytes);
            const cLines = [];
            for (const t of slot.targets) {
              const { bytes: fullBytes } = editorTextToBytes(val);
              let writeBytes = fullBytes;
              if (fullBytes.length > t.maxLen) {
                warnings.push(
                  `${t.addr.toString(16).toUpperCase().padStart(8, '0')} が上限超過 (${fullBytes.length}B > ${t.maxLen}B) のため切り詰めました`
                );
                writeBytes = editorTextToBytes(val, t.maxLen).bytes;
              }
              for (let k = 0; k < t.maxLen; k++) {
                tmpBuf[t.off + k] = k < writeBytes.length ? writeBytes[k] : 0x00;
              }
              tmpBuf[t.off + t.maxLen] = 0x00;
              const scanStart = t.off - (t.off % 4);
              const scanEnd = Math.ceil((t.off + t.maxLen + 1) / 4) * 4;
              for (let off = scanStart; off < scanEnd; off += 4) {
                const wOrig = readU32LE(origBytes, off);
                const wNew = readU32LE(tmpBuf, off);
                if (wOrig !== wNew) {
                  cLines.push(`02${off.toString(16).toUpperCase().padStart(6, '0')} ${wNew.toString(16).toUpperCase().padStart(8, '0')}`);
                }
              }
            }
            if (cLines.length > 0) {
              condBlocks.push({ condAddr: slot.condAddr, condVal: slot.condVal, lines: cLines });
            }
          } else {
            for (const t of slot.targets) {
              writeSlice(t.off, t.maxLen, val, t.addr);
            }
          }
        }
      }

      if (hasExtraPatches) {
        for (const patch of extraPatches) {
          writeSlice(patch.off, patch.maxLen, patch.val, patch.addr);
        }
      }

      // 各変更オフセットが属する BMG ブロックを特定し、BMG先頭が "MESG" (0x4753454D) のときだけ書き込む条件付きPARで保護
      const allBlocks = findBmgBlocks(origBytes).map((blk) => {
        const fileSize = readU32BE(origBytes, blk.bmgOff + 8);
        return {
          bmgOff: blk.bmgOff,
          bmgAddr: blk.bmgAddr,
          endOff: blk.bmgOff + (fileSize > 0x40 && fileSize < 0x100000 ? fileSize : 0x20000),
          magic: readU32LE(origBytes, blk.bmgOff),
        };
      });

      const findOwnerBlock = (off) => {
        let best = null;
        for (const blk of allBlocks) {
          if (off >= blk.bmgOff && off < blk.endOff) {
            if (!best || blk.bmgOff > best.bmgOff) best = blk;
          }
        }
        return best;
      };

      const emittedOffsets = new Set();
      const groupedByBlock = new Map(); // bmgAddr (or 0) -> { condAddr, condVal, lines[] }
      ranges.sort((a, b) => a[0] - b[0]);
      for (const [start, end] of ranges) {
        const scanStart = start - (start % 4);
        const scanEnd = Math.ceil(end / 4) * 4;
        for (let off = scanStart; off < scanEnd; off += 4) {
          if (emittedOffsets.has(off)) continue;
          const wOrig = readU32LE(origBytes, off);
          const wNew = readU32LE(buf, off);
          if (wOrig !== wNew) {
            emittedOffsets.add(off);
            const owner = findOwnerBlock(off);
            const key = owner ? owner.bmgAddr : 0;
            if (!groupedByBlock.has(key)) {
              groupedByBlock.set(key, {
                condAddr: owner ? owner.bmgAddr : 0,
                condVal: owner ? owner.magic : 0,
                lines: [],
              });
            }
            groupedByBlock.get(key).lines.push(
              `02${off.toString(16).toUpperCase().padStart(6, '0')} ${wNew.toString(16).toUpperCase().padStart(8, '0')}`
            );
          }
        }
      }

      const sortedKeys = [...groupedByBlock.keys()].sort((a, b) => a - b);
      for (const key of sortedKeys) {
        const grp = groupedByBlock.get(key);
        if (grp.condAddr && grp.condVal) {
          const ca = (grp.condAddr & 0x0FFFFFFF).toString(16).toUpperCase().padStart(7, '0');
          const cv = (grp.condVal >>> 0).toString(16).toUpperCase().padStart(8, '0');
          lines.push(`5${ca} ${cv}`);
          for (const gl of grp.lines) lines.push(gl);
          lines.push('D2000000 00000000');
        } else {
          for (const gl of grp.lines) lines.push(gl);
        }
      }

      for (const cb of condBlocks) {
        const ca = (cb.condAddr & 0x0FFFFFFF).toString(16).toUpperCase().padStart(7, '0');
        const cv = (cb.condVal >>> 0).toString(16).toUpperCase().padStart(8, '0');
        lines.push(`5${ca} ${cv}`);
        for (const cl of cb.lines) lines.push(cl);
        lines.push('D2000000 00000000');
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

        if (directEngineOpts && typeof directEngineOpts === 'object') {
      const engLines = [];
      if (directEngineOpts.unlockPit06) {
        engLines.push('0202BDD8 EA000004');
      }
      if (directEngineOpts.useSpd03 && typeof directEngineOpts.spd03Val === 'number' && !isNaN(directEngineOpts.spd03Val)) {
        const v16 = Math.max(0, Math.min(0xFFFF, Math.round(directEngineOpts.spd03Val))) & 0xFFFF;
        engLines.push(`123D082A ${v16.toString(16).toUpperCase().padStart(8, '0')}`);
      }
      if (directEngineOpts.usePit04 && typeof directEngineOpts.pit04Val === 'number' && !isNaN(directEngineOpts.pit04Val)) {
        const v16 = Math.max(0, Math.min(0xFFFF, Math.round(directEngineOpts.pit04Val))) & 0xFFFF;
        engLines.push(`123D0822 ${v16.toString(16).toUpperCase().padStart(8, '0')}`);
      }
      if (directEngineOpts.usePit06 && typeof directEngineOpts.pit06Val === 'number' && !isNaN(directEngineOpts.pit06Val)) {
        const v8 = Math.max(0, Math.min(0xFF, Math.round(directEngineOpts.pit06Val))) & 0xFF;
        engLines.push('220C0C18 00000006');
        engLines.push(`020C0C20 ${v8.toString(16).toUpperCase().padStart(8, '0')}`);
      }
      if (engLines.length > 0) {
        lines.unshift(...engLines);
      }
    }
return {
      code: lines.join('\n'),
      lineCount: lines.length,
      warnings,
    };
  }

  const APP_VERSION = 'v0.7.1';
  const BUILD_DATE = '2026-12-13';

  const api = {
    APP_VERSION,
    BUILD_DATE,
    encodeSjisString,
    bytesToEditorText,
    editorTextToBytes,
    toKatakana,
    toKatakanaAsync,
    preloadTokenizer,
    findBmgBlocks,
    parseBmgBlock,
    findIntroSlots,
    findGlossaryPairs,
    generatePar,
    generateParAll,
    sanitizeScreenText,
    sanitizeVoiceText,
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