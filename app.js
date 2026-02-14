const MAX_PAIRS = 5;
const DICT_KEYS = ['kobuta', 'general', 'item', 'roma', 'english'];

const PAIR_CLASS = ['pair1', 'pair2', 'pair3', 'pair4', 'pair5'];

const state = {
  pairs: [{ la: '', lb: '' }],
  ready: false,
  dictionaries: {},
};

const pairsEl = document.getElementById('pairs');
const addPairBtn = document.getElementById('addPair');
const pairCountLabel = document.getElementById('pairCountLabel');
const statusEl = document.getElementById('status');
const summaryEl = document.getElementById('summary');
const resultsEl = document.getElementById('results');
const searchBtn = document.getElementById('searchButton');

function normalizeWord(s) {
  return s.normalize('NFKC').trim().toLowerCase();
}

function splitChars(s) {
  return Array.from(s);
}

function parseDictionary(text) {
  const words = [];
  const seen = new Set();

  for (const raw of text.split(/\r?\n/)) {
    const w = normalizeWord(raw);
    if (!w || seen.has(w)) {
      continue;
    }
    seen.add(w);
    words.push(w);
  }

  return {
    words,
    wordSet: seen,
  };
}

function loadAllDictionariesFromEmbedded() {
  if (typeof EMBEDDED_DICT_TEXT !== 'object' || EMBEDDED_DICT_TEXT === null) {
    throw new Error('内蔵辞書データが見つかりません。dict-data.js を同じフォルダに置いてください。');
  }

  for (const key of DICT_KEYS) {
    const text = EMBEDDED_DICT_TEXT[key];
    if (typeof text !== 'string') {
      throw new Error(`内蔵辞書データ ${key} が壊れています。`);
    }
    state.dictionaries[key] = parseDictionary(text);
  }
}

function buildPairs() {
  pairsEl.innerHTML = '';
  for (let i = 0; i < state.pairs.length; i += 1) {
    const pairNo = i + 1;
    const pair = state.pairs[i];
    const row = document.createElement('div');
    row.className = `pair pair${pairNo}-bg`;
    row.innerHTML = `
      <div class="pair-head">
        <strong>検索窓 ${pairNo}</strong>
        ${state.pairs.length > 1 ? `<button type="button" class="remove-pair" data-remove-index="${i}" title="この検索窓を削除">×</button>` : ''}
      </div>
      <div class="pair-grid">
        <label for="la${pairNo}">La${pairNo}</label>
        <input id="la${pairNo}" type="text" placeholder="La${pairNo} を入力" value="${escapeHtml(pair.la || '')}" />
        <label for="lb${pairNo}">Lb${pairNo}</label>
        <input id="lb${pairNo}" type="text" placeholder="Lb${pairNo} を入力" value="${escapeHtml(pair.lb || '')}" />
      </div>
    `;
    pairsEl.appendChild(row);
  }

  pairCountLabel.textContent = `${state.pairs.length} / ${MAX_PAIRS}`;
  addPairBtn.disabled = state.pairs.length >= MAX_PAIRS;
}

function syncPairsFromDom() {
  for (let i = 0; i < state.pairs.length; i += 1) {
    const pairNo = i + 1;
    const laEl = document.getElementById(`la${pairNo}`);
    const lbEl = document.getElementById(`lb${pairNo}`);
    state.pairs[i] = {
      la: laEl ? laEl.value : '',
      lb: lbEl ? lbEl.value : '',
    };
  }
}

function selectedDictIds(sideName) {
  return Array.from(document.querySelectorAll(`input[name="${sideName}"]:checked`)).map((el) => el.value);
}

function mergeWordList(dictIds) {
  const out = [];
  const seen = new Set();

  for (const id of dictIds) {
    const dict = state.dictionaries[id];
    if (!dict) {
      continue;
    }
    for (const w of dict.words) {
      if (seen.has(w)) {
        continue;
      }
      seen.add(w);
      out.push(w);
    }
  }

  return out;
}

function mergeWordSet(dictIds) {
  const out = new Set();

  for (const id of dictIds) {
    const dict = state.dictionaries[id];
    if (!dict) {
      continue;
    }
    for (const w of dict.wordSet) {
      out.add(w);
    }
  }

  return out;
}

