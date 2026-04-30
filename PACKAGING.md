# Windows Packaging

The app is packaged as an Electron + Next.js standalone desktop application.

## Fast Folder Build

```powershell
npm run dist:win
```

Output:

```text
dist/win-unpacked/Prompt Commit Frame Extractor.exe
```

This is the recommended local build because it starts faster than a portable single-file executable.

## Portable Build

```powershell
npm run dist:win:portable
```

Portable builds are easier to distribute, but Windows security tools may scan or extract them on every launch, making startup noticeably slower.

## Dependencies

This repository does not commit large media binaries under `vendor/bin`.

Prepare local dependencies with:

```powershell
python -m pip install -r requirements-python.txt
.\scripts\setup-vendor.ps1
```

The app can also use `ffmpeg`, `ffprobe`, and `yt-dlp` from the system `PATH`.
