import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const folder = new URL('../drizzle/', import.meta.url);
try {
  for (const file of (await readdir(folder)).filter(f => /^\d+_.*\.sql$/.test(f)).sort()) {
    await db.exec(await readFile(new URL(file, folder), 'utf8'));
  }
  await db.exec(await readFile(new URL('0007_occasion_cleanup.sql', folder), 'utf8'));
  await db.exec(await readFile(new URL('ops/gift_history.sql', folder), 'utf8'));
  await db.exec(`
    INSERT INTO "user" (id,name,email) VALUES ('owner','Owner','owner@example.test'), ('buyer','Buyer','buyer@example.test'), ('buyer2','Buyer 2','buyer2@example.test'), ('other','Other','other@example.test');
    INSERT INTO organization (id,name,slug,created_at) VALUES ('g','Group','g',now());
    INSERT INTO member (id,organization_id,user_id,created_at) VALUES ('m1','g','owner',now()),('m2','g','buyer',now()),('m3','g','buyer2',now());
    INSERT INTO birthday_profiles VALUES ('owner',12,25);
    INSERT INTO lists (id,organization_id,owner_user_id,title,occasion,kind) VALUES
      ('x','g','owner','Christmas','christmas','wishlist'), ('b','g','owner','Birthday','birthday','wishlist'),
      ('n','g','owner','General','general','wishlist'), ('p','g','owner','Pick','christmas','pick'),
      ('other','g','other','No birthday','birthday','wishlist');
    INSERT INTO items (id,list_id,title,quantity) VALUES
      ('bought','x','Bought',1),('bought2','x','Both purchased',2),('partial','x','One of two',2),('reserved','x','Reserved',1),('unclaimed','x','Wish',1),('next','x','Next Christmas',1),('birthday','b','Birthday',1),('general','n','General',1),('pick','p','Pick',1),('missing','other','Missing birthday',1);
    INSERT INTO claims (id,item_id,buyer_user_id,state,updated_at) VALUES
      ('c1','bought','buyer','purchased','2026-12-24 20:00'),
      ('c2','bought2','buyer','purchased','2026-12-22'),('c3','bought2','buyer2','purchased','2026-12-23'),
      ('c4','partial','buyer','purchased','2026-12-24'),('c5','reserved','buyer','reserved','2026-12-24'),
      ('c6','next','buyer','purchased','2026-12-26 05:00'),('c7','birthday','buyer','purchased','2026-12-25 20:00'),
      ('c8','general','buyer','purchased','2026-12-24'),('c9','pick','buyer','purchased','2026-12-24'),('c10','missing','buyer','purchased','2026-12-24');
  `);
  const completed = async () => (await db.query('SELECT id FROM items WHERE occasion_completed_at IS NOT NULL ORDER BY id')).rows.map(r=>r.id);
  const sync = (who, day) => db.query('SELECT registry_complete_occasion_gifts($1,$2::date)', [who, day]);
  await sync('owner','2026-12-24'); assert.deepEqual(await completed(), []);
  await sync('buyer','2026-12-25'); assert.deepEqual(await completed(), ['bought','bought2']);
  await sync('owner','2026-12-26'); assert.deepEqual(await completed(), ['birthday','bought','bought2']);
  const recorded = (await db.query('SELECT occasion_completed_at FROM items WHERE id=\'bought\'')).rows[0].occasion_completed_at;
  await sync('buyer','2026-12-26'); assert.deepEqual((await db.query('SELECT occasion_completed_at FROM items WHERE id=\'bought\'')).rows[0].occasion_completed_at, recorded);
  await sync('buyer','2027-12-25'); assert.deepEqual(await completed(), ['birthday','bought','bought2','next']);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM claims')).rows[0].n,10);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM registry_audit.gift_history WHERE event_kind = 'claim_created'")).rows[0].n,10);
  assert.equal((await db.query("SELECT registry_birthday_in_year(2027,2,29)::text AS d")).rows[0].d,'2027-02-28');
  await assert.rejects(db.exec("UPDATE birthday_profiles SET month=4,day=31"), /birthday_profile_valid/);
  console.log('Occasion cleanup passed: Christmas and birthday boundaries, quantity, reservations, general/pick/no-profile lists, next-year purchases, audit preservation, idempotence, leap day, and validation.');
} finally { await db.close(); }
