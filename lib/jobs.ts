import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  downloadUrlVideo,
  ensureRuntimeDependencies,
  getOutputRoot,
  probeVideo,
  saveUpload,
  writeDebugLog
} from "@/lib/media";

export type JobSourceType = "upload" | "url";

export type SegmentCaption = {
  segment_id: string;
  content_type: string;
  segment_role: string;
  subject_motion: string;
  camera_motion: string;
  motion_intensity: "low" | "medium" | "high" | string;
  visual_style: string;
  prompt_intent: string;
};

export type JobSegment = {
  segmentId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  startLabel: string;
  endLabel: string;
  motionScore: number;
  startFrame: string;
  midFrame: string;
  endFrame: string;
  caption: SegmentCaption;
  prompts: {
    grok: string;
    seedance: string;
    negative: string;
  };
  segmentDir: string;
};

export type JobResult = {
  jobId: string;
  jobDir: string;
  sourceType: JobSourceType;
  video: {
    durationSec: number;
    width: number | null;
    height: number | null;
  };
  contactSheet: string;
  contactSheetUrl: string;
  segments: JobSegment[];
  finalEditPlan: string;
};

type WorkerSegment = Omit<JobSegment, "caption" | "prompts" | "segmentDir">;

type WorkerResult = {
  ok: true;
  contactSheet: string;
  segments: WorkerSegment[];
};

type CommandResult = {
  stdout: string;
  stderr: string;
};

const dashscopeBaseUrl = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
const dashscopeModel = "qwen3-vl-8b-instruct";

function apiError(code: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message), { code, cause });
}

function runCommand(command: string, args: string[], options?: { cwd?: string; timeoutMs?: number }) {
  return new Promise<CommandResult>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options?.cwd,
      shell: false,
      windowsHide: true
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(apiError("JOB_TIMEOUT", `${command} timed out`));
    }, options?.timeoutMs ?? 300_000);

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
      try {
        const parsed = JSON.parse(stdout) as { error?: { code?: string; message?: string; detail?: string } };
        reject(apiError(parsed.error?.code ?? "SEGMENT_BUILD_FAILED", parsed.error?.message ?? "分段分析失败。", parsed));
      } catch {
        reject(apiError("SEGMENT_BUILD_FAILED", stderr || stdout || `${command} exited with code ${code}`));
      }
    });
  });
}

async function runPythonWorker(videoPath: string, jobDir: string, durationSec: number): Promise<WorkerResult> {
  const workerPath = path.join(process.cwd(), "scripts", "segment_worker.py");
  await writeDebugLog("jobs", "python-worker:start", { workerPath, videoPath, jobDir, durationSec });
  if (!existsSync(workerPath)) {
    throw apiError("SEGMENT_BUILD_FAILED", `找不到 Python worker：${workerPath}`);
  }

  let result: CommandResult;
  try {
    result = await runCommand(
      "python",
      ["-u", workerPath, "--video", videoPath, "--job-dir", jobDir, "--duration", String(durationSec)],
      { timeoutMs: 180_000 }
    );
  } catch (error) {
    await writeDebugLog("jobs", "python-worker:error", { error });
    throw error;
  }

  await writeDebugLog("jobs", "python-worker:stdout", { stdout: result.stdout.slice(0, 2000), stderr: result.stderr.slice(0, 2000) });
  const parsed = JSON.parse(result.stdout.trim()) as WorkerResult;
  if (!parsed.ok) throw apiError("SEGMENT_BUILD_FAILED", "Python worker 返回失败。");
  return parsed;
}

export async function createJobDir() {
  const outputRoot = await getOutputRoot();
  if (!outputRoot) {
    throw apiError("OUTPUT_DIRECTORY_REQUIRED", "请先选择数据/帧存放目录。");
  }
  const jobId = crypto.randomUUID();
  const jobDir = path.join(outputRoot, jobId);
  await mkdir(jobDir, { recursive: true });
  await writeDebugLog("jobs", "createJobDir:success", { outputRoot, jobId, jobDir });
  return { jobId, jobDir };
}

