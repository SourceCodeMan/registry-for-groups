import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { emailLog, user as users } from "@/db/schema";
import { esc, publicAppUrl, sendEmail, shell } from "@/lib/email";
import { unsubscribeLinks } from "@/lib/unsubscribe";

/**
 * Lifecycle emails, sent by the daily cron (/api/cron/lifecycle-emails):
 *
 *  - welcome:   3 to 10 days after signup, if no list or no birthday yet
 *  - birthday:  14 to 21 days before the person's OWN birthday (never sent to
 *               anyone else, so birthdays stay private)
 *  - christmas: November 1 to 15, "start your Christmas list"
 *  - thanks:    December 27 to January 10, thank-you + add-your-birthday
 *
 * Each window is a range, not a single day, so a missed cron run catches up
 * the next day. email_log guarantees one send per person per kind per period.
 * Only verified accounts that haven't unsubscribed are emailed.
 */

export type LifecycleKind = "welcome" | "birthday" | "christmas" | "thanks";

type Candidate = {
  userId: string;
  email: string;
  name: string;
  period: string;
  hasBirthday: boolean;
  hasList: boolean;
  birthdayMonth: number | null;
  birthdayDay: number | null;
};

const MAX_SENDS_PER_RUN = 150;
// Resend's default limit is a few requests per second; stay well under it.
const SEND_GAP_MS = 600;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

function firstName(name: string) {
  const first = name.replace(/\s+/g, " ").trim().split(" ")[0]?.slice(0, 40);
  return first || "there";
}

/** Eastern calendar, matching how occasions are handled elsewhere. */
const TODAY = sql`(now() at time zone 'America/New_York')::date`;

const ELIGIBLE = sql`u.email_verified
  and not exists (select 1 from email_unsubscribes x where x.user_id = u.id)`;

const FLAGS = sql`
  exists (select 1 from birthday_profiles b where b.user_id = u.id) as "hasBirthday",
  exists (select 1 from lists l where l.owner_user_id = u.id and l.kind = 'wishlist') as "hasList"`;

function notSent(kind: LifecycleKind) {
  return sql`not exists (select 1 from email_log e
    where e.user_id = u.id and e.kind = ${kind} and e.period = c.period)`;
}

function candidates(kind: LifecycleKind, limit: number) {
  switch (kind) {
    case "welcome":
      return sql`
        select u.id as "userId", u.email, u.name, c.period, ${FLAGS},
          null::int as "birthdayMonth", null::int as "birthdayDay"
        from "user" u cross join (select 'once'::text as period) c
        where ${ELIGIBLE}
          and u.created_at <= now() - interval '3 days'
          and u.created_at > now() - interval '10 days'
          and (not exists (select 1 from birthday_profiles b where b.user_id = u.id)
            or not exists (select 1 from lists l where l.owner_user_id = u.id and l.kind = 'wishlist'))
          and ${notSent(kind)}
        order by u.created_at limit ${limit}`;
    case "birthday":
      return sql`
        select u.id as "userId", u.email, u.name, c.period, ${FLAGS},
          b.month as "birthdayMonth", b.day as "birthdayDay"
        from "user" u
        join birthday_profiles b on b.user_id = u.id
        cross join lateral (
          select case
            when public.registry_birthday_in_year(extract(year from ${TODAY})::int, b.month, b.day) >= ${TODAY}
              then public.registry_birthday_in_year(extract(year from ${TODAY})::int, b.month, b.day)
            else public.registry_birthday_in_year(extract(year from ${TODAY})::int + 1, b.month, b.day)
          end as next_day
        ) n
        cross join lateral (select extract(year from n.next_day)::int::text as period) c
        where ${ELIGIBLE}
          and n.next_day - ${TODAY} between 14 and 21
          and ${notSent(kind)}
        order by n.next_day limit ${limit}`;
    case "christmas":
      return sql`
        select u.id as "userId", u.email, u.name, c.period, ${FLAGS},
          null::int as "birthdayMonth", null::int as "birthdayDay"
        from "user" u
        cross join (select extract(year from ${TODAY})::int::text as period) c
        where ${ELIGIBLE}
          and extract(month from ${TODAY}) = 11 and extract(day from ${TODAY}) between 1 and 15
          and ${notSent(kind)}
        order by u.created_at limit ${limit}`;
    case "thanks":
      // The Christmas being thanked for: this year's in late December, last
      // year's in early January. Only people who had an account by Christmas.
      return sql`
        select u.id as "userId", u.email, u.name, c.period, ${FLAGS},
          null::int as "birthdayMonth", null::int as "birthdayDay"
        from "user" u
        cross join (select (case when extract(month from ${TODAY}) = 12
          then extract(year from ${TODAY})::int
          else extract(year from ${TODAY})::int - 1 end)::text as period) c
        where ${ELIGIBLE}
          and ((extract(month from ${TODAY}) = 12 and extract(day from ${TODAY}) >= 27)
            or (extract(month from ${TODAY}) = 1 and extract(day from ${TODAY}) <= 10))
          and u.created_at < make_date(c.period::int, 12, 25)
          and ${notSent(kind)}
        order by u.created_at limit ${limit}`;
  }
}

