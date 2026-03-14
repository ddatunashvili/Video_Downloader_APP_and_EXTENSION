// main.js — StreamCatch v5
const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const http  = require('http');
const https = require('https');
const fs    = require('fs');
const crypto = require('crypto');

const PORT         = 1399;
const BACKEND_URL  = `http://127.0.0.1:${PORT}`;
const DOWNLOADS_DIR = path.join(app.getPath('documents'), 'StreamCatch Downloads');
const USER_DATA    = app.getPath('userData');
const PREFS_FILE   = path.join(USER_DATA, 'prefs.json');

// ── Prefs (favorites, theme) persisted to disk ─────────────────────────────────
const DEFAULT_FAVS = [
  {name:'YouTube',   url:'https://www.youtube.com',   icon:'📺'},
  {name:'Twitch',    url:'https://www.twitch.tv',      icon:'🎮'},
  {name:'Vimeo',     url:'https://vimeo.com',          icon:'🎬'},
  {name:'Dailymotion',url:'https://www.dailymotion.com',icon:'▶️'},
  {name:'Rumble',    url:'https://rumble.com',          icon:'📡'},
  {name:'Reddit',    url:'https://www.reddit.com/r/videos',icon:'💬'},
  {name:'Odysee',    url:'https://odysee.com',          icon:'🌊'},
  {name:'BitChute',  url:'https://www.bitchute.com',    icon:'🔴'},
];
function loadPrefs() {
  try { return JSON.parse(fs.readFileSync(PREFS_FILE,'utf8')); }
  catch(e) { return { favorites: DEFAULT_FAVS, theme: 'purple', adblock: true }; }
}
function savePrefs(p) { try { fs.writeFileSync(PREFS_FILE, JSON.stringify(p,null,2)); } catch(e){} }

// ── FFmpeg ─────────────────────────────────────────────────────────────────────
function getFFmpeg() {
  for (const p of [
    path.join(process.cwd(),'ffmpeg.exe'),
    path.join(path.dirname(process.execPath),'ffmpeg.exe'),
    path.join(__dirname,'..','ffmpeg.exe'),
  ]) { if (fs.existsSync(p)) return p; }
  return 'ffmpeg';
}

if (!fs.existsSync(DOWNLOADS_DIR)) fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

let mainWin = null;
let detectedStreams = {};
let downloads = {};
let pollTimers = {};

// ── Ad blocker — block known ad/tracker domains ────────────────────────────────
const AD_PATTERNS = [
  /doubleclick\.net/i, /googlesyndication\.com/i, /googletagmanager\.com/i,
  /googletagservices\.com/i, /adservice\.google\./i, /amazon-adsystem\.com/i,
  /facebook\.net\/en_US\/fbevents/i, /analytics\.google\.com/i,
  /hotjar\.com/i, /scorecardresearch\.com/i, /quantserve\.com/i,
  /taboola\.com/i, /outbrain\.com/i, /criteo\.com/i, /pubmatic\.com/i,
  /rubiconproject\.com/i, /openx\.net/i, /adsafeprotected\.com/i,
  /moatads\.com/i, /adnxs\.com/i, /advertising\.com/i, /ads\.yahoo\.com/i,
  /ads\.twitter\.com/i, /static\.ads-twitter\.com/i, /pixel\.facebook\.com/i,
  /connect\.facebook\.net\/en_US\/fbevents/i,
];
let adBlockEnabled = true;

function hookWebRequests() {
  // Ad blocking
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, cb) => {
    if (adBlockEnabled) {
      const u = details.url;
      for (const pat of AD_PATTERNS) {
        if (pat.test(u)) { cb({ cancel: true }); return; }
      }
    }
    cb({});
  });

  // HLS stream detection
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, cb) => {
    const u = details.url;
    if (u.includes('.m3u8') && !u.endsWith('.ts') && !u.includes('.ts?')) {
      const wid = details.webContentsId;
      if (!detectedStreams[wid]) detectedStreams[wid] = {};
      const normUrl = normalizeUrl(u);
      const existing = detectedStreams[wid][normUrl];
      const isNew = !existing;
      detectedStreams[wid][normUrl] = {
        url: u, normUrl, pageTitle: existing?.pageTitle||'', probeData: null,
        probing: isNew, probeError: null,
        firstSeen: existing ? existing.firstSeen : Date.now()
      };
      if (isNew) {
        probeStream(wid, normUrl, u);
        if (mainWin && !mainWin.isDestroyed())
          mainWin.webContents.send('stream-detected', wid, normUrl, detectedStreams[wid][normUrl]);
      } else {
        detectedStreams[wid][normUrl].url = u;
      }
    }
    cb({ requestHeaders: details.requestHeaders });
  });
}

function normalizeUrl(u) {
  try { const p = new URL(u); return p.origin + p.pathname; } catch(e) { return u.split('?')[0]; }
}

