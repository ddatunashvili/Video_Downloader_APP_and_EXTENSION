// app.js — StreamCatch v5
'use strict';

// ── State ──────────────────────────────────────────────────────────────────────
let currentWid      = null;
let detectedStreams  = {};
let allDownloads     = {};
let selectedVariants = {};
let selectedSizes    = {};
let suggestDismissed = false;
let suggestTimer     = null;
let prefs            = { favorites: [], theme: 'purple', adblock: true };
let sidebarOpen      = true;
let acFocusIdx       = -1;
let homeAcFocusIdx   = -1;

const SIZE_OPTIONS = [
  { key:'original', label:'Original', limit:null },
  { key:'1gb',      label:'1 GB',     limit:1073741824 },
  { key:'500mb',    label:'500 MB',   limit:524288000  },
  { key:'200mb',    label:'200 MB',   limit:209715200  },
];

// ── Init ───────────────────────────────────────────────────────────────────────
(async () => {
  prefs = await sc.getPrefs();
  applyTheme(prefs.theme || 'purple');
  updateAdblockBtn(prefs.adblock !== false);
  renderFavs();
  allDownloads = await sc.getDownloads();
  updateStats();
  renderDownloads();
  if (sidebarOpen) document.getElementById('sidebar-toggle').classList.add('open');
})();

// ── Theme ─────────────────────────────────────────────────────────────────────
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  document.querySelectorAll('.theme-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.theme === t);
  });
  prefs.theme = t;
}
document.querySelectorAll('.theme-btn').forEach(btn => {
  btn.onclick = () => { applyTheme(btn.dataset.theme); sc.savePrefs(prefs); };
});

// ── Window controls ────────────────────────────────────────────────────────────
document.getElementById('win-min').onclick   = () => sc.minimize();
document.getElementById('win-max').onclick   = () => sc.maximize();
document.getElementById('win-close').onclick = () => sc.close();

// ── Sidebar toggle ─────────────────────────────────────────────────────────────
document.getElementById('sidebar-toggle').onclick = () => {
  sidebarOpen = !sidebarOpen;
  document.getElementById('sidebar').classList.toggle('hidden', !sidebarOpen);
  document.getElementById('sidebar-toggle').classList.toggle('open', sidebarOpen);
};

// ── Ad blocker ─────────────────────────────────────────────────────────────────
function updateAdblockBtn(on) {
  const btn = document.getElementById('btn-adblock');
  btn.classList.toggle('ab-on', on);
  btn.title = 'Ad Blocker: ' + (on ? 'ON' : 'OFF');
}
document.getElementById('btn-adblock').onclick = async () => {
  prefs.adblock = !(prefs.adblock !== false);
  await sc.setAdblock(prefs.adblock);
  updateAdblockBtn(prefs.adblock);
};

// ── Favourites ─────────────────────────────────────────────────────────────────
const DEFAULT_FAVS = [
  {name:'YouTube',     url:'https://www.youtube.com',          icon:'📺'},
  {name:'Twitch',      url:'https://www.twitch.tv',            icon:'🎮'},
  {name:'Vimeo',       url:'https://vimeo.com',                icon:'🎬'},
  {name:'Dailymotion', url:'https://www.dailymotion.com',      icon:'▶️'},
  {name:'Rumble',      url:'https://rumble.com',               icon:'📡'},
  {name:'Reddit',      url:'https://www.reddit.com/r/videos',  icon:'💬'},
  {name:'Odysee',      url:'https://odysee.com',               icon:'🌊'},
  {name:'BitChute',    url:'https://www.bitchute.com',         icon:'🔴'},
];

function getFavs() {
  return prefs.favorites && prefs.favorites.length ? prefs.favorites : DEFAULT_FAVS;
}

function renderFavs() {
  const grid = document.getElementById('favs-grid');
  const favs = getFavs();
  grid.innerHTML = favs.map((f, i) => `
    <div class="fav-card" data-idx="${i}" data-url="${esc(f.url)}">
      <button class="fav-remove" data-idx="${i}" title="Remove">✕</button>
      <span class="fav-icon">${f.icon || '🌐'}</span>
      <div class="fav-name">${esc(f.name)}</div>
    </div>`).join('') +
    `<div class="fav-add" id="fav-add-btn"><div>+</div><div class="fav-add-label">Add</div></div>`;

  grid.querySelectorAll('.fav-card').forEach(el => {
    el.onclick = e => { if (!e.target.classList.contains('fav-remove')) navigate(el.dataset.url); };
  });
  grid.querySelectorAll('.fav-remove').forEach(btn => {
    btn.onclick = e => { e.stopPropagation(); removeFav(parseInt(btn.dataset.idx)); };
  });
  document.getElementById('fav-add-btn').onclick = () => openFavModal();
}

