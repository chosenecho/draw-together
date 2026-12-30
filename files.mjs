import {fromSVG,toSVG} from './model.mjs'
import {isAbsolute} from 'node:path'
import {createHash} from 'node:crypto'
const maxBytes=5*1024*1024
const digest=data=>createHash('sha256').update(data).digest('hex')
// Windows can update ctime alone during a sandboxed tool call. Keep a
// per-work fingerprint and require the same file, size, mtime AND bytes.
async function metadataOnly(ctx,file,path,previous,stat,baseline,signal){
 if(!baseline?.digest||baseline.path!==path||baseline.version!==previous)return false
 const version=/^(\d+:\d+:\d+:\d+):\d+$/
 const identity=version.exec(previous)?.[1]
 if(!identity||version.exec(stat.version)?.[1]!==identity||stat.size>maxBytes)return false
 const bytes=await ctx.fs.readBytes(file,signal,maxBytes)
 return bytes.byteLength===stat.size&&digest(bytes)===baseline.digest
}
export async function sessionRoot(ctx,sid){
 if(typeof sid!=='string'||!sid)return
 const scope=await ctx.workspaceFiles.scopeOf(sid)
 if(scope?.sessionId!==sid||!Array.isArray(scope.roots))return
 const [binding]=scope.roots
 const root=binding?.rootDir
 if(binding?.host?.kind==='local'&&typeof root==='string'&&!root.includes('\0')&&isAbsolute(root))return root
}

function target(ctx,cwd,path){if(!cwd||typeof path!=='string'||/^[\\/]|:/.test(path)||!path.toLowerCase().endsWith('.svg')||path.replaceAll(String.fromCharCode(92),'/').split('/').includes('..')||[...path].some(c=>c.charCodeAt(0)<32))throw Error('请指定工作区内的 .svg 文件');return ctx.fs.resolve(path,{cwd})}

async function resolveFile(ctx,sid,path){
 const cwd=await sessionRoot(ctx,sid)
 const file=await target(ctx,cwd,path),root=await ctx.fs.resolve(cwd)
 if(!await ctx.fs.contains(root,file))throw Error('文件必须位于当前工作区')
 return file
}
export async function readDrawing(ctx,sid,path,baseline){
 const file=await resolveFile(ctx,sid,path)
 const stat=await ctx.fs.stat(file).catch(e=>{if(e.code==='FS_NOT_FOUND')return undefined;throw e})
 if(!stat)throw Object.assign(Error('找不到指定的 SVG 文件'),{code:'FS_NOT_FOUND'})
 if(stat.type!=='file'||stat.version==null)throw Error('无法读取此文件')
 if(stat.size>maxBytes)throw Error('SVG 文件超过 5 MiB')
 const bytes=await ctx.fs.readBytes(file,undefined,maxBytes)
 const after=await ctx.fs.stat(file)
 if(after.type!=='file'||after.version!==stat.version||bytes.byteLength!==stat.size)throw Error('文件读取时已变化，请重新打开')
 const svg=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
 const document=fromSVG(svg)
 if(baseline)Object.assign(baseline,{path,version:stat.version,digest:digest(bytes)})
 return {document,version:stat.version,path}
}
export async function writeDrawing(ctx,sid,path,doc,version,signal,baseline){
 const file=await resolveFile(ctx,sid,path)
 const svg=toSVG(doc)
 if(Buffer.byteLength(svg)>maxBytes)throw Error('SVG 文件超过 5 MiB')
 const exists=await ctx.fs.stat(file).catch(e=>{if(e.code!=='FS_NOT_FOUND')throw e})
 const replace=version!=null&&version!==''
 if(replace){
  if(exists?.type!=='file'||(exists.version!==version&&!await metadataOnly(ctx,file,path,version,exists,baseline,signal)))
   throw Error('文件版本已变化，请重新打开，未覆盖')
  version=exists.version
 }else if(exists)throw Error('文件已存在，未覆盖')
 const policyService=ctx.get?.('sandboxPolicy')
 const session=policyService ? ctx.sessions.get(sid) : undefined
 if(policyService && !session)throw Error('会话不可用')
 const policy=policyService?.resolve({session})
 signal?.throwIfAborted()
 const saved=await ctx.fs.writeText(file,svg,{createMode:0o644,expected:replace?{kind:'replaceIfVersion',version}:{kind:'createIfAbsent'}},signal,policy)
 if(baseline)Object.assign(baseline,{path,version:saved.version,digest:digest(svg)})
 return {version:saved.version,path}
}

// Desktop FsVersion stores dev:ino:size:mtimeNs:ctimeNs. Other hosts may omit time.
function modified(entry){
 const parts=String(entry.version).split(':')
 const ms=entry.mtimeMs??(parts.length===5?Number(parts[3])/1e6:NaN)
 return Number.isFinite(ms)&&Math.abs(ms)<8.64e15?Math.floor(ms):null
}
export async function listDrawings(ctx,sid,signal){
 const cwd=await sessionRoot(ctx,sid)
 if(!cwd)throw Error('工作区不可用')
 const root=await ctx.fs.resolve(cwd),folders=[{target:root,prefix:''}]
 const works=[],seen=new Set()
 let skipped=0
 for(const {target,prefix} of folders){
  signal?.throwIfAborted()
  const key=target.realPath??target
  if(seen.has(key))continue
  seen.add(key)
  for(const entry of await ctx.fs.listDir(target,signal)){
   const {name,type,target:child,size}=entry
   if(name.startsWith('.')||name==='node_modules'||name.includes('/')||name.includes(String.fromCharCode(92))||!await ctx.fs.contains(root,child))continue
   const path=prefix+name
   if(type==='directory')folders.push({target:child,prefix:path+'/'})
   if(type!=='file'||!name.toLowerCase().endsWith('.svg')||size>maxBytes)continue
   signal?.throwIfAborted()
   try{await readDrawing(ctx,sid,path)}catch{skipped++;continue}
   works.push({path,modified:modified(entry)})
  }
 }
 works.sort((a,b)=>(b.modified??0)-(a.modified??0)||(a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
 return {works,skipped}
}
