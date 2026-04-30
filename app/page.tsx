"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bug,
  FileKey2,
  FileVideo,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Loader2,
  Play,
  Save,
  Settings,
  UploadCloud
} from "lucide-react";

type SourceType = "upload" | "url";

type ApiError = {
  code: string;
  message: string;
};

type SegmentCaption = {
  segment_id: string;
  content_type: string;
  segment_role: string;
  subject_motion: string;
  camera_motion: string;
  motion_intensity: string;
  visual_style: string;
  prompt_intent: string;
};

type JobSegment = {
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

type JobResponse =
  | {
      ok: true;
      jobId: string;
      jobDir: string;
      sourceType: SourceType;
      video: {
        durationSec: number;
        width: number | null;
        height: number | null;
      };
      contactSheet: string;
      contactSheetUrl: string;
      segments: JobSegment[];
      finalEditPlan: string;
    }
  | {
      ok: false;
      error: ApiError;
    };

type SettingsResponse =
  | {
      ok: true;
      outputRoot: string | null;
      hasApiKey?: boolean;
    }
  | {
      ok: false;
      error: ApiError;
    };

type DebugLogResponse =
  | {
      ok: true;
      debugLogPath: string;
      exists: boolean;
    }
  | {
      ok: false;
      error: ApiError;
    };

type DirectoryResponse =
  | {
      ok: true;
      jobDir: string;
    }
  | {
      ok: false;
      error: ApiError;
    };

declare global {
  interface Window {
    promptCommit?: {
      selectOutputDirectory: () => Promise<string | null>;
      openPath: (targetPath: string) => Promise<string>;
      getDebugLogPath: () => Promise<string>;
      openDebugLog: () => Promise<string>;
      hasDashscopeApiKey: () => Promise<boolean>;
      saveDashscopeApiKey: (apiKey: string) => Promise<{ ok: boolean; error?: string }>;
    };
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function parseJsonResponse<T>(response: Response, action: string): Promise<T> {
  const text = await response.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`${action}：响应不是 JSON，HTTP ${response.status}，内容：${text.slice(0, 300)}`);
  }

  if (!response.ok) {
    const known = data as { error?: { code?: string; message?: string } };
    throw new Error(
      `${action}：HTTP ${response.status} ${known.error?.code ?? ""} ${known.error?.message ?? text.slice(0, 300)}`.trim()
    );
  }

  return data as T;
}

function assetUrl(jobId: string, relativePath: string) {
  return `/api/jobs/${jobId}/asset/${relativePath.split(/[\\/]/).map(encodeURIComponent).join("/")}`;
}

export default function Home() {
  const [sourceType, setSourceType] = useState<SourceType>("upload");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [outputRoot, setOutputRoot] = useState<string | null>(null);
  const [debugLogPath, setDebugLogPath] = useState<string | null>(null);
  const [status, setStatus] = useState("初始化");
  const [message, setMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<JobResponse | null>(null);
  const [action, setAction] = useState<"select" | "open-output" | "open-job" | "open-segment" | "open-log" | "save-key" | null>(
    null
  );

  useEffect(() => {
    let active = true;

    async function loadSettings() {
      try {
        const response = await fetch("/api/settings", { cache: "no-store" });
        const data = await parseJsonResponse<SettingsResponse>(response, "读取设置");
        if (!active) return;
        if (data.ok) {
          setOutputRoot(data.outputRoot);
          setHasApiKey(Boolean(data.hasApiKey));
          setStatus(data.outputRoot && data.hasApiKey ? "待机" : "等待配置");
        } else {
          setMessage(data.error.message);
        }
      } catch (error) {
        if (active) setMessage(`读取设置失败：${errorMessage(error)}`);
      }
    }

    async function loadBridgeState() {
      try {
        if (window.promptCommit) {
          const [path, keyReady] = await Promise.all([
            window.promptCommit.getDebugLogPath(),
            window.promptCommit.hasDashscopeApiKey()
          ]);
          if (!active) return;
          setDebugLogPath(path);
          setHasApiKey(keyReady);
          return;
        }

        const response = await fetch("/api/debug-log", { cache: "no-store" });
        const data = await parseJsonResponse<DebugLogResponse>(response, "读取调试日志路径");
        if (active && data.ok) setDebugLogPath(data.debugLogPath);
      } catch {
        // Non-blocking.
      }
    }

    loadSettings();
    loadBridgeState();
    return () => {
      active = false;
    };
  }, []);

  const canSubmit = useMemo(() => {
    if (isLoading || !outputRoot || !hasApiKey) return false;
    if (sourceType === "url") return /^https?:\/\//i.test(url.trim());
    return Boolean(file);
  }, [file, hasApiKey, isLoading, outputRoot, sourceType, url]);

  function requireDesktopBridge() {
    if (window.promptCommit) return window.promptCommit;
    setMessage("目录选择、打开目录和加密保存 API key 需要使用桌面版。");
    return null;
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
    setResult(null);
  }

  async function saveOutputRoot(selectedPath: string) {
    const response = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outputRoot: selectedPath })
    });
    return parseJsonResponse<SettingsResponse>(response, "保存输出目录");
  }

  async function selectOutputDirectory() {
    setAction("select");
    setMessage(null);
    try {
      const bridge = requireDesktopBridge();
      if (!bridge) return;
      const selected = await bridge.selectOutputDirectory();
      if (!selected) return;
      const data = await saveOutputRoot(selected);
      if (!data.ok) {
        setMessage(data.error.message);
        return;
      }
      setOutputRoot(data.outputRoot);
      setStatus(hasApiKey ? "待机" : "等待配置");
      setResult(null);
    } catch (error) {
      setMessage(`选择目录失败：${errorMessage(error)}`);
    } finally {
      setAction(null);
    }
  }

  async function saveApiKey() {
    setAction("save-key");
    setMessage(null);
    try {
      const bridge = requireDesktopBridge();
      if (!bridge) return;
      const response = await bridge.saveDashscopeApiKey(apiKeyInput);
      if (!response.ok) {
        setMessage(`保存 API key 失败：${response.error ?? "未知错误"}`);
        return;
      }
      setApiKeyInput("");
      setHasApiKey(true);
      setStatus(outputRoot ? "待机" : "等待配置");
    } catch (error) {
      setMessage(`保存 API key 失败：${errorMessage(error)}`);
    } finally {
      setAction(null);
    }
  }

  async function openPath(targetPath: string, label: string, actionName: typeof action) {
    setAction(actionName);
    setMessage(null);
    try {
      const bridge = requireDesktopBridge();
      if (!bridge) return;
      const error = await bridge.openPath(targetPath);
      if (error) setMessage(`${label}失败：${error}`);
    } catch (error) {
      setMessage(`${label}失败：${errorMessage(error)}`);
    } finally {
      setAction(null);
    }
  }

  async function openJobDirectory(jobId: string) {
    setAction("open-job");
    setMessage(null);
    try {
      const bridge = requireDesktopBridge();
      if (!bridge) return;
      const response = await fetch(`/api/jobs/${jobId}/open-output`, { method: "POST" });
      const data = await parseJsonResponse<DirectoryResponse>(response, "读取任务目录");
      if (!data.ok) {
        setMessage(data.error.message);
        return;
      }
      const error = await bridge.openPath(data.jobDir);
      if (error) setMessage(`打开任务目录失败：${error}`);
    } catch (error) {
      setMessage(`打开任务目录失败：${errorMessage(error)}`);
    } finally {
      setAction(null);
    }
  }

  async function openDebugLog() {
    setAction("open-log");
    setMessage(null);
    try {
      const bridge = requireDesktopBridge();
      if (!bridge) return;
      const error = await bridge.openDebugLog();
      if (error) setMessage(`打开调试日志失败：${error}。请先复现一次错误，日志路径：${debugLogPath ?? "未知"}`);
    } catch (error) {
      setMessage(`打开调试日志失败：${errorMessage(error)}。日志路径：${debugLogPath ?? "未知"}`);
    } finally {
      setAction(null);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setResult(null);
    setMessage(null);
    setStatus("导入视频");

    try {
      const formData = new FormData();
      formData.set("sourceType", sourceType);
      if (sourceType === "url") {
        formData.set("url", url.trim());
      } else if (file) {
        formData.set("file", file);
      }

      setStatus("抽帧与分段分析");
      const response = await fetch("/api/jobs", {
        method: "POST",
        body: formData
      });
      setStatus("VLM 分析与 prompt 生成");
      const data = await parseJsonResponse<JobResponse>(response, "生成任务");
      setResult(data);
      setStatus(data.ok ? "完成" : "失败");
    } catch (error) {
      setResult({
        ok: false,
        error: {
          code: "JOB_REQUEST_FAILED",
          message: errorMessage(error)
        }
      });
      setStatus("失败");
    } finally {
      setIsLoading(false);
    }
  }

  const readyLabel = outputRoot && hasApiKey ? "Ready" : "Setup";
  const summary = result?.ok
    ? `${result.segments.length} segments / ${result.video.durationSec.toFixed(2)}s / ${result.video.width ?? "?"}x${
        result.video.height ?? "?"
      }`
    : "Segment-first AIGC Prompt Builder";

  return (
    <main className="shell">
      <section className="workspace" aria-label="Segment-first AIGC Prompt Builder">
        <header className="topbar">
          <div>
            <p className="eyebrow">SEGMENT-FIRST / QWEN3-VL</p>
            <h1>AIGC Prompt Builder</h1>
          </div>
          <div className="status-pill" data-loading={isLoading}>
            {isLoading ? <Loader2 size={16} className="spin" /> : <ImageIcon size={16} />}
            <span>{status}</span>
          </div>
        </header>

        <div className="console-grid">
          <form className="control-panel" onSubmit={onSubmit}>
            <div className="directory-box" data-ready={Boolean(outputRoot)}>
              <div>
                <span>输出根目录</span>
                <strong>{outputRoot ?? "请先选择数据/帧存放目录"}</strong>
              </div>
              <div className="directory-actions">
                <button type="button" className="tool-button" onClick={selectOutputDirectory} disabled={Boolean(action)}>
                  {action === "select" ? <Loader2 size={16} className="spin" /> : <Settings size={16} />}
                  {outputRoot ? "修改" : "选择"}
                </button>
                <button
                  type="button"
                  className="tool-button"
                  onClick={() => outputRoot && openPath(outputRoot, "打开输出目录", "open-output")}
                  disabled={!outputRoot || Boolean(action)}
                  title="打开当前输出根目录"
                >
                  {action === "open-output" ? <Loader2 size={16} className="spin" /> : <FolderOpen size={16} />}
                </button>
              </div>
            </div>

            <div className="key-box" data-ready={hasApiKey}>
              <div>
                <span>百炼 API key</span>
                <strong>{hasApiKey ? "已加密保存" : "未配置"}</strong>
              </div>
              <div className="key-actions">
                <input
                  value={apiKeyInput}
                  onChange={(event) => setApiKeyInput(event.target.value)}
                  placeholder="sk-..."
                  type="password"
                  autoComplete="off"
                />
                <button type="button" className="tool-button" onClick={saveApiKey} disabled={Boolean(action) || !apiKeyInput.trim()}>
                  {action === "save-key" ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
                  保存
                </button>
              </div>
            </div>

            <div className="directory-actions utility-row">
              <button type="button" className="tool-button" onClick={openDebugLog} disabled={Boolean(action)}>
                {action === "open-log" ? <Loader2 size={16} className="spin" /> : <Bug size={16} />}
                打开调试日志
              </button>
              <span className="tiny-code">{readyLabel}</span>
            </div>

            {message ? (
              <div className="inline-error">
                <AlertTriangle size={16} />
                <span>{message}</span>
              </div>
            ) : null}

            <div className="segmented" aria-label="输入源">
              <button type="button" className={sourceType === "upload" ? "active" : ""} onClick={() => setSourceType("upload")}>
                <FileVideo size={17} />
                本地
              </button>
              <button type="button" className={sourceType === "url" ? "active" : ""} onClick={() => setSourceType("url")}>
                <Link2 size={17} />
                URL
              </button>
            </div>

            <label className="field">
              <span>{sourceType === "url" ? "公开视频 URL" : "视频文件"}</span>
              {sourceType === "url" ? (
                <input
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    setResult(null);
                  }}
                  placeholder="https://..."
                  inputMode="url"
                />
              ) : (
                <label className="file-drop">
                  <UploadCloud size={22} />
                  <span>{file ? file.name : "选择 30 秒以内视频"}</span>
                  <input type="file" accept="video/mp4,video/webm,video/quicktime,video/*" onChange={onFileChange} />
                </label>
              )}
            </label>

            <div className="metrics">
              <div>
                <span>LIMIT</span>
                <strong>30s</strong>
              </div>
              <div>
                <span>SEGMENT</span>
                <strong>2-5s</strong>
              </div>
              <div>
                <span>MODEL</span>
                <strong>Qwen3-VL</strong>
              </div>
            </div>

            <button className="submit" disabled={!canSubmit} type="submit">
              {isLoading ? <Loader2 size={18} className="spin" /> : <Play size={18} />}
              生成分段 Prompt
            </button>
          </form>

          <section className="result-panel" aria-live="polite">
            <div className="panel-head">
              <div>
                <p className="eyebrow">JOB RESULT</p>
                <h2>{summary}</h2>
              </div>
              <div className="panel-actions">
                {result?.ok ? (
                  <button type="button" className="tool-button" onClick={() => openJobDirectory(result.jobId)} disabled={Boolean(action)}>
                    {action === "open-job" ? <Loader2 size={16} className="spin" /> : <FolderOpen size={16} />}
                    打开任务目录
                  </button>
                ) : null}
                <span className="tiny-code">{result?.ok ? result.jobId.slice(0, 8) : "standby"}</span>
              </div>
            </div>

            {result && !result.ok ? (
              <div className="error-box">
                <AlertTriangle size={20} />
                <div>
                  <strong>{result.error.code}</strong>
                  <p>{result.error.message}</p>
                </div>
              </div>
            ) : null}

            {result?.ok ? (
              <div className="job-result">
                <figure className="contact-sheet">
                  <img src={result.contactSheetUrl} alt="Contact sheet" />
                  <figcaption>contact_sheet.jpg</figcaption>
                </figure>

                <div className="segment-list">
                  {result.segments.map((segment) => (
                    <article className="segment-card" key={segment.segmentId}>
                      <header>
                        <div>
                          <p className="eyebrow">{segment.segmentId}</p>
                          <h3>
                            {segment.startLabel}-{segment.endLabel}
                          </h3>
                        </div>
                        <button
                          type="button"
                          className="tool-button"
                          onClick={() => openPath(segment.segmentDir, "打开 segment 目录", "open-segment")}
                          disabled={Boolean(action)}
                        >
                          {action === "open-segment" ? <Loader2 size={16} className="spin" /> : <FolderOpen size={16} />}
                        </button>
                      </header>
                      <div className="triptych">
                        <img src={assetUrl(result.jobId, segment.startFrame)} alt={`${segment.segmentId} start`} />
                        <img src={assetUrl(result.jobId, segment.midFrame)} alt={`${segment.segmentId} middle`} />
                        <img src={assetUrl(result.jobId, segment.endFrame)} alt={`${segment.segmentId} end`} />
                      </div>
                      <div className="caption-grid">
                        <span>{segment.caption.content_type}</span>
                        <span>{segment.caption.motion_intensity}</span>
                        <span>{segment.durationSec.toFixed(1)}s</span>
                      </div>
                      <p>{segment.caption.prompt_intent}</p>
                      <details>
                        <summary>Grok / Seedance / Negative prompts</summary>
                        <pre>{segment.prompts.grok}</pre>
                        <pre>{segment.prompts.seedance}</pre>
                        <pre>{segment.prompts.negative}</pre>
                      </details>
                    </article>
                  ))}
                </div>
              </div>
            ) : (
              <div className="empty-state">
                <div className="scope-box" />
                <p>{outputRoot && hasApiKey ? "等待视频输入" : "请先完成输出目录与 API key 配置"}</p>
              </div>
            )}
          </section>
        </div>
      </section>
    </main>
  );
}
