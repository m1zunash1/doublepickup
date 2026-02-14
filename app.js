const MAX_PAIRS = 5;
const DICT_KEYS = ['kobuta', 'general', 'item', 'roma', 'english'];

const PAIR_CLASS = ['pair1', 'pair2', 'pair3', 'pair4', 'pair5'];

const state = {
  pairs: [{ la: '', lb: '', maxPick: '' }],
  ready: false,
  dictionaries: {},
  lastResults: [],
  searchToken: 0,
  cache: {
    wordList: new Map(),
    wordSet: new Map(),
    anagramIndex: new Map(),
  },
};

const pairsEl = document.getElementById('pairs');
const addPairBtn = document.getElementById('addPair');
const pairCountLabel = document.getElementById('pairCountLabel');
const summaryEl = document.getElementById('summary');
const resultsEl = document.getElementById('results');
const searchBtn = document.getElementById('searchButton');
const downloadCsvBtn = document.getElementById('downloadCsv');
const searchProgressEl = document.getElementById('searchProgress');
const progressTextEl = document.getElementById('progressText');
const progressFillEl = document.getElementById('progressFill');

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
        <label for="la${pairNo}">文字列１</label>
        <input id="la${pairNo}" type="text" placeholder="文字列１を入力" value="${escapeHtml(pair.la || '')}" />
        <label for="lb${pairNo}">文字列２</label>
        <input id="lb${pairNo}" type="text" placeholder="文字列２を入力" value="${escapeHtml(pair.lb || '')}" />
        <label for="max${pairNo}">最大</label>
        <input id="max${pairNo}" type="number" min="1" value="${escapeHtml(pair.maxPick || '')}" />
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
      maxPick: document.getElementById(`max${pairNo}`)?.value || '',
    };
  }
}

function selectedDictIds(sideName) {
  return Array.from(document.querySelectorAll(`input[name="${sideName}"]:checked`)).map((el) => el.value);
}

function makeCacheKey(dictIds) {
  return [...new Set(dictIds)].sort().join('|');
}

function mergeWordList(dictIds) {
  const key = makeCacheKey(dictIds);
  const cached = state.cache.wordList.get(key);
  if (cached) {
    return cached;
  }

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

  state.cache.wordList.set(key, out);
  return out;
}

function mergeWordSet(dictIds) {
  const key = makeCacheKey(dictIds);
  const cached = state.cache.wordSet.get(key);
  if (cached) {
    return cached;
  }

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

  state.cache.wordSet.set(key, out);
  return out;
}

function makeSignature(chars) {
  return [...chars].sort().join('\u0001');
}

function buildAnagramIndex(dictIds) {
  const key = makeCacheKey(dictIds);
  const cached = state.cache.anagramIndex.get(key);
  if (cached) {
    return cached;
  }

  const words = mergeWordList(dictIds);
  const index = new Map();
  for (const w of words) {
    const sig = makeSignature(splitChars(w));
    if (!index.has(sig)) {
      index.set(sig, []);
    }
    index.get(sig).push(w);
  }
  state.cache.anagramIndex.set(key, index);
  return index;
}

function assignPairSequenceForWord(word, charsWithPair) {
  const buckets = new Map();
  for (const item of charsWithPair) {
    if (!buckets.has(item.ch)) {
      buckets.set(item.ch, []);
    }
    buckets.get(item.ch).push(item.pairIndex);
  }

  const seq = [];
  for (const ch of splitChars(word)) {
    const bucket = buckets.get(ch);
    if (!bucket || bucket.length === 0) {
      return null;
    }
    seq.push(bucket.pop());
  }
  return seq;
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
      throw new Error(`検索窓 ${pairNo} の文字列１と文字列２は両方入力してください。`);
    }

    const laChars = splitChars(la);
    const lbChars = splitChars(lb);

    if (laChars.length !== lbChars.length) {
      throw new Error(`検索窓 ${pairNo} の文字列１と文字列２の文字数を同じにしてください。`);
    }

    if (laChars.length === 0) {
      throw new Error(`検索窓 ${pairNo} の文字列１と文字列２が空です。`);
    }

    const maxRaw = String(state.pairs[i].maxPick || '').trim();
    let maxPick = Number.POSITIVE_INFINITY;
    if (maxRaw !== '') {
      const parsed = Number(maxRaw);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`検索窓 ${pairNo} の最大は 1 以上の整数で入力してください。`);
      }
      maxPick = parsed;
    }

    pairs.push({
      pairIndex: pairNo,
      laChars,
      lbChars,
      maxPick,
    });
  }

  if (pairs.length === 0) {
    throw new Error('少なくとも1つの検索窓に文字列１と文字列２を入力してください。');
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
      });
    }
  }
  return slots;
}

