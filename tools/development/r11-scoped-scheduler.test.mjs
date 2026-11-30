import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createExecutionSchedulerPool,createExecutionScheduler} from '../../src/service/execution-scheduler.ts'
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}
const opts={nodeRunId:'same',attempt:1,workflowScope:{runId:'same',workflowId:'same',nodeId:'same'}}
const limits=(runLimit,nodeLimit=null)=>()=>({runLimit,nodeLimit})
test('two service limit resolvers and identical local IDs remain isolated; global cap holds',async()=>{
 const pool=createExecutionSchedulerPool({concurrency:3}),a=pool.openScope(),b=pool.openScope(),d=deferred(),e=deferred(),f=deferred();const started=[]
 a.configureWorkflowLimits(limits(1));b.configureWorkflowLimits(limits(2));
 const a1=a.run(()=>{started.push('a1');return d.promise},opts),a2=a.run(()=>{started.push('a2');return 2},opts)
 const b1=b.run(()=>{started.push('b1');return e.promise},opts),b2=b.run(()=>{started.push('b2');return f.promise},opts)
 assert.deepEqual(started,['a1','b1','b2']);assert.equal(pool.stats().inFlight,3);assert.equal(a.waiting,1);assert.equal(b.waiting,0)
 e.resolve(3);await b1;assert.equal(a.waiting,1);assert.equal(pool.stats().inFlight,2)
 d.resolve(1);assert.equal(await a1,1);assert.equal(await a2,2);f.resolve(4);await b2
 await Promise.all([a.close(),b.close()]);await pool.close()
})
test('cancel identical queued attempt affects only its source, not another generation or source',async()=>{
 const pool=createExecutionSchedulerPool({concurrency:1}),a=pool.openScope(),b=pool.openScope(),d=deferred();const running=a.run(()=>d.promise)
 const a1=a.run(()=>assert.fail('canceled work ran'),opts),b1=b.run(()=>42,opts),a2=a.run(()=>23,{...opts,attempt:2})
 const rejected=assert.rejects(a1,{code:'STALE_GENERATION'});a.cancelWaiting('same',1);await rejected
 assert.equal(a.waiting,1);assert.equal(b.waiting,1);d.resolve();await running;assert.equal(await b1,42);assert.equal(await a2,23);await pool.close()
})
test('source shutdown rejects its own queue, awaits its active work, and never closes sibling',async()=>{
 const pool=createExecutionSchedulerPool({concurrency:1}),a=pool.openScope(),b=pool.openScope(),d=deferred();const running=a.run(()=>d.promise)
 const queued=a.run(()=>assert.fail('closed work ran')), rejected=assert.rejects(queued,{code:'SERVICE_UNAVAILABLE'});let closed=false
 const closing=a.close({drain:false});assert.equal(a.close(),closing);void closing.then(()=>closed=true);await rejected
 await assert.rejects(a.run(()=>0),{code:'SERVICE_UNAVAILABLE'});assert.equal(closed,false)
 const sibling=b.run(()=>7);d.resolve();await running;await closing;assert.equal(await sibling,7);assert.equal(await b.run(()=>8),8)
 await pool.close();await assert.rejects(b.run(()=>0),{code:'SERVICE_UNAVAILABLE'});assert.throws(()=>pool.openScope())
})
test('local capacity changes cannot increase the authority cap and draining keeps accepted work',async()=>{
 const pool=createExecutionSchedulerPool({concurrency:2,maxWaiting:2}),a=pool.openScope(),b=pool.openScope(),d=deferred(),e=deferred()
 a.setCapacity({concurrency:10,maxWaiting:10});b.setCapacity({concurrency:1,maxWaiting:1});
 const x=a.run(()=>d.promise),y=b.run(()=>e.promise),z=b.run(()=>5)
 await assert.rejects(b.run(()=>6),{code:'SERVICE_UNAVAILABLE'});assert.equal(pool.stats().inFlight,2);assert.equal(a.stats().authority.concurrency,2)
 const close=b.close({drain:true});e.resolve(4);await y;assert.equal(await z,5);await close;d.resolve(3);await x;await pool.close()
})
test('limit lookup error rejects the matching source without stranding others',async()=>{
 const pool=createExecutionSchedulerPool({concurrency:1}),a=pool.openScope(),b=pool.openScope(),d=deferred();const x=b.run(()=>d.promise)
 a.configureWorkflowLimits(()=>{throw Error('bad resolver')});const y=a.run(()=>assert.fail('bad resolver allowed'),opts),rejected=assert.rejects(y,/bad resolver/);const z=b.run(()=>42,opts);d.resolve();await x;await rejected;assert.equal(await z,42);await pool.close()
})
test('standalone compatibility and global emergency close',async()=>{
 const single=createExecutionScheduler({concurrency:1});assert.equal(await single.run(()=>1),1);assert.equal(single.stats().authority,undefined);await single.close()
 const pool=createExecutionSchedulerPool({concurrency:1}),a=pool.openScope(),b=pool.openScope(),d=deferred();const x=a.run(()=>d.promise),y=b.run(()=>assert.fail('shutdown queue ran')),rejected=assert.rejects(y,{code:'SERVICE_UNAVAILABLE'});const closing=pool.close({drain:false});await rejected;d.resolve();await x;await closing;await a.close();await b.close()
})
test('one shared engine isolates node limits by workspace but retains same-workspace and global limits',async()=>{
 const scheduler=createExecutionScheduler({concurrency:3}),first=deferred(),second=deferred(),started=[];scheduler.configureWorkflowLimits(limits(null,1))
 const scope=(workspaceKey,runId)=>({workflowScope:{workspaceKey,runId,workflowId:'same',nodeId:'a'}})
 const a=scheduler.run(()=>{started.push('a');return first.promise},scope('workspace-A','r1'))
 const b=scheduler.run(()=>{started.push('b');return 1},scope('workspace-A','r2'))
 const c=scheduler.run(()=>{started.push('c');return second.promise},scope('workspace-B','r3'))
 assert.deepEqual(started,['a','c']);assert.equal(scheduler.waiting,1);first.resolve();await a;assert.equal(await b,1);second.resolve();await c;await scheduler.close()
})
