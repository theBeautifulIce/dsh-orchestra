import { useId, useState } from 'react'
import { brainPageSize, type BrainAction, type BrainJournal } from '../../core/brain-usage.ts'
import { Time } from './role-metrics.tsx'

export const actionLabels:Record<BrainAction['kind'],string>={plan:'主脑规划',advice:'主脑分工',tool:'主脑审核',progress:'主脑复查',inspection:'主脑检查',repair:'主脑返工方案'}
export function outcome(row:BrainAction) {
  return row.resolution === 'approved' ? '用户已批准' : row.resolution === 'rejected' ? '未获批准'
    : row.escalation ? '已请求用户审批' : row.summary
}
function quantity(n:number | null) { return n === null ? 'Token 未回传' : n.toLocaleString('zh-CN') + ' Token' }

const styles = `
.run-usage .bj{border-bottom:1px solid var(--ru-line);background:var(--ru-soft)}
.run-usage .bj-overview{display:grid;grid-template-columns:auto 1fr auto auto;align-items:center;gap:6px 18px;
 text-align:left;padding:10px 14px;border:0;background:none;color:inherit;width:100%;font:inherit;cursor:pointer}
.run-usage .bj-overview:hover,.run-usage .bj-overview:focus-visible{text-decoration:underline;text-underline-offset:4px}
.bj-overview b{font-size:14px}.bj-overview>span{min-width:0}
.bj-overview>span:first-of-type{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.run-usage .bj-overview small,.run-usage .bj p,.run-usage .bj time{color:var(--ru-sub);font-size:13px}
.run-usage .bj-overview strong{font-size:14px}
.run-usage .bj p{margin:0}
.run-usage .bj-log{padding:0 14px 12px}
.run-usage .bj-activity{background:var(--ru-paper);border:1px solid var(--ru-line);margin:0 0 8px;padding:11px 14px;
 display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 16px;align-items:center}
.bj-activity>div:first-child{display:grid;gap:4px}.bj-activity .ru-line{justify-content:end}
.bj-path{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-weight:600}.bj-path i{color:var(--ru-sub);font-style:normal}
.bj-path b{background:var(--ru-ink);color:var(--ru-paper);padding:2px 7px;border-radius:2px}
.bj .ru-line.bj-bottom{justify-content:space-between}
.bj-bottom>span:first-child{flex:1 1 42%;color:var(--ru-sub)}
@container run-usage (max-width:740px){
 .run-usage .bj-overview{grid-template-columns:1fr auto;gap:3px 8px;padding:9px 10px}
 .bj-overview>span:first-of-type{grid-column:1/-1;grid-row:2}
 .bj-overview>span:nth-of-type(2){grid-column:1/-1;grid-row:3}
 .bj-overview>small{grid-column:2;grid-row:1}
 .run-usage .bj-log{padding:0 9px 10px}.run-usage .bj-activity{grid-template-columns:minmax(0,1fr);padding:8px}
 .bj-activity .ru-line{justify-content:start}
 .bj-bottom>span:first-child{flex-basis:100%}
}`

export function BrainLog({initiallyExpanded=false,journal:j,loading,change,locate}:{
  initiallyExpanded?:boolean; journal:BrainJournal;loading:boolean;change(page:number):void;locate(row:BrainAction):void
}) {
  const [expanded,setExpanded]=useState(initiallyExpanded)
  const id=useId()
  const first = j.items[0]
  if (!first) return <div className="ru-line ru-filter">主脑记录 · 本次运行暂无可核对的回执</div>
  const record = (row:BrainAction) => row.kind==='advice' ? '草稿分工' : row.kind==='plan' ? '计划编排' : '第 '+row.number+' 步 · '+row.step
  return <div className="bj">
    <style>{styles}</style>
    <button type="button" className="bj-overview" aria-expanded={expanded} aria-controls={id} onClick={()=>setExpanded(!expanded)}>
      <b>主脑记录</b>
      <span title={record(first)+' · '+outcome(first)}>{j.page>1?'第 '+j.page+' 页 · ':''}{record(first)}　{outcome(first)}</span>
      <span>主脑用量　<strong>{quantity(j.tokens)}</strong>　<Time value={j.elapsed}/>{j.partial && ' · 部分'}</span>
      <small>{expanded?'收起':'查看'} {j.count} 条 {expanded?'−':'＋'}</small>
    </button>
    <div id={id} className="bj-log" hidden={!expanded} aria-busy={loading}>
      {expanded && j.items.map((row,i)=><article key={i} className="bj-activity">
        <div>
          <time dateTime={row.at}>{new Date(row.at).toLocaleString('zh-CN',{hour12:false})}　{record(row)}{row.attempt && ' · 第 '+row.attempt+' 次执行'}</time>
          <div className="bj-path">
            {row.actor && <><span>{row.actor}</span><i>→</i></>}
            <b>{actionLabels[row.kind]}</b>
            {row.escalation && <><i>→</i><span>用户</span></>}
            <strong> · {outcome(row)}</strong>
          </div>
          <p>{row.tool && row.tool+' · '}{row.basis}</p>
          <p>{row.model && row.model+'　'}{quantity(row.tokens)}　<Time value={row.elapsed}/>{row.partial&&' · 部分回执'}</p>
        </div>
        {row.usage_id && <div className="ru-line">
          <button type="button" disabled={loading} onClick={()=>locate(row)}>查看本次执行　→</button>
        </div>}
      </article>)}
      <div className="ru-line bj-bottom">
        <span>本次用量已合并步骤和主脑的已知记录。主脑耗时按调用累加。{!j.planned && '未计入规划用量。'}转交记录不代表当前仍待审批。</span>
        {j.count>brainPageSize && <div className="ru-line">
          <button type="button" disabled={loading||j.page<=1} onClick={()=>change(j.page-1)}>上一页</button>
          <span>{j.page} / {Math.ceil(j.count/brainPageSize)}</span>
          <button type="button" disabled={loading||j.page*brainPageSize>=j.count} onClick={()=>change(j.page+1)}>下一页</button>
        </div>}
      </div>
    </div>
  </div>
}
