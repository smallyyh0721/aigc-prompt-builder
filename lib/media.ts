import { spawn } from "node:child_process";
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type ExtractMode = "uniform" | "content_aware";

export type ExtractedFrame = {
  index: number;
  timestampSec: number;
  timestampLabel: string;
  imageUrl: string;
  strategy: ExtractMode | "content_aware_fallback";
};

export type ExtractResult = {
  taskId: string;
  video: {
    durationSec: number;
    width: number | null;
    height: number | null;
    sourceType: "upload" | "url";
  };
  frames: ExtractedFrame[];
};

type CommandResult = {
  stdout: string;
  stderr: string;
};

const runtimeRoot = process.env.APP_RUNTIME_DIR ?? path.join(process.cwd(), "runtime");
const tasksRoot = path.join(runtimeRoot, "tasks");
const settingsPath = path.join(runtimeRoot, "settings.json");
const debugLogPath = path.join(runtimeRoot, "debug.log");

export type AppSettings = {
  outputRoot: string | null;
};

const installHints = {
  ffmpeg: "winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements",
  ffprobe: "winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements",
  "yt-dlp": "python -m pip install -U yt-dlp"
};

const binaryCache = new Map<string, string>();

async function ensureRuntimeRoot() {
  await mkdir(runtimeRoot, { recursive: true });
}

function formatLogValue(value: unknown) {
  if (value instanceof Error) {
    return { message: value.message, stack: value.stack };
  }
  return value;
}

export async function writeDebugLog(module: string, action: string, details?: Record<string, unknown>) {
  try {
    await ensureRuntimeRoot();
    const payload = {
      time: new Date().toISOString(),
      module,
      action,
      ...Object.fromEntries(Object.entries(details ?? {}).map(([key, value]) => [key, formatLogValue(value)]))
    };
    await appendFile(debugLogPath, `${JSON.stringify(payload)}\n`, "utf8");
  } catch {
    // Logging must never break app behavior.
  }
}

export function getDebugLogPath() {
  return debugLogPath;
}

export async function readSettings(): Promise<AppSettings> {
  try {
    const raw = await readFile(settingsPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const settings = {
      outputRoot: typeof parsed.outputRoot === "string" && parsed.outputRoot.trim() ? parsed.outputRoot : null
    };
    void writeDebugLog("media", "readSettings:success", { settingsPath, outputRoot: settings.outputRoot });
    return settings;
  } catch (error) {
    void writeDebugLog("media", "readSettings:fallback", { settingsPath, error });
    return { outputRoot: null };
  }
}

export async function writeSettings(settings: AppSettings) {
  await writeDebugLog("media", "writeSettings:start", { settingsPath, settings });
  await ensureRuntimeRoot();
  await writeFile(settingsPath, JSON.stringify(settings, null, 2), "utf8");
  await writeDebugLog("media", "writeSettings:success", { settingsPath, settings });
  return settings;
}

export async function setOutputRoot(outputRoot: string) {
  const normalized = path.resolve(outputRoot);
  await writeDebugLog("media", "setOutputRoot:start", { input: outputRoot, normalized });
  await mkdir(normalized, { recursive: true });
  await writeDebugLog("media", "setOutputRoot:mkdir:success", { normalized });
  return writeSettings({ outputRoot: normalized });
}

export async function getOutputRoot() {
  const settings = await readSettings();
  return settings.outputRoot;
}

function resolveBinary(command: string) {
  if (binaryCache.has(command)) return binaryCache.get(command)!;

  const envBinary =
    command === "ffmpeg"
      ? process.env.FFMPEG_PATH
      : command === "ffprobe"
        ? process.env.FFPROBE_PATH
        : command === "yt-dlp"
          ? process.env.YT_DLP_PATH
          : undefined;
  if (envBinary && existsSync(envBinary)) {
    binaryCache.set(command, envBinary);
    return envBinary;
  }

  const wingetPackageRoot = path.join(
    process.env.LOCALAPPDATA ?? path.join(process.env.USERPROFILE ?? "", "AppData", "Local"),
    "Microsoft",
    "WinGet",
    "Packages",
    "Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe"
  );
  const wingetFfmpegCandidate =
    command === "ffmpeg" || command === "ffprobe" ? findExecutable(wingetPackageRoot, `${command}.exe`) : null;
  const packagedCandidates =
    command === "ffmpeg"
      ? [
          path.join(process.cwd(), "vendor", "bin", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")
        ]
      : command === "ffprobe"
        ? [
            path.join(process.cwd(), "vendor", "bin", process.platform === "win32" ? "ffprobe.exe" : "ffprobe")
          ]
        : [
            path.join(process.cwd(), "vendor", "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp"),
            path.join(
              process.cwd(),
              "node_modules",
              "youtube-dl-exec",
              "bin",
              process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp"
            )
          ];
  const candidates =
    command === "ffmpeg" || command === "ffprobe"
      ? [wingetFfmpegCandidate, ...packagedCandidates, command].filter((candidate): candidate is string =>
          Boolean(candidate)
        )
      : [...packagedCandidates, command];

  const found = candidates.find((candidate) => candidate !== command && existsSync(candidate)) ?? command;
  binaryCache.set(command, found);
  return found;
}

function findExecutable(root: string, filename: string): string | null {
  if (!root || !existsSync(root)) return null;
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: import("node:fs").Dirent[];
    try {
      entries = require("node:fs").readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === filename.toLowerCase()) return fullPath;
      if (entry.isDirectory()) stack.push(fullPath);
    }
  }
  return null;
}

