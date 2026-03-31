// background.js v6.0 — IndexedDB + Firebase

const FIREBASE_URL = "https://business-finder-a9d12-default-rtdb.firebaseio.com";

async function firebasePush(urls) {
  for (const url of urls) {
    try {
      // Har URL ko alag key pe PATCH karo — null issue nahi hoga
      const key = encodeURIComponent(url.replace(/[.#$[\]]/g, '_').slice(-60));
      await fetch(FIREBASE_URL + "/results/" + key + ".json", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url, ts: Date.now() })
      });
    } catch(e) { console.log("Firebase push error:", e); }
  }
}


const REST_SECONDS       = 10;
const CONCURRENCY_SEARCH = 6;
const CONCURRENCY_PHOTOS = 4;
const ALARM_NAME         = 'nextBatch';

let isRunning      = false;
let stopRequested  = false;
let pauseRequested = false;
let db             = null;

// ── IndexedDB Setup ───────────────────────────────────────────────────────────
async function initDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('BusinessFinderDB', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { db = request.result; resolve(db); };
    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      // Table 1: processed_urls — har wo URL jo check ho chuki hai
      if (!database.objectStoreNames.contains('processed_urls')) {
        const s = database.createObjectStore('processed_urls', { keyPath: 'url' });
        s.createIndex('timestamp', 'timestamp', { unique: false });
      }
      // Table 2: active_results — jo active businesses mili hain
      if (!database.objectStoreNames.contains('active_results')) {
        const s2 = database.createObjectStore('active_results', { keyPath: 'url' });
        s2.createIndex('found_at', 'found_at', { unique: false });
      }
    };
  });
}

async function ensureDB() {
  if (!db) await initDB();
}

// Check: kya yeh URL pehle check ho chuki hai?
async function isBusinessCached(url) {
  await ensureDB();
  return new Promise((resolve) => {
    const tx  = db.transaction(['processed_urls'], 'readonly');
    const req = tx.objectStore('processed_urls').get(url);
    req.onsuccess = () => resolve(!!req.result);
    req.onerror   = () => resolve(false);
  });
}