function removeFav(idx) {
  const favs = [...getFavs()];
  favs.splice(idx, 1);
  prefs.favorites = favs;
  sc.savePrefs(prefs);
  renderFavs();
}

function openFavModal() {
  document.getElementById('fav-name-in').value = '';
  document.getElementById('fav-url-in').value  = '';
  document.getElementById('fav-icon-in').value = '';
  document.getElementById('fav-modal').classList.add('open');
  document.getElementById('fav-name-in').focus();
}
document.getElementById('btn-edit-favs').onclick = openFavModal;
document.getElementById('fav-cancel').onclick    = () => document.getElementById('fav-modal').classList.remove('open');
document.getElementById('fav-modal').onclick     = e => { if (e.target === document.getElementById('fav-modal')) document.getElementById('fav-modal').classList.remove('open'); };
document.getElementById('fav-save').onclick      = () => {
  const name = document.getElementById('fav-name-in').value.trim();
  let   url  = document.getElementById('fav-url-in').value.trim();
  const icon = document.getElementById('fav-icon-in').value.trim() || '🌐';
  if (!name || !url) return;
  if (!url.startsWith('http')) url = 'https://' + url;
  const favs = [...getFavs(), {name, url, icon}];
  prefs.favorites = favs;
  sc.savePrefs(prefs);
  renderFavs();
  document.getElementById('fav-modal').classList.remove('open');
};

// ── Stats ─────────────────────────────────────────────────────────────────────
function fmtBytes(b) {
  b=parseInt(b)||0; if(b<=0) return '0 B';
  if(b>=1073741824) return (b/1073741824).toFixed(1)+' GB';
  if(b>=1048576)    return (b/1048576).toFixed(1)+' MB';
  if(b>=1024)       return Math.round(b/1024)+' KB';
  return b+' B';
}
function updateStats() {
  const entries = Object.values(allDownloads);
  document.getElementById('stat-total').textContent  = entries.length;
  document.getElementById('stat-active').textContent = entries.filter(d => !d.done && !d.cancelled && !d.fatalError).length;
  const total = entries.reduce((s, d) => s + (d.downloaded_bytes || 0), 0);
  document.getElementById('stat-size').textContent   = fmtBytes(total);
}

// ── Navigation helpers ─────────────────────────────────────────────────────────
const wv       = document.getElementById('wv');
const urlBar   = document.getElementById('url-bar');
const homePage = document.getElementById('home-page');
const btnBack  = document.getElementById('nav-back');
const btnFwd   = document.getElementById('nav-fwd');
const badge    = document.getElementById('stream-badge');

function sanitizeNav(raw) {
  raw = raw.trim();
  if (!raw) return null;
  // Looks like a URL if it has a dot and no spaces, or starts with http
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (/^localhost(:\d+)?/.test(raw)) return 'http://' + raw;
  // Has a TLD-like pattern and no spaces → treat as URL
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z]{2,})(\/.*)?$/.test(raw)) return 'https://' + raw;
  // Fallback: Google search
  return 'https://www.google.com/search?q=' + encodeURIComponent(raw);
}

function navigate(target) {
  const url = sanitizeNav(target);
  if (!url) return;
  homePage.classList.add('hidden');
  wv.style.display = 'flex';
  wv.src = url;
  urlBar.value = url;
  suggestDismissed = false;
  detectedStreams   = {};
  hideAC();
  updateStreamBadge();
}

function goHome() {
  homePage.classList.remove('hidden');
  wv.style.display = 'none';
  urlBar.value = '';
  detectedStreams = {};
  hideSuggestBar();
  updateStreamBadge();
  updateStats();
}

