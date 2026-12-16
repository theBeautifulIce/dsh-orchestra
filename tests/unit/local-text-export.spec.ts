import { join, resolve } from 'node:path'
import { it,expect } from 'vitest'
import { exportReadProof } from '../../src/executor/export-read-proof.ts'
import { plainTextPdf } from '../../src/core/plain-text-pdf.ts'
import { localTextExport, verifiedPdfBytes } from '../../src/service/local-text-export.ts'
import { nativeTextBytes } from '../../src/service/native-text-capability.ts'
import type { PlanInput, TaskPlanProposal } from '../../src/service/task-plan-schema.ts'

const text='本地报告 2026\n合计 37 项。'
const root=resolve('approved-workspace')
const trace=[{tool:'read',call_id:'read-1',started:true,succeeded:true}]
const result={type:'tool/result',data:{
  message:{role:'tool',toolCallId:'read-1',isError:false},
  meta:{path:join(root,'报告01.txt'),offset:1,totalLines:2,lines:text.split('\n').map((text,i)=>({number:i+1,text}))},
}}
const plan={workflow_id:'tl_example',engine_contract:{version:1},steps:[{node_id:'work',tools:[]}],risks:[],
  deliverables:[{node_id:'work',acceptance:{kind:'artifact',file_name:'报告.pdf',minimum_bytes:8}}]} as unknown as TaskPlanProposal
function request(goal='把第 01 份本机报告导出为 PDF，不外传'){
  return {goal,requirements:[],requirements_contract:{start_policy:'immediate',sources:[{text:goal}],
    handoff:{proposed_brief:goal,omitted:0,non_text:0,references:[]},constraints:[{kind:'no_external_send'}]}} as unknown as PlanInput
}
it('only exports the current local original with one successful host read and exact content',()=>{
  const proof=exportReadProof(trace,[result],root)
  const target=localTextExport(request(),plan)
  expect(target).toEqual({name:'报告.pdf',source:'报告01.txt'})
  expect(localTextExport(request('请把「报告01.txt」转换成 PDF'),plan)).toEqual(target)
  const pdf=verifiedPdfBytes(target,'报告.pdf',text,proof).toString('ascii')
  expect(pdf.startsWith('%PDF-1.4')).toBe(true)
  expect(pdf.endsWith('%%EOF\n')).toBe(true)
  expect([...pdf.matchAll(/<([a-f0-9]+)> Tj/gu)].map(m=>Buffer.from(m[1]!,'hex').swap16().toString('utf16le')).join('\n')).toBe(text)
  const offset=Number(pdf.split('startxref\n')[1]!.split('\n')[0])
  expect(pdf.slice(offset,offset+5)).toBe('xref\n')
  for(const [i,m] of [...pdf.matchAll(/^(\d{10}) 00000 n /gmu)].entries()){
    expect(pdf.slice(Number(m[1])).startsWith((i+1)+' 0 obj\n')).toBe(true)
  }
  expect(()=>nativeTextBytes('报告.pdf',text)).toThrow()
  expect(()=>verifiedPdfBytes(target,'报告.pdf',text+'改动',proof)).toThrow()
  expect(()=>verifiedPdfBytes(target,'报告.pdf',text,undefined)).toThrow()
  expect(()=>verifiedPdfBytes(target,'另一份.pdf',text,proof)).toThrow()
  expect(()=>verifiedPdfBytes({...target!,source:'报告02.txt'},'报告.pdf',text,proof)).toThrow()
})

it('rejects previews even when every numbered line appears in the receipt',()=>{
  const proof=(value:string,linePatch={},metaPatch={})=>{
    const lines=[{number:1,text:value,...linePatch}]
    const meta={...result.data.meta,lines,totalLines:1,...metaPatch}
    return exportReadProof(trace,[{...result,data:{...result.data,meta}}],root)
  }
  for (const limit of [8,2000,3500]) {
    const full='正'.repeat(limit)
    expect(proof(full)).toBeDefined()
    const preview=full+'... (line truncated to '+limit+' chars)'
    const partial=proof(preview)
    expect(partial).toBeUndefined()
    expect(()=>verifiedPdfBytes(localTextExport(request(),plan),'报告.pdf',preview,partial)).toThrow()
  }
  expect(proof('一',{truncated:true})).toBeUndefined()
  expect(proof('一',{},{truncated:true})).toBeUndefined()
  expect(proof('一',{truncated:false},{truncated:false})).toBeDefined()
})

it('refuses incomplete, unrelated, duplicate and failed native reads',()=>{
  for(const patch of [{offset:2},{totalLines:3},{path:join(root,'..','报告01.txt')},{path:join(root,'报告01.docx')},
    {lines:[...result.data.meta.lines].reverse()}]){
    expect(exportReadProof(trace,[{...result,data:{...result.data,meta:{...result.data.meta,...patch}}}],root)).toBeUndefined()
  }
  for(const patch of [{started:false},{succeeded:false},{call_id:'other'},{tool:'pretend_read'}]){
    expect(exportReadProof([{...trace[0]!,...patch}],[result],root)).toBeUndefined()
  }
  expect(exportReadProof(trace,[result,result],root)).toBeUndefined()
  expect(exportReadProof([...trace,...trace],[result],root)).toBeUndefined()
})

it.each(['只能用我的工具把报告01.txt导出为PDF','把第 01 份本机报告导出为 PDF，保留排版','请上传报告.pdf',
  '整理材料，生成报告','把报告.docx转换成 PDF','将 a.txt 和 b.txt 导出为 PDF'])('does not substitute a text producer for %s',goal=>{
  expect(localTextExport(request(goal),plan)).toBeUndefined()
})
it('keeps the request bound and emits no executable PDF structures from text',()=>{
  expect(localTextExport(request(),{...plan,engine_contract:undefined})).toBeUndefined()
  expect(localTextExport(request(),{...plan,workflow_id:'pinned'})).toBeUndefined()
  expect(localTextExport(request(),{...plan,steps:[...plan.steps,...plan.steps]})).toBeUndefined()
  expect(plainTextPdf(') /OpenAction ( /JavaScript\n'.repeat(60)).toString()).not.toContain('/JavaScript')
  expect(plainTextPdf('甲\n'.repeat(45)).toString()).toContain('/Count 2')
  for(const invalid of ['\u0000','   ','😀','甲'.repeat(20000)])expect(()=>plainTextPdf(invalid)).toThrow()
})