async function saveJobInput(jobDir: string, formData: FormData, sourceType: JobSourceType) {
  if (sourceType === "url") {
    const url = String(formData.get("url") ?? "").trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      throw apiError("INVALID_VIDEO_FORMAT", "请输入有效的 http 或 https 视频 URL。");
    }
    return downloadUrlVideo(jobDir, url);
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    throw apiError("INVALID_VIDEO_FORMAT", "请先选择一个本地视频文件。");
  }
  const savedPath = await saveUpload(jobDir, file);
  const targetPath = path.join(jobDir, "input.mp4");
  if (path.basename(savedPath) !== "input.mp4") {
    const data = await readFile(savedPath);
    await writeFile(targetPath, data);
    return targetPath;
  }
  return savedPath;
}

function getDashscopeKey() {
  return process.env.DASHSCOPE_API_KEY?.trim() || "";
}

function assetUrl(jobId: string, relativePath: string) {
  return `/api/jobs/${jobId}/asset/${relativePath.split(/[\\/]/).map(encodeURIComponent).join("/")}`;
}

async function imageDataUrl(imagePath: string) {
  const buffer = await readFile(imagePath);
  return `data:image/jpeg;base64,${buffer.toString("base64")}`;
}

function vlmInstruction(segments: WorkerSegment[]) {
  return `你是 AIGC 视频 prompt 分析助手。请根据 contact sheet 和分段清单，为每个 segment 输出严格 JSON，不要 Markdown。

字段必须完全符合：
{
  "segments": [{
    "segment_id": "seg_001",
    "content_type": "ootd | cosplay | transformation | dance | portrait",
    "segment_role": "该片段在视频中的叙事功能",
    "subject_motion": "主体动作",
    "camera_motion": "镜头运动",
    "motion_intensity": "low | medium | high",
    "visual_style": "画面风格",
    "prompt_intent": "适合生成 AIGC 视频的意图"
  }]
}

分段清单：
${JSON.stringify(
  segments.map((segment) => ({
    segment_id: segment.segmentId,
    time: `${segment.startLabel}-${segment.endLabel}`,
    duration: segment.durationSec,
    motionScore: segment.motionScore
  })),
  null,
  2
)}`;
}

function extractJsonObject(text: string) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = fenced ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw apiError("QWEN3_VL_JSON_PARSE_FAILED", "VLM 返回内容不是 JSON。");
  }
  return candidate.slice(start, end + 1);
}

function normalizeCaption(raw: Partial<SegmentCaption>, fallbackId: string): SegmentCaption {
  return {
    segment_id: typeof raw.segment_id === "string" ? raw.segment_id : fallbackId,
    content_type: typeof raw.content_type === "string" ? raw.content_type : "portrait",
    segment_role: typeof raw.segment_role === "string" ? raw.segment_role : "承接画面情绪与动作。",
    subject_motion: typeof raw.subject_motion === "string" ? raw.subject_motion : "主体保持自然动作。",
    camera_motion: typeof raw.camera_motion === "string" ? raw.camera_motion : "镜头稳定推进。",
    motion_intensity: typeof raw.motion_intensity === "string" ? raw.motion_intensity : "medium",
    visual_style: typeof raw.visual_style === "string" ? raw.visual_style : "clean cinematic social video",
    prompt_intent: typeof raw.prompt_intent === "string" ? raw.prompt_intent : "生成连贯、可发布的短视频片段。"
  };
}

