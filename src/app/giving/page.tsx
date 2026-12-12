import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";

// Fixed email entry point. History is always scoped to the signed-in account;
// the link itself carries no gift, recipient, or purchaser identifiers.
export default async function GivingEmailEntry() {
  const session = await getSession();
  const destination = "/app/giving";
  redirect(session?.user ? destination : `/login?redirect=${encodeURIComponent(destination)}`);
}
