import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ledgerIdentity} from '../../src/service/local-task-ownership.ts'
import {liveSourceWorkspace,liveSourceBinding,resolveLiveLocalSource} from '../../src/service/local-live-authority.ts'
const human='local-dsh:test'
function fixture(){
 const workspace={id:'one',path:'/work/a',sessionIds:['a','b']},other={id:'two',path:'/work/b',sessionIds:['c']};
 const state={workspaces:[workspace,other],archived:[],agents:new Map()};
 const registry={list:()=>state.workspaces,get:id=>state.workspaces.find(x=>x.id===id),archivedSessionIds:state.archived};
 for(const [id,cwd] of [['a',workspace.path],['b',workspace.path],['c',other.path]])state.agents.set(id,{session:{id,header:{cwd}}});
 const origin={identity:ledgerIdentity(workspace,'a',human),workspaceId:workspace.id,workspacePath:workspace.path,sessionId:'a'};
 return {state,registry,workspace,other,origin,agent:state.agents.get('a'),resolve:()=>resolveLiveLocalSource(registry,human,origin,state.agents.get('a'))};
}
test('persisted origin selects the exact live session, not another session in the same workspace',()=>{
 const f=fixture();assert.equal(f.resolve(),f.agent);assert.deepEqual(liveSourceBinding(f.registry,human,f.agent,f.agent),f.origin);
 assert.equal(resolveLiveLocalSource(f.registry,human,f.origin,f.state.agents.get('b')),undefined);assert.equal(resolveLiveLocalSource(f.registry,human,f.origin,f.state.agents.get('c')),undefined);
 assert.equal(resolveLiveLocalSource(f.registry,'another-user',f.origin,f.agent),undefined);
})
test('an archived, removed, moved, or cwd-changed source cannot resume execution',()=>{
 const f=fixture();f.state.archived.push('a');assert.equal(f.resolve(),undefined);f.state.archived.pop();
 f.workspace.sessionIds.shift();assert.equal(f.resolve(),undefined);f.workspace.sessionIds.unshift('a');
 f.workspace.path='/work/moved';f.agent.session.header.cwd='/work/moved';assert.equal(f.resolve(),undefined);
 f.workspace.path='/work/a';assert.equal(f.resolve(),undefined);f.agent.session.header.cwd='/work/a';assert.equal(f.resolve(),f.agent);
 f.state.agents.delete('a');assert.equal(f.resolve(),undefined);
})
test('a session listed in multiple workspaces is denied even when the selected workspace agrees',()=>{
 const f=fixture();f.other.sessionIds.push('a');assert.equal(liveSourceWorkspace(f.registry,'a','one'),undefined);assert.equal(f.resolve(),undefined);
 f.other.sessionIds.pop();assert.equal(liveSourceWorkspace(f.registry,'a','two'),undefined);assert.equal(f.resolve(),f.agent);
 const badRegistry={...f.registry,get:()=>({...f.workspace,path:'/work/forged'})};assert.equal(resolveLiveLocalSource(badRegistry,human,f.origin,f.agent),undefined);
})
test('subagent, delegated session and stale Agent object cannot become an execution source',()=>{
 const f=fixture();f.agent.session.header.origin='subagent';assert.equal(f.resolve(),undefined);delete f.agent.session.header.origin;
 f.agent.session.header.parentSession='c';assert.equal(f.resolve(),undefined);delete f.agent.session.header.parentSession;
 const replacement=structuredClone(f.agent);f.state.agents.set('a',replacement);
 assert.equal(liveSourceBinding(f.registry,human,f.agent,replacement),undefined);assert.equal(f.resolve(),replacement);
 f.state.agents.set('a',f.state.agents.get('b'));assert.equal(f.resolve(),undefined);
})
