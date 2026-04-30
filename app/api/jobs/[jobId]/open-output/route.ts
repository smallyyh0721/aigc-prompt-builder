import { NextResponse } from "next/server";
import { getJobDir } from "@/lib/jobs";

export const runtime = "nodejs";

export async function POST(_request: Request, context: { params: Promise<{ jobId: string }> }) {
  try {
    const { jobId } = await context.params;
    const jobDir = await getJobDir(jobId);
    return NextResponse.json({ ok: true, jobDir });
  } catch (error) {
    const known = error as { code?: string; message?: string };
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: known.code ?? "OPEN_JOB_DIRECTORY_FAILED",
          message: known.message ?? "读取任务目录失败。"
        }
      },
      { status: known.code === "OUTPUT_DIRECTORY_REQUIRED" ? 400 : 500 }
    );
  }
}
