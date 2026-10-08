import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { parseProduct, parseProductQuery, parseBindings, guardedBatch, saveMapping, publishCatalog, handleProducts, catalogDocument } from "./catalog";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
const migrationsRoot = new URL("../../../drizzle/", import.meta.url);
const id = "11111111-1111-4111-8111-111111111111";
const liveOnlyId = "22222222-2222-4222-8222-222222222222";
const draftBindingId = "33333333-3333-4333-8333-333333333333";
const liveBindingId = "44444444-4444-4444-8444-444444444444";
function migratedFixture() {
 const db = new Database(":memory:"); db.exec("PRAGMA foreign_keys=ON");
 const migrations = readdirSync(migrationsRoot).filter(name => /^000[0-6].*\.sql$/.test(name)).sort();
 for (const name of migrations) db.exec(readFileSync(new URL(name, migrationsRoot), "utf8"));
 db.exec(`INSERT INTO user(id,name,email,created_at,updated_at) VALUES('owner','Owner','owner@example.com',1,1)`);
 const draft = {version:1,storeName:"Draft name",currency:"USD",products:[{id,name:"Draft",priceMinor:100,imageUrl:"https://cdn.example.com/a.png",status:"inactive",metadata:{sku:"sku-a"}}],bindings:[{kind:"existing",id:draftBindingId,productId:id,target:{pathname:"/a",selector:"#buy"},tracking:"keep"}]};
 const live = {...draft,storeName:"Live name",currency:"EUR",products:[{...draft.products[0],name:"Live",priceMinor:999},{id:liveOnlyId,name:"Only live",priceMinor:450}],bindings:[{...draft.bindings[0],id:liveBindingId}]};
 db.query(`INSERT INTO merchant(id,owner_user_id,name,website_url,site_origin,currency,created_at,updated_at,draft_document,live_document,draft_revision,live_revision,site_revision,live_site_revision,cart_appearance_revision) VALUES('m','owner','Merchant','https://shop.example.com/','https://shop.example.com','TRY',1,2,?,?,7,4,2,2,9)`).run(JSON.stringify(draft),JSON.stringify(live));
 db.exec(readFileSync(new URL("0007_normalized_catalog.sql", migrationsRoot),"utf8")); return db;
}
function d1(db:Database):D1Database {
 class Statement {
  values:(string|number|null)[]=[];
  constructor(readonly sql:string){}
  bind(...values:(string|number|null)[]){this.values=values;return this;}
  async first(){return db.query(this.sql).get(...this.values);}
  async all(){return this.execute();}
  execute(){const statement=db.query(this.sql);const results=statement.all(...this.values);return {success:true,results,meta:{changes:db.query<{ changes: number }, []>("SELECT changes() AS changes").get()!.changes}};}
 }
 return {prepare:(sql:string)=>new Statement(sql),batch:async(statements:Statement[])=>db.transaction(()=>statements.map(s=>s.execute()))()} as unknown as D1Database;
}
function activeFixture(){const db=migratedFixture();db.exec(`INSERT INTO session(id,token,user_id,expires_at,created_at,updated_at) VALUES('session','token','owner',9999999999999,1,1);UPDATE merchant SET verified_at=1;UPDATE catalog_product SET status='active' WHERE channel='draft'`);return {db,env:d1(db),authority:{merchantId:'m',userId:'owner',sessionId:'session'}};}
describe("normalized migration",()=>{
 test("preserves independent draft/live values and all metadata",()=>{ const db=migratedFixture(); expect(db.query("SELECT price_minor FROM catalog_product WHERE channel='live' AND id=?").get(id)).toEqual({price_minor:999}); expect(db.query("SELECT metadata_json FROM catalog_product WHERE channel='draft' AND id=?").get(id)).toEqual({metadata_json:'{"sku":"sku-a"}'}); expect(db.query("SELECT id FROM catalog_product WHERE channel='live' AND id=?").get(liveOnlyId)).toEqual({id:liveOnlyId}); expect(db.query("SELECT store_name,currency FROM catalog_state WHERE channel='live'").get()).toEqual({store_name:"Live name",currency:"EUR"}); expect(db.query("SELECT draft_revision,live_revision,cart_appearance_revision FROM merchant").get()).toEqual({draft_revision:7,live_revision:4,cart_appearance_revision:9}); expect(db.query("SELECT id,metadata_json FROM catalog_binding WHERE channel='draft'").get()).toEqual({id:draftBindingId,metadata_json:'{"tracking":"keep"}'}); db.close(); });
 test("permits multiple owned stores and forbids non-owner roles",()=>{const db=migratedFixture(); db.exec(`INSERT INTO merchant(id,owner_user_id,name,website_url,site_origin,currency,created_at,updated_at) VALUES('m2','owner','Second','https://second.example.com','https://second.example.com','TRY',1,1)`); expect(()=>db.exec(`INSERT INTO merchant_membership VALUES('m2','owner','admin',1)`)).toThrow(); db.close();});
});
describe("catalog inputs",()=>{
 test("accepts single products and retains metadata",()=>expect(parseProduct({id,name:"Çay",priceMinor:4990,status:"active",metadata:{sku:"C"}})).toMatchObject({id,metadata:{sku:"C"}}));
 test("limits pages rather than total catalog",()=>{expect(parseProductQuery(new URLSearchParams("limit=100&q=çay")).limit).toBe(100); expect(()=>parseProductQuery(new URLSearchParams("limit=101"))).toThrow();});
 test("validates mapping-only save and rejects duplicate positions",()=>{const b={kind:"existing" as const,id,productId:id,target:{pathname:"/a",selector:"#buy"}}; expect(parseBindings([b],"/a")).toEqual([b]); expect(()=>parseBindings([b,{...b,id:"22222222-2222-4222-8222-222222222222"}],"/a")).toThrow();});
});
describe("atomic catalog authority and publication",()=>{
 test("zero-row admissions gate every dependent write",async()=>{const {db,env,authority}=activeFixture();const admitted=await guardedBatch(env,{...authority,userId:'intruder'},7,g=>[env.prepare("UPDATE catalog_product SET price_minor=1 WHERE EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)").bind(g)]);expect(admitted).toBe(false);expect(db.query("SELECT price_minor FROM catalog_product WHERE channel='draft'").get()).toEqual({price_minor:100});db.close();});
 test("expired sessions and removed membership cannot mutate",async()=>{const {db,env,authority}=activeFixture();db.exec("UPDATE session SET expires_at=1");expect(await publishCatalog(env,authority,7,2)).toBe(false);db.exec("UPDATE session SET expires_at=9999999999999;DELETE FROM merchant_membership");expect(await publishCatalog(env,authority,7,2)).toBe(false);db.close();});
 test("mapping saves preserve prices, product metadata and live channel",async()=>{const {db,env,authority}=activeFixture();const binding={kind:'existing' as const,id:draftBindingId,productId:id,target:{pathname:'/a',selector:'#changed'}};expect(await saveMapping(env,authority,7,'/a',[binding])).toBe(true);expect(db.query("SELECT price_minor,metadata_json FROM catalog_product WHERE channel='draft'").get()).toEqual({price_minor:100,metadata_json:'{\"sku\":\"sku-a\"}'});expect(db.query("SELECT selector,metadata_json FROM catalog_binding WHERE channel='draft'").get()).toEqual({selector:'#changed',metadata_json:'{\"tracking\":\"keep\"}'});expect(db.query("SELECT selector FROM catalog_binding WHERE channel='live'").get()).toEqual({selector:'#buy'});db.close();});
 test("publication and rollback retain three complete revisions without appearance coupling",async()=>{const {db,env,authority}=activeFixture();for(let r=7;r<=10;r++){if(r>7)db.query("UPDATE merchant SET draft_revision=?").run(r);db.query("UPDATE catalog_product SET price_minor=? WHERE channel='draft'").run(r*100);expect(await publishCatalog(env,authority,r,2)).toBe(true);}expect(db.query("SELECT count(*) AS n FROM catalog_publication").get()).toEqual({n:3});expect(await publishCatalog(env,authority,10,2,8)).toBe(true);expect(db.query("SELECT price_minor FROM catalog_product WHERE channel='live'").get()).toEqual({price_minor:800});expect(db.query("SELECT cart_appearance_revision,live_revision,draft_revision FROM merchant").get()).toEqual({cart_appearance_revision:9,live_revision:11,draft_revision:11});db.close();});
 test("rollback restores merchant and both catalog currencies only after the same CAS admission", async () => {
   const { db, env, authority } = activeFixture();
   try {
     db.exec(`UPDATE merchant SET name='TRY shop',currency='TRY';UPDATE catalog_state SET store_name='TRY shop',currency='TRY',metadata_json='{"locale":"tr"}' WHERE channel='draft'`);
     expect(await publishCatalog(env, authority, 7, 2)).toBe(true);
     db.exec(`UPDATE merchant SET name='USD shop',currency='USD',draft_revision=8;UPDATE catalog_state SET store_name='USD shop',currency='USD',metadata_json='{"locale":"en"}' WHERE channel='draft'`);
     expect(await publishCatalog(env, authority, 8, 2)).toBe(true);
     expect(await publishCatalog(env, authority, 7, 2, 7)).toBe(false);
     expect(db.query("SELECT name,currency,draft_revision,live_revision FROM merchant").get()).toEqual({ name: "USD shop", currency: "USD", draft_revision: 8, live_revision: 8 });
     expect(await publishCatalog(env, authority, 8, 2, 7)).toBe(true);
     expect(db.query("SELECT name,currency,draft_revision,live_revision FROM merchant").get()).toEqual({ name: "TRY shop", currency: "TRY", draft_revision: 9, live_revision: 9 });
     expect(db.query("SELECT channel,store_name,currency,metadata_json FROM catalog_state ORDER BY channel").all()).toEqual([
       { channel: "draft", store_name: "TRY shop", currency: "TRY", metadata_json: '{"locale":"tr"}' },
       { channel: "live", store_name: "TRY shop", currency: "TRY", metadata_json: '{"locale":"tr"}' },
     ]);
     expect((await catalogDocument(env, "m", "live", "/a")).currency).toBe("TRY");
   } finally { db.close(); }
 });
 test("an opened edit stays stale after a newer search page is fetched", async () => {
   const { db, env, authority } = activeFixture();
   try {
     const opened = await (await handleProducts(new Request("https://app.example.com/api/merchants/m/products"), env, authority)).json() as { items: { name: string; priceMinor: number }[]; revision: number };
     const original = opened.items[0]!;
     expect((await handleProducts(new Request(`https://app.example.com/api/merchants/m/products/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDraftRevision: opened.revision, product: { priceMinor: 250 } }) }), env, authority, id)).status).toBe(200);
     const search = await (await handleProducts(new Request("https://app.example.com/api/merchants/m/products?q=Draft&sort=price"), env, authority)).json() as { revision: number };
     expect(search.revision).toBe(opened.revision + 1);
     expect((await handleProducts(new Request(`https://app.example.com/api/merchants/m/products/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDraftRevision: opened.revision, product: { ...original, name: "Unsaved name" } }) }), env, authority, id)).status).toBe(409);
     expect(db.query("SELECT name,price_minor FROM catalog_product WHERE channel='draft' AND id=?").get(id)).toEqual({ name: original.name, price_minor: 250 });
   } finally { db.close(); }
 });
 test("public documents restrict path bindings and hide inactive cart products", async () => {
   const { db, env } = activeFixture();
   try {
     db.query("UPDATE catalog_product SET status='active' WHERE channel='live' AND id=?").run(id);
     expect((await catalogDocument(env, "m", "live", "/other")).products).toEqual([]);
     const document = await catalogDocument(env, "m", "live", "/other", [id]);
     expect(document.products.map(product => product.id)).toEqual([id]);
     expect(document.bindings).toEqual([]);
     db.query("UPDATE catalog_product SET status='inactive' WHERE channel='live' AND id=?").run(id);
     expect((await catalogDocument(env, "m", "live", "/other", [id])).products).toEqual([]);
     expect((await catalogDocument(env, "m", "live", "/a")).bindings).toEqual([]);
   } finally { db.close(); }
 });
 test("ten thousand product pagination is stable and a changed revision conflicts",async()=>{const {db,env,authority}=activeFixture();const insert=db.query("INSERT INTO catalog_product VALUES('m','draft',?,?,1,NULL,'active','{}','{}',1,1)");db.transaction(()=>{for(let n=0;n<10000;n++)insert.run(`55555555-5555-4555-8555-${n.toString(16).padStart(12, '0')}`, `Product ${String(n).padStart(5,'0')}`);})();const first=await handleProducts(new Request('https://app.example.com/api/merchants/m/products?limit=100'),env,authority);const page=await first.json() as {items:unknown[];nextCursor:string};expect(page.items.length).toBe(100);expect(page.nextCursor).toBeTruthy();db.exec("UPDATE merchant SET draft_revision=draft_revision+1");const second=await handleProducts(new Request(`https://app.example.com/api/merchants/m/products?limit=100&cursor=${encodeURIComponent(page.nextCursor)}`),env,authority);expect(second.status).toBe(409);db.close();});
});
