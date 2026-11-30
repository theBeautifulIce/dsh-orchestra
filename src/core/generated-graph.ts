import { OrchError } from './errors.ts'
export type GraphNode = {node_id:string;type:string}
export type GraphEdge = {from:string;to:string}
export type GraphPosition = {x:number;y:number}
const invalid=(fields:string[],message:string)=>new OrchError('WORKFLOW_DEFINITION_INVALID',message,{fields})
/** Business dependencies are explicit. Never delete a node/edge to fit a model response.
 * The host alone supplies presentation coordinates, ranked by DAG topology. */
export function generatedGraphPositions(nodes:readonly GraphNode[],edges:readonly GraphEdge[]):Map<string,GraphPosition>{
  if(!nodes.length||nodes.length>51)throw invalid(['nodes'],'流程步骤数量超出限制')
  const ids=new Set<string>(),incoming=new Map<string,number>(),out=new Map<string,string[]>()
  for(const [i,n] of nodes.entries()){
    if(ids.has(n.node_id))throw invalid([`nodes.${i}.node_id`],'流程包含重复节点')
    ids.add(n.node_id);incoming.set(n.node_id,0);out.set(n.node_id,[])
  }
  const triggers=nodes.filter(n=>n.type==='trigger')
  if(triggers.length!==1)throw invalid(['nodes'],'流程必须只有一个入口')
  const trigger=triggers[0]!.node_id
  const seen=new Set<string>()
  for(const [i,e] of edges.entries()){
    if(!ids.has(e.from)||!ids.has(e.to)||e.from===e.to||e.to===trigger)throw invalid([`edges.${i}`],'流程依赖端点无效')
    const key=JSON.stringify([e.from,e.to]);if(seen.has(key))throw invalid([`edges.${i}`],'流程依赖重复');seen.add(key)
    incoming.set(e.to,incoming.get(e.to)!+1);out.get(e.from)!.push(e.to)
  }
  if(nodes.some(n=>n.node_id!==trigger&&incoming.get(n.node_id)===0))throw invalid(['edges'],'流程存在未连接的步骤')
  const ready=[trigger],rank=new Map([[trigger,0]]),positions=new Map<string,GraphPosition>(),rows=new Map<number,number>()
  while(ready.length){const id=ready.shift()!,layer=rank.get(id)!,row=rows.get(layer)??0
    positions.set(id,{x:layer*300,y:row*160});rows.set(layer,row+1)
    for(const to of out.get(id)!){rank.set(to,Math.max(rank.get(to)??0,layer+1));incoming.set(to,incoming.get(to)!-1);if(incoming.get(to)===0)ready.push(to)}
  }
  if(positions.size!==nodes.length)throw invalid(['edges'],'流程包含环或不可达步骤')
  return positions
}
