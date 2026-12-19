import {createDocument,validateDocument} from './model.mjs'
import {randomUUID} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {readDrawing,writeDrawing,listDrawings} from './files.mjs'
// Desktop strips Origin/Fetch-Site after checking its application origin.
// Retain Host authentication, custom request headers and explicit origin checks.
export const name='dsh-drawing'
export const inject=['webServer','workspaceFiles','fs','tools','sessions','attachments','systemPrompt']
export function apply(ctx){
  ctx.systemPrompt.section({name:'dsh-drawing-guidance',order:640,text:'Drawing: use drawing_canvas to display/edit; discussing composition does not change the artwork. Before editing, check the current work, objects and latest manual changes; change only the requested scope and preserve other views the user still uses.'})
 // Keep requests in arrival order even when workspace resolution or disk I/O yields.
 const queues=new Map()
 async function enqueue(sid,work){
  const task=(queues.get(sid)??Promise.resolve()).then(work,work)
  queues.set(sid,task)
  try{return await task}finally{if(queues.get(sid)===task)queues.delete(sid)}
 }
 const pending=new Map(), views=new Map(), turns=new WeakMap()
 ctx.systemPrompt.context({name:'dsh-drawing-view',order:530,interpolate:false,text:({session})=>{
  const view=views.get(session?.id)
  if(!view?.visible||typeof view.target!=='string')return ''
  return 'Latest visible canvas snapshot (reference only; when needed, use drawing_canvas read to verify objects)'+JSON.stringify({target:view.target,revision:view.revision})
 }})
 ctx.on('agent/inbox/claimed',({agent,message})=>{
  if(message.source?.kind==='user') turns.set(agent.session,{snapshot:views.get(agent.session.id)})
 })
 ctx.on('dispose',()=>{for(const job of pending.values())job.finish({error:'绘画插件已关闭'})})
 const actions=['list','state','read','open','save','undo','redo','close','draw','script','update','remove','duplicate','reorder','replace']
 ctx.effect(()=>ctx.tools.register(defineTool({
  name:'drawing_canvas',host:'independent',
  description:'Drawing tool. Call independently; never call inside cua_run_code or any other code environment, or assume it is globally available.\nActions: list=works; state=show canvas; read=read canvas; open/save(path); close; undo/redo; draw(objects)=add; script(program); update(id,changes); remove/duplicate(id); reorder(id,to); replace(ids,objects)=replace.\nObserve(state/read): filter by region=[x,y,width,height] or ids; labels=true adds labels. Default: one call returns, within budget, all complete editable objects in the specified range (truncated:false; includes all editable fields such as geometry, style, opacity and gradient). If the object-count or serialized-byte budget is exceeded, auto-paginate: read truncated/nextOffset and continue with offset. full=false=compact summary; full=true or ids=complete objects. limit=1–500 only shrinks pages, still under the same safety budget.\nEvery object has type: circle{x,y,r} rect{x,y,width,height,rx?} line{x,y,x2,y2} path{d} text{x,y,text,fontSize?}. Common: stroke/fill=#RRGGBB|none, strokeWidth, opacity?(0–1), gradient?, tx?/ty?. update.changes accepts only editable fields of that type, never type/id. Use x/y for coordinates, never SVG cx/cy; unknown properties are rejected; construct using the fields above.\nExample draw: {objects:[{type:"circle",x:240,y:180,r:80,fill:"#2563eb",stroke:"none"}]}.\nscript: restricted JSON; program has seed and ops; basic shapes, repeat{count,step,ops}, random value {"random":[min,max]}; ≤5000 objects.',
  parameters:{action:{type:'string',enum:actions,required:true},path:{type:'string'},id:{type:'string'},
   ids:{type:'array',items:{type:'string'}},region:{type:'array',items:{type:'number'}},labels:{type:'boolean'},full:{type:'boolean'},offset:{type:'integer'},limit:{type:'integer'},
   objects:{type:'array',items:{type:'object',additionalProperties:true}},program:{type:'object',additionalProperties:true},changes:{type:'object',additionalProperties:true},to:{type:'integer'}},
  output:{schema:{type:'object',additionalProperties:true},render:(_,value)=>{
   const {attachment,...info}=value
   const content=[{type:'text',text:JSON.stringify(info)}]
   if(attachment)content.push({type:'image',attachment})
   return content
  }},
  async execute(args,{agent,signal}){
   const session=agent?.session,sid=session?.id
   const action=args.action,round=turns.get(session)
   function fail(code,message){
    if(round)round.stopped=true
    return {error:{code,action,message}}
   }
   if(!sid||!round)return fail('NO_TURN','无法确认当前用户请求')
   if(round.stopped)return fail('TURN_STOPPED','本轮绘画已停止')
   if(pending.has(sid))return fail('BUSY','画布正在处理另一项操作')
   if(!actions.includes(action))return fail('INVALID_ACTION','未知绘画操作')
   const inspect=['ids','region','labels','full','offset','limit']
   const keys={state:inspect,read:inspect,open:['path'],save:['path'],draw:['objects'],script:['program'],update:['id','changes'],remove:['id'],duplicate:['id'],reorder:['id','to'],replace:['id','ids','objects']}[action]??[]
   if(args.ids!==undefined){
    if(args.id!==undefined||!Array.isArray(args.ids)||!args.ids.length||args.ids.length>500||args.ids.some(id=>typeof id!=='string'||!id.trim())||new Set(args.ids).size!==args.ids.length)return fail('INVALID_TARGET_ID','请指定 1 到 500 个不重复的图形 ID')
   }
   if(keys.includes('id')&&!(action==='replace'&&args.ids!==undefined)&&(typeof args.id!=='string'||!args.id.trim()))return fail('INVALID_TARGET_ID','必须指定非空图形 ID')
   if(keys.includes('objects')&&(!Array.isArray(args.objects)||!args.objects.length))return fail('INVALID_OBJECTS','必须提供非空图形数组')
   if(action==='update'&&(!args.changes||typeof args.changes!=='object'||Array.isArray(args.changes)||!Object.keys(args.changes).length))return fail('INVALID_CHANGES','必须提供修改内容')
   if(action==='reorder'&&(!Number.isInteger(args.to)||args.to<0))return fail('INVALID_LAYER','图层位置无效')
   if((args.offset!==undefined&&(!Number.isInteger(args.offset)||args.offset<0))||(args.limit!==undefined&&(!Number.isInteger(args.limit)||args.limit<1||args.limit>500)))return fail('INVALID_PAGE','分页参数无效，offset 须为非负整数，limit 范围为 1 到 500')
   if((action==='open'||args.path!==undefined)&&(typeof args.path!=='string'||!args.path.trim()))return fail('INVALID_PATH','缺少文件路径')
   const extra=Object.keys(args).find(k=>k!=='action'&&!keys.includes(k)&&args[k]!==undefined)
   if(extra)return fail('INVALID_ARGUMENT','不支持参数 '+extra)
   if(action==='list'){
    try{return await listDrawings(ctx,sid,signal)}catch(e){return fail('LIST_FAILED',e.message)}
   }
   const turn=round.snapshot
   if(!turn&&!['read','state'].includes(action))return fail('NO_CANVAS','请求开始时无法确认画布，本次操作已停止')
   const result=await new Promise(resolve=>{
    const id=randomUUID()
    function finish(result){
     if(pending.get(sid)?.id!==id)return
     clearTimeout(timer);signal?.removeEventListener('abort',abort);pending.delete(sid)
     if(!result.success)return resolve(fail(result.code??'DRAWING_FAILED',result.error??'绘画操作失败'))
     // Advance to the job result only. A later view may include a manual edit.
     const {snapshot,document,...output}=result
     if(!snapshot?.generation||!Number.isSafeInteger(snapshot.revision))return resolve(fail('UNKNOWN_RESULT','无法确认画布状态'))
     round.snapshot=snapshot
     if(output.stopped)round.stopped=true
     if(document){const {version,...content}=document;output.document=content}
     resolve(output)
    }
    const abort=()=>finish({error:'请求已取消'})
    const timer=setTimeout(()=>finish({code:'TIMEOUT',error:'绘画面板未响应，执行结果无法确认'}),30000)
    pending.set(sid,{id,args,turn,finish});signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort()
   })
   if(result.error||!['state','read'].includes(action))return result
   const {preview,...info}=result
   try{
    if(typeof preview!=='string'||!preview.startsWith('iVBORw0KGgo'))throw Error('缺少画布预览')
    const attachment=await ctx.attachments.saveImage({data:Buffer.from(preview,'base64'),mediaType:'image/png',name:'canvas.png'})
    if(!attachment)throw Error('画布附件不可用')
    return {...info,attachment}
   }catch(e){return fail('PREVIEW_FAILED',e.message)}
  }
 })))
 ctx.effect(()=>ctx.webServer.register({kind:'exact',path:'/dsh-drawing',auth:'required',async handler(req,res){res.setHeader('Cache-Control','no-store');if(req.method!=='POST'||req.headers['x-dsh-drawing']!=='1'||(req.headers['sec-fetch-site']!==undefined && req.headers['sec-fetch-site']!=='same-origin')||(req.headers.origin!==undefined && !['http://','https://'].some(s=>req.headers.origin===s+req.headers.host)))return res.writeHead(403).end();const send=v=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(v));try{req.setEncoding('utf8');let body='';for await(const chunk of req){body+=chunk;if(body.length>18e6)return res.writeHead(413).end()}const data=JSON.parse(body),sid=data.sessionId;
 if(body.length>7e6&&!(data.action==='ack'&&['state','read'].includes(pending.get(sid)?.args.action)))return res.writeHead(413).end()
 if(typeof sid!=='string'||!sid)return send({error:'缺少会话'})
 if(data.action==='list')return send(await listDrawings(ctx,sid))
 return await enqueue(sid,async()=>{
  if(data.action==='load')return send(await readDrawing(ctx,sid,data.path))
  if(data.action==='save')return send(await writeDrawing(ctx,sid,data.path,data.document,data.version))
  if(!await ctx.workspaceFiles.scopeOf(sid))return send({error:'工作区不可用'})
  // A load can be discarded by the editor after a concurrent edit. Only view confirms adoption.
  if(data.action==='view'){
   if(typeof (data.path??'')!=='string'||typeof data.visible!=='boolean')return send({error:'画布状态无效'})
   if(!data.generation||!Number.isSafeInteger(data.revision))return send({error:'缺少画布状态'})
   views.set(sid,{generation:data.generation,revision:data.revision,visible:data.visible,target:data.target})
   return send({ok:true})
  }
  const job=pending.get(sid)
  if(data.action==='poll'){
   if(!job||job.token)return send({})
   return send({id:job.id,args:job.args,turn:job.turn})
  }
  if(data.action==='claim'){
   if(!job||job.id!==data.id||typeof data.token!=='string'||!data.token.trim()||data.token.length>128)return send({claimed:false})
   job.token??=data.token
   return send({claimed:job.token===data.token})
  }
  if(data.action==='ack'){
   if(!job?.token||job.id!==data.id||job.token!==data.token)return send({error:'操作已结束或已过期'})
   job.finish(data.result??{error:'缺少操作结果'})
   return send({ok:true})
  }
  return send({error:'未知操作'})
 })
 }catch(e){send({error:e.message??'绘画操作失败'})}}}))
}
