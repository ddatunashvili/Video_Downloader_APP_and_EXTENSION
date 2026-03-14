import os
import time
import uuid
import json
import threading
import subprocess
import signal
from flask import Flask, request, render_template_string, Response, jsonify

app = Flask(__name__)

# --- CONFIGURATION ---
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DOWNLOAD_DIR = os.path.join(BASE_DIR, "downloads")
FFMPEG_BINARY = "ffmpeg"  # Ensure ffmpeg is in your system PATH
os.makedirs(DOWNLOAD_DIR, exist_ok=True)

# Global dictionary to store progress
# Structure: { pid: { 'percentage': int, 'speed': str, 'status': str, 'done': bool, 'is_live': bool } }
jobs = {}

# --- HTML & CSS TEMPLATE ---
HTML_TEMPLATE = """
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Pro HLS Downloader</title>
    <style>
        :root {
            --bg: #121212;
            --card: #1e1e1e;
            --text: #e0e0e0;
            --accent: #00d4ff;
            --success: #00ff9d;
            --border: #333;
        }
        body {
            font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            background-color: var(--bg);
            color: var(--text);
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
            margin: 0;
        }
        .container {
            background-color: var(--card);
            padding: 2rem;
            border-radius: 12px;
            box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            width: 100%;
            max-width: 600px;
            border: 1px solid var(--border);
        }
        h2 { margin-top: 0; text-align: center; color: var(--accent); }
        
        .input-group { position: relative; margin-bottom: 1.5rem; }
        
        input[type="text"] {
            width: 100%;
            padding: 12px 15px;
            background: #2a2a2a;
            border: 1px solid #444;
            border-radius: 6px;
            color: white;
            font-size: 16px;
            box-sizing: border-box;
            outline: none;
            transition: border-color 0.3s;
        }
        input[type="text"]:focus { border-color: var(--accent); }
        
        button {
            width: 100%;
            padding: 12px;
            background: var(--accent);
            color: #000;
            border: none;
            border-radius: 6px;
            font-size: 16px;
            font-weight: bold;
            cursor: pointer;
            transition: transform 0.1s, opacity 0.2s;
        }
        button:hover { opacity: 0.9; }
        button:active { transform: scale(0.98); }
        button:disabled { background: #555; cursor: not-allowed; }

        /* Progress Area */
        #progress-container {
            margin-top: 2rem;
            display: none; /* Hidden by default */
            background: #252525;
            padding: 15px;
            border-radius: 8px;
        }

        .status-header { display: flex; justify-content: space-between; margin-bottom: 5px; font-size: 0.9rem;}
        
        .progress-track {
            width: 100%;
            height: 10px;
            background: #444;
            border-radius: 5px;
            overflow: hidden;
            margin-bottom: 10px;
        }
        
        .progress-fill {
            height: 100%;
            background: var(--success);
            width: 0%;
            transition: width 0.3s ease;
            box-shadow: 0 0 10px rgba(0, 255, 157, 0.4);
        }

        /* Indeterminate state for Live streams */
        .progress-fill.indeterminate {
            width: 100%;
            background: linear-gradient(90deg, #444 0%, var(--accent) 50%, #444 100%);
            background-size: 200% 100%;
            animation: loading 1.5s infinite linear;
        }

        @keyframes loading {
            0% { background-position: 200% 0; }
            100% { background-position: -200% 0; }
        }

        .stats {
            display: grid;
            grid-template-columns: 1fr 1fr 1fr;
            gap: 10px;
            font-size: 0.85rem;
            color: #aaa;
            text-align: center;
        }
        .stat-item span { display: block; color: #fff; font-weight: bold; font-size: 1rem; }

        #error-msg { color: #ff5555; margin-top: 10px; text-align: center; display: none; }
        #success-msg { color: var(--success); margin-top: 10px; text-align: center; display: none; font-weight: bold;}
    </style>
</head>
<body>

<div class="container">
    <h2>HLS Downloader</h2>
    <form id="dl-form">
        <div class="input-group">
            <input type="text" id="url" placeholder="Paste .m3u8 URL here..." required autocomplete="off">
        </div>
        <button type="submit" id="btn-submit">Start Download</button>
    </form>

    <div id="error-msg"></div>

    <div id="progress-container">
        <div class="status-header">
            <span id="status-text">Initializing...</span>
            <span id="percent-text">0%</span>
        </div>
        
        <div class="progress-track">
            <div class="progress-fill" id="p-bar"></div>
        </div>

        <div class="stats">
            <div class="stat-item">Speed<span id="stat-speed">0x</span></div>
            <div class="stat-item">Size<span id="stat-size">0 MB</span></div>
            <div class="stat-item">Time<span id="stat-time">00:00</span></div>
        </div>
        <div id="success-msg">Download Complete!</div>
    </div>
</div>

<script>
    const form = document.getElementById('dl-form');
    const btn = document.getElementById('btn-submit');
    const pContainer = document.getElementById('progress-container');
    const pBar = document.getElementById('p-bar');
    const statusText = document.getElementById('status-text');
    const percentText = document.getElementById('percent-text');
    const errDiv = document.getElementById('error-msg');
    const successDiv = document.getElementById('success-msg');
    
    // Stats elements
    const statSpeed = document.getElementById('stat-speed');
    const statSize = document.getElementById('stat-size');
    const statTime = document.getElementById('stat-time');

    form.onsubmit = async (e) => {
        e.preventDefault();
        
        // Reset UI
        btn.disabled = true;
        errDiv.style.display = 'none';
        successDiv.style.display = 'none';
        pContainer.style.display = 'block';
        pBar.style.width = '0%';
        pBar.classList.remove('indeterminate');
        statusText.innerText = "Starting...";
        
        const url = document.getElementById('url').value;

        try {
            const res = await fetch("/", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({url: url})
            });

            const data = await res.json();
            
            if (!res.ok) throw new Error(data.error || "Failed to start");
            
            const pid = data.id;
            startEventSource(pid);

        } catch (err) {
            showError(err.message);
            btn.disabled = false;
        }
    };

    function startEventSource(pid) {
        const evt = new EventSource("/progress/" + pid);
        
        evt.onmessage = (e) => {
            const data = JSON.parse(e.data);
            
            if (data.error) {
                evt.close();
                showError(data.error);
                btn.disabled = false;
                return;
            }

            // Update Stats
            statSpeed.innerText = data.speed;
            statSize.innerText = data.size;
            statTime.innerText = data.time;

            if (data.is_live) {
                // Live Stream Mode
                pBar.classList.add('indeterminate');
                percentText.innerText = "LIVE";
                statusText.innerText = "Recording Live Stream...";
            } else {
                // VOD Mode
                pBar.classList.remove('indeterminate');
                pBar.style.width = data.percentage + "%";
                percentText.innerText = data.percentage + "%";
                statusText.innerText = "Downloading...";
            }

            if (data.done) {
                evt.close();
                btn.disabled = false;
                pBar.style.width = "100%";
                pBar.classList.remove('indeterminate');
                statusText.innerText = "Finished";
                successDiv.style.display = 'block';
            }
        };

        evt.onerror = () => {
            evt.close();
            btn.disabled = false;
            // Only show error if we didn't finish cleanly
            if(statusText.innerText !== "Finished") {
                showError("Lost connection to server.");
            }
        };
    }

    function showError(msg) {
        errDiv.innerText = msg;
        errDiv.style.display = 'block';
        pContainer.style.display = 'none';
    }
</script>
</body>
</html>
"""

