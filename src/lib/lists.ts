import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { items, lists } from "@/db/schema";
import { syncOccasionGifts } from "@/lib/occasion-cleanup";
import { getMembership } from "@/lib/session";

export type ListRow = typeof lists.$inferSelect;
export type ItemRow = typeof items.$inferSelect;

/** A user's own WISHLISTS in a group (newest activity first). Pick lists are
 *  a different beast and live in their own section, so they're excluded here. */
export async function getUserListsInGroup(
  userId: string,
  organizationId: string,
) {
  return db
    .select()
    .from(lists)
    .where(
      and(
        eq(lists.ownerUserId, userId),
        eq(lists.organizationId, organizationId),
        eq(lists.kind, "wishlist"),
      ),
    )
    .orderBy(asc(lists.createdAt));
}

/** A user's personal (ungrouped) wishlists — kept after being removed from a
 *  group. (Pick lists require a group, so this is wishlists by nature.) */
export async function getUserPersonalLists(userId: string) {
  return db
    .select()
    .from(lists)
    .where(
      and(
        eq(lists.ownerUserId, userId),
        isNull(lists.organizationId),
        eq(lists.kind, "wishlist"),
      ),
    )
    .orderBy(asc(lists.createdAt));
}

/**
 * Return a list only if `userId` owns it AND still belongs to its group.
 * Used to gate every owner-side mutation.
 */
export async function requireOwnedList(userId: string, listId: string) {
  const [list] = await db
    .select()
    .from(lists)
    .where(eq(lists.id, listId))
    .limit(1);
  if (!list || list.ownerUserId !== userId) return null;
  // Personal (ungrouped) list — owning it is enough.
  if (list.organizationId === null) return list;
  const membership = await getMembership(userId, list.organizationId);
  if (!membership) return null;
  return list;
}

/** Same guard, resolved from an item id. Returns { item, list }. */
export async function requireOwnedItem(userId: string, itemId: string) {
  await syncOccasionGifts(userId);
  const [row] = await db
    .select({ item: items, list: lists })
    .from(items)
    .innerJoin(lists, eq(items.listId, lists.id))
    .where(and(eq(items.id, itemId), isNull(items.occasionCompletedAt)))
    .limit(1);
  if (!row || row.list.ownerUserId !== userId) return null;
  if (row.list.organizationId === null) return row;
  const membership = await getMembership(userId, row.list.organizationId);
  if (!membership) return null;
  return row;
}

/**
 * Owner's view of one of their lists, with items in display order.
 * Deliberately NEVER touches the `claims` table — the owner must not be able
 * to learn (or infer) that anything has been claimed.
 */
export async function getOwnedListWithItems(userId: string, listId: string) {
  const list = await requireOwnedList(userId, listId);
  if (!list) return null;
  await syncOccasionGifts(userId);
  const rows = await db
    .select()
    .from(items)
    .where(and(eq(items.listId, listId), isNull(items.occasionCompletedAt)))
    .orderBy(asc(items.sortOrder), asc(items.createdAt));
  return { list, items: rows };
}
