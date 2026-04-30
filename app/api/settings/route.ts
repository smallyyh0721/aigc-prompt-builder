import { NextResponse } from "next/server";
import { hasDashscopeApiKey } from "@/lib/jobs";
import { readSettings, setOutputRoot, writeDebugLog } from "@/lib/media";

export const runtime = "nodejs";

export async function GET() {
  await writeDebugLog("api/settings", "GET:start");
  try {
    const settings = await readSettings();
    await writeDebugLog("api/settings", "GET:success", { outputRoot: settings.outputRoot });
    return NextResponse.json({ ok: true, outputRoot: settings.outputRoot, hasApiKey: hasDashscopeApiKey() });
  } catch (error) {
    await writeDebugLog("api/settings", "GET:error", { error });
    throw error;
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { outputRoot?: string };
  const outputRoot = String(body.outputRoot ?? "").trim();
  await writeDebugLog("api/settings", "POST:start", { outputRoot });

  if (!outputRoot) {
    await writeDebugLog("api/settings", "POST:missingOutputRoot");
    return NextResponse.json(
      { ok: false, error: { code: "MISSING_OUTPUT_ROOT", message: "请选择帧存放目录。" } },
      { status: 400 }
    );
  }

  try {
    const settings = await setOutputRoot(outputRoot);
    await writeDebugLog("api/settings", "POST:success", { outputRoot: settings.outputRoot });
    return NextResponse.json({ ok: true, outputRoot: settings.outputRoot, hasApiKey: hasDashscopeApiKey() });
  } catch (error) {
    await writeDebugLog("api/settings", "POST:error", { outputRoot, error });
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "SAVE_OUTPUT_ROOT_FAILED",
          message: error instanceof Error ? error.message : "保存帧存放目录失败。"
        }
      },
      { status: 500 }
    );
  }
}
