import os, time, uuid, threading, subprocess, re, platform, signal
from flask import Flask, request, jsonify
from flask_cors import CORS
app = Flask(__name__)
CORS(app)
PORT = 1299
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DOWNLOAD_DIR = os.path.join(BASE_DIR, chr(100)+chr(111)+chr(119)+chr(110)+chr(108)+chr(111)+chr(97)+chr(100)+chr(115))
os.makedirs(DOWNLOAD_DIR, exist_ok=True)
jobs = {}

def parse_time(t):
    try:
        h,m,s = t.split(chr(58))
        return int(h)*3600+int(m)*60+float(s)
    except: return 0

def fmt_bytes(b):
    try:
        b=int(b)
        if b<=0: return chr(48)+chr(32)+chr(66)
        if b>=1073741824: return f"{b/1073741824:.2f} GB"
        if b>=1048576: return f"{b/1048576:.1f} MB"
        if b>=1024: return f"{b/1024:.0f} KB"
        return f"{b} B"
    except: return chr(8212)

def fmt_speed(bps):
    try:
        b=float(bps)
        if b<=0: return chr(8212)
        if b>=1048576: return f"{b/1048576:.1f} MB/s"
        if b>=1024: return f"{b/1024:.0f} KB/s"
        return f"{b:.0f} B/s"
    except: return chr(8212)

def fmt_eta(s):
    try:
        s=int(s)
        if s<=0 or s>604800: return chr(8212)
        if s>=3600: return f"{s//3600}h {(s%3600)//60}m"
        if s>=60: return f"{s//60}m {s%60}s"
        return f"{s}s"
    except: return chr(8212)

