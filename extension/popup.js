// popup.js - v4
const BACKEND = 'http://localhost:1299';
let currentStreams = [];
let currentDownloads = {};
let selectedVariants = {};
let selectedSizes = {};

const SIZE_OPTIONS = [
  { key: 'original', label: 'Original', limit: null },
  { key: '1gb',      label: '1 GB',     limit: 1073741824 },
  { key: '500mb',    label: '500 MB',   limit: 524288000 },
  { key: '200mb',    label: '200 MB',   limit: 209715200 },
];

chrome.storage.local.get(['selectedVariants', 'selectedSizes'], function(r) {
  if (r.selectedVariants) selectedVariants = r.selectedVariants;
  if (r.selectedSizes) selectedSizes = r.selectedSizes;
});
function savePrefs() {
  chrome.storage.local.set({ selectedVariants: selectedVariants, selectedSizes: selectedSizes });
}

// ── Utils ─────────────────────────────────────────────────────────────────────
function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function fmtBr(bps) {
  if (!bps||bps<=0) return '?';
  return bps>1e6 ? (bps/1e6).toFixed(1)+' Mbps' : Math.round(bps/1e3)+' kbps';
}
function fmtDur(s) {
  if (!s||s<=0) return null;
  var h=Math.floor(s/3600), m=Math.floor((s%3600)/60), sec=Math.floor(s%60);
  if (h>0) return h+'h '+m+'m';
  if (m>0) return m+'m '+sec+'s';
  return sec+'s';
}
function resLabel(w,h) {
  if (!w&&!h) return 'Audio';
  if (h>=2160) return '4K'; if (h>=1440) return '2K'; if (h>=1080) return '1080p';
  if (h>=720) return '720p'; if (h>=480) return '480p'; if (h>=360) return '360p';
  return h ? h+'p' : (w ? w+'w' : 'SD');
}
function cardId(nu) {
  var h=0;
  for (var i=0;i<nu.length;i++) h=(Math.imul(31,h)+nu.charCodeAt(i))|0;
  return 'c'+Math.abs(h).toString(36);
}
function timeSince(ts) {
  var s=Math.floor((Date.now()-ts)/1000);
  if (s<60) return s+'s ago';
  if (s<3600) return Math.floor(s/60)+'m ago';
  return Math.floor(s/3600)+'h ago';
}

// ── Backend check ─────────────────────────────────────────────────────────────
function checkBackend() {
  var dot=document.getElementById('backend-dot');
  var st=document.getElementById('backend-status');
  dot.className='dot checking';
  fetch(BACKEND+'/health', { signal: AbortSignal.timeout(2500) })
    .then(function(r) { if (!r.ok) throw new Error(); return r.json(); })
    .then(function() { dot.className='dot online'; st.textContent='Backend online'; })
    .catch(function() { dot.className='dot'; st.textContent='Backend offline \u2014 run: python3 server.py'; });
}

// ── Progress block (shared by stream cards and dl history cards) ───────────────
function buildProgressBlock(dl, isLive) {
  var pct=dl.percentage||0, isInd=isLive||(pct===0&&!dl.done);
  return '<div class="dl-progress">'
    +'<div class="dl-progress-top">'
    +'  <span class="dl-status">'+esc(dl.status||'Downloading...')+'</span>'
    +'  <span class="dl-pct">'+(isLive?'LIVE':pct+'%')+'</span>'
    +'</div>'
    +'<div class="progress-track"><div class="progress-fill'+(isInd?' indeterminate':'')
    +'" style="width:'+pct+'%"></div></div>'
    +'<div class="dl-stats">'
    +'  <div class="dl-stat"><div class="dl-stat-label">Speed</div><div class="dl-stat-value speed">'+esc(dl.speed_str||'\u2014')+'</div></div>'
    +'  <div class="dl-stat"><div class="dl-stat-label">Downloaded</div><div class="dl-stat-value">'+esc(dl.downloaded_str||'\u2014')+'</div></div>'
    +'  <div class="dl-stat"><div class="dl-stat-label">Est. Total</div><div class="dl-stat-value">'+esc(dl.estimated_total_str||'\u2014')+'</div></div>'
    +'  <div class="dl-stat"><div class="dl-stat-label">ETA</div><div class="dl-stat-value eta">'+esc(dl.eta_str||'\u2014')+'</div></div>'
    +'</div>'
    +'</div>';
}

