import {createDocument,validateDocument} from './model.mjs'
import {randomUUID} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {readDrawing,writeDrawing,listDrawings} from './files.mjs'
import {installDrawingRunCode} from './code-execution.mjs'
// Desktop strips Origin/Fetch-Site after checking its application origin.
// Retain Host authentication, custom request headers and explicit origin checks.
export const name='dsh-drawing'
export const inject=['webServer','workspaceFiles','fs','tools','sessions','attachments','systemPrompt']
export function apply(ctx){
 ctx.systemPrompt.section({name:'dsh-drawing-guidance',order:640,text:'Drawing collaboration. Discussing composition or colors must not edit the artwork. Before any edit, inspect the current canvas, change only the requested objects, and preserve unrelated artwork. state shows the current canvas; call open only for a path from list. In Standard mode, call drawing_canvas directly for simple operations and drawing_run_code for code. In PTC mode, call drawing_canvas through run_code. If a drawing operation returns CANVAS_CHANGED, re-read the latest canvas and continue only the unfinished part of the original request. WORK_CHANGED means the user switched works: stop, never retry. Ask only when the user intent is still unclear.'})
 // Keep requests in arrival order even when workspace resolution or disk I/O yields.
 const queues=new Map()
 async function enqueue(sid,work){
  const task=(queues.get(sid)??Promise.resolve()).then(work,work)
  queues.set(sid,task)
  try{return await task}finally{if(queues.get(sid)===task)queues.delete(sid)}
 }
 const pending=new Map(), views=new Map(), turns=new WeakMap(), rounds=new Map()
 // Keep only the latest terminal receipt per session. A late ack is harmless,
 // but must never advance the snapshot or block a new round.
 const receipts=new Map()
 function finishRound(sid,round,stopped=false){
  round.active=false
  if(stopped)round.stopped=true
  const job=pending.get(sid)
  if(job?.round!==round)return
  if(job.token)receipts.set(sid,{id:job.id,token:job.token})
  job.finish(round.stopped?{code:'TURN_STOPPED',error:'本轮绘画已停止'}:{code:'TURN_ENDED',error:'本轮绘画已结束'})
 }
 function roundFor(sessionOrId,create=true){
  const sid=typeof sessionOrId==='string'?sessionOrId:sessionOrId?.id
  if(!sid)return
  let round=rounds.get(sid)
  if(!round&&create){round={id:randomUUID(),active:true,stopped:false,snapshot:views.get(sid),agent:null};rounds.set(sid,round)}
  return round
 }
  function turnId(data){
   for(const value of [data,data?.turnId,data?.id,data?.turn,data?.turn?.id,data?.turn?.turnId])
    if(typeof value==='string'||typeof value==='number')return value
  }
  function sameTurn(left,right){return left!==undefined&&right!==undefined&&String(left)===String(right)}
 ctx.systemPrompt.context({name:'dsh-drawing-view',order:530,interpolate:false,text:({session})=>{
  const view=views.get(session?.id)
  if(!view?.visible||typeof view.target!=='string')return ''
  return 'Visible drawing context for reference. Re-read with drawing_canvas before editing: '+JSON.stringify({target:view.target,revision:view.revision})
 }})
 ctx.on('session/event',(session,event)=>{
  const type=event?.type,data=event?.data
  if(type==='turn/start'){
   const id=turnId(data)
   const previous=rounds.get(session?.id)
   if(previous&&sameTurn(id,previous.id)){previous.host=true;turns.set(session,previous);return}
   if(previous)finishRound(session.id,previous)
   const round={host:true,id:id??randomUUID(),active:true,stopped:false,snapshot:views.get(session?.id),agent:previous?.agent??null}
   rounds.set(session.id,round)
   turns.set(session,round)
  } else if(type==='turn/end') {
   const round=roundFor(session,false)
   const id=turnId(data)
   if(round&&(id===undefined||sameTurn(round.id,id)))finishRound(session.id,round)
  }
 })
 ctx.on('agent/inbox/claimed',({agent,message,turn})=>{
  if(message.source?.kind!=='user')return
  const session=agent?.session,sid=session?.id
  let round=roundFor(sid)
  // Some hosts emit inbox/claimed before session/event turn/start. Keep the
  // host-provided turn identifier when available, while repeated messages in
  // the same DSH turn continue to use the existing round.
  const hostTurn=turnId(turn)
  if(hostTurn!==undefined&&!sameTurn(round.id,hostTurn)){
   finishRound(sid,round)
   round={host:true,id:hostTurn,active:true,stopped:false,snapshot:views.get(sid),agent:null}
   rounds.set(sid,round)
  }
  // Older hosts do not include a turn identifier in inbox/claimed. A stopped
  // or ended fallback round is safe to replace here, while repeated claims
  // during an active turn still share the same round.
  if(hostTurn===undefined&&!round.host&&(round.stopped||!round.active)){
   round={id:randomUUID(),active:true,stopped:false,snapshot:views.get(sid),agent:null}
   rounds.set(sid,round)
  }
  if(!round.stopped&&!round.host)round.active=true
  round.snapshot??=views.get(sid)
  round.agent=agent
  turns.set(session,round)
 })
 ctx.on('dispose',()=>{for(const job of pending.values())job.finish({error:'绘画插件已关闭'})})
 const actions=['view','export','list','state','read','open','save','undo','redo','close','new','draw','update','remove','duplicate','reorder','replace']
 const drawingTool=defineTool({
  name:'drawing_canvas',host:'independent',
  description:'Inspect or edit the current editable vector canvas. Actions: list; state (show the current canvas); read (observe); new; open a known path from list; save; close (hide only); view (absolute zoom 0.05 to 8, relative dx/dy in screen pixels or fit:true); export (format svg or png); draw(objects); update(id,changes); remove/duplicate(id); reorder(id,to); replace(id|ids,objects); undo; redo. state/read return a PNG preview, width, height, version, paginated summaries {id,type,label,bounds}, and offset/truncated/nextOffset. For state/read, use ids or full:true for complete editable objects; never pass id to state/read; full:false forces summaries. region:[x,y,w,h] returns a local preview; labels:true numbers objects; limit is at most 500. Objects: circle{x,y,r}; rect{x,y,width,height,rx?}; line{x,y,x2,y2}; path{d}; text{x,y,text,fontSize?}. Common fields: stroke, fill, strokeWidth, optional opacity (0..1), tx, ty. Optional gradient is an object, never CSS: fill:"none", gradient:{type:"linear",x1:0,y1:0,x2:0,y2:1,stops:[{offset:0,color:"#10203f"},{offset:1,color:"#de936b"}]}; radial uses cx,cy,r. Circle centers use x/y, never SVG cx/cy. Unknown fields are rejected. Example: draw(objects:[{type:"circle",x:240,y:180,r:80,fill:"#2563eb",stroke:"none",strokeWidth:0}]).',
  parameters:{zoom:{type:'number'},dx:{type:'number'},dy:{type:'number'},fit:{type:'boolean'},format:{type:'string',enum:['svg','png']},action:{type:'string',enum:actions,required:true},path:{type:'string'},id:{type:'string'},
   ids:{type:'array',items:{type:'string'}},region:{type:'array',items:{type:'number'}},labels:{type:'boolean'},full:{type:'boolean'},offset:{type:'integer'},limit:{type:'integer'},
   objects:{type:'array',items:{type:'object',additionalProperties:true}},changes:{type:'object',additionalProperties:true},to:{type:'integer'}},
  output:{schema:{type:'object',additionalProperties:true},render:(_,value)=>{
   const {attachment,...info}=value
   const content=[{type:'text',text:JSON.stringify(info)}]
   if(attachment)content.push({type:'image',attachment})
   return content
  }},
  async execute(args,{agent,signal}){
   const session=agent?.session,sid=session?.id
   const action=args.action,round=turns.get(session)??roundFor(sid)
   function fail(code,message,stop=true){
    // A stale view is recoverable in the same DSH turn. The model must
    // re-read and continue the unfinished request instead of losing the turn.
    if(stop&&round)round.stopped=true
    return {error:{code,action,message}}
   }
   if(!sid||!round)return fail('NO_TURN','无法确认当前用户请求')
   if(round.stopped)return fail('TURN_STOPPED','本轮绘画已停止')
   if(!round.active||round!==rounds.get(sid))return fail('TURN_ENDED','本轮绘画已结束',false)
   if(pending.has(sid))return fail('BUSY','画布正在处理另一项操作',false)
   if(!actions.includes(action))return fail('INVALID_ACTION','未知绘画操作')
   const inspect=['ids','region','labels','full','offset','limit']
   const keys={view:['zoom','dx','dy','fit'],export:['format'],state:inspect,read:inspect,open:['path'],save:['path'],draw:['objects'],update:['id','changes'],remove:['id'],duplicate:['id'],reorder:['id','to'],replace:['id','ids','objects']}[action]??[]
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
   if(extra)return fail('INVALID_ARGUMENT',['state','read'].includes(action)?
    `不支持参数 ${extra}；观察图形请使用 ids:[id] 或 full:true`:'不支持参数 '+extra,!['state','read'].includes(action))
   if(action==='list'){
    try{return await listDrawings(ctx,sid,signal)}catch(e){return fail('LIST_FAILED',e.message)}
   }
   if(action==='export'&&!['svg','png'].includes(args.format))return fail('INVALID_ARGUMENT','请选择 svg 或 png')
   const turn=round.snapshot
   const current=views.get(sid)
   if(turn&&current&&turn.generation!==current.generation)return fail('WORK_CHANGED','用户已切换作品，停止本轮绘画')
   if(!turn&&!['read','state'].includes(action))return fail('NO_CANVAS','请求开始时无法确认画布，本次操作已停止')
   // Observation is intentionally detached from the old revision. This lets
   // the client re-read after a user hand edit and return a fresh snapshot.
   const jobTurn=['read','state'].includes(action)?(turn?{generation:turn.generation}:{}):turn
   const result=await new Promise(resolve=>{
    const id=randomUUID(),controller=new AbortController()
    function finish(result){
     if(pending.get(sid)?.id!==id)return
     controller.abort();clearTimeout(timer);signal?.removeEventListener('abort',abort);pending.delete(sid)
     if(result?.success&&(round.stopped||!round.active))result=round.stopped?
      {error:'本轮绘画已停止',code:'TURN_STOPPED'}:{error:'本轮绘画已结束',code:'TURN_ENDED'}
     if(!result.success)return resolve(fail(result.code??'DRAWING_FAILED',result.error??'绘画操作失败',
      !['CANVAS_CHANGED','TURN_ENDED','INVALID_OBJECT','FS_NOT_FOUND'].includes(result.code)))
     // Advance to the job result only. A later view may include a manual edit.
     const {snapshot,...output}=result
     if(!snapshot?.generation||!Number.isSafeInteger(snapshot.revision))return resolve(fail('UNKNOWN_RESULT','Unable to confirm the canvas state'))
     if(turn&&['new','open'].includes(action)&&turn.generation===snapshot.generation)return resolve(fail('UNKNOWN_RESULT','作品身份未更新'))
     if(turn&&!['new','open','save'].includes(action)&&turn.generation!==snapshot.generation)return resolve(fail('WORK_CHANGED','用户已切换作品'))
     round.snapshot=snapshot
     if(output.stopped)round.stopped=true

     resolve(output)
    }
    const abort=()=>finish({error:'请求已取消'})
    const timer=setTimeout(()=>finish({code:'TIMEOUT',error:'绘画面板未响应，执行结果无法确认'}),30000)
     pending.set(sid,{id,controller,args,turn:jobTurn,turnId:round.id,finish,round});signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort()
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
 })
 ctx.effect(()=>ctx.tools.register(drawingTool))
 installDrawingRunCode(ctx,drawingTool)
 ctx.effect(()=>ctx.webServer.register({kind:'exact',path:'/dsh-drawing',auth:'required',async handler(req,res){res.setHeader('Cache-Control','no-store');if(req.method!=='POST'||req.headers['x-dsh-drawing']!=='1'||(req.headers['sec-fetch-site']!==undefined && req.headers['sec-fetch-site']!=='same-origin')||(req.headers.origin!==undefined && !['http://','https://'].some(s=>req.headers.origin===s+req.headers.host)))return res.writeHead(403).end();const send=v=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(v));try{req.setEncoding('utf8');let body='';for await(const chunk of req){body+=chunk;if(body.length>18e6)return res.writeHead(413).end()}const data=JSON.parse(body),sid=data.sessionId;
 if(body.length>7e6&&!(data.action==='ack'&&['state','read'].includes(pending.get(sid)?.args.action)))return res.writeHead(413).end()
 if(typeof sid!=='string'||!sid)return send({error:'缺少会话'})
 if(data.action==='list')return send(await listDrawings(ctx,sid))
 // Stop is deliberately handled before the per-session queue. It must take
 // effect immediately even while a file operation or drawing acknowledgment
 // is waiting. The queued job remains available to be acknowledged as a
 // rejected result, and no host-level agent cancellation is performed.
 if(data.action==='stop'){
  const round=roundFor(sid,false)
  if(!round)return send({stopped:false})
  const requested=turnId(data)
  if(requested!==undefined&&!sameTurn(requested,round.id))return send({stopped:false,turnState:{id:round.id,active:round.active,stopped:round.stopped}})
  finishRound(sid,round,true)
  return send({stopped:true,turnState:{id:round.id,active:round.active,stopped:true}})
 }
 return await enqueue(sid,async()=>{
  if(data.action==='load')return send(await readDrawing(ctx,sid,data.path))
  if(data.action==='save'){
   const owner=pending.get(sid)
   if(data.turnId!==undefined&&(!owner?.token||owner.args.action!=='save'||!sameTurn(data.turnId,owner.turnId)||owner.round.stopped||!owner.round.active))
    return send({error:'本轮保存已失效',code:'TURN_ENDED'})
   const signal=data.turnId===undefined?undefined:owner.controller.signal
   return send(await writeDrawing(ctx,sid,data.path,data.document,data.version,signal))
  }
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
   const round=roundFor(sid,false)
   const turnState=round&&{id:round.id,active:round.active,stopped:round.stopped}
   if(job?.token)return send({})
   if(!job)return send(turnState?{turnState}:{})
   return send({id:job.id,args:job.args,turn:job.turn,turnId:job.turnId,turnState})
  }
  if(data.action==='claim'){
   if(!job||job.round.stopped||!job.round.active||job.round!==rounds.get(sid)||job.id!==data.id||typeof data.token!=='string'||!data.token.trim()||data.token.length>128)return send({claimed:false})
   job.token??=data.token
   return send({claimed:job.token===data.token})
  }
  if(data.action==='ack'){
   const receipt=receipts.get(sid)
   if(receipt&&receipt.id===data.id&&receipt.token===data.token)return send({ok:true})
   if(!job?.token||job.id!==data.id||job.token!==data.token)return send({error:'操作已结束或已过期'})
   job.finish(data.result??{error:'缺少操作结果'})
   return send({ok:true})
  }
  return send({error:'未知操作'})
 })
 }catch(e){send({error:e.message??'绘画操作失败',code:e.code})}}}))
}
