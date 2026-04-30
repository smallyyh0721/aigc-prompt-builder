import { existsSync } from "node:fs";
import { NextResponse } from "next/server";
import { getFramesDir, writeDebugLog } from "@/lib/media";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { taskId?: string };
  const taskId = String(body.taskId ?? "").trim();
  await writeDebugLog("api/open-frames-directory", "POST:start", { taskId });

  if (!taskId) {
    await writeDebugLog("api/open-frames-directory", "POST:missingTaskId");
    return NextResponse.json(
      { ok: false, error: { code: "MISSING_TASK_ID", message: "缺少任务 ID。" } },
      { status: 400 }
    );
  }

  const framesDir = await getFramesDir(taskId);
  if (!existsSync(framesDir)) {
    await writeDebugLog("api/open-frames-directory", "POST:notFound", { taskId, framesDir });
    return NextResponse.json(
      { ok: false, error: { code: "FRAMES_DIR_NOT_FOUND", message: "帧目录不存在。" } },
      { status: 404 }
    );
  }

  await writeDebugLog("api/open-frames-directory", "POST:success", { taskId, framesDir });
  return NextResponse.json({ ok: true, framesDir });
}
