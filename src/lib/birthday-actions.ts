"use server";

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { birthdayProfiles } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { revalidatePath } from "next/cache";

export type BirthdayResult = { error?: string; saved?: boolean };

export async function saveBirthdayAction(_previous: BirthdayResult, data: FormData): Promise<BirthdayResult> {
  const user = await requireUser();
  const rawMonth = data.get("month");
  const rawDay = data.get("day");
  if (rawMonth === "" && rawDay === "") {
    await db.delete(birthdayProfiles).where(eq(birthdayProfiles.userId, user.id));
  } else {
    const month = Number(rawMonth), day = Number(rawDay);
    const maxDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (!Number.isInteger(month) || month < 1 || month > 12 ||
        !Number.isInteger(day) || day < 1 || day > maxDays[month - 1]) {
      return { error: "Choose a valid month and day, or leave both blank." };
    }
    await db.insert(birthdayProfiles).values({ userId: user.id, month, day })
      .onConflictDoUpdate({ target: birthdayProfiles.userId, set: { month, day } });
  }
  revalidatePath("/app/account");
  return { saved: true };
}