async function callQwenVl(contactSheetPath: string, segments: WorkerSegment[]) {
  const apiKey = getDashscopeKey();
  if (!apiKey) {
    throw apiError("QWEN3_VL_FAILED", "请先配置阿里云百炼 API key。");
  }

  await writeDebugLog("jobs", "qwen-vl:start", { model: dashscopeModel, segmentCount: segments.length });
  const response = await fetch(dashscopeBaseUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: dashscopeModel,
      messages: [
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: await imageDataUrl(contactSheetPath) } },
            { type: "text", text: vlmInstruction(segments) }
          ]
        }
      ]
    })
  });

  const text = await response.text();
  if (!response.ok) {
    await writeDebugLog("jobs", "qwen-vl:http-error", { status: response.status, body: text.slice(0, 1200) });
    throw apiError("QWEN3_VL_FAILED", `Qwen3-VL 请求失败：HTTP ${response.status} ${text.slice(0, 300)}`);
  }

  const payload = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
  const content = payload.choices?.[0]?.message?.content ?? "";
  try {
    const parsed = JSON.parse(extractJsonObject(content)) as { segments?: Array<Partial<SegmentCaption>> };
    const byId = new Map((parsed.segments ?? []).map((item) => [item.segment_id, item]));
    await writeDebugLog("jobs", "qwen-vl:success", { content: content.slice(0, 1200) });
    return segments.map((segment) => normalizeCaption(byId.get(segment.segmentId) ?? {}, segment.segmentId));
  } catch (error) {
    await writeDebugLog("jobs", "qwen-vl:parse-error", { content: content.slice(0, 2000), error });
    throw error;
  }
}

function composePrompts(segment: WorkerSegment, caption: SegmentCaption) {
  const grokPositive = `# Grok Image Prompt

Create a high-quality cinematic key visual for ${caption.content_type}.
Time range: ${segment.startLabel}-${segment.endLabel}.
Subject motion: ${caption.subject_motion}.
Camera motion: ${caption.camera_motion}.
Visual style: ${caption.visual_style}.
Intent: ${caption.prompt_intent}.
Keep the subject identity, outfit, lighting direction, scene continuity, and realistic texture consistent.`;

  const seedancePositive = `# Seedance Video Prompt

Generate a ${segment.durationSec.toFixed(1)} second video segment.
Role in edit: ${caption.segment_role}.
Subject action: ${caption.subject_motion}.
Camera movement: ${caption.camera_motion}.
Motion intensity: ${caption.motion_intensity}.
Style: ${caption.visual_style}.
The clip should feel continuous with the previous and next segment, with stable anatomy, clean motion, and natural temporal coherence.`;

  const negative = `# Negative Prompt

low quality, blurry, warped face, extra fingers, broken hands, duplicated body, identity drift, inconsistent outfit, flickering, jitter, unstable camera, unreadable text, watermark, logo, over-sharpened skin, unnatural motion, sudden scene jump`;

  const grok = `${grokPositive}\n\n${negative}`;
  const seedance = `${seedancePositive}\n\n${negative}`;

  return { grok, seedance, negative };
}

async function writeSegmentArtifacts(jobDir: string, segment: WorkerSegment, caption: SegmentCaption, prompts: ReturnType<typeof composePrompts>) {
  const segmentDir = path.join(jobDir, "segments", segment.segmentId);
  await writeFile(path.join(segmentDir, "segment_caption.json"), JSON.stringify(caption, null, 2), "utf8");
  await writeFile(path.join(segmentDir, "grok_prompt.md"), prompts.grok, "utf8");
  await writeFile(path.join(segmentDir, "seedance_prompt.md"), prompts.seedance, "utf8");
  await writeFile(path.join(segmentDir, "negative_prompt.md"), prompts.negative, "utf8");
}

function composeFinalEditPlan(result: Omit<JobResult, "finalEditPlan">) {
  const lines = [
    `# Final Edit Plan`,
    ``,
    `Job: ${result.jobId}`,
    `Video: ${result.video.durationSec.toFixed(2)}s, ${result.video.width ?? "?"}x${result.video.height ?? "?"}`,
    ``,
    `## Segments`,
    ``
  ];

  for (const segment of result.segments) {
    lines.push(
      `### ${segment.segmentId} (${segment.startLabel}-${segment.endLabel})`,
      ``,
      `- Type: ${segment.caption.content_type}`,
      `- Role: ${segment.caption.segment_role}`,
      `- Subject motion: ${segment.caption.subject_motion}`,
      `- Camera motion: ${segment.caption.camera_motion}`,
      `- Motion intensity: ${segment.caption.motion_intensity}`,
      `- Visual style: ${segment.caption.visual_style}`,
      `- Intent: ${segment.caption.prompt_intent}`,
      ``
    );
  }
  return lines.join("\n");
}

