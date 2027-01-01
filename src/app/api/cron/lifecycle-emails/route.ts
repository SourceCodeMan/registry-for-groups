import crypto from "crypto";
import { NextResponse } from "next/server";
import {
  previewLifecycleEmails,
  runLifecycleEmails,
  sendLifecycleSamples,
} from "@/lib/lifecycle-emails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/**
 * Called daily by Vercel Cron (see vercel.json), which sends
 * "Authorization: Bearer $CRON_SECRET". With the same header:
 *   ?dryRun=1  counts who would get each email today; sends nothing
 *   ?samples=1 sends every template to the first ADMIN_EMAILS address
 */
export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const url = new URL(req.url);
  try {
    if (url.searchParams.get("dryRun") === "1") {
      return NextResponse.json({ ok: true, ...(await previewLifecycleEmails()) });
    }
    if (url.searchParams.get("samples") === "1") {
      const admin = process.env.ADMIN_EMAILS?.split(",")[0]?.trim().toLowerCase();
      if (!admin) return NextResponse.json({ ok: false, error: "ADMIN_EMAILS is not set" }, { status: 400 });
      return NextResponse.json({ ok: true, ...(await sendLifecycleSamples(admin)) });
    }
    return NextResponse.json({ ok: true, ...(await runLifecycleEmails()) });
  } catch (e) {
    console.error("[lifecycle] run failed", (e as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
