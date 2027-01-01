import {readFile} from 'node:fs/promises'
const source=(await readFile(new URL('./index.mjs',import.meta.url),'utf8'))
 .replace("import {defineTool} from '@deepseek-ai/dsh-tools'",'const defineTool=x=>x')
 .replace(/from '([.][/][^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,import.meta.url).href))
const {apply}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))

export function fixture(t,{rows=new Map(),render,saveImage,systemPrompt={section(){},context(){}}}={}){
 const events=new Map(),files=new Map()
 let tool
 const ctx={on:(name,f)=>events.set(name,f),effect:f=>f(),systemPrompt,
  tools:{register:v=>{tool=v}},sessions:{get:id=>['A','B'].includes(id)},
  workspaceFiles:{scopeOf:async id=>ctx.sessions.get(id)?{sessionId:id,roots:[{host:{kind:'local'},rootDir:'/workspace'}]}:undefined},
  attachments:{saveImage:saveImage??(async()=>({id:'png'}))},
  fs:{resolve:p=>p,contains:()=>true,stat:async p=>files.get(p),
   writeText:async(p,text,expected)=>{if(!['createIfAbsent','replaceIfVersion'].includes(expected?.kind)||(expected.kind==='createIfAbsent'?Object.keys(expected).length!==1:Object.keys(expected).length!==2||typeof expected.version!=='string'))throw Error('FS_INVALID_ARGUMENT');const current=files.get(p);if(expected.kind==='createIfAbsent'?current:!current||current.version!==expected.version)throw Error('FS_STALE_VERSION');const item={text,type:'file',size:Buffer.byteLength(text),version:crypto.randomUUID()};files.set(p,item);return item},
   readBytes:async p=>{const item=files.get(p);if(!item)throw Object.assign(Error('missing'),{code:'FS_NOT_FOUND'});return Buffer.from(item.text)}}}
 const host=apply(ctx,{get:k=>rows.get(k),put:async(k,v)=>rows.set(k,v)},
  {render:render??(async doc=>({preview:'iVBORw0KGgo=',version:doc.version})),dispose(){}})
 t.after(()=>host.dispose())
 const agent={session:{id:'A'}}
 const event=(type,id)=>events.get('session/event')(agent.session,{type,data:{turn:id}})
 const start=id=>event('turn/start',id)
 const end=id=>event('turn/end',id)
 const run=(action,args={},signal)=>tool.execute({action,...args},{agent,signal})
 const send=(action,data={})=>host.request({action,sid:'A',clientId:'tab',id:crypto.randomUUID(),...host.peek('A')?.model.snapshot(),...data})
 const draw=()=>run('draw',{objects:[{type:'circle',x:100,y:100,r:12}]})
 start(1)
 return {host,files,agent,tool,start,end,run,send,draw,rows,events}
}
