# HLS Catcher - Chrome Extension + Backend

## What it does
- Automatically detects HLS/m3u8 streams on any webpage
- Shows stream metadata: resolution variants, bitrates, codecs, duration
- Lets you pick quality and download to MP4 via FFmpeg

## Setup

### 1. Backend
```bash
cd backend
pip install flask flask-cors
python3 server.py
```
Backend runs at http://localhost:5000

### 2. Chrome Extension
1. Open Chrome → chrome://extensions
2. Enable "Developer mode" (top right)
3. Click "Load unpacked"
4. Select the `extension/` folder

### 3. Use
1. Make sure backend is running (green dot in popup)
2. Browse to any page with a video stream
3. Click the extension icon
4. Stream details appear automatically
5. Pick quality → click Download

## Requirements
- Python 3.8+
- FFmpeg installed and in PATH
- Flask, flask-cors

## File structure
```
hls-downloader/
├── backend/
│   ├── server.py          # Flask API
│   ├── requirements.txt
│   └── downloads/         # Downloaded files saved here
└── extension/
    ├── manifest.json
    ├── background.js       # Service worker (stream detector)
    ├── popup.html/css/js   # Extension popup UI
    └── icons/
```
