import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const folder = new URL("../drizzle/", import.meta.url);
const migration = await readFile(new URL("ops/gift_history.sql", folder), "utf8");
try {
  for (const file of (await readdir(folder)).filter(f => /^\d+_.*\.sql$/.test(f)).sort()) {
    await db.exec(await readFile(new URL(file, folder), "utf8"));
  }
  await db.exec(`
    INSERT INTO "user" (id, name, email) VALUES ('receiver','Recipient','receiver@example.test'), ('giver','Giver','giver@example.test');
    INSERT INTO organization (id, name, slug, created_at) VALUES ('family','Family','family', now());
    INSERT INTO lists (id, organization_id, owner_user_id, title) VALUES
      ('list','family','receiver','Christmas'), ('list2','family','receiver','Birthday');
    INSERT INTO items (id,list_id,title) VALUES ('i1','list','Test strap'),('i2','list','Test mug'),('i3','list2','Test book');
    INSERT INTO claims (id,item_id,buyer_user_id,state) VALUES ('existing','i1','giver','purchased');
  `);
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(`
    INSERT INTO claims (id,item_id,buyer_user_id) VALUES ('reservation','i2','giver');
    UPDATE claims SET state='reserved' WHERE id='reservation';
    UPDATE claims SET state='purchased' WHERE id='reservation';
    UPDATE claims SET state='reserved' WHERE id='reservation';
    DELETE FROM claims WHERE id='reservation';
    INSERT INTO claims (id,item_id,buyer_user_id,state) VALUES ('p3','i3','giver','purchased');
  `);
  await db.exec("BEGIN; DELETE FROM items WHERE id='i3'; ROLLBACK;");
  await db.exec(`
    DELETE FROM "user" WHERE id='giver';
    DELETE FROM items WHERE id='i1';
    DELETE FROM lists WHERE id='list2';
  `);
  await db.exec(migration);
  const { rows } = await db.query(`
    SELECT event_kind, claim_id, item_title, recipient_id, buyer_id, previous_status, new_status, recorded_at
    FROM registry_audit.gift_history ORDER BY event_id
  `);
  assert.deepEqual(rows.map(r => [r.event_kind,r.claim_id,r.previous_status,r.new_status]), [
    ["existing_snapshot","existing",null,"purchased"],
    ["claim_created","reservation",null,"reserved"],
    ["status_changed","reservation","reserved","purchased"],
    ["status_changed","reservation","purchased","reserved"],
    ["claim_cancelled","reservation","reserved",null],
    ["claim_created","p3",null,"purchased"],
    ["item_removed","existing","purchased",null],
    ["list_removed","p3","purchased",null],
  ]);
  assert.ok(rows.every(r => r.buyer_id === "giver" && r.recipient_id === "receiver" && r.recorded_at instanceof Date));
  assert.equal(rows.at(-1).item_title, "Test book");
  for (const statement of ["DELETE FROM registry_audit.gift_history", "TRUNCATE registry_audit.gift_history", "UPDATE registry_audit.gift_history SET buyer_id = null"]) {
    await assert.rejects(db.exec(statement), /Gift history is append-only/);
  }
  await db.exec("CREATE ROLE app_reader; SET ROLE app_reader");
  await assert.rejects(db.query("SELECT * FROM registry_audit.gift_history"), /permission denied/);
  console.log("Gift history passed: backfill, reruns, create, status changes, cancellation, cascades, rollback, identity and privacy.");
} finally {
  await db.close();
}
