// Firebase Config
const FIREBASE_URL = "https://business-finder-a9d12-default-rtdb.firebaseio.com";

// Firebase mein results push karo
async function firebasePush(urls) {
  try {
    // Pehle existing data lo
    const res = await fetch(`${FIREBASE_URL}/results.json`);
    const existing = await res.json() || {};
    
    // Naye URLs add karo
    const updated = { ...existing };
    urls.forEach(url => {
      const key = url.replace(/[.#$/[\]]/g, '_');
      updated[key] = { url, timestamp: Date.now() };
    });
    
    // Save karo
    await fetch(`${FIREBASE_URL}/results.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated)
    });
  } catch(e) {
    console.log('Firebase push error:', e);
  }
}

// Firebase se saari results lo
async function firebaseGetAll() {
  try {
    const res = await fetch(`${FIREBASE_URL}/results.json`);
    const data = await res.json();
    if (!data) return [];
    return Object.values(data).map(item => item.url).filter(Boolean);
  } catch(e) {
    return [];
  }
}

// Firebase clear karo
async function firebaseClear() {
  try {
    await fetch(`${FIREBASE_URL}/results.json`, {
      method: 'DELETE'
    });
  } catch(e) {}
}