function probeStream(wid, normUrl, rawUrl) {
  fetch(`${BACKEND_URL}/probe`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: rawUrl })
  }).then(r=>r.json()).then(data => {
    const cur = detectedStreams[wid]?.[normUrl];
    if (cur) { cur.probeData=data; cur.probing=false; if(data.error) cur.probeError=data.error; }
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('stream-probed', wid, normUrl, data);
  }).catch(err => {
    const cur = detectedStreams[wid]?.[normUrl];
    if (cur) { cur.probing=false; cur.probeError=err.message; }
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('stream-probe-error', wid, normUrl, err.message);
  });
}

// ── Node backend ──────────────────────────────────────────────────────────────
function startBackend() {
  const jobs = {};
  const fmt = {
    bytes(b) { b=parseInt(b)||0; if(b<=0) return '0 B'; if(b>=1073741824) return (b/1073741824).toFixed(2)+' GB'; if(b>=1048576) return (b/1048576).toFixed(1)+' MB'; if(b>=1024) return Math.round(b/1024)+' KB'; return b+' B'; },
    eta(s)   { s=Math.round(s); if(s<=0||s>604800) return '—'; if(s>=3600) return Math.floor(s/3600)+'h '+Math.floor((s%3600)/60)+'m'; if(s>=60) return Math.floor(s/60)+'m '+(s%60)+'s'; return s+'s'; },
    speed(b) { if(!b||b<=0) return '—'; if(b>=1048576) return (b/1048576).toFixed(1)+' MB/s'; if(b>=1024) return Math.round(b/1024)+' KB/s'; return Math.round(b)+' B/s'; },
    hms(t)   { const p=String(t||'').split(':'); if(p.length<3) return 0; return parseInt(p[0])*3600+parseInt(p[1])*60+parseFloat(p[2]); },
  };
  function fetchTxt(u) {
    return new Promise((res,rej) => {
      const mod=u.startsWith('https')?https:http;
      const r=mod.get(u,{headers:{'User-Agent':'Mozilla/5.0'}},resp=>{let d='';resp.on('data',c=>d+=c);resp.on('end',()=>res(d));});
      r.on('error',rej); r.setTimeout(10000,()=>{r.destroy();rej(new Error('timeout'));});
    });
  }
  function probeFF(url) {
    return new Promise(res => {
      const p=spawn(getFFmpeg(),['-i',url,'-hide_banner'],{stdio:'pipe'});
      let s=''; p.stderr.on('data',d=>s+=d.toString());
      p.on('close',()=>{
        const dm=s.match(/Duration: (\d+:\d+:\d+\.\d+)/);
        const vm=s.match(/Video: (\w+)/), am=s.match(/Audio: (\w+)/);
        res({duration:dm?fmt.hms(dm[1]):0, video_codec:vm?vm[1]:null, audio_codec:am?am[1]:null});
      });
      setTimeout(()=>{try{p.kill();}catch(e){}},12000);
    });
  }

  const server = http.createServer(async (req,res) => {
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Content-Type','application/json');
    if(req.method==='OPTIONS'){res.writeHead(200);res.end();return;}
    const pn = req.url.split('?')[0];
    let body='';
    if(req.method==='POST') await new Promise(r=>{req.on('data',c=>body+=c);req.on('end',r);});
    const d = body?JSON.parse(body):{};

    if(pn==='/health'){res.end(JSON.stringify({ok:true,port:PORT,dir:DOWNLOADS_DIR}));return;}

    if(pn==='/probe'){
      const u=d.url; if(!u){res.writeHead(400);res.end(JSON.stringify({error:'no url'}));return;}
      const r={duration:0,is_live:false,variants:[],max_bitrate:null,video_codec:null,audio_codec:null};
      try{
        const txt=await fetchTxt(u);
        const lines=txt.split('\n'), base=u.split('?')[0].split('/').slice(0,-1).join('/')+'/';
        let i=0;
        while(i<lines.length){
          if(lines[i].trim().startsWith('#EXT-X-STREAM-INF:')){
            const info=lines[i].trim().slice(18);
            const bm=info.match(/BANDWIDTH=(\d+)/),rm=info.match(/RESOLUTION=(\d+)x(\d+)/),cm=info.match(/CODECS="([^"]+)"/);
            i++;
            if(i<lines.length&&!lines[i].trim().startsWith('#')&&lines[i].trim()){
              let vu=lines[i].trim(); if(!vu.startsWith('http')) vu=base+vu;
              r.variants.push({url:vu,bandwidth:bm?parseInt(bm[1]):0,width:rm?parseInt(rm[1]):0,height:rm?parseInt(rm[2]):0,codecs:cm?cm[1]:''});
            }
          }
          i++;
        }
        r.variants.sort((a,b)=>b.bandwidth-a.bandwidth);
        if(r.variants.length) r.max_bitrate=r.variants[0].bandwidth;
      }catch(e){}
      const meta=await probeFF(u); Object.assign(r,meta); r.is_live=r.duration===0;
      res.end(JSON.stringify(r)); return;
    }

    if(pn==='/download'){
      const {url:su,filename,size_limit,duration:dh}=d;
      if(!su){res.writeHead(400);res.end(JSON.stringify({error:'no url'}));return;}
      const pid=crypto.randomUUID();
      const out=path.join(DOWNLOADS_DIR,pid.slice(0,8)+'_'+(filename||`stream_${Date.now()}.mp4`));
      jobs[pid]={percentage:0,speed_str:'—',downloaded_str:'0 B',downloaded_bytes:0,estimated_total_str:'—',eta_str:'—',time_elapsed:'00:00',is_live:false,done:false,error:null,cancelled:false,filePath:out,proc_pid:null};
      res.end(JSON.stringify({id:pid,filePath:out}));
      (async()=>{
        let dur=parseFloat(dh)||0;
        if(!dur){const m=await probeFF(su);dur=m.duration;jobs[pid].is_live=dur===0;}
        const ff=getFFmpeg();
        const cmd=['-y','-headers','User-Agent: Mozilla/5.0','-i',su,'-c','copy','-bsf:a','aac_adtstoasc'];
        if(size_limit&&parseInt(size_limit)>0) cmd.push('-fs',String(size_limit));
        cmd.push('-progress','pipe:1','-nostats',out);
        const proc=spawn(ff,cmd,{stdio:['ignore','pipe','ignore']});
        jobs[pid].proc_pid=proc.pid;
        let pb=0,pt=Date.now(),ss=[];
        proc.stdout.on('data',chunk=>{
          if(jobs[pid].cancelled){try{proc.kill('SIGTERM');}catch(e){}return;}
          chunk.toString().split('\n').forEach(line=>{
            const eq=line.indexOf('=');if(eq<0)return;
            const k=line.slice(0,eq).trim(),v=line.slice(eq+1).trim(),now=Date.now();
            if(k==='out_time'){jobs[pid].time_elapsed=v.split('.')[0];if(dur>0)jobs[pid].percentage=Math.min(Math.round(fmt.hms(v)/dur*100),99);}
            else if(k==='total_size'){
              const cur=parseInt(v)||0; jobs[pid].downloaded_bytes=cur; jobs[pid].downloaded_str=fmt.bytes(cur);
              const dt=(now-pt)/1000;
              if(dt>=0.5&&cur>pb){const sp=(cur-pb)/dt;ss.push(sp);if(ss.length>6)ss.shift();const avg=ss.reduce((a,b)=>a+b,0)/ss.length;jobs[pid].speed_str=fmt.speed(avg);const pct=jobs[pid].percentage;if(pct>2){const est=Math.round(cur*100/pct);jobs[pid].estimated_total_str=fmt.bytes(est);if(avg>0)jobs[pid].eta_str=fmt.eta((est-cur)/avg);}pb=cur;pt=now;}
            }
          });
        });
        proc.on('close',()=>{
          if(!jobs[pid].cancelled){jobs[pid].percentage=100;jobs[pid].done=true;try{const sz=fs.statSync(out).size;jobs[pid].downloaded_str=fmt.bytes(sz);jobs[pid].estimated_total_str=fmt.bytes(sz);jobs[pid].eta_str='Done';}catch(e){}}
          else{jobs[pid].done=true;}
          if(mainWin&&!mainWin.isDestroyed()) mainWin.webContents.send('download-update',pid,jobs[pid]);
        });
      })();
      return;
    }

    const cm=pn.match(/^\/cancel\/(.+)$/);
    if(cm&&req.method==='POST'){const j=jobs[cm[1]];if(!j){res.writeHead(404);res.end('{}');return;}j.cancelled=true;if(j.proc_pid){try{process.kill(j.proc_pid,'SIGTERM');}catch(e){}}res.end(JSON.stringify({ok:true}));return;}

    const sm=pn.match(/^\/status\/(.+)$/);
    if(sm){const j=jobs[sm[1]];if(!j){res.writeHead(404);res.end('{}');return;}res.end(JSON.stringify(j));return;}

    if(pn==='/open_folder'&&req.method==='POST'){shell.openPath(DOWNLOADS_DIR);res.end(JSON.stringify({ok:true}));return;}

    res.writeHead(404);res.end('{}');
  });
  server.listen(PORT,'127.0.0.1',()=>console.log(`[backend] port ${PORT} | ${DOWNLOADS_DIR}`));
}

