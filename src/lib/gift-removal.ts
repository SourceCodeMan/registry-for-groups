import "server-only";

import { db } from "@/db";
import { removedPurchasedGiftEmail, sendEmail } from "@/lib/email";
import { myRemovedPurchasesQuery, removedGiftBuyersQuery, removedListBuyersQuery } from "./gift-removal-queries";

type RemovedPurchase = {
  id: string;
  itemTitle: string;
  ownerName: string | null;
  listTitle: string;
};

// Called only with the ID of the authenticated account rendering its own
// Giving page. Never make this a client-callable Server Action or accept a
// buyer ID from a URL or form.
export async function getMyRemovedPurchases(buyerId: string): Promise<RemovedPurchase[]> {
  try {
    return await db.execute<RemovedPurchase>(myRemovedPurchasesQuery(buyerId));
  } catch {
    // Previews/local databases may not have the production-only audit setup.
    // Keep the regular Giving view usable, and surface the failure in logs.
    if (process.env.VERCEL_ENV === "production") {
      console.error("[gift-removal] failed to read buyer history");
    }
    return [];
  }
}

type BuyerNotice = { eventId: string; email: string; ownerName: string };
type ListBuyerNotice = BuyerNotice & { itemId: string; itemTitle: string };

async function sendBuyerNotices<T extends BuyerNotice>(
  getRecipients: () => PromiseLike<T[]>,
  titleFor: (recipient: T) => string,
): Promise<void> {
  try {
    if (!process.env.RESEND_API_KEY) {
      if (process.env.VERCEL_ENV === "production")
        console.error("[gift-removal] buyer email provider not configured");
      return;
    }
    const recipients = await getRecipients();
    // One operation per buyer and item, limited fan-out; the private Giving notice
    // still exists even if a delivery fails at the provider.
    for (let i = 0; i < recipients.length; i += 8) {
      const results = await Promise.allSettled(
        recipients.slice(i, i + 8).map((r) => sendEmail({
          to: r.email,
          idempotencyKey: `registry-gift-removed/${r.eventId}`,
          ...removedPurchasedGiftEmail(titleFor(r), r.ownerName),
        })),
      );
      if (results.some((r) => r.status === "rejected"))
        console.error("[gift-removal] some buyer emails were not accepted");
    }
  } catch {
    console.error("[gift-removal] failed to send buyer notices");
  }
}

export async function notifyBuyersOfRemovedGift(
  itemId: string,
  ownerId: string,
  itemTitle: string,
): Promise<void> {
  await sendBuyerNotices(
    () => db.execute<BuyerNotice>(removedGiftBuyersQuery(itemId, ownerId)),
    () => itemTitle,
  );
}

export async function notifyBuyersOfRemovedList(
  listId: string,
  ownerId: string,
  itemTitles: ReadonlyMap<string, string>,
  completedIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  await sendBuyerNotices(
    async () => (await db.execute<ListBuyerNotice>(removedListBuyersQuery(listId, ownerId))).filter((r) => !completedIds.has(r.itemId)),
    (r) => itemTitles.get(r.itemId) ?? r.itemTitle,
  );
}
