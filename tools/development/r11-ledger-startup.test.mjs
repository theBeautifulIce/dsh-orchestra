import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDb,withTx} from '../../src/infra/sqlite/driver.ts'
import {bumpEpoch} from '../../src/infra/db/open.ts'
import {ledgerIdentity,deriveLedgerSecret,ledgerOwnerRecord,OWNER_KEY,assertLocalLedgerStartup,claimLocalLedgerStartup} from '../../src/service/local-task-ownership.ts'
import {chainHash,ZERO_HASH} from '../../src/core/hash-chain.ts'
const ws={id:'w',path:'C:/lab'},human='local-dsh:test',master='b'.repeat(64)
function fixture(t){const root=mkdtempSync(join(tmpdir(),'orch-v2-startup-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const identity=ledgerIdentity(ws,'A',human),origin={identity,workspaceId:ws.id,workspacePath:ws.path,sessionId:'A'},secret=deriveLedgerSecret(master,identity),file=join(root,identity+'.sqlite');return {root,file,origin,secret}}
function start(f){assertLocalLedgerStartup(f.file,f.origin,f.secret);return bumpEpoch(f.file,tx=>claimLocalLedgerStartup(tx,f.origin,f.secret))}
function read(f){const db=openDb(f.file,{readonly:true});try{return {epoch:db.epoch,owner:db.raw.prepare('SELECT value FROM service_meta WHERE key=?').get(OWNER_KEY)?.value}}finally{db.raw.close()}}
function edit(f,fn){const db=openDb(f.file);try{withTx(db,fn)}finally{db.raw.close()}}
test('fresh and restart atomically persist same owner with new epoch',t=>{const f=fixture(t);assert.equal(start(f),1);assert.deepEqual(read(f),{epoch:1,owner:ledgerOwnerRecord(f.origin,f.secret)});assert.equal(start(f),2);assert.deepEqual(read(f),{epoch:2,owner:ledgerOwnerRecord(f.origin,f.secret)})})
test('signed owner mismatch rejects before epoch or business mutations',t=>{const f=fixture(t);start(f);const before=readFileSync(f.file);assert.throws(()=>start({...f,origin:{...f.origin,sessionId:'B'}}),/归属不一致/);assert.throws(()=>start({...f,secret:'wrong'}),/归属不一致/);assert.deepEqual(read(f),{epoch:1,owner:ledgerOwnerRecord(f.origin,f.secret)});assert.deepEqual(readFileSync(f.file),before)})
test('legacy authentic event proves source, copied foreign credential does not',t=>{const f=fixture(t);edit(f,tx=>{tx.exec('CREATE TABLE node_run_events(node_run_id TEXT,seq INTEGER,type TEXT,prev_hash TEXT,hash TEXT,payload TEXT)');const event={node_run_id:'n1',seq:1,type:'node.created',payload:'{}'};tx.run('INSERT INTO node_run_events VALUES (?,?,?,?,?,?)',[event.node_run_id,event.seq,event.type,ZERO_HASH,chainHash(f.secret,ZERO_HASH,event),event.payload])});assert.throws(()=>start({...f,secret:'foreign'}),/缺少可核验/);assert.equal(read(f).owner,undefined);assert.equal(start(f),1);assert.equal(read(f).owner,ledgerOwnerRecord(f.origin,f.secret))})
test('unproven existing migrated business database is never claimed',t=>{const f=fixture(t);edit(f,tx=>{tx.exec('CREATE TABLE tasks(id TEXT); INSERT INTO tasks VALUES (\'historic\')')});const before=readFileSync(f.file);assert.throws(()=>start(f),/缺少可核验/);assert.deepEqual(read(f),{epoch:0,owner:undefined});assert.deepEqual(readFileSync(f.file),before)})
test('failed epoch transaction does not stamp owner and empty bootstrap can resume',t=>{const f=fixture(t);assert.throws(()=>bumpEpoch(f.file,tx=>{claimLocalLedgerStartup(tx,f.origin,f.secret);throw Error('injected crash')}),/injected crash/);assert.deepEqual(read(f),{epoch:0,owner:undefined});assert.equal(start(f),1)})
test('mixed source progress or receipt blocks startup before generation change',t=>{for(const table of ['chat_planning_progress','chat_task_receipts']){const f=fixture(t);start(f);edit(f,tx=>{const col=table==='chat_planning_progress'?'scope':'source_scope';tx.exec(`CREATE TABLE ${table} (${col} TEXT)`);tx.run(`INSERT INTO ${table} VALUES (?)`,['other-source'])});assert.throws(()=>start(f),/来源绑定/);assert.equal(read(f).epoch,1)}})
test('orphan sidecar or wrong identity path cannot create authority',t=>{const f=fixture(t);writeFileSync(f.file+'-wal','orphan');assert.throws(()=>start(f),/附件无效/);assert.equal(existsSync(f.file),false);assert.throws(()=>start({...f,file:join(f.root,'other.sqlite')}),/来源无效/)})
