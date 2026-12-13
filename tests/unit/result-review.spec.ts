import { describe, expect, it } from 'vitest'
import { roleFitHints } from '../../src/core/role-fit-hints.ts'
import { reviewResult } from '../../src/core/result-review.ts'

describe('目录中的专长只用于分派建议',()=>{
  const workflow={workflowId:'w',version:'1',nodes:[
    {id:'one',type:'agent',title:'B 站视频检索'},
    {id:'all',type:'agent',title:'热点汇总'},
    {id:'gate',type:'approval',title:'B站视频审批'},
  ]}
  const editor={role_id:'editor',name:'热点汇总员',brief:'检索 B 站视频，去重汇总',tags:['每日简报']}
  const specialist={role_id:'specialist',name:'B站视频分析员',brief:'视频核对',tags:['B站']}
  it('单一资料优先专业角色，跨源汇总优先综合角色，审批不参与',()=>{
    const hints=roleFitHints([workflow],[editor,specialist],()=>true)
    expect(hints.map(h=>[h.node_id,h.by_specialty[0]])).toEqual([['one','specialist'],['all','editor']])
  })
  it('分支标题中明确的来源比各分支共有的主题更重要',()=>{
    const nodes=[
      {id:'bili',type:'agent',title:'检索B站今日AI热点',description:'使用 B 站只读能力查找今天发布的 AI 相关视频和讨论热点，交付一份今日 B 站 AI 热点清单和简要要点。'},
      {id:'finish',type:'agent',title:'合并去重并汇总今日AI热点',description:'接收 AI HOT 与 B 站两个分支的视频和热点清单。'},
    ]
    const general={...editor,name:'AI热点汇总员',tags:['AI热点','资讯汇总','每日简报'],brief:'每日汇总AI热点，覆盖AIHOT资讯与B站视频，标注来源与时间。'}
    const hints=roleFitHints([{...workflow,nodes}],[general,specialist],()=>true)
    expect(hints.map(h=>h.by_specialty[0])).toEqual(['specialist','editor'])
  })
  it('能力不足、无匹配和并列时不强制分配',()=>{
    expect(roleFitHints([workflow],[editor,specialist],(_,__,r)=>r!==specialist)).toEqual([])
    expect(roleFitHints([workflow],[editor,{...editor,role_id:'twin'}],()=>true)).toEqual([])
    expect(roleFitHints([{...workflow,nodes:[{id:'n',type:'agent',title:'核算采购预算'}]}],[editor,specialist],()=>true)).toEqual([])
  })
})
describe('成果复核',()=>{
  it('识别同一报告末尾列出的多个越界编号，不影响尺寸相同的正确例子',()=>{
    const title='### 今日热点榜 Top 10\n\n|名次|标题|\n|---|---|\n|1|一|\n'
    expect(reviewResult(title+'缺口：热点榜第 2、4、10、11、12 条未确认','standard')[0]).toContain('11')
    expect(reviewResult(title+'热点榜第 2、4、10 条未确认','standard')).toEqual([])
    expect(reviewResult(title+'热点榜第 11 条未确认','off')).toEqual([])
    expect(reviewResult(title+'\n'+'~~~\n热榜第 20 条\n~~~','standard')).toEqual([])
  })
  it('区分同表冲突、跨期数据与不同表格，检查脚注绑定',()=>{
    const table='|编号|播放量|\n|---|---|\n|a1|111|\n|a1|112|'
    expect(reviewResult(table,'standard')).toHaveLength(1)
    expect(reviewResult(table.replace('播放量','统计时间'),'standard')).toEqual([])
    expect(reviewResult('说明[^2]','standard')).toHaveLength(1)
    expect(reviewResult('说明[^2]\n[^2]: 文献','standard')).toEqual([])
  })
  it('禁止编造或省略来源不表示用户免除了标注要求',()=>{
    expect(reviewResult('结果','standard','请提供来源，不得编造来源')).toHaveLength(1)
    expect(reviewResult('结果','sources','整理今日新闻，禁止捏造来源')).toHaveLength(1)
    expect(reviewResult('结果','sources','整理今日新闻，不要省略出处')).toHaveLength(1)
    expect(reviewResult('来源：每日周报','standard','请提供来源，不得编造来源')).toEqual([])
    expect(reviewResult('结果','sources','整理今日新闻，请勿展示来源。')).toEqual([])
    expect(reviewResult('结果','standard','不需要提供来源')).toEqual([])
    expect(reviewResult('结果','sources','新闻摘要无需附上来源链接。')).toEqual([])
    expect(reviewResult('结果','standard','不需要提供来源和出处')).toEqual([])
    expect(reviewResult('结果','sources','新闻摘要无需提供来源和出处')).toEqual([])
    expect(reviewResult('结果','sources','新闻摘要禁止提供来源不明的消息')).toHaveLength(1)
  })
  it('来源检查保留明确的用户要求，不强迫非研究类文本引用链接',()=>{
    expect(reviewResult('结果','sources','今日新闻')).toHaveLength(1)
    expect(reviewResult('结果','standard','请提供来源')).toHaveLength(1)
    expect(reviewResult('来源：数据周报','sources','调研')).toEqual([])
    expect(reviewResult('结果','sources','写一首小诗')).toEqual([])
    expect(reviewResult('结果','sources','写新闻摘要，无需提供来源')).toEqual([])
    expect(reviewResult('来源：暂无','sources','新闻')).toHaveLength(1)
    const header='|来源|内容|\n|---|---|\n'
    expect(reviewResult(header+'|—|摘要|','sources','新闻')).toHaveLength(1)
    expect(reviewResult(header+'|每日周报|摘要|','sources','新闻')).toEqual([])
    const ties='## 今日热点榜 Top 3\n|排名|标题|\n|---|---|\n|1|甲|\n|1|乙'
    expect(reviewResult(ties+'|','standard')).toHaveLength(1)
    expect(reviewResult(ties+'（并列）|','standard')).toEqual([])
  })
})
