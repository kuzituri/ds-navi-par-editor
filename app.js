(function () {
  'use strict';

  const core = window.DsNaviCore;

  const state = {
    fileName: '',
    origBytes: null,
    blocks: [],
    parsed: null,
    edits: new Map(),
    selectedPage: -1,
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

  function renderDsPreview(text) {
    pageScreenPreview.innerHTML = '';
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
        pageScreenPreview.appendChild(span);
        continue;
      }
      const span = document.createElement('span');
      span.className = colorClass;
      span.textContent = part;
      pageScreenPreview.appendChild(span);
    }
  }

  function stripTagsForPreview(text) {
    return text.replace(/\[赤\]|\[青\]|\[黒\]|\[HEX:[0-9A-Fa-f]+\]/g, '').replace(/\r\n|\r|\n/g, ' ').trim();
  }

  function updatePar() {
    const res = core.generatePar(
      state.origBytes,
      state.parsed ? state.parsed.entries : null,
      state.edits,
      { enabled: chkForceVoice.checked, text: forceVoiceInput.value }
    );
    parOutput.value = res.code;
    if (res.warnings.length > 0) {
      statusText.textContent = `警告 (${res.lineCount}行): ${res.warnings[0]}`;
      statusText.className = 'status-text warn';
    } else if (res.lineCount > 0) {
      statusText.textContent = `生成完了: ${res.lineCount} 行（変更 ${state.edits.size} 件${chkForceVoice.checked ? ' + 固定ボイス' : ''}）`;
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

  btnCopyPar.addEventListener('click', async () => {
    if (!parOutput.value) {
      statusText.textContent = 'コピーするPARコードがありません';
      return;
    }
    try {
      await navigator.clipboard.writeText(parOutput.value);
      statusText.textContent = 'クリップボードにコピーしました！';
      statusText.className = 'status-text ok';
    } catch {
      parOutput.select();
      document.execCommand('copy');
      statusText.textContent = 'クリップボードにコピーしました！';
      statusText.className = 'status-text ok';
    }
  });

  btnResetAll.addEventListener('click', () => {
    state.edits.clear();
    chkForceVoice.checked = false;
    if (state.parsed) {
      if (state.selectedPage >= 0) selectPage(state.selectedPage);
      if (state.selectedHeadIdx >= 0) selectHead(state.selectedHeadIdx);
      if (state.selectedAllIdx >= 0) selectAllEntry(state.selectedAllIdx);
      renderLists();
    }
    updatePar();
  });
  // ページ表示時に漢字辞書をバックグラウンドで事前読み込み
  if (core.preloadTokenizer) { setTimeout(() => core.preloadTokenizer(), 300); }
})();