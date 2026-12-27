import {createDrawingModel} from './state.mjs'
import {createRenderer} from './renderer.mjs'
import {directories,location,drawingRoot,readDrawing,writeDrawing,listDrawings} from './files.mjs'
import {toSVG} from './model.mjs'

const error=(code,message)=>Object.assign(Error(message),{code})
export function createHost(ctx,table,rounds,stop,renderer=createRenderer()){
 const works=new Map()
 let disposed=false
 function create(sid,root,language='zh'){
  if(typeof language!=='string')language='zh'
  const epoch=crypto.randomUUID(),row=table.get(sid)
  const saved=row&&JSON.parse(row.data)
  const known=new Set([root,saved?.state?.root,...(saved?.state?.recent??[]).map(r=>r.root)].filter(Boolean))
  const list=signal=>listDrawings(ctx,sid,signal,root,known)
  const fileBaseline=saved?.baseline??{}
  if(saved&&saved.root!==root)throw Error('工作区已更换，原作品仍保留')
  const listeners=new Set(),hands=new Map(),receipts=new Set(saved?.receipts)
  let durable=[...receipts],writing=0,touched=Date.now(),running=0
  const completed=new Map(saved?.completed)
  let seq=0,io=Promise.resolve(),last,command,signal,confirmed=false
  async function check(){
   if(disposed||await drawingRoot(ctx,sid)!==root)
    throw Error('工作区不可用')
  }
  async function call(action,data){
   if(action==='view')return
   await check()
   if(action==='save'&&!ctx.sessions.get(sid)){
    // Reading a persisted session does not activate its live sandbox.
    await ctx.get?.('sessionController')?.resolveAgent(sid)
    if(!ctx.sessions.get(sid))throw Error('会话不可用')
    await check()
   }
   if(action==='save')return writeDrawing(ctx,sid,data.path,data.document,data.version,data.turnId!=null?signal:undefined,fileBaseline,root,data.root,known)
   if(action==='load'){
    const baseline={}
    const result=await readDrawing(ctx,sid,data.path,baseline,root,data.root,known)
    return {...result,baseline}
   }
   if(action==='roots')return {roots:(await directories(ctx,sid,root,known)).roots}
   if(action==='list')return list()
   throw Error('未知文件操作')
  }
  const model=createDrawingModel(sid,{sessionRoot:root,language:()=>language,savedState:saved?.state,backend:{
   call,opened:baseline=>Object.assign(fileBaseline,baseline),observe:(doc,args)=>renderer.render(doc,args,signal),
   async export(doc,name,format){
    const data=format==='svg'?Buffer.from(toSVG(doc)):Buffer.from((await renderer.render(doc,{action:'export'},signal)).preview,'base64')
    if(format==='svg'&&data.length>5*1024*1024)throw Error('SVG 文件超过 5 MiB')
    if(doc!==model.doc||signal?.aborted)throw Error('作品已变化或导出已取消')
    const attachment=format==='png'?await ctx.attachments.saveImage({data,mediaType:'image/png',name:'drawing.png'}):undefined
    const result=await display({action:'export',format})
    return {format,attachment,generated:true,downloadStarted:!!result.downloadStarted}
   }
  }})
  const locate=args=>location(ctx,sid,root,args,model.s.root,model.s.recent,known)
  model.confirmDiscard=message=>confirmed||display({action:'confirm',message}).then(r=>!!r.confirmed)
  const active=()=>rounds.get(sid)
  const visible=()=>[...listeners].some(l=>l.visible)
  function frame(){
   const {visible:_,viewCommand,tool,size,color,zoom,...state}=model.s
   return {epoch,seq,sid,state:{...state,sessionRoot:root},doc:model.doc,turnId:active()?.id,receipts:durable}
  }
  function notify(){
   touched=Date.now()
   seq++
   for(const listener of listeners)listener.wake?.()
  }
  function persist(){
   const key=JSON.stringify([model.s.generation,model.s.revision,model.s.root,model.s.path,model.s.fileVersion,model.s.dirty,model.s.saveConflict,[...receipts].at(-1),[...completed.keys()].at(-1)])
   if(last===key)return io
   last=key
   const data=JSON.stringify({root,baseline:fileBaseline,state:model.dump(),receipts:[...receipts],completed:[...completed]})
   const ids=[...receipts]
   writing++
   io=io.then(()=>table.put(sid,{data})).then(()=>{
    durable=ids
    if(model.s.storageError)model.set({storageError:''})
    else notify()
   }).catch(e=>{
    model.set({storageError:'恢复记录写入失败：'+e.message})
   }).finally(()=>writing--)
   return io
  }
  model.sub(()=>{notify();queueMicrotask(persist)})
  function display(args){
   const client=[...listeners].reverse().find(l=>l.visible)??[...listeners].at(-1)
   if(command||(!client&&!['new','state','open','view'].includes(args.action)))return Promise.resolve({visible:false})
   return new Promise(resolve=>{
    const id=crypto.randomUUID(),timer=setTimeout(()=>finish({visible:false}),args.action==='confirm'?60000:1500)
    function finish(value){clearTimeout(timer);command=null;resolve(value)}
    command={id,client,finish,args,generation:model.s.generation}
    notify()
   })
  }
  async function *watch(clientId,abort){
   const listener={clientId,visible:false}
   listeners.add(listener)
   for(const old of listeners)if(old!==listener&&old.clientId===clientId){
    listeners.delete(old)
    old.wake?.()
    if(command?.client===old)command.client=listener
   }
   if(command&&!command.client)command.client=listener
   let sent=-1
   try{
    while(listeners.has(listener)&&!disposed&&!abort.aborted){
     if(sent!==seq){
      await check()
      sent=seq
      const cmd=command?.client===listener?{id:command.id,args:command.args,generation:command.generation}:undefined
      yield JSON.stringify({...frame(),cmd})
      continue
     }
     await new Promise(resolve=>{
      listener.wake=()=>{abort.removeEventListener('abort',listener.wake);listener.wake=null;resolve()}
      abort.addEventListener('abort',listener.wake,{once:true})
     })
    }
   }finally{
    listeners.delete(listener)
    if(command?.client===listener)command.client=null
   }
  }
  function end(id){
   if(!hands.has(id))return
   clearTimeout(hands.get(id));hands.delete(id);model.endHand()
  }
  async function request(a){
   const {action,clientId,id,generation,revision}=a
   const client=[...listeners].find(l=>l.clientId===clientId)
   if(action==='visibility'){
    const wasVisible=client?.visible
    if(client)client.visible=!!a.visible
    const round=active()
    if(round&&!a.visible&&(a.closed||wasVisible)){
     round.hidden=true
     round.closedByTool=false
    }
    return {}
   }
   if(action==='display'){
    if(command&&command.client===client&&command.id===id&&command.generation===model.s.generation)command.finish(a.result??{})
    return {}
   }
   if(action==='list'||action==='roots')return call(action,a)
   if(action==='load'){
    const target=await locate(a)
    return readDrawing(ctx,sid,target.path,undefined,root,target.root,known)
   }
   if(action==='snapshot')return frame()
   if(action==='end'){end(clientId+':'+id);return {}}
   if(receipts.has(id)){
    if(model.s.storageError)last=null
    await persist()
    if(!durable.includes(id))throw Error(model.s.storageError||'操作待核对')
    return frame()
   }
   if(generation!==model.s.generation)throw error('WORK_CHANGED','作品已切换')
   if(action==='stop'){
    const r=active()
    if(!r||r.id!==a.turnId)throw Error('绘画轮次已变化')
    stop(sid,r,true)
    return frame()
   }
   if(!id||typeof id!=='string'||id.length>100)throw Error('缺少操作标识')
   if(revision!==model.s.revision)throw error('CANVAS_CHANGED','画布已更新，请核对未确认输入')
   if(model.s.aiWriteLock)throw Error('AI 正在绘画')
   if(action==='begin'){
    const key=clientId+':'+id
    if(!hands.has(key))model.beginHand()
    clearTimeout(hands.get(key))
    hands.set(key,setTimeout(()=>end(key),15000))
    return {}
   }
   switch(action){
    case 'commit':{
     const prior=new Map(model.doc.objects.map(o=>[o.id,o]))
     const objects=a.objects.map(o=>{
      const old=prior.get(o.id)
      return old&&JSON.stringify(old)===JSON.stringify(o)?old:o
     })
     model.commit({...model.doc,objects},a.source)
     break
    }
    case 'update':model.updateObject(a.target,a.changes,revision);break
    case 'undo':model.undo();break
    case 'redo':model.redo();break
    case 'save':await model.save();break
    case 'copy':{
     const target=await locate(a)
     if(generation!==model.s.generation||revision!==model.s.revision)throw error('CANVAS_CHANGED','画布已更新')
     await model.saveAs(target.path,target.root)
     break
    }
    case 'restore':{
     if(hands.size||model.s.busy||model.s.dirty||active()?.active)throw Error('请先保存当前修改并等待操作结束')
     const input=a.input
     if(input?.format!==2||input.sid!==sid||typeof input.path!=='string'||typeof input.displayName!=='string')
      throw Error('本地输入无效，原件已保留')
     if(input.sessionRoot!==undefined&&input.sessionRoot!==root)throw Error('工作区已切换，原件已保留')
     model.restoreInput({...input,root:input.sessionRoot===undefined?null:input.root??null})
     Object.keys(fileBaseline).forEach(key=>delete fileBaseline[key])
     break
    }
    case 'open':case 'new':
     a=await locate(a)
     if(generation!==model.s.generation||revision!==model.s.revision)throw error('CANVAS_CHANGED','画布已更新')
     if(model.s.dirty&&!a.confirmed)throw Error('未确认放弃修改')
     if(hands.size||model.s.busy)throw Error('请等待当前操作结束')
     if(typeof a.language==='string')language=a.language
     confirmed=true
     try{
      if(!await (action==='new'?model.newDocument(a.root):model.open(a.path,undefined,a.root)))throw Error('切换已取消')
     }finally{confirmed=false}
     break
    default:throw Error('未知绘画操作')
   }
   receipts.add(id)
   if(receipts.size>96)receipts.delete(receipts.values().next().value)
   notify()
   await persist()
   if(!durable.includes(id))throw Error(model.s.storageError||'操作待核对')
   return frame()
  }
  async function execute(args,round,abort){
   signal=abort
   const current=()=>!disposed&&round.active&&!round.stopped&&!abort.aborted&&round===active()
   const action=args.action
   const turn=round.snapshot??model.snapshot()
   if(['new','open','save'].includes(action))args=await locate(args)
   const result=await model.run({args,turn,turnId:round.id},current)
   if(!result.success)return result
   if(!current())return {code:'TURN_STOPPED',error:'绘画已停止'}
   // A later state check must not reopen a pane folded during this edit.
   if(model.s.aiWriteLock&&visible())round.shown=true
   if(action==='read')result.visible=visible()
   if(['state','open','new','view','close'].includes(action)){
    const show=action==='close'||action==='view'||round.closedByTool||(!round.hidden&&!round.shown)
    if(show){
     round.shown=true
     const reply=await display(args)
     result.visible=!!reply.visible
     round.closedByTool=action==='close'
     if(round.closedByTool)round.hidden=true
    }else result.visible=visible()
   }
   await persist()
   return result
  }
  function finish(round){
   if(command)command.finish({})
   model.syncTurn({id:round.id,active:false,stopped:round.stopped})
   notify()
  }
  async function dispose(){
   for(const l of listeners)l.wake?.()
   command?.finish({})
   for(const id of hands.keys())end(id)
   await model.dispose()
   await io
  }
  function record(key,info){
   completed.set(key,info)
   if(completed.size>96)completed.delete(completed.keys().next().value)
   return persist()
  }
  function idle(now){
   return now-touched>=60000&&!running&&!listeners.size&&!hands.size&&!command&&!writing&&
    !active()?.active&&!model.s.busy&&!model.s.aiWriteLock&&!model.s.storageError
  }
  async function handle(a){
   running++
   try{return await request(a)}finally{running--;touched=Date.now()}
  }
  return {root,model,list,visible,request:handle,watch,execute,finish,dispose,record,completed,idle}
 }
 async function get(sid,language){
  if(disposed||typeof sid!=='string'||!sid)throw Error('会话不可用')
  const root=await drawingRoot(ctx,sid)
  if(!root||disposed)throw Error('工作区不可用')
  if(!works.has(sid))works.set(sid,create(sid,root,language))
  const work=works.get(sid)
  if(work.root!==root)throw Error('工作区已切换')
  return work
 }
 function sweep(now=Date.now()){
  for(const [sid,work] of works)if(work.idle(now)){
   works.delete(sid)
   void work.dispose()
  }
  for(const [sid,round] of rounds)if(!round.active&&!works.has(sid)&&now-round.endedAt>=60000)rounds.delete(sid)
 }
 const timer=setInterval(sweep,15000)
 timer.unref()
 return {get,sweep,peek:sid=>works.get(sid),
  async request(a){return (await get(a.sid,a.language)).request(a)},
  async *watch(a,abort){yield* (await get(a.sid,a.language)).watch(a.clientId,abort)},
  async dispose(){disposed=true;clearInterval(timer);await Promise.all([renderer.dispose(),...[...works.values()].map(w=>w.dispose())]);works.clear()}
 }
}
