import { lstatSync } from 'node:fs'
import { openDb, type Db } from '../infra/sqlite/driver.ts'

/** Only disposable read work is cached. The caller still verifies the owner,
 * permissions, settlement generation and page rows in its ordinary snapshot. */
export type QueryMemo = <T>(key:string, read:()=>T)=>T
type Observer = { db:Db; identity:string; version:number; values:Map<string,unknown>; timer:NodeJS.Timeout }
const IDLE_MS = 30_000
const MAX_OBSERVERS = 24
const MAX_KEYS = 32

export function createLegacyQueryCache() {
  const observers=new Map<string,Observer>()
  function drop(path:string) {
    const entry=observers.get(path)
    if(!entry)return
    observers.delete(path)
    clearTimeout(entry.timer)
    entry.db.raw.close()
  }
  const timerFor=(path:string)=>setTimeout(()=>drop(path),IDLE_MS).unref()
  const version=(db:Db)=>Number((db.raw.prepare('PRAGMA data_version').get() as {data_version:number}).data_version)
  function identify(path:string) {
    const file=lstatSync(path,{bigint:true})
    return file.isFile() && !file.isSymbolicLink() && file.ino!==0n && file.size>=8n*1024n*1024n
      ? [file.dev,file.ino,file.birthtimeNs].join(':') : undefined
  }
  function observe(path:string) {
    const identity=identify(path)
    const existing=observers.get(path)
    if(existing && existing.identity!==identity)drop(path)
    if(!identity)return
    if(existing && existing.identity===identity){
      clearTimeout(existing.timer)
      existing.timer=timerFor(path)
      observers.delete(path)
      observers.set(path,existing)
      return existing
    }
    if(observers.size>=MAX_OBSERVERS)drop(observers.keys().next().value!)
    const db=openDb(path,{readonly:true,busyTimeoutMs:100})
    try {
      if(identify(path)!==identity){db.raw.close();return}
      const entry:Observer={db,identity,version:version(db),values:new Map(),timer:timerFor(path)}
      observers.set(path,entry)
      return entry
    } catch(error){db.raw.close();throw error}
  }
  return {
    read<T>(path:string, read:(memo?:QueryMemo)=>T, changed:()=>never):T {
      // Access to the observer is optional. A filesystem or SQLite failure can
      // only disable reuse; a business query or authorization error propagates.
      let entry:Observer|undefined
      let before=0
      try {
        entry=observe(path)
        if(entry)before=version(entry.db)
      }catch{drop(path);entry=undefined}
      if(!entry)return read()
      if(entry.version!==before){entry.values.clear();entry.version=before}
      const values=entry.values
      const memo:QueryMemo=(key,compute)=>{
        if(values.has(key))return values.get(key) as ReturnType<typeof compute>
        if(values.size>=MAX_KEYS)values.delete(values.keys().next().value!)
        const value=compute()
        values.set(key,value)
        return value
      }
      let result:T
      try {result=read(memo)}catch(error){values.clear();throw error}
      let sameFile=false,after:number|undefined
      try {sameFile=identify(path)===entry.identity;after=version(entry.db)}catch{drop(path);return changed()}
      if(!sameFile){drop(path);return changed()}
      // data_version is comparable only on the SAME continuously open handle.
      // A concurrent commit invalidates all hints; repeat using a fresh SQLite
      // transaction. The observer itself never holds a transaction or WAL pin.
      if(before!==after){values.clear();entry.version=after;return read()}
      return result
    },
    close(){for(const path of observers.keys())drop(path)},
  }
}