function collectPairs() {
  syncPairsFromDom();
  const pairs = [];

  for (let i = 0; i < state.pairs.length; i += 1) {
    const pairNo = i + 1;
    const laRaw = state.pairs[i].la;
    const lbRaw = state.pairs[i].lb;
    const la = normalizeWord(laRaw);
    const lb = normalizeWord(lbRaw);

    if (!la && !lb) {
      continue;
    }

    if (!la || !lb) {
      throw new Error(`La${pairNo} と Lb${pairNo} は両方入力してください。`);
    }

    const laChars = splitChars(la);
    const lbChars = splitChars(lb);

    if (laChars.length !== lbChars.length) {
      throw new Error(`La${pairNo} と Lb${pairNo} の文字数を同じにしてください。`);
    }

    if (laChars.length === 0) {
      throw new Error(`La${pairNo} と Lb${pairNo} が空です。`);
    }

    pairs.push({
      pairIndex: pairNo,
      laChars,
      lbChars,
    });
  }

  if (pairs.length === 0) {
    throw new Error('少なくとも1つの La/Lb ペアを入力してください。');
  }

  return pairs;
}

function makeSlots(pairs) {
  const slots = [];
  for (const pair of pairs) {
    for (let i = 0; i < pair.laChars.length; i += 1) {
      slots.push({
        pairIndex: pair.pairIndex,
        la: pair.laChars[i],
        lb: pair.lbChars[i],
        used: false,
      });
    }
  }
  return slots;
}

function buildLaCount(slots) {
  const map = new Map();
  for (const s of slots) {
    map.set(s.la, (map.get(s.la) || 0) + 1);
  }
  return map;
}

function canBuildByCount(chars, countMap) {
  const need = new Map();
  for (const ch of chars) {
    need.set(ch, (need.get(ch) || 0) + 1);
  }
  for (const [ch, n] of need) {
    if ((countMap.get(ch) || 0) < n) {
      return false;
    }
  }
  return true;
}

