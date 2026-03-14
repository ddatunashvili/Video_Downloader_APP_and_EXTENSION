// popup.js - Fixed version
const BACKEND = "http://localhost:5001";
let activeDownloads = {}, pollTimers = {}, selectedVariants = {};

async function checkBackend() {
  const dot = document.getElementById("backend-dot");
  const st = document.getElementById("backend-status");
  dot.className = "dot checking";
  try {
    const r = await fetch(BACKEND + "/health", { signal: AbortSignal.timeout(2500) });
    if (r.ok) { dot.className = "dot online"; st.textContent = "Backend online"; }
    else throw new Error();
  } catch { dot.className = "dot"; st.textContent = "Backend offline - run: python3 server.py"; }
}

function fmtBr(bps) {
  if (!bps || bps <= 0) return "?";
  if (bps > 1e6) return (bps/1e6).toFixed(1)+" Mbps";
  return Math.round(bps/1e3)+" kbps";
}
function fmtDur(s) {
  if (!s||s<=0) return null;
  const h=Math.floor(s/3600), m=Math.floor((s%3600)/60), sec=Math.floor(s%60);
  if(h>0) return h+"h "+m+"m";
  if(m>0) return m+"m "+sec+"s";
  return sec+"s";
}
function resLabel(w,h){
  if(!w&&!h) return"Audio";
  if(h>=2160) return"4K"; if(h>=1440) return"2K"; if(h>=1080) return"1080p";
  if(h>=720) return"720p"; if(h>=480) return"480p"; if(h>=360) return"360p";
  return h?h+"p":(w?w+"w":"SD");
}
function cardId(nu){
  let h=0; for(let i=0;i<nu.length;i++) h=(Math.imul(31,h)+nu.charCodeAt(i))|0;
  return "c"+Math.abs(h).toString(36);
}
function esc(s){ return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }

function buildCard(s) {
  var pd=s.probeData,isLive=pd&&pd.is_live,url=s.url;
  var normUrl=s.normUrl||url,cid=cardId(normUrl),err=s.probeError;
  var badges="";
  if(isLive) badges+="<span class=badge-live>LIVE</span>";
  else if(pd&&!err) badges+="<span class=badge-vod>VOD</span>";
  var probe="";
  if(s.probing){
    probe="<div class=probing-state><div class=spinner></div>Analyzing...</div>";
  } else if(err){
    probe="<div class=probe-error><p>"+esc(err)+"</p><button class=btn-retry data-normurl="+normUrl+">Retry</button></div>";
  } else if(pd){
    var vars=pd.variants||[],maxBr=pd.max_bitrate,vc=pd.video_codec||(vars.length>0?"HLS":"");
    probe+="<div class=probe-info>"
     +"<div class=probe-stat><div class=probe-stat-label>Levels</div><div class=probe-stat-value>"+(vars.length||"1")+"</div></div>"
     +"<div class=probe-stat><div class=probe-stat-label>Max Rate</div><div class=probe-stat-value>"+fmtBr(maxBr)+"</div></div>"
     +"<div class=probe-stat><div class=probe-stat-label>Codec</div><div class=probe-stat-value>"+(vc||"HLS")+"</div></div></div>";
    if(vars.length>0){
      if(!selectedVariants[normUrl]) selectedVariants[normUrl]=vars[0].url||url;
      probe+="<div class=variants-section><div class=variants-label>Select Quality</div><div class=variants-list>";
      vars.forEach(function(v,i){
        var vu=v.url||url,isSel=selectedVariants[normUrl]===vu||(i===0&&!selectedVariants[normUrl]);
        var rl=resLabel(v.width,v.height),rt=(v.width&&v.height)?v.width+"x"+v.height:"Audio";
        var br=fmtBr(v.bandwidth),codec=v.codecs?v.codecs.split(",")[0].split(".")[0]:"";
        probe+="<div class=variant-item"+(isSel?" selected":"")+" data-url="+vu+" data-normurl="+normUrl+">"
          +"<div class=variant-left><div class=res-pill>"+rl+"</div>"
          +"<div class=variant-details><div class=variant-res>"+rt+"</div>"
          +"<div class=variant-bitrate>"+br+(codec?" - "+codec:"")+"</div></div></div>"
          +"<span class=variant-check>&#10003;</span></div>";
      });
      probe+="</div></div>";
    } else { probe+="<div class=probe-single>Single stream ready to download</div>"; }
  }
// action
  var dl=activeDownloads[normUrl],action="";
  if(dl&&dl.done){action="<div class=done-banner>Done!</div>";}
  else if(dl){var pct=dl.percentage||0;action="<div class=download-progress><div class=progress-track><div class=progress-fill style=width:"+pct+"%></div></div><div class=progress-stats><span>Speed: "+dl.speed+"</span><span>Size: "+dl.size+"</span></div></div>";}
  else {var canDl=!s.probing&&!err;action="<div class=card-actions><button class=btn-download"+(canDl?" onClick=1":" disabled")+" data-normurl="+normUrl+" data-url="+url+">Download</button></div>";}
  var title=esc(s.pageTitle||"Stream");
  var su=esc(normUrl.replace(/https?:\/\//,"").substring(0,62));
  return "<div class=stream-card id="+cid+"><div class=card-header><div class=card-icon>&#128249;</div><div class=card-info><div class=card-title>"+title+"</div><div class=card-url>"+su+"</div><div class=card-badges>"+badges+"</div></div></div>"+probe+action+"</div>";
}

function render(streams){
  var el=document.getElementById("empty-state"),list=document.getElementById("streams-list");
  if(!streams||streams.length===0){el.style.display="";list.style.display="none";return;}
  el.style.display="none";list.style.display="";
  list.innerHTML=streams.map(buildCard).join("");
  list.querySelectorAll(".variant-item").forEach(function(item){
    item.addEventListener("click",function(){
      selectedVariants[item.dataset.normurl]=item.dataset.url;
      loadStreams();
    });
  });
  list.querySelectorAll(".btn-download:not([disabled])").forEach(function(btn){
    btn.addEventListener("click",function(){startDownload(btn.dataset.normurl,btn.dataset.url);});
  });
  list.querySelectorAll(".btn-retry").forEach(function(btn){
    btn.addEventListener("click",function(){
      chrome.runtime.sendMessage({type:"RE_PROBE",normUrl:btn.dataset.normurl},function(){loadStreams();});
    });
  });
}

function loadStreams(){chrome.runtime.sendMessage({type:"GET_STREAMS"},function(res){if(!chrome.runtime.lastError)render(res?res.streams:[]);});}

function startDownload(normUrl,rawUrl){var variantUrl=selectedVariants[normUrl]||rawUrl;var filename="stream_"+Date.now()+".mp4";activeDownloads[normUrl]={status:"Starting...",speed:"x",size:"0 MB",time:"00:00",percentage:0,done:false};loadStreams();chrome.runtime.sendMessage({type:"START_DOWNLOAD",url:variantUrl,filename:filename},function(res){if(!res||!res.ok){activeDownloads[normUrl]={status:"Error: "+(res&&res.error?res.error:"failed"),done:true};loadStreams();return;}pollProgress(normUrl,res.id);});}

function pollProgress(n,j){if(pollTimers[n])clearInterval(pollTimers[n]);pollTimers[n]=setInterval(function(){chrome.runtime.sendMessage({type:"GET_PROGRESS",id:j},function(d){if(!d)return;activeDownloads[n]={status:d.done?"Complete":"Downloading",speed:d.speed||"x",size:d.size||"0",time:d.time||"0",percentage:d.percentage||0,done:d.done||false};if(d.done||d.error)clearInterval(pollTimers[n]);loadStreams();});},700);}

document.getElementById("btn-refresh").addEventListener("click",function(){checkBackend();loadStreams();});
document.getElementById("btn-clear").addEventListener("click",function(){chrome.runtime.sendMessage({type:"CLEAR_STREAMS"},function(){activeDownloads={};loadStreams();});});
checkBackend();
loadStreams();
setInterval(loadStreams,2500);