// Save: yeh URL process ho gayi
async function cacheBusinessUrl(url) {
  await ensureDB();
  return new Promise((resolve) => {
    const tx = db.transaction(['processed_urls'], 'readwrite');
    tx.objectStore('processed_urls').put({ url, timestamp: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror    = () => resolve();
  });
}

// Save: yeh active business hai
async function saveActiveResult(url) {
  await ensureDB();
  return new Promise((resolve) => {
    const tx = db.transaction(['active_results'], 'readwrite');
    tx.objectStore('active_results').put({ url, found_at: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror    = () => resolve();
  });
}

// Get: saari active results
async function getAllActiveResults() {
  await ensureDB();
  return new Promise((resolve) => {
    const tx  = db.transaction(['active_results'], 'readonly');
    const req = tx.objectStore('active_results').getAll();
    req.onsuccess = () => resolve(req.result.map(r => r.url));
    req.onerror   = () => resolve([]);
  });
}

// Clear: dono tables saaf
async function clearAllDB() {
  await ensureDB();
  return new Promise((resolve) => {
    const tx = db.transaction(['processed_urls', 'active_results'], 'readwrite');
    tx.objectStore('processed_urls').clear();
    tx.objectStore('active_results').clear();
    tx.oncomplete = () => resolve();
    tx.onerror    = () => resolve();
  });
}

async function getProcessedCount() {
  await ensureDB();
  return new Promise((resolve) => {
    const tx  = db.transaction(['processed_urls'], 'readonly');
    const req = tx.objectStore('processed_urls').count();
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => resolve(0);
  });
}

// ── Live Results push ─────────────────────────────────────────────────────────
async function pushLiveResults(newUrls) {
  for (const url of newUrls) {
    await saveActiveResult(url);
  }
  const all = await getAllActiveResults();
  await chrome.storage.local.set({ liveResults: all });
  notifyPopup({ type: 'LIVE_COUNT', count: all.length });
  // Firebase mein bhi push karo — dost bhi dekh sake
  await firebasePush(newUrls);
}

// ── Alarm ─────────────────────────────────────────────────────────────────────
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  const state = await chrome.storage.local.get(['isRunning','stopRequested','pauseRequested']);
  if (!state.isRunning || state.stopRequested || state.pauseRequested) return;
  isRunning = true;
  await runNextBatch();
});

// ── Message Router ────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

  if (msg.type === 'START') {
    stopRequested = false; pauseRequested = false;
    chrome.storage.local.set({ stopRequested: false, pauseRequested: false });
    startEngine().catch(console.error);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'PAUSE') {
    pauseRequested = true; isRunning = false;
    chrome.alarms.clear(ALARM_NAME);
    chrome.storage.local.set({ isRunning: false, pauseRequested: true });
    notifyPopup({ type: 'PAUSED' });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'RESUME') {
    pauseRequested = false; stopRequested = false; isRunning = true;
    chrome.storage.local.set({ isRunning: true, pauseRequested: false, stopRequested: false });
    resumeEngine().catch(console.error);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'STOP') {
    stopRequested = true; isRunning = false; pauseRequested = false;
    chrome.alarms.clear(ALARM_NAME);
    chrome.storage.local.set({ isRunning: false, stopRequested: true, pauseRequested: false });
    notifyPopup({ type: 'STOPPED' });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'CLEAR_DB') {
    clearAllDB().then(async () => {
      await chrome.storage.local.set({ liveResults: [], foundCount: 0 });
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'GET_ACTIVE') {
    getAllActiveResults().then(urls => sendResponse({ urls }));
    return true;
  }

  if (msg.type === 'GET_PROCESSED_COUNT') {
    getProcessedCount().then(count => sendResponse({ count }));
    return true;
  }

  return false;
});

// ── Start Engine ──────────────────────────────────────────────────────────────
async function startEngine() {
  if (isRunning) return;
  isRunning = true;
  await chrome.storage.local.set({ isRunning: true, stopRequested: false, pauseRequested: false });
  const { allUrls } = await chrome.storage.local.get('allUrls');
  if (!allUrls || !allUrls.length) { isRunning = false; return; }
  const { batchSize = 30 } = await chrome.storage.local.get('batchSize');
  appendLog(`🚀 Started — ${allUrls.length} URLs | ${batchSize} per batch`);
  await runNextBatch();
}

// ── Resume Engine ─────────────────────────────────────────────────────────────
async function resumeEngine() {
  const { allUrls, batchIdx = 0 } = await chrome.storage.local.get(['allUrls', 'batchIdx']);
  if (!allUrls || !allUrls.length) { isRunning = false; return; }
  appendLog(`▶️ Resumed from batch index ${batchIdx}`);
  notifyStatus({ status: 'Resumed', statusColor: 'green' });
  await runNextBatch();
}

// ── Run Next Batch ────────────────────────────────────────────────────────────
async function runNextBatch() {
  const { allUrls, batchIdx: savedIdx, stopRequested: stopped, pauseRequested: paused, batchSize = 30 } =
    await chrome.storage.local.get(['allUrls','batchIdx','stopRequested','pauseRequested','batchSize']);

  if (stopped || paused || !allUrls || !allUrls.length) { isRunning = false; return; }

  const idx   = savedIdx || 0;
  const BATCH = batchSize || 30;
  const total = Math.ceil(allUrls.length / BATCH);
  const num   = Math.floor(idx / BATCH) + 1;

  if (idx >= allUrls.length) {
    await chrome.storage.local.set({ isRunning: false });
    appendLog('✅ All URLs processed!');
    notifyPopup({ type: 'DONE' });
    isRunning = false;
    return;
  }

  const batchUrls = allUrls.slice(idx, idx + BATCH);
  appendLog(`\n── Batch ${num}/${total} (${idx+1}–${idx+batchUrls.length} of ${allUrls.length}) ──`);
  notifyStatus({ batchLabel:`${num}/${total}`, urlsDone:idx, totalUrls:allUrls.length, status:'Running', statusColor:'green' });

  await processBatch(batchUrls, num, idx, allUrls.length);

  // Check pause/stop again after batch
  const stateAfter = await chrome.storage.local.get(['stopRequested','pauseRequested']);
  if (stateAfter.stopRequested || stateAfter.pauseRequested) { isRunning = false; return; }

  const newIdx = idx + batchUrls.length;
  await chrome.storage.local.set({ batchIdx: newIdx });

  if (newIdx >= allUrls.length) {
    await chrome.storage.local.set({ isRunning: false });
    appendLog('✅ All URLs processed!');
    notifyPopup({ type: 'DONE' });
    isRunning = false;
    return;
  }

  const remaining = allUrls.length - newIdx;
  appendLog(`⏳ ${remaining} URLs left — next batch in ${REST_SECONDS}s...`);
  const countdownEnd = Date.now() + REST_SECONDS * 1000;
  await chrome.storage.local.set({ countdownEnd });
  notifyPopup({ type: 'COUNTDOWN', countdownEnd });
  chrome.alarms.create(ALARM_NAME, { delayInMinutes: REST_SECONDS / 60 });
}

// ── Process One Batch ─────────────────────────────────────────────────────────
async function processBatch(searchUrls, batchNum, globalOffset, totalUrls) {
  const allBusinessUrls = new Set();
  let searchBlocked = 0;

  await runConcurrent(
    searchUrls.map(searchUrl => async () => {
      const st = await chrome.storage.local.get('stopRequested');
      if (st.stopRequested) return;
      const res = await fetchWithRetry(searchUrl, { headers: buildHeaders() });
      if (!res) { searchBlocked++; }
      else if (res.ok) {
        const html = await res.text();
        extractSponsoredFromHTML(html).forEach(u => allBusinessUrls.add(u));
      }
    }),
    CONCURRENCY_SEARCH,
    (done, total) => notifyStatus({ batchLabel:`Fetching ${done}/${total}`, urlsDone:globalOffset+done, totalUrls, status:'Fetching pages', statusColor:'blue' })
  );

  const urlsArray = [...allBusinessUrls];
  appendLog(`  Sponsored: ${urlsArray.length}${searchBlocked ? ` | ⚠️ ${searchBlocked} blocked` : ''}`);
  if (!urlsArray.length) return;

  // IndexedDB se filter — jo pehle check ho chuki hain woh skip
  const newUrls = [];
  for (const u of urlsArray) {
    const cached = await isBusinessCached(u);
    if (!cached) newUrls.push(u);
  }
  appendLog(`  New: ${newUrls.length} | Skipped (cached): ${urlsArray.length - newUrls.length}`);
  if (!newUrls.length) { appendLog('  All cached — skip.'); return; }

  const activeBusinesses = [];
  let photoBlocked = 0, noDate = 0;

  await runConcurrent(
    newUrls.map(url => async () => {
      const st = await chrome.storage.local.get('stopRequested');
      if (st.stopRequested) return;
      const photosUrl = url.replace('/biz/', '/biz_photos/');
      const res = await fetchWithRetry(photosUrl, { headers: buildHeaders(url) });
      if (!res) { photoBlocked++; }
      else if (res.ok) {
        const html   = await res.text();
        const result = checkRecentPhotos(html);
        if (result === 'active') {
          activeBusinesses.push(url);
          await pushLiveResults([url]);
        } else if (result === 'no_date') {
          noDate++;
        }
      }
      // IndexedDB mein mark karo — processed
      await cacheBusinessUrl(url);
    }),
    CONCURRENCY_PHOTOS,
    (done, total) => notifyStatus({
      batchLabel:`Photos ${done}/${total}`,
      urlsDone: globalOffset + done,
      totalUrls,
      foundCount: activeBusinesses.length,
      status: 'Checking photos',
      statusColor: 'yellow'
    })
  );

  appendLog(`  Checked: ${newUrls.length - photoBlocked} | Blocked: ${photoBlocked} | No date: ${noDate}`);
  appendLog(`  ✅ Active: ${activeBusinesses.length}`);

  const { foundCount: prev = 0 } = await chrome.storage.local.get('foundCount');
  const newTotal = prev + activeBusinesses.length;
  await chrome.storage.local.set({ foundCount: newTotal });
  notifyStatus({ batchLabel:`Batch ${batchNum} done`, urlsDone: globalOffset + searchUrls.length, totalUrls, foundCount: newTotal, status:'Batch complete', statusColor:'green' });
}

// ── Photo Checker ─────────────────────────────────────────────────────────────
function checkRecentPhotos(html) {
  const today = new Date(); today.setHours(0,0,0,0);
  const ago   = new Date(); ago.setDate(ago.getDate()-2); ago.setHours(0,0,0,0);
  const dates = [];
  const p1 = html.match(/"uploadDate"\s*:\s*"([^"]+)"/g);
  if (p1) p1.forEach(m=>{const d=m.match(/"uploadDate"\s*:\s*"([^"]+)"/);if(d)dates.push(d[1]);});
  const p2 = html.match(/data-date="(\d{4}-\d{2}-\d{2})"/g);
  if (p2) p2.forEach(m=>{const d=m.match(/data-date="(\d{4}-\d{2}-\d{2})"/);if(d)dates.push(d[1]);});
  const p3 = html.match(/"date(?:Published|Created|Modified)"\s*:\s*"([^"]+)"/g);
  if (p3) p3.forEach(m=>{const d=m.match(/"date(?:Published|Created|Modified)"\s*:\s*"([^"]+)"/);if(d)dates.push(d[1]);});
  const p4 = html.match(/"\d{4}-\d{2}-\d{2}(?:T[^"]*)?"/g);
  if (p4) p4.forEach(m=>dates.push(m.replace(/"/g,'').split('T')[0]));
  if (!dates.length) return 'no_date';
  for (const s of dates) {
    try { const d=new Date(s); if(isNaN(d.getTime()))continue; d.setHours(0,0,0,0); if(d>=ago&&d<=today)return 'active'; } catch(e) {}
  }
  return 'old';
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function notifyPopup(msg) { chrome.runtime.sendMessage(msg).catch(()=>{}); }
function notifyStatus(state) { notifyPopup({ type:'STATUS_UPDATE', state }); }

async function appendLog(msg) {
  const { logs='' } = await chrome.storage.local.get('logs');
  await chrome.storage.local.set({ logs: logs+msg+'\n' });
  notifyPopup({ type:'LOG', message:msg });
}

function buildHeaders(ref='https://www.yelp.com/') {
  return {
    'Accept':'text/html,*/*;q=0.8',
    'Accept-Language':'en-US,en;q=0.9',
    'Referer': ref,
    'Sec-Fetch-Dest':'document',
    'Sec-Fetch-Mode':'navigate',
    'Sec-Fetch-Site':'same-origin',
    'Upgrade-Insecure-Requests':'1',
    'Cache-Control':'max-age=0'
  };
}

async function fetchWithRetry(url, opts={}, retries=0) {
  const c = new AbortController();
  const t = setTimeout(()=>c.abort(), 18000);
  try {
    const r = await fetch(url, {...opts, signal:c.signal});
    clearTimeout(t);
    if (r.status===429) { if(retries>=3)return null; await sleep(4000*Math.pow(2,retries)); return fetchWithRetry(url,opts,retries+1); }
    if (r.status===403) return null;
    if (r.status===503) { if(retries>=3)return null; await sleep(2000*(retries+1)); return fetchWithRetry(url,opts,retries+1); }
    return r;
  } catch(e) {
    clearTimeout(t);
    if (retries<2) { await sleep(1200); return fetchWithRetry(url,opts,retries+1); }
    return null;
  }
}

function sleep(ms) { return new Promise(r=>setTimeout(r,ms)); }

async function runConcurrent(tasks, concurrency, onProgress) {
  const results=[]; let idx=0, done=0;
  async function worker() {
    while(idx<tasks.length) {
      const i=idx++;
      results[i]=await tasks[i]();
      done++;
      if(onProgress)onProgress(done,tasks.length);
    }
  }
  await Promise.all(Array.from({length:Math.min(concurrency,tasks.length)},worker));
  return results;
}

function extractSponsoredFromHTML(html) {
  const urls = new Set();
  const re1 = /href="\/adredir\?[^"]*redirect_url=([^&"]+)/g;
  let m;
  while ((m=re1.exec(html))!==null) {
    try {
      let url = decodeURIComponent(m[1]);
      if (url.startsWith('%')) url = decodeURIComponent(url);
      if (url.includes('/biz/')) urls.add(url.split('?')[0].split('#')[0]);
    } catch(e) {}
  }
  const re2 = /href="(https?:\/\/(?:www\.)?yelp\.co(?:m|\.uk)\/biz\/[^"?#]+)/g;
  while ((m=re2.exec(html))!==null) {
    try { urls.add(m[1].split('?')[0].split('#')[0]); } catch(e) {}
  }
  return [...urls];
}

chrome.runtime.onInstalled.addListener(()=>console.log('Business Finder v5.0 ready'));
