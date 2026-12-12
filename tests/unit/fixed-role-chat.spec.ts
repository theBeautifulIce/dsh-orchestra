import { afterEach, expect, it, vi } from 'vitest'
import { defaultRole, effectiveRole, type FixedRole } from '../../src/core/fixed-role.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { makeTx, openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { createRoleChat, type RoleChatSnapshot, type RoleChatResult } from '../../src/service/fixed-role-chat.ts'
import { mutateRole, roleEditScope, roleConfigDirectory, roleProjectKey } from '../../src/service/fixed-roles.ts'

const spaces=['A','B'].map(id=>({id,path:'/work/'+id}))
const [a,b]=spaces.map(w=>roleProjectKey(w.id,w.path)) as [string,string]
const item=(field:string,value:unknown,reason='按操作人要求调整')=>({field,value,reason})
const draft=(...changes:ReturnType<typeof item>[])=>({kind:'draft',message:'请核对草稿',changes})
const create=draft(item('name','补丁审查员'),item('brief','检查兼容性和回归'),item('instructions','复核变更影响'))
const done:(()=>void)[]=[]
afterEach(()=>{while(done.length)done.pop()!()})
function fixture(){
  const db=openDb(':memory:');done.push(()=>db.raw.close())
  applySteps(db,loadSteps(defaultMigrationsDir()))
  const workspaces=[...spaces]
  const options:RoleChatSnapshot['options']={[a]:{tools:['fixture_lookup']},[b]:{tools:['fixture_lookup']}}
  const localTools:NonNullable<RoleChatSnapshot['localTools']>=[]
  const localSkills:NonNullable<RoleChatSnapshot['localSkills']>=[]
  const models=['fixture/reviewer']
  let time=1,reply:unknown
  const dispatch=createRoleChat(()=>time)
  const ctx:Parameters<typeof dispatch>[1]={
    db,verify:vi.fn(async()=>{}),models:async()=>models,
    snapshot:tx=>({...roleConfigDirectory(tx,workspaces),options,localTools,localSkills}),
    complete:vi.fn(async(_data,check)=>{check();return reply}),
    workload:vi.fn(()=>({active:2,waiting:1,queued:3,completed:4})),
  }
  const ask=(output:unknown,role_id:string|null=null,project:string|null=null,prior?:RoleChatResult)=>{
    reply=output
    return dispatch({action:'role-chat',role_id,project,message:'操作人的要求',...(prior&&{draft_id:prior.draft_id,revision:prior.revision})},ctx)
  }
  const adopt=(r:RoleChatResult,fields=r.changes.map(c=>c.field))=>dispatch({action:'role-chat-apply',draft_id:r.draft_id,revision:r.revision,fields},ctx)
  const dir=()=>roleConfigDirectory(makeTx(db.raw),workspaces).roles
  const save=(role_id:string,base:number,definition:FixedRole)=>withTx(db,tx=>mutateRole(tx,{action:'save',role_id,base,edit_scope:roleEditScope(workspaces.map(w=>roleProjectKey(w.id,w.path))),definition},new Set(workspaces.map(w=>roleProjectKey(w.id,w.path))),new Set()))
  return {db,ctx,dispatch,ask,adopt,dir,save,options,localTools,localSkills,models,workspaces,expire(){time+=31*60*1000}}
}
it('creates a source-free private draft, revises the same review, then accepts required and optional fields separately with retry receipts',async()=>{
  const f=fixture()
  const first=await f.ask(create,null,a)
  expect(first.required.sort()).toEqual(['brief','name','projects'])
  expect(first.changes.find(c=>c.field==='projects')).toMatchObject({before:null,after:[a]})
  expect(f.dir()).toEqual([])
  const revised=await f.ask(draft(item('template.max_results',2)),null,a,first)
  expect(revised.draft_id).toBe(first.draft_id)
  await expect(f.adopt(first)).rejects.toThrow('草稿已更新')
  await expect(f.adopt(revised,['instructions'])).rejects.toThrow('首次创建角色')
  const partial=await f.adopt(revised,revised.required)
  expect(partial.kind).toBe('draft')
  expect(partial.changes.map(c=>c.field)).toEqual(['instructions','template.max_results'])
  expect(await f.adopt(revised,revised.required)).toEqual(partial)
  const applied=await f.adopt(partial)
  expect(applied).toMatchObject({kind:'applied',changes:[],role_id:partial.role_id})
  expect(await f.adopt(partial)).toEqual(applied)
  expect(f.dir()).toMatchObject([{version:2,definition:{projects:[a],instructions:'复核变更影响',template:{max_results:2}}}])
  expect(makeTx(f.db.raw).get('SELECT (SELECT COUNT(*) FROM tasks) AS tasks,(SELECT COUNT(*) FROM fixed_role_proposals) AS evidence')).toEqual({tasks:0,evidence:0})
})
it('requires an explicit scope acceptance even when creating for all projects; preserves project-specific siblings and supports deleting a pending change',async()=>{
  const f=fixture(),first=await f.ask(create)
  expect(first.changes.find(c=>c.field==='projects')).toMatchObject({before:null,after:[]})
  await expect(f.adopt(first,['name','brief'])).rejects.toThrow('首次创建角色')
  const id=(await f.adopt(first)).role_id!
  const edit=await f.ask(draft(item('template.max_results',2),item('template.require_attachment',true)),id,a)
  const revised=await f.ask(draft(item('template.require_attachment',false)),id,a,edit)
  expect(revised.changes).toHaveLength(1)
  await f.adopt(revised)
  const definition=f.dir()[0]!.definition
  expect(definition.overrides).toEqual({[a]:{template:{max_results:2}}})
  expect(effectiveRole(definition,b)).toEqual(effectiveRole({...definition,overrides:{}},b))
  await expect(f.ask(draft(item('brief','越过项目限制')),id,a)).rejects.toThrow('全局')
})
it('answers from host facts and preserves pending work through clarification and read-only turns',async()=>{
  const f=fixture(),id=uuidv7()
  f.save(id,0,{...defaultRole,name:'审查员',brief:'核验交付'})
  const pending=await f.ask(draft(item('template.max_results',2)),id,a)
  const question=await f.ask({kind:'clarify',message:'要加附件吗？'},id,a,pending)
  const result=await f.ask({kind:'answer',view:'load'},id,a,question)
  expect(result.message).toContain('在A中累计完成 4 个任务')
  expect(result.message).toContain('等待 1 步')
  expect(f.ctx.workload).toHaveBeenCalledWith(id,a)
  expect(result.changes).toEqual(pending.changes)
  expect(await f.ask({kind:'answer',view:'config'},id,a,result)).toMatchObject({kind:'answer',message:expect.stringContaining('最多 3 条')})
  expect(f.dir()[0]?.version).toBe(1)
})
it('rejects unknown fields, model configuration, masked global capability grants, and grants revoked after review',async()=>{
  const f=fixture(),id=uuidv7()
  f.save(id,0,{...defaultRole,name:'审查员',brief:'核验交付',overrides:{[a]:{tools:[]},[b]:{tools:[]}}})
  for(const [field,val] of [['overrides',{}],['model','bad:model'],['tools',['unregistered']],['template.max_results',20]] as const)
    await expect(f.ask(draft(item(field,val)),id)).rejects.toThrow()
  for(const opts of Object.values(f.options))opts.tools!.push('read')
  await expect(f.ask(draft(item('tools',['read'])),id)).rejects.toThrow('未授权')
  const edit=await f.ask(draft(item('tools',['fixture_lookup'])),id)
  f.options[b]={tools:[]}
  await expect(f.adopt(edit)).rejects.toThrow('未授权')
  expect(f.dir()[0]?.version).toBe(1)
  const projectEdit=await f.ask(draft(item('tools',['fixture_lookup'])),id,a)
  await f.adopt(projectEdit)
  expect(f.dir()[0]?.definition.overrides[a]?.tools).toEqual(['fixture_lookup'])
})
it('refuses stale versions, cross-target continuations, expired drafts, newly hidden scope and a replaced owner during model output', async()=>{
  const f=fixture(),id=uuidv7(),role={...defaultRole,name:'审查员',brief:'核验',projects:[a,b]}
  f.save(id,0,role)
  const edit=await f.ask(draft(item('instructions','只改当前项目')),id,a)
  await expect(f.ask(create,id,b,edit)).rejects.toThrow('目标')
  f.save(id,1,{...role,brief:'已被另一窗口修改'})
  await expect(f.adopt(edit)).rejects.toThrow('角色已被修改')
  const edit2=await f.ask(draft(item('template.max_results',2)),id)
  f.workspaces.pop()
  await expect(f.adopt(edit2)).rejects.toThrow('可见项目已变化')
  await expect(f.ask(draft(item('projects',[])),id)).rejects.toThrow('不可管理')
  const scoped=await f.ask(draft(item('template.max_results',2)),id,a)
  f.expire();await expect(f.adopt(scoped)).rejects.toThrow('已过期')
  let owner=true
  f.ctx.verify=async()=>{if(!owner)throw new Error('owner revoked')}
  f.ctx.complete=async()=>{owner=false;return draft(item('instructions','不应写入'))}
  await expect(f.ask(create,id)).rejects.toThrow('owner revoked')
  expect(f.dir()[0]?.version).toBe(2)
})
it('applies concurrent identical approvals once and rejects a late model turn if another window accepts its draft first',async()=>{
  const f=fixture()
  const first=await f.ask(create)
  const [a,b]=await Promise.all([f.adopt(first),f.adopt(first)])
  expect(a).toEqual(b)
  expect(f.dir()).toHaveLength(1)
  const id=a.role_id!
  const edit=await f.ask(draft(item('template.max_results',2)),id)
  const pending=Promise.withResolvers<void>(),entered=Promise.withResolvers<void>()
  f.ctx.complete=async()=>{entered.resolve();await pending.promise;return draft(item('instructions','迟到的建议'))}
  const slow=f.ask({},id,null,edit)
  await entered.promise
  await f.adopt(edit);pending.resolve()
  await expect(slow).rejects.toThrow('草稿已更新')
  expect(f.dir()[0]?.version).toBe(2)
})