// ── URL bar events ─────────────────────────────────────────────────────────────
urlBar.addEventListener('input',  () => buildAC(urlBar.value));
urlBar.addEventListener('keydown', e => {
  const items = document.querySelectorAll('#autocomplete .ac-item');
  if (e.key === 'ArrowDown') { acFocusIdx = Math.min(acFocusIdx+1, items.length-1); focusAC(items); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { acFocusIdx = Math.max(acFocusIdx-1, -1); focusAC(items); e.preventDefault(); }
  else if (e.key === 'Enter') {
    if (acFocusIdx >= 0 && items[acFocusIdx]) { navigate(items[acFocusIdx].dataset.url); hideAC(); }
    else { navigate(urlBar.value); hideAC(); }
  } else if (e.key === 'Escape') hideAC();
});
urlBar.addEventListener('focus', () => { if (urlBar.value) buildAC(urlBar.value); });
urlBar.addEventListener('blur',  () => setTimeout(hideAC, 150));
document.getElementById('url-go').onclick = () => { navigate(urlBar.value); hideAC(); };

// ── Autocomplete ──────────────────────────────────────────────────────────────
function buildAC(q) {
  if (!q || q.length < 1) { hideAC(); return; }
  const box  = document.getElementById('autocomplete');
  const favs = getFavs();
  const ql   = q.toLowerCase();
  const matchedFavs = favs.filter(f => f.name.toLowerCase().includes(ql) || f.url.toLowerCase().includes(ql)).slice(0,4);
  const googleSuggs = generateSuggestions(q).slice(0, 4);
  let html = '';
  if (matchedFavs.length) {
    html += `<div class="ac-sep">Favourites</div>`;
    html += matchedFavs.map(f => `<div class="ac-item" data-url="${esc(f.url)}"><span class="ac-ico">${f.icon||'🌐'}</span><span class="ac-lbl">${esc(f.name)}</span><span class="ac-sub">${esc(f.url.replace(/^https?:\/\//,'').substring(0,30))}</span></div>`).join('');
  }
  if (googleSuggs.length) {
    html += `<div class="ac-sep">Suggestions</div>`;
    html += googleSuggs.map(s => `<div class="ac-item" data-url="${esc('https://www.google.com/search?q='+encodeURIComponent(s))}"><span class="ac-ico">🔍</span><span class="ac-lbl">${esc(s)}</span></div>`).join('');
  }
  if (!html) { hideAC(); return; }
  acFocusIdx = -1;
  box.innerHTML = html;
  box.style.display = 'block';
  box.querySelectorAll('.ac-item').forEach(el => {
    el.onmousedown = () => { navigate(el.dataset.url); hideAC(); };
  });
}

function focusAC(items) {
  items.forEach((el, i) => el.classList.toggle('focused', i === acFocusIdx));
  if (acFocusIdx >= 0 && items[acFocusIdx]) urlBar.value = items[acFocusIdx].dataset.url;
}

function hideAC() { document.getElementById('autocomplete').style.display = 'none'; acFocusIdx = -1; }

// Simple offline suggestions based on query
function generateSuggestions(q) {
  const t = q.trim();
  if (!t) return [];
  return [t, t+' download', t+' tutorial', t+' review'].filter(Boolean);
}

// ── Home search ────────────────────────────────────────────────────────────────
const homeSearch = document.getElementById('home-search');
homeSearch.addEventListener('keydown', e => {
  const items = document.querySelectorAll('#home-autocomplete .ac-item');
  if (e.key === 'ArrowDown') { homeAcFocusIdx = Math.min(homeAcFocusIdx+1, items.length-1); focusHomeAC(items); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { homeAcFocusIdx = Math.max(homeAcFocusIdx-1, -1); focusHomeAC(items); e.preventDefault(); }
  else if (e.key === 'Enter') {
    if (homeAcFocusIdx >= 0 && items[homeAcFocusIdx]) navigate(items[homeAcFocusIdx].dataset.url);
    else navigate(homeSearch.value);
    hideHomeAC();
  } else if (e.key === 'Escape') hideHomeAC();
});
homeSearch.addEventListener('input', () => buildHomeAC(homeSearch.value));
homeSearch.addEventListener('blur',  () => setTimeout(hideHomeAC, 150));
document.getElementById('home-search-btn').onclick = () => { navigate(homeSearch.value); hideHomeAC(); };

function buildHomeAC(q) {
  if (!q) { hideHomeAC(); return; }
  const box  = document.getElementById('home-autocomplete');
  const favs = getFavs();
  const ql   = q.toLowerCase();
  const matchedFavs = favs.filter(f => f.name.toLowerCase().includes(ql) || f.url.toLowerCase().includes(ql)).slice(0,4);
  const suggs = generateSuggestions(q).slice(0,4);
  let html = '';
  if (matchedFavs.length) {
    html += `<div class="ac-sep">Favourites</div>`;
    html += matchedFavs.map(f => `<div class="ac-item" data-url="${esc(f.url)}"><span class="ac-ico">${f.icon||'🌐'}</span><span class="ac-lbl">${esc(f.name)}</span><span class="ac-sub">${esc(f.url.replace(/^https?:\/\//,'').substring(0,30))}</span></div>`).join('');
  }
  if (suggs.length) {
    html += `<div class="ac-sep">Search suggestions</div>`;
    html += suggs.map(s => `<div class="ac-item" data-url="${esc('https://www.google.com/search?q='+encodeURIComponent(s))}"><span class="ac-ico">🔍</span><span class="ac-lbl">${esc(s)}</span></div>`).join('');
  }
  if (!html) { hideHomeAC(); return; }
  homeAcFocusIdx = -1;
  box.innerHTML = html;
  box.style.display = 'block';
  box.querySelectorAll('.ac-item').forEach(el => {
    el.onmousedown = () => { navigate(el.dataset.url); hideHomeAC(); };
  });
}
function focusHomeAC(items) {
  items.forEach((el, i) => el.classList.toggle('focused', i === homeAcFocusIdx));
  if (homeAcFocusIdx >= 0 && items[homeAcFocusIdx]) homeSearch.value = items[homeAcFocusIdx].dataset.url;
}
function hideHomeAC() { document.getElementById('home-autocomplete').style.display = 'none'; homeAcFocusIdx = -1; }

// ── Webview events ─────────────────────────────────────────────────────────────
wv.addEventListener('did-start-loading', () => {
  document.getElementById('nav-reload').textContent = '✕';
  detectedStreams = {}; suggestDismissed = false;
  hideSuggestBar(); updateStreamBadge();
});
wv.addEventListener('did-stop-loading', () => {
  document.getElementById('nav-reload').textContent = '↻';
  const u = wv.getURL();
  if (u && u !== 'about:blank') urlBar.value = u;
  btnBack.disabled = !wv.canGoBack();
  btnFwd.disabled  = !wv.canGoForward();
});
wv.addEventListener('did-navigate',         e => { if (e.url && e.url !== 'about:blank') urlBar.value = e.url; });
wv.addEventListener('did-navigate-in-page', e => { if (e.url && e.url !== 'about:blank') urlBar.value = e.url; });
wv.addEventListener('dom-ready', () => { currentWid = wv.getWebContentsId(); });
wv.addEventListener('page-title-updated', e => {
  Object.values(detectedStreams).forEach(s => { if (!s.pageTitle) s.pageTitle = e.title; });
});

document.getElementById('nav-back').onclick   = () => wv.canGoBack()    && wv.goBack();
document.getElementById('nav-fwd').onclick     = () => wv.canGoForward() && wv.goForward();
document.getElementById('nav-reload').onclick  = () => {
  if (document.getElementById('nav-reload').textContent === '✕') wv.stop();
  else if (wv.src !== 'about:blank') wv.reload();
};
document.getElementById('nav-home').onclick    = goHome;

// ── Stream events ──────────────────────────────────────────────────────────────
sc.onStreamDetected((wid, normUrl, stream) => {
  if (wid !== currentWid) return;
  stream.pageTitle = wv.getTitle() || 'Stream';
  detectedStreams[normUrl] = stream;
  updateStreamBadge();
  renderStreams();
  if (!suggestDismissed) showSuggestBar();
});
sc.onStreamProbed((wid, normUrl, data) => {
  if (!detectedStreams[normUrl]) return;
  detectedStreams[normUrl].probeData = data;
  detectedStreams[normUrl].probing   = false;
  if (data.error) detectedStreams[normUrl].probeError = data.error;
  renderStreams();
});
sc.onStreamProbeError((wid, normUrl, err) => {
  if (!detectedStreams[normUrl]) return;
  detectedStreams[normUrl].probing   = false;
  detectedStreams[normUrl].probeError = err;
  renderStreams();
});
sc.onDownloadUpdate((normUrl, dl) => {
  allDownloads[normUrl] = dl;
  updateStats();
  renderStreams();
  renderDownloads();
});

// ── Suggestion bar ─────────────────────────────────────────────────────────────
function showSuggestBar() {
  if (suggestDismissed) return;
  clearTimeout(suggestTimer);
  suggestTimer = setTimeout(() => {
    const n = Object.keys(detectedStreams).length;
    if (!n) return;
    document.getElementById('sug-title').textContent = n === 1 ? 'Video stream detected!' : n + ' streams detected!';
    document.getElementById('sug-sub').textContent   = 'Click to open the download panel';
    document.getElementById('suggest-bar').style.display = 'flex';
    clearTimeout(suggestTimer);
    suggestTimer = setTimeout(hideSuggestBar, 9000);
  }, 1000);
}
function hideSuggestBar() { document.getElementById('suggest-bar').style.display = 'none'; }
document.getElementById('sug-open').onclick = () => {
  hideSuggestBar();
  sidebarOpen = true;
  document.getElementById('sidebar').classList.remove('hidden');
  document.getElementById('sidebar-toggle').classList.add('open');
  showPane('streams');
};
document.getElementById('sug-dismiss').onclick = () => { suggestDismissed = true; hideSuggestBar(); };

// ── Stream badge ───────────────────────────────────────────────────────────────
function updateStreamBadge() {
  const n = Object.keys(detectedStreams).length;
  badge.style.display = n > 0 ? 'inline-flex' : 'none';
  document.getElementById('badge-count').textContent = n;
}
badge.onclick = () => {
  sidebarOpen = true;
  document.getElementById('sidebar').classList.remove('hidden');
  document.getElementById('sidebar-toggle').classList.add('open');
  showPane('streams');
};

// ── Backend check ──────────────────────────────────────────────────────────────
function checkBackend() {
  const dot = document.getElementById('bp-dot');
  const txt = document.getElementById('bp-text');
  fetch('http://127.0.0.1:1299/health')
    .then(r => { if(r.ok){dot.className='dot online';txt.textContent='Backend ready';} else throw 0; })
    .catch(()  => { dot.className='dot checking'; txt.textContent='Backend starting...'; });
}
setInterval(checkBackend, 5000);
setTimeout(checkBackend, 1500);

// ── Util ───────────────────────────────────────────────────────────────────────
function esc(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function fmtBr(bps) {
  if (!bps||bps<=0) return '?';
  return bps>1e6 ? (bps/1e6).toFixed(1)+' Mbps' : Math.round(bps/1e3)+' kbps';
}
function fmtDur(s) {
  if (!s||s<=0) return null;
  const h=Math.floor(s/3600),m=Math.floor((s%3600)/60),sec=Math.floor(s%60);
  if(h) return h+'h '+m+'m'; if(m) return m+'m '+sec+'s'; return sec+'s';
}
function resLabel(w,h) {
  if(!w&&!h) return 'Audio';
  if(h>=2160) return '4K'; if(h>=1440) return '2K'; if(h>=1080) return '1080p';
  if(h>=720)  return '720p';if(h>=480)  return '480p';if(h>=360) return '360p';
  return h?h+'p':(w?w+'w':'SD');
}
function cid(nu) {
  let h=0; for(let i=0;i<nu.length;i++) h=(Math.imul(31,h)+nu.charCodeAt(i))|0;
  return 'c'+Math.abs(h).toString(36);
}
function timeSince(ts) {
  const s=Math.floor((Date.now()-ts)/1000);
  if(s<60) return s+'s ago'; if(s<3600) return Math.floor(s/60)+'m ago';
  return Math.floor(s/3600)+'h '+Math.floor((s%3600)/60)+'m ago';
}

// ── Progress block ─────────────────────────────────────────────────────────────
function buildProgress(dl, isLive) {
  const pct=dl.percentage||0, ind=isLive||(pct===0&&!dl.done);
  return `<div class="dl-prog">
    <div class="dp-top"><span class="dp-status">${esc(dl.status||'Downloading...')}</span><span class="dp-pct">${isLive?'🔴 LIVE':pct+'%'}</span></div>
    <div class="ptrack"><div class="pfill${ind?' ind':''}" style="width:${pct}%"></div></div>
    <div class="dl-stats">
      <div class="ds"><div class="ds-label">Speed</div><div class="ds-val spd">${esc(dl.speed_str||'—')}</div></div>
      <div class="ds"><div class="ds-label">Downloaded</div><div class="ds-val">${esc(dl.downloaded_str||'—')}</div></div>
      <div class="ds"><div class="ds-label">Est. Total</div><div class="ds-val">${esc(dl.estimated_total_str||'—')}</div></div>
      <div class="ds"><div class="ds-label">ETA</div><div class="ds-val eta">${esc(dl.eta_str||'—')}</div></div>
    </div></div>`;
}

// ── Stream card ────────────────────────────────────────────────────────────────
function buildStreamCard(s) {
  const pd=s.probeData, isLive=pd&&pd.is_live, normUrl=s.normUrl||s.url, url=s.url, err=s.probeError;
  const dl=allDownloads[normUrl];

  let badges='';
  if(isLive)    badges+='<span class="badge badge-live">🔴 LIVE</span>';
  else if(pd&&!err) badges+='<span class="badge badge-vod">▶ VOD</span>';
  if(pd&&pd.duration){const d=fmtDur(pd.duration);if(d) badges+=`<span class="badge badge-dur">⏱ ${d}</span>`;}

  let probe='';
  if(s.probing){
    probe='<div class="probing-state"><div class="spinner"></div>Analyzing stream...</div>';
  } else if(err){
    probe=`<div class="probe-error">⚠️ ${esc(err)}<br><button class="btn-retry-probe" data-normurl="${esc(normUrl)}">↻ Retry</button></div>`;
  } else if(pd){
    const vars=pd.variants||[], maxBr=pd.max_bitrate, vc=pd.video_codec||(vars.length?'HLS':'');
    probe+=`<div class="probe-grid">
      <div class="pstat"><div class="pstat-label">Levels</div><div class="pstat-val acc">${vars.length||1}</div></div>
      <div class="pstat"><div class="pstat-label">Max Rate</div><div class="pstat-val">${fmtBr(maxBr)}</div></div>
      <div class="pstat"><div class="pstat-label">Codec</div><div class="pstat-val">${esc(vc||'HLS')}</div></div>
    </div>`;
    if(vars.length){
      if(!selectedVariants[normUrl]) selectedVariants[normUrl]=vars[0].url||url;
      probe+=`<div class="variants-wrap"><div class="vlabel">🎞 Quality</div><div class="vlist">`;
      vars.forEach((v,i)=>{
        const vu=v.url||url, sel=selectedVariants[normUrl]===vu||(i===0&&!selectedVariants[normUrl]);
        const rl=resLabel(v.width,v.height), rt=(v.width&&v.height)?v.width+'x'+v.height:'Audio only';
        probe+=`<div class="vitem${sel?' sel':''}" data-url="${esc(vu)}" data-normurl="${esc(normUrl)}">
          <div class="vitem-left"><div class="res-pill">${rl}</div>
          <div class="vitem-info"><div class="vitem-res">${rt}</div>
          <div class="vitem-br">${fmtBr(v.bandwidth)}${v.codecs?' · '+v.codecs.split(',')[0].split('.')[0]:''}</div></div></div>
          <span class="vcheck">✓</span></div>`;
      });
      probe+='</div></div>';
    }
    const curSz=selectedSizes[normUrl]||'original';
    probe+=`<div class="size-wrap"><div class="vlabel">📦 Size Limit</div><div class="size-btns">`;
    SIZE_OPTIONS.forEach(o=>{probe+=`<button class="sbtn${curSz===o.key?' active':''}" data-normurl="${esc(normUrl)}" data-size="${o.key}">${o.label}</button>`;});
    probe+='</div></div>';
  }

  let action='';
  if(dl&&dl.done){
    action=`<div class="done-banner"><span>✅ Done — ${esc(dl.downloaded_str)}</span><button class="btn-reveal">📁 Open</button></div>`;
  } else if(dl&&dl.cancelled){
    action=`<div class="cancelled-banner">⏹ Cancelled — ${esc(dl.downloaded_str)} downloaded</div>
    <div class="card-actions"><button class="btn-dl" data-normurl="${esc(normUrl)}" data-url="${esc(url)}" data-dur="${pd&&pd.duration||0}">⬇ Download Again</button></div>`;
  } else if(dl&&dl.fatalError){
    action=`<div class="error-banner">❌ ${esc(dl.fatalError)}</div>
    <div class="card-actions"><button class="btn-dl" data-normurl="${esc(normUrl)}" data-url="${esc(url)}" data-dur="${pd&&pd.duration||0}">↻ Retry</button></div>`;
  } else if(dl){
    action=buildProgress(dl,isLive)+`<div class="card-actions"><button class="btn-cancel" data-normurl="${esc(normUrl)}">⏹ Cancel</button></div>`;
  } else {
    const ok=!s.probing&&!err;
    action=`<div class="card-actions"><button class="btn-dl${ok?'':' disabled'}"${ok?'':' disabled'} data-normurl="${esc(normUrl)}" data-url="${esc(url)}" data-dur="${pd&&pd.duration||0}">⬇ Download</button></div>`;
  }

  const stateClass=dl?(dl.done?' done':dl.cancelled?' cancelled':' active'):'';
  return `<div class="stream-card${stateClass}" id="${cid(normUrl)}">
    <div class="card-head"><div class="card-icon-box">📹</div>
    <div class="card-info">
      <div class="card-title">${esc(s.pageTitle||'Detected Stream')}</div>
      <div class="card-url">${esc((normUrl).replace(/^https?:\/\//,'').substring(0,52))}</div>
      <div class="card-badges">${badges}</div>
    </div></div>
    ${probe}${action}</div>`;
}

// ── Download history card ──────────────────────────────────────────────────────
function buildDlCard(normUrl, dl) {
  const isLive=dl.is_live||false;
  const sc2=dl.done?'done':dl.cancelled?'cancelled':dl.fatalError?'error':'active';
  let body='';
  if(dl.done){
    body=`<div class="done-banner"><span>✅ ${esc(dl.downloaded_str||'')}</span>
      <div style="display:flex;gap:5px">
        <button class="btn-reveal" data-normurl="${esc(normUrl)}">📁 Open</button>
        <button class="btn-delete" data-normurl="${esc(normUrl)}" title="Delete file">🗑</button>
      </div></div>`;
  } else if(dl.cancelled){
    body=`<div class="cancelled-banner">⏹ Cancelled — ${esc(dl.downloaded_str||'0 B')}</div>
    <div class="card-actions"><button class="btn-delete" data-normurl="${esc(normUrl)}">🗑 Remove</button></div>`;
  } else if(dl.fatalError){
    body=`<div class="error-banner">❌ ${esc(dl.fatalError)}</div>
    <div class="card-actions"><button class="btn-delete" data-normurl="${esc(normUrl)}">🗑 Remove</button></div>`;
  } else {
    body=buildProgress(dl,isLive)+`<div class="card-actions"><button class="btn-cancel" data-normurl="${esc(normUrl)}">⏹ Cancel</button></div>`;
  }
  return `<div class="dl-card-wrap ${sc2}">
    <div class="dl-card-inner">
      <div class="dl-card-head"><div class="dl-card-title">📹 ${esc(dl.pageTitle||'Stream')}</div><div class="dl-card-time">${timeSince(dl.startedAt||Date.now())}</div></div>
      <div class="dl-card-url">${esc(normUrl.replace(/^https?:\/\//,'').substring(0,50))}</div>
      ${body}
    </div></div>`;
}

// ── Render ─────────────────────────────────────────────────────────────────────
function renderStreams() {
  const list=document.getElementById('streams-list'), empty=document.getElementById('streams-empty'), footer=document.getElementById('streams-footer');
  const entries=Object.values(detectedStreams);
  if(!entries.length){empty.style.display='flex';list.innerHTML='';footer.style.display='none';return;}
  empty.style.display='none'; footer.style.display='';
  list.innerHTML=entries.map(buildStreamCard).join('');
  attachStreamEvents(list);
}

function renderDownloads() {
  const list=document.getElementById('dl-list'), empty=document.getElementById('dl-empty'), footer=document.getElementById('dl-footer');
  const entries=Object.entries(allDownloads).sort((a,b)=>(b[1].startedAt||0)-(a[1].startedAt||0));
  if(!entries.length){empty.style.display='flex';list.innerHTML='';footer.style.display='none';return;}
  empty.style.display='none'; footer.style.display='';
  list.innerHTML=entries.map(([nu,dl])=>buildDlCard(nu,dl)).join('');
  list.querySelectorAll('.btn-reveal').forEach(b=>b.onclick=()=>sc.openDownloadsFolder());
  list.querySelectorAll('.btn-cancel').forEach(b=>b.onclick=()=>cancelDownload(b.dataset.normurl));
  list.querySelectorAll('.btn-delete').forEach(b=>b.onclick=()=>deleteDownload(b.dataset.normurl));
}

function attachStreamEvents(list) {
  list.querySelectorAll('.vitem').forEach(el=>{
    el.onclick=()=>{ selectedVariants[el.dataset.normurl]=el.dataset.url; renderStreams(); };
  });
  list.querySelectorAll('.sbtn').forEach(el=>{
    el.onclick=()=>{ selectedSizes[el.dataset.normurl]=el.dataset.size; renderStreams(); };
  });
  list.querySelectorAll('.btn-dl:not([disabled])').forEach(el=>{
    el.onclick=()=>startDownload(el.dataset.normurl, el.dataset.url, parseFloat(el.dataset.dur||0));
  });
  list.querySelectorAll('.btn-cancel').forEach(el=>el.onclick=()=>cancelDownload(el.dataset.normurl));
  list.querySelectorAll('.btn-reveal').forEach(el=>el.onclick=()=>sc.openDownloadsFolder());
  list.querySelectorAll('.btn-retry-probe').forEach(el=>{
    el.onclick=()=>{ const s=detectedStreams[el.dataset.normurl]; if(s){s.probing=true;s.probeError=null;renderStreams();} };
  });
}

// ── Actions ────────────────────────────────────────────────────────────────────
async function startDownload(normUrl, rawUrl, duration) {
  const variantUrl = selectedVariants[normUrl]||rawUrl;
  const sizeKey    = selectedSizes[normUrl]||'original';
  const sizeOpt    = SIZE_OPTIONS.find(o=>o.key===sizeKey);
  const s          = detectedStreams[normUrl];
  await sc.startDownload({
    normUrl, url:rawUrl, variantUrl,
    filename:'stream_'+Date.now()+'.mp4',
    sizeLimit: sizeOpt?sizeOpt.limit:null,
    pageTitle: s?s.pageTitle:'Stream',
    selectedSize: sizeKey, duration: duration||0
  });
  allDownloads = await sc.getDownloads();
  updateStats(); renderStreams(); renderDownloads();
  // auto-switch to downloads tab
  showPane('downloads');
}

async function cancelDownload(normUrl) {
  await sc.cancelDownload(normUrl);
  allDownloads = await sc.getDownloads();
  updateStats(); renderStreams(); renderDownloads();
}

async function deleteDownload(normUrl) {
  await sc.deleteDownloadFile(normUrl);
  allDownloads = await sc.getDownloads();
  updateStats(); renderStreams(); renderDownloads();
}

// ── Tab switching ──────────────────────────────────────────────────────────────
function showPane(name) {
  document.querySelectorAll('.stab').forEach(t=>t.classList.toggle('active',t.dataset.pane===name));
  document.getElementById('pane-streams').classList.toggle('hidden',   name!=='streams');
  document.getElementById('pane-downloads').classList.toggle('hidden', name!=='downloads');
  document.getElementById('streams-footer').style.display = name==='streams'   && Object.keys(detectedStreams).length ? '' : 'none';
  document.getElementById('dl-footer').style.display      = name==='downloads' && Object.keys(allDownloads).length   ? '' : 'none';
  if (name==='downloads') renderDownloads();
}
document.querySelectorAll('.stab').forEach(t=>t.onclick=()=>showPane(t.dataset.pane));

// ── Footer buttons ─────────────────────────────────────────────────────────────
document.getElementById('btn-clear-streams').onclick  = () => { detectedStreams={}; updateStreamBadge(); renderStreams(); };
document.getElementById('btn-refresh-streams').onclick = () => renderStreams();
document.getElementById('btn-open-folder').onclick    = () => sc.openDownloadsFolder();
document.getElementById('btn-clear-dl').onclick       = async () => {
  await sc.clearFinishedDownloads();
  allDownloads = await sc.getDownloads();
  updateStats(); renderDownloads();
};

// ── Periodic refresh ───────────────────────────────────────────────────────────
setInterval(async () => {
  allDownloads = await sc.getDownloads();
  updateStats(); renderStreams(); renderDownloads();
}, 2000);