type Mail = { subject: string; heading: string; paragraphs: string[]; cta: { path: string; label: string } };

function compose(kind: LifecycleKind, c: Candidate): Mail {
  const hi = `Hi ${firstName(c.name)},`;
  switch (kind) {
    case "welcome":
      return {
        subject: "Getting the most out of Registry for Groups",
        heading: "Welcome to Registry for Groups",
        paragraphs: [
          hi,
          "Thanks for joining. Here's what makes it work best for your group.",
          ...(!c.hasList ? ["Add a few things you'd love to a wishlist. Paste a link and we fill in the details."] : []),
          ...(!c.hasBirthday ? ["Add your birthday on your account page. It only needs the month and day, and it lets us clear your purchased birthday gifts the day after so your list stays fresh."] : []),
          "Tom",
        ],
        cta: c.hasList ? { path: "/app/account", label: "Add your birthday" } : { path: "/app", label: "Start your wishlist" },
      };
    case "birthday": {
      const when = c.birthdayMonth && c.birthdayDay ? `on ${MONTHS[c.birthdayMonth - 1]} ${c.birthdayDay}` : "soon";
      return {
        subject: "Your birthday is coming up",
        heading: "Your birthday is coming up 🎂",
        paragraphs: [
          hi,
          `Your birthday is ${when}, so now is a good time to update your birthday list. Add a few things you'd love so your group has time to shop.`,
          "Tom",
        ],
        cta: { path: "/app", label: "Update your birthday list" },
      };
    }
    case "christmas":
      return {
        subject: "Time to start your Christmas list",
        heading: "Time to start your Christmas list 🎄",
        paragraphs: [
          hi,
          "Christmas is coming, and the earlier your list is up, the easier shopping is for your family. Add a few things you'd love to a Christmas list in your group.",
          "Tom",
        ],
        cta: { path: "/app", label: "Start your Christmas list" },
      };
    case "thanks":
      return {
        subject: c.hasBirthday ? "Thank you from Registry for Groups" : "Thank you, and one quick thing for your birthday",
        heading: "Thank you 🎁",
        paragraphs: [
          hi,
          "Thank you for using Registry for Groups this Christmas. I hope it made gift shopping a little easier for your family.",
          "If you had a Christmas list, the gifts people bought for you cleared off it on December 25, and anything nobody bought is still there for next time.",
          c.hasBirthday
            ? "Your birthday is already saved, so when it gets close you can start a birthday list in any of your groups so your family knows what you'd love."
            : "Now is a good time to add your birthday. It only needs the month and day, and it lets us clear your purchased birthday gifts the day after so your list stays fresh. While you're there, you can start a birthday list in any of your groups so your family knows what you'd love.",
          "Thanks again for being here.",
          "Tom",
        ],
        cta: c.hasBirthday ? { path: "/app", label: "Open your lists" } : { path: "/app/account", label: "Add your birthday" },
      };
  }
}

