import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: "ELECTRON_PRELOAD_REQUIRED",
        message: "目录选择需要通过桌面版窗口执行。"
      }
    },
    { status: 400 }
  );
}
