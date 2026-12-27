import {createDocument,toSVG} from './model.mjs'
import {exportDrawing} from './ui.mjs'

export function replica(sid,ready,show,close,release,language=()=>'zh'){
 const clientId=crypto.randomUUID(),listeners=new Set()
 let doc=createDocument(),s={displayName:'我的画作.svg',path:'',tool:'pen',size:6,color:'#2463eb',recent:[],changedIds:[],revision:0,status:'正在连接画布…'}
 let sequence=-1,epoch,hand,heartbeat,tail=Promise.resolve(),stream,refs=0,serial=0,lastCommand
 let eviction,channel,db,refresh=0
 const scope=JSON.stringify([globalThis.location?.pathname??'/',sid]),acknowledged=new Set()
 function retire(){
  if(!release||refs||listeners.size)return
  clearTimeout(eviction)
  eviction=setTimeout(()=>{if(!refs&&!listeners.size)release(api)},60000)
 }
 async function transaction(mode,operation){
  db??=new Promise((resolve,reject)=>{
   const open=indexedDB.open('dsh-drawing-input-v2',1)
   open.onupgradeneeded=()=>open.result.createObjectStore('inputs',{keyPath:['scope','id']})
   open.onsuccess=()=>resolve(open.result)
   open.onerror=()=>reject(open.error)
  })
  const connection=await db
  return new Promise((resolve,reject)=>{
   const tx=connection.transaction('inputs',mode)
   const request=operation(tx.objectStore('inputs'))
   tx.oncomplete=()=>resolve(request?.result)
   tx.onabort=()=>reject(tx.error)
  })
 }
 function set(values){
  s={...s,...values}
  if(hand&&(values.preview||values.erasePreview))
   void stash(hand,values.erasePreview??[...doc.objects,values.preview])
  for(const f of listeners)f()
 }
 function stash(id,objects){
  const {generation,revision,path,displayName,fileVersion,saveConflict}=s
  const input={scope,id,sid,format:2,sessionRoot:s.sessionRoot,root:s.root,generation,revision,path,displayName,fileVersion,saveConflict,document:{...doc,objects}}
  return transaction('readwrite',store=>store.put(input)).catch(()=>set({storageError:'未能保存本地输入，请保持连接'}))
 }
 function fail(e){set({error:e.message??String(e)})}
 async function discover(){
  const ticket=++refresh
  const rows=await transaction('readonly',store=>store.getAll(IDBKeyRange.bound([scope],[scope,[]])))
  if(ticket!==refresh)return
  function thumbnail(doc){
   if(doc.objects.length>120)return ''
   try{const svg=toSVG(doc);return svg.length<=24576?svg:''}catch{return ''}
  }
  const drafts=rows.filter(r=>r.id!==hand&&!acknowledged.has(r.id)).map(r=>({
   id:r.id,thumbnail:thumbnail(r.document),name:(r.root?r.root+" / ":"")+(r.path||r.displayName),count:r.document.objects.length,revision:r.revision
  }))
  set({drafts})
 }
 async function restore(item){
  if(s.dirty)throw Error('请先保存当前修改再找回草稿')
  const {generation,revision}=s
  const input=await transaction('readonly',store=>store.get([scope,item.id]))
  if(!input||input.revision!==item.revision)throw Error('本地输入已更新，请重新核对')
  await submit('restore',{input,generation,revision})
  await transaction('readwrite',store=>store.delete([scope,item.id]))
  channel?.postMessage(scope)
  set({error:''})
  await discover()
 }
 function accept(frame,initial=false){
  if(frame.sid!==sid)return
  if(epoch!==frame.epoch){
   if(!initial)return
   epoch=frame.epoch;sequence=-1
  }
  if(frame.seq<sequence)return
  const first=sequence<0
  sequence=frame.seq
  doc=frame.doc
  const ids=frame.receipts.filter(id=>!acknowledged.has(id))
  for(const id of ids)acknowledged.add(id)
  while(acknowledged.size>192)acknowledged.delete(acknowledged.values().next().value)
  if(ids.length)void transaction('readwrite',store=>{for(const id of ids)store.delete([scope,id])})
   .then(()=>{if(first||s.drafts?.length)return discover()}).catch(fail)
  else if(first)void discover().catch(fail)
  const switched=s.generation!==frame.state.generation
  set({...frame.state,turnId:frame.turnId,...(switched?{preview:null,erasePreview:null,viewCommand:null,saveUnknown:false,error:''}:{}),...(first?{error:''}:{})})
  const cmd=frame.cmd
  if(cmd&&cmd.id!==lastCommand&&cmd.generation===s.generation&&refs){
   lastCommand=cmd.id
   void display(cmd).catch(fail)
  }
 }
 async function call(action,data={}){
  const ctx=await ready
  const r=await ctx.remote.drawingWorks.request(JSON.stringify({sid,clientId,language:language(),action,...data}))
  if(!r.ok)throw Error('绘画连接失败')
  const value=JSON.parse(r.value??r.data??r.result)
  if(value.error)throw Error(value.error)
  return value
 }
 async function display({args,id,generation}){
  const result={}
  try{
   if(args.action==='confirm')result.confirmed=!!await api.confirmDiscard?.(args.message)
   else if(args.action==='close')close(sid)
   else if(args.action==='export'){
    if(s.visible){
     await exportDrawing(doc,s.displayName,args.format,()=>refs&&s.generation===generation)
     result.downloadStarted=true
    }
   }else{
    show(sid)
    if(args.action==='view')set({viewCommand:{dx:0,dy:0,...args}})
   }
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
   result.visible=!!(refs&&s.visible&&api.isVisible?.())
  }finally{await call('display',{id,result})}
 }
 function connect(){
  if(++refs===1){
   if(globalThis.BroadcastChannel){
    channel=new BroadcastChannel('dsh-drawing-input-v2')
    channel.onmessage=e=>{if(e.data===scope)void discover().catch(fail)}
   }
   const ticket=++serial
   ;(async()=>{
    const ctx=await ready
    if(ticket!==serial)return
    const subscription=stream=ctx.remote.$stream({name:'drawing-'+clientId,open:signal=>ctx.remote.drawingWorks.watch(JSON.stringify({sid,clientId,language:language()}),signal),ended:()=>Error('绘画连接中断')})
    let initial=true
    for await(const frame of subscription){
     if(ticket!==serial)break
     const data=JSON.parse(frame.value);
     accept(data,true)
     frame.accept()
     if(initial){initial=false;void view().catch(fail)}
    }
   })().catch(e=>{if(ticket===serial)fail(e)})
  }
  return ()=>{
   if(--refs)return
   endHand()
   channel?.close();channel=null
   void db?.then(connection=>connection.close()).catch(()=>{});db=null
   serial++
   void stream?.dispose()
   stream=null
   retire()
  }
 }
 function view(closed=false){return call('visibility',{closed,visible:!!s.visible&&!!api.isVisible?.()})}
 function enqueue(action,data){
  const result=tail.then(()=>call(action,data))
  tail=result.catch(action==='copy'||action==='open'?()=>{}:fail)
  return result
 }
 // Chain only acknowledged local history moves. Never adopt an unrelated
 // revision from a subscription or a different window during a queued burst.
 let pendingHistory
 function moveHistory(action){
  const previous=pendingHistory
  const move=pendingHistory={generation:s.generation,revision:s.revision,epoch}
  const result=tail.then(async()=>{
   if(previous){
    if(!previous.confirmed||previous.generation!==move.generation||previous.epoch!==move.epoch)
     throw Error('历史操作未确认，请核对画布')
    move.revision=previous.revision
   }
   if(move.epoch!==epoch||move.generation!==s.generation||move.revision!==s.revision)
    throw Error('画布已更新，请核对后重试')
   if(s.aiWriteLock)throw Error('AI 正在绘画')
   if(action==='undo'?s.canUndo:s.canRedo){
    const frame=await call(action,{id:crypto.randomUUID(),generation:move.generation,revision:move.revision})
    accept(frame)
    move.revision++
    if(frame.epoch!==move.epoch||frame.state.generation!==move.generation||frame.state.revision!==move.revision)
     throw Error('画布已更新，请核对历史操作')
   }
   move.confirmed=true
   return true
  }).catch(async e=>{
   try{accept(await call('snapshot'))}catch{}
   throw e
  }).finally(()=>{if(pendingHistory===move)pendingHistory=null})
  tail=result.catch(fail)
  return result
 }
 function submit(action,extra={}){
  const id=hand&&['commit','update'].includes(action)?hand:crypto.randomUUID()
  const data={id,generation:s.generation,revision:s.revision,...extra}
  if(['commit','update'].includes(action)){
   const objects=data.objects??doc.objects.map(o=>o.id===data.target?{...o,...data.changes}:o)
   const written=stash(id,objects)
   tail=tail.then(()=>written)
  }
  return enqueue(action,data).then(frame=>{
   accept(frame)
   if(action==='save'||action==='copy')set({saveUnknown:false,error:''})
   return true
  },e=>{
   if(action==='save'&&s.generation===data.generation&&!s.saveConflict&&!/保存失败/.test(s.status))set({saveUnknown:true})
   if(['commit','update'].includes(action)){channel?.postMessage(scope);void discover().catch(fail)}
   throw e
  })
 }
 function beginHand(){
  if(hand||!s.generation||s.aiWriteLock)return false
  hand=crypto.randomUUID()
  const data={id:hand,generation:s.generation,revision:s.revision}
  void enqueue('begin',data)
  heartbeat=setInterval(()=>void enqueue('begin',data),5000)
  return true
 }
 function clearPreview(){
  if(hand){const id=hand;void transaction('readwrite',store=>store.delete([scope,id])).catch(fail)}
 }
 function abandon(){clearPreview();endHand()}
 function endHand(){
  if(!hand)return
  clearInterval(heartbeat)
  void enqueue('end',{id:hand})
  hand=null
 }
 async function change(action,path,root){
  const {generation,revision,dirty}=s
  if(dirty){
   const choice=await api.confirmDiscard('放弃未保存的修改？',true,{root,path})
   if(!choice)return false
   if(choice==='save'){
    if(generation!==s.generation||revision!==s.revision)throw Error('画布已更新，请核对后重试')
    await api.save()
   }
  }
  return submit(action,{path,root,language:language(),confirmed:dirty,generation,revision})
 }
 const api={restore,discover,get s(){return s},get doc(){return doc},set,sub:f=>{listeners.add(f);return()=>{listeners.delete(f);retire()}},call,connect,
  view,visibility:(visible,closed=false)=>{set({visible});void view(closed).catch(fail)},beginHand,endHand,abandon,clearPreview,previewText:objects=>hand&&stash(hand,objects),
  commit:(next,source)=>submit('commit',{objects:next.objects,source}),
  editText:(target,text,revision)=>submit('update',{target,changes:{text},revision}),
  updateObject:(target,changes,revision)=>submit('update',{target,changes,revision}),
  save:()=>submit('save'),saveAs:(path,root)=>submit('copy',{path,root}),newDocument:root=>change('new',undefined,root),open:(path,root)=>change('open',path,root),
  undo:()=>moveHistory('undo'),redo:()=>moveHistory('redo'),
  async stopTurn(){
   try{accept(await call('stop',{generation:s.generation,turnId:s.turnId}))}
   catch{set({error:'停止结果待核对'})}
  }}
 return api
}