function runCommand(command: string, args: string[], options?: { cwd?: string; timeoutMs?: number }) {
  return new Promise<CommandResult>((resolve, reject) => {
    const child = spawn(resolveBinary(command), args, {
      cwd: options?.cwd,
      shell: false,
      windowsHide: true
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${command} timed out`));
    }, options?.timeoutMs ?? 120_000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error(stderr || stdout || `${command} exited with code ${code}`));
    });
  });
}

async function commandWorks(command: string, args: string[]) {
  try {
    await runCommand(command, args, { timeoutMs: 15_000 });
    return true;
  } catch {
    return false;
  }
}

async function runYtDlp(args: string[], options?: { cwd?: string; timeoutMs?: number }) {
  try {
    return await runCommand("yt-dlp", args, options);
  } catch (error) {
    try {
      return await runCommand("python", ["-m", "yt_dlp", ...args], options);
    } catch {
      throw error;
    }
  }
}

export async function ensureRuntimeDependencies() {
  const missing: string[] = [];
  if (!(await commandWorks("ffmpeg", ["-version"]))) missing.push("ffmpeg");
  if (!(await commandWorks("ffprobe", ["-version"]))) missing.push("ffprobe");
  if (!(await commandWorks("yt-dlp", ["--version"])) && !(await commandWorks("python", ["-m", "yt_dlp", "--version"]))) {
    missing.push("yt-dlp");
  }

  if (missing.length > 0) {
    const message = missing
      .map((name) => `${name} is missing. Install with: ${installHints[name as keyof typeof installHints]}`)
      .join(" | ");
    throw Object.assign(new Error(message), { code: "MISSING_DEPENDENCY" });
  }
}

export async function createTaskDir() {
  const outputRoot = await getOutputRoot();
  if (!outputRoot) {
    throw Object.assign(new Error("Please choose a frame output directory before extracting frames."), {
      code: "OUTPUT_DIRECTORY_REQUIRED"
    });
  }
  const taskId = crypto.randomUUID();
  const taskDir = path.join(outputRoot, taskId);
  await mkdir(path.join(taskDir, "frames"), { recursive: true });
  return { taskId, taskDir };
}

export async function getFramesDir(taskId: string) {
  const outputRoot = await getOutputRoot();
  if (!outputRoot) {
    throw Object.assign(new Error("Please choose a frame output directory first."), {
      code: "OUTPUT_DIRECTORY_REQUIRED"
    });
  }
  const safeTask = path.basename(taskId);
  return path.join(outputRoot, safeTask, "frames");
}

export async function getFramePath(taskId: string, filename: string) {
  const safeTask = path.basename(taskId);
  const safeFile = path.basename(filename);
  const framesDir = await getFramesDir(safeTask);
  return path.join(framesDir, safeFile);
}

export async function saveUpload(taskDir: string, file: File) {
  const ext = path.extname(file.name || "").toLowerCase() || ".mp4";
  const videoPath = path.join(taskDir, `input${ext}`);
  const buffer = Buffer.from(await file.arrayBuffer());
  await writeFile(videoPath, buffer);
  return videoPath;
}

export async function downloadUrlVideo(taskDir: string, url: string) {
  try {
    const metadata = await runYtDlp(["--dump-json", "--skip-download", "--no-playlist", url], {
      timeoutMs: 45_000
    });
    const parsed = JSON.parse(metadata.stdout) as { duration?: number };
    if (typeof parsed.duration === "number" && parsed.duration > 30) {
      throw Object.assign(new Error("视频超过 30 秒，请换成更短的视频。"), { code: "VIDEO_TOO_LONG" });
    }
  } catch (error) {
    if ((error as { code?: string }).code === "VIDEO_TOO_LONG") throw error;
    // Some direct URLs do not expose metadata before download; download still gets a chance.
  }

  const outputTemplate = path.join(taskDir, "download.%(ext)s");
  try {
    await runYtDlp(
      [
        "--no-playlist",
        "--max-filesize",
        "200M",
        "--merge-output-format",
        "mp4",
        "-f",
        "bv*+ba/b[ext=mp4]/b",
        "-o",
        outputTemplate,
        url
      ],
      { cwd: taskDir, timeoutMs: 180_000 }
    );
  } catch (error) {
    throw Object.assign(new Error("URL 无法解析或下载，请改为上传本地视频。"), {
      code: "URL_DOWNLOAD_FAILED",
      cause: error
    });
  }

  const files = await readdir(taskDir);
  const downloaded = files.find((name) => name.startsWith("download."));
  if (!downloaded) {
    throw Object.assign(new Error("URL 下载完成但没有找到视频文件。"), { code: "URL_DOWNLOAD_FAILED" });
  }
  return path.join(taskDir, downloaded);
}

export async function probeVideo(videoPath: string) {
  const { stdout } = await runCommand(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height:format=duration",
      "-of",
      "json",
      videoPath
    ],
    { timeoutMs: 30_000 }
  );
  const parsed = JSON.parse(stdout) as {
    streams?: Array<{ width?: number; height?: number }>;
    format?: { duration?: string };
  };
  const durationSec = Number(parsed.format?.duration ?? 0);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw Object.assign(new Error("无法读取视频时长，请确认文件是否为有效视频。"), { code: "INVALID_VIDEO" });
  }
  if (durationSec > 30) {
    throw Object.assign(new Error("视频超过 30 秒，请换成更短的视频。"), { code: "VIDEO_TOO_LONG" });
  }
  return {
    durationSec,
    width: parsed.streams?.[0]?.width ?? null,
    height: parsed.streams?.[0]?.height ?? null
  };
}

function timestampLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes}:${secs.toFixed(2).padStart(5, "0")}`;
}

function uniformTimestamps(durationSec: number, count: number) {
  if (count === 1) return [Math.min(durationSec, 0.2)];
  const start = Math.min(0.35, durationSec * 0.08);
  const end = Math.max(start, durationSec - Math.min(0.35, durationSec * 0.08));
  return Array.from({ length: count }, (_, index) => start + ((end - start) * index) / (count - 1));
}

async function extractAtTimestamps(
  videoPath: string,
  framesDir: string,
  timestamps: number[],
  strategy: ExtractedFrame["strategy"],
  taskId: string
) {
  const frames: ExtractedFrame[] = [];
  for (const [index, timestampSec] of timestamps.entries()) {
    const filename = `frame-${String(index + 1).padStart(2, "0")}.jpg`;
    const outputPath = path.join(framesDir, filename);
    await runCommand(
      "ffmpeg",
      [
        "-y",
        "-ss",
        timestampSec.toFixed(3),
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        "-vf",
        "scale='min(1280,iw)':-2",
        outputPath
      ],
      { timeoutMs: 30_000 }
    );
    frames.push({
      index: index + 1,
      timestampSec: Number(timestampSec.toFixed(3)),
      timestampLabel: timestampLabel(timestampSec),
      imageUrl: `/api/frames/${taskId}/${filename}`,
      strategy
    });
  }
  return frames;
}

async function detectSceneTimestamps(videoPath: string, durationSec: number) {
  try {
    const result = await runCommand(
      "ffmpeg",
      ["-i", videoPath, "-vf", "select='gt(scene,0.22)',showinfo", "-f", "null", "-"],
      { timeoutMs: 60_000 }
    );
    const combined = `${result.stdout}\n${result.stderr}`;
    const matches = [...combined.matchAll(/pts_time:([0-9.]+)/g)];
    const timestamps = matches
      .map((match) => Number(match[1]))
      .filter((value) => Number.isFinite(value) && value > 0.2 && value < durationSec - 0.1);
    return [...new Set(timestamps.map((value) => Number(value.toFixed(3))))];
  } catch {
    return [];
  }
}

function pickContentAwareTimestamps(sceneTimestamps: number[], durationSec: number, count: number) {
  if (sceneTimestamps.length >= count) {
    const step = sceneTimestamps.length / count;
    return Array.from({ length: count }, (_, index) => sceneTimestamps[Math.floor(index * step)]);
  }

  const merged = [...sceneTimestamps, ...uniformTimestamps(durationSec, count)].sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const timestamp of merged) {
    if (!deduped.some((existing) => Math.abs(existing - timestamp) < 0.28)) {
      deduped.push(timestamp);
    }
  }
  return deduped.slice(0, count);
}

export async function extractFrames(
  taskId: string,
  taskDir: string,
  videoPath: string,
  mode: ExtractMode,
  frameCount: number,
  sourceType: "upload" | "url"
): Promise<ExtractResult> {
  const video = await probeVideo(videoPath);
  const framesDir = path.join(taskDir, "frames");
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });

  let strategy: ExtractedFrame["strategy"] = mode;
  let timestamps = uniformTimestamps(video.durationSec, frameCount);

  if (mode === "content_aware") {
    const sceneTimestamps = await detectSceneTimestamps(videoPath, video.durationSec);
    timestamps = pickContentAwareTimestamps(sceneTimestamps, video.durationSec, frameCount);
    if (sceneTimestamps.length < frameCount) {
      strategy = "content_aware_fallback";
    }
  }

  const frames = await extractAtTimestamps(videoPath, framesDir, timestamps, strategy, taskId);
  const manifest = {
    taskId,
    durationSec: video.durationSec,
    sourceType,
    mode,
    frameCount,
    frames
  };
  await writeFile(path.join(taskDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

  return {
    taskId,
    video: { ...video, sourceType },
    frames
  };
}

export async function readFrame(taskId: string, filename: string) {
  return readFile(await getFramePath(taskId, filename));
}

export function normalizeFrameCount(value: FormDataEntryValue | null) {
  const count = Number(value ?? 12);
  if (!Number.isFinite(count)) return 12;
  return Math.min(16, Math.max(8, Math.round(count)));
}

export function normalizeMode(value: FormDataEntryValue | null): ExtractMode {
  return value === "content_aware" ? "content_aware" : "uniform";
}