def parse_time_str(time_str):
    """Converts HH:MM:SS.ms to seconds"""
    try:
        if "N/A" in time_str: return 0
        h, m, s = time_str.split(':')
        return int(h) * 3600 + int(m) * 60 + float(s)
    except:
        return 0

def human_size(bytes_int):
    """Converts bytes to MB/GB"""
    try:
        bytes_int = int(bytes_int)
        if bytes_int > 1024*1024*1024:
            return f"{bytes_int / (1024**3):.2f} GB"
        else:
            return f"{bytes_int / (1024**2):.1f} MB"
    except:
        return "0 MB"

def run_ffmpeg_process(url, output_path, pid):
    """
    Runs FFmpeg using -progress pipe:1 which outputs machine-readable
    key=value pairs.
    """
    
    # Check if this is likely a live stream or VOD
    # We run a quick probe or just assume VOD first.
    # The progress parser will switch to 'live' mode if Total Duration is missing.

    cmd = [
        FFMPEG_BINARY,
        "-y",
        "-headers", "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)", # Helps with 403 errors
        "-i", url,
        "-c", "copy",
        "-bsf:a", "aac_adtstoasc",
        "-progress", "pipe:1",  # Send machine-readable progress to STDOUT
        "-nostats",             # Turn off normal terminal bar
        output_path
    ]

    try:
        # bufsize=0 and universal_newlines=True are crucial for real-time reading
        process = subprocess.Popen(
            cmd, 
            stdout=subprocess.PIPE, 
            stderr=subprocess.PIPE,
            universal_newlines=True 
        )
    except FileNotFoundError:
        jobs[pid] = {"error": "FFmpeg not found. Please install FFmpeg.", "done": True}
        return

    # Initialize Job Data
    jobs[pid] = {
        "percentage": 0,
        "speed": "0x",
        "size": "0 MB",
        "time": "00:00",
        "is_live": False,
        "done": False,
        "error": None
    }

    total_duration_sec = None

    # We read line by line from STDOUT because of -progress pipe:1
    while True:
        line = process.stdout.readline()
        
        if not line:
            if process.poll() is not None:
                break
            continue

        line = line.strip()
        
        # 1. Capture Total Duration (Usually appears in stderr, but if we missed it,
        # we can infer from metadata if needed, but here we just rely on progress logic)
        # Note: -progress doesn't explicitly output total duration always.
        
        if "=" in line:
            key, value = line.split("=", 1)
            value = value.strip()

            if key == "out_time":
                # value format: 00:00:05.123
                jobs[pid]["time"] = value.split('.')[0] # Remove ms
                current_seconds = parse_time_str(value)
                
                # If we have a total duration, calculate percent
                if total_duration_sec:
                    pct = int((current_seconds / total_duration_sec) * 100)
                    jobs[pid]["percentage"] = min(pct, 99)
                else:
                    # If we don't have total duration yet, check if we can find it
                    # OR assume live stream temporarily
                    pass

            elif key == "total_size":
                jobs[pid]["size"] = human_size(value)
            
            elif key == "speed":
                jobs[pid]["speed"] = value

            elif key == "progress" and value == "end":
                break

        # FFmpeg unfortunately outputs the Total Duration to STDERR even with -progress.
        # However, reading two pipes (stdout/stderr) at once without blocking is complex in Python threads.
        # Simple hack: We treat it as a Live Stream until we know otherwise, 
        # or we try to get duration via 'ffprobe' before downloading.
        # For this script, we will use a "best guess" approach.
        
    # Check return code
    if process.returncode != 0:
        # If failed, try to read stderr for the reason
        err_out = process.stderr.read()
        jobs[pid]["error"] = "FFmpeg Error (Check URL)"
        jobs[pid]["done"] = True
    else:
        jobs[pid]["percentage"] = 100
        jobs[pid]["done"] = True

    # CLEANUP: Wait a moment so UI updates, then remove job
    time.sleep(2)
    # del jobs[pid] # Optional: keep it or clean it

