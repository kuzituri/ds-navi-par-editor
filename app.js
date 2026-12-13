(function () {
  'use strict';

  const core = window.DsNaviCore;
  const appVersionBadge = document.getElementById('appVersionBadge');
  if (appVersionBadge && core && core.APP_VERSION) {
    appVersionBadge.textContent = `${core.APP_VERSION} (${core.BUILD_DATE || ''})`.trim();
    document.title = `DSお料理ナビ PAR エディタ ${core.APP_VERSION}`;
  }

  const state = {
    fileName: '',
    origBytes: null,
    blocks: [],
    parsed: null,
    edits: new Map(),
    introSlots: [],
    introEdits: new Map(),
    glossaryPairs: [],
    glossaryEdits: new Map(),
    selectedPage: -1,
    selectedGlossaryIdx: -1,
    selectedHeadIdx: -1,
    selectedAllIdx: -1,
  };

  const VOICE_PRESETS = [
    ['標準速', '<\\Hsp=2>'],
    ['ゆっくり', '<\\Hsp=1>'],
    ['早口', '<\\Hsp=3>'],
    ['宇宙人', '<\\Spk_space>'],
    ['巨人', '<\\Spk_giant>'],
    ['ロボ', '<\\Spk_male><\\Ring=100><\\RPrm=50>'],
    ['エコー', '<\\Echo>'],
    ['元気', '<\\perky>'],
    ['超爆速', '<\\Spd=30>'],
    ['超スロー', '<\\Spd=300>'],
    ['超低音', '<\\Pit=1800>'],
    ['超高音', '<\\Pit=9000>'],
  ];

  const dropzone = document.getElementById('dropzone');
  const fileTitle = document.getElementById('fileTitle');
  const fileSub = document.getElementById('fileSub');
  const fileInput = document.getElementById('fileInput');
  const btnSelectFile = document.getElementById('btnSelectFile');
  const bmgSelect = document.getElementById('bmgSelect');

  const pageList = document.getElementById('pageList');
  const pageSubHeadAddr = document.getElementById('pageSubHeadAddr');
  const pageSubHeadBytes = document.getElementById('pageSubHeadBytes');
  const pageSubHeadInput = document.getElementById('pageSubHeadInput');
  const pageScreenAddr = document.getElementById('pageScreenAddr');
  const pageScreenBytes = document.getElementById('pageScreenBytes');
  const pageScreenInput = document.getElementById('pageScreenInput');
  const pageScreenPreview = document.getElementById('pageScreenPreview');
  const pageVoiceAddr = document.getElementById('pageVoiceAddr');
  const pageVoiceBytes = document.getElementById('pageVoiceBytes');
  const pageVoiceInput = document.getElementById('pageVoiceInput');
  const btnCopyToVoice = document.getElementById('btnCopyToVoice');
  const btnConvertPageVoice = document.getElementById('btnConvertPageVoice');
  const btnConvertForceVoice = document.getElementById('btnConvertForceVoice');
  const btnResetPage = document.getElementById('btnResetPage');

  const headList = document.getElementById('headList');
  const headAddr = document.getElementById('headAddr');
  const headBytes = document.getElementById('headBytes');
  const headInput = document.getElementById('headInput');
  const headOrig = document.getElementById('headOrig');
  const btnResetHead = document.getElementById('btnResetHead');

  const allList = document.getElementById('allList');
  const allAddr = document.getElementById('allAddr');
  const allBytes = document.getElementById('allBytes');
  const allInput = document.getElementById('allInput');
  const allOrig = document.getElementById('allOrig');
  const btnResetAllEntry = document.getElementById('btnResetAllEntry');

  const chkForceVoice = document.getElementById('chkForceVoice');
  const forceVoiceInput = document.getElementById('forceVoiceInput');

  const parOutput = document.getElementById('parOutput');
  const parSplitBar = document.getElementById('parSplitBar');
  const parChunkSize = document.getElementById('parChunkSize');
  const parLimitInfo = document.getElementById('parLimitInfo');
  const statusText = document.getElementById('statusText');
  const btnCopyPar = document.getElementById('btnCopyPar');
  const btnResetAll = document.getElementById('btnResetAll');

  function fmtAddr(addr) {
    return addr.toString(16).toUpperCase().padStart(8, '0');
  }

  function getCurrentText(idx) {
    if (state.edits.has(idx)) return state.edits.get(idx);
    return state.parsed.entries[idx].origText;
  }

  function setEdit(idx, value) {
    const e = state.parsed.entries[idx];
    if (value === e.origText) {
      state.edits.delete(idx);
    } else {
      state.edits.set(idx, value);
    }
  }

  function insertAtCursor(el, text) {
    if (el.disabled) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, start) + text + el.value.slice(end);
    el.selectionStart = el.selectionEnd = start + text.length;
    el.focus();
    el.dispatchEvent(new Event('input'));
  }

  function updateByteMeter(el, text, maxLen) {
    const { bytes } = core.editorTextToBytes(text);
    el.textContent = `${bytes.length} / ${maxLen} B`;
    el.classList.toggle('over', bytes.length > maxLen);
  }

  function renderDsPreview(text, targetEl) {
    const box = targetEl || pageScreenPreview;
    box.innerHTML = '';
    let colorClass = 'c-black';
    const tokenRegex = /(\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\])/g;
    const parts = text.split(tokenRegex);
    for (const part of parts) {
      if (!part) continue;
      if (part === '[赤]') { colorClass = 'c-red'; continue; }
      if (part === '[青]') { colorClass = 'c-blue'; continue; }
      if (part === '[黒]') { colorClass = 'c-black'; continue; }
      if (part.startsWith('[HEX:')) {
        const span = document.createElement('span');
        span.className = 'c-hex';
        span.textContent = part;
        box.appendChild(span);
        continue;
      }
      const span = document.createElement('span');
      span.className = colorClass;
      span.textContent = part;
      box.appendChild(span);
    }
  }

  function stripTagsForPreview(text) {
    return text.replace(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]/g, '').replace(/\r\n|\r|\n/g, ' ').trim();
  }

  function updatePar() {
    const genFn = core.generateParAll || core.generatePar;
    const extraPatches = [];
    if (state.glossaryPairs.length > 0 && state.glossaryEdits.size > 0) {
      for (const [key, val] of state.glossaryEdits.entries()) {
        const [kind, idxStr] = key.split(':');
        const gIdx = parseInt(idxStr, 10);
        const pair = state.glossaryPairs.find((p) => p.idx === gIdx);
        if (!pair) continue;
        const target = kind === 'scr' ? pair.screen : pair.voice;
        if (target && target.maxLen > 0) {
          extraPatches.push({ off: target.off, addr: target.addr, maxLen: target.maxLen, val });
        }
      }
    }
    const res = core.generateParAll
      ? core.generateParAll(
          state.origBytes,
          state.parsed ? state.parsed.entries : null,
          state.edits,
          state.introSlots,
          state.introEdits,
          { enabled: chkForceVoice.checked, text: forceVoiceInput.value },
          extraPatches,
          getDirectEngineOpts()
        )
      : genFn(
          state.origBytes,
          state.parsed ? state.parsed.entries : null,
          state.edits,
          { enabled: chkForceVoice.checked, text: forceVoiceInput.value }
        );
    parOutput.value = res.code;
    if (typeof renderParSplitButtons === 'function') renderParSplitButtons(res.code);
    const totalEdits = state.edits.size + state.introEdits.size + state.glossaryEdits.size;
    if (res.warnings.length > 0) {
      statusText.textContent = `警告 (${res.lineCount}行): ${res.warnings[0]}`;
      statusText.className = 'status-text warn';
    } else if (res.lineCount > 0) {
      const introNote = state.introEdits.size > 0 ? ` / イントロ ${state.introEdits.size} 件` : '';
      const glossNote = state.glossaryEdits.size > 0 ? ` / 用語解説 ${state.glossaryEdits.size} 件` : '';
      statusText.textContent = `生成完了: ${res.lineCount} 行（変更 ${totalEdits} 件${introNote}${glossNote}${chkForceVoice.checked ? ' + 固定ボイス' : ''}）`;
      statusText.className = 'status-text ok';
    } else {
      statusText.textContent = state.parsed ? '編集するとここにPARコードが生成されます' : '準備完了';
      statusText.className = 'status-text';
    }
  }

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderLists() {
    if (!state.parsed) return;
    const { entries, pagePairs, headIndices } = state.parsed;

    pageList.innerHTML = '';
    if (pagePairs.length === 0) {
      pageList.innerHTML = '<div class="empty-hint">このブロックはページ構造（本文＋音声）として自動認識されませんでした。「全エントリ一覧」タブで編集できます。</div>';
    } else {
      pagePairs.forEach((pair, pIdx) => {
        const hasSub = pair.subHeadIdx >= 0 && entries[pair.subHeadIdx] && entries[pair.subHeadIdx].maxLen > 0;
        const edited =
          (hasSub && state.edits.has(pair.subHeadIdx)) ||
          state.edits.has(pair.screenIdx) ||
          state.edits.has(pair.voiceIdx);
        const subLabel = hasSub ? `[${stripTagsForPreview(getCurrentText(pair.subHeadIdx))}] ` : '';
        const preview = stripTagsForPreview(getCurrentText(pair.screenIdx)) || '(空)';
        const btn = document.createElement('button');
        btn.className = 'list-item' + (state.selectedPage === pIdx ? ' selected' : '');
        btn.innerHTML = `<span class="preview-text">${edited ? '<span class="edited-dot">★</span>' : ''}${pair.pageNum}/${pair.totalPages} : ${escapeHtml(subLabel + preview)}</span>`;
        btn.addEventListener('click', () => selectPage(pIdx));
        pageList.appendChild(btn);
      });
    }

    headList.innerHTML = '';
    if (headIndices.length === 0) {
      headList.innerHTML = '<div class="empty-hint">見出しエントリがありません。「全エントリ一覧」タブをご利用ください。</div>';
    } else {
      const subHeadPageMap = new Map();
      pagePairs.forEach((pair) => {
        if (pair.subHeadIdx >= 0) subHeadPageMap.set(pair.subHeadIdx, `${pair.pageNum}/${pair.totalPages}`);
      });
      headIndices.forEach((idx) => {
        const e = entries[idx];
        const edited = state.edits.has(idx);
        let kind;
        if (subHeadPageMap.has(idx)) {
          kind = `小見出し ${subHeadPageMap.get(idx)}`;
        } else if (idx <= 4) {
          kind = '大見出し';
        } else {
          kind = `手順${idx - 4}`;
        }
        const txt = stripTagsForPreview(getCurrentText(idx)) || '(空)';
        const btn = document.createElement('button');
        btn.className = 'list-item' + (state.selectedHeadIdx === idx ? ' selected' : '');
        btn.innerHTML = `<span class="preview-text">${edited ? '<span class="edited-dot">★</span>' : ''}[${kind}] ${escapeHtml(txt)}</span><span class="byte-chip">${e.maxLen}B</span>`;
        btn.addEventListener('click', () => selectHead(idx));
        headList.appendChild(btn);
      });
    }

    allList.innerHTML = '';
    entries.forEach((e) => {
      if (e.maxLen === 0 && !e.origText) return;
      const edited = state.edits.has(e.idx);
      const txt = stripTagsForPreview(getCurrentText(e.idx)) || '(空)';
      const btn = document.createElement('button');
      btn.className = 'list-item' + (state.selectedAllIdx === e.idx ? ' selected' : '');
      btn.innerHTML = `<span class="preview-text">${edited ? '<span class="edited-dot">★</span>' : ''}[${String(e.idx).padStart(2, '0')}] ${escapeHtml(txt)}</span><span class="byte-chip">${e.maxLen}B</span>`;
      btn.addEventListener('click', () => selectAllEntry(e.idx));
      allList.appendChild(btn);
    });
  }

  function selectPage(pIdx) {
    if (!state.parsed || pIdx < 0 || pIdx >= state.parsed.pagePairs.length) return;
    state.selectedPage = pIdx;
    const pair = state.parsed.pagePairs[pIdx];
    const subEntry = pair.subHeadIdx >= 0 ? state.parsed.entries[pair.subHeadIdx] : null;
    const sEntry = state.parsed.entries[pair.screenIdx];
    const vEntry = state.parsed.entries[pair.voiceIdx];

    if (subEntry && subEntry.maxLen > 0) {
      const subTxt = getCurrentText(subEntry.idx);
      pageSubHeadAddr.textContent = `[${fmtAddr(subEntry.addr)}]`;
      pageSubHeadInput.disabled = false;
      pageSubHeadInput.placeholder = '手順タイトルの下に表示される細かい手順';
      pageSubHeadInput.value = subTxt;
      updateByteMeter(pageSubHeadBytes, subTxt, subEntry.maxLen);
    } else {
      pageSubHeadAddr.textContent = subEntry ? `[${fmtAddr(subEntry.addr)} / 枠なし]` : '';
      pageSubHeadInput.disabled = true;
      pageSubHeadInput.value = '';
      pageSubHeadInput.placeholder = 'このページは細かい手順（小見出し）の枠がありません（用意するものページ等）';
      pageSubHeadBytes.textContent = '0 / 0 B';
      pageSubHeadBytes.classList.remove('over');
    }

    const sTxt = getCurrentText(sEntry.idx);
    const vTxt = getCurrentText(vEntry.idx);

    pageScreenAddr.textContent = `[${fmtAddr(sEntry.addr)}]`;
    pageVoiceAddr.textContent = `[${fmtAddr(vEntry.addr)}]`;

    pageScreenInput.disabled = false;
    pageVoiceInput.disabled = false;
    btnCopyToVoice.disabled = false;
    btnConvertPageVoice.disabled = false;
    btnResetPage.disabled = false;

    pageScreenInput.value = sTxt;
    pageVoiceInput.value = vTxt;

    updateByteMeter(pageScreenBytes, sTxt, sEntry.maxLen);
    updateByteMeter(pageVoiceBytes, vTxt, vEntry.maxLen);
    renderDsPreview(sTxt);
    renderLists();
  }

  function selectHead(idx) {
    if (!state.parsed || !state.parsed.entries[idx]) return;
    state.selectedHeadIdx = idx;
    const e = state.parsed.entries[idx];
    const txt = getCurrentText(idx);
    headAddr.textContent = `[${fmtAddr(e.addr)}]`;
    headInput.disabled = false;
    btnResetHead.disabled = false;
    headInput.value = txt;
    headOrig.textContent = '元の文言: ' + e.origText;
    updateByteMeter(headBytes, txt, e.maxLen);
    renderLists();
  }

  function selectAllEntry(idx) {
    if (!state.parsed || !state.parsed.entries[idx]) return;
    state.selectedAllIdx = idx;
    const e = state.parsed.entries[idx];
    const txt = getCurrentText(idx);
    allAddr.textContent = `[#${e.idx} / ${fmtAddr(e.addr)}]`;
    allInput.disabled = false;
    btnResetAllEntry.disabled = false;
    allInput.value = txt;
    allOrig.textContent = '元の文言: ' + e.origText;
    updateByteMeter(allBytes, txt, e.maxLen);
    renderLists();
  }

  function loadBlock(bmgOff) {
    state.parsed = core.parseBmgBlock(state.origBytes, bmgOff);
    state.edits.clear();
    state.introSlots = core.findIntroSlots ? core.findIntroSlots(state.origBytes, state.parsed) : [];
    state.introEdits.clear();
    state.glossaryPairs = core.findGlossaryPairs ? core.findGlossaryPairs(state.origBytes) : [];
    state.glossaryEdits.clear();
    state.selectedGlossaryIdx = -1;
    state.selectedPage = -1;
    state.selectedHeadIdx = -1;
    state.selectedAllIdx = -1;

    renderLists();
    if (state.parsed.pagePairs.length > 0) {
      selectPage(0);
    } else {
      pageSubHeadInput.disabled = true;
      pageSubHeadInput.value = '';
      pageSubHeadAddr.textContent = '';
      pageSubHeadBytes.textContent = '0 / 0 B';
      pageScreenInput.disabled = true;
      pageVoiceInput.disabled = true;
      btnCopyToVoice.disabled = true;
      btnConvertPageVoice.disabled = true;
      btnResetPage.disabled = true;
      pageScreenInput.value = '';
      pageVoiceInput.value = '';
      pageScreenPreview.innerHTML = '';
    }
    if (state.parsed.headIndices.length > 0) selectHead(state.parsed.headIndices[0]);
    if (state.parsed.entries.length > 0) selectAllEntry(0);
    if (typeof renderIntroSlots === 'function') renderIntroSlots();
    if (typeof initGlossaryTab === 'function') initGlossaryTab();
    if (typeof updateChaosButtons === 'function') updateChaosButtons();
    updatePar();
  }

  function handleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const bytes = new Uint8Array(reader.result);
      const blocks = core.findBmgBlocks(bytes);
      if (blocks.length === 0) {
        statusText.textContent = 'エラー: MESGbmg1 ブロックが見つかりませんでした';
        statusText.className = 'status-text warn';
        return;
      }
      state.fileName = file.name;
      state.origBytes = bytes;
      state.blocks = blocks;

      fileTitle.textContent = `読み込み済み: ${file.name} (${(bytes.length / 1024 / 1024).toFixed(2)} MB)`;
      fileSub.textContent = `検出された MESGbmg1 ブロック: ${blocks.length} 件（先頭ブロックを自動選択）`;

      bmgSelect.innerHTML = '';
      blocks.forEach((blk, i) => {
        const opt = document.createElement('option');
        opt.value = String(blk.bmgOff);
        opt.textContent = `0x${fmtAddr(blk.bmgAddr)} (${blk.infEntries}件)${i === 0 ? ' ★推奨' : ''}`;
        bmgSelect.appendChild(opt);
      });
      bmgSelect.style.display = blocks.length > 1 ? 'inline-block' : 'none';

      loadBlock(blocks[0].bmgOff);
    };
    reader.readAsArrayBuffer(file);
  }

  function buildVoicePresets(containerId, targetEl) {
    const container = document.getElementById(containerId);
    VOICE_PRESETS.forEach(([label, tag]) => {
      const btn = document.createElement('button');
      btn.className = 'sm';
      btn.textContent = label;
      btn.title = tag;
      btn.addEventListener('click', () => insertAtCursor(targetEl, tag));
      container.appendChild(btn);
    });
  }
  buildVoicePresets('pageVoicePresets', pageVoiceInput);
  buildVoicePresets('forceVoicePresets', forceVoiceInput);

  document.querySelectorAll('[data-insert]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.target);
      insertAtCursor(target, btn.dataset.insert);
    });
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.tab).classList.add('active');
      if (state.parsed) {
        if (btn.dataset.tab === 'tab-pages' && state.selectedPage >= 0) selectPage(state.selectedPage);
        if (btn.dataset.tab === 'tab-heads' && state.selectedHeadIdx >= 0) selectHead(state.selectedHeadIdx);
        if (btn.dataset.tab === 'tab-all' && state.selectedAllIdx >= 0) selectAllEntry(state.selectedAllIdx);
        if (btn.dataset.tab === 'tab-glossary' && typeof renderGlossaryList === 'function') {
          renderGlossaryList();
          if (state.selectedGlossaryIdx >= 0) selectGlossaryPair(state.selectedGlossaryIdx);
        }
      }
    });
  });

  btnSelectFile.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => handleFile(e.target.files[0]));

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFile(e.dataTransfer.files[0]);
    }
  });

  bmgSelect.addEventListener('change', () => {
    loadBlock(parseInt(bmgSelect.value, 10));
  });

  pageSubHeadInput.addEventListener('input', () => {
    if (!state.parsed || state.selectedPage < 0) return;
    const pair = state.parsed.pagePairs[state.selectedPage];
    if (pair.subHeadIdx < 0) return;
    const e = state.parsed.entries[pair.subHeadIdx];
    if (!e || e.maxLen === 0) return;
    setEdit(e.idx, pageSubHeadInput.value);
    updateByteMeter(pageSubHeadBytes, pageSubHeadInput.value, e.maxLen);
    renderLists();
    updatePar();
  });

  pageScreenInput.addEventListener('input', () => {
    if (!state.parsed || state.selectedPage < 0) return;
    const pair = state.parsed.pagePairs[state.selectedPage];
    const e = state.parsed.entries[pair.screenIdx];
    setEdit(e.idx, pageScreenInput.value);
    updateByteMeter(pageScreenBytes, pageScreenInput.value, e.maxLen);
    renderDsPreview(pageScreenInput.value);
    renderLists();
    updatePar();
  });

  pageVoiceInput.addEventListener('input', () => {
    if (!state.parsed || state.selectedPage < 0) return;
    const pair = state.parsed.pagePairs[state.selectedPage];
    const e = state.parsed.entries[pair.voiceIdx];
    setEdit(e.idx, pageVoiceInput.value);
    updateByteMeter(pageVoiceBytes, pageVoiceInput.value, e.maxLen);
    renderLists();
    updatePar();
  });

  async function runKatakanaConvert(sourceText, targetEl, triggerBtn) {
    if (targetEl.disabled) return;
    const origLabel = triggerBtn.textContent;
    triggerBtn.disabled = true;
    triggerBtn.textContent = '変換中...';
    const res = await core.toKatakanaAsync(sourceText, (msg) => {
      statusText.textContent = msg;
      statusText.className = 'status-text';
    });
    targetEl.value = res.text;
    targetEl.dispatchEvent(new Event('input'));
    triggerBtn.textContent = origLabel;
    triggerBtn.disabled = false;
    if (res.usedDict) {
      statusText.textContent = '漢字を含めてカタカナへ変換しました！';
      statusText.className = 'status-text ok';
    } else {
      statusText.textContent = 'ひらがな・記号をカタカナ変換しました（漢字辞書は未読込）';
      statusText.className = 'status-text warn';
    }
  }

  btnCopyToVoice.addEventListener('click', () => {
    runKatakanaConvert(pageScreenInput.value, pageVoiceInput, btnCopyToVoice);
  });

  btnConvertPageVoice.addEventListener('click', () => {
    runKatakanaConvert(pageVoiceInput.value, pageVoiceInput, btnConvertPageVoice);
  });

  btnConvertForceVoice.addEventListener('click', () => {
    runKatakanaConvert(forceVoiceInput.value, forceVoiceInput, btnConvertForceVoice);
  });

  btnResetPage.addEventListener('click', () => {
    if (!state.parsed || state.selectedPage < 0) return;
    const pair = state.parsed.pagePairs[state.selectedPage];
    if (pair.subHeadIdx >= 0) state.edits.delete(pair.subHeadIdx);
    state.edits.delete(pair.screenIdx);
    state.edits.delete(pair.voiceIdx);
    selectPage(state.selectedPage);
    updatePar();
  });

  headInput.addEventListener('input', () => {
    if (!state.parsed || state.selectedHeadIdx < 0) return;
    const e = state.parsed.entries[state.selectedHeadIdx];
    setEdit(e.idx, headInput.value);
    updateByteMeter(headBytes, headInput.value, e.maxLen);
    renderLists();
    updatePar();
  });

  btnResetHead.addEventListener('click', () => {
    if (!state.parsed || state.selectedHeadIdx < 0) return;
    state.edits.delete(state.selectedHeadIdx);
    selectHead(state.selectedHeadIdx);
    updatePar();
  });

  allInput.addEventListener('input', () => {
    if (!state.parsed || state.selectedAllIdx < 0) return;
    const e = state.parsed.entries[state.selectedAllIdx];
    setEdit(e.idx, allInput.value);
    updateByteMeter(allBytes, allInput.value, e.maxLen);
    renderLists();
    updatePar();
  });

  btnResetAllEntry.addEventListener('click', () => {
    if (!state.parsed || state.selectedAllIdx < 0) return;
    state.edits.delete(state.selectedAllIdx);
    selectAllEntry(state.selectedAllIdx);
    updatePar();
  });

  chkForceVoice.addEventListener('change', updatePar);
  forceVoiceInput.addEventListener('input', updatePar);

  async function copyTextToClipboard(rawText, label) {
    // Windows (DeSmuME) の入力欄で改行が潰れないよう CRLF (\r\n) に統一
    const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().replace(/\n/g, '\r\n');
    const lineCount = normalized ? normalized.split('\r\n').length : 0;
    if (!normalized) {
      statusText.textContent = 'コピーするPARコードがありません';
      statusText.className = 'status-text warn';
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(normalized);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      const tmp = document.createElement('textarea');
      tmp.value = normalized;
      tmp.style.position = 'fixed';
      tmp.style.left = '-9999px';
      tmp.style.top = '0';
      document.body.appendChild(tmp);
      tmp.focus();
      tmp.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(tmp);
      if (!ok) {
        statusText.textContent = '自動コピーに失敗しました。下のテキスト欄を Ctrl+A → Ctrl+C でコピーしてください。';
        statusText.className = 'status-text warn';
        return;
      }
    }
    statusText.textContent = `${label}をクリップボードにコピーしました！（${lineCount} 行 / CRLF）`;
    statusText.className = 'status-text ok';
  }

  function renderParSplitButtons(codeText) {
    if (!parSplitBar) return;
    parSplitBar.innerHTML = '';
    const lines = codeText ? codeText.split('\n').filter((l) => l.trim().length > 0) : [];
    const charLen = codeText ? codeText.length : 0;
    const LIMIT = 16384;
    if (parLimitInfo) {
      const over = charLen > LIMIT;
      parLimitInfo.textContent = `${lines.length} 行 / ${charLen.toLocaleString()} 文字 (${over ? '16,384文字超過・要分割' : '16,384文字以内'})`;
      parLimitInfo.className = over ? 'status-text warn' : 'status-text';
    }
    const CHUNK = parChunkSize ? (parseInt(parChunkSize.value, 10) || 500) : 500;
    if (lines.length <= CHUNK && charLen <= LIMIT) {
      parSplitBar.style.display = 'none';
      return;
    }
    parSplitBar.style.display = 'flex';
    const hint = document.createElement('span');
    hint.className = 'status-text warn';
    hint.textContent = charLen > LIMIT
      ? `16,384文字を超過(${charLen.toLocaleString()}文字)しているため分割登録してください:`
      : `${lines.length}行あるため分割コピー可能:`;
    parSplitBar.appendChild(hint);

    // 条件付きPARブロック (5XXXXXXX ... D2000000) を壊さずに CHUNK 行単位で安全分割
    const parts = [];
    let curPart = [];
    let activeGuard = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^5[0-9A-F]{7} [0-9A-F]{8}$/i.test(line)) {
        // ガード開始直前でほぼ上限なら新しいPartへ移す
        if (curPart.length >= CHUNK - 2) {
          parts.push(curPart);
          curPart = [];
        }
        activeGuard = line;
        curPart.push(line);
      } else if (/^D2000000 00000000$/i.test(line)) {
        curPart.push(line);
        activeGuard = null;
        if (curPart.length >= CHUNK) {
          parts.push(curPart);
          curPart = [];
        }
      } else {
        if (curPart.length >= (activeGuard ? CHUNK - 1 : CHUNK)) {
          if (activeGuard) curPart.push('D2000000 00000000');
          parts.push(curPart);
          curPart = activeGuard ? [activeGuard] : [];
        }
        curPart.push(line);
      }
    }
    if (curPart.length > 0) {
      if (activeGuard) curPart.push('D2000000 00000000');
      parts.push(curPart);
    }

    const totalParts = parts.length;
    for (let p = 0; p < totalParts; p++) {
      const partLines = parts[p];
      const partText = partLines.join('\n');
      const btn = document.createElement('button');
      btn.className = 'sm';
      btn.textContent = `Part ${p + 1}/${totalParts} (${partLines.length}行 / ${partText.length}字)`;
      btn.addEventListener('click', () => {
        copyTextToClipboard(partText, `Part ${p + 1}/${totalParts}`);
      });
      parSplitBar.appendChild(btn);
    }
  }

  if (parChunkSize) {
    parChunkSize.addEventListener('change', () => {
      renderParSplitButtons(parOutput.value);
    });
  }

  btnCopyPar.addEventListener('click', () => {
    copyTextToClipboard(parOutput.value, '全PARコード');
  });

  btnResetAll.addEventListener('click', () => {
    state.edits.clear();
    state.introEdits.clear();
    state.glossaryEdits.clear();
    chkForceVoice.checked = false;
    if (typeof renderIntroSlots === 'function') renderIntroSlots();
    if (typeof renderGlossaryList === 'function') {
      renderGlossaryList();
      if (state.selectedGlossaryIdx >= 0) selectGlossaryPair(state.selectedGlossaryIdx);
    }
    if (state.parsed) {
      if (state.selectedPage >= 0) selectPage(state.selectedPage);
      if (state.selectedHeadIdx >= 0) selectHead(state.selectedHeadIdx);
      if (state.selectedAllIdx >= 0) selectAllEntry(state.selectedAllIdx);
      renderLists();
    }
    updatePar();
  });
  // ==================== 崩壊モード（チートバグ） ====================
  const CHAOS_LEVEL_META = {
    1: { badge: 'Lv.1 微バグ', desc: '誤字・脱字・濁点ズレ・イントネーション崩れなど、じわっと違和感が出る軽度な崩壊' },
    2: { badge: 'Lv.2 じわ崩壊', desc: '文字シャッフル・文字リピート・他ページ混入・ときどき話者チェンジが起きる中度な崩壊' },
    3: { badge: 'Lv.3 本格チートバグ', desc: '文字化け・色タグ乱入・話者切替＆リング変調／エコー乱舞の定番チートバグ状態' },
    4: { badge: 'Lv.4 カオス', desc: 'Shift-JISズレ文字化け・記号まみれ・超高速の話者＆エフェクト切替で原型がほぼ崩壊' },
    5: { badge: 'Lv.5 限界破壊', desc: 'バイト上限いっぱいまで化け文字・記号・色タグ・宇宙語＆変調嵐を詰め込む最大崩壊（終端保護あり）' },
  };

  const chaosLevelRange = document.getElementById('chaosLevelRange');
  const chaosLevelBadge = document.getElementById('chaosLevelBadge');
  const chaosLevelDesc = document.getElementById('chaosLevelDesc');
  const chaosLevelBtns = document.querySelectorAll('#chaosLevelBtns .level-btn');
  const forceChaosLv = document.getElementById('forceChaosLv');

  const chkChaosScreen = document.getElementById('chkChaosScreen');
  const chkChaosSubHead = document.getElementById('chkChaosSubHead');
  const chkChaosHead = document.getElementById('chkChaosHead');
  const chkChaosVoice = document.getElementById('chkChaosVoice');
  const chkChaosIntro = document.getElementById('chkChaosIntro');
  const chkChaosColor = document.getElementById('chkChaosColor');
  const chkChaosSjis = document.getElementById('chkChaosSjis');
  const chkChaosVoiceTags = document.getElementById('chkChaosVoiceTags');
  const chkChaosSpeed = document.getElementById('chkChaosSpeed');
  const chkChaosExtremeSpdPit = document.getElementById('chkChaosExtremeSpdPit');
  const chkChaosCross = document.getElementById('chkChaosCross');

  const chaosSeedInput = document.getElementById('chaosSeedInput');
  const btnChaosRandomSeed = document.getElementById('btnChaosRandomSeed');
  const chaosVoicePresetBtns = document.querySelectorAll('#chaosVoicePresetBtns .preset-btn');
  const chaosVoicePresetDesc = document.getElementById('chaosVoicePresetDesc');
  let selectedVoicePreset = 'standard';

  const VOICE_PRESET_DESC_MAP = {
    standard: '崩壊度レベルに応じてランダムに音節・アクセント・話者・エフェクトを崩します',
  };
  if (core.VOICE_CHAOS_PRESETS) {
    core.VOICE_CHAOS_PRESETS.forEach((p) => { VOICE_PRESET_DESC_MAP[p.id] = p.desc; });
  }

  const btnChaosAll = document.getElementById('btnChaosAll');
  const btnChaosVoiceOnly = document.getElementById('btnChaosVoiceOnly');
  const btnChaosPage = document.getElementById('btnChaosPage');
  const btnChaosReset = document.getElementById('btnChaosReset');
  const chaosPreview = document.getElementById('chaosPreview');
  const btnCorruptForceVoice = document.getElementById('btnCorruptForceVoice');

  function setChaosLevel(lv) {
    const n = Math.max(1, Math.min(5, parseInt(lv, 10) || 3));
    chaosLevelRange.value = String(n);
    const meta = CHAOS_LEVEL_META[n];
    chaosLevelBadge.textContent = meta.badge;
    chaosLevelDesc.textContent = meta.desc;
    if (forceChaosLv) forceChaosLv.textContent = String(n);
    chaosLevelBtns.forEach((b) => {
      b.classList.toggle('active', parseInt(b.dataset.lv, 10) === n);
    });
  }

  function updateChaosButtons() {
    const hasPages = !!(state.parsed && state.parsed.pagePairs && state.parsed.pagePairs.length > 0);
    btnChaosAll.disabled = !hasPages;
    if (btnChaosVoiceOnly) btnChaosVoiceOnly.disabled = !hasPages;
    btnChaosPage.disabled = !hasPages;
    const hasIntro = state.introSlots && state.introSlots.length > 0;
    if (typeof btnVstyleAll !== 'undefined' && btnVstyleAll) {
      btnVstyleAll.disabled = !hasPages;
      btnVstylePage.disabled = !hasPages;
      btnVstyleStripAll.disabled = !hasPages;
      if (btnVstyleIntro) btnVstyleIntro.disabled = !hasIntro;
    }
    if (typeof btnIntroChaosAll !== 'undefined' && btnIntroChaosAll) {
      btnIntroChaosAll.disabled = !hasIntro;
      btnIntroResetAll.disabled = !hasIntro;
    }
  }

  function resolveSeed() {
    const raw = (chaosSeedInput.value || '').trim();
    if (raw === '') {
      return Math.floor(Math.random() * 0x7FFFFFFF) + 1;
    }
    const asNum = parseInt(raw, 10);
    if (!isNaN(asNum)) return asNum >>> 0;
    // 文字列シードをハッシュ化
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function runChaos(onlySelectedPage, voiceOnly) {
    if (!state.parsed || state.parsed.pagePairs.length === 0) return;
    const level = parseInt(chaosLevelRange.value, 10) || 3;
    const seed = resolveSeed();
    const onlyPageIdx = onlySelectedPage ? Math.max(0, state.selectedPage) : -1;

    const generated = core.corruptRecipe(state.parsed, {
      level,
      seed,
      onlyPageIdx,
      voicePreset: selectedVoicePreset,
      targetScreen: voiceOnly ? false : chkChaosScreen.checked,
      targetSubHead: voiceOnly ? false : chkChaosSubHead.checked,
      targetHead: voiceOnly ? false : chkChaosHead.checked,
      targetVoice: voiceOnly ? true : chkChaosVoice.checked,
      allowColor: chkChaosColor.checked,
      allowSjisGlitch: chkChaosSjis.checked,
      allowVoiceTags: chkChaosVoiceTags.checked,
      allowSpeedChaos: chkChaosSpeed ? chkChaosSpeed.checked : true,
      allowExtremeSpdPit: chkChaosExtremeSpdPit ? chkChaosExtremeSpdPit.checked : false,
      allowCrossMix: chkChaosCross.checked,
    });

    if (onlyPageIdx < 0 && !voiceOnly) {
      state.edits.clear();
    }
    for (const [idx, val] of generated.entries()) {
      setEdit(idx, val);
    }

    // イントロボイスも対象なら崩壊させる
    if (onlyPageIdx < 0 && chkChaosIntro && chkChaosIntro.checked && state.introSlots.length > 0) {
      corruptIntroSlots(level, seed);
    }

    if (state.selectedPage >= 0) selectPage(state.selectedPage);
    if (state.selectedHeadIdx >= 0) selectHead(state.selectedHeadIdx);
    if (state.selectedAllIdx >= 0) selectAllEntry(state.selectedAllIdx);
    renderLists();
    updatePar();

    // プレビュー出力
    const previewLines = [];
    const targetLabel = onlyPageIdx >= 0 ? `ページ ${onlyPageIdx + 1}/${state.parsed.pagePairs.length}` : '全ページ';
    previewLines.push(`【適用完了】${targetLabel} / ${CHAOS_LEVEL_META[level].badge} / Seed=${seed} / 変更=${generated.size}件`);
    const samplePairs = onlyPageIdx >= 0
      ? [state.parsed.pagePairs[onlyPageIdx]]
      : state.parsed.pagePairs.slice(0, 3);
    samplePairs.forEach((pair) => {
      const scr = getCurrentText(pair.screenIdx).replace(/\n/g, '\\n');
      const voi = getCurrentText(pair.voiceIdx);
      previewLines.push(`--- ${pair.pageNum}/${pair.totalPages} ---`);
      if (pair.subHeadIdx >= 0 && state.parsed.entries[pair.subHeadIdx].maxLen > 0) {
        previewLines.push(`  小見出し: ${getCurrentText(pair.subHeadIdx)}`);
      }
      previewLines.push(`  画面本文: ${scr}`);
      previewLines.push(`  個別音声: ${voi}`);
    });
    chaosPreview.textContent = previewLines.join('\n');
    statusText.textContent = `${targetLabel}を ${CHAOS_LEVEL_META[level].badge} で崩壊させました！（Seed: ${seed}）`;
    statusText.className = 'status-text ok';
  }

  chaosLevelRange.addEventListener('input', () => setChaosLevel(chaosLevelRange.value));
  chaosLevelBtns.forEach((btn) => {
    btn.addEventListener('click', () => setChaosLevel(btn.dataset.lv));
  });

  btnChaosRandomSeed.addEventListener('click', () => {
    chaosSeedInput.value = String(Math.floor(Math.random() * 999999) + 1);
  });

  btnChaosAll.addEventListener('click', () => runChaos(false));
  btnChaosPage.addEventListener('click', () => runChaos(true));
  btnChaosReset.addEventListener('click', () => {
    btnResetAll.click();
    chaosPreview.textContent = '元のテキストにリセットしました。';
  });

  if (btnCorruptForceVoice) {
    btnCorruptForceVoice.addEventListener('click', () => {
      const level = parseInt(chaosLevelRange.value, 10) || 3;
      const fn = (selectedVoicePreset && selectedVoicePreset !== 'standard' && core.corruptVoiceWithPreset)
        ? core.corruptVoiceWithPreset
        : core.corruptVoiceText;
      const corrupted = fn(forceVoiceInput.value || 'ウメボシハキザムナ。', 120, {
        level,
        presetId: selectedVoicePreset,
        allowVoiceTags: chkChaosVoiceTags.checked,
        allowSpeedChaos: chkChaosSpeed ? chkChaosSpeed.checked : true,
      allowExtremeSpdPit: chkChaosExtremeSpdPit ? chkChaosExtremeSpdPit.checked : false,
      });
      forceVoiceInput.value = corrupted;
      chkForceVoice.checked = true;
      updatePar();
      statusText.textContent = `固定ボイスを ${CHAOS_LEVEL_META[level].badge} で崩壊させました！`;
      statusText.className = 'status-text ok';
    });
  }

  chaosVoicePresetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedVoicePreset = btn.dataset.preset || 'standard';
      chaosVoicePresetBtns.forEach((b) => b.classList.toggle('active', b === btn));
      if (chaosVoicePresetDesc) {
        chaosVoicePresetDesc.textContent = VOICE_PRESET_DESC_MAP[selectedVoicePreset] || '';
      }
    });
  });

  if (btnChaosVoiceOnly) {
    btnChaosVoiceOnly.addEventListener('click', () => runChaos(false, true));
  }

  // ==================== 全体ボイス特徴（一括適用） ====================
  const vstyleQuickBtns = document.querySelectorAll('#vstyleQuickBtns button[data-quick]');
  const vstyleSpeaker = document.getElementById('vstyleSpeaker');
  const vstyleSpeed = document.getElementById('vstyleSpeed');
  const chkVstyleRawSpd = document.getElementById('chkVstyleRawSpd');
  const rngVstyleRawSpd = document.getElementById('rngVstyleRawSpd');
  const numVstyleRawSpd = document.getElementById('numVstyleRawSpd');
  const chkVstyleRawPit = document.getElementById('chkVstyleRawPit');
  const rngVstyleRawPit = document.getElementById('rngVstyleRawPit');
  const numVstyleRawPit = document.getElementById('numVstyleRawPit');
  const chkVstyleRing = document.getElementById('chkVstyleRing');
  const numVstyleRing = document.getElementById('numVstyleRing');
  const numVstyleRprm = document.getElementById('numVstyleRprm');
  const chkVstyleEcho = document.getElementById('chkVstyleEcho');
  const chkVstyleFir = document.getElementById('chkVstyleFir');
  const chkVstylePerky = document.getElementById('chkVstylePerky');
  const chkVstyleReplaceLeading = document.getElementById('chkVstyleReplaceLeading');
  const chkVstyleUseOriginal = document.getElementById('chkVstyleUseOriginal');
  const chkEngSpd03 = document.getElementById('chkEngSpd03');
  const hexEngSpd03 = document.getElementById('hexEngSpd03');
  const decEngSpd03 = document.getElementById('decEngSpd03');
  const chkEngPit04 = document.getElementById('chkEngPit04');
  const hexEngPit04 = document.getElementById('hexEngPit04');
  const decEngPit04 = document.getElementById('decEngPit04');
  const chkEngPit06 = document.getElementById('chkEngPit06');
  const hexEngPit06 = document.getElementById('hexEngPit06');
  const decEngPit06 = document.getElementById('decEngPit06');
  const chkEngUnlock06 = document.getElementById('chkEngUnlock06');

  function parseHexClamped(el, maxVal, fallback) {
    const clean = (el && el.value ? el.value : '').replace(/[^0-9A-Fa-f]/g, '').slice(0, maxVal === 0xFF ? 2 : 4);
    if (!clean) return fallback;
    const n = parseInt(clean, 16);
    return isNaN(n) ? fallback : Math.max(0, Math.min(maxVal, n));
  }

  function updateEngineLabels() {
    const sVal = parseHexClamped(hexEngSpd03, 0xFFFF, 0x0898);
    if (decEngSpd03) decEngSpd03.textContent = `${sVal} (0x${sVal.toString(16).toUpperCase().padStart(4, '0')})`;
    const p4Val = parseHexClamped(hexEngPit04, 0xFFFF, 0x1388);
    if (decEngPit04) decEngPit04.textContent = `${p4Val} (0x${p4Val.toString(16).toUpperCase().padStart(4, '0')})`;
    const p6Val = parseHexClamped(hexEngPit06, 0xFF, 0x64);
    if (decEngPit06) decEngPit06.textContent = `${p6Val} (0x${p6Val.toString(16).toUpperCase().padStart(2, '0')})`;
  }

  function getDirectEngineOpts() {
    return {
      useSpd03: chkEngSpd03 ? chkEngSpd03.checked : false,
      spd03Val: parseHexClamped(hexEngSpd03, 0xFFFF, 0x0898),
      usePit04: chkEngPit04 ? chkEngPit04.checked : false,
      pit04Val: parseHexClamped(hexEngPit04, 0xFFFF, 0x1388),
      usePit06: chkEngPit06 ? chkEngPit06.checked : false,
      pit06Val: parseHexClamped(hexEngPit06, 0xFF, 0x64),
      unlockPit06: chkEngUnlock06 ? chkEngUnlock06.checked : false,
    };
  }

  [chkEngSpd03, hexEngSpd03, chkEngPit04, hexEngPit04, chkEngPit06, hexEngPit06, chkEngUnlock06]
    .filter(Boolean)
    .forEach((el) => {
      el.addEventListener('change', () => {
        if (el.tagName === 'INPUT' && el.type === 'text') {
          el.value = el.value.toUpperCase();
        }
        updateEngineLabels();
        updatePar();
      });
      el.addEventListener('input', () => {
        updateEngineLabels();
        updatePar();
      });
    });

  document.querySelectorAll('#engSpd03Presets button[data-hex]').forEach((b) => {
    b.addEventListener('click', () => {
      if (hexEngSpd03) hexEngSpd03.value = b.dataset.hex.toUpperCase();
      if (chkEngSpd03) chkEngSpd03.checked = true;
      updateEngineLabels();
      updatePar();
    });
  });

  document.querySelectorAll('#engPit04Presets button[data-hex]').forEach((b) => {
    b.addEventListener('click', () => {
      if (hexEngPit04) hexEngPit04.value = b.dataset.hex.toUpperCase();
      if (chkEngPit04) chkEngPit04.checked = true;
      updateEngineLabels();
      updatePar();
    });
  });

  document.querySelectorAll('#engPit06Presets button[data-hex]').forEach((b) => {
    b.addEventListener('click', () => {
      if (hexEngPit06) hexEngPit06.value = b.dataset.hex.toUpperCase();
      if (chkEngPit06) chkEngPit06.checked = true;
      if (chkEngUnlock06 && (parseInt(b.dataset.hex, 16) < 0x28 || parseInt(b.dataset.hex, 16) > 0xC8)) {
        chkEngUnlock06.checked = true;
      }
      updateEngineLabels();
      updatePar();
    });
  });

  updateEngineLabels();
  const vstyleCustomTag = document.getElementById('vstyleCustomTag');
  const vstyleTagPreview = document.getElementById('vstyleTagPreview');
  const btnVstyleAll = document.getElementById('btnVstyleAll');
  const btnVstylePage = document.getElementById('btnVstylePage');
  const btnVstyleIntro = document.getElementById('btnVstyleIntro');
  const btnVstyleForce = document.getElementById('btnVstyleForce');
  const btnVstyleStripAll = document.getElementById('btnVstyleStripAll');

  function getVstyleOptions() {
    const rVal = Math.max(0, Math.min(100, parseInt(numVstyleRing.value, 10) || 100));
    const pVal = Math.max(0, Math.min(100, parseInt(numVstyleRprm.value, 10) || 50));
    const rawSpdVal = Math.max(1, Math.min(9999, parseInt(numVstyleRawSpd ? numVstyleRawSpd.value : '100', 10) || 100));
    const rawPitVal = Math.max(1, Math.min(99999, parseInt(numVstyleRawPit ? numVstyleRawPit.value : '5000', 10) || 5000));
    return {
      speaker: vstyleSpeaker.value,
      speed: vstyleSpeed.value,
      useRawSpd: chkVstyleRawSpd ? chkVstyleRawSpd.checked : false,
      rawSpdVal,
      useRawPit: chkVstyleRawPit ? chkVstyleRawPit.checked : false,
      rawPitVal,
      ring: chkVstyleRing.checked,
      ringVal: rVal,
      rprmVal: pVal,
      echo: chkVstyleEcho.checked,
      fir: chkVstyleFir.checked,
      perky: chkVstylePerky.checked,
      customTag: (vstyleCustomTag.value || '').trim(),
      replaceLeadingTags: chkVstyleReplaceLeading.checked,
      useOriginal: chkVstyleUseOriginal.checked,
    };
  }

  function updateVstylePreview() {
    const opts = getVstyleOptions();
    let tag = '';
    if (opts.speaker) tag += opts.speaker;
    if (opts.speed) tag += opts.speed;
    if (opts.useRawSpd) tag += `<\\Spd=${opts.rawSpdVal}>`;
    if (opts.useRawPit) tag += `<\\Pit=${opts.rawPitVal}>`;
    if (opts.ring) tag += `<\\Ring=${opts.ringVal}><\\RPrm=${opts.rprmVal}>`;
    if (opts.echo) tag += '<\\Echo>';
    if (opts.fir) tag += '<\\Fir>';
    if (opts.perky) tag += '<\\perky>';
    if (opts.customTag) tag += opts.customTag;
    vstyleTagPreview.textContent = tag || '（タグ未選択：先頭タグ除去のみ実行されます）';
  }

  const VSTYLE_QUICK_MAP = {
    space:      { speaker: '<\\Spk_space>', speed: '', ring: false, echo: false, fir: false, perky: false },
    giant:      { speaker: '<\\Spk_giant>', speed: '', ring: false, echo: false, fir: false, perky: false },
    robot:      { speaker: '<\\Spk_male>',  speed: '', ring: true,  ringVal: 100, rprmVal: 50, echo: false, fir: false, perky: false },
    fast_perky: { speaker: '',              speed: '<\\Hsp=3>', ring: false, echo: false, fir: false, perky: true },
    slow_echo:  { speaker: '',              speed: '<\\Hsp=0>', ring: false, echo: true,  fir: false, perky: false },
    sisters:    { speaker: '<\\Spk_sisters>', speed: '', ring: false, echo: false, fir: false, perky: false },
    child:      { speaker: '<\\Spk_chfemale>', speed: '', ring: false, echo: false, fir: false, perky: false },
    meimu:      { speaker: '<\\Spk_meimu>', speed: '', ring: false, echo: false, fir: false, perky: false },
    hyper_high: { speaker: '', speed: '', useRawSpd: true, rawSpdVal: 30, useRawPit: true, rawPitVal: 8500, ring: false, echo: false, fir: false, perky: false },
    slow_bass:  { speaker: '', speed: '', useRawSpd: true, rawSpdVal: 300, useRawPit: true, rawPitVal: 1800, ring: false, echo: false, fir: false, perky: false },
    helium:     { speaker: '', speed: '', useRawSpd: false, useRawPit: true, rawPitVal: 9500, ring: false, echo: false, fir: false, perky: false },
    clear:      { speaker: '', speed: '', useRawSpd: false, rawSpdVal: 100, useRawPit: false, rawPitVal: 5000, ring: false, echo: false, fir: false, perky: false },
  };

  vstyleQuickBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = VSTYLE_QUICK_MAP[btn.dataset.quick];
      if (!q) return;
      vstyleSpeaker.value = q.speaker || '';
      vstyleSpeed.value = q.speed || '';
      if (chkVstyleRawSpd) {
        chkVstyleRawSpd.checked = !!q.useRawSpd;
        const sv = typeof q.rawSpdVal === 'number' ? q.rawSpdVal : 100;
        numVstyleRawSpd.value = String(sv);
        rngVstyleRawSpd.value = String(Math.max(10, Math.min(400, sv)));
      }
      if (chkVstyleRawPit) {
        chkVstyleRawPit.checked = !!q.useRawPit;
        const pv = typeof q.rawPitVal === 'number' ? q.rawPitVal : 5000;
        numVstyleRawPit.value = String(pv);
        rngVstyleRawPit.value = String(Math.max(1000, Math.min(9999, pv)));
      }
      chkVstyleRing.checked = !!q.ring;
      if (typeof q.ringVal === 'number') numVstyleRing.value = String(q.ringVal);
      if (typeof q.rprmVal === 'number') numVstyleRprm.value = String(q.rprmVal);
      chkVstyleEcho.checked = !!q.echo;
      chkVstyleFir.checked = !!q.fir;
      chkVstylePerky.checked = !!q.perky;
      vstyleCustomTag.value = '';
      updateVstylePreview();
    });
  });

  [vstyleSpeaker, vstyleSpeed, chkVstyleRawSpd, numVstyleRawSpd, chkVstyleRawPit, numVstyleRawPit, chkVstyleRing, numVstyleRing, numVstyleRprm, chkVstyleEcho, chkVstyleFir, chkVstylePerky, vstyleCustomTag]
    .filter(Boolean)
    .forEach((el) => {
      el.addEventListener('change', updateVstylePreview);
      el.addEventListener('input', updateVstylePreview);
    });

  if (rngVstyleRawSpd && numVstyleRawSpd && chkVstyleRawSpd) {
    rngVstyleRawSpd.addEventListener('input', () => {
      numVstyleRawSpd.value = rngVstyleRawSpd.value;
      chkVstyleRawSpd.checked = true;
      updateVstylePreview();
    });
    numVstyleRawSpd.addEventListener('input', () => {
      const v = parseInt(numVstyleRawSpd.value, 10);
      if (!isNaN(v)) rngVstyleRawSpd.value = String(Math.max(10, Math.min(400, v)));
      chkVstyleRawSpd.checked = true;
      updateVstylePreview();
    });
    document.querySelectorAll('#vstyleSpdPresets button[data-spd]').forEach((b) => {
      b.addEventListener('click', () => {
        const v = b.dataset.spd;
        numVstyleRawSpd.value = v;
        rngVstyleRawSpd.value = v;
        chkVstyleRawSpd.checked = true;
        updateVstylePreview();
      });
    });
  }

  if (rngVstyleRawPit && numVstyleRawPit && chkVstyleRawPit) {
    rngVstyleRawPit.addEventListener('input', () => {
      numVstyleRawPit.value = rngVstyleRawPit.value;
      chkVstyleRawPit.checked = true;
      updateVstylePreview();
    });
    numVstyleRawPit.addEventListener('input', () => {
      const v = parseInt(numVstyleRawPit.value, 10);
      if (!isNaN(v)) rngVstyleRawPit.value = String(Math.max(1000, Math.min(9999, v)));
      chkVstyleRawPit.checked = true;
      updateVstylePreview();
    });
    document.querySelectorAll('#vstylePitPresets button[data-pit]').forEach((b) => {
      b.addEventListener('click', () => {
        const v = b.dataset.pit;
        numVstyleRawPit.value = v;
        rngVstyleRawPit.value = v;
        chkVstyleRawPit.checked = true;
        updateVstylePreview();
      });
    });
  }

  function applyVstyleToPages(onlySelectedPage, stripOnly) {
    if (!state.parsed || state.parsed.pagePairs.length === 0) return;
    const opts = stripOnly
      ? { replaceLeadingTags: true, useOriginal: chkVstyleUseOriginal.checked }
      : getVstyleOptions();
    opts.onlyPageIdx = onlySelectedPage ? Math.max(0, state.selectedPage) : -1;

    const updated = core.applyVoiceStyleToRecipe(state.parsed, state.edits, opts);
    for (const [idx, val] of updated.entries()) {
      setEdit(idx, val);
    }

    if (state.selectedPage >= 0) selectPage(state.selectedPage);
    renderLists();
    updatePar();

    const scope = onlySelectedPage ? `ページ ${opts.onlyPageIdx + 1}/${state.parsed.pagePairs.length}` : `全 ${updated.size} ページ`;
    statusText.textContent = stripOnly
      ? `${scope}の音声から先頭タグを除去しました`
      : `${scope}の音声に特徴を適用しました！`;
    statusText.className = 'status-text ok';
  }

  btnVstyleAll.addEventListener('click', () => applyVstyleToPages(false, false));
  btnVstylePage.addEventListener('click', () => applyVstyleToPages(true, false));
  btnVstyleStripAll.addEventListener('click', () => applyVstyleToPages(false, true));
  btnVstyleForce.addEventListener('click', () => {
    const opts = getVstyleOptions();
    forceVoiceInput.value = core.applyVoiceStyleToText(forceVoiceInput.value || 'ウメボシハキザムナ。', 120, opts);
    chkForceVoice.checked = true;
    updatePar();
    statusText.textContent = '固定ボイスに音声特徴を適用しました！';
    statusText.className = 'status-text ok';
  });

  if (btnVstyleIntro) {
    btnVstyleIntro.addEventListener('click', () => {
      if (!state.introSlots || state.introSlots.length === 0) return;
      const opts = getVstyleOptions();
      let applied = 0;
      state.introSlots.forEach((slot) => {
        if (slot.kind === 'screen') return;
        const base = (!opts.useOriginal && state.introEdits.has(slot.id))
          ? state.introEdits.get(slot.id)
          : slot.origText;
        const nextVal = core.applyVoiceStyleToText(base, slot.maxLen, opts);
        setIntroEdit(slot.id, nextVal);
        applied++;
      });
      renderIntroSlots();
      updatePar();
      statusText.textContent = `イントロ・共通ボイス（${applied}箇所）に音声特徴を適用しました！`;
      statusText.className = 'status-text ok';
    });
  }

  // ==================== 開始イントロボイス編集 ====================
  const introSlotList = document.getElementById('introSlotList');
  const btnIntroChaosAll = document.getElementById('btnIntroChaosAll');
  const btnIntroResetAll = document.getElementById('btnIntroResetAll');

  function getIntroText(slot) {
    return state.introEdits.has(slot.id) ? state.introEdits.get(slot.id) : slot.origText;
  }

  function setIntroEdit(slotId, value) {
    const slot = state.introSlots.find((s) => s.id === slotId);
    if (!slot) return;
    if (value === slot.origText) {
      state.introEdits.delete(slotId);
    } else {
      state.introEdits.set(slotId, value);
    }
    // 料理名読み上げ (mainEntryIdx=0) の場合はメインエディタ側とも同期
    if (typeof slot.mainEntryIdx === 'number' && state.parsed && state.parsed.entries[slot.mainEntryIdx]) {
      setEdit(slot.mainEntryIdx, value);
    }
  }

  function corruptSingleExtraSlot(slot, level) {
    if (slot.kind === 'screen') {
      return core.corruptScreenText(slot.origText, slot.maxLen, {
        level,
        allowColor: chkChaosColor ? chkChaosColor.checked : true,
        allowSjisGlitch: chkChaosSjis ? chkChaosSjis.checked : true,
        singleLine: false,
      });
    }
    const fn = (selectedVoicePreset && selectedVoicePreset !== 'standard' && core.corruptVoiceWithPreset)
      ? core.corruptVoiceWithPreset
      : core.corruptVoiceText;
    return fn(slot.origText, slot.maxLen, {
      level,
      presetId: selectedVoicePreset,
      allowVoiceTags: chkChaosVoiceTags ? chkChaosVoiceTags.checked : true,
      allowSpeedChaos: chkChaosSpeed ? chkChaosSpeed.checked : true,
      allowExtremeSpdPit: chkChaosExtremeSpdPit ? chkChaosExtremeSpdPit.checked : false,
    });
  }

  function corruptIntroSlots(level, seed) {
    state.introSlots.forEach((slot) => {
      const corrupted = corruptSingleExtraSlot(slot, level);
      setIntroEdit(slot.id, corrupted);
    });
    renderIntroSlots();
  }

  function renderIntroSlots() {
    if (!introSlotList) return;
    introSlotList.innerHTML = '';
    if (!state.introSlots || state.introSlots.length === 0) {
      introSlotList.innerHTML = '<div class="empty-hint">このダンプからはイントロボイスが見つかりませんでした</div>';
      return;
    }

    state.introSlots.forEach((slot) => {
      const card = document.createElement('div');
      card.className = 'chaos-card';

      const curVal = getIntroText(slot);
      const header = document.createElement('div');
      header.className = 'field-header';
      const title = document.createElement('span');
      title.className = 'field-label';
      title.innerHTML = `${escapeHtml(slot.label)} <span class="addr-tag">[${fmtAddr(slot.addr)}]</span>`;
      const meter = document.createElement('span');
      meter.className = 'byte-meter';
      updateByteMeter(meter, curVal, slot.maxLen);
      header.appendChild(title);
      header.appendChild(meter);

      const note = document.createElement('div');
      note.className = 'level-desc';
      note.textContent = slot.note || '';

      const presetBar = document.createElement('div');
      presetBar.className = 'toolbar';

      const isScreen = slot.kind === 'screen';
      const ta = document.createElement('textarea');
      ta.rows = isScreen ? 3 : 2;
      ta.value = curVal;

      if (isScreen) {
        [['[赤]', 'tag-red'], ['[青]', 'tag-blue'], ['[黒]', 'tag-black']].forEach(([tag, cls]) => {
          const b = document.createElement('button');
          b.className = 'sm ' + cls;
          b.textContent = tag;
          b.addEventListener('click', () => insertAtCursor(ta, tag));
          presetBar.appendChild(b);
        });
      } else {
        VOICE_PRESETS.forEach(([label, tag]) => {
          const b = document.createElement('button');
          b.className = 'sm';
          b.textContent = label;
          b.title = tag;
          b.addEventListener('click', () => insertAtCursor(ta, tag));
          presetBar.appendChild(b);
        });
      }

      ta.addEventListener('input', () => {
        setIntroEdit(slot.id, ta.value);
        updateByteMeter(meter, ta.value, slot.maxLen);
        updatePar();
      });

      const actionBar = document.createElement('div');
      actionBar.className = 'toolbar';
      actionBar.style.justifyContent = 'space-between';

      const leftBtns = document.createElement('div');
      leftBtns.className = 'toolbar';

      if (!isScreen) {
        const btnKata = document.createElement('button');
        btnKata.className = 'sm';
        btnKata.textContent = 'カタカナ変換（漢字対応）';
        btnKata.addEventListener('click', () => runKatakanaConvert(ta.value, ta, btnKata));
        leftBtns.appendChild(btnKata);
      }

      const btnChaosOne = document.createElement('button');
      btnChaosOne.className = 'sm danger';
      btnChaosOne.textContent = isScreen ? 'この解説文を崩す' : 'このボイスを崩す';
      btnChaosOne.addEventListener('click', () => {
        const lv = parseInt(chaosLevelRange.value, 10) || 3;
        ta.value = corruptSingleExtraSlot(slot, lv);
        ta.dispatchEvent(new Event('input'));
      });

      leftBtns.appendChild(btnChaosOne);

      const btnResetOne = document.createElement('button');
      btnResetOne.className = 'sm';
      btnResetOne.textContent = '元に戻す';
      btnResetOne.addEventListener('click', () => {
        state.introEdits.delete(slot.id);
        if (typeof slot.mainEntryIdx === 'number') state.edits.delete(slot.mainEntryIdx);
        ta.value = slot.origText;
        updateByteMeter(meter, slot.origText, slot.maxLen);
        updatePar();
      });

      actionBar.appendChild(leftBtns);
      actionBar.appendChild(btnResetOne);

      card.appendChild(header);
      card.appendChild(note);
      card.appendChild(presetBar);
      card.appendChild(ta);
      card.appendChild(actionBar);
      introSlotList.appendChild(card);
    });
  }

  if (btnIntroChaosAll) {
    btnIntroChaosAll.addEventListener('click', () => {
      if (!state.introSlots || state.introSlots.length === 0) return;
      const lv = parseInt(chaosLevelRange.value, 10) || 3;
      corruptIntroSlots(lv, resolveSeed());
      updatePar();
      statusText.textContent = `開始イントロボイス（${state.introSlots.length}箇所）を ${CHAOS_LEVEL_META[lv].badge} で崩壊させました！`;
      statusText.className = 'status-text ok';
    });
  }

  if (btnIntroResetAll) {
    btnIntroResetAll.addEventListener('click', () => {
      state.introSlots.forEach((slot) => {
        state.introEdits.delete(slot.id);
        if (typeof slot.mainEntryIdx === 'number') state.edits.delete(slot.mainEntryIdx);
      });
      renderIntroSlots();
      updatePar();
      statusText.textContent = '開始イントロボイスを元に戻しました';
      statusText.className = 'status-text';
    });
  }

  updateVstylePreview();
  setChaosLevel(3);

  // ==================== 用語解説（検索＆編集） ====================
  const glossarySearchInput = document.getElementById('glossarySearchInput');
  const btnGlossaryClearSearch = document.getElementById('btnGlossaryClearSearch');
  const glossaryCountText = document.getElementById('glossaryCountText');
  const glossaryQuickChips = document.querySelectorAll('#glossaryQuickChips .glossary-chip');
  const glossaryList = document.getElementById('glossaryList');

  const glossaryScreenAddr = document.getElementById('glossaryScreenAddr');
  const glossaryScreenBytes = document.getElementById('glossaryScreenBytes');
  const glossaryScreenInput = document.getElementById('glossaryScreenInput');
  const glossaryScreenPreview = document.getElementById('glossaryScreenPreview');
  const btnGlossaryChaosScreen = document.getElementById('btnGlossaryChaosScreen');

  const glossaryVoiceAddr = document.getElementById('glossaryVoiceAddr');
  const glossaryVoiceBytes = document.getElementById('glossaryVoiceBytes');
  const glossaryVoicePresets = document.getElementById('glossaryVoicePresets');
  const glossaryVoiceInput = document.getElementById('glossaryVoiceInput');
  const btnGlossaryCopyToVoice = document.getElementById('btnGlossaryCopyToVoice');
  const btnGlossaryConvertVoice = document.getElementById('btnGlossaryConvertVoice');
  const btnGlossaryChaosVoice = document.getElementById('btnGlossaryChaosVoice');
  const btnGlossaryResetOne = document.getElementById('btnGlossaryResetOne');

  let glossaryFilterMode = ''; // '' | '__EDITED__'

  // 漢字検索でもボイス側カタカナ用語に一発ヒットするエイリアス辞書
  const GLOSSARY_ALIASES = {
    '中火': 'チュービ',
    '強火': 'ツヨビ',
    '弱火': 'ヨワビ',
    '細切り': 'ホソギリ',
    '千切り': 'センギリ',
    'みじん切り': 'ミジンギリ',
    '乱切り': 'ランギリ',
    '半月切り': 'ハンゲツギリ',
    'いちょう切り': 'イチョウギリ',
    '輪切り': 'ワギリ',
    '斜め切り': 'ナナメギリ',
    '薄切り': 'ウスギリ',
    '角切り': 'カクギリ',
    '拍子木切り': 'ヒョーシギギリ',
    'ささがき': 'ササガキ',
    '面取り': 'メントリ',
    '下ゆで': 'シタユデ',
    '湯通し': 'ユドーシ',
    '湯むき': 'ユムキ',
    '水切り': 'ミズキリ',
    '塩もみ': 'シオモミ',
    '落としぶた': 'オトシブタ',
    'ひと煮立ち': 'ヒトニタチ',
    '予熱': 'ヨネツ',
    '解凍': 'カイトー',
    '灰汁': 'アク',
    '出汁': 'ダシ',
    '天盛り': 'テンモリ',
    '霜降り': 'シモフリ',
    '下味': 'シタアジ',
    'とろみ': 'トロミ',
  };

  if (glossaryVoicePresets && glossaryVoiceInput) {
    VOICE_PRESETS.forEach(([label, tag]) => {
      const btn = document.createElement('button');
      btn.className = 'sm';
      btn.textContent = label;
      btn.title = tag;
      btn.addEventListener('click', () => insertAtCursor(glossaryVoiceInput, tag));
      glossaryVoicePresets.appendChild(btn);
    });
  }

  function getGlossaryScreenText(pair) {
    const key = `scr:${pair.idx}`;
    return state.glossaryEdits.has(key) ? state.glossaryEdits.get(key) : (pair.screen ? pair.screen.origText : '');
  }

  function getGlossaryVoiceText(pair) {
    const key = `voi:${pair.idx}`;
    return state.glossaryEdits.has(key) ? state.glossaryEdits.get(key) : (pair.voice ? pair.voice.origText : '');
  }

  function setGlossaryEdit(kind, pair, value) {
    const target = kind === 'scr' ? pair.screen : pair.voice;
    if (!target) return;
    const key = `${kind}:${pair.idx}`;
    if (value === target.origText) {
      state.glossaryEdits.delete(key);
    } else {
      state.glossaryEdits.set(key, value);
    }
    // 「イントロ・共通」タブの同じアドレス（例：中火解説）があれば重複しないようクリアして同期
    if (state.introSlots && state.introSlots.length > 0) {
      for (const slot of state.introSlots) {
        if (slot.addr === target.addr) {
          state.introEdits.delete(slot.id);
        }
      }
    }
  }

  function toKataSimple(s) {
    let out = '';
    for (const ch of s) {
      const c = ch.charCodeAt(0);
      out += (c >= 0x3041 && c <= 0x3096) ? String.fromCharCode(c + 0x60) : ch;
    }
    return out;
  }

  function matchesGlossaryPair(pair, rawQuery) {
    const edited = state.glossaryEdits.has(`scr:${pair.idx}`) || state.glossaryEdits.has(`voi:${pair.idx}`);
    if (glossaryFilterMode === '__EDITED__' && !edited) return false;

    const q = (rawQuery || '').trim();
    if (!q) return true;

    // #82 や 82 でのインデックス検索
    const numMatch = q.match(/^#?(d+)$/);
    if (numMatch && pair.idx === parseInt(numMatch[1], 10)) return true;

    const qLower = q.toLowerCase();
    const qKata = toKataSimple(q).replace(/ー/g, '');
    const aliasKata = GLOSSARY_ALIASES[q] ? GLOSSARY_ALIASES[q].replace(/ー/g, '') : '';

    const scrNow = getGlossaryScreenText(pair);
    const voiNow = getGlossaryVoiceText(pair);
    const titleNorm = (pair.title || '').replace(/ー/g, '');
    const voiceNorm = (pair.searchVoiceNorm || '').replace(/ー/g, '');

    if (scrNow.toLowerCase().includes(qLower)) return true;
    if (voiNow.toLowerCase().includes(qLower)) return true;
    if (titleNorm.includes(qKata) || voiceNorm.includes(qKata)) return true;
    if (aliasKata && (titleNorm.includes(aliasKata) || voiceNorm.includes(aliasKata))) return true;
    return false;
  }

  function renderGlossaryList() {
    if (!glossaryList) return;
    glossaryList.innerHTML = '';
    if (!state.glossaryPairs || state.glossaryPairs.length === 0) {
      glossaryList.innerHTML = '<div class="empty-hint">このダンプからは用語解説ブロックが見つかりませんでした</div>';
      if (glossaryCountText) glossaryCountText.textContent = '0 件';
      return;
    }

    const q = glossarySearchInput ? glossarySearchInput.value : '';
    const filtered = state.glossaryPairs.filter((p) => matchesGlossaryPair(p, q));
    if (glossaryCountText) {
      glossaryCountText.textContent = `${filtered.length} / ${state.glossaryPairs.length} 件`;
    }

    if (filtered.length === 0) {
      glossaryList.innerHTML = '<div class="empty-hint">一致する用語解説がありません</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    filtered.forEach((pair) => {
      const edited = state.glossaryEdits.has(`scr:${pair.idx}`) || state.glossaryEdits.has(`voi:${pair.idx}`);
      const preview = stripTagsForPreview(getGlossaryScreenText(pair)) || '(空)';
      const btn = document.createElement('button');
      btn.className = 'list-item' + (state.selectedGlossaryIdx === pair.idx ? ' selected' : '');
      btn.innerHTML = `<span class="preview-text">${edited ? '<span class="edited-dot">★</span>' : ''}#${pair.idx} [${escapeHtml(pair.title)}] ${escapeHtml(preview)}</span>`;
      btn.addEventListener('click', () => selectGlossaryPair(pair.idx));
      frag.appendChild(btn);
    });
    glossaryList.appendChild(frag);
  }

  function selectGlossaryPair(gIdx) {
    const pair = state.glossaryPairs.find((p) => p.idx === gIdx);
    if (!pair) return;
    state.selectedGlossaryIdx = gIdx;

    if (pair.screen && pair.screen.maxLen > 0) {
      const sTxt = getGlossaryScreenText(pair);
      glossaryScreenAddr.textContent = `[#${pair.idx} / ${fmtAddr(pair.screen.addr)}]`;
      glossaryScreenInput.disabled = false;
      glossaryScreenInput.value = sTxt;
      btnGlossaryChaosScreen.disabled = false;
      updateByteMeter(glossaryScreenBytes, sTxt, pair.screen.maxLen);
      renderDsPreview(sTxt, glossaryScreenPreview);
    } else {
      glossaryScreenAddr.textContent = '';
      glossaryScreenInput.disabled = true;
      glossaryScreenInput.value = '';
      btnGlossaryChaosScreen.disabled = true;
      glossaryScreenBytes.textContent = '0 / 0 B';
      glossaryScreenPreview.innerHTML = '';
    }

    if (pair.voice && pair.voice.maxLen > 0) {
      const vTxt = getGlossaryVoiceText(pair);
      glossaryVoiceAddr.textContent = `[#${pair.idx} / ${fmtAddr(pair.voice.addr)}]`;
      glossaryVoiceInput.disabled = false;
      glossaryVoiceInput.value = vTxt;
      btnGlossaryCopyToVoice.disabled = false;
      btnGlossaryConvertVoice.disabled = false;
      btnGlossaryChaosVoice.disabled = false;
      updateByteMeter(glossaryVoiceBytes, vTxt, pair.voice.maxLen);
    } else {
      glossaryVoiceAddr.textContent = '';
      glossaryVoiceInput.disabled = true;
      glossaryVoiceInput.value = '';
      btnGlossaryCopyToVoice.disabled = true;
      btnGlossaryConvertVoice.disabled = true;
      btnGlossaryChaosVoice.disabled = true;
      glossaryVoiceBytes.textContent = '0 / 0 B';
    }

    btnGlossaryResetOne.disabled = false;
    renderGlossaryList();
  }

  function initGlossaryTab() {
    const hasGlossary = state.glossaryPairs && state.glossaryPairs.length > 0;
    if (glossarySearchInput) {
      glossarySearchInput.disabled = !hasGlossary;
      glossarySearchInput.value = '';
    }
    if (btnGlossaryClearSearch) btnGlossaryClearSearch.disabled = !hasGlossary;
    glossaryFilterMode = '';
    glossaryQuickChips.forEach((c) => c.classList.toggle('active', c.dataset.q === ''));
    renderGlossaryList();
    if (hasGlossary) {
      // 初期選択は馴染みのある「中火」(#82) があればそこ、なければ先頭
      const chubi = state.glossaryPairs.find((p) => p.title === 'チュービ');
      selectGlossaryPair(chubi ? chubi.idx : state.glossaryPairs[0].idx);
    } else {
      glossaryScreenInput.disabled = true;
      glossaryVoiceInput.disabled = true;
      btnGlossaryResetOne.disabled = true;
    }
  }

  if (glossarySearchInput) {
    glossarySearchInput.addEventListener('input', () => {
      glossaryFilterMode = '';
      glossaryQuickChips.forEach((c) => c.classList.toggle('active', c.dataset.q === glossarySearchInput.value.trim()));
      renderGlossaryList();
    });
  }

  if (btnGlossaryClearSearch) {
    btnGlossaryClearSearch.addEventListener('click', () => {
      glossarySearchInput.value = '';
      glossaryFilterMode = '';
      glossaryQuickChips.forEach((c) => c.classList.toggle('active', c.dataset.q === ''));
      renderGlossaryList();
    });
  }

  glossaryQuickChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      if (!state.glossaryPairs || state.glossaryPairs.length === 0) return;
      const q = chip.dataset.q || '';
      if (q === '__EDITED__') {
        glossaryFilterMode = '__EDITED__';
        glossarySearchInput.value = '';
      } else {
        glossaryFilterMode = '';
        glossarySearchInput.value = q;
      }
      glossaryQuickChips.forEach((c) => c.classList.toggle('active', c === chip));
      renderGlossaryList();
      // ヒットした先頭を自動選択
      const firstHit = state.glossaryPairs.find((p) => matchesGlossaryPair(p, glossarySearchInput.value));
      if (firstHit) selectGlossaryPair(firstHit.idx);
    });
  });

  if (glossaryScreenInput) {
    glossaryScreenInput.addEventListener('input', () => {
      const pair = state.glossaryPairs.find((p) => p.idx === state.selectedGlossaryIdx);
      if (!pair || !pair.screen) return;
      setGlossaryEdit('scr', pair, glossaryScreenInput.value);
      updateByteMeter(glossaryScreenBytes, glossaryScreenInput.value, pair.screen.maxLen);
      renderDsPreview(glossaryScreenInput.value, glossaryScreenPreview);
      renderGlossaryList();
      updatePar();
    });
  }

  if (glossaryVoiceInput) {
    glossaryVoiceInput.addEventListener('input', () => {
      const pair = state.glossaryPairs.find((p) => p.idx === state.selectedGlossaryIdx);
      if (!pair || !pair.voice) return;
      setGlossaryEdit('voi', pair, glossaryVoiceInput.value);
      updateByteMeter(glossaryVoiceBytes, glossaryVoiceInput.value, pair.voice.maxLen);
      renderGlossaryList();
      updatePar();
    });
  }

  if (btnGlossaryCopyToVoice) {
    btnGlossaryCopyToVoice.addEventListener('click', () => {
      runKatakanaConvert(glossaryScreenInput.value, glossaryVoiceInput, btnGlossaryCopyToVoice);
    });
  }

  if (btnGlossaryConvertVoice) {
    btnGlossaryConvertVoice.addEventListener('click', () => {
      runKatakanaConvert(glossaryVoiceInput.value, glossaryVoiceInput, btnGlossaryConvertVoice);
    });
  }

  if (btnGlossaryChaosScreen) {
    btnGlossaryChaosScreen.addEventListener('click', () => {
      const pair = state.glossaryPairs.find((p) => p.idx === state.selectedGlossaryIdx);
      if (!pair || !pair.screen) return;
      const lv = parseInt(chaosLevelRange.value, 10) || 3;
      glossaryScreenInput.value = core.corruptScreenText(pair.screen.origText, pair.screen.maxLen, {
        level: lv,
        allowColor: chkChaosColor ? chkChaosColor.checked : true,
        allowSjisGlitch: chkChaosSjis ? chkChaosSjis.checked : true,
        singleLine: false,
      });
      glossaryScreenInput.dispatchEvent(new Event('input'));
    });
  }

  if (btnGlossaryChaosVoice) {
    btnGlossaryChaosVoice.addEventListener('click', () => {
      const pair = state.glossaryPairs.find((p) => p.idx === state.selectedGlossaryIdx);
      if (!pair || !pair.voice) return;
      const lv = parseInt(chaosLevelRange.value, 10) || 3;
      const fn = (selectedVoicePreset && selectedVoicePreset !== 'standard' && core.corruptVoiceWithPreset)
        ? core.corruptVoiceWithPreset
        : core.corruptVoiceText;
      glossaryVoiceInput.value = fn(pair.voice.origText, pair.voice.maxLen, {
        level: lv,
        presetId: selectedVoicePreset,
        allowVoiceTags: chkChaosVoiceTags ? chkChaosVoiceTags.checked : true,
        allowSpeedChaos: chkChaosSpeed ? chkChaosSpeed.checked : true,
      allowExtremeSpdPit: chkChaosExtremeSpdPit ? chkChaosExtremeSpdPit.checked : false,
      });
      glossaryVoiceInput.dispatchEvent(new Event('input'));
    });
  }

  if (btnGlossaryResetOne) {
    btnGlossaryResetOne.addEventListener('click', () => {
      const pair = state.glossaryPairs.find((p) => p.idx === state.selectedGlossaryIdx);
      if (!pair) return;
      state.glossaryEdits.delete(`scr:${pair.idx}`);
      state.glossaryEdits.delete(`voi:${pair.idx}`);
      selectGlossaryPair(pair.idx);
      updatePar();
    });
  }

  // ページ表示時に漢字辞書をバックグラウンドで事前読み込み
  if (core.preloadTokenizer) { setTimeout(() => core.preloadTokenizer(), 300); }
})();