import type { RunMap } from '../../core/run-trace.ts'

/** A logical step is addressed by its 1-based trace rank, never by its title. */
export function arrangeRun(map: RunMap) {
  const {steps, edges} = map
  if (!steps.length || steps.length > 8000 || edges.length > 24000) throw Error('invalid size')
  const nodes = steps.map((data,i) => ({
    data, number:i+1, before:[] as number[], after:[] as number[], layer:0, x:0, y:0,
  }))
  for (const [source,target] of edges) {
    if (!Number.isInteger(source) || !Number.isInteger(target) || !nodes[source-1] || !nodes[target-1])
      throw Error('invalid dependency')
    nodes[source-1]!.after.push(target)
    nodes[target-1]!.before.push(source)
  }
  const counts = nodes.map(n=>n.before.length)
  const queue = nodes.filter(n=>!n.before.length)
  for (const n of queue) {
    for (const id of n.after) {
      const target = nodes[id-1]!
      target.layer = Math.max(target.layer, n.layer+1)
      if (--counts[id-1]! === 0) queue.push(target)
    }
  }
  if (queue.length !== nodes.length) throw Error('cyclic dependency')
  const layers: typeof nodes[] = []
  for (const node of nodes) (layers[node.layer] ??= []).push(node)
  const rows = Math.max(...layers.map(layer=>layer.length))
  const spacious=rows<=4
  const pitch=spacious?76:49
  const height = rows*pitch+66
  for (const layer of layers) {
    layer.forEach((n,i)=>{
      n.x = 42 + n.layer*84
      n.y = height/2 + (i-(layer.length-1)/2)*pitch
    })
  }
  return {nodes, layers, height, spacious, width: layers.length*84}
}
export type RunLayout = ReturnType<typeof arrangeRun>
export type DiagramNode = RunLayout['nodes'][number]
export function wasReworked(n: DiagramNode) {
  return !!(n.data.revision || n.data.reworked)
}

export function mapMatches(nodes: DiagramNode[], query: string) {
  const q = query.trim().toLowerCase()
  const interval=/^(\d+)\s*[-–~至]\s*(\d+)$/.exec(q)
  if(interval)return nodes.filter(n=>n.number>=Number(interval[1])&&n.number<=Number(interval[2]))
  return nodes.filter(node=>{
    const {number, data:n}=node
    return !q || (/^\d+$/.test(q)
      ? number === Number(q)
      : [n.title,n.actor,n.transfer?.via==='brain'?'主脑':'',n.transfer?.via?'用户':'',wasReworked(node)?'返工':'']
        .some(s=>s.toLowerCase().includes(q)))
  })
}

export function stepName({title,actor}:{title:string;actor?:string|null}){
  const name=actor&&title.startsWith(actor+' · ')?title.slice(actor.length+3).trim():title
  return name||title
}