function render(kind: LifecycleKind, c: Candidate, base: string, postal: string) {
  const mail = compose(kind, c);
  const links = unsubscribeLinks(c.userId);
  if (!links) throw new Error("unsubscribe links unavailable");
  const ctaUrl = `${base}${mail.cta.path}`;
  const bodyHtml = mail.paragraphs.map((p) => `<p style="margin:0 0 12px">${esc(p)}</p>`).join("");
  const footerHtml = `You're getting this because you have a Registry for Groups account. ` +
    `<a href="${esc(links.page)}" style="color:#999">Unsubscribe</a> from these emails.<br>${esc(postal)}`;
  const text = [
    ...mail.paragraphs,
    `${mail.cta.label}: ${ctaUrl}`,
    "",
    `Unsubscribe from these emails: ${links.page}`,
    postal,
  ].join("\n\n");
  return {
    subject: mail.subject,
    html: shell(mail.heading, bodyHtml, { url: ctaUrl, label: mail.cta.label }, footerHtml),
    text,
    headers: {
      "List-Unsubscribe": `<${links.oneClick}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

export const KINDS: LifecycleKind[] = ["welcome", "birthday", "christmas", "thanks"];

function config() {
  const base = publicAppUrl();
  const postal = process.env.EMAIL_POSTAL_ADDRESS?.trim();
  const missing = [
    !base && "NEXT_PUBLIC_APP_URL",
    !postal && "EMAIL_POSTAL_ADDRESS",
    !process.env.BETTER_AUTH_SECRET && "BETTER_AUTH_SECRET",
  ].filter(Boolean) as string[];
  return { base: base ?? "", postal: postal ?? "", missing };
}

/** Counts who would get each email today. Sends nothing. */
export async function previewLifecycleEmails() {
  const counts: Record<string, number> = {};
  for (const kind of KINDS) {
    counts[kind] = (await db.execute<Candidate>(candidates(kind, 10_000))).length;
  }
  return { enabled: process.env.LIFECYCLE_EMAILS_ENABLED === "true", missing: config().missing, counts };
}

/**
 * Sends every template once to one address (an ADMIN_EMAILS account) so the
 * owner can see them. Logs nothing, so real sends are unaffected.
 */
export async function sendLifecycleSamples(adminEmail: string) {
  const { base, postal, missing } = config();
  if (missing.length) return { sent: 0, missing };
  const [me] = await db.select({ id: users.id, email: users.email, name: users.name })
    .from(users).where(sql`lower(${users.email}) = ${adminEmail.toLowerCase()}`).limit(1);
  if (!me) return { sent: 0, missing: ["an account for the ADMIN_EMAILS address"] };
  const sample: Candidate = {
    userId: me.id, email: me.email, name: me.name, period: "sample",
    hasBirthday: false, hasList: false, birthdayMonth: 3, birthdayDay: 14,
  };
  for (const kind of KINDS) {
    const mail = render(kind, sample, base, postal);
    await sendEmail({ to: me.email, ...mail, subject: `[Sample] ${mail.subject}` });
    await new Promise((r) => setTimeout(r, SEND_GAP_MS));
  }
  return { sent: KINDS.length, missing: [] };
}

/** The daily run. Does nothing unless LIFECYCLE_EMAILS_ENABLED=true. */
export async function runLifecycleEmails() {
  if (process.env.LIFECYCLE_EMAILS_ENABLED !== "true") {
    return { skipped: "LIFECYCLE_EMAILS_ENABLED is not true" };
  }
  const { base, postal, missing } = config();
  if (missing.length) return { skipped: `missing ${missing.join(", ")}` };

  const sent: Record<string, number> = {};
  let failed = 0;
  let budget = MAX_SENDS_PER_RUN;

  for (const kind of KINDS) {
    sent[kind] = 0;
    if (budget <= 0) break;
    const rows = await db.execute<Candidate>(candidates(kind, budget));
    for (const c of rows) {
      if (budget <= 0) break;
      // Claim first; an overlapping run or retry finds the row and skips.
      const claim = await db.insert(emailLog)
        .values({ userId: c.userId, kind, period: c.period })
        .onConflictDoNothing()
        .returning({ userId: emailLog.userId });
      if (claim.length === 0) continue;
      budget--;
      try {
        const mail = render(kind, c, base, postal);
        await sendEmail({
          to: c.email,
          ...mail,
          idempotencyKey: `lifecycle/${kind}/${c.period}/${c.userId}`,
        });
        sent[kind]++;
      } catch (e) {
        failed++;
        console.error("[lifecycle] send failed", kind, (e as Error).message);
        // Free the claim so tomorrow's run tries again.
        await db.delete(emailLog).where(and(
          eq(emailLog.userId, c.userId), eq(emailLog.kind, kind), eq(emailLog.period, c.period),
        ));
      }
      await new Promise((r) => setTimeout(r, SEND_GAP_MS));
    }
  }
  return { sent, failed, capped: budget <= 0 };
}
