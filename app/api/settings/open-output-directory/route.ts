import { existsSync } from "node:fs";
import { NextResponse } from "next/server";
import { getOutputRoot } from "@/lib/media";

export const runtime = "nodejs";

export async function POST() {
  const outputRoot = await getOutputRoot();
  if (!outputRoot || !existsSync(outputRoot)) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "OUTPUT_DIRECTORY_NOT_FOUND",
          message: "帧存放目录不存在，请重新选择。"
        }
      },
      { status: 404 }
    );
  }

  return NextResponse.json({ ok: true, outputRoot });
}
