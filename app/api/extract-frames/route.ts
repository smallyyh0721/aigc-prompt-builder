import { NextResponse } from "next/server";
import {
  createTaskDir,
  downloadUrlVideo,
  ensureRuntimeDependencies,
  extractFrames,
  normalizeFrameCount,
  normalizeMode,
  saveUpload
} from "@/lib/media";

export const runtime = "nodejs";
export const maxDuration = 300;

function errorResponse(error: unknown) {
  const known = error as { code?: string; message?: string };
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: known.code ?? "EXTRACT_FAILED",
        message: known.message ?? "抽帧失败，请换一个视频再试。"
      }
    },
    { status: known.code === "VIDEO_TOO_LONG" || known.code === "OUTPUT_DIRECTORY_REQUIRED" ? 400 : 500 }
  );
}

export async function POST(request: Request) {
  try {
    await ensureRuntimeDependencies();

    const formData = await request.formData();
    const sourceType = formData.get("sourceType") === "url" ? "url" : "upload";
    const mode = normalizeMode(formData.get("mode"));
    const frameCount = normalizeFrameCount(formData.get("frameCount"));
    const { taskId, taskDir } = await createTaskDir();

    let videoPath: string;
    if (sourceType === "url") {
      const url = String(formData.get("url") ?? "").trim();
      if (!url || !/^https?:\/\//i.test(url)) {
        return NextResponse.json(
          { ok: false, error: { code: "INVALID_URL", message: "请输入有效的 http 或 https 视频 URL。" } },
          { status: 400 }
        );
      }
      videoPath = await downloadUrlVideo(taskDir, url);
    } else {
      const file = formData.get("file");
      if (!(file instanceof File) || file.size === 0) {
        return NextResponse.json(
          { ok: false, error: { code: "MISSING_FILE", message: "请先选择一个本地视频文件。" } },
          { status: 400 }
        );
      }
      videoPath = await saveUpload(taskDir, file);
    }

    const result = await extractFrames(taskId, taskDir, videoPath, mode, frameCount, sourceType);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
