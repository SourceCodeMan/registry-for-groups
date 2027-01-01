import { NextResponse } from "next/server";
import { recordUnsubscribe, verifyUnsubscribeToken } from "@/lib/unsubscribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST only, so link scanners that prefetch a GET can never unsubscribe
 * anyone. Handles both the mail app's one-click unsubscribe (RFC 8058,
 * body "List-Unsubscribe=One-Click") and the button on /unsubscribe.
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const userId = url.searchParams.get("u") ?? "";
  const token = url.searchParams.get("t") ?? "";
  if (!verifyUnsubscribeToken(userId, token)) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  try {
    await recordUnsubscribe(userId);
  } catch (e) {
    // A deleted account has nothing left to unsubscribe.
    console.error("[unsubscribe] failed", (e as Error).message);
  }

  const form = await req.formData().catch(() => null);
  if (form?.get("List-Unsubscribe") === "One-Click") {
    return NextResponse.json({ ok: true });
  }
  return NextResponse.redirect(new URL("/unsubscribe?done=1", url), 303);
}
