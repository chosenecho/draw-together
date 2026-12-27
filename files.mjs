import {fromSVG,toSVG} from './model.mjs'
import {realpath,stat} from 'node:fs/promises'
import {basename,isAbsolute,parse,relative,resolve,sep} from 'node:path'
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
// Relative artwork names carry no root identifier. Never guess a binding.
export async function drawingRoot(ctx,sid,expected){
 const scope=await ctx.workspaceFiles.scopeOf(sid)
 const binding=Array.isArray(scope?.roots)&&scope.roots.length===1?scope.roots[0]:undefined
 const root=binding?.rootDir
 if(scope?.sessionId!==sid||binding?.host?.kind!=='local'||typeof root!=='string'||
    root.includes('\0')||!isAbsolute(root)||(process.platform==='win32'&&parse(root).root.length===1))
  throw Error('工作区不可用，请使用单个本地绝对目录')
 if(expected!==undefined&&root!==expected)throw Error('工作区已切换')
 return root
}
const absoluteDir=dir=>typeof dir==='string'&&isAbsolute(dir)&&!dir.includes('\0')&&
 !dir.split(/[\\/]/).includes('..')&&(process.platform!=='win32'||parse(dir).root.length>1)
const same=(a,b)=>relative(a,b)===''
const inside=(dir,path)=>{
 const rel=relative(dir,path)
 return rel!==''&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)
}
async function physical(dir){
 try{return same(await realpath(dir),dir)&&(await stat(dir)).isDirectory()}catch{return false}
}
// Only inspect environment resources. Policy may also include private grants.
export async function directories(ctx,sid,expected){
 const main=await drawingRoot(ctx,sid,expected),roots=[main],names=new Set()
 let detached=false
 const service=ctx.get?.('sandboxPolicy'),session=ctx.sessions?.get(sid)
 const policy=session&&service?await service.resolve({session}):undefined
 const registry=ctx.get?.('workspaceRegistry')
 if(registry){
  const id=(await registry.resolveBySession(sid))?.defaultEnvironmentId
  const env=id&&await registry.environments.get(id)
  if(id&&(!env||env.id&&env.id!==id||!Array.isArray(env.resources)))throw Error('工作区目录不可用')
  if(env){
   detached=!env.resources.some(r=>r?.kind==='dir'&&absoluteDir(r.path)&&same(r.path,main))
   if(!detached&&!await physical(main))detached=true
   if(detached)roots.length=0
   for(const r of env.resources){
    if(r?.kind!=='dir'||!absoluteDir(r.path)||same(main,r.path))continue
    names.add(basename(r.path).toLowerCase())
    if(!policy)continue
    if(!Array.isArray(policy.additionalWritableRoots)||!policy.additionalWritableRoots.some(p=>absoluteDir(p)&&same(p,r.path)))continue
    if(!roots.some(p=>same(p,r.path))&&await physical(r.path))roots.push(r.path)
   }
  }
 }
 return {roots,names,policy,service,detached}
}
function choose(roots,root){
 const dir=absoluteDir(root)&&roots.find(r=>same(r,root))
 if(!dir)throw Error('作品目录不可用，请重新选择目录')
 return dir
}
export async function location(ctx,sid,main,args,current,recent=[]){
 const {roots,names,detached}=await directories(ctx,sid,main)
 // A removed folder name must not turn into a relative child of the session root.
 for(const dir of [current,...recent.map(r=>r.root)])if(absoluteDir(dir)&&!same(dir,main))names.add(basename(dir).toLowerCase())
 let {root,path}=args
 if(root!==undefined)root=choose(roots,root)
 if(args.action==='new'){
  if(!root&&(detached||roots.length>1||current!==main))throw Error('请指定新画布目录 root')
  return {...args,root:root??main}
 }
 if(path===undefined&&args.action==='save'){
  if(root!==undefined)throw Error('指定目录时请提供文件路径')
  return {...args,root:choose(roots,current)}
 }
 if(typeof path!=='string'||!path.trim()||path!==path.trim()||path.split(/[\\/]/).includes('..'))throw Error('文件路径无效')
 const absolute=isAbsolute(path)
 if(absolute){
  if(process.platform==='win32'&&parse(path).root.length===1)throw Error('请指定完整绝对路径')
  const matches=roots.filter(r=>inside(r,path))
  if(matches.length!==1||root&&root!==matches[0])throw Error('文件路径与目录不匹配或有歧义')
  root=matches[0]
  path=relative(root,path)
 }else if(!root&&(detached||roots.length>1||current!==main)){
  throw Error('请指定作品目录 root 和相对路径')
 }
 path=path.replaceAll('\\','/')
 if(path.split('/').some(part=>!part||part==='.'||/[. ]$/.test(part)))throw Error('文件路径无效')
 root??=main
 if(path.includes('/')&&(names.has(path.split('/')[0].toLowerCase())||root!==main&&path.split('/')[0].toLowerCase()===basename(main).toLowerCase()))
  throw Error('请勿在相对路径中包含其他工作区目录名')
 if(roots.some(r=>r!==root&&inside(r,resolve(root,path))&&!inside(r,root)))throw Error('文件路径跨目录')
 return {...args,root,path,exact:absolute||args.root!==undefined}
}
async function access(ctx,sid,main,dir,path,write=false){
 const {roots,service,policy}=await directories(ctx,sid,main)
 choose(roots,dir)
 if(path&&roots.some(r=>inside(dir,r)&&inside(r,resolve(dir,path))))throw Error('文件路径跨目录')
 if(write&&service){
  if(!policy)throw Error('会话不可用')
  if(policy.mode==='read-only')throw Error('工作区只读，保存被拒绝 (denied)')
  if(policy.workspaceRoot&&!same(main,policy.workspaceRoot))throw Error('工作区已切换')
 }
 return policy
}
function target(ctx,root,path){if(typeof path!=='string'||/^[\\/]|:/.test(path)||!path.toLowerCase().endsWith('.svg')||path.replaceAll(String.fromCharCode(92),'/').split('/').includes('..')||[...path].some(c=>c.charCodeAt(0)<32))throw Error('请指定工作区内的 .svg 文件');return ctx.fs.resolve(path,{cwd:root})}

