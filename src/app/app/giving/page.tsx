import { ExternalLink } from "lucide-react";
import { requireUser } from "@/lib/session";
import { getMyClaims, type ClaimState } from "@/lib/claims";
import { getMyRemovedPurchases } from "@/lib/gift-removal";
import { formatPrice } from "@/lib/format";
import { ClaimButtons } from "@/components/claim-buttons";

export default async function GivingPage() {
  const me = await requireUser();
  const [myClaims, removed] = await Promise.all([
    getMyClaims(me.id),
    getMyRemovedPurchases(me.id),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Gifts you&apos;re giving
        </h1>
        <p className="text-sm text-muted-foreground">
          Everything you&apos;ve reserved or bought, across all your groups. Only
          you can see this.
        </p>
      </div>

      {removed.length > 0 && (
        <section aria-labelledby="removed-gifts" className="flex flex-col gap-3">
          <h2 id="removed-gifts" className="font-semibold">Removed from wishlists</h2>
          <p className="text-sm text-muted-foreground">
            These gifts were marked purchased before they were removed. This did not cancel any store orders.
          </p>
          {removed.map((gift) => (
            <div key={gift.id} className="rounded-lg border p-3">
              <p className="font-medium">{gift.itemTitle}</p>
              <p className="text-sm text-muted-foreground">
                {gift.ownerName ? `For ${gift.ownerName} · ` : ""}{gift.listTitle}
              </p>
            </div>
          ))}
        </section>
      )}

      {myClaims.length === 0 ? (
        <div className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
          {removed.length > 0
            ? "You have no active gift claims."
            : "You haven’t claimed any gifts yet. Open a group and browse someone’s list to reserve one."}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {myClaims.map((c) => (
            <div
              key={c.itemId}
              className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{c.itemTitle}</span>
                  {formatPrice(c.priceCents) && (
                    <span className="text-sm text-muted-foreground">
                      {formatPrice(c.priceCents)}
                    </span>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  For {c.ownerName} · {c.listTitle}
                  {c.groupName ? ` · ${c.groupName}` : " · personal list"}
                </p>
                {c.url && (
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex w-fit items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
                  >
                    View item <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
              <div className="shrink-0">
                {c.occasionCompletedAt ? (
                  <span className="text-sm text-muted-foreground">Occasion complete</span>
                ) : <ClaimButtons
                  itemId={c.itemId}
                  claimState={c.state as ClaimState}
                  mine={c.state as "reserved" | "purchased"}
                />}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
