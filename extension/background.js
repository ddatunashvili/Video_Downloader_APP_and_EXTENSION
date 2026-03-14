// background.js - v4
const PORT = 1299;
const BACKEND = 'http://localhost:' + PORT;
let detectedStreams = {};
let globalDownloads = {};

chrome.storage.local.get(['downloads'], function(r) {
  if (r.downloads) globalDownloads = r.downloads;
  Object.entries(globalDownloads).forEach(function(kv) {
    var nu = kv[0]; var dl = kv[1];
    if (!dl.done && !dl.fatalError && !dl.cancelled && dl.jobId) startBgPoll(nu, dl.jobId);
  });
});

function saveDownloads() { chrome.storage.local.set({ downloads: globalDownloads }); }

function normalizeUrl(url) {
  try { var u = new URL(url); return u.origin + u.pathname; }
  catch(e) { return url.split('?')[0].split('#')[0]; }
}

function updateBadge(tabId) {
  var s = detectedStreams[tabId];
  var n = s ? Object.keys(s).length : 0;
  chrome.action.setBadgeText({ text: n > 0 ? String(n) : '', tabId: tabId });
  chrome.action.setBadgeBackgroundColor({ color: '#00d4ff', tabId: tabId });
}

chrome.webRequest.onBeforeRequest.addListener(function(details) {
  var url = details.url;
  if (!url.includes('.m3u8')) return;
  if (url.endsWith('.ts') || url.includes('.ts?')) return;
  var tabId = details.tabId;
  if (tabId < 0) return;
  var normUrl = normalizeUrl(url);
  if (!detectedStreams[tabId]) detectedStreams[tabId] = {};
  if (detectedStreams[tabId][normUrl]) { detectedStreams[tabId][normUrl].url = url; return; }
  detectedStreams[tabId][normUrl] = { url: url, normUrl: normUrl, pageUrl: '', pageTitle: '',
    firstSeen: Date.now(), probeData: null, probing: false, probeError: null };
  chrome.tabs.get(tabId, function(tab) {
    if (chrome.runtime.lastError || !tab) return;
    var e = detectedStreams[tabId] && detectedStreams[tabId][normUrl];
    if (e) { e.pageTitle = tab.title || 'Stream'; e.pageUrl = tab.url || ''; }
  });
  updateBadge(tabId);
  probeStream(tabId, normUrl);
}, { urls: ['<all_urls>'] });

chrome.tabs.onUpdated.addListener(function(tabId, changeInfo) {
  if (changeInfo.status === 'loading') { delete detectedStreams[tabId]; updateBadge(tabId); }
});
chrome.tabs.onRemoved.addListener(function(tabId) { delete detectedStreams[tabId]; });

function probeStream(tabId, normUrl) {
  var e = detectedStreams[tabId] && detectedStreams[tabId][normUrl];
  if (!e) return;
  e.probing = true; e.probeData = null; e.probeError = null;
  fetch(BACKEND + '/probe', { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: e.url }) })
    .then(function(r) { if (!r.ok) throw new Error('Server ' + r.status); return r.json(); })
    .then(function(data) {
      var cur = detectedStreams[tabId] && detectedStreams[tabId][normUrl];
      if (cur) { cur.probeData = data; cur.probing = false; if (data.error) cur.probeError = data.error; }
    })
    .catch(function(err) {
      var cur = detectedStreams[tabId] && detectedStreams[tabId][normUrl];
      if (cur) {
        cur.probing = false;
        var offline = err.message.includes('fetch') || err.message.includes('Failed') || err.message.includes('NetworkError');
        cur.probeError = offline ? 'Backend offline - run: python3 server.py' : 'Probe failed: ' + err.message;
      }
    });
}

