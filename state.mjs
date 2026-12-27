import {exportDrawing} from './ui.mjs'
import {observeDrawing} from './observe.mjs'
import {createDocument, validateDocument, toSVG, fromSVG} from './model.mjs'

const token=()=>crypto.randomUUID()

const filename=path=>path.split(/[\\/]/).pop()
const maxRecent=12, maxThumbnail=24*1024
function defaultName(language){
  const now=new Date(), pad=n=>String(n).padStart(2,'0')
  return (language.startsWith('zh')?'我的画作-':'Drawing-')+now.getFullYear()+pad(now.getMonth()+1)+pad(now.getDate())+'-'+token().slice(0,6)+'.svg'
}

// A partial preview would misrepresent the saved drawing. Omit it for large works.
function thumbnail(doc){
  if(doc.objects.length>120 || doc.objects.reduce((n,o)=>n+(o.d?.length||0)+(o.text?.length||0),0)>maxThumbnail)return ''
  const svg=toSVG(doc)
  return new TextEncoder().encode(svg).length<=maxThumbnail?svg:''
}
function recentWorks(items,main){
  const recent=[]
  for(const item of Array.isArray(items)?items:[]){
    const path=item?.path
    if(typeof path!=='string'||!path||path.length>4096||recent.some(r=>r.path===path&&r.root===(item.root??main)))continue
    let svg=''
    if(typeof item.thumbnail==='string' && item.thumbnail.length<=maxThumbnail && item.thumbnail){
      try{svg=thumbnail(fromSVG(item.thumbnail))}catch{} // Ignore corrupt previews independently of drafts.
    }
    recent.push({root:item.root??main,path,name:filename(path),thumbnail:svg})
    if(recent.length===maxRecent)break
  }
  return recent
}

// Flat SVG preserves id. Reserve a UUID pair for generated components so groups travel with the file.
const groupedId=/^dshg-([a-f0-9]{32})-[a-f0-9]{32}$/
const compactId=()=>token().replaceAll('-','')
function restoreGroups(document){
  validateDocument(document)
  return {...document,objects:document.objects.map(o=>{
    const match=groupedId.exec(o.id)
    return match?{...o,groupId:match[1]}:o
  })}
}
function makeObject({groupId:ignored,...props},groupId){
  const base={stroke:'#222222',fill:'none',strokeWidth:4,...props}
  return groupId?{...base,groupId,id:'dshg-'+groupId+'-'+compactId()}:{...base,id:token()}
}
function checkFields(values,type,creating){
  const fields={circle:['x','y','r'],rect:['x','y','width','height','rx'],line:['x','y','x2','y2'],path:['d'],text:['x','y','text','fontSize']}
  if(!Object.hasOwn(fields,type))throw Error('图形类型无效')
  const allowed=[...fields[type],'stroke','fill','strokeWidth','opacity','gradient','tx','ty']
  if(creating)allowed.push('type')
  for(const key of Object.keys(values))if(!allowed.includes(key))throw Error('不支持属性 '+key)
}
function patch(o,{id,groupId,...changes}){
  const next={...o,...changes}
  if(o.wraps&&(next.text!==o.text||next.fontSize!==o.fontSize))next.wraps=[]
  return next
}

