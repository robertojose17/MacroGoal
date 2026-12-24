# Search catalog exact partial index candidate, Dec 24 2026
Status: **tested locally and deployed in production by the parent on Dec 24 2026 at about 17:51 ET.** Standalone index created, indisvalid=true/indisready=true, 98,304 bytes. Exact nonexecuting EXPLAIN after creation selected Bitmap Heap Scan + Bitmap Index Scan on the new index, estimated cost 260.72 instead of 4394.22 (about 94% lower estimated cost for this branch; not actual latency). No customer-traffic outcome established; monitor next actual requests. User explicitly requests fixing Search Library and portion recurrence while keeping Supabase Free. No native or Edge code changes, no user table data writes. Only index DDL changed production; test and evidence collection were read-only. Exact live v63 SHA 22bc3f2b800b10ddd6422cb50d54d674c533b2877e8d17ff318528baa8279569. Android one 503/5 at 22:02 UTC. Gateway origin 5/5 catalog HTTP 200, p50 1375ms max1984ms; 2200ms Edge cap includes network/JSON. No exact request join. Root cause not proved.
 
## Narrow production evidence
Retrieved only public.search_food_catalog_v2/v3 function sources and food_items index metadata. Both functions' alternate_names materialized CTE uses same predicate/expression as the below EXPLAIN. Existing food_items_fts_idx indexes only name+brand. Existing food_items_search_idx indexes search_vector with distinct semantics (coalesce product_name,name; weights; no all-five concatenation), not interchangeable. No exact alternate-name expression index. Production non-executing EXPLAIN (no ANALYZE) of below synthetic constant chicken:* chose Gather -> parallel Seq Scan food_items, estimated total cost 4394.22, 1 worker planned, plan rows195; no actual runtime/buffer claim. pg_stats generic_name null fraction .972976; brands .87464; non-empty/divergent subset not measured today. Last audited subset ~263 names; no repeated count or full table audit done. Query source contains no LIMIT in alternate_names; UNION distinct by id before ranking; deterministic ORDER BY unrequested_variant ASC, basic_food DESC, brand_penalty ASC, (lower(display_name)=ANY(v_queries)) DESC, text_rank DESC, length(display_name),lower(display_name),id repeated for row_number and LIMIT; final ORDER BY ordinal. Unique id tiebreak, index changes execution not ranking. Same literal predicate and expression, text inputs, explicit simple regconfig, default collation; only removed SQL alias.
 
## Exact candidate SQL (standalone autocommit, not inside migration transaction)
```sql
CREATE INDEX CONCURRENTLY food_items_search_alternate_names_fts_v1 ON public.food_items USING gin ((to_tsvector('simple'::regconfig,coalesce(name,'') || ' ' || coalesce(brand,'') || ' ' || coalesce(product_name,'') || ' ' || coalesce(generic_name,'') || ' ' || coalesce(brands,'')))) WHERE (nullif(btrim(generic_name),'') IS NOT NULL OR (nullif(btrim(product_name),'') IS NOT NULL AND product_name IS DISTINCT FROM name) OR (nullif(btrim(brands),'') IS NOT NULL AND brands IS DISTINCT FROM brand));
```
Existing indices and all function code unchanged. PostgreSQL CREATE INDEX CONCURRENTLY takes two table passes once and waits for transactions; temporary resource overhead, no blocking ordinary insert/update/delete due exclusive build lock. Choose quiet period away from IO exhaustion and reminder burst; do not repeatedly retry. Verify no conflicting index first (to_regclass). If connector wraps transaction, use approved direct SQL editor/autocommit; do not substitute blocking CREATE INDEX without weighing production traffic. Check valid/ready and exact definition/size after operation:
```sql
SELECT i.indisvalid,i.indisready,pg_relation_size(c.oid) AS index_bytes,pg_get_indexdef(c.oid) AS definition FROM pg_class c JOIN pg_index i ON i.indexrelid=c.oid WHERE c.oid=to_regclass('public.food_items_search_alternate_names_fts_v1');
EXPLAIN (FORMAT JSON, COSTS TRUE) SELECT f.id,f.name,f.brand,f.product_name,f.generic_name,f.brands FROM public.food_items f WHERE (nullif(btrim(f.generic_name),'') IS NOT NULL OR (nullif(btrim(f.product_name),'') IS NOT NULL AND f.product_name IS DISTINCT FROM f.name) OR (nullif(btrim(f.brands),'') IS NOT NULL AND f.brands IS DISTINCT FROM f.brand)) AND to_tsvector('simple'::regconfig,coalesce(f.name,'') || ' ' || coalesce(f.brand,'') || ' ' || coalesce(f.product_name,'') || ' ' || coalesce(f.generic_name,'') || ' ' || coalesce(f.brands,'')) @@ to_tsquery('simple'::regconfig,'chicken:*');
```
Verify one exact planner test and normal traffic if/when available; do not load-test production or claim fix from synthetic local index. Concurrent index build introduces small ongoing GIN writes only qualifying rows (predicate evaluated on applicable writes). Free quota: local fixture 40,960 bytes with364 qualifying rows/9,742; prod actual size not known until built. Actual physical row width and token counts vary. Budget headroom ~62MB database 438MB/500MB at last reading; avoid if later quota near cap or IO depleted. If invalid or unwanted, rollback standalone:
```sql
DROP INDEX CONCURRENTLY IF EXISTS public.food_items_search_alternate_names_fts_v1;
```
 