var activePolls = {};
function startBgPoll(normUrl, jobId) {
  if (activePolls[normUrl]) clearInterval(activePolls[normUrl]);
  activePolls[normUrl] = setInterval(function() {
    fetch(BACKEND + '/status/' + jobId)
      .then(function(r) { return r.json(); })
      .then(function(d) {
        var dl = globalDownloads[normUrl];
        if (!dl) { clearInterval(activePolls[normUrl]); delete activePolls[normUrl]; return; }
        dl.percentage          = d.percentage || 0;
        dl.speed_str           = d.speed_str || '\u2014';
        dl.downloaded_str      = d.downloaded_str || '\u2014';
        dl.estimated_total_str = d.estimated_total_str || '\u2014';
        dl.eta_str             = d.eta_str || '\u2014';
        dl.time_elapsed        = d.time_elapsed || '00:00';
        dl.is_live             = d.is_live || false;
        dl.done                = d.done || false;
        dl.cancelled           = d.cancelled || false;
        if (d.filePath) dl.filePath = d.filePath;
        if (d.cancelled) { dl.status = 'Cancelled'; dl.fatalError = null; }
        else if (d.error) { dl.fatalError = d.error; dl.status = 'Error'; }
        else dl.status = d.done ? 'Complete' : 'Downloading...';
        saveDownloads();
        if (d.done || d.cancelled || d.error) { clearInterval(activePolls[normUrl]); delete activePolls[normUrl]; }
      })
      .catch(function() { clearInterval(activePolls[normUrl]); delete activePolls[normUrl]; });
  }, 800);
}

chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {

  if (msg.type === 'GET_STREAMS') {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      if (!tabs[0]) return sendResponse({ streams: [], downloads: globalDownloads });
      var streams = detectedStreams[tabs[0].id] ? Object.values(detectedStreams[tabs[0].id]) : [];
      sendResponse({ streams: streams, downloads: globalDownloads });
    }); return true;
  }

  if (msg.type === 'CLEAR_STREAMS') {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      if (!tabs[0]) return;
      delete detectedStreams[tabs[0].id]; updateBadge(tabs[0].id); sendResponse({ ok: true });
    }); return true;
  }

  if (msg.type === 'CLEAR_FINISHED_DOWNLOADS') {
    Object.keys(globalDownloads).forEach(function(nu) {
      var dl = globalDownloads[nu];
      if (dl.done || dl.cancelled || dl.fatalError) delete globalDownloads[nu];
    });
    saveDownloads(); sendResponse({ ok: true }); return true;
  }

  if (msg.type === 'RE_PROBE') {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      if (!tabs[0]) return sendResponse({ ok: false });
      var tabId = tabs[0].id;
      if (detectedStreams[tabId] && detectedStreams[tabId][msg.normUrl]) {
        probeStream(tabId, msg.normUrl); sendResponse({ ok: true });
      } else sendResponse({ ok: false });
    }); return true;
  }

  if (msg.type === 'START_DOWNLOAD') {
    globalDownloads[msg.normUrl] = {
      status: 'Starting...', percentage: 0, done: false, cancelled: false, fatalError: null,
      speed_str: '\u2014', downloaded_str: '0 B', estimated_total_str: '\u2014', eta_str: '\u2014',
      time_elapsed: '00:00', is_live: false, filePath: null, jobId: null,
      startedAt: Date.now(), url: msg.url, variantUrl: msg.variantUrl,
      pageTitle: msg.pageTitle || 'Stream', selectedSize: msg.selectedSize || 'original'
    };
    saveDownloads();
    fetch(BACKEND + '/download', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: msg.variantUrl, filename: msg.filename,
        size_limit: msg.sizeLimit, duration: msg.duration || 0 }) })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (globalDownloads[msg.normUrl]) { globalDownloads[msg.normUrl].jobId = data.id; saveDownloads(); }
        sendResponse({ ok: true, id: data.id });
        startBgPoll(msg.normUrl, data.id);
      })
      .catch(function(e) {
        if (globalDownloads[msg.normUrl]) {
          globalDownloads[msg.normUrl].fatalError = e.message;
          globalDownloads[msg.normUrl].status = 'Error';
          saveDownloads();
        }
        sendResponse({ ok: false, error: e.message });
      }); return true;
  }

  if (msg.type === 'CANCEL_DOWNLOAD') {
    var dl = globalDownloads[msg.normUrl];
    if (!dl || !dl.jobId) { sendResponse({ ok: false }); return true; }
    dl.status = 'Cancelling...';
    saveDownloads();
    fetch(BACKEND + '/cancel/' + dl.jobId, { method: 'POST' })
      .then(function() { sendResponse({ ok: true }); })
      .catch(function(e) { sendResponse({ ok: false, error: e.message }); });
    return true;
  }

  if (msg.type === 'OPEN_FOLDER') {
    fetch(BACKEND + '/open_folder', { method: 'POST' })
      .then(function() { sendResponse({ ok: true }); })
      .catch(function() { sendResponse({ ok: false }); }); return true;
  }
});
