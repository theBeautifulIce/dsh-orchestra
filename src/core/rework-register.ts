export type ReworkBrowse={page:number;query?:string;locate?:string;pending?:boolean}
export type ReworkPage={page:number;pages:number;total:number;open:number;all:number}
export type ReworkAllowance={used:number;left:number;limit:number}
export type ReworkSummary={
  task_title:string; file_name:string|null; source_artifact_count:number; allowance:ReworkAllowance
}
