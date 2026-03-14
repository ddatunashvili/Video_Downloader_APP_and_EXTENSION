# StreamCatch — Electron Video Browser

A custom browser that automatically detects and downloads HLS/m3u8 video streams from any website.

## Features
- Full browser with address bar, back/forward, home
- **Auto-detects HLS streams** while you browse — shows a suggestion toast
- Sidebar with Streams tab (current page) + Downloads tab (history)
- Quality selector (1080p, 720p, etc.) + File size limit (Original / 1GB / 500MB / 200MB)
- **Real-time progress**: speed (MB/s), downloaded size, estimated total, ETA
- Cancel downloads, persistent history
- Open downloads folder in one click
- **No Python needed** — backend runs inside Electron
- Uses `ffmpeg.exe` automatically if placed in the same folder as the app

## Requirements
- Node.js 18+ — https://nodejs.org
- ffmpeg.exe — place in the project root (same folder as package.json)

## Setup

```
1. Place ffmpeg.exe in this folder (same folder as package.json)
2. Double-click setup.bat    ← installs dependencies (once)
3. Double-click start.bat    ← launches the browser
```

Or from terminal:
```cmd
npm install
npx electron .
```

## File Structure
```
streamcatch/
├── src/
│   ├── main.js          Electron main process + built-in backend
│   └── preload.js       Secure IPC bridge
├── renderer/
│   ├── index.html       Browser UI
│   └── app.js           UI logic
├── ffmpeg.exe           ← place your ffmpeg.exe here
├── package.json
├── setup.bat
└── start.bat
```

## Downloads
Files are saved to: `Documents\StreamCatch Downloads\`

## How it works
- The Electron main process hooks ALL network requests via `session.webRequest`
- Any `.m3u8` URL detected triggers automatic probe + sidebar notification
- A floating toast bar appears suggesting download
- Backend runs as a Node.js HTTP server inside the same process (port 1299)
- FFmpeg is called directly with the bundled ffmpeg.exe
