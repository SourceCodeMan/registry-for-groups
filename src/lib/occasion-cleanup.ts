import "server-only";
import { cache } from "react";
import { sql } from "drizzle-orm";
import { db } from "@/db";

/** Use the same Eastern calendar for all viewers and purchases. */
export const syncOccasionGifts = cache(async (viewerId: string) => {
  await db.execute(sql`select public.registry_complete_occasion_gifts(
    ${viewerId}, (now() at time zone 'America/New_York')::date
  )`);
});
