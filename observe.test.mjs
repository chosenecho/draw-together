import test from 'node:test'
import assert from 'node:assert/strict'
import {createDocument} from './model.mjs'
import {OBSERVE_BUDGET,paginate,observeDrawing} from './observe.mjs'

function attrs(source){const out={};for(const m of source.matchAll(/([\w-]+)="([^"]*)"/g))out[m[1]]=m[2];return out}
function bbox(tag,a,text){
 const n=k=>Number(a[k]??0)
 if(tag==='circle'){const r=n('r');return {x:n('cx')-r,y:n('cy')-r,width:2*r,height:2*r}}
 if(tag==='rect')return {x:n('x'),y:n('y'),width:n('width'),height:n('height')}
 if(tag==='line'){const x1=n('x1'),y1=n('y1'),x2=n('x2'),y2=n('y2');return {x:Math.min(x1,x2),y:Math.min(y1,y2),width:Math.abs(x2-x1),height:Math.abs(y2-y1)}}
 if(tag==='path'){const nums=(a.d.match(/-?\d+(?:\.\d+)?/g)??[]).map(Number);let x=Infinity,y=Infinity,x2=-Infinity,y2=-Infinity;for(let i=0;i+1<nums.length;i+=2){x=Math.min(x,nums[i]);x2=Math.max(x2,nums[i]);y=Math.min(y,nums[i+1]);y2=Math.max(y2,nums[i+1])}return {x,y,width:x2-x,height:y2-y}}
 const size=n('font-size');return {x:n('x'),y:n('y'),width:Math.max(1,text.length)*size*.6,height:size}
}
const canvases=[]
function mockCanvas(){
 const drawn=[]
 const canvas={width:0,height:0,drawn,getContext(){return ctx},toDataURL(){return 'data:image/png;base64,iVBORw0KGgoMOCK'}}
 const ctx={canvas,measureText:t=>({width:String(t).length*9}),beginPath(){},moveTo(){},lineTo(){},stroke(){},fillRect(){},drawImage(){},fillText:t=>drawn.push(String(t))}
 canvases.push(canvas);return canvas
}
class MockDOMParser{
 parseFromString(xml){
  const body=xml.slice(xml.indexOf('>')+1,xml.lastIndexOf('</svg>')).replace(/<defs>[\s\S]*?<\/defs>/g,''),children=[]
  for(const m of body.matchAll(/<(circle|rect|line|path|text)\b([^<>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)){
   const tag=m[1],a=attrs(m[2]),text=m[3]??''
   children.push({localName:tag,getBBox(){return bbox(tag,a,text)}})
  }
  const svg={localName:'svg',children,setAttribute(){},cloneNode(){return {localName:'svg',setAttribute(){}}}}
  return {documentElement:svg}
 }
}
const host=()=>({style:{},attachShadow(){return {append(){}}},append(){},remove(){}})
globalThis.DOMParser=MockDOMParser
globalThis.document={body:{append(){}},createElement:tag=>tag==='canvas'?mockCanvas():host()}
globalThis.Image=class{set src(value){}async decode(){}}
globalThis.XMLSerializer=class{serializeToString(){return '<svg/>'}}
URL.createObjectURL=()=> 'blob:mock';URL.revokeObjectURL=()=>{}
const byteSize=value=>new TextEncoder().encode(JSON.stringify(value)).length
const base={stroke:'#222222',fill:'#2463eb',strokeWidth:3}
const circle=(id,x=20,y=20,r=10,more={})=>({id,type:'circle',...base,x,y,r,...more})
const rect=(id,x=10,y=10,width=30,height=20,more={})=>({id,type:'rect',...base,x,y,width,height,...more})
const path=(id,d='M0 0 L20 20',more={})=>({id,type:'path',...base,d,...more})
const docOf=(...objects)=>({...createDocument(),objects})
function assertEnvelope(result,doc,expectedRegion=[0,0,doc.width,doc.height]){
 assert.equal(result.width,doc.width);assert.equal(result.height,doc.height);assert.equal(result.version,doc.version??0)
 assert.deepEqual(result.region,expectedRegion);assert.ok(result.preview.startsWith('iVBORw0KGgo'));assert.ok(Array.isArray(result.pixels))
 assert.ok(Number.isInteger(result.total));assert.ok(Number.isInteger(result.offset));assert.ok(Number.isInteger(result.nextOffset));assert.equal('document' in result,false)
 assert.equal('recentPen' in result,false);assert.equal('candidates' in result,false)
}

test('default observation returns compact summaries and current canvas metadata',async()=>{
 const doc={...docOf(circle('c1',30,40,25,{opacity:.5,tx:3}),rect('r1',100,120,80,60,{rx:7})),version:7}
 const result=await observeDrawing(doc,{})
 assertEnvelope(result,doc);assert.equal(result.truncated,false);assert.deepEqual(result.objects.map(o=>o.id),['c1','r1'])
 for(const [i,item] of result.objects.entries()){
  assert.deepEqual(Object.keys(item).sort(),['bounds','id','label','type'].sort());assert.equal(item.label,i+1);assert.equal(item.bounds.length,4)
 }
})

test('ids select complete editable objects while preserving document order',async()=>{
 const objects=[circle('a',20,20,10,{origin:'ai',editedBy:'user',groupId:'g',strokeBatch:3,order:9}),rect('b',50,60,70,80,{rx:4}),path('c','M1 2 L30 40',{tx:5})],doc=docOf(...objects)
 const result=await observeDrawing(doc,{ids:['c','a']})
 assertEnvelope(result,doc);assert.deepEqual(result.objects.map(o=>o.id),['a','c']);assert.equal(result.objects[0].r,10);assert.equal(result.objects[1].d,'M1 2 L30 40');assert.equal(result.objects[1].tx,5)
 assert.ok(result.objects.every(o=>o.label&&Array.isArray(o.bounds)))
 for(const key of ['origin','editedBy','groupId','strokeBatch','order'])assert.equal(key in result.objects[0],false,key)
 await assert.rejects(observeDrawing(doc,{ids:['missing']}),/找不到指定的图形/)
})

test('full true returns complete objects and full false forces summaries',async()=>{
 const doc=docOf(circle('a',10,20,7,{opacity:.4}),rect('b',30,40,50,60,{rx:4}),path('c'))
 const full=await observeDrawing(doc,{full:true}),summary=await observeDrawing(doc,{full:false})
 assert.equal(full.objects[0].r,7);assert.equal(full.objects[0].opacity,.4);assert.equal(full.objects[1].width,50)
 assert.deepEqual(Object.keys(summary.objects[0]).sort(),['bounds','id','label','type'].sort());assert.equal('x' in summary.objects[0],false)
})

test('pagination preserves order, budget and complete oversized objects',()=>{
 const items=Array.from({length:8},(_,i)=>({id:i,payload:'x'.repeat(700)})),budget={objects:100,bytes:byteSize(items[0])+10}
 const first=paginate(items,0,undefined,budget);assert.deepEqual(first.objects,[items[0]]);assert.equal(first.truncated,true);assert.equal(first.nextOffset,1)
 const rest=paginate(items,first.nextOffset,undefined,budget);assert.equal(rest.offset,1);assert.ok(rest.objects.length>0);assert.ok(rest.objects.length<items.length);assert.equal(rest.nextOffset,rest.offset+rest.objects.length)
 const seen=[...first.objects,...rest.objects];assert.deepEqual(seen.map(o=>o.id),Array.from({length:seen.length},(_,i)=>i))
 assert.throws(()=>paginate(items,-1),/分页参数无效/);assert.throws(()=>paginate(items,0,0),/分页参数无效/)
})

test('object-count and exact byte budgets paginate without gaps or duplicates',()=>{
 const items=Array.from({length:OBSERVE_BUDGET.objects+3},(_,i)=>({id:i}))
 let page=paginate(items),seen=[...page.objects],pages=1
 while(page.truncated){page=paginate(items,page.nextOffset);seen.push(...page.objects);pages++}
 assert.equal(pages,2);assert.deepEqual(seen.map(o=>o.id),items.map(o=>o.id))

 const large=Array.from({length:12},(_,i)=>({id:i,payload:'x'.repeat(500)+i}))
 const exact={objects:100,bytes:byteSize(large.slice(0,4))}
 const fit=paginate(large,0,undefined,exact),under=paginate(large,0,undefined,{...exact,bytes:exact.bytes-1})
 assert.equal(fit.objects.length,4);assert.equal(byteSize(fit.objects),exact.bytes)
 assert.equal(under.objects.length,3);assert.equal(under.truncated,true);assert.equal(under.nextOffset,3)
 assert.equal(paginate(large,0,10,exact).objects.length,4,'explicit limit cannot bypass the byte budget')
 assert.equal(paginate(items,0,500).objects.length,500)
 assert.deepEqual(paginate([],0),{objects:[],total:0,offset:0,truncated:false,nextOffset:0})
 for(const [offset,limit] of [[1.5],[ -1],[0,501],[0,1.5],[0,'2']])assert.throws(()=>paginate(items,offset,limit),/分页参数无效/)
})

test('ids preserve selection order, paging, summaries and region intersection',async()=>{
 const objects=[circle('a',20,20,10),rect('b',400,300,50,60),path('c'),circle('d',900,600,20)],doc=docOf(...objects)
 const first=await observeDrawing(doc,{ids:['d','b','a'],limit:2}),rest=await observeDrawing(doc,{ids:['d','b','a'],offset:2,limit:2})
 assert.deepEqual(first.objects.map(o=>o.id),['a','b']);assert.equal(first.truncated,true);assert.equal(first.nextOffset,2)
 assert.deepEqual(rest.objects.map(o=>o.id),['d']);assert.equal(rest.truncated,false)
 const summary=await observeDrawing(doc,{ids:['a'],full:false});assert.deepEqual(Object.keys(summary.objects[0]).sort(),['bounds','id','label','type'].sort())
 const region=await observeDrawing(doc,{region:[0,0,200,200],ids:['a','d'],full:true});assert.deepEqual(region.objects.map(o=>o.id),['a'])
 for(const region of [[-1,0,10,10],[0,0,0,10],[0,0,10,0],[0,0,1201,10],'bad',[0,0,10]])
  await assert.rejects(observeDrawing(doc,{region}),/观察区域超出画布或尺寸无效/)
})

test('observation byte pagination covers every complete object without duplicates',async()=>{
 const objects=Array.from({length:40},(_,i)=>path('p'+i,'M0 0 L1 1'.repeat(700))),doc=docOf(...objects),seen=[]
 let page=await observeDrawing(doc,{full:true})
 while(true){assert.ok(page.objects.length>0);assert.ok(byteSize(page.objects)<=OBSERVE_BUDGET.bytes);seen.push(...page.objects.map(o=>o.id));if(!page.truncated)break;page=await observeDrawing(doc,{full:true,offset:page.nextOffset})}
 assert.deepEqual(seen,objects.map(o=>o.id));assert.equal(new Set(seen).size,40)
})

test('full observations paginate every page with identical geometry',async()=>{
 const objects=Array.from({length:7},(_,i)=>rect('r'+i,i*10,20+i,15+i,25+i,{rx:i})),doc=docOf(...objects),seen=[]
 let page=await observeDrawing(doc,{full:true},{objects:3,bytes:1e6})
 while(true){
  assert.ok(page.objects.length<=3);assert.equal(page.nextOffset,page.offset+page.objects.length)
  seen.push(...page.objects.map(o=>o.id))
  if(!page.truncated)break
  page=await observeDrawing(doc,{full:true,offset:page.nextOffset},{objects:3,bytes:1e6})
 }
 assert.deepEqual(seen,objects.map(o=>o.id))
})

test('region filters objects and labels annotate the complete filtered set',async()=>{
 const doc=docOf(circle('left',50,50,10),circle('right',900,600,20),rect('middle',400,300,100,80)),before=canvases.length
 const result=await observeDrawing(doc,{region:[0,0,200,200],labels:true})
 assertEnvelope(result,doc,[0,0,200,200]);assert.deepEqual(result.objects.map(o=>o.id),['left'])
 const marked=await observeDrawing(doc,{labels:true,limit:1})
 assert.equal(marked.objects.length,1);assert.equal(marked.truncated,true);assert.deepEqual(canvases.slice(before).flatMap(c=>c.drawn),['1','1','2','3'])
 const brief=await observeDrawing(doc,{region:[350,250,300,250],full:false});assert.deepEqual(brief.objects.map(o=>o.id),['middle']);assert.equal('width' in brief.objects[0],false)
})

test('empty and offset-at-end observations remain valid',async()=>{
 const doc=docOf(),empty=await observeDrawing(doc,{}),end=await observeDrawing(doc,{offset:9})
 assertEnvelope(empty,doc);assert.deepEqual(empty.objects,[]);assert.equal(empty.truncated,false);assert.deepEqual(end.objects,[]);assert.equal(end.nextOffset,9)
})

test('observing never mutates the document or its objects',async()=>{
 const doc=docOf(circle('a',1,2,3),path('p')),snapshot=structuredClone(doc)
 for(const args of [{},{full:false},{full:true},{ids:['a']},{region:[0,0,500,500],labels:true},{limit:1,offset:1}])await observeDrawing(doc,args)
 assert.deepEqual(doc,snapshot)
})

test('state/read expose the compact contract and explicit full geometry without mutation',async()=>{
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}
 for(const key of ['sessionStorage','localStorage'])Object.defineProperty(globalThis,key,{value:storage,configurable:true})
 globalThis.location={pathname:'/observe-state'}
 globalThis.fetch=async(_,options)=>{const req=JSON.parse(options.body);return {ok:true,json:async()=>req.action==='save'?{version:'1'}:{}}}
 const {createDrawingModel}=await import('./state.mjs'),m=createDrawingModel('observe-state')
 const {id:ignoredCircle,...newCircle}=circle('c',40,50,30),{id:ignoredPath,...newPath}=path('p','M10 20 L80 90')
 const drawn=await m.run({turn:m.snapshot(),args:{action:'draw',objects:[newCircle,newPath]}})
 assert.equal(drawn.success,true,JSON.stringify(drawn))
 const [circleId,pathId]=drawn.changedIds
 const before={doc:m.doc,revision:m.s.revision,canUndo:m.s.canUndo},summary=await m.run({turn:m.snapshot(),args:{action:'read'}})
 assert.equal(summary.success,true);assert.equal(summary.version,before.revision);assert.equal(summary.width,1200);assert.equal(summary.height,800)
 assert.deepEqual(summary.objects.map(o=>o.id),[circleId,pathId]);assert.equal('x' in summary.objects[0],false);assert.equal('document' in summary,false)
 const detailed=await m.run({turn:m.snapshot(),args:{action:'read',ids:[pathId]}})
 assert.equal(detailed.objects.length,1);assert.equal(detailed.objects[0].d,'M10 20 L80 90');assert.equal(detailed.objects[0].id,pathId)
 const state=await m.run({turn:m.snapshot(),args:{action:'state'}})
 assert.equal(state.visible,true);assert.equal('x' in state.objects[0],false)
 assert.equal(m.doc,before.doc);assert.equal(m.s.revision,before.revision);assert.equal(m.s.canUndo,before.canUndo);assert.equal(m.s.aiWriteLock,false)
})

test('tool schema keeps the compact observation contract',async()=>{
 const {readFile}=await import('node:fs/promises'),source=await readFile(new URL('./index.mjs',import.meta.url),'utf8')
 const transformed=source.replace("import {defineTool} from '@deepseek-ai/dsh-tools'",'const defineTool=x=>x').replace(/from '([.][/][^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,import.meta.url).href))
 const {apply}=await import('data:text/javascript;base64,'+Buffer.from(transformed).toString('base64'));let tool
 apply({on(){},effect:f=>f(),tools:{register:x=>{tool=x}},systemPrompt:{section(){},context(){}},webServer:{register(){}},workspaceFiles:{scopeOf:async()=>null}})
 assert.match(tool.description,/Inspect or edit/);assert.match(tool.description,/paginated summaries/);assert.match(tool.description,/ids or full:true/);assert.match(tool.description,/full:false/)
 assert.ok(tool.parameters.ids&&tool.parameters.region&&tool.parameters.offset&&tool.parameters.limit)
})

test('D-A 旧轮次重读不能获得新作品写权，下一轮可以编辑',async()=>{
 const {createDrawingModel}=await import('./state.mjs')
 globalThis.fetch=async()=>({ok:true,json:async()=>({})})
 const m=createDrawingModel('cross',{schedule:()=>1,cancel(){}})
 const run=(args,turn={},turnId=1)=>m.run({turnId,turn,args})
 const read={action:'read'},draw={action:'draw',objects:[{type:'circle',x:10,y:10,r:5}]}
 const first=await run(read)
 assert.ok(first.success)
 assert.ok(await m.newDocument())
 assert.notEqual(first.snapshot.generation,m.s.generation)
 assert.ok((await run(draw,first.snapshot)).error)
 const reread=await run(read)
 assert.ok((await run(draw,reread.snapshot??m.snapshot())).error)
 assert.equal(m.doc.objects.length,0)
 assert.ok((await run(draw,m.snapshot(),2)).success)
})

test('首个 state 在投递间隙切换作品，无权展开新画布',async()=>{
 const {createDrawingModel}=await import('./state.mjs')
 globalThis.fetch=async()=>({ok:true,json:async()=>({})})
 const m=createDrawingModel('first',{schedule:()=>1,cancel(){}})
 const turn={generation:m.s.generation}
 await m.newDocument()
 const out=await m.run({turnId:4,turn,args:{action:'state'}})
 assert.equal(out.code,'WORK_CHANGED')
 assert.equal(m.s.visible,false)
 assert.ok((await m.run({turnId:4,turn:m.snapshot(),args:{action:'read'}})).error)
})
