import { existsSync } from "node:fs";
import { NextResponse } from "next/server";
import { getDebugLogPath, writeDebugLog } from "@/lib/media";

export const runtime = "nodejs";

export async function GET() {
  const debugLogPath = getDebugLogPath();
  const exists = existsSync(debugLogPath);
  await writeDebugLog("api/debug-log", "GET", { debugLogPath, exists });
  return NextResponse.json({ ok: true, debugLogPath, exists });
}