export async function runSegmentJob(formData: FormData): Promise<JobResult> {
  await ensureRuntimeDependencies();
  const sourceType: JobSourceType = formData.get("sourceType") === "url" ? "url" : "upload";
  const { jobId, jobDir } = await createJobDir();
  await writeDebugLog("jobs", "run:start", { jobId, sourceType, jobDir });

  let videoPath: string;
  try {
    videoPath = await saveJobInput(jobDir, formData, sourceType);
    await writeDebugLog("jobs", "input:success", { jobId, videoPath });
  } catch (error) {
    await writeDebugLog("jobs", "input:error", { jobId, error });
    throw error;
  }

  let video: JobResult["video"];
  try {
    video = await probeVideo(videoPath);
    await writeDebugLog("jobs", "ffprobe:success", { jobId, video });
  } catch (error) {
    await writeDebugLog("jobs", "ffprobe:error", { jobId, error });
    throw apiError((error as { code?: string }).code === "VIDEO_TOO_LONG" ? "VIDEO_TOO_LONG" : "FFPROBE_FAILED", (error as Error).message, error);
  }

  const workerResult = await runPythonWorker(videoPath, jobDir, video.durationSec);
  const contactSheetPath = path.join(jobDir, workerResult.contactSheet);
  const captions = await callQwenVl(contactSheetPath, workerResult.segments);

  const segments: JobSegment[] = [];
  for (const workerSegment of workerResult.segments) {
    const caption = captions.find((item) => item.segment_id === workerSegment.segmentId) ?? normalizeCaption({}, workerSegment.segmentId);
    const prompts = composePrompts(workerSegment, caption);
    await writeSegmentArtifacts(jobDir, workerSegment, caption, prompts);
    segments.push({
      ...workerSegment,
      caption,
      prompts,
      segmentDir: path.join(jobDir, "segments", workerSegment.segmentId)
    });
  }

  const baseResult = {
    jobId,
    jobDir,
    sourceType,
    video,
    contactSheet: workerResult.contactSheet,
    contactSheetUrl: assetUrl(jobId, workerResult.contactSheet),
    segments
  };
  const finalEditPlan = composeFinalEditPlan(baseResult);
  await writeFile(path.join(jobDir, "final_edit_plan.md"), finalEditPlan, "utf8");

  const result: JobResult = { ...baseResult, finalEditPlan };
  await writeFile(path.join(jobDir, "job_result.json"), JSON.stringify(result, null, 2), "utf8");
  await writeDebugLog("jobs", "run:success", { jobId, segmentCount: segments.length });
  return result;
}

export async function readJobResult(jobId: string) {
  const outputRoot = await getOutputRoot();
  if (!outputRoot) throw apiError("OUTPUT_DIRECTORY_REQUIRED", "请先选择数据/帧存放目录。");
  const safeJob = path.basename(jobId);
  const jobDir = path.join(outputRoot, safeJob);
  const raw = await readFile(path.join(jobDir, "job_result.json"), "utf8");
  return JSON.parse(raw) as JobResult;
}

export async function getJobAssetPath(jobId: string, assetParts: string[]) {
  const outputRoot = await getOutputRoot();
  if (!outputRoot) throw apiError("OUTPUT_DIRECTORY_REQUIRED", "请先选择数据/帧存放目录。");
  const safeJob = path.basename(jobId);
  const safeParts = assetParts.map((part) => path.basename(part)).filter(Boolean);
  const jobDir = path.join(outputRoot, safeJob);
  const assetPath = path.join(jobDir, ...safeParts);
  const relative = path.relative(jobDir, assetPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw apiError("INVALID_ASSET_PATH", "资源路径无效。");
  }
  return assetPath;
}

export async function getJobDir(jobId: string) {
  const outputRoot = await getOutputRoot();
  if (!outputRoot) throw apiError("OUTPUT_DIRECTORY_REQUIRED", "请先选择数据/帧存放目录。");
  return path.join(outputRoot, path.basename(jobId));
}

export function hasDashscopeApiKey() {
  return Boolean(getDashscopeKey());
}