function findMatchesForWord(aWord, slots, slotsByChar, pairCount, bSet, perWordCap) {
  const chars = splitChars(aWord);
  const usedPairs = new Map();
  const seq = [];
  const results = [];
  const seen = new Set();

  function backtrack(pos) {
    if (results.length >= perWordCap) {
      return;
    }

    if (pos === chars.length) {
      if (usedPairs.size !== pairCount) {
        return;
      }
      const bWord = seq.map((idx) => slots[idx].lb).join('');
      if (!bSet.has(bWord)) {
        return;
      }
      const pairSeq = seq.map((idx) => slots[idx].pairIndex);
      const key = `${bWord}|${pairSeq.join(',')}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      results.push({ aWord, bWord, pairSeq });
      return;
    }

    const ch = chars[pos];
    const candidates = slotsByChar.get(ch);
    if (!candidates) {
      return;
    }

    for (const idx of candidates) {
      const slot = slots[idx];
      if (slot.used) {
        continue;
      }

      slot.used = true;
      seq.push(idx);
      usedPairs.set(slot.pairIndex, (usedPairs.get(slot.pairIndex) || 0) + 1);

      backtrack(pos + 1);

      const cnt = usedPairs.get(slot.pairIndex) - 1;
      if (cnt === 0) {
        usedPairs.delete(slot.pairIndex);
      } else {
        usedPairs.set(slot.pairIndex, cnt);
      }
      seq.pop();
      slot.used = false;

      if (results.length >= perWordCap) {
        return;
      }
    }
  }

  backtrack(0);
  return results;
}

function colorizedWord(word, pairSeq) {
  const chars = splitChars(word);
  return chars
    .map((ch, i) => `<span class="${PAIR_CLASS[(pairSeq[i] || 1) - 1]}">${escapeHtml(ch)}</span>`)
    .join('');
}

function escapeHtml(s) {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderResults(results, truncated, sortOrder) {
  if (sortOrder === 'asc') {
    results.sort((a, b) => a.aWord.length - b.aWord.length || a.aWord.localeCompare(b.aWord, 'ja'));
  } else {
    results.sort((a, b) => b.aWord.length - a.aWord.length || a.aWord.localeCompare(b.aWord, 'ja'));
  }

  const summaryParts = [`${results.length} 件ヒット`];
  if (truncated) {
    summaryParts.push('最大表示件数に達したため途中で打ち切りました');
  }
  summaryEl.innerHTML = summaryParts.join(' / ');

  if (results.length === 0) {
    resultsEl.innerHTML = '<div>ヒットなし</div>';
    return;
  }

  resultsEl.innerHTML = results
    .map((r) => {
      return `
        <div class="result-item">
          <span>${colorizedWord(r.aWord, r.pairSeq)}</span>
          <span class="arrow">→</span>
          <span>${colorizedWord(r.bWord, r.pairSeq)}</span>
        </div>
      `;
    })
    .join('');
}

async function runSearch() {
  if (!state.ready) {
    return;
  }

  searchBtn.disabled = true;
  summaryEl.textContent = '';
  resultsEl.textContent = '';

  try {
    const pairs = collectPairs();
    const dictLa = selectedDictIds('dictLa');
    const dictLb = selectedDictIds('dictLb');

    if (dictLa.length === 0 || dictLb.length === 0) {
      throw new Error('La と Lb の辞書を1つ以上選択してください。');
    }

    const maxResultsRaw = Number(document.getElementById('maxResults').value);
    const maxResults = Number.isFinite(maxResultsRaw)
      ? Math.max(1, Math.min(20000, Math.floor(maxResultsRaw)))
      : 5000;

    const sortOrder = document.getElementById('sortOrder').value;

    statusEl.textContent = '検索中...';

    const slots = makeSlots(pairs);
    const slotsByChar = new Map();
    for (let i = 0; i < slots.length; i += 1) {
      const ch = slots[i].la;
      if (!slotsByChar.has(ch)) {
        slotsByChar.set(ch, []);
      }
      slotsByChar.get(ch).push(i);
    }

    const laCount = buildLaCount(slots);
    const minLen = pairs.length;
    const maxLen = slots.length;

    const laWords = mergeWordList(dictLa);
    const lbSet = mergeWordSet(dictLb);

    const results = [];
    const resultSeen = new Set();
    let truncated = false;

    for (const aWord of laWords) {
      const chars = splitChars(aWord);
      if (chars.length < minLen || chars.length > maxLen) {
        continue;
      }
      if (!canBuildByCount(chars, laCount)) {
        continue;
      }

      const matches = findMatchesForWord(aWord, slots, slotsByChar, pairs.length, lbSet, 120);
      for (const m of matches) {
        const key = `${m.aWord}|${m.bWord}|${m.pairSeq.join(',')}`;
        if (resultSeen.has(key)) {
          continue;
        }
        resultSeen.add(key);
        results.push(m);
        if (results.length >= maxResults) {
          truncated = true;
          break;
        }
      }

      if (truncated) {
        break;
      }
    }

    renderResults(results, truncated, sortOrder);
    statusEl.textContent = '検索完了';
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    statusEl.innerHTML = `<span class="note">${escapeHtml(msg)}</span>`;
    summaryEl.textContent = '';
    resultsEl.textContent = '';
  } finally {
    searchBtn.disabled = false;
  }
}

function init() {
  buildPairs();

  addPairBtn.addEventListener('click', () => {
    syncPairsFromDom();
    if (state.pairs.length < MAX_PAIRS) {
      state.pairs.push({ la: '', lb: '' });
      buildPairs();
    }
  });

  pairsEl.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const idxRaw = target.getAttribute('data-remove-index');
    if (idxRaw == null) {
      return;
    }
    const idx = Number(idxRaw);
    if (!Number.isInteger(idx)) {
      return;
    }

    syncPairsFromDom();
    if (state.pairs.length > 1 && idx >= 0 && idx < state.pairs.length) {
      state.pairs.splice(idx, 1);
      buildPairs();
    }
  });

  searchBtn.addEventListener('click', runSearch);

  try {
    loadAllDictionariesFromEmbedded();
    state.ready = true;
    statusEl.textContent = '辞書読み込み完了';
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    statusEl.innerHTML = `<span class="note">辞書の読み込みに失敗しました。\n${escapeHtml(msg)}</span>`;
  }
}

init();
