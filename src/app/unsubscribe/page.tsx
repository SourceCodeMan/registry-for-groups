import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: { index: false, follow: false },
};

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ u?: string; t?: string; done?: string }>;
}) {
  const { u, t, done } = await searchParams;
  const action =
    u && t
      ? `/api/email/unsubscribe?u=${encodeURIComponent(u)}&t=${encodeURIComponent(t)}`
      : null;

  return (
    <main className="flex flex-1 flex-col items-center justify-center px-6 py-16">
      <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <Link href="/" className="text-lg font-semibold tracking-tight">
          🎁 Registry for Groups
        </Link>
        {done ? (
          <p className="text-sm">
            You’re unsubscribed. You won’t get reminder or update emails from us
            anymore. Account emails, like password resets and gift alerts, still
            come through.
          </p>
        ) : action ? (
          <form method="post" action={action} className="flex flex-col items-center gap-4">
            <p className="text-sm">
              Stop reminder and update emails from Registry for Groups? Account
              emails, like password resets and gift alerts, will still come through.
            </p>
            <Button type="submit">Unsubscribe</Button>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">
            This unsubscribe link isn’t complete. Use the link from the bottom of
            one of our emails.
          </p>
        )}
      </div>
    </main>
  );
}