# --- FLASK ROUTES ---

@app.route("/", methods=["GET", "POST"])
def index():
    if request.method == "POST":
        data = request.get_json()
        url = data.get("url")
        
        if not url: return jsonify({"error": "No URL provided"}), 400

        pid = str(uuid.uuid4())
        output_file = os.path.join(DOWNLOAD_DIR, f"video_{pid[:8]}.mp4")
        
        # Create Job
        jobs[pid] = {"percentage": 0, "done": False}

        # Start Probe & Download in a thread
        # To make percentage work, we ideally Probe first to get duration. 
        # For simplicity, we'll do a quick probe then download.
        
        def start_job():
            # 1. Get Duration (Probe)
            dur_cmd = [FFMPEG_BINARY, "-i", url, "-hide_banner"]
            try:
                # We expect this to fail (exit 1) because no output file, but we want stderr
                probe = subprocess.run(dur_cmd, stderr=subprocess.PIPE, universal_newlines=True)
                output = probe.stderr
                
                duration = 0
                import re
                # Search for "Duration: 00:20:45.12"
                match = re.search(r"Duration: (\d+:\d+:\d+\.\d+)", output)
                if match:
                    duration = parse_time_str(match.group(1))
                    jobs[pid]["is_live"] = False
                else:
                    jobs[pid]["is_live"] = True # No duration found = likely live
                
                # Pass duration to the runner
                run_ffmpeg_with_duration(url, output_file, pid, duration)
                
            except Exception as e:
                jobs[pid] = {"error": str(e), "done": True}

        threading.Thread(target=start_job, daemon=True).start()
        
        return jsonify({"id": pid})

    return render_template_string(HTML_TEMPLATE)

def run_ffmpeg_with_duration(url, output, pid, total_duration):
    """
    Helper to run the main loop now that we (maybe) have duration.
    """
    cmd = [
        FFMPEG_BINARY, "-y",
        "-headers", "User-Agent: Mozilla/5.0", 
        "-i", url,
        "-c", "copy",
        "-bsf:a", "aac_adtstoasc",
        "-progress", "pipe:1",
        "-nostats",
        output
    ]
    
    try:
        process = subprocess.Popen(cmd, stdout=subprocess.PIPE, universal_newlines=True)
        
        while True:
            line = process.stdout.readline()
            if not line:
                if process.poll() is not None: break
                continue
            
            line = line.strip()
            
            if "out_time=" in line:
                time_str = line.split("=")[1]
                cur_sec = parse_time_str(time_str)
                jobs[pid]["time"] = time_str.split(".")[0]
                
                if total_duration > 0:
                    pct = int((cur_sec / total_duration) * 100)
                    jobs[pid]["percentage"] = min(pct, 99)
                
            elif "speed=" in line:
                jobs[pid]["speed"] = line.split("=")[1]
            elif "total_size=" in line:
                jobs[pid]["size"] = human_size(line.split("=")[1])
            elif "progress=end" in line:
                break
        
        jobs[pid]["percentage"] = 100
        jobs[pid]["done"] = True
        
    except Exception as e:
        jobs[pid]["error"] = str(e)
        jobs[pid]["done"] = True

@app.route("/progress/<pid>")
def progress(pid):
    def stream():
        while True:
            if pid in jobs:
                # Send Data
                yield f"data: {json.dumps(jobs[pid])}\n\n"
                if jobs[pid].get("done") or jobs[pid].get("error"):
                    break
            else:
                yield f"data: {json.dumps({'error': 'Job ID not found'})}\n\n"
                break
            time.sleep(0.5) # Update every 500ms
    return Response(stream(), mimetype="text/event-stream")

if __name__ == "__main__":
    print(f"--- HLS Downloader Running ---")
    print(f"Saving files to: {DOWNLOAD_DIR}")
    app.run(debug=True, threaded=True, port=5000)