async function resolveFile(ctx,dir,path){
 const file=await target(ctx,dir,path),root=await ctx.fs.resolve(dir)
 if(root?.targetKey&&ctx.fs.processPath&&!same(dir,ctx.fs.processPath(root)))throw Error('工作区目录物理路径已变化')
 if(!await ctx.fs.contains(root,file))throw Error('文件必须位于当前工作区')
 return file
}
export async function readDrawing(ctx,sid,path,baseline,expectedRoot,selected){
 const main=await drawingRoot(ctx,sid,expectedRoot),dir=selected===undefined?main:selected
 await access(ctx,sid,main,dir,path)
 const file=await resolveFile(ctx,dir,path)
 const stat=await ctx.fs.stat(file).catch(e=>{if(e.code==='FS_NOT_FOUND')return undefined;throw e})
 if(!stat)throw Object.assign(Error('找不到指定的 SVG 文件'),{code:'FS_NOT_FOUND'})
 if(stat.type!=='file'||stat.version==null)throw Error('无法读取此文件')
 if(stat.size>maxBytes)throw Error('SVG 文件超过 5 MiB')
 const bytes=await ctx.fs.readBytes(file,undefined,maxBytes)
 const after=await ctx.fs.stat(file)
 if(after.type!=='file'||after.version!==stat.version||bytes.byteLength!==stat.size)throw Error('文件读取时已变化，请重新打开')
 const svg=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
 await access(ctx,sid,main,dir,path)
 const document=fromSVG(svg)
 if(baseline)Object.assign(baseline,{root:dir,path,version:stat.version,digest:digest(bytes)})
 return {document,version:stat.version,path}
}
export async function writeDrawing(ctx,sid,path,doc,version,signal,baseline,expectedRoot,selected){
 const main=await drawingRoot(ctx,sid,expectedRoot),dir=selected===undefined?main:selected
 await access(ctx,sid,main,dir,path)
 const file=await resolveFile(ctx,dir,path)
 const svg=toSVG(doc)
 if(Buffer.byteLength(svg)>maxBytes)throw Error('SVG 文件超过 5 MiB')
 const exists=await ctx.fs.stat(file).catch(e=>{if(e.code!=='FS_NOT_FOUND')throw e})
 const replace=version!=null&&version!==''
 if(replace){
  if(baseline?.root!==undefined&&(baseline.root!==dir||baseline.path!==path))throw Error("文件版本已变化，请重新打开，未覆盖")
  if(exists?.type!=='file'||(exists.version!==version&&!await metadataOnly(ctx,file,path,version,exists,baseline,signal)))
   throw Error('文件版本已变化，请重新打开，未覆盖')
  version=exists.version
 }else if(exists)throw Error('文件已存在，未覆盖')
 const policy=await access(ctx,sid,main,dir,path,true)
 signal?.throwIfAborted()
 const saved=await ctx.fs.writeText(file,svg,replace?{kind:'replaceIfVersion',version}:{kind:'createIfAbsent'},signal,policy)
 if(baseline)Object.assign(baseline,{root:dir,path,version:saved.version,digest:digest(svg)})
 return {version:saved.version,path}
}

// Desktop FsVersion stores dev:ino:size:mtimeNs:ctimeNs. Other hosts may omit time.
function modified(entry){
 const parts=String(entry.version).split(':')
 const ms=entry.mtimeMs??(parts.length===5?Number(parts[3])/1e6:NaN)
 return Number.isFinite(ms)&&Math.abs(ms)<8.64e15?Math.floor(ms):null
}
export async function listDrawings(ctx,sid,signal,expectedRoot){
 const main=await drawingRoot(ctx,sid,expectedRoot)
 const {roots}=await directories(ctx,sid,main)
 const works=[]
 let skipped=0
 for(const dir of roots){
  const root=await ctx.fs.resolve(dir),folders=[{target:root,prefix:''}]
  const seen=new Set()
  for(const {target,prefix} of folders){
   signal?.throwIfAborted()
   const key=target.targetKey??target.realPath??target
   if(seen.has(key))continue
   seen.add(key)
   for(const entry of await ctx.fs.listDir(target,signal)){
    const {name,type,target:child,size}=entry
    if(name.startsWith('.')||name==='node_modules'||name.includes('/')||name.includes(String.fromCharCode(92))||!await ctx.fs.contains(root,child))continue
    const path=prefix+name
    if(type==='directory')folders.push({target:child,prefix:path+'/'})
    if(type!=='file'||!name.toLowerCase().endsWith('.svg')||size>maxBytes)continue
    signal?.throwIfAborted()
    try{await readDrawing(ctx,sid,path,undefined,main,dir)}catch{skipped++;continue}
    works.push({...(roots.length>1?{root:dir}:{}),path,modified:modified(entry)})
   }
  }
  await access(ctx,sid,main,dir)
 }
 works.sort((a,b)=>(b.modified??0)-(a.modified??0)||a.path.localeCompare(b.path))
 return {roots,works,skipped}
}
