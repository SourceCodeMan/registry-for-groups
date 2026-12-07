import { sql } from "drizzle-orm";

export function removedGiftBuyersQuery(itemId: string, ownerId: string) {
  return sql`
    SELECT DISTINCT ON (h.buyer_id) h.event_id::text AS "eventId",
      buyer.email, owner.name AS "ownerName"
    FROM registry_audit.gift_history h
    JOIN public."user" buyer ON buyer.id = h.buyer_id AND buyer.email_verified
    JOIN public."user" owner ON owner.id = h.recipient_id
    WHERE h.item_id = ${itemId} AND h.recipient_id = ${ownerId}
      AND h.event_kind = 'item_removed' AND h.previous_status = 'purchased'
      AND h.buyer_id <> h.recipient_id
    ORDER BY h.buyer_id, h.event_id DESC
  `;
}

export function removedListBuyersQuery(listId: string, ownerId: string) {
  return sql`
    SELECT DISTINCT ON (h.item_id, h.buyer_id) h.event_id::text AS "eventId",
      h.item_id AS "itemId", h.item_title AS "itemTitle",
      buyer.email, owner.name AS "ownerName"
    FROM registry_audit.gift_history h
    JOIN public."user" buyer ON buyer.id = h.buyer_id AND buyer.email_verified
    JOIN public."user" owner ON owner.id = h.recipient_id
    WHERE h.list_id = ${listId} AND h.recipient_id = ${ownerId}
      AND h.event_kind = 'list_removed' AND h.previous_status = 'purchased'
      AND h.buyer_id <> h.recipient_id
    ORDER BY h.item_id, h.buyer_id, h.event_id DESC
  `;
}

export function myRemovedPurchasesQuery(buyerId: string) {
  return sql`
    SELECT h.event_id::text AS id, h.item_title AS "itemTitle",
      owner.name AS "ownerName", h.list_title AS "listTitle"
    FROM registry_audit.gift_history h
    LEFT JOIN public."user" owner ON owner.id = h.recipient_id
    WHERE h.buyer_id = ${buyerId} AND h.buyer_id <> h.recipient_id
      AND h.event_kind IN ('item_removed', 'list_removed')
      AND h.previous_status = 'purchased'
    ORDER BY h.event_id DESC
    LIMIT 100
  `;
}
