import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getJobAssetPath } from "@/lib/jobs";

export const runtime = "nodejs";

function contentType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".md") return "text/markdown; charset=utf-8";
  return "application/octet-stream";
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ jobId: string; assetPath: string[] }> }
) {
  try {
    const { jobId, assetPath } = await context.params;
    const filePath = await getJobAssetPath(jobId, assetPath);
    const data = await readFile(filePath);
    return new Response(data, {
      headers: {
        "Content-Type": contentType(filePath),
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    const known = error as { code?: string; message?: string };
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: known.code ?? "ASSET_NOT_FOUND",
          message: known.message ?? "没有找到任务资源。"
        }
      },
      { status: 404 }
    );
  }
}
