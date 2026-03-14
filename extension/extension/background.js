// background.js - Service Worker
const BACKEND_URL = "http://localhost:5001";
let detectedStreams = {}; // { tabId: { normUrl: streamObj } }

// Normalize URL for deduplication - strip query strings so same stream
// with different session tokens doesn't appear twice
function normalizeUrl(url) {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url.split('?')[0].split('#')[0];
  }
}

function updateBadge(tabId) {
  const streams = detectedStreams[tabId];
  const count = streams ? Object.keys(streams).length : 0;
  chrome.action.setBadgeText({ text: count > 0 ? String(count) : "", tabId });
  chrome.action.setBadgeBackgroundColor({ color: "#00d4ff", tabId });
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    const url = details.url;
    if (!url.includes(".m3u8")) return;
    if (url.endsWith(".ts") || url.includes(".ts?")) return;

    const tabId = details.tabId;
    if (tabId < 0) return;

    const normUrl = normalizeUrl(url);
    if (!detectedStreams[tabId]) detectedStreams[tabId] = {};

    if (detectedStreams[tabId][normUrl]) {
      // Keep the freshest URL (tokens may expire)
      detectedStreams[tabId][normUrl].url = url;
      return;
    }

    detectedStreams[tabId][normUrl] = {
      url: url,
      normUrl: normUrl,
      pageUrl: "",
      pageTitle: "",
      firstSeen: Date.now(),
      probeData: null,
      probing: false,
      probeError: null,
    };

    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError || !tab) return;
      const entry = detectedStreams[tabId] && detectedStreams[tabId][normUrl];
      if (entry) {
        entry.pageTitle = tab.title || "Stream";
        entry.pageUrl = tab.url || "";
      }
    });

    updateBadge(tabId);
    probeStream(tabId, normUrl);
  },
  { urls: ["<all_urls>"] }
);

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    delete detectedStreams[tabId];
    updateBadge(tabId);
  }
});
chrome.tabs.onRemoved.addListener((tabId) => { delete detectedStreams[tabId]; });

async function probeStream(tabId, normUrl) {
  const entry = detectedStreams[tabId] && detectedStreams[tabId][normUrl];
  if (!entry) return;
  entry.probing = true;
  entry.probeData = null;
  entry.probeError = null;

  try {
    const resp = await fetch(BACKEND_URL + "/probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: entry.url }),
    });
    if (!resp.ok) throw new Error("Server error " + resp.status);
    const data = await resp.json();
    const cur = detectedStreams[tabId] && detectedStreams[tabId][normUrl];
    if (cur) {
      cur.probeData = data;
      cur.probing = false;
      if (data.error) cur.probeError = data.error;
    }
  } catch (e) {
    const cur = detectedStreams[tabId] && detectedStreams[tabId][normUrl];
    if (cur) {
      cur.probing = false;
      const isOffline = e.message.includes("fetch") || e.message.includes("Failed") || e.message.includes("NetworkError");
      cur.probeError = isOffline
        ? "Cannot reach backend — is server.py running on port 5001?"
        : "Probe failed: " + e.message;
    }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "GET_STREAMS") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs[0]) return sendResponse({ streams: [] });
      const streams = detectedStreams[tabs[0].id]
        ? Object.values(detectedStreams[tabs[0].id])
        : [];
      sendResponse({ streams });
    });
    return true;
  }

  if (msg.type === "CLEAR_STREAMS") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs[0]) return;
      delete detectedStreams[tabs[0].id];
      updateBadge(tabs[0].id);
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === "RE_PROBE") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs[0]) return;
      const tabId = tabs[0].id;
      if (detectedStreams[tabId] && detectedStreams[tabId][msg.normUrl]) {
        probeStream(tabId, msg.normUrl);
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false });
      }
    });
    return true;
  }

  if (msg.type === "START_DOWNLOAD") {
    fetch(BACKEND_URL + "/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: msg.url, filename: msg.filename }),
    })
      .then((r) => r.json())
      .then((data) => sendResponse({ ok: true, id: data.id }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === "GET_PROGRESS") {
    fetch(BACKEND_URL + "/status/" + msg.id)
      .then((r) => r.json())
      .then((data) => sendResponse(data))
      .catch((e) => sendResponse({ error: e.message }));
    return true;
  }
});
