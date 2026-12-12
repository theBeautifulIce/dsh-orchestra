import {expect,it} from 'vitest'
import {seed} from '../fixtures/ledger.ts'
import {openDb,withTx} from '../../src/infra/sqlite/driver.ts'
import {applySteps,defaultMigrationsDir,loadSteps} from '../../src/infra/db/migrate.ts'
import {listNodes} from '../../src/service/queries/nodes.ts'
it('count real node page statements without application data',()=>{
 const db=openDb(':memory:')
 try{
 applySteps(db,loadSteps(defaultMigrationsDir()))
 seed(db)
 withTx(db,tx=>{for(let i=2;i<=200;i++)
 tx.run("INSERT INTO node_runs(node_run_id,run_id,node_id,seq,node_type,status,revision,created_at,updated_at) VALUES (?, 'r1',?, ?, 'agent','running',1, '2026-11-13T00:00:00.000Z','2026-11-13T00:00:00.000Z')",['nr'+i,'n'+i,i])})
 const prepare=db.raw.prepare.bind(db.raw)
 const q:string[]=[]
 db.raw.prepare=((sql:string)=>{q.push(sql);return prepare(sql)}) as typeof db.raw.prepare
 for(const n of [1,20,50,100,200]){
 for(let j=0;j<2;j++){
 q.length=0
 const page=listNodes(db,'r1',n)
 expect(page.items).toHaveLength(n)
 }
 expect(q.filter(s=>/^\s*(select|with)\b/i.test(s)).length).toBeLessThanOrEqual(11)
 expect(q.filter(s=>s.startsWith('WITH selected'))).toHaveLength(3)
 }
 }finally{db.raw.close()}
})