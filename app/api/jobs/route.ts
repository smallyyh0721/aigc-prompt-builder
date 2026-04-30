import { NextResponse } from "next/server";
import { runSegmentJob } from "@/lib/jobs";
import { writeDebugLog } from "@/lib/media";

export const runtime = "nodejs";
export const maxDuration = 300;

function statusFor(code?: string) {
  if (code === "OUTPUT_DIRECTORY_REQUIRED" || code === "INVALID_VIDEO_FORMAT" || code === "VIDEO_TOO_LONG") return 400;
  if (code === "QWEN3_VL_FAILED") return 502;
  return 500;
}

function errorResponse(error: unknown) {
  const known = error as { code?: string; message?: string };
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: known.code ?? "PROMPT_COMPOSE_FAILED",
        message: known.message ?? "生成失败，请查看调试日志。"
      }
    },
    { status: statusFor(known.code) }
  );
}

export async function POST(request: Request) {
  await writeDebugLog("api/jobs", "POST:start");
  try {
    const formData = await request.formData();
    const result = await runSegmentJob(formData);
    await writeDebugLog("api/jobs", "POST:success", { jobId: result.jobId });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    await writeDebugLog("api/jobs", "POST:error", { error });
    return errorResponse(error);
  }
}
