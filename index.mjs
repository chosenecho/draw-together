import {createHost} from './host.mjs'
import {randomUUID} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {listDrawings} from './files.mjs'
import {installDrawingRunCode} from './code-execution.mjs'
export function apply(ctx,table,renderer){
 ctx.systemPrompt.section({name:'dsh-drawing-guidance',order:640,text:'Drawing collaboration. Discussing composition or colors must not edit the artwork. For undo/redo, move through history one step per action, never redraw. For new edits, inspect the current canvas and preserve unrelated artwork. Infer each stroke’s role from the request and image. When a user marks where to add something (line, circle, arrow), replace only those guide IDs with the requested shapes using replace(ids,objects), even if cleanup was not mentioned. Replace rough outlines when asked to turn them into artwork. For a crossed-out target, remove target and mark together via remove(ids). Keep guides until their target is complete. Preserve actual artwork (e.g. a road to plant trees along), obey explicit keep/remove instructions and protect uncertain strokes. Never delete by recency alone. Use read for background observation. state requests display; only visible:true confirms it. Never claim download without downloadStarted:true; call open only for a path from list. In Standard mode, call drawing_canvas directly for simple operations and drawing_run_code for code. In PTC mode, call drawing_canvas through run_code. If a drawing operation returns CANVAS_CHANGED, re-read the latest canvas and continue only the unfinished part of the original request. WORK_CHANGED means the user switched works: stop, never retry. Ask only when the user intent is still unclear.'})
 const turns=new WeakMap(), rounds=new Map()
 const host=createHost(ctx,table,rounds,finishRound,renderer)
 function snapshot(sid){
  const work=host.peek(sid)
  return work&&{root:work.model.s.root,...work.model.snapshot(),visible:work.visible()}
 }
 function finishRound(sid,round,stopped=false){
  if(!round.active)return
  round.active=false
  round.endedAt=Date.now()
  if(stopped)round.stopped=true
  round.program?.abort()
  round.controller?.abort()
  host.peek(sid)?.finish(round)
 }
 function roundFor(sessionOrId,create=true){
  const sid=typeof sessionOrId==='string'?sessionOrId:sessionOrId?.id
  if(!sid)return
  let round=rounds.get(sid)
  if(!round&&create){round={id:randomUUID(),active:true,stopped:false,snapshot:snapshot(sid),agent:null};rounds.set(sid,round)}
  return round
 }
  function turnId(data){
   for(const value of [data,data?.turnId,data?.id,data?.turn,data?.turn?.id,data?.turn?.turnId])
    if(typeof value==='string'||typeof value==='number')return value
  }
  function sameTurn(left,right){return left!==undefined&&right!==undefined&&String(left)===String(right)}
 ctx.systemPrompt.context({name:'dsh-drawing-view',order:530,interpolate:false,text:({session})=>{
  const view=snapshot(session?.id)
  if(!view?.visible||typeof view.target!=='string')return ''
  return 'Visible drawing context for reference. Re-read with drawing_canvas before editing: '+JSON.stringify({root:view.root,target:view.target,revision:view.revision})
 }})
 ctx.on('session/event',(session,event)=>{
  const type=event?.type,data=event?.data
  if(type==='turn/start'){
   const id=turnId(data)
   const previous=rounds.get(session?.id)
   if(previous&&sameTurn(id,previous.id)){previous.host=true;turns.set(session,previous);return}
   if(previous)finishRound(session.id,previous)
   const round={host:true,id:id??randomUUID(),active:true,stopped:false,snapshot:snapshot(session?.id),agent:previous?.agent??null}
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
   round={host:true,id:hostTurn,active:true,stopped:false,snapshot:snapshot(sid),agent:null}
   rounds.set(sid,round)
  }
  // Older hosts do not include a turn identifier in inbox/claimed. A stopped
  // or ended fallback round is safe to replace here, while repeated claims
  // during an active turn still share the same round.
  if(hostTurn===undefined&&!round.host&&(round.stopped||!round.active)){
   round={id:randomUUID(),active:true,stopped:false,snapshot:snapshot(sid),agent:null}
   rounds.set(sid,round)
  }
  if(!round.stopped&&!round.host)round.active=true
  round.snapshot??=snapshot(sid)
  round.agent=agent
  turns.set(session,round)
 })
 const actions=['view','export','list','state','read','open','save','undo','redo','close','new','draw','update','remove','duplicate','reorder','replace']
 const drawingTool=defineTool({
  name:'drawing_canvas',host:'independent',
  description:'Inspect or edit the current editable vector canvas. Actions: list; state (show the current canvas); read (observe); new(root); open(root,path) from list; save(root,path) or save() to current binding. list returns absolute roots. With multiple roots specify root for new and relative paths, or use an absolute file path. Never prefix a relative path with a root name; close (hide only); view (absolute zoom 0.05 to 8, relative dx/dy in screen pixels or fit:true); export (format svg or png); draw(objects); update(id,changes); remove(id|ids), duplicate(id); reorder(id,to); replace(id|ids,objects); undo; redo. state/read return a PNG preview, width, height, version, paginated summaries {id,type,label,bounds}, and offset/truncated/nextOffset. For state/read, use ids or full:true for complete editable objects; never pass id to state/read; full:false forces summaries. region:[x,y,w,h] returns a local preview; labels:true numbers objects; limit is at most 500. Objects: circle{x,y,r}; rect{x,y,width,height,rx?}; line{x,y,x2,y2}; path{d}; text{x,y,text,fontSize?}. Common fields: stroke, fill, strokeWidth, optional opacity (0..1), tx, ty. Optional gradient is an object, never CSS: fill:"none", gradient:{type:"linear",x1:0,y1:0,x2:0,y2:1,stops:[{offset:0,color:"#10203f"},{offset:1,color:"#de936b"}]}; radial uses cx,cy,r. Circle centers use x/y, never SVG cx/cy. Unknown fields are rejected. Example: draw(objects:[{type:"circle",x:240,y:180,r:80,fill:"#2563eb",stroke:"none",strokeWidth:0}]).',
  parameters:{zoom:{type:'number'},dx:{type:'number'},dy:{type:'number'},fit:{type:'boolean'},format:{type:'string',enum:['svg','png']},action:{type:'string',enum:actions,required:true},path:{type:'string'},root:{type:'string'},id:{type:'string'},
   ids:{type:'array',items:{type:'string'}},region:{type:'array',items:{type:'number'}},labels:{type:'boolean'},full:{type:'boolean'},offset:{type:'integer'},limit:{type:'integer'},
   objects:{type:'array',items:{type:'object',additionalProperties:true}},changes:{type:'object',additionalProperties:true},to:{type:'integer'}},
  output:{schema:{type:'object',additionalProperties:true},render:(_,value)=>{
   const {attachment,...info}=value
   const content=[{type:'text',text:JSON.stringify(info)}]
   if(attachment)content.push({type:'image',attachment})
   return content
  }},
  async execute(args,{agent,signal,callId,rootCallId}){
   const session=agent?.session,sid=session?.id
   const action=args.action,round=turns.get(session)??roundFor(sid)
   function fail(code,message,stop=true){
    // A stale view is recoverable in the same DSH turn. The model must
    // re-read and continue the unfinished request instead of losing the turn.
    if(stop&&round)finishRound(sid,round,true)
    return {error:{code,action,message}}
   }
   if(!sid||!round)return fail('NO_TURN','无法确认当前用户请求')
   if(round.stopped)return fail('TURN_STOPPED','本轮绘画已停止')
   if(!round.active||round!==rounds.get(sid))return fail('TURN_ENDED','本轮绘画已结束',false)
   if(round.controller)return fail('BUSY','画布正在处理另一项操作',false)
   if(!actions.includes(action))return fail('INVALID_ACTION','未知绘画操作')
   const inspect=['ids','region','labels','full','offset','limit']
   const keys={view:['zoom','dx','dy','fit'],export:['format'],state:inspect,read:inspect,new:['root'],open:['root','path'],save:['root','path'],draw:['objects'],update:['id','changes'],remove:['id','ids'],duplicate:['id'],reorder:['id','to'],replace:['id','ids','objects']}[action]??[]
   if(args.ids!==undefined){
    if(args.id!==undefined||!Array.isArray(args.ids)||!args.ids.length||args.ids.length>500||args.ids.some(id=>typeof id!=='string'||!id.trim())||new Set(args.ids).size!==args.ids.length)return fail('INVALID_TARGET_ID','请指定 1 到 500 个不重复的图形 ID')
   }
   if(keys.includes('id')&&!(keys.includes('ids')&&args.ids!==undefined)&&(typeof args.id!=='string'||!args.id.trim()))return fail('INVALID_TARGET_ID','必须指定非空图形 ID')
   if(keys.includes('objects')&&(!Array.isArray(args.objects)||!args.objects.length))return fail('INVALID_OBJECTS','必须提供非空图形数组')
   if(action==='update'&&(!args.changes||typeof args.changes!=='object'||Array.isArray(args.changes)||!Object.keys(args.changes).length))return fail('INVALID_CHANGES','必须提供修改内容')
   if(action==='reorder'&&(!Number.isInteger(args.to)||args.to<0))return fail('INVALID_LAYER','图层位置无效')
   if((args.offset!==undefined&&(!Number.isInteger(args.offset)||args.offset<0))||(args.limit!==undefined&&(!Number.isInteger(args.limit)||args.limit<1||args.limit>500)))return fail('INVALID_PAGE','分页参数无效，offset 须为非负整数，limit 范围为 1 到 500')
   if((action==='open'||args.path!==undefined)&&(typeof args.path!=='string'||!args.path.trim()))return fail('INVALID_PATH','缺少文件路径')
   const extra=Object.keys(args).find(k=>k!=='action'&&!keys.includes(k)&&args[k]!==undefined)
   if(extra)return fail('INVALID_ARGUMENT',['state','read'].includes(action)?
    `不支持参数 ${extra}；观察图形请使用 ids:[id] 或 full:true`:'不支持参数 '+extra,!['state','read'].includes(action))
   if(action==='list'){
    try{
     const list=await listDrawings(ctx,sid,signal,(await host.get(sid)).root)
     if(list.roots.length===1)for(const work of list.works)work.root=list.roots[0]
     return list
    }catch(e){return fail('LIST_FAILED',e.message)}
   }
   if(action==='export'&&!['svg','png'].includes(args.format))return fail('INVALID_ARGUMENT','请选择 svg 或 png')
   const controller=round.controller=new AbortController()
   const abort=()=>finishRound(sid,round,true)
   signal?.addEventListener('abort',abort,{once:true})
   try{
    if(signal?.aborted)abort()
    const work=await host.get(sid)
    if(!round.active)return fail('TURN_STOPPED','绘画已停止')
    const operation=callId&& !['state','read','view','close','export'].includes(action)
     ?JSON.stringify([round.id,rootCallId,callId]):null
    if(operation&&work.completed.has(operation))return work.completed.get(operation)
    round.snapshot??=work.model.snapshot()
    const result=await work.execute(args,round,controller.signal)
    if(!round.active)return fail(round.stopped?'TURN_STOPPED':'TURN_ENDED','本轮绘画已结束',false)
    if(!result.success)return fail(result.code??'DRAWING_FAILED',result.error,
     !['CANVAS_CHANGED','INVALID_OBJECT','FS_NOT_FOUND','UNSAVED_CHANGES'].includes(result.code))
    const {snapshot:next,preview,...info}=result
    if(next.generation!==work.model.s.generation)return fail('WORK_CHANGED','用户已切换作品')
    if(['state','read'].includes(action)){
     const attachment=await ctx.attachments.saveImage({data:Buffer.from(preview,'base64'),mediaType:'image/png',name:'canvas.png'})
     if(!attachment)throw Error('画布附件不可用')
     if(!round.active)return fail('TURN_STOPPED','绘画已停止',false)
     if(next.generation!==work.model.s.generation)return fail('WORK_CHANGED','用户已切换作品')
     if(next.revision!==work.model.s.revision)return fail('CANVAS_CHANGED','画布已更新，请重新读取',false)
     info.attachment=attachment
    }
    if(operation)await work.record(operation,info)
    round.snapshot=next
    return info
   }catch(e){return fail(e.code??'DRAWING_FAILED',e.message)}
   finally{signal?.removeEventListener('abort',abort);delete round.controller}
  }
 })
 ctx.effect(()=>ctx.tools.register(drawingTool))
 installDrawingRunCode(ctx,drawingTool,{programSignal(agent){
  const round=roundFor(agent.session,false)
  if(!round)return
  if(!round.active||round.stopped)return AbortSignal.abort()
  return (round.program??=new AbortController()).signal
 }})
 return host
}