// ── IPC ───────────────────────────────────────────────────────────────────────
ipcMain.handle('get-streams',(e,wid)=>detectedStreams[wid]?Object.values(detectedStreams[wid]):[]);
ipcMain.handle('clear-streams',(e,wid)=>{delete detectedStreams[wid];return true;});
ipcMain.handle('get-downloads',()=>downloads);
ipcMain.handle('clear-finished-downloads',()=>{Object.keys(downloads).forEach(k=>{if(downloads[k].done||downloads[k].cancelled||downloads[k].fatalError)delete downloads[k];});return true;});
ipcMain.handle('delete-download-file',async(e,normUrl)=>{
  const dl=downloads[normUrl]; if(!dl) return {ok:false};
  if(dl.filePath&&fs.existsSync(dl.filePath)){try{fs.unlinkSync(dl.filePath);}catch(err){return{ok:false,error:err.message};}}
  delete downloads[normUrl]; return {ok:true};
});
ipcMain.handle('start-download',async(e,opts)=>{
  const r=await fetch(`${BACKEND_URL}/download`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:opts.variantUrl,filename:opts.filename,size_limit:opts.sizeLimit,duration:opts.duration||0})});
  const data=await r.json();
  downloads[opts.normUrl]={...opts,jobId:data.id,filePath:data.filePath,status:'Starting...',percentage:0,done:false,cancelled:false,fatalError:null,speed_str:'—',downloaded_str:'0 B',estimated_total_str:'—',eta_str:'—',startedAt:Date.now()};
  startPoll(opts.normUrl,data.id);return data;
});
ipcMain.handle('cancel-download',async(e,normUrl)=>{
  const dl=downloads[normUrl];if(!dl||!dl.jobId)return{ok:false};
  dl.status='Cancelling...';
  try{await fetch(`${BACKEND_URL}/cancel/${dl.jobId}`,{method:'POST'});}catch(err){}
  return{ok:true};
});
ipcMain.handle('open-downloads-folder',()=>shell.openPath(DOWNLOADS_DIR));
ipcMain.handle('win-minimize',()=>mainWin?.minimize());
ipcMain.handle('win-maximize',()=>{if(!mainWin)return;mainWin.isMaximized()?mainWin.unmaximize():mainWin.maximize();});
ipcMain.handle('win-close',()=>mainWin?.close());
ipcMain.handle('get-prefs',()=>loadPrefs());
ipcMain.handle('save-prefs',(e,p)=>{savePrefs(p);adBlockEnabled=p.adblock!==false;return true;});
ipcMain.handle('set-adblock',(e,val)=>{adBlockEnabled=val;const p=loadPrefs();p.adblock=val;savePrefs(p);return true;});