function buildLaCharSet(slots) {
  const set = new Set();
  for (const s of slots) {
    set.add(s.la);
  }
  return set;
}

function canBuildByChars(chars, charSet) {
  for (const ch of chars) {
    if (!charSet.has(ch)) {
      return false;
    }
  }
  return true;
}

function yieldToUi() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function findMatchesForWord(aWord, slots, slotsByChar, options) {
  const { pairCount, pairMaxMap, allowAnagram, bSet, bAnagramIndex, perWordCap, stepLimit } = options;
  const chars = splitChars(aWord);
  const usedPairs = new Map();
  const seq = [];
  const results = [];
  const seen = new Set();
  let stepCount = 0;
  let overflow = false;

  function backtrack(pos) {
    if (overflow) {
      return;
    }
    stepCount += 1;
    if (stepCount > stepLimit) {
      overflow = true;
      return;
    }

    if (results.length >= perWordCap) {
      return;
    }

    if (pos === chars.length) {
      if (usedPairs.size !== pairCount) {
        return;
      }
      const aPairSeq = seq.map((idx) => slots[idx].pairIndex);
      const selectedLbChars = seq.map((idx) => slots[idx].lb);

      if (!allowAnagram) {
        const bWord = selectedLbChars.join('');
        if (!bSet.has(bWord)) {
          return;
        }
        const key = `${bWord}|${aPairSeq.join(',')}`;
        if (seen.has(key)) {
          return;
        }
        seen.add(key);
        results.push({ aWord, bWord, aPairSeq, bPairSeq: aPairSeq });
        return;
      }

      const sig = makeSignature(selectedLbChars);
      const candidates = bAnagramIndex.get(sig) || [];
      if (candidates.length === 0) {
        return;
      }

      const charsWithPair = seq.map((idx) => ({ ch: slots[idx].lb, pairIndex: slots[idx].pairIndex }));
      for (const bWord of candidates) {
        if (results.length >= perWordCap) {
          return;
        }
        const bPairSeq = assignPairSequenceForWord(bWord, charsWithPair);
        if (!bPairSeq) {
          continue;
        }
        const key = `${bWord}|${aPairSeq.join(',')}|${bPairSeq.join(',')}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        results.push({ aWord, bWord, aPairSeq, bPairSeq });
      }
      return;
    }

    const ch = chars[pos];
    const candidates = slotsByChar.get(ch);
    if (!candidates) {
      return;
    }

    for (const idx of candidates) {
      const slot = slots[idx];
      const nextCount = (usedPairs.get(slot.pairIndex) || 0) + 1;
      if (nextCount > (pairMaxMap.get(slot.pairIndex) || 0)) {
        continue;
      }

      seq.push(idx);
      usedPairs.set(slot.pairIndex, nextCount);

      backtrack(pos + 1);

      const cnt = usedPairs.get(slot.pairIndex) - 1;
      if (cnt === 0) {
        usedPairs.delete(slot.pairIndex);
      } else {
        usedPairs.set(slot.pairIndex, cnt);
      }
      seq.pop();

      if (results.length >= perWordCap) {
        return;
      }
    }
  }

  backtrack(0);
  return { results, overflow };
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

function escapeCsvCell(s) {
  return `"${String(s).replaceAll('"', '""')}"`;
}

function updateDownloadButtonState() {
  downloadCsvBtn.disabled = state.lastResults.length === 0;
}

function setSearchProgress(active, ratio = 0, text = '検索中...') {
  if (!active) {
    searchProgressEl.classList.remove('active');
    progressFillEl.style.width = '0%';
    progressTextEl.textContent = '検索中...';
    return;
  }

  const clamped = Math.max(0, Math.min(1, ratio));
  searchProgressEl.classList.add('active');
  progressFillEl.style.width = `${Math.round(clamped * 100)}%`;
  progressTextEl.textContent = text;
}

function downloadCsv() {
  if (state.lastResults.length === 0) {
    return;
  }

  const header = [
    '文字列１',
    '文字列２',
    '文字数',
  ];
  const lines = [header.map(escapeCsvCell).join(',')];

  for (const r of state.lastResults) {
    lines.push(
      [
        r.aWord,
        r.bWord,
        String(splitChars(r.aWord).length),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const filename = `tokinaoshi_pickup_results_${stamp}.csv`;
  const csv = `\uFEFF${lines.join('\n')}`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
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
          <span>${colorizedWord(r.aWord, r.aPairSeq)}</span>
          <span class="arrow">→</span>
          <span>${colorizedWord(r.bWord, r.bPairSeq)}</span>
        </div>
      `;
    })
    .join('');
}

async function runSearch() {
  if (!state.ready) {
    return;
  }

  state.searchToken += 1;
  const token = state.searchToken;
  searchBtn.disabled = true;
  state.lastResults = [];
  updateDownloadButtonState();
  setSearchProgress(true, 0, '検索を準備中...');
  summaryEl.textContent = '';
  resultsEl.textContent = '';

  try {
    const pairs = collectPairs();
    const dictLa = selectedDictIds('dictLa');
    const dictLb = selectedDictIds('dictLb');

    if (dictLa.length === 0 || dictLb.length === 0) {
      throw new Error('文字列１と文字列２の辞書をそれぞれ1つ以上選択してください。');
    }

    const maxResultsRaw = Number(document.getElementById('maxResults').value);
    const maxResults = Number.isFinite(maxResultsRaw)
      ? Math.max(1, Math.min(20000, Math.floor(maxResultsRaw)))
      : 5000;

    const sortOrder = document.getElementById('sortOrder').value;
    const allowAnagram = document.getElementById('allowAnagram').checked;

    const slots = makeSlots(pairs);
    const slotsByChar = new Map();
    for (let i = 0; i < slots.length; i += 1) {
      const ch = slots[i].la;
      if (!slotsByChar.has(ch)) {
        slotsByChar.set(ch, []);
      }
      slotsByChar.get(ch).push(i);
    }

    const laCharSet = buildLaCharSet(slots);
    const minLen = pairs.length;
    const hasUnlimitedPick = pairs.some((p) => !Number.isFinite(p.maxPick));
    const maxLen = hasUnlimitedPick
      ? Number.POSITIVE_INFINITY
      : pairs.reduce((sum, p) => sum + p.maxPick, 0);
    const pairMaxMap = new Map(pairs.map((p) => [p.pairIndex, p.maxPick]));

    const laWords = mergeWordList(dictLa);
    const lbSet = allowAnagram ? null : mergeWordSet(dictLb);
    const bAnagramIndex = allowAnagram ? buildAnagramIndex(dictLb) : null;

    const results = [];
    const resultSeen = new Set();
    let truncated = false;
    let overflowedWordCount = 0;
    const wordCount = laWords.length;

    for (let wi = 0; wi < wordCount; wi += 1) {
      if (state.searchToken !== token) {
        return;
      }
      if (wi % 200 === 0) {
        const ratio = wordCount > 0 ? wi / wordCount : 0;
        setSearchProgress(true, ratio, `検索中... ${wi}/${wordCount}`);
        // UIフリーズを避けるため、定期的にイベントループへ制御を戻す。
        // eslint-disable-next-line no-await-in-loop
        await yieldToUi();
      }

      const aWord = laWords[wi];
      const chars = splitChars(aWord);
      if (chars.length < minLen || (Number.isFinite(maxLen) && chars.length > maxLen)) {
        continue;
      }
      if (!canBuildByChars(chars, laCharSet)) {
        continue;
      }

      const { results: matches, overflow } = findMatchesForWord(aWord, slots, slotsByChar, {
        pairCount: pairs.length,
        pairMaxMap,
        allowAnagram,
        bSet: lbSet,
        bAnagramIndex,
        perWordCap: 120,
        stepLimit: 70000,
      });
      if (overflow) {
        overflowedWordCount += 1;
      }
      for (const m of matches) {
        const key = `${m.aWord}|${m.bWord}|${m.aPairSeq.join(',')}|${m.bPairSeq.join(',')}`;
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

    setSearchProgress(true, 1, '検索完了');
    renderResults(results, truncated, sortOrder);
    if (overflowedWordCount > 0) {
      summaryEl.innerHTML += ` / 高負荷回避のため ${overflowedWordCount} 語は探索を早めに打ち切り`;
    }
    state.lastResults = results;
    updateDownloadButtonState();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    summaryEl.innerHTML = `<span class="note">${escapeHtml(msg)}</span>`;
    resultsEl.textContent = '';
    state.lastResults = [];
    updateDownloadButtonState();
  } finally {
    if (state.searchToken === token) {
      searchBtn.disabled = false;
      setSearchProgress(false);
    }
  }
}

function init() {
  buildPairs();

  addPairBtn.addEventListener('click', () => {
    syncPairsFromDom();
    if (state.pairs.length < MAX_PAIRS) {
      state.pairs.push({ la: '', lb: '', maxPick: '' });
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
  downloadCsvBtn.addEventListener('click', downloadCsv);

  try {
    loadAllDictionariesFromEmbedded();
    state.ready = true;
    updateDownloadButtonState();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    summaryEl.innerHTML = `<span class="note">辞書の読み込みに失敗しました。\n${escapeHtml(msg)}</span>`;
  }
}

init();