// Timers and wall clock are injectable so tests can advance autosave explicitly.
export function createDrawingModel(sid,{
  backend, savedState,sessionRoot,language=()=>'zh',
  schedule=(fn,ms)=>setTimeout(fn,ms),
  cancel=id=>clearTimeout(id),
  clock=()=>Date.now(),
}={}){
  let doc=createDocument(), history=[doc], cursor=0, io=Promise.resolve(), timer, generation=token(), restored=false
  // A hand gesture and an AI turn are separate from an individual operation.
  // The former only delays the first AI write. The latter keeps the edit lock
  // after that write, while observations can continue in the same turn.
  let handDepth=0, operationBusy=false, handWaiters=new Set()
  let lockOwner=null
  const turns=new Map()
  const historyOwners=new WeakMap()
  let s={root:sessionRoot,path:'',generation,displayName:defaultName(language()),fileVersion:'',revision:0,visible:false,dirty:false,saveConflict:false,tool:'pen',size:6,aiWriteLock:false,
    status:'',zoom:1,color:'#2463eb',recent:[],canUndo:false,canRedo:false,aiStatus:'',aiNotice:'',changedIds:[]}
  const listeners=new Set()
  function set(values){s={...s,...values,canUndo:cursor>0,canRedo:cursor+1<history.length};listeners.forEach(f=>f())}
  function sub(f){listeners.add(f);return ()=>listeners.delete(f)}
  function recover(saved){
    const path=saved.path||''
    doc=restoreGroups(saved.document)
    generation=saved.generation
    history=saved.frames.map(frame=>({...frame,objects:frame.objects.map(i=>saved.shapes[i])}))
    cursor=saved.cursor
    history[cursor]=doc
    restored=!!saved.dirty
    set({root:saved.root===undefined?sessionRoot:saved.root,path,generation,displayName:filename(path)||saved.displayName||s.displayName,fileVersion:saved.fileVersion??'',
      dirty:restored,saveConflict:!!saved.saveConflict,revision:doc.version,recent:recentWorks(saved.recent,sessionRoot),
      recovered:restored,saveError:'',status:restored?'已恢复本地草稿，请核对后手动保存':'已恢复上次画布'})
  }
  function dump(){
    const {path,displayName,fileVersion,dirty,saveConflict,recent}=s
    const record={document:doc,root:s.root,path,displayName,fileVersion,dirty,saveConflict,recent,generation}
    const shapes=[],indices=new Map()
    const frames=history.map(frame=>({...frame,objects:frame.objects.map(o=>{
      if(!indices.has(o)){indices.set(o,shapes.length);shapes.push(o)}
      return indices.get(o)
    })}))
    Object.assign(record,{frames,shapes,cursor})
    return record
  }
  if(savedState)recover(savedState)
  function remember(path,snapshot){
    const item={root:s.root,path,name:filename(path),thumbnail:thumbnail(snapshot)}
    set({recent:[item,...s.recent.filter(r=>r.root!==s.root||r.path!==path)].slice(0,maxRecent)})
  }
  function autosave(delay=700){
    cancel(timer)
    if(s.aiWriteLock)return
    if(restored||!s.dirty||s.saveConflict)return
    timer=schedule(()=>{if(s.dirty)void save(undefined,false).catch(()=>{})},delay)
  }
  async function call(action,data={}){
    if(backend)return backend.call(action,data)
    const r=await fetch('/dsh-drawing',{method:'POST',headers:{'Content-Type':'application/json','X-DSH-Drawing':'1'},body:JSON.stringify({sessionId:sid,action,...data})})
    if(!r.ok)throw Error('绘画连接失败')
    const v=await r.json()
    if(v.error)throw Object.assign(Error(v.error),v.code?{code:v.code}:{})
    return v
  }
  function change(next){
    doc={...next,version:s.revision+1}
    set({dirty:true,revision:doc.version,status:'未保存',changedIds:[]})
    autosave()
  }
  function withoutTurn(base,ai,hand){
    const current=new Map(hand.objects.map(o=>[o.id,o]))
    const objects=[]
    for(const original of base.objects){
      const before=ai.get(original.id),after=current.get(original.id)
      if(!before||before===after)objects.push(original)
      else if(after){
        // Keep manual edits without carrying over unrelated AI changes.
        const edited={...original,editedBy:after.editedBy}
        for(const key of Object.keys(after))if(after[key]!==before[key])edited[key]=after[key]
        objects.push(edited)
      }
    }
    for(const o of hand.objects)if(!ai.has(o.id))objects.push(o)
    return {...hand,objects}
  }
  function commit(next,source='user',mergeHistory=false,turn,acquire){
    if(s.aiWriteLock&&source!=='ai')throw Error('AI 正在绘画，请等待任务结束或停止后再编辑')
    // An unchanged edit (e.g. confirming existing text) must not cut off Redo.
    if(next.width===doc.width&&next.height===doc.height&&next.objects.length===doc.objects.length&&
       next.objects.every((o,i)=>o===doc.objects[i]||JSON.stringify(o)===JSON.stringify(doc.objects[i])))return false
    const prior=new Map(doc.objects.map(o=>[o.id,o]))
    const now=clock(),last=doc.lastStroke
    const batch=source==='pen'&&last&&now>=last.time&&now-last.time<30000?last.batch:s.revision+1
    const actor=source==='ai'?'ai':'user'
    next={...next,lastStroke:source==='pen'?{batch,time:now}:undefined,objects:next.objects.map(o=>{
      const prev=prior.get(o.id)
      if(prev===o)return o
      const origin=prev?prev.origin??'unknown':actor
      const strokeBatch=prev?prev.strokeBatch:source==='pen'?batch:undefined
      return {...o,origin,strokeBatch,editedBy:actor,order:prev?prev.order:s.revision+1}
    })}
    validateDocument(next)
    acquire?.()
    history=history.slice(0,cursor+1)
    // Only merge a live snapshot. Undo followed by a new stroke can reuse
    // the previous turn's numeric position for an unrelated edit.
    if(mergeHistory&&turn){
      let index=cursor
      while(index>0&&!historyOwners.has(history[index]))index--
      if(index>0&&historyOwners.get(history[index])===turn){
        if(index<cursor){
          // Move the whole turn to its latest commit. Replay intervening
          // hand changes on the pre-turn canvas, keeping each step separate.
          const base=history[index-1]
          const ai=new Map(history[index].objects.map(o=>[o.id,o]))
          for(let i=index+1;i<=cursor;i++)history[i]=withoutTurn(base,ai,history[i])
        }
        history.splice(index,1)
      }
    }
    if(source==='ai')historyOwners.set(next,turn??null)
    history.push(next)
    if(history.length>51)history.shift()
    cursor=history.length-1
    change(next)
  }
  function undo(internal=false){if(s.aiWriteLock&&!internal)return false;if(s.canUndo)change(history[--cursor]);return true}
  function redo(internal=false){if(s.aiWriteLock&&!internal)return false;if(s.canRedo)change(history[++cursor]);return true}
  // Used by the text editor. The internal object ID is sufficient for a direct
  // edit and does not create a persistent selection state in the UI.
  function updateObject(id,changes,revision=s.revision){
    if(revision!==s.revision)throw Error('画布已变化，请重新读取')
    const index=doc.objects.findIndex(o=>o.id===id)
    if(index<0)throw Object.assign(Error('找不到目标图形'),{code:'TARGET_NOT_FOUND'})
    checkFields(changes,doc.objects[index].type,false)
    const objects=[...doc.objects]
    objects[index]=patch(objects[index],changes)
    commit({...doc,objects})
    return true
  }
  function serial(work){const next=io.then(work,work);io=next.catch(()=>{});return next}
  async function save(path,manual=true,expectedRevision,active=()=>true,keepDirectory=false,ownedTurn,copy=false,root=s.root){
    const locked=()=>s.aiWriteLock&&(!ownedTurn||lockOwner!==ownedTurn)
    if(locked())throw Error('AI 正在绘画，请等待任务结束或停止后再保存')
    path=path?.trim()||s.path||'drawings/'+s.displayName
    if(!keepDirectory&&path!==s.path&&!path.includes('/')&&!path.includes(String.fromCharCode(92)))path='drawings/'+path
    if(!path.toLowerCase().endsWith('.svg'))path+='.svg'
    if(copy&&root===s.root&&path===s.path)throw Error('另存为需选择不同于原件的路径')
    cancel(timer)
    const requestGeneration=generation, requestPath=s.path,requestRoot=s.root
    return serial(async()=>{
      if(locked()||!active()||generation!==requestGeneration||requestPath!==s.path||requestRoot!==s.root)throw Error('作品或视图已切换，保存已取消')
      if(expectedRevision!==undefined&&s.revision!==expectedRevision)throw Error('画布已变化，保存已取消')
      const snapshot=doc, version=root===s.root&&path===s.path?s.fileVersion:''
      set(copy?{busy:true}:{busy:true,status:'正在保存…'})
      try{
        const out=await call('save',{root,path,document:snapshot,version,turnId:ownedTurn?.id})
        if(copy||root!==requestRoot||ownedTurn&&requestPath&&path!==requestPath){
          generation=token()
          if(ownedTurn)ownedTurn.generation=generation
        }
        set({generation,root,path,input:path,displayName:filename(path),fileVersion:out.version,dirty:snapshot!==doc,saveConflict:false,saveError:'',
          status:snapshot===doc?'已保存到工作区':'有新修改未保存'})
        if(manual){restored=false;set({recovered:false})}
        remember(path,snapshot)
        await view().catch(()=>{})
        autosave()
        return out
      }catch(e){
        if(copy){autosave();throw e}
        if(['SAVE_CONFLICT','VERSION_CONFLICT','FILE_VERSION_CONFLICT','VERSION_MISMATCH'].includes(e?.code)||
          /版本冲突|文件版本已变化|文件已存在|version.*(?:conflict|change|mismatch)|(?:conflict|change|mismatch).*version|file.*exists/i.test(e?.message||'')){
          e.code='SAVE_CONFLICT'
          set({dirty:true,saveConflict:true,status:'保存冲突',saveError:''})
        }else set({saveError:e.message,status:(manual?'保存失败：':'自动保存失败：')+e.message})
        throw e
      }
      finally{set({busy:false})}
    })
  }
  function reset(next,path='',fileVersion='',owner,root=sessionRoot){
    cancel(timer)
    doc={...next,version:s.revision+1}
    history=[doc];cursor=0;generation=token();restored=false
    if(lockOwner)lockOwner.locked=false
    lockOwner=null
    if(owner)owner.generation=generation
    handWaiters.forEach(resolve=>resolve()); handWaiters.clear()
    set({root,path,generation,recovered:false,saveError:'',viewCommand:null,input:path,displayName:filename(path)||defaultName(language()),fileVersion,revision:doc.version,dirty:false,saveConflict:false,
      preview:null,erasePreview:null,changedIds:[],aiStatus:'',aiNotice:'',aiWriteLock:false,status:path?'已打开工作区作品':'已新建画布'})
    if(path)remember(path,doc)
  }
  async function newDocument(root=sessionRoot){
    if(s.aiWriteLock){set({status:'请先停止 AI 绘画，再新建画布'});return false}
    if(s.busy){set({status:'请等待文件操作完成后再新建'});return false}
    const before=doc
    if(s.dirty&&!await (api.confirmDiscard||globalThis.confirm)('当前修改尚未保存，确定放弃修改并新建画布吗？'))return false
    if(s.aiWriteLock||doc!==before){set({status:'作品已变化，请重新操作'});return false}
    reset(createDocument(),'','',undefined,root)
    void view().catch(()=>{})
    return true
  }
  async function confirmSwitch(message,turn,verify){
    const ask=api.confirmDiscard||globalThis.confirm
    if(!ask)return false
    if(!turn)return ask(message)
    // The normal polling loop is awaiting this job while the modal is open.
    // Recheck its claim until an answer, local stop, expiry or disconnect.
    let timer,done=false
    const interrupted=new Promise((_,reject)=>{
      turn.cancelConfirmation=()=>reject(turnError(turn)??Error('操作已取消'))
      async function check(){
        try{await verify()}catch(error){reject(error);return}
        if(!done)timer=setTimeout(check,500)
      }
      if(verify)timer=setTimeout(check,500)
    })
    try{return await Promise.race([ask(message),interrupted])}
    finally{done=true;clearTimeout(timer);delete turn.cancelConfirmation}
  }
  async function open(path,active=()=>true,internal=false,turn,verify,root=sessionRoot){
    if(s.aiWriteLock&&!internal)throw Error('AI 正在绘画，请先停止任务再打开其他作品')
    path=path?.trim()
    if(!path)throw Error('请输入工作区中的 SVG 文件路径')
    const requestGeneration=generation,before=doc,requestPath=s.path
    return serial(async()=>{
      const current=()=>active()&&(internal||!s.aiWriteLock)&&doc===before&&generation===requestGeneration&&requestPath===s.path
      if(!current())throw Error('作品已切换，请重新打开')
      if(s.dirty&&!await confirmSwitch('当前修改尚未保存，仍要打开其他作品吗？',turn,verify))return false
      if(verify)await verify()
      if(!current())throw Error('作品已变化，请重新打开')
      cancel(timer)
      set({busy:true,status:'正在打开…',preview:null})
      try{
        const v=await call('load',{root,path})
        if(verify)await verify()
        if(!current())throw Error('操作期间会话、画布或视图已更改，请重新打开')
        reset(restoreGroups(v.document),path,v.version,turn,root)
        backend?.opened?.(v.baseline)
        const opened=generation
        await view().catch(()=>{})
        return active()&&generation===opened
      }catch(e){set({status:'打开失败：'+e.message});throw e}
      finally{set({busy:false});autosave()}
    })
  }
  function visibility(visible){
    // Showing or hiding the panel only changes the view. It must not replace the document generation or stale AI work.
    if(!visible)for(const turn of turns.values()){
      if(turn.active&&turn.generation===generation)turn.hidden=true
    }
    if(s.visible!==visible){set({visible});void view().catch(()=>{})}
  }
  function beginHand(){
    handDepth++
    return true
  }
  function endHand(){
    if(handDepth>0)handDepth--
    if(!handDepth){handWaiters.forEach(resolve=>resolve());handWaiters.clear()}
    return true
  }
  function waitForHand(){
    if(!handDepth)return Promise.resolve()
    return new Promise(resolve=>handWaiters.add(resolve))
  }
  function currentTurn(id){
    if(id===undefined||id===null||id==='')return null
    let turn=turns.get(id)
    if(!turn){
      turn={id,generation,active:true,stopped:false,locked:false}
      turns.set(id,turn)
    }
    return turn
  }
  function turnError(turn){
    if(turn?.stopped)return Object.assign(Error('本轮绘画已停止'),{code:'TURN_STOPPED'})
    if(turn&&!turn.active)return Object.assign(Error('本轮绘画已结束'),{code:'TURN_ENDED'})
    if(turn&&(turn.invalidWork||turn.generation!==generation))return Object.assign(Error('作品已切换，本轮绘画已失效'),{code:'WORK_CHANGED'})
  }
  function releaseTurn(turn){
    if(!turn)return
    turn.cancelConfirmation?.()
    turn.locked=false
    if(lockOwner===turn){
      lockOwner=null
      if(s.aiWriteLock)set({aiWriteLock:false})
      autosave(0)
    }
    handWaiters.forEach(resolve=>resolve());handWaiters.clear()
  }
  function syncTurn({id,active=true,stopped=false}={}){
    if(id===undefined||id===null||id==='')return false
    const known=turns.has(id)
    const turn=currentTurn(id)
    if(turn.generation!==generation)return false
    // DSH has one active turn per session. The panel may miss an old
    // active:false between polls, so a newly seen turn ends every older
    // active turn and releases any edit lock they still held.
    if(!known&&turns.size>100)for(const [key,item] of turns)if(!item.active)turns.delete(key)
    if(!known)for(const previous of turns.values())
      if(previous!==turn&&previous.generation===generation&&previous.active){
        previous.active=false
        releaseTurn(previous)
      }
    if(!turn.active&&(!stopped||turn.stopped))return true
    if(stopped){turn.stopped=true;turn.active=false;releaseTurn(turn)}
    else if(!active){turn.active=false;releaseTurn(turn)}
    return true
  }
  function stopTurn(id,options={}){
    const turn=id===undefined||id===null||id===''?
      [...turns.values()].find(item=>item.locked&&item.generation===generation)||[...turns.values()].find(item=>item.active&&item.generation===generation):turns.get(id)
    if(!turn)return false
    turn.stopped=true;turn.active=false;releaseTurn(turn)
    // The host may implement an independent cancellation endpoint. This
    // notification is best effort and never delays the local unlock.
    if(options.notify!==false)void call('stop',{turnId:turn.id}).catch(()=>{})
    return true
  }
  const stopAI=stopTurn
  // Document identity only. View visibility is delivered separately so opening, panning or zooming never invalidates AI work.
  function snapshot(){return {generation,revision:s.revision,target:s.path||'drawings/'+s.displayName}}
  async function view(){await call('view',{path:s.path,version:s.fileVersion,...snapshot(),visible:s.visible})}
  function edit(a,mergeHistory=false,turn,acquire){
    const multi=a.action==='replace'||a.action==='remove'
    const targets=multi?(a.ids??[a.id]):[a.id]
    const ids=new Set(targets)
    let objects=[...doc.objects]
    const index=objects.findIndex(o=>ids.has(o.id)),old=objects[index]
    if((a.action==='replace'||a.action==='remove'&&a.ids!==undefined)&&(!ids.size||ids.size!==targets.length||objects.filter(o=>ids.has(o.id)).length!==ids.size))
      throw Object.assign(Error(a.action==='remove'?'删除目标缺失或重复':'替换目标缺失或重复'),{code:'INVALID_TARGET_ID'})
    if(a.action!=='draw'&&!old)throw Object.assign(Error('找不到目标图形'),{code:'TARGET_NOT_FOUND'})
    let changedIds=[a.id], object
    switch(a.action){
      case 'duplicate':
        object=makeObject(old)
        objects.push(object)
        changedIds=[object.id]
        break
      case 'draw':
      case 'replace':{
        if(!Array.isArray(a.objects)||!a.objects.length)throw Error('缺少图形')
        const group=old?(a.objects.length>1?compactId():ids.size===1?old.groupId:undefined):undefined
        const parts=a.objects.map((o,i)=>{
          try{
            checkFields(o,o?.type,true)
            const part=makeObject(o,group)
            validateDocument({...doc,objects:[part]})
            return part
          }catch(e){throw Object.assign(Error('第 '+(i+1)+' 个图形：'+e.message),{code:'INVALID_OBJECT'})}
        })
        if(old){
          // Insert at the lowest targeted layer, preserving every other layer in order.
          objects=objects.filter(o=>!ids.has(o.id))
          objects.splice(index,0,...parts)
        }
        else objects.push(...parts)
        changedIds=parts.map(o=>o.id)
        break
      }
      case 'update':checkFields(a.changes,old.type,false);objects[index]=patch(old,a.changes);break
      case 'remove':
        objects=objects.filter(o=>!ids.has(o.id))
        changedIds=[...ids]
        break
      case 'reorder':
        if(!Number.isInteger(a.to)||a.to<0||a.to>=objects.length)throw Error('图层位置无效')
        objects.splice(index,1)
        objects.splice(a.to,0,old)
        break
      default:throw Error('未知绘画操作')
    }
    if(commit({...doc,objects},'ai',mergeHistory,turn,acquire)===false)return {changedIds:[]}
    return {changedIds}
  }
  async function execute(a,ctx,active,verify,turn,acquire){
    const observing=a.action==='state'||a.action==='read'
    const turnState=turnError(turn)
    if(turnState)throw turnState
    if(!active()||(!observing&&ctx.target!==undefined&&ctx.target!==(s.path||'drawings/'+s.displayName))||
       (!observing&&ctx.path!==undefined&&ctx.path!==s.path)||(!observing&&ctx.generation!==undefined&&ctx.generation!==generation)||
       (!observing&&ctx.revision!==undefined&&ctx.revision!==s.revision))
      throw Object.assign(Error('画布或视图已变化，本次操作已停止'),{code:'CANVAS_CHANGED'})
    if(a.action==='open'){
      acquire()
      if(!await open(a.path,active,true,turn,verify,a.root))throw Error('打开已取消')
      visibility(true)
      return {root:s.root,path:s.path}
    }
    if(a.action==='new'){
      if(s.dirty){
        acquire()
        if(!await confirmSwitch('放弃未保存的修改并新建画布？',turn,verify))throw Error('新建已取消')
        if(verify)await verify()
        if(!active()||ctx.generation!==generation||ctx.revision!==s.revision)throw Error('作品已变化，新建已取消')
      }
      reset(createDocument(),'','',turn,a.root)
      void view().catch(()=>{})
      return {root:s.root,path:s.path,displayName:s.displayName}
    }
    if(a.action==='state'||a.action==='read'){
      const before=doc,viewId=generation
      const observation=await (backend?.observe??observeDrawing)(before,a)
      if(!active()||doc!==before||viewId!==generation)
        throw Object.assign(Error('观察期间画布发生变化'),{code:'CANVAS_CHANGED'})
      return {root:s.root,path:s.path,displayName:s.displayName,visible:s.visible,dirty:s.dirty,...observation}
    }
    if(a.action==='view'){
      const {zoom,dx=0,dy=0,fit=false}=a
      if(typeof fit!=='boolean'||![dx,dy].every(Number.isFinite)||
        (zoom!==undefined&&(!Number.isFinite(zoom)||zoom<.05||zoom>8||fit))||
        (!fit&&zoom===undefined&&a.dx===undefined&&a.dy===undefined))throw Error('请指定 5%–800% 的缩放比例、平移量或适应窗口')
      set({viewCommand:{zoom,dx,dy,fit}})
      visibility(true)
      return {visible:true,...(zoom===undefined?{}:{zoom}),dx,dy,fit}
    }
    if(a.action==='export'){
      const original=doc
      if(backend)return backend.export(doc,s.displayName,a.format)
      await exportDrawing(doc,s.displayName,a.format,()=>active()&&doc===original)
      return {format:a.format,downloadStarted:true}
    }
    if(a.action==='save'||a.action==='close'){
      const revision=s.revision
      if(a.action==='save'){
        await save(a.path,true,revision,active,a.exact,turn,false,a.root)
        if(!active()||s.revision!==revision||s.dirty)throw Error('画布已变化或尚未保存，请重新确认')
        return {root:s.root,path:s.path}
      }
      visibility(false)
      const closed=generation
      await view()
      if(!active()||closed!==generation||s.revision!==revision)throw Error('画布已变化，请重新确认')
      return {visible:false}
    }
    if(a.action==='undo'||a.action==='redo'){
      if(a.action==='undo'?!s.canUndo:!s.canRedo)throw Error('没有可撤销或重做的操作')
      acquire()
      const previous=doc.objects
      if(a.action==='undo')undo(true);else redo(true)
      const changedIds=doc.objects.filter((o,i)=>o!==previous[i]).map(o=>o.id)
      return {changedIds}
    }
    const result=edit(a,!!turn,turn,acquire)
    return result
  }
  async function run(job,active=()=>true,verify){
    const args=job?.args??{}, action=args.action
    const observing=action==='state'||action==='read'
    const writes=['draw','update','remove','duplicate','reorder','replace','undo','redo','open','new'].includes(action)
    const turnId=job?.turnId??job?.turn?.id
    const turn=currentTurn(turnId)
    if(turn&&job.turn?.generation!==undefined&&job.turn.generation!==generation){
      turn.invalidWork=true
      if(turn.locked)releaseTurn(turn)
      return {error:'作品已切换，本轮绘画已失效',code:'WORK_CHANGED'}
    }
    if(operationBusy)return {error:'画布正在处理另一项操作'}
    if(turn){const state=turnError(turn);if(state)return {error:state.message,code:state.code}}
    // A persistent turn lock belongs to its owner. It blocks a new writer,
    // while read/state remain available for that turn and for inspection.
    if(writes&&s.aiWriteLock&&(!turn||!turn.locked))return {error:'画布正在处理另一项操作'}
    if(s.busy&&s.status==='正在打开…')return {error:'画布正在打开作品，请稍后重试'}
    if(action==='new'&&s.dirty&&!api.confirmDiscard)return {error:'当前修改尚未保存，无法新建画布',code:'UNSAVED_CHANGES'}
    operationBusy=true
    set({aiStatus:'busy',aiWriteLock:s.aiWriteLock,aiNotice:'AI 正在处理画布操作',changedIds:[]})
    let temporaryLock=false
    try{
      if(!observing&&(!job.turn?.generation||!Number.isSafeInteger(job.turn.revision)))throw Error('缺少画布状态')
      // Only explicit switches transfer the initiating turn to the new generation.
      const runActive=()=>active()&&!turnError(turn)
      if(writes){
        // Reconfirm the host request after any hand gesture. A turn can end
        // while the panel is waiting even though the local polling request is
        // still outstanding. The final check and lock run without yielding.
        for(;;){
          await waitForHand()
          if(verify)await verify()
          const state=turnError(turn)
          if(state)throw state
          if(!active())throw Object.assign(Error('画布或视图已变化，本次操作已停止'),{code:'CANVAS_CHANGED'})
          if(!handDepth)break
        }
      }
      function acquire(){
        if(!turn?.locked){
          cancel(timer)
          if(turn){turn.locked=true;lockOwner=turn;set({aiWriteLock:true})}
          else {temporaryLock=true;set({aiWriteLock:true})}
        }
      }
      const data=await execute(args,job.turn??{},runActive,verify,turn,acquire)
      if(!backend&&action==='state'){
        // client.js dispatches openTabIn from the completed job's action.
        // A collapsed sidebar stays mounted and sends no close notification.
        // Once this turn has used the visible canvas, observe without refocusing.
        if(turn?.hidden||turn?.usedVisibleCanvas)job.args={...args,action:'read'}
        else visibility(true)
        data.visible=s.visible
      }
      if(turn&&s.visible)turn.usedVisibleCanvas=true
      const changedIds=data.changedIds??[]
      if(temporaryLock)set({aiWriteLock:false})
      set({aiStatus:'done',aiNotice:changedIds.length?'AI 已处理 '+changedIds.length+' 个对象':'AI 操作已完成',changedIds})
      if(temporaryLock)autosave()
      return {success:true,snapshot:snapshot(),...data}
    }catch(e){
      if(temporaryLock)set({aiWriteLock:false})
      if(turn?.locked)releaseTurn(turn)
      set({aiStatus:'error',aiNotice:e.message,changedIds:[]})
      if(temporaryLock)autosave()
      return {error:e.message,code:e.code}
    }finally{
      operationBusy=false
    }
  }
  async function dispose(){
    cancel(timer)
    for(const t of turns.values()){t.active=false;releaseTurn(t)}
    cancel(timer)
    await io
    cancel(timer)
    listeners.clear()
  }
  function restoreInput(candidate){
    const {document,path,displayName,fileVersion,saveConflict}=candidate
    validateDocument(document)
    const next={...document,version:s.revision+1}
    recover({document:next,root:candidate.root,path,displayName,fileVersion,saveConflict,recent:s.recent,dirty:true,
      generation:token(),frames:[{...next,objects:next.objects.map((_,i)=>i)}],shapes:next.objects,cursor:0})
  }
  const api={dump,restoreInput,dispose,get doc(){return doc},get s(){return s},set,sub,call,commit:(next,source='user')=>commit(next,source==='pen'?'pen':'user'),updateObject,editText:(id,text,revision=s.revision)=>updateObject(id,{text},revision),undo:()=>undo(),redo:()=>redo(),save,saveAs:(path,root)=>save(path,true,undefined,undefined,false,undefined,true,root),newDocument,open:(path,active,root)=>open(path,active,false,undefined,undefined,root),view,snapshot,run,visibility,beginHand,endHand,syncTurn,stopTurn,stopAI}
  return api
}
