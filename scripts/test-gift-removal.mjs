import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { myRemovedPurchasesQuery, removedGiftBuyersQuery } from "../src/lib/gift-removal-queries.ts";

const pg = new PGlite();
const db = drizzle(pg);
const folder = new URL("../drizzle/", import.meta.url);
try {
  for (const file of (await readdir(folder)).filter(f => /^\d+_.*\.sql$/.test(f)).sort()) {
    await pg.exec(await readFile(new URL(file, folder), "utf8"));
  }
  await pg.exec(await readFile(new URL("ops/gift_history.sql", folder), "utf8"));
  await pg.exec(`
    INSERT INTO "user" (id, name, email, email_verified) VALUES
      ('owner','Owner','owner@example.test',true),
      ('paid','Paid','paid@example.test',true),
      ('held','Held','held@example.test',true),
      ('new','New','new@example.test',false),
      ('paid2','Paid 2','paid2@example.test',true),
      ('stranger','Unrelated','stranger@example.test',true);
    INSERT INTO organization (id, name, slug, created_at) VALUES ('family','Family','family', now());
    INSERT INTO lists (id, organization_id, owner_user_id, title) VALUES ('list','family','owner','Christmas');
    INSERT INTO items (id,list_id,title) VALUES ('i1','list','Test strap'), ('i2','list','Test hat');
    INSERT INTO claims (id,item_id,buyer_user_id,state) VALUES
      ('c1','i1','paid','reserved'), ('c2','i1','held','reserved'),
      ('c3','i1','new','purchased'), ('c4','i1','paid2','purchased');
    UPDATE claims SET state='purchased' WHERE id='c1';
  `);
  assert.equal((await db.execute(removedGiftBuyersQuery("i1","owner"))).rows.length,0);
  await pg.exec("BEGIN; DELETE FROM items WHERE id='i1'; ROLLBACK;");
  assert.equal((await db.execute(myRemovedPurchasesQuery("paid"))).rows.length,0);
  await pg.exec("DELETE FROM items WHERE id='i1'; DELETE FROM items WHERE id='i2';");
  const targets = (await db.execute(removedGiftBuyersQuery("i1","owner"))).rows;
  assert.deepEqual(targets.map(r => r.email).sort(),["paid2@example.test","paid@example.test"].sort());
  assert.equal(new Set(targets.map(r => r.eventId)).size,2);
  assert.equal((await db.execute(removedGiftBuyersQuery("i1","stranger"))).rows.length,0);
  assert.equal((await db.execute(removedGiftBuyersQuery("i2","owner"))).rows.length,0);
  for (const id of ["owner","held","stranger"])
    assert.equal((await db.execute(myRemovedPurchasesQuery(id))).rows.length,0);
  for (const id of ["paid","paid2","new"]) {
    const [row] = (await db.execute(myRemovedPurchasesQuery(id))).rows;
    assert.equal(row.itemTitle,"Test strap");
    assert.equal(row.ownerName,"Owner");
    assert.equal(row.listTitle,"Christmas");
  }
  console.log("Gift removal passed: exact purchased recipients, privacy, rollback, and private Giving history.");
} finally {
  await pg.close();
}
