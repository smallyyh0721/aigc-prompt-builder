import { NextResponse } from "next/server";
import { readJobResult } from "@/lib/jobs";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ jobId: string }> }) {
  try {
    const { jobId } = await context.params;
    const result = await readJobResult(jobId);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const known = error as { code?: string; message?: string };
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: known.code ?? "JOB_NOT_FOUND",
          message: known.message ?? "没有找到任务结果。"
        }
      },
      { status: known.code === "OUTPUT_DIRECTORY_REQUIRED" ? 400 : 404 }
    );
  }
}
