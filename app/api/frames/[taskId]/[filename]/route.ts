import { NextResponse } from "next/server";
import { readFrame } from "@/lib/media";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ taskId: string; filename: string }> }
) {
  try {
    const { taskId, filename } = await params;
    const buffer = await readFrame(taskId, filename);
    return new NextResponse(buffer, {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=3600"
      }
    });
  } catch {
    return NextResponse.json({ ok: false, error: { code: "FRAME_NOT_FOUND", message: "帧文件不存在。" } }, { status: 404 });
  }
}
