import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

const origin = 'http://127.0.0.1:4317';
const password = 'Registry-fixture-Password-9!';
const db = postgres('postgres://registry_qa:fixture_only@127.0.0.1:55432/registry_qa', { max: 1 });
const outbox = async () => {
  const response = await fetch('http://127.0.0.1:4318/outbox', { signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error('Fixture mail capture is not available');
  return response.json();
};
test.afterAll(async () => { await db.end(); });

async function open(browser, phone = false, { beforeLocalScript } = {}) {
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  // One handler owns each request. Keep the network boundary active for this context.
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (beforeLocalScript && request.resourceType() === 'script' && url.pathname.startsWith('/_next/static/')) {
      await beforeLocalScript();
    }
    return route.continue();
  });
  return context.newPage();
}

async function login(page, email, key, { navigate = true } = {}) {
  if (navigate) await page.goto(origin + '/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

async function openRemovalEmail(page, notice) {
  expect(notice).toMatchObject({ accepted: true });
  expect(notice.text).toContain("Gifts I'm giving → Removed from wishlists");
  expect(notice.text).toContain('Open gift history: ' + origin + '/giving');
  expect(notice.text).toContain('did not cancel your store order');
  // Render the captured HTML without talking to a mail provider or outside URLs.
  await page.setContent(notice.html);
  await expect(page.getByText(/did not cancel your store order/)).toBeVisible();
  const link = page.getByRole('link', { name: 'Open gift history', exact: true });
  await expect(link).toHaveAttribute('href', origin + '/giving');
  await link.click();
}

async function signup(page, name) {
  // Every synthetic browser shares one loopback IP. Start fixture signups
  // with a fresh limiter window without changing the application's policies.
  await db.unsafe('delete from rate_limit');
  const email = 'qa-' + randomUUID() + '@example.test';
  await page.goto(origin + '/signup');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  const getVerification = async () => (await outbox()).find(n => n.to === email && n.subject.startsWith('Verify your'));
  await expect.poll(getVerification).toBeTruthy();
  const message = await getVerification();
  const verification = new URL(message.text.trim().split('\n').at(-1));
  expect(verification.origin).toBe(origin);
  return { email, verification };
}

async function verify(page, verification) {
  await page.goto(verification.href);
  await page.goto(origin + '/app');
  await expect(page.getByRole('heading', { name: 'Your groups' })).toBeVisible();
}

test('RG-ACCOUNT-001 sign up, reject unverified and wrong passwords, then sign in', async ({ browser }) => {
  const browserPage = await open(browser, true);
  const { email, verification } = await signup(browserPage, 'QA New Account');
  await login(browserPage, email, password);
  await expect(browserPage.getByText('Check your email to verify your account.', { exact: true })).toBeVisible();
  await verify(browserPage, verification);
  const fresh = await open(browser);
  await login(fresh, email, password + '-wrong');
  await expect(fresh.getByText('Invalid email or password.', { exact: true })).toBeVisible();
  await login(fresh, email, password);
  await expect(fresh.getByRole('heading', { name: 'Your groups' })).toBeVisible();
});

const gift = { purchased: 'QA Fleece Blanket', reserved: 'QA Enamel Mug', free: 'QA Unclaimed Puzzle', failure: 'QA Delivery Failure Trinket', released: 'QA Released Hat' };
const row = (page, title, button) => page.locator('div.rounded-lg.border.p-3')
  .filter({ has: page.getByText(title, { exact: true }) })
  .filter({ has: page.getByRole('button', { name: button, exact: true }) });

async function addGift(page, name, quantity = '1') {
  await page.getByRole('button', { name: '+ Add item', exact: true }).click();
  const modal = page.getByRole('dialog');
  await modal.getByLabel('Name', { exact: true }).fill(name);
  if (quantity !== '1') await modal.getByLabel('Quantity', { exact: true }).fill(quantity);
  await modal.getByRole('button', { name: 'Add item', exact: true }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

async function removeGift(page, title, accept) {
  const button = row(page, title, 'Delete item').getByRole('button', { name: 'Delete item', exact: true });
  const nextDialog = page.waitForEvent('dialog').then(async d => {
    const msg = d.message();
    await (accept ? d.accept() : d.dismiss());
    return msg;
  });
  const [, message] = await Promise.all([button.click(), nextDialog]);
  if (accept) await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  else await expect(page.getByText(title, { exact: true })).toBeVisible();
  return message;
}

test('RG-GIFT-001 purchase, anonymous owner warning, buyer-only removal and fallback history', async ({ browser }) => {
  const owner = await open(browser);
  const buyer = await open(browser, true);
  const holder = await open(browser);
  const stranger = await open(browser);
  const people = [];
  for (const [p, name] of [[owner, 'QA List Owner'], [buyer, 'QA Gift Buyer'],
    [holder, 'QA Gift Holder'], [stranger, 'QA Unrelated Member']]) {
    people.push(await signup(p, name));
  }
  for (const [i, p] of [owner, buyer, holder, stranger].entries()) await verify(p, people[i].verification);
  const [ownerEmail, buyerEmail, holderEmail] = people.map(p => p.email);
  const group = 'qa-' + randomUUID();
  const list = 'list-' + randomUUID();

  // Four fresh browser accounts and all gift changes are real app actions.
  // Only initial family membership and an empty wishlist are seeded.
  await db.begin(async tx => {
    const [recipient] = await tx.unsafe('select id from "user" where email = $1', [ownerEmail]);
    await tx.unsafe("insert into organization (id,name,slug,created_at) values ($1,'QA Family',$2,now())", [group, group]);
    await tx.unsafe("insert into member (id,organization_id,user_id,role,created_at) select id || '-qa-member',$1,id,case when email = $2 then 'owner' else 'member' end,now() from \"user\" where email in ($2,$3,$4)", [group, ownerEmail, buyerEmail, holderEmail]);
    await tx.unsafe("insert into lists (id,organization_id,owner_user_id,title) values ($1,$2,$3,'QA Winter Wishlist')", [list, group, recipient.id]);
  });
  await owner.reload();
  await owner.getByRole('link', { name: /QA Family/ }).click();
  await owner.getByRole('link', { name: /QA Winter Wishlist/ }).click();
  await addGift(owner, gift.purchased, '2');
  await addGift(owner, gift.reserved);
  await addGift(owner, gift.free);
  await addGift(owner, gift.failure);
  await addGift(owner, gift.released);
  await buyer.getByRole('link', { name: 'Gifts requested' }).click();
  await holder.getByRole('link', { name: 'Gifts requested' }).click();

  await row(buyer, gift.purchased, 'Reserve').getByRole('button', { name: 'Reserve', exact: true }).click();
  await expect(buyer.getByText('You reserved this', { exact: true })).toBeVisible();
  await row(buyer, gift.purchased, 'Mark purchased').getByRole('button', { name: 'Mark purchased', exact: true }).click();
  await expect(buyer.getByText("You're getting this", { exact: true })).toBeVisible();
  for (const title of [gift.purchased, gift.reserved]) {
    await row(holder, title, 'Reserve').getByRole('button', { name: 'Reserve', exact: true }).click();
    await expect(holder.getByText('You reserved this', { exact: true })).toHaveCount(title === gift.purchased ? 1 : 2);
  }
  await row(holder, gift.released, 'Reserve').getByRole('button', { name: 'Reserve', exact: true }).click();
  const release = row(holder, gift.released, 'Release').getByRole('button', { name: 'Release', exact: true });
  await release.click();
  await expect(row(holder, gift.released, 'Reserve').getByRole('button', { name: 'Reserve', exact: true })).toBeVisible();
  const releaseEvents = await db.unsafe('select event_kind from registry_audit.gift_history where list_id = $1 and item_title = $2 order by event_id', [list, gift.released]);
  expect(releaseEvents.map(e => e.event_kind)).toEqual(['claim_created', 'claim_cancelled']);
  await row(buyer, gift.failure, 'Mark purchased').getByRole('button', { name: 'Mark purchased', exact: true }).click();
  await expect(buyer.getByText("You're getting this", { exact: true })).toHaveCount(2);
  await owner.reload();
  await expect(owner.getByRole('button', { name: 'Mark purchased', exact: true })).toHaveCount(0);
  await expect(owner.locator('main')).not.toContainText('QA Gift Buyer');
  const byBuyer = m => m.subject === 'A gift you bought was removed from a wishlist';
  const ownerNudges = (await outbox()).filter(m => m.to === ownerEmail && !m.subject.startsWith('Verify your'));
  expect(ownerNudges).toHaveLength(1);
  expect(JSON.stringify(ownerNudges[0])).not.toMatch(/QA Fleece Blanket|QA Gift Buyer|QA Delivery Failure/);
  await stranger.getByRole('link', { name: 'Gifts requested' }).click();
  await expect(stranger.getByText(gift.purchased, { exact: true })).toHaveCount(0);
  await stranger.goto(origin + '/app/groups/' + group + '/lists/' + list);
  await expect(stranger.getByRole('heading', { name: 'QA Winter Wishlist' })).toHaveCount(0);
  await expect(stranger.getByRole('button', { name: 'Delete item', exact: true })).toHaveCount(0);

  const baseline = await removeGift(owner, gift.free, false);
  const claimed = await removeGift(owner, gift.purchased, false);
  expect(claimed.replace(gift.purchased, 'GIFT')).toBe(baseline.replace(gift.free, 'GIFT'));
  expect(claimed).toMatch(/may have already purchased/);
  expect((await outbox()).filter(byBuyer)).toHaveLength(0);
  await removeGift(owner, gift.reserved, true);
  await removeGift(owner, gift.purchased, true);
  await removeGift(owner, gift.failure, true);
  await expect.poll(async () => (await outbox()).filter(byBuyer).length).toBe(2);
  const notices = (await outbox()).filter(byBuyer);
  expect(notices.map(x => x.to)).toEqual([buyerEmail, buyerEmail]);
  expect(notices.find(x => x.text.includes(gift.purchased))).toMatchObject({ accepted: true, key: expect.stringMatching(/^registry-gift-removed\/\d+$/) });
  expect(notices.find(x => x.text.includes(gift.failure))).toMatchObject({ accepted: false });
  expect(notices.every(x => x.text.includes('did not cancel your store order'))).toBe(true);

  // The 404 correctly has no signed-in app header. Return to the app first.
  await stranger.goto(origin + '/app');
  for (const p of [buyer, holder, owner, stranger]) {
    await p.getByRole('link', { name: "Gifts I'm giving", exact: true }).click();
    const history = p.getByRole('heading', { name: 'Removed from wishlists', exact: true });
    if (p === buyer) {
      await expect(history).toBeVisible();
      await expect(p.getByText(gift.purchased, { exact: true })).toBeVisible();
      await expect(p.getByText(gift.failure, { exact: true })).toBeVisible();
      await expect(p.getByText(/This did not cancel any store orders/)).toBeVisible();
    } else {
      await expect(history).toHaveCount(0);
    }
  }
  const received = notices.find(x => x.text.includes(gift.purchased));
  // Exercise startup on a cold browser without a timing-dependent sleep.
  const loginUrl = origin + '/login?redirect=%2Fapp%2Fgiving';
  let releaseScripts;
  const scriptsReady = new Promise(resolve => { releaseScripts = resolve; });
  let markHeld;
  const scriptHeld = new Promise(resolve => { markHeld = resolve; });
  const freshPhone = await open(browser, true, {
    beforeLocalScript: () => {
      markHeld();
      return scriptsReady;
    },
  });
  const openNotice = openRemovalEmail(freshPhone, received);
  try {
    await freshPhone.waitForURL(loginUrl, { waitUntil: 'commit' });
    await scriptHeld;
    await expect(freshPhone.getByLabel('Email', { exact: true })).toBeDisabled();
    await expect(freshPhone.locator('button[type="submit"]')).toBeDisabled();
    await expect(freshPhone).toHaveURL(loginUrl);
  } finally {
    releaseScripts();
    await openNotice;
  }
  const [signedIn] = await Promise.all([
    freshPhone.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/sign-in/email' &&
      response.request().method() === 'POST'),
    login(freshPhone, buyerEmail, password, { navigate: false }),
  ]);
  expect(signedIn.ok()).toBe(true);
  await expect(freshPhone).toHaveURL(origin + '/app/giving');
  const removedOnPhone = freshPhone.getByRole('region', { name: 'Removed from wishlists' });
  const purchasedCard = removedOnPhone.locator('div.rounded-lg.border.p-3')
    .filter({ has: freshPhone.getByText(gift.purchased, { exact: true }) });
  await expect(purchasedCard).toHaveCount(1);
  await expect(purchasedCard.getByText(gift.purchased, { exact: true })).toBeVisible();
  await expect(purchasedCard.getByText('For QA List Owner · QA Winter Wishlist', { exact: true })).toBeVisible();
  await freshPhone.context().close();

  // Anyone reusing the same generic link sees only their own history.
  const forwarded = await stranger.context().newPage();
  await openRemovalEmail(forwarded, received);
  await expect(forwarded).toHaveURL(origin + '/app/giving');
  await expect(forwarded.getByRole('heading', { name: 'Removed from wishlists' })).toHaveCount(0);
  await expect(forwarded.getByText(gift.purchased, { exact: true })).toHaveCount(0);
  await forwarded.close();
  const events = await db.unsafe('select h.event_kind, h.previous_status, h.new_status, u.email from registry_audit.gift_history h join "user" u on u.id = h.buyer_id where h.list_id = $1 and h.item_title = $2 order by h.event_id', [list, gift.purchased]);
  expect(events.filter(e => e.email === buyerEmail).map(e => [e.event_kind, e.previous_status, e.new_status])).toEqual([
    ['claim_created', null, 'reserved'], ['status_changed', 'reserved', 'purchased'], ['item_removed', 'purchased', null],
  ]);
  expect(events.filter(e => e.email === holderEmail).map(e => [e.event_kind, e.previous_status, e.new_status])).toEqual([
    ['claim_created', null, 'reserved'], ['item_removed', 'reserved', null],
  ]);
});

async function emailInviteFixture(browser, name) {
  const owner = await open(browser);
  const invitee = await open(browser, true);
  const outsider = await open(browser);
  const pages = [owner, invitee, outsider];
  const people = [];
  for (const [i, p] of pages.entries()) people.push(await signup(p, ['QA Group Organizer', 'QA Family Invitee', 'QA Outsider'][i]));
  for (const [i, p] of pages.entries()) await verify(p, people[i].verification);
  await owner.getByRole('link', { name: 'New group', exact: true }).click();
  await owner.getByLabel('Group name', { exact: true }).fill(name);
  await owner.getByRole('button', { name: 'Create group', exact: true }).click();
  await expect(owner.getByRole('heading', { name, exact: true })).toBeVisible();
  const groupUrl = owner.url();
  const targetEmail = people[1].email;
  await owner.getByPlaceholder('name@example.com').fill(targetEmail);
  await owner.getByRole('button', { name: 'Send', exact: true }).click();
  const getInvite = async () => (await outbox()).find(n => n.to === targetEmail && n.subject.startsWith("You're invited to"));
  await expect.poll(getInvite).toBeTruthy();
  const link = new URL((await getInvite()).text.trim().split('\n').at(-1));
  expect(link.origin).toBe(origin);
  expect(link.pathname).toMatch(/^\/join\//);
  return { owner, invitee, outsider, name, groupUrl, targetEmail, link };
}

test('RG-INVITE-001 an emailed invite rejects a different signed-in address', async ({ browser }) => {
  const { outsider, invitee, groupUrl, targetEmail, link } = await emailInviteFixture(browser, 'QA Email Invite Address');
  await outsider.goto(link.href);
  await outsider.getByRole('button', { name: 'Accept & join', exact: true }).click();
  await expect(outsider.getByText('This invite is invalid or has expired.', { exact: true })).toBeVisible();
  await expect(outsider).not.toHaveURL(groupUrl);

  // An already-issued session must not bypass the current verified-email check.
  await db.unsafe('update "user" set email_verified = false where email = $1', [targetEmail]);
  await invitee.goto(link.href);
  await invitee.getByRole('button', { name: 'Accept & join', exact: true }).click();
  await expect(invitee.getByText('This invite is invalid or has expired.', { exact: true })).toBeVisible();
  await db.unsafe('update "user" set email_verified = true where email = $1', [targetEmail]);
  await invitee.reload();
  await invitee.getByRole('button', { name: 'Accept & join', exact: true }).click();
  await expect(invitee).toHaveURL(groupUrl);
});

test('RG-GROUP-001 create a family, accept an invite once, and manage a wishlist', async ({ browser }, info) => {
  const { owner, invitee, outsider, name, groupUrl, targetEmail, link } = await emailInviteFixture(browser, 'QA Family Invite Test');
  await invitee.goto(link.href);
  await invitee.getByRole('button', { name: 'Accept & join', exact: true }).click();
  await expect(invitee).toHaveURL(groupUrl);
  await expect(invitee.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(invitee.getByRole('button', { name: 'Create invite link', exact: true })).toHaveCount(0);
  await outsider.goto(link.href);
  await expect(outsider.getByText('Invite not available', { exact: true })).toBeVisible();

  await owner.getByRole('link', { name: 'New list', exact: true }).click();
  await owner.getByLabel('List name', { exact: true }).fill('QA Whole List Removal');
  await owner.getByRole('button', { name: 'Create list', exact: true }).click();
  await expect(owner.getByRole('heading', { name: 'QA Whole List Removal', exact: true })).toBeVisible();
  const listId = new URL(owner.url()).pathname.split('/').at(-1);
  const item = 'QA Lamp on Entirely Removed List';
  const failed = 'QA Delivery Failure on Entirely Removed List';
  const reservation = 'QA Reserved but Unbought on Removed List';
  const unclaimed = 'QA Unclaimed on Removed List';
  for (const title of [item, failed, reservation, unclaimed]) await addGift(owner, title);
  await invitee.getByRole('link', { name: 'Gifts requested' }).click();
  for (const [i, title] of [item, failed].entries()) {
    await row(invitee, title, 'Mark purchased').getByRole('button', { name: 'Mark purchased', exact: true }).click();
    await expect(invitee.getByText("You're getting this", { exact: true })).toHaveCount(i + 1);
  }
  await row(invitee, reservation, 'Reserve').getByRole('button', { name: 'Reserve', exact: true }).click();
  await expect(invitee.getByText('You reserved this', { exact: true })).toBeVisible();
  const removalNotices = async () => (await outbox()).filter(n =>
    n.subject === 'A gift you bought was removed from a wishlist' &&
    [item, failed, reservation, unclaimed].some(title => n.text.includes(title)));
  await owner.reload();
  const deleteList = owner.getByRole('button', { name: 'Delete list', exact: true });
  async function confirmListDeletion(accept) {
    const dialog = owner.waitForEvent('dialog').then(async d => {
      const warning = d.message();
      await (accept ? d.accept() : d.dismiss());
      return warning;
    });
    const [, warning] = await Promise.all([deleteList.click(), dialog]);
    return warning;
  }
  const cancelledWarning = await confirmListDeletion(false);
  await expect(owner.getByRole('heading', { name: 'QA Whole List Removal' })).toBeVisible();
  expect(await removalNotices()).toHaveLength(0);
  const warning = await confirmListDeletion(true);
  expect(warning).toBe(cancelledWarning);
  expect(warning).toMatch(/(?:may|might) have already purchased/);
  expect(warning).not.toMatch(/QA Family Invitee|QA Lamp|QA Delivery Failure|QA Reserved/);
  await expect(owner).toHaveURL(groupUrl);
  await expect.poll(async () => (await removalNotices()).length).toBe(2);
  const notices = await removalNotices();
  expect(notices.map(n => n.to)).toEqual([targetEmail, targetEmail]);
  expect(notices.find(n => n.text.includes(item))).toMatchObject({ accepted: true, key: expect.stringMatching(/^registry-gift-removed\/\d+$/) });
  expect(notices.find(n => n.text.includes(failed))).toMatchObject({ accepted: false, key: expect.stringMatching(/^registry-gift-removed\/\d+$/) });
  expect(new Set(notices.map(n => n.key)).size).toBe(2);
  expect(notices.every(n => n.text.includes('did not cancel your store order'))).toBe(true);
  const listNoticePage = await invitee.context().newPage();
  await openRemovalEmail(listNoticePage, notices.find(x => x.text.includes(item)));
  await expect(listNoticePage).toHaveURL(origin + '/app/giving');
  await expect(listNoticePage.getByText(item, { exact: true })).toBeVisible();
  await listNoticePage.close();
  await invitee.getByRole('link', { name: "Gifts I'm giving", exact: true }).click();
  await expect(invitee.getByRole('heading', { name: 'Removed from wishlists', exact: true })).toBeVisible();
  await expect(invitee.getByText(item, { exact: true })).toBeVisible();
  await expect(invitee.getByText(failed, { exact: true })).toBeVisible();
  await expect(invitee.getByText(reservation, { exact: true })).toHaveCount(0);
  await owner.getByRole('link', { name: "Gifts I'm giving", exact: true }).click();
  await expect(owner.getByRole('heading', { name: 'Removed from wishlists', exact: true })).toHaveCount(0);
  await expect(owner.getByText(item, { exact: true })).toHaveCount(0);
  await owner.goto(groupUrl);
  const events = await db.unsafe('select event_id::text, event_kind, previous_status, item_title from registry_audit.gift_history where list_id = $1 order by event_id', [listId]);
  for (const [title, state] of [[item, 'purchased'], [failed, 'purchased'], [reservation, 'reserved']]) {
    const history = events.filter(x => x.item_title === title);
    expect(history.map(x => [x.event_kind, x.previous_status])).toEqual([['claim_created', null], ['list_removed', state]]);
    if (state === 'purchased') expect(notices.find(n => n.text.includes(title)).key).toBe('registry-gift-removed/' + history[1].event_id);
  }
  expect(events.some(x => x.item_title === unclaimed)).toBe(false);
  expect(await removalNotices()).toHaveLength(2);
  await info.attach('whole-list-deletion.json', { body: JSON.stringify({
    privatePurchaseNotices: notices.length, accepted: notices.filter(n => n.accepted).length,
    buyerHistoryVisibleAfterFailedDelivery: true,
  }), contentType: 'application/json' });

  // The owner's explicitly shareable link keeps its original unbound behavior.
  await owner.getByRole('button', { name: 'Create invite link', exact: true }).click();
  const shareable = owner.locator('input[readonly][value*="/join/"]');
  await expect(shareable).toBeVisible();
  const url = new URL(await shareable.inputValue());
  expect(url.origin).toBe(origin);
  await outsider.goto(url.href);
  await outsider.getByRole('button', { name: 'Accept & join', exact: true }).click();
  await expect(outsider).toHaveURL(groupUrl);
});