it('全局新角色按真实本机业务名称创建，未配对也可出草稿和采纳；独立端不能借用本机清单',async()=>{
  const f=fixture()
  f.localTools.push({id:'orchestra_public_read',label:'AI HOT · 公开资讯'},{id:'bili_search',label:'B 站 · 搜索视频'})
  const tools=f.localTools.map(t=>t.id)
  const proposal=draft(item('name','AI 热点调查员'),item('brief','查找当天热点并汇总日报'),item('tools',tools))
  const first=await f.ask(proposal)
  expect(vi.mocked(f.ctx.complete).mock.calls[0]?.[0]).toMatchObject({scope:{kind:'global'},local_tools:f.localTools})
  expect(first.changes).toContainEqual(expect.objectContaining({field:'projects',after:[]}))
  expect(f.dir()).toEqual([])
  const applied=await f.adopt(first)
  expect(f.dir()[0]?.definition).toMatchObject({tools,projects:[],plugins:[],skills:[]})
  await expect(f.ask(draft(item('endpoint','independent')),applied.role_id)).rejects.toThrow('未授权')
  await expect(f.ask(draft(item('skills',['aihot'])),applied.role_id)).rejects.toThrow('未授权')
})

it('adopts a visible local skill separately from tools and rechecks it when the user adopts',async()=>{
  const f=fixture(),skill={id:'aihot',label:'AI HOT',source:'本机技能'}
  f.localSkills.push(skill)
  const proposal=draft(item('name','AI 热点调查员'),item('brief','查今日热点'),item('skills',['aihot']))
  const first=await f.ask(proposal)
  expect(vi.mocked(f.ctx.complete).mock.calls[0]?.[0]).toMatchObject({local_skills:[skill]})
  f.localSkills.length=0
  await expect(f.adopt(first)).rejects.toThrow('未授权')
  f.localSkills.push(skill)
  expect(await f.adopt(first)).toMatchObject({kind:'applied'})
  expect(f.dir()[0]?.definition).toMatchObject({skills:['aihot'],tools:[],plugins:[]})
})
it('采纳时本机工具被卸载、模型推理中清单变化，以及错误的工具 ID 均被拒绝',async()=>{
  const f=fixture()
  f.localTools.push({id:'bili_hot',label:'B 站热门'})
  const proposal=draft(item('name','调查员'),item('brief','查今日热点'),item('tools',['bili_hot']))
  const first=await f.ask(proposal)
  f.localTools.length=0
  await expect(f.adopt(first)).rejects.toThrow('未授权')
  await expect(f.ask(proposal)).rejects.toThrow('未授权')
  f.localTools.push({id:'bili_hot',label:'B 站热门'})
  f.ctx.complete=vi.fn(async()=>{f.localTools.length=0;return proposal})
  await expect(f.ask(proposal)).rejects.toThrow('项目授权已变化')
  expect(f.dir()).toEqual([])
})
