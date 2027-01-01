import "server-only";
import crypto from "crypto";
import { db } from "@/db";
import { emailUnsubscribes } from "@/db/schema";
import { publicAppUrl } from "@/lib/email";

/**
 * Unsubscribe links carry the user id plus an HMAC of it, so no login is
 * needed and nobody can unsubscribe someone else by guessing an id. The key
 * is derived from BETTER_AUTH_SECRET with a purpose label, so it can't be
 * confused with any auth token.
 */
function key(): Buffer | null {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) return null;
  return crypto.createHmac("sha256", secret).update("registry:email-unsubscribe:v1").digest();
}

export function unsubscribeToken(userId: string): string | null {
  const k = key();
  if (!k) return null;
  return crypto.createHmac("sha256", k).update(userId).digest("base64url");
}

export function verifyUnsubscribeToken(userId: string, token: string): boolean {
  const expected = unsubscribeToken(userId);
  if (!expected || !userId || !token) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Page link for the footer, and the one-click endpoint for List-Unsubscribe. */
export function unsubscribeLinks(userId: string): { page: string; oneClick: string } | null {
  const base = publicAppUrl();
  const token = unsubscribeToken(userId);
  if (!base || !token) return null;
  const q = `u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}`;
  return {
    page: `${base}/unsubscribe?${q}`,
    oneClick: `${base}/api/email/unsubscribe?${q}`,
  };
}

export async function recordUnsubscribe(userId: string): Promise<void> {
  await db.insert(emailUnsubscribes).values({ userId }).onConflictDoNothing();
}