def parse_m3u8(url):
    import urllib.request
    try:
        req = urllib.request.Request(url, headers={"User-Agent":"Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            content = resp.read().decode("utf-8", errors="replace")
        lines = content.splitlines()
        variants = []
        base = url.rsplit("/",1)[0]+"/"
        i=0
        while i<len(lines):
            line=lines[i]
            if line.startswith("#EXT-X-STREAM-INF:"):
                info=line[18:]
                bw,w,h,codecs=0,0,0,""
                m=re.search(r"BANDWIDTH=(\d+)",info)
                if m: bw=int(m.group(1))
                m=re.search(r"RESOLUTION=(\d+)x(\d+)",info)
                if m: w,h=int(m.group(1)),int(m.group(2))
                m=re.search(r'CODECS="([^"]+)"',info)
                if m: codecs=m.group(1)
                i+=1
                if i<len(lines) and not lines[i].startswith("#"):
                    vu=lines[i].strip()
                    if not vu.startswith("http"): vu=base+vu
                    variants.append({"url":vu,"bandwidth":bw,"width":w,"height":h,"codecs":codecs})
            i+=1
        variants.sort(key=lambda x:x["bandwidth"],reverse=True)
        return variants
    except: return []

@app.route(chr(47)+chr(104)+chr(101)+chr(97)+chr(108)+chr(116)+chr(104))

@app.route("/health")
def health(): return jsonify({"ok":True,"port":PORT,"download_dir":DOWNLOAD_DIR})

@app.route("/probe", methods=["POST"])
def probe():
    url = request.json.get("url")
    if not url: return jsonify({"error":"No URL"}), 400
    result = {"duration":0,"is_live":False,"variants":[],"max_bitrate":None,"video_codec":None,"audio_codec":None}
    try:
        variants = parse_m3u8(url)
        result["variants"] = variants
        if variants: result["max_bitrate"] = variants[0]["bandwidth"]
        r = subprocess.run(["ffmpeg","-i",url,"-hide_banner"], capture_output=True, text=True, timeout=12)
        out = r.stderr
        m = re.search(r"Duration: (\d+:\d+:\d+\.\d+)", out)
        if m: result["duration"] = parse_time(m.group(1))
        result["is_live"] = result["duration"] == 0
        m = re.search(r"Video: (\w+)", out)
        if m: result["video_codec"] = m.group(1)
        m = re.search(r"Audio: (\w+)", out)
        if m: result["audio_codec"] = m.group(1)
    except subprocess.TimeoutExpired: result["error"] = "Probe timed out"
    except Exception as e: result["error"] = str(e)
    return jsonify(result)

@app.route("/download", methods=["POST"])
def download():
    data = request.json
    url = data.get("url")
    filename = data.get("filename", f"stream_{int(time.time())}.mp4")
    size_limit = data.get("size_limit")
    duration_hint = data.get("duration", 0)
    if not url: return jsonify({"error":"No URL"}), 400
    pid = str(uuid.uuid4())
    output_file = os.path.join(DOWNLOAD_DIR, f"{pid[:8]}_{filename}")
    jobs[pid] = {
        "percentage": 0, "speed_str": chr(8212), "downloaded_str": "0 B",
        "downloaded_bytes": 0, "estimated_total_str": chr(8212),
        "eta_str": chr(8212), "time_elapsed": "00:00", "is_live": False,
        "done": False, "error": None, "cancelled": False,
        "filePath": output_file, "proc_pid": None
    }
    def run():
        duration = float(duration_hint) if duration_hint else 0
        if not duration:
            try:
                pr = subprocess.run(["ffmpeg","-i",url,"-hide_banner"], capture_output=True, text=True, timeout=15)
                m = re.search(r"Duration: (\d+:\d+:\d+\.\d+)", pr.stderr)
                if m: duration = parse_time(m.group(1))
                jobs[pid]["is_live"] = duration == 0
            except: pass
        cmd = ["ffmpeg","-y","-headers","User-Agent: Mozilla/5.0","-i",url,"-c","copy","-bsf:a","aac_adtstoasc"]
        if size_limit and int(size_limit) > 0: cmd += ["-fs", str(int(size_limit))]
        cmd += ["-progress","pipe:1","-nostats",output_file]
        try:
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            jobs[pid]["proc_pid"] = proc.pid
        except FileNotFoundError:
            jobs[pid]["error"] = "FFmpeg not found"
            jobs[pid]["done"] = True; return
        prev_bytes, prev_time = 0, time.time()
        speed_samples = []
        while True:
            line = proc.stdout.readline()
            if not line:
                if proc.poll() is not None: break
                continue
            if jobs[pid].get("cancelled"):
                try: proc.terminate(); proc.wait(timeout=3)
                except:
                    try: proc.kill()
                    except: pass
                jobs[pid]["done"] = True; jobs[pid]["error"] = "Cancelled"; return
            line = line.strip()
            if "=" not in line: continue
            k,v = line.split("=",1); v=v.strip()
            now = time.time()
            if k=="out_time":
                jobs[pid]["time_elapsed"] = v.split(".")[0]
                if duration>0: jobs[pid]["percentage"] = min(int(parse_time(v)/duration*100),99)
            elif k=="total_size":
                try:
                    cur=int(v)
                    jobs[pid]["downloaded_bytes"] = cur
                    jobs[pid]["downloaded_str"] = fmt_bytes(cur)
                    dt = now-prev_time
                    if dt >= 0.5 and cur > prev_bytes:
                        spd = (cur-prev_bytes)/dt
                        speed_samples.append(spd)
                        if len(speed_samples)>6: speed_samples.pop(0)
                        avg = sum(speed_samples)/len(speed_samples)
                        jobs[pid]["speed_str"] = fmt_speed(avg)
                        pct = jobs[pid]["percentage"]
                        if pct>2:
                            est = int(cur*100/pct)
                            jobs[pid]["estimated_total_str"] = fmt_bytes(est)
                            rem = est-cur
                            if avg>0: jobs[pid]["eta_str"] = fmt_eta(rem/avg)
                        prev_bytes=cur; prev_time=now
                except: pass
            elif k=="progress" and v=="end": break
        if not jobs[pid].get("cancelled"):
            jobs[pid]["percentage"]=100; jobs[pid]["done"]=True
            try:
                fs=os.path.getsize(output_file)
                jobs[pid]["downloaded_str"]=fmt_bytes(fs)
                jobs[pid]["estimated_total_str"]=fmt_bytes(fs)
                jobs[pid]["eta_str"]="Done"
            except: pass
    threading.Thread(target=run, daemon=True).start()
    return jsonify({"id":pid,"filePath":output_file})

@app.route("/cancel/<pid>", methods=["POST"])
def cancel(pid):
    if pid not in jobs: return jsonify({"error":"not found"}), 404
    jobs[pid]["cancelled"] = True
    ppid = jobs[pid].get("proc_pid")
    if ppid:
        try: os.kill(ppid, signal.SIGTERM)
        except: pass
    return jsonify({"ok":True})

@app.route("/status/<pid>")
def status(pid):
    if pid not in jobs: return jsonify({"error":"not found"}), 404
    j=jobs[pid]
    return jsonify({
        "percentage":          j.get("percentage",0),
        "speed_str":           j.get("speed_str",chr(8212)),
        "downloaded_str":      j.get("downloaded_str",chr(8212)),
        "estimated_total_str": j.get("estimated_total_str",chr(8212)),
        "eta_str":             j.get("eta_str",chr(8212)),
        "time_elapsed":        j.get("time_elapsed","00:00"),
        "is_live":             j.get("is_live",False),
        "done":                j.get("done",False),
        "cancelled":           j.get("cancelled",False),
        "error":               j.get("error"),
        "filePath":            j.get("filePath"),
    })

@app.route("/open_folder", methods=["POST"])
def open_folder():
    try:
        s=platform.system()
        if s=="Windows": os.startfile(DOWNLOAD_DIR)
        elif s=="Darwin": subprocess.Popen(["open",DOWNLOAD_DIR])
        else:
            for cmd in ["xdg-open","nautilus","dolphin","thunar"]:
                try: subprocess.Popen([cmd,DOWNLOAD_DIR]); break
                except FileNotFoundError: continue
        return jsonify({"ok":True,"path":DOWNLOAD_DIR})
    except Exception as e: return jsonify({"ok":False,"error":str(e)}),500

if __name__=="__main__":
    print("="*52)
    print(f"  HLS Catcher Backend  Port {PORT}")
    print(f"  Downloads: {DOWNLOAD_DIR}")
    print("="*52)
    app.run(debug=False, threaded=True, port=PORT, host="127.0.0.1")