// ── Stream card ────────────────────────────────────────────────────────────────
function buildStreamCard(s) {
  var pd=s.probeData, isLive=pd&&pd.is_live, url=s.url;
  var normUrl=s.normUrl||url, cid=cardId(normUrl), err=s.probeError;

  // Badges
  var badges='';
  if (isLive) badges+='<span class="badge badge-live">LIVE</span>';
  else if (pd&&!err) badges+='<span class="badge badge-vod">VOD</span>';
  if (pd&&pd.duration) { var d=fmtDur(pd.duration); if(d) badges+='<span class="badge badge-dur">'+d+'</span>'; }

  // Probe section
  var probe='';
  if (s.probing) {
    probe='<div class="probing-state"><div class="spinner"></div>Analyzing stream...</div>';
  } else if (err) {
    probe='<div class="probe-error"><div class="probe-error-msg">'+esc(err)+'</div>'
      +'<button class="btn-retry" data-normurl="'+esc(normUrl)+'">&#8635; Retry Probe</button></div>';
  } else if (pd) {
    var vars=pd.variants||[], maxBr=pd.max_bitrate, vc=pd.video_codec||(vars.length>0?'HLS':'');
    probe+='<div class="probe-info">'
      +'<div class="probe-stat"><div class="probe-stat-label">Levels</div><div class="probe-stat-value accent">'+(vars.length||1)+'</div></div>'
      +'<div class="probe-stat"><div class="probe-stat-label">Max Rate</div><div class="probe-stat-value">'+fmtBr(maxBr)+'</div></div>'
      +'<div class="probe-stat"><div class="probe-stat-label">Codec</div><div class="probe-stat-value">'+(vc||'HLS')+'</div></div>'
      +'</div>';

    if (vars.length>0) {
      if (!selectedVariants[normUrl]) selectedVariants[normUrl]=vars[0].url||url;
      probe+='<div class="variants-section"><div class="variants-label">Quality</div><div class="variants-list">';
      vars.forEach(function(v,i) {
        var vu=v.url||url, isSel=selectedVariants[normUrl]===vu||(i===0&&!selectedVariants[normUrl]);
        var rl=resLabel(v.width,v.height), rt=(v.width&&v.height)?v.width+'x'+v.height:'Audio only';
        var br=fmtBr(v.bandwidth), codec=v.codecs?v.codecs.split(',')[0].split('.')[0]:'';
        probe+='<div class="variant-item'+(isSel?' selected':'')
          +'" data-url="'+esc(vu)+'" data-normurl="'+esc(normUrl)+'">'
          +'<div class="variant-left"><div class="res-pill">'+rl+'</div>'
          +'<div class="variant-details"><div class="variant-res">'+rt+'</div>'
          +'<div class="variant-bitrate">'+br+(codec?' &middot; '+codec:'')+'</div></div></div>'
          +'<span class="variant-check">&#10003;</span></div>';
      });
      probe+='</div></div>';
    } else {
      probe+='<div class="probe-single">Single stream detected</div>';
    }

    // Size limit selector
    var curSize=selectedSizes[normUrl]||'original';
    probe+='<div class="selectors-row"><div class="selector-group">'
      +'<div class="selector-label">File Size Limit</div><div class="selector-btns">';
    SIZE_OPTIONS.forEach(function(opt) {
      probe+='<button class="sel-btn'+(curSize===opt.key?' active':'')
        +'" data-normurl="'+esc(normUrl)+'" data-size="'+opt.key+'">'+opt.label+'</button>';
    });
    probe+='</div></div></div>';
  }

  // Action area
  var dl=currentDownloads[normUrl], action='';
  if (dl&&dl.done) {
    action='<div class="done-banner"><div class="done-banner-left">&#10003; Done &mdash; '+esc(dl.downloaded_str)+'</div>'
      +'<button class="btn-reveal" data-normurl="'+esc(normUrl)+'">&#128193; Open Folder</button></div>';
  } else if (dl&&dl.cancelled) {
    action='<div class="cancelled-banner">&#9632; Cancelled</div>'
      +'<div class="card-actions"><button class="btn-download" data-normurl="'+esc(normUrl)+'" data-url="'+esc(url)+'" data-duration="'+(pd&&pd.duration?pd.duration:0)+'">&#8681; Download Again</button></div>';
  } else if (dl&&dl.fatalError) {
    action='<div class="error-banner">&#10060; '+esc(dl.fatalError)+'</div>'
      +'<div class="card-actions"><button class="btn-download" data-normurl="'+esc(normUrl)+'" data-url="'+esc(url)+'" data-duration="'+(pd&&pd.duration?pd.duration:0)+'">&#8681; Retry</button></div>';
  } else if (dl) {
    action=buildProgressBlock(dl, isLive)
      +'<div class="card-actions">'
      +'<button class="btn-cancel" data-normurl="'+esc(normUrl)+'">&#9632; Cancel</button>'
      +'</div>';
  } else {
    var canDl=!s.probing&&!err;
    action='<div class="card-actions"><button class="btn-download'+(canDl?'':' disabled-btn')+'"'
      +(canDl?'':' disabled')
      +' data-normurl="'+esc(normUrl)+'" data-url="'+esc(url)+'"'
      +' data-duration="'+(pd&&pd.duration?pd.duration:0)+'">&#8681; Download</button></div>';
  }

  var title=esc(s.pageTitle||'Detected Stream');
  var shortUrl=esc(normUrl.replace(/^https?:\/\//,'').substring(0,58));
  var dlClass=dl?(dl.done?' done':dl.cancelled?' cancelled':' active'):'';
  return '<div class="stream-card'+dlClass+'" id="'+cid+'">'
    +'<div class="card-header"><div class="card-icon">&#128249;</div>'
    +'<div class="card-info"><div class="card-title">'+title+'</div>'
    +'<div class="card-url">'+shortUrl+'</div>'
    +'<div class="card-badges">'+badges+'</div></div></div>'
    +probe+action+'</div>';
}

// ── Download history card ──────────────────────────────────────────────────────
function buildDlCard(normUrl, dl) {
  var isLive=dl.is_live||false;
  var stateClass=dl.done?'done':dl.cancelled?'cancelled':dl.fatalError?'error':'active';
  var html='<div class="dl-card '+stateClass+'">'
    +'<div class="dl-card-header">'
    +'<div class="dl-card-title">'+esc(dl.pageTitle||'Stream')+'</div>'
    +'<div class="dl-card-time">'+timeSince(dl.startedAt||Date.now())+'</div>'
    +'</div>'
    +'<div class="dl-card-url">'+esc(normUrl.replace(/^https?:\/\//,'').substring(0,55))+'</div>';

  if (dl.done) {
    html+='<div class="done-banner"><div class="done-banner-left">&#10003; '+esc(dl.downloaded_str||'')+'</div>'
      +'<button class="btn-reveal">&#128193; Open Folder</button></div>';
  } else if (dl.cancelled) {
    html+='<div class="cancelled-banner">&#9632; Cancelled &mdash; '+esc(dl.downloaded_str||'0 B')+' downloaded</div>';
  } else if (dl.fatalError) {
    html+='<div class="error-banner">&#10060; '+esc(dl.fatalError)+'</div>';
  } else {
    html+=buildProgressBlock(dl, isLive)
      +'<div class="card-actions">'
      +'<button class="btn-cancel" data-normurl="'+esc(normUrl)+'">&#9632; Cancel</button>'
      +'</div>';
  }
  html+='</div>';
  return html;
}

// ── Render ─────────────────────────────────────────────────────────────────────
function renderStreams() {
  var el=document.getElementById('empty-state');
  var list=document.getElementById('streams-list');
  var actions=document.getElementById('stream-actions');
  if (!currentStreams||currentStreams.length===0) {
    el.style.display=''; list.style.display='none'; actions.style.display='none'; return;
  }
  el.style.display='none'; list.style.display=''; actions.style.display='';
  list.innerHTML=currentStreams.map(buildStreamCard).join('');
  attachStreamListeners(list);
}

function renderDownloads() {
  var el=document.getElementById('empty-downloads');
  var list=document.getElementById('downloads-list');
  var actions=document.getElementById('dl-actions');
  var entries=Object.entries(currentDownloads);
  if (entries.length===0) {
    el.style.display=''; list.style.display='none'; actions.style.display='none'; return;
  }
  el.style.display='none'; list.style.display=''; actions.style.display='';
  entries.sort(function(a,b) { return (b[1].startedAt||0)-(a[1].startedAt||0); });
  list.innerHTML=entries.map(function(e) { return buildDlCard(e[0],e[1]); }).join('');
  list.querySelectorAll('.btn-reveal').forEach(function(btn) {
    btn.addEventListener('click', function() { openFolder(); });
  });
  list.querySelectorAll('.btn-cancel').forEach(function(btn) {
    btn.addEventListener('click', function() { cancelDownload(btn.dataset.normurl); });
  });
}

function attachStreamListeners(list) {
  list.querySelectorAll('.variant-item').forEach(function(item) {
    item.addEventListener('click', function() {
      selectedVariants[item.dataset.normurl]=item.dataset.url;
      savePrefs(); loadData();
    });
  });
  list.querySelectorAll('.sel-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      selectedSizes[btn.dataset.normurl]=btn.dataset.size;
      savePrefs(); loadData();
    });
  });
  list.querySelectorAll('.btn-download:not([disabled])').forEach(function(btn) {
    btn.addEventListener('click', function() {
      startDownload(btn.dataset.normurl, btn.dataset.url, parseFloat(btn.dataset.duration||0));
    });
  });
  list.querySelectorAll('.btn-cancel').forEach(function(btn) {
    btn.addEventListener('click', function() { cancelDownload(btn.dataset.normurl); });
  });
  list.querySelectorAll('.btn-reveal').forEach(function(btn) {
    btn.addEventListener('click', function() { openFolder(); });
  });
  list.querySelectorAll('.btn-retry').forEach(function(btn) {
    btn.addEventListener('click', function() {
      chrome.runtime.sendMessage({ type: 'RE_PROBE', normUrl: btn.dataset.normurl }, function() { loadData(); });
    });
  });
}

// ── Data ───────────────────────────────────────────────────────────────────────
function loadData() {
  chrome.runtime.sendMessage({ type: 'GET_STREAMS' }, function(res) {
    if (chrome.runtime.lastError) return;
    currentStreams=(res&&res.streams)||[];
    currentDownloads=(res&&res.downloads)||{};
    renderStreams();
    renderDownloads();
  });
}

// ── Actions ────────────────────────────────────────────────────────────────────
function startDownload(normUrl, rawUrl, duration) {
  var variantUrl=selectedVariants[normUrl]||rawUrl;
  var sizeKey=selectedSizes[normUrl]||'original';
  var sizeOpt=SIZE_OPTIONS.find(function(o) { return o.key===sizeKey; });
  var sizeLimit=sizeOpt ? sizeOpt.limit : null;
  var filename='stream_'+Date.now()+'.mp4';
  var stream=currentStreams.find(function(s) { return (s.normUrl||s.url)===normUrl; });
  var pageTitle=stream ? stream.pageTitle : 'Stream';
  chrome.runtime.sendMessage({
    type: 'START_DOWNLOAD', normUrl: normUrl, url: rawUrl,
    variantUrl: variantUrl, filename: filename, sizeLimit: sizeLimit,
    pageTitle: pageTitle, selectedSize: sizeKey, duration: duration||0
  }, function() { loadData(); });
}

function cancelDownload(normUrl) {
  chrome.runtime.sendMessage({ type: 'CANCEL_DOWNLOAD', normUrl: normUrl }, function() { loadData(); });
}

function openFolder() {
  chrome.runtime.sendMessage({ type: 'OPEN_FOLDER' }, function(res) {
    if (res&&!res.ok) alert('Could not open folder. Is the backend running?');
  });
}

// ── Tabs ───────────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(function(btn) {
  btn.addEventListener('click', function() {
    document.querySelectorAll('.tab').forEach(function(t) { t.classList.remove('active'); });
    btn.classList.add('active');
    var tab=btn.dataset.tab;
    document.getElementById('tab-streams').style.display=(tab==='streams')?'':'none';
    document.getElementById('tab-downloads').style.display=(tab==='downloads')?'':'none';
  });
});

// ── Footer buttons ─────────────────────────────────────────────────────────────
document.getElementById('btn-refresh').addEventListener('click', function() { checkBackend(); loadData(); });
document.getElementById('btn-clear').addEventListener('click', function() {
  chrome.runtime.sendMessage({ type: 'CLEAR_STREAMS' }, function() { loadData(); });
});
document.getElementById('btn-open-folder').addEventListener('click', function() { openFolder(); });
document.getElementById('btn-clear-dl').addEventListener('click', function() {
  // Only clears finished/cancelled/errored downloads — leaves active ones alone
  chrome.runtime.sendMessage({ type: 'CLEAR_FINISHED_DOWNLOADS' }, function() { loadData(); });
});

// ── Init ───────────────────────────────────────────────────────────────────────
checkBackend();
loadData();
setInterval(loadData, 1800);
setInterval(checkBackend, 12000);
