// popup.js v5.0

document.addEventListener('DOMContentLoaded', async () => {
  const urlInput    = document.getElementById('urlInput');
  const urlCount    = document.getElementById('urlCount');
  const startBtn    = document.getElementById('startBtn');
  const pauseBtn    = document.getElementById('pauseBtn');
  const resumeBtn   = document.getElementById('resumeBtn');
  const stopBtn     = document.getElementById('stopBtn');
  const resetBtn    = document.getElementById('resetBtn');
  const clearDbBtn  = document.getElementById('clearDbBtn');
  const logEl       = document.getElementById('log');
  const cd          = document.getElementById('countdown');
  const stStatus    = document.getElementById('stStatus');
  const stBatch     = document.getElementById('stBatch');
  const stDone      = document.getElementById('stDone');
  const stFound     = document.getElementById('stFound');
  const progFill    = document.getElementById('progFill');
  const progPct     = document.getElementById('progPct');
  const batchSlider = document.getElementById('batchSlider');
  const batchVal    = document.getElementById('batchVal');
  const liveBtn     = document.getElementById('liveBtn');
  const liveCount   = document.getElementById('liveCount');
  const cacheCount  = document.getElementById('cacheCount');
  const shareBtn    = document.getElementById('shareBtn');

  let countdownInterval = null;

  function addLog(msg) { logEl.textContent += msg + '\n'; logEl.scrollTop = logEl.scrollHeight; }

  function updateLiveCount(count) {
    if (count > 0) {
      liveBtn.style.display = 'flex';
      liveCount.textContent = count;
      shareBtn.style.display = 'block';
    }
  }

  function updateCacheCount() {
    chrome.runtime.sendMessage({ type: 'GET_PROCESSED_COUNT' }, (res) => {
      if (res) cacheCount.textContent = `Cache: ${res.count}`;
    });
  }

  function startCountdown(endTime) {
    clearInterval(countdownInterval);
    cd.classList.add('show');
    countdownInterval = setInterval(() => {
      const s = Math.max(0, Math.round((endTime - Date.now()) / 1000));
      cd.textContent = `⏳ Next batch in ${s}s...`;
      if (s <= 0) { clearInterval(countdownInterval); cd.classList.remove('show'); }
    }, 500);
  }

  function setUIState(state) {
    // state: 'idle' | 'running' | 'paused' | 'done'
    startBtn.disabled  = (state !== 'idle');
    startBtn.innerHTML = (state === 'running') ? '<span class="spinner"></span>Running...' : '▶ Start';
    urlInput.disabled  = (state !== 'idle');
    batchSlider.disabled = (state !== 'idle');

    pauseBtn.style.display  = (state === 'running') ? 'flex' : 'none';
    resumeBtn.style.display = (state === 'paused')  ? 'flex' : 'none';
    stopBtn.style.display   = (state === 'running' || state === 'paused') ? 'flex' : 'none';
  }

  function updateProgress(done, total) {
    const pct = total > 0 ? Math.min(100, Math.round(done / total * 100)) : 0;
    progFill.style.width = pct + '%';
    progPct.textContent  = pct + '%';
    stDone.textContent   = done + '/' + total;
  }

  function parseUrls(text) {
    if (!text || !text.trim()) return [];
    return text.replace(/\r/g,'').split('\n').map(l=>l.trim())
      .filter(l=>l && (l.startsWith('http://')||l.startsWith('https://')) && (l.includes('yelp.com')||l.includes('yelp.co.uk')));
  }

  // ── Restore state on popup open ───────────────────────────────────────────
  const saved = await chrome.storage.local.get(
    ['isRunning','pauseRequested','batchIdx','totalUrls','foundCount','logs','stopRequested','countdownEnd','batchSize','liveResults']
  );
  if (saved.logs)        logEl.textContent = saved.logs;
  if (saved.foundCount)  stFound.textContent = saved.foundCount;
  if (saved.batchSize)   { batchSlider.value = saved.batchSize; batchVal.textContent = saved.batchSize; }
  if (saved.totalUrls)   { urlCount.textContent = saved.totalUrls + ' URLs loaded'; updateProgress(saved.batchIdx||0, saved.totalUrls); }
  if (saved.liveResults?.length) updateLiveCount(saved.liveResults.length);

  updateCacheCount();

  if (saved.pauseRequested) {
    setUIState('paused');
    stStatus.textContent = '⏸ Paused';
    stStatus.style.color = '#d97706';
  } else if (saved.isRunning && !saved.stopRequested) {
    setUIState('running');
    stStatus.textContent = 'Running...';
    stStatus.style.color = '#10b981';
    if (saved.countdownEnd && saved.countdownEnd > Date.now()) startCountdown(saved.countdownEnd);
  } else {
    setUIState('idle');
  }

  // ── Live Button ───────────────────────────────────────────────────────────
  liveBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('live.html') });
  });

  // ── Share Button ─────────────────────────────────────────────────────────
  shareBtn.addEventListener('click', () => {
    const sharedUrl = 'https://bilalhassanyelp-ai.github.io/live/index.html';
    navigator.clipboard.writeText(sharedUrl).then(() => {
      shareBtn.textContent = '✓ Link Copied!';
      setTimeout(() => shareBtn.textContent = '🔗 Dost ko Share karo', 2000);
    });
  });

  // ── Batch Slider ──────────────────────────────────────────────────────────
  batchSlider.addEventListener('input', () => {
    batchVal.textContent = batchSlider.value;
    chrome.storage.local.set({ batchSize: parseInt(batchSlider.value) });
  });

  // ── URL Input ─────────────────────────────────────────────────────────────
  urlInput.addEventListener('input', () => {
    const n = parseUrls(urlInput.value).length;
    urlCount.textContent = n + ' URLs';
    urlCount.style.color = n > 0 ? '#10b981' : '#94a3b8';
  });

  // ── Messages from background ──────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'LOG') addLog(msg.message);
    if (msg.type === 'LIVE_COUNT') { updateLiveCount(msg.count); updateCacheCount(); }
    if (msg.type === 'STATUS_UPDATE') {
      const s = msg.state;
      stBatch.textContent  = s.batchLabel || '—';
      stFound.textContent  = s.foundCount !== undefined ? s.foundCount : stFound.textContent;
      stStatus.textContent = s.status || 'Running';
      stStatus.style.color = s.statusColor === 'green' ? '#10b981' : s.statusColor === 'blue' ? '#3b82f6' : s.statusColor === 'yellow' ? '#d97706' : '#0f172a';
      updateProgress(s.urlsDone||0, s.totalUrls||1);
    }
    if (msg.type === 'COUNTDOWN') startCountdown(msg.countdownEnd);
    if (msg.type === 'PAUSED') {
      clearInterval(countdownInterval);
      cd.classList.remove('show');
      setUIState('paused');
      stStatus.textContent = '⏸ Paused';
      stStatus.style.color = '#d97706';
    }
    if (msg.type === 'DONE') {
      clearInterval(countdownInterval);
      setUIState('idle');
      stStatus.textContent = '✅ Done!';
      stStatus.style.color = '#10b981';
      cd.classList.remove('show');
      updateCacheCount();
    }
    if (msg.type === 'STOPPED') {
      clearInterval(countdownInterval);
      setUIState('idle');
      stStatus.textContent = 'Stopped';
      stStatus.style.color = '#dc2626';
      cd.classList.remove('show');
    }
  });

  // ── Start ─────────────────────────────────────────────────────────────────
  startBtn.addEventListener('click', async () => {
    const urls = parseUrls(urlInput.value);
    if (!urls.length) { alert('Koi valid Yelp URL nahi mili'); return; }
    logEl.textContent = '';
    clearInterval(countdownInterval);
    cd.classList.remove('show');
    setUIState('running');
    stStatus.textContent = 'Starting...';
    stStatus.style.color = '#3b82f6';
    stFound.textContent  = '0';
    updateProgress(0, urls.length);
    const batchSize = parseInt(batchSlider.value) || 30;
    await chrome.storage.local.set({
      allUrls: urls, batchIdx: 0, totalUrls: urls.length,
      foundCount: 0, isRunning: true, stopRequested: false, pauseRequested: false,
      logs: '', countdownEnd: 0, batchSize, liveResults: [],
    });
    liveBtn.style.display = 'none';
    liveCount.textContent = '0';
    chrome.runtime.sendMessage({ type: 'START' });
  });

  // ── Pause ─────────────────────────────────────────────────────────────────
  pauseBtn.addEventListener('click', () => {
    clearInterval(countdownInterval);
    chrome.runtime.sendMessage({ type: 'PAUSE' });
  });

  // ── Resume ────────────────────────────────────────────────────────────────
  resumeBtn.addEventListener('click', () => {
    setUIState('running');
    stStatus.textContent = 'Resuming...';
    stStatus.style.color = '#10b981';
    chrome.runtime.sendMessage({ type: 'RESUME' });
  });

  // ── Stop ──────────────────────────────────────────────────────────────────
  stopBtn.addEventListener('click', () => {
    clearInterval(countdownInterval);
    chrome.runtime.sendMessage({ type: 'STOP' });
  });

  // ── Reset State ───────────────────────────────────────────────────────────
  resetBtn.addEventListener('click', async () => {
    if (!confirm('State reset ho jayegi (cache safe rahega). Continue?')) return;
    clearInterval(countdownInterval);
    chrome.runtime.sendMessage({ type: 'STOP' });
    await chrome.storage.local.clear();
    logEl.textContent = ''; urlInput.value = '';
    urlCount.textContent = '0 URLs';
    stBatch.textContent = '—'; stDone.textContent = '0'; stFound.textContent = '0';
    stStatus.textContent = 'Idle'; stStatus.style.color = '#0f172a';
    batchSlider.value = 30; batchVal.textContent = '30';
    updateProgress(0, 1);
    setUIState('idle');
    cd.classList.remove('show');
    liveBtn.style.display = 'none';
    updateCacheCount();
  });

  // ── Clear Cache DB ────────────────────────────────────────────────────────
  clearDbBtn.addEventListener('click', async () => {
    if (!confirm('IndexedDB cache clear ho jayega — saari processed URLs bhool jayegi. Continue?')) return;
    chrome.runtime.sendMessage({ type: 'CLEAR_DB' }, () => {
      updateCacheCount();
      addLog('🗄 Cache DB cleared');
    });
  });
});
