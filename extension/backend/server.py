import os, time, uuid, json, threading, subprocess, re
from flask import Flask, request, jsonify
from flask_cors import CORS
app = Flask(__name__)
CORS(app)
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DOWNLOAD_DIR = os.path.join(BASE_DIR, chr(100)+chr(111)+chr(119)+chr(110)+chr(108)+chr(111)+chr(97)+chr(100)+chr(115))
os.makedirs(DOWNLOAD_DIR, exist_ok=True)
jobs = {}

def parse_time(t):
    try:
        h,m,s = t.split(":")
        return int(h)*3600+int(m)*60+float(s)
    except: return 0

def human_size(b):
    try:
        b=int(b)
        if b>1073741824: return f"{b/1073741824:.2f} GB"
        return f"{b/1048576:.1f} MB"
    except: return "0 MB"

@app.route("/health")
def health(): return jsonify({"ok": True})


def parse_m3u8(url):
    import urllib.request
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            content = resp.read().decode("utf-8", errors="replace")
        lines = content.splitlines()
        variants = []
        base = url.rsplit("/", 1)[0] + "/"
        i = 0
        while i < len(lines):
            line = lines[i]
            if line.startswith("#EXT-X-STREAM-INF:"):
                info = line[18:]
                bw, w, h, codecs = 0, 0, 0, ""
                m = re.search(r"BANDWIDTH=(\d+)", info)
                if m: bw = int(m.group(1))
                m = re.search(r"RESOLUTION=(\d+)x(\d+)", info)
                if m: w, h = int(m.group(1)), int(m.group(2))
                m = re.search(r'CODECS="([^"]+)"', info)
                if m: codecs = m.group(1)
                i += 1
                if i < len(lines) and not lines[i].startswith("#"):
                    vu = lines[i].strip()
                    if not vu.startswith("http"): vu = base + vu
                    variants.append({"url": vu, "bandwidth": bw, "width": w, "height": h, "codecs": codecs})
            i += 1
        variants.sort(key=lambda x: x["bandwidth"], reverse=True)
        return variants
    except:
        return []

@app.route("/probe", methods=["POST"])
def probe():
    url = request.json.get("url")
    if not url:
        return jsonify({"error": "No URL"}), 400
    result = {"duration": 0, "is_live": False, "variants": [], "max_bitrate": None,
              "video_codec": None, "audio_codec": None}
    try:
        variants = parse_m3u8(url)
        result["variants"] = variants
        if variants:
            result["max_bitrate"] = variants[0]["bandwidth"]
        r = subprocess.run(["ffmpeg", "-i", url, "-hide_banner"],
                           capture_output=True, text=True, timeout=12)
        out = r.stderr
        m = re.search(r"Duration: (\d+:\d+:\d+\.\d+)", out)
        if m:
            result["duration"] = parse_time(m.group(1))
        result["is_live"] = result["duration"] == 0
        m = re.search(r"Video: (\w+)", out)
        if m: result["video_codec"] = m.group(1)
        m = re.search(r"Audio: (\w+)", out)
        if m: result["audio_codec"] = m.group(1)
    except Exception as e:
        result["error"] = str(e)
    return jsonify(result)

@app.route("/download", methods=["POST"])
def download():
    data = request.json
    url = data.get("url")
    filename = data.get("filename", f"stream_{int(time.time())}.mp4")
    if not url:
        return jsonify({"error": "No URL"}), 400
    pid = str(uuid.uuid4())
    output_file = os.path.join(DOWNLOAD_DIR, f"{pid[:8]}_{filename}")
    jobs[pid] = {"percentage": 0, "speed": "0x", "size": "0 MB", "time": "00:00",
                 "is_live": False, "done": False, "error": None}

    def run():
        duration = 0
        try:
            pr = subprocess.run(["ffmpeg", "-i", url, "-hide_banner"],
                                capture_output=True, text=True, timeout=15)
            m = re.search(r"Duration: (\d+:\d+:\d+\.\d+)", pr.stderr)
            if m: duration = parse_time(m.group(1))
            jobs[pid]["is_live"] = duration == 0
        except: pass

        cmd = ["ffmpeg", "-y", "-headers", "User-Agent: Mozilla/5.0",
               "-i", url, "-c", "copy", "-bsf:a", "aac_adtstoasc",
               "-progress", "pipe:1", "-nostats", output_file]
        try:
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, text=True)
        except FileNotFoundError:
            jobs[pid]["error"] = "FFmpeg not found"
            jobs[pid]["done"] = True
            return

        while True:
            line = proc.stdout.readline()
            if not line:
                if proc.poll() is not None: break
                continue
            line = line.strip()
            if "=" not in line: continue
            k, v = line.split("=", 1)
            if k == "out_time":
                if duration > 0:
                    cur = parse_time(v)
                    jobs[pid]["percentage"] = min(int(cur/duration*100), 99)
                jobs[pid]["time"] = v.split(".")[0]
            elif k == "total_size":
                jobs[pid]["size"] = human_size(v)
            elif k == "speed":
                jobs[pid]["speed"] = v.strip()
            elif k == "progress" and v.strip() == "end":
                break

        jobs[pid]["percentage"] = 100
        jobs[pid]["done"] = True

    threading.Thread(target=run, daemon=True).start()
    return jsonify({"id": pid})

@app.route("/status/<pid>")
def status(pid):
    if pid not in jobs:
        return jsonify({"error": "Job not found"}), 404
    return jsonify(jobs[pid])

if __name__ == "__main__":
    print(f"HLS Downloader Backend")
    print(f"Downloads -> {DOWNLOAD_DIR}")
    app.run(debug=False, threaded=True, port=5001)
