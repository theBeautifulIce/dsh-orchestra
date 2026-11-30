import { safeDevelopmentPath } from './development-contract.ts'

type Boundary = {kind:string;target?:string;quote:string;max_repair_rounds?:number}
type Profile = {editor:Record<string,string[]>;repair_files:string[];checks:readonly {bin:string;args:string[];cwd:string}[];max_repair_rounds?:number}
const incompatible = new Set(['chat_only','no_workspace_files','no_workspace_read','no_network','read_only','no_external_send','no_external_tools'])
const original = new Set(['原工作区','原始工作区','源工作区','original workspace','source workspace','the original workspace','the source workspace'])
const tests = new Set(['测试脚本','固定测试脚本','验证脚本','检查脚本','固定检查脚本','test scripts','verification scripts','check scripts','the test scripts','the verification scripts','the check scripts'])
const text = (v:string) => v.trim().replace(/[。.!；;]+$/u,'').toLowerCase()
// Deliberately a closed grammar of protected objects, not fuzzy matching of
// negative intent. Each component must be a known object. Unknown modifiers,
// files, additional clauses and global denials remain unproven.
function protectionObjects(value:string):Array<'original'|'tests'>|null{
  const parts=text(value).split(/\s*(?:和|或|及|以及|、|\band\b|\bor\b)\s*/u)
  const objects:Array<'original'|'tests'>=[]
  for(const part of parts){
    const object=original.has(part)?'original':tests.has(part)?'tests':null
    if(!object||objects.includes(object))return null
    objects.push(object)
  }
  return objects.length?objects:null
}
function citedProtection(quote:string,target:string){
  const prefix=['不要修改','不要改动','不得修改','不得改动','禁止修改','禁止改动','do not modify ','do not change '].find(p=>text(quote).startsWith(p))
  if(!prefix||!quote.includes(target))return null
  const objects=protectionObjects(text(quote).slice(prefix.length)),targets=protectionObjects(target)
  if(!objects||!targets||targets.some(t=>!objects.includes(t)))return null
  // Enforce ALL objects in the clause even when the interpreter cites a single target.
  return objects
}
function overlaps(a:string,b:string){a=a.toLowerCase();b=b.toLowerCase();return a===b||a.startsWith(b+'/')||b.startsWith(a+'/')}
/** Only narrow, positively cited preservation clauses are compatible. No general
 * write/network prohibition is weakened; the local test runner is NOT a sandbox. */
export function developmentConstraintConflict(c:Boundary,p:Profile):'conflict'|'unproven'|null{
  if(incompatible.has(c.kind))return 'conflict'
  if(c.kind==='development_repair_budget'){
    // The model can only request a boundary. It cannot increase or change the
    // locally approved profile, including its repair-file scope.
    return Number.isSafeInteger(c.max_repair_rounds) && c.max_repair_rounds! >= 0
      && c.max_repair_rounds! <= 2 && p.max_repair_rounds === c.max_repair_rounds
      && (c.max_repair_rounds === 0) === (p.repair_files.length === 0) ? null : 'unproven'
  }
  if(c.kind!=='preserve_input')return null
  if(!c.target||!c.quote.includes(c.target))return 'unproven'
  // Historical semantic replies sometimes classify retaining failure evidence as
  // preserving input. This exact stop condition is satisfied only by the
  // already approved zero-repair profile; no permission is inferred from it.
  if(text(c.quote)==='实际首次验证失败即保留失败证据并收口'&&text(c.target)==='失败证据')
    return p.max_repair_rounds===0?null:'unproven'
  return developmentPreservationProven(c,p)?null:'unproven'
}

/** Evidence of the host's own edit scope and fixed check ENTRY paths. This is
 * not proof that arbitrary same-user code cannot access the original workspace. */
export function developmentPreservationProven(c:Boundary,p:Profile):boolean{
  if(c.kind!=='preserve_input'||!c.target||!c.quote.includes(c.target))return false
  const objects=citedProtection(c.quote,c.target)
  if(!objects)return false
  const protectTests=objects.includes('tests')
  if(protectTests){
    const edits=[...Object.values(p.editor).flat(),...p.repair_files]
    // Prove the exact entry scripts, not transitive imports or arbitrary shell commands.
    if(!p.checks.length||p.checks.some(c=>{
      const arg=c.args[0],path=arg&&(c.cwd==='.'?arg:c.cwd+'/'+arg)
      return !/(?:^|[\\/])node(?:\.exe)?$/iu.test(c.bin)||c.args.length!==1||!arg||!path||!safeDevelopmentPath(path)||!/\.(?:mjs|cjs|js|ts)$/u.test(path)||edits.some(edit=>overlaps(edit,path))
    }))return false
  }
  return true
}

/** Require the actual authenticated contract's exact citation. Never classify
 * a free-form risk description by keywords or accept a made-up constraint ID. */
export function citedDevelopmentPreservations(contract:unknown,p:Profile):{id:string;quote:string;target:string}[]{
  if(!contract||typeof contract!=='object')return []
  const v=contract as {constraints?:unknown;sources?:unknown}
  if(!Array.isArray(v.constraints)||!Array.isArray(v.sources))return []
  const sources=v.sources as unknown[]
  const out:{id:string;quote:string;target:string}[]=[]
  for(const raw of v.constraints as unknown[]){
    if(!raw||typeof raw!=='object')continue
    const c=raw as {id?:unknown;kind?:unknown;quote?:unknown;target?:unknown;source_message_id?:unknown}
    if(typeof c.id!=='string'||!c.id||c.kind!=='preserve_input'||typeof c.quote!=='string'||typeof c.target!=='string'||typeof c.source_message_id!=='string')continue
    const cited=sources.some(x=>{if(!x||typeof x!=='object')return false;const a=x as {message_id?:unknown;text?:unknown};return a.message_id===c.source_message_id&&typeof a.text==='string'&&a.text.includes(c.quote as string)})
    if(cited&&developmentPreservationProven({kind:c.kind,quote:c.quote,target:c.target},p))out.push({id:c.id,quote:c.quote,target:c.target})
  }
  return out
}
