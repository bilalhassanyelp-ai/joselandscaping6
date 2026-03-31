let allResults = [];
let firstLoad  = true;

function render() {
  document.getElementById('totalCount').textContent = allResults.length;
  document.getElementById('linkBox').value = allResults.join('\n');
}

function loadResults() {
  chrome.storage.local.get(['liveResults'], (data) => {
    const results = data.liveResults || [];
    // Sort by order they were added — index order
    if (firstLoad || results.length !== allResults.length) {
      firstLoad  = false;
      // Sirf naye links neeche add karo — existing order mat badlo
      const existing = new Set(allResults);
      const newOnes  = results.filter(u => !existing.has(u));
      allResults = [...allResults, ...newOnes];
      render();
    }
  });
}

function copyAll() {
  if (!allResults.length) return;
  navigator.clipboard.writeText(allResults.join('\n')).then(() => {
    const btn = document.getElementById('copyBtn');
    btn.textContent = '✓ Copied ' + allResults.length;
    setTimeout(() => btn.textContent = 'Copy All', 2000);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('copyBtn').addEventListener('click', copyAll);

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === 'LIVE_COUNT') loadResults();
    });
  }

  loadResults();
  setInterval(loadResults, 1000);
});
