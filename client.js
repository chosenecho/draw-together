import {replica} from './replica.mjs'
import {remote} from './wire.mjs'
import {createDrawingUI} from './ui.mjs'

window.__ModuleLoader__.load({id:'dsh-drawing',factory(require){
const {createElement:h,useEffect,useSyncExternalStore}=require('react'),models=new Map()
let resolveRemote
const ready=new Promise(resolve=>resolveRemote=resolve)
return {inject:['remote','slots','sidebarRightTabs','sidebarRight'],apply(ctx){
if(ctx.remote)ctx.effect(()=>{
 let disposed=false
 const mount=Promise.resolve(ctx.remote.$mount(remote)).then(unmount=>{
  if(!disposed)ctx.inject(['remote.drawingWorks'],inner=>{resolveRemote(inner)})
  return unmount
 })
 return async()=>{disposed=true;await (await mount)?.()}
})
function model(sid){
 if(!models.has(sid))models.set(sid,replica(sid,ready,show,id=>{
  for(const tab of ctx.sidebarRight.tabsIn(id).filter(t=>t.kind===kind))ctx.sidebarRight.closeIn(id,tab.id)
 },item=>{if(models.get(sid)===item)models.delete(sid)}))
 return models.get(sid)
}
const key='dsh-drawing',kind='drawing',show=sid=>ctx.sidebarRight.openTabIn(sid,kind),slot=(name,attrs,body)=>ctx.effect(()=>ctx.slots.inject(name,()=>ctx.slots.register({name,...attrs},body)));const icon=({size=22,className})=>h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round',className,'aria-hidden':true},h('path',{d:'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.4-3.4 1.5 1.5 0 0 1 1.1-2.6H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9z M7.5 10h.01 M10 6.8h.01 M14 6.8h.01 M17 10h.01'}));ctx.effect(()=>ctx.sidebarRightTabs.register({id:key,kind,title:()=> '绘画',keepMounted:true,guide:[{id:'drawing',order:42,title:()=> '绘画',description:()=> '草绘并让 AI 帮你完成画面',icon}]}));ctx.effect(()=>ctx.sidebarRight.registerCloseHandler(kind,sid=>{const m=models.get(sid);if(m)m.visibility(false,true)}));
function Entry({sessionId}){
 useEffect(()=>{return model(sessionId).connect()},[sessionId])
 return null
}
const primitives=require('@deepseek-ai/dsh-client-ui-primitives/client')
const Body=createDrawingUI(require('react'),model,show,(text,actions)=>actions?.insertText ? actions.insertText(text)!==false : !!actions?.insertQuote?.(text,{label:'当前画布',title:'当前画布',body:text}),primitives);slot('conversation.session.header.actions',{id:key},Entry);slot('conversation.hero.options',{id:key},Entry);slot('sidebar.right.pane.tab',{key},Body);slot('sidebar.right.pane.tab.title',{key},({sessionId})=>{const m=model(sessionId);useSyncExternalStore(m.sub,()=>m.s);return h('span',{title:m.s.path||'drawings/'+m.s.displayName},m.s.displayName.replace(/\.svg$/i,'')||'绘画')})
}}
}})
