# Segment-first AIGC Prompt Builder

Desktop-first AIGC prompt builder for short videos. The app downloads or accepts a video, splits it into 2-5 second segments, builds a contact sheet, calls Alibaba Cloud Model Studio / DashScope Qwen3-VL, and writes Grok / Seedance prompts for each segment.

This program can help users to generate your own versions from Tiktok/Redbook videos.

Workflow :

Copy links from Tiktok/Redbook

i.g : 

https://www.xiaohongshu.com/explore/69e89370000000002200d23f?xsec_token=ABrfxC4kgh_fEv7HVVo6mCPdqK7fW4dy2OIgAdtByoer8=&xsec_source=pc_feed

https://www.tiktok.com/@al0nelyy/video/7616365026697399574?is_from_webapp=1&sender_device=pc

Then the program will download the video and make segments for the video, generate prompts for each segments for Veo3/Grok to generate the similary video with your own 
AIGC Characters. 

You need a DashScope API key to use VL model for the program to understand the video content.  

I'll try to make this program more friendly to non-software-engineer in the future.  

## Features

- Electron + Next.js desktop app.
- Local output directory selection.
- Local encrypted DashScope API key storage through Electron `safeStorage`.
- URL or local video input, limited to 30 seconds for the MVP.
- FFmpeg / FFprobe / yt-dlp media handling.
- Python worker with OpenCV and PySceneDetect dependencies.
- Segment output with start / middle / end frames.
- `contact_sheet.jpg`, `segment_manifest.json`, `frame_metrics.json`, and `final_edit_plan.md`.
- Per-segment `grok_prompt.md`, `seedance_prompt.md`, and `negative_prompt.md`.
- Negative prompt is also appended to Grok and Seedance prompt files for easier web UI copy/paste.

## Architecture

```text
Electron main process
  -> starts Next.js standalone server
  -> exposes safe IPC for directory selection, path opening, and encrypted API key storage

Next.js app
  -> UI for configuration, video input, progress, and segment results
  -> API routes for settings, jobs, assets, and local directories

Job pipeline
  -> save uploaded video or download public URL through yt-dlp
  -> probe duration/resolution with ffprobe
  -> run scripts/segment_worker.py for frame metrics, segmentation, and contact sheet
  -> call DashScope OpenAI-compatible API with qwen3-vl-8b-instruct
  -> write prompts and final edit plan
```

## Output Structure

The user chooses an output root directory in the desktop app. Each job writes to:

```text
<outputRoot>/<job_id>/
  input.mp4 or download.mp4
  temp_frames/
  contact_sheet.jpg
  frame_metrics.json
  segment_manifest.json
  final_edit_plan.md
  job_result.json
  segments/
    seg_001/
      frame_start.jpg
      frame_mid.jpg
      frame_end.jpg
      segment_caption.json
      grok_prompt.md
      seedance_prompt.md
      negative_prompt.md
```

Generated videos, frames, runtime settings, logs, and secrets are intentionally ignored by git.

## Requirements

- Windows is the primary target.
- Node.js and npm.
- Python 3.10+.
- FFmpeg and FFprobe.
- yt-dlp.
- Alibaba Cloud DashScope API key with access to `qwen3-vl-8b-instruct`.

Install JavaScript dependencies:

```powershell
npm install
```

Install Python dependencies:

```powershell
python -m pip install -r requirements-python.txt
```

Prepare media tools:

```powershell
winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements
python -m pip install -U yt-dlp
```

Or run the helper script:

```powershell
.\scripts\setup-vendor.ps1
```

The repository does not commit `vendor/bin/*.exe`. Keep large media binaries local.

## Development

Start the web app:

```powershell
npm run dev
```

Type-check:

```powershell
npm run typecheck
```

Build Next.js:

```powershell
npm run build
```

Run the Electron desktop build locally:

```powershell
npm run desktop:dev
```

## Desktop Usage

1. Start the desktop app.
2. Choose an output root directory.
3. Save your DashScope API key in the UI.
4. Provide a local video or a public video URL.
5. Click the generation button.
6. Open the job directory and copy prompts into Grok or Seedance web pages.

API key handling:

- The desktop app stores the key locally with Electron `safeStorage`.
- The key is not committed to this repository.
- For non-Electron development, `DASHSCOPE_API_KEY` can be set in the shell or `.env.local`, but `.env*` files are ignored.

## Windows Packaging

Fast folder build:

```powershell
npm run dist:win
```

Output:

```text
dist/win-unpacked/Prompt Commit Frame Extractor.exe
```

Portable single-file build:

```powershell
npm run dist:win:portable
```

The folder build starts faster. Portable executables may be slower because Windows security software often scans or extracts them on launch.

## API Overview

Main job endpoint:

```text
POST /api/jobs
```

Multipart fields:

| Field | Required | Description |
| --- | --- | --- |
| `sourceType` | yes | `upload` or `url` |
| `file` | when upload | Local video file |
| `url` | when url | Public video URL supported by yt-dlp |

Other useful routes:

- `GET /api/settings`
- `POST /api/settings`
- `GET /api/jobs/<jobId>`
- `GET /api/jobs/<jobId>/asset/<path>`
- `POST /api/jobs/<jobId>/open-output`

## Common Issues

### Python dependencies

If the worker fails with an OpenCV or PySceneDetect import error:

```powershell
python -m pip install -r requirements-python.txt
```

### Video URL support

URL input depends on yt-dlp. Public URLs may work while login-required, private, expired, or heavily protected pages may fail. In that case, download the video manually and use local upload.

### Chinese or non-ASCII paths

The Python worker uses Unicode-safe image read/write paths. If a third-party tool still fails on a path, choose an English output directory.

### DashScope API key

Do not hardcode API keys. Use the desktop UI to save the key locally, or set `DASHSCOPE_API_KEY` only in your local shell for development.

## Repository Hygiene

This public repository excludes:

- API keys, tokens, cookies, and `.env*` files.
- Runtime settings and debug logs.
- Generated job outputs.
- Downloaded videos and frame images.
- Packaged Electron builds.
- Large media binaries under `vendor/bin`.

See `example/` for where sanitized examples can be added later.