## Local test evidence
PGlite PostgreSQL 17.5 memory database, 9,742 synthetic rows with controlled 364 alternate rows incl null/blank/equal/divergent names/brands; identical ordered-by-id JS comparison for 8 representative terms including prefix, conjunction, disjunction, alternate Spanish, missing, broad brand, all pass. Exact unordered SELECT (not extra ORDER BY) local plan switched Seq Scan -> Bitmap Index Scan all 8; 1,250 shared accesses to 3–179, chicken 39; times 5.388–10.712 ms -> .031–.505ms, illustrative only, no production projection. Local runtime may be warmed; PGlite penalizes sequential scan cost, do not use its cost estimate. Forced generic parameter plan uses proposed index; mutation maintenance verified insert/update predicate entry and delete/update exit. No production writes during local verification.
```js

import {PGlite} from "@electric-sql/pglite";
import assert from "node:assert/strict";
const db=new PGlite();
await db.waitReady; console.log((await db.query("select version()")).rows);
const expr="to_tsvector('simple'::regconfig,coalesce(name,'') || ' ' || coalesce(brand,'') || ' ' || coalesce(product_name,'') || ' ' || coalesce(generic_name,'') || ' ' || coalesce(brands,''))";
const pred="(nullif(btrim(generic_name),'') IS NOT NULL OR (nullif(btrim(product_name),'') IS NOT NULL AND product_name IS DISTINCT FROM name) OR (nullif(btrim(brands),'') IS NOT NULL AND brands IS DISTINCT FROM brand))";
const index="CREATE INDEX food_items_search_alternate_names_fts_v1 ON food_items USING gin (("+expr+")) WHERE "+pred;
await db.exec(`CREATE TABLE food_items(id int primary key,name text,brand text,product_name text,generic_name text,brands text,filler text); 
INSERT INTO food_items SELECT g, (ARRAY['chicken','rice','apple','milk','fish','oat','beef','bread','egg','tuna'])[1+g%10]||' food '||g,CASE WHEN g%3=0 THEN 'Brand'||g%50 ELSE '' END, '', CASE WHEN g%37=0 THEN 'Alternate '||(ARRAY['chicken','rice','apple','milk','fish','oat','beef','bread','egg','tuna'])[1+(g/37)%10]||' description' ELSE NULL END,CASE WHEN g%101=0 THEN 'Distinct Brand' ELSE NULL END, repeat(md5(g::text),30) FROM generate_series(1,9730) g;
CREATE INDEX food_items_fts_idx ON food_items USING gin (to_tsvector('simple'::regconfig,coalesce(name,'')||' '||coalesce(brand,''))); 
INSERT INTO food_items VALUES 
(10001,'Chicken raw','',NULL,NULL,NULL,''),
(10002,'Turkey','',NULL,'chicken',NULL,''),
(10003,'Milk','Brand','Chicken',NULL,'Brand',''),
(10004,'Bread','Other','Bread',' ', 'Chicken',''),
(10005,'Chicken','Brand','Chicken','', 'Brand',''),
(10006,'Chicken','Brand','Chicken',NULL, NULL,''),
(10007,'Arroz','',NULL,'rice',NULL,''),
(10008,'Chicken','Brand','Chicken','  ', 'Brand',''),
(10009,NULL,NULL,'Chicken breast',NULL,NULL,''),
(10010,NULL,NULL,NULL,NULL,'chicken brand',''),
(10011,'Pancake','',NULL,'panqueque',NULL,''),
(10012,'Rice','Brand','Rice','', 'distinct brand','');
ANALYZE food_items;`);
const queries=[ "chicken:*", "rice:*", "chicken:* & breast:*", "brand:*", "notfound:*", "panqueque:*", "apple:* | rice:*", "brand:* & distinct:*"];
const select="SELECT id,name,brand,product_name,generic_name,brands FROM food_items WHERE "+pred+" AND "+expr+" @@ to_tsquery('simple'::regconfig,$1) ";
const baseline=new Map(), plans=[];
for(const q of queries){ baseline.set(q,(await db.query(select,[q])).rows.sort((a,b)=>a.id-b.id)); const plan=(await db.query("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) "+select,[q])).rows[0]["QUERY PLAN"][0]; plans.push({q,before:plan});}
await db.exec(index+"; ANALYZE food_items;");
const meta=(await db.query("select pg_relation_size('food_items_search_alternate_names_fts_v1') index_bytes,pg_relation_size('food_items') table_bytes,(select count(*) from food_items where "+pred+") eligible_rows")).rows[0];console.log(meta);
const nodes=p=>[p["Node Type"]+(p["Index Name"]?" "+p["Index Name"]:""), ...((p.Plans??[]).flatMap(nodes))];
for(const pair of plans){ const after=(await db.query(select,[pair.q])).rows.sort((a,b)=>a.id-b.id);assert.deepEqual(after,baseline.get(pair.q)); const ap=(await db.query("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) "+select,[pair.q])).rows[0]["QUERY PLAN"][0]; const a=pair.before.Plan,b=ap.Plan;console.log(JSON.stringify({q:pair.q,n:after.length,before:nodes(a),after:nodes(b),beforeCost:a["Total Cost"],afterCost:b["Total Cost"],beforeBuffers:a["Shared Hit Blocks"]+a["Shared Read Blocks"],afterBuffers:b["Shared Hit Blocks"]+b["Shared Read Blocks"],beforeTime:pair.before["Execution Time"],afterTime:ap["Execution Time"]}));}
await db.exec("SET plan_cache_mode=force_generic_plan; PREPARE alternate_plan(text) AS "+select);
const generic=(await db.query("EXPLAIN (FORMAT JSON) EXECUTE alternate_plan('chicken:*')")).rows[0]["QUERY PLAN"][0].Plan;
assert(nodes(generic).some(n=>n.includes("food_items_search_alternate_names_fts_v1")));
console.log("GENERIC PLAN",nodes(generic),generic["Total Cost"]);
await db.exec("UPDATE food_items SET generic_name='migration' WHERE id=10001; INSERT INTO food_items VALUES(10013,'fruit','',NULL,'migration',NULL,'');");
assert.deepEqual((await db.query(select,['migration:*'])).rows.map(x=>x.id).sort(),[10001,10013]); 
await db.exec("UPDATE food_items SET generic_name=NULL WHERE id=10001; DELETE FROM food_items WHERE id=10013;");
assert.equal((await db.query(select,['migration:*'])).rows.length,0);
console.log("ALL "+queries.length+" parity checks + generic plan + mutation maintenance passed");
await db.close();

```
