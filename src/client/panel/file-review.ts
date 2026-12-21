import { createContext, type RefObject } from 'react'
import type { ReviewHold } from '../api/rework.ts'
import type { RunArtifact } from '../api/types.ts'

// Only the mounted, authorized form may take over an edition. Never transfer a read marker.
export type FileReview=(file:RunArtifact)=>string|undefined
export const FileReviewBridge=createContext<RefObject<FileReview|null>|null>(null)

export function fileDecision(hold:ReviewHold|undefined,file:RunArtifact){
  if(!hold||file.run_id!==hold.run_id||file.source_node_run_id!==hold.node_run_id||!hold.hold_id)return
  if(hold.current_attempt===false)return 'outside'
  const sealed=hold.reviewed_files??[]
  const exact=sealed.find(f=>f.artifact_id===file.artifact_id&&f.sha256===file.sha256)
  if(exact?.accepted===true)return 'signed'
  if(hold.status!=='held'||sealed.length&&!exact)return 'outside'
  return 'pending'
}