function startPoll(normUrl,jobId){
  if(pollTimers[normUrl]) clearInterval(pollTimers[normUrl]);
  pollTimers[normUrl]=setInterval(async()=>{
    try{
      const r=await fetch(`${BACKEND_URL}/status/${jobId}`);
      const d=await r.json();
      const dl=downloads[normUrl];
      if(!dl){clearInterval(pollTimers[normUrl]);delete pollTimers[normUrl];return;}
      Object.assign(dl,{percentage:d.percentage||0,speed_str:d.speed_str||'—',downloaded_str:d.downloaded_str||'—',estimated_total_str:d.estimated_total_str||'—',eta_str:d.eta_str||'—',time_elapsed:d.time_elapsed||'00:00',is_live:d.is_live||false,done:d.done||false,cancelled:d.cancelled||false,filePath:d.filePath||dl.filePath,status:d.done?'Complete':d.cancelled?'Cancelled':'Downloading...'});
      if(d.error&&d.error!=='Cancelled') dl.fatalError=d.error;
      if(mainWin&&!mainWin.isDestroyed()) mainWin.webContents.send('download-update',normUrl,dl);
      if(d.done||d.cancelled||d.error){clearInterval(pollTimers[normUrl]);delete pollTimers[normUrl];}
    }catch(e){clearInterval(pollTimers[normUrl]);delete pollTimers[normUrl];}
  },900);
}

// ── Init ──────────────────────────────────────────────────────────────────────
app.whenReady().then(()=>{
  const prefs=loadPrefs(); adBlockEnabled=prefs.adblock!==false;
  startBackend(); hookWebRequests();
  setTimeout(()=>{
    mainWin=new BrowserWindow({
      width:1360,height:840,minWidth:920,minHeight:600,
      frame:false,backgroundColor:'#0d0d14',
      webPreferences:{nodeIntegration:false,contextIsolation:true,preload:path.join(__dirname,'preload.js'),webviewTag:true,webSecurity:true},
      show:false
    });
    mainWin.loadFile(path.join(__dirname,'..','renderer','index.html'));
    mainWin.once('ready-to-show',()=>mainWin.show());
    mainWin.on('closed',()=>{mainWin=null;app.quit();});
  },800);
});
app.on('window-all-closed',()=>app.quit());
