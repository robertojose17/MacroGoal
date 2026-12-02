import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomBytes, randomInt } from 'node:crypto';

const exec = promisify(execFile);
const bin = process.env.LOCAL_PG_BIN, clientPath = process.env.LOCAL_PG_CLIENT;
const cursorSchemas = ['tdee_scheduler_private','tdee_automatic_private'];
const previous = '00000000-0000-4000-8000-000000000001';
const erased = '00000000-0000-4000-8000-000000000002';
const next = '00000000-0000-4000-8000-000000000003';

test('erasure and selectors serialize safely in both orders on local PostgreSQL', {
  skip: !bin || !clientPath,
}, async t => {
  const pg = await import(pathToFileURL(clientPath).href);
  const Client = pg.Client ?? pg.default.Client;
  // Self-contained cluster restricted to loopback and a fresh password. Never accept a server DSN.
  const dir = await mkdtemp('/tmp/mg-erasure-race-');
  const data = path.join(dir,'data');
  const run = (name,args) => exec(path.join(bin,name),args,{timeout:10000});
  const port = randomInt(20000, 55000), password = randomBytes(24).toString('hex');
  const pwfile = path.join(dir,'password.txt');
  let started = false;
  t.after(async () => {
    if (started) await run('pg_ctl',['-D',data,'-w','-m','fast','stop']);
    await rm(dir,{recursive:true,force:true});
  });
  await writeFile(pwfile,password+'\n',{mode:0o600});
  await run('initdb',['-D',data,'-A','scram-sha-256','--pwfile',pwfile,'-U','fixture','--no-locale']);
  await run('pg_ctl',['-D',data,'-l',path.join(dir,'server.log'),'-o',
    `-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -p ${port}`,'-w','start']);
  started = true;
  const sql = await readFile(new URL('../supabase/proposed/account-erasure-v1.sql',import.meta.url),'utf8');
  const c = await Promise.all(['selector','erasure','observer'].map(async application_name => {
    const connection = new Client({host:'127.0.0.1',port,database:'postgres',user:'fixture',password,ssl:false,application_name,
      connectionTimeoutMillis:3000,statement_timeout:8000});
    await connection.connect();
    return connection;
  }));
  const [selector,erasure,observer] = c;
  // Close sessions even on assertion failure.
  try {
    await observer.query(`
      create table public.users(id uuid primary key);
      create schema macrogoal_observed_private;
      create table macrogoal_observed_private.settings(user_id uuid primary key, enabled boolean not null);
      ${cursorSchemas.map(schema=>`create schema ${schema};create table ${schema}.selector_cursor
        (singleton boolean primary key,after_owner uuid,revision bigint not null);`).join('')}
    `);
    await observer.query('insert into users values($1),($2)',[previous,next]);
    await observer.query('insert into macrogoal_observed_private.settings values($1,true),($2,true)',[previous,next]);
    const pid = (await erasure.query('select pg_backend_pid() pid')).rows[0].pid;
    for (const schema of cursorSchemas) {
      const table = `${schema}.selector_cursor`;
      const statement = sql.split(`update ${table}`)[1]?.split(';')[0];
      assert.ok(statement);
      const update = `update ${table}${statement.replace(/([<=])a\b/g,(_,operator)=>operator+'$1')}`;
      await observer.query(`insert into ${table} values(true,$1,5)`,[erased]);
      await selector.query('begin');
      await selector.query(`select after_owner from ${table} where singleton for update nowait`);
      await selector.query(`update ${table} set after_owner=$1, revision=revision+1 where singleton`,[next]);
      const awaitingUpdate = erasure.query(update,[erased]).then(result=>({result}),error=>({error}));
      let waiting = false;
      for (let i=0;i<100;i++) {
        const {rows:[row]}=await observer.query('select wait_event_type from pg_stat_activity where pid=$1',[pid]);
        if(row.wait_event_type==='Lock'){ waiting=true;break; }
        await sleep(20);
      }
      assert.equal(waiting,true,'The competing UPDATE reached the real database row lock');
      await selector.query('commit');
      const settled = await awaitingUpdate;
      assert.ifError(settled.error);
      assert.equal(settled.result.rowCount,0,'A cursor already advanced to another owner is not overwritten');
      assert.deepEqual((await observer.query(`select after_owner,revision::int from ${table}`)).rows,[{after_owner:next,revision:6}]);

      await observer.query(`update ${table} set after_owner=$1 where singleton`,[erased]);
      await erasure.query('begin');
      assert.equal((await erasure.query(update,[erased])).rowCount,1);
      // Same NOWAIT row acquisition as both deployed selectors. They return "busy".
      await assert.rejects(selector.query(`select after_owner from ${table} where singleton for update nowait`),
        {code:'55P03'});
      await erasure.query('commit');
      assert.deepEqual((await observer.query(`select after_owner,revision::int from ${table}`)).rows,[{after_owner:previous,revision:7}]);
      assert.equal((await selector.query(`select id from users u,${table} c
        where u.id>c.after_owner order by id limit 1`)).rows[0].id,next);
    }
  } finally {
    await Promise.allSettled(c.map(async connection=>{ await connection.query('rollback'); await connection.end(); }));
  }
});
