import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createDocument} from './model.mjs'
import {OBSERVE_BUDGET,paginate,observeDrawing} from './observe.mjs'

// Minimal browser stand-ins: enough SVG geometry for measure() and a recording 2D context for render()/mark().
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
 canvases.push(canvas)
 return canvas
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
URL.createObjectURL=()=> 'blob:mock'
URL.revokeObjectURL=()=>{}
const byteSize=value=>new TextEncoder().encode(JSON.stringify(value)).length

const base={stroke:'#222222',fill:'#2463eb',strokeWidth:3}
const circle=(id,x=20,y=20,r=10,more={})=>({id,type:'circle',...base,x,y,r,...more})
const rect=(id,x=10,y=10,width=30,height=20,more={})=>({id,type:'rect',...base,x,y,width,height,...more})
const line=(id,x=10,y=10,x2=40,y2=30)=>({id,type:'line',...base,x,y,x2,y2})
const path=(id,d='M0 0 L20 20',more={})=>({id,type:'path',...base,d,...more})
const text=(id,x=10,y=30,text='西瓜',more={})=>({id,type:'text',...base,x,y,text,fontSize:20,...more})
const docOf=(...objects)=>({...createDocument(),objects})
function deepFreeze(value){if(value&&typeof value==='object'){Object.freeze(value);for(const key of Object.keys(value))deepFreeze(value[key])}return value}

test('default observation returns every complete editable object within budget',async()=>{
 const objects=[
  circle('c1',30,40,25,{opacity:.5,tx:3,ty:-2}),
  rect('r1',100,120,80,60,{rx:7,fill:'none',gradient:{type:'linear',x1:0,y1:0,x2:0,y2:1,stops:[{offset:0,color:'#10203f'},{offset:1,color:'#de936b'}]}}),
  line('l1',5,6,70,80),
  path('p1','M10 20 C12.5 8 21 4 34 20',{strokeWidth:5,opacity:.8}),
  text('t1',12,34,'西瓜 <&>',{fontSize:21})
 ]
 const doc=docOf(...objects),snapshot=structuredClone(doc),result=await observeDrawing(doc,{})
 assert.equal(result.truncated,false);assert.equal(result.offset,0);assert.equal(result.total,5);assert.equal(result.nextOffset,5)
 assert.equal(result.objects.length,5);assert.deepEqual(result.objects.map(o=>o.id),objects.map(o=>o.id))
 assert.equal(result.document.width,doc.width);assert.equal(result.document.height,doc.height);assert.deepEqual(result.document.objects,result.objects)
 for(const [i,item] of result.objects.entries()){
  const {label,bounds,...full}=item
  assert.equal(label,i+1);assert.ok(Array.isArray(bounds)&&bounds.length===4);assert.deepEqual(full,objects[i])
 }
 const byId=Object.fromEntries(result.objects.map(o=>[o.id,o]))
 assert.equal(byId.c1.x,30);assert.equal(byId.c1.y,40);assert.equal(byId.c1.r,25);assert.equal(byId.c1.opacity,.5);assert.equal(byId.c1.tx,3)
 assert.equal(byId.r1.width,80);assert.equal(byId.r1.height,60);assert.equal(byId.r1.rx,7);assert.equal(byId.r1.gradient.type,'linear');assert.deepEqual(byId.r1.gradient.stops,[{offset:0,color:'#10203f'},{offset:1,color:'#de936b'}])
 assert.equal(byId.l1.x2,70);assert.equal(byId.l1.y2,80)
 assert.equal(byId.p1.d,'M10 20 C12.5 8 21 4 34 20');assert.equal(byId.p1.strokeWidth,5);assert.equal(byId.p1.opacity,.8)
 assert.equal(byId.t1.text,'西瓜 <&>');assert.equal(byId.t1.fontSize,21)
 assert.ok(result.preview.startsWith('iVBORw0KGgo'));assert.deepEqual(result.pixels,[1280,Math.round(800*1280/1200)]);assert.deepEqual(result.region,[0,0,1200,800])
 assert.deepEqual(JSON.parse(JSON.stringify(result.document)).objects,JSON.parse(JSON.stringify(result.objects)))
 assert.deepEqual(doc,snapshot)
})

test('empty canvas stays a complete non-truncated observation',async()=>{
 const result=await observeDrawing(createDocument(),{})
 assert.deepEqual(result.objects,[]);assert.equal(result.truncated,false);assert.equal(result.offset,0);assert.equal(result.total,0);assert.equal(result.nextOffset,0)
 assert.ok(result.preview.startsWith('iVBORw0KGgo'))
})

test('default reads are not capped by the old 120 or 500 limits',async()=>{
 const objects=Array.from({length:600},(_,i)=>circle('c'+i,10+(i%10),10+Math.floor(i/10),3))
 const doc=docOf(...objects),result=await observeDrawing(doc,{})
 assert.equal(result.truncated,false);assert.equal(result.objects.length,600);assert.equal(result.total,600);assert.equal(result.nextOffset,600)
 assert.ok(result.objects.every((o,i)=>o.id==='c'+i&&o.x===objects[i].x&&o.r===3&&o.label===i+1))
 const limited=await observeDrawing(doc,{limit:500})
 assert.equal(limited.objects.length,500);assert.equal(limited.truncated,true);assert.equal(limited.nextOffset,500)
 const rest=await observeDrawing(doc,{offset:limited.nextOffset,limit:500})
 assert.equal(rest.objects.length,100);assert.equal(rest.truncated,false);assert.equal(rest.nextOffset,600);assert.equal(rest.objects[0].id,'c500');assert.equal(rest.objects[0].x,objects[500].x)
 const tail=await observeDrawing(doc,{offset:550})
 assert.equal(tail.objects.length,50);assert.equal(tail.objects[0].id,'c550');assert.equal(tail.truncated,false);assert.equal(tail.nextOffset,600)
})

test('object-count budget auto paginates without gaps or duplicates',()=>{
 const items=Array.from({length:OBSERVE_BUDGET.objects+300},(_,i)=>({id:'o'+i,label:i+1}))
 const seen=[],offsets=[]
 let page=paginate(items)
 while(true){
  offsets.push(page.offset)
  assert.ok(page.objects.length>0&&page.objects.length<=OBSERVE_BUDGET.objects)
  assert.equal(page.total,items.length);assert.equal(page.nextOffset,page.offset+page.objects.length);assert.equal(page.truncated,page.nextOffset<items.length)
  assert.deepEqual(JSON.parse(JSON.stringify(page)).objects,page.objects)
  seen.push(...page.objects.map(o=>o.id))
  if(!page.truncated)break
  page=paginate(items,page.nextOffset)
 }
 assert.equal(page.objects.length,300);assert.deepEqual(offsets,[0,OBSERVE_BUDGET.objects])
 assert.deepEqual(seen,items.map(o=>o.id));assert.equal(new Set(seen).size,items.length)
})

test('serialized byte budget stops at the exact limit and paginates all objects',()=>{
 const items=Array.from({length:100},(_,i)=>({id:i,payload:'x'.repeat(2000)+i}))
 const budget={objects:1000,bytes:byteSize(items.slice(0,5))}
 const exact=paginate(items,0,undefined,budget)
 assert.equal(exact.objects.length,5);assert.equal(exact.truncated,true);assert.equal(exact.nextOffset,5);assert.equal(byteSize(exact.objects),budget.bytes)
 assert.ok(byteSize(items.slice(0,6))>budget.bytes)
 const tight=paginate(items,0,undefined,{objects:1000,bytes:budget.bytes-1})
 assert.equal(tight.objects.length,4);assert.equal(tight.nextOffset,4)
 const seen=[]
 let page=paginate(items)
 while(true){
  assert.ok(page.objects.length>0&&page.objects.length<items.length)
  assert.ok(byteSize(page.objects)<=OBSERVE_BUDGET.bytes)
  assert.deepEqual(JSON.parse(JSON.stringify(page.objects)),page.objects)
  seen.push(...page.objects.map(o=>o.id))
  if(!page.truncated)break
  page=paginate(items,page.nextOffset)
 }
 assert.deepEqual(seen,items.map(o=>o.id));assert.equal(new Set(seen).size,items.length)
})

test('explicit limit narrows pages but never bypasses the byte budget',()=>{
 const items=Array.from({length:12},(_,i)=>({id:i,payload:'y'.repeat(500)}))
 const budget={objects:100,bytes:byteSize(items.slice(0,2))}
 const two=paginate(items,0,10,budget)
 assert.equal(two.objects.length,2);assert.equal(two.truncated,true);assert.equal(two.nextOffset,2)
 const one=paginate(items,0,1,budget)
 assert.equal(one.objects.length,1);assert.equal(one.truncated,true);assert.equal(one.nextOffset,1)
 const after=paginate(items,2,10,budget)
 assert.deepEqual(after.objects,items.slice(2,4));assert.equal(after.nextOffset,4);assert.equal(after.truncated,true)
 const uncapped=paginate(items,0,3)
 assert.deepEqual(uncapped.objects,items.slice(0,3));assert.equal(uncapped.truncated,true);assert.equal(uncapped.nextOffset,3)
})

test('an object larger than the byte budget is still returned whole, one page at a time',()=>{
 const items=[{id:'huge',payload:'z'.repeat(1000)},{id:'next',payload:'z'.repeat(10)}]
 const budget={objects:10,bytes:100}
 assert.deepEqual(paginate(items,0,undefined,budget),{objects:[items[0]],total:2,offset:0,truncated:true,nextOffset:1})
 assert.deepEqual(paginate(items,1,undefined,budget),{objects:[items[1]],total:2,offset:1,truncated:false,nextOffset:2})
})

test('response keeps both object copies in sync and the documented budget covers one serialization only',async()=>{
 // Contract in docs/product-design.md C2: the candidate budget is measured on the page's object
 // array serialized once; the response keeps top-level objects and document.objects in sync for
 // compatibility (about twice the object text) and the PNG preview is not part of that budget.
 const objects=Array.from({length:12},(_,i)=>path('p'+i,'M0 0 L1 1'.repeat(120),{strokeWidth:2}))
 const doc=docOf(...objects),result=await observeDrawing(doc,{})
 assert.equal(result.truncated,false);assert.equal(result.objects.length,12)
 assert.deepEqual(result.document.objects,result.objects)
 assert.equal(JSON.stringify(result.document.objects),JSON.stringify(result.objects))
 const measured=byteSize(result.objects)
 assert.ok(measured<=OBSERVE_BUDGET.bytes)
 assert.ok(byteSize(JSON.stringify(result))>measured*2,'response carries two full object copies plus preview and metadata')
 assert.ok(Buffer.from(result.preview,'base64').length>0)
 // At the exact boundary the page fits the measured object array; one byte less drops the last object.
 const exact=await observeDrawing(doc,{}, {objects:1000,bytes:measured})
 assert.equal(exact.objects.length,12);assert.equal(exact.truncated,false)
 const under=await observeDrawing(doc,{}, {objects:1000,bytes:measured-1})
 assert.equal(under.objects.length,11);assert.equal(under.truncated,true);assert.equal(under.nextOffset,11)
 assert.ok(byteSize(under.objects)<=measured-1)
 assert.ok(byteSize(JSON.stringify(under))>measured,'the whole JSON envelope is intentionally larger than the single-copy budget')
})

test('explicit limit and offset keep existing paging semantics within budget',()=>{
 const items=Array.from({length:7},(_,id)=>({id}))
 assert.deepEqual(paginate(items,0,3),{objects:items.slice(0,3),total:7,offset:0,truncated:true,nextOffset:3})
 assert.deepEqual(paginate(items,3,3),{objects:items.slice(3,6),total:7,offset:3,truncated:true,nextOffset:6})
 assert.deepEqual(paginate(items,6,3),{objects:items.slice(6),total:7,offset:6,truncated:false,nextOffset:7})
 assert.deepEqual(paginate(items,7,3),{objects:[],total:7,offset:7,truncated:false,nextOffset:7})
 assert.deepEqual(paginate(items,99,3),{objects:[],total:7,offset:99,truncated:false,nextOffset:99})
 assert.deepEqual(paginate([],0),{objects:[],total:0,offset:0,truncated:false,nextOffset:0})
 assert.equal(paginate(items,0,500).objects.length,7);assert.equal(paginate(items,0,500).truncated,false)
})

test('invalid pagination parameters are rejected explicitly',()=>{
 const items=[{id:'a'}]
 // One representative per validation branch: non-integer/negative offset, non-integer/out-of-range limit.
 for(const [offset,limit] of [[-1,undefined],[1.5,undefined],['0',undefined],[0,0],[0,501],[0,1.5],[0,'2']])assert.throws(()=>paginate(items,offset,limit),/分页参数无效/,JSON.stringify([offset,limit]))
 for(const budget of [{objects:0,bytes:100},{objects:1,bytes:0},{objects:1.5,bytes:100},{objects:1,bytes:1.5}])assert.throws(()=>paginate(items,0,undefined,budget),/观察预算无效/)
})

test('observing over budget auto paginates complete objects with valid JSON and full coverage',async()=>{
 const d='M0 0 L1 1'.repeat(700)
 const objects=Array.from({length:40},(_,i)=>path('p'+i,d,{strokeWidth:2}))
 const doc=docOf(...objects),snapshot=structuredClone(doc),seen=[];let pages=0,result=await observeDrawing(doc,{})
 while(true){
  pages++
  assert.ok(result.objects.length>0);assert.equal(result.total,40);assert.equal(result.offset,seen.length)
  assert.equal(result.nextOffset,result.offset+result.objects.length);assert.equal(result.truncated,result.nextOffset<40)
  assert.ok(byteSize(result.objects)<=OBSERVE_BUDGET.bytes)
  assert.ok(result.preview.startsWith('iVBORw0KGgo'))
  assert.doesNotThrow(()=>JSON.parse(JSON.stringify(result)))
  assert.deepEqual(JSON.parse(JSON.stringify(result.document)).objects,JSON.parse(JSON.stringify(result.objects)))
  for(const o of result.objects){assert.equal(o.d,d);assert.equal(o.type,'path');assert.equal(o.strokeWidth,2);assert.equal(o.label,Number(o.id.slice(1))+1)}
  seen.push(...result.objects.map(o=>o.id))
  if(!result.truncated)break
  result=await observeDrawing(doc,{offset:result.nextOffset})
 }
 assert.ok(pages>1);assert.deepEqual(seen,objects.map(o=>o.id));assert.equal(new Set(seen).size,40);assert.deepEqual(doc,snapshot)
})

test('count budget auto paginates observations and resumes from offset',async()=>{
 const doc=docOf(...Array.from({length:9},(_,i)=>circle('c'+i,10+i,10,2))),budget={objects:4,bytes:1e6}
 const first=await observeDrawing(doc,{},budget)
 assert.equal(first.objects.length,4);assert.equal(first.truncated,true);assert.equal(first.nextOffset,4);assert.equal(first.offset,0);assert.equal(first.total,9)
 assert.ok(first.objects.every(o=>o.r===2&&typeof o.x==='number'))
 const second=await observeDrawing(doc,{offset:first.nextOffset},budget)
 assert.equal(second.objects.length,4);assert.equal(second.objects[0].id,'c4');assert.equal(second.nextOffset,8);assert.equal(second.truncated,true)
 const last=await observeDrawing(doc,{offset:second.nextOffset},budget)
 assert.equal(last.objects.length,1);assert.equal(last.objects[0].id,'c8');assert.equal(last.truncated,false);assert.equal(last.nextOffset,9)
 const done=await observeDrawing(doc,{offset:9},budget)
 assert.deepEqual(done.objects,[]);assert.equal(done.truncated,false);assert.equal(done.nextOffset,9)
})

test('ids keep full objects in document order and paginate over only the selection',async()=>{
 const objects=[rect('a',10,10,30,30,{rx:2}),circle('b',50,50,8),path('c','M1 2 L30 40',{strokeWidth:5}),text('d',5,6,'hi',{fontSize:18})]
 const doc=docOf(...objects),picked=await observeDrawing(doc,{ids:['d','a']})
 assert.deepEqual(picked.objects.map(o=>o.id),['a','d']);assert.equal(picked.total,2);assert.equal(picked.truncated,false);assert.equal(picked.nextOffset,2)
 assert.equal(picked.objects[0].width,30);assert.equal(picked.objects[0].height,30);assert.equal(picked.objects[0].rx,2)
 assert.equal(picked.objects[1].text,'hi');assert.equal(picked.objects[1].fontSize,18);assert.deepEqual(picked.objects.map(o=>o.label),[1,4])
 const full=await observeDrawing(doc,{ids:['b'],full:false})
 assert.equal(full.objects.length,1);assert.equal(full.objects[0].r,8);assert.equal(full.objects[0].x,50)
 await assert.rejects(observeDrawing(doc,{ids:['a','missing']}),/找不到指定的图形/)
 const first=await observeDrawing(doc,{ids:['d','c','a'],limit:2})
 assert.deepEqual(first.objects.map(o=>o.id),['a','c']);assert.equal(first.truncated,true);assert.equal(first.nextOffset,2);assert.equal(first.total,3);assert.equal(first.objects[1].d,'M1 2 L30 40')
 const rest=await observeDrawing(doc,{ids:['d','c','a'],offset:2,limit:2})
 assert.deepEqual(rest.objects.map(o=>o.id),['d']);assert.equal(rest.truncated,false);assert.equal(rest.nextOffset,3)
 const budget={objects:2,bytes:1e6},paged=await observeDrawing(doc,{ids:['a','b','c','d']},budget)
 assert.deepEqual(paged.objects.map(o=>o.id),['a','b']);assert.equal(paged.truncated,true);assert.equal(paged.nextOffset,2);assert.equal(paged.total,4)
 const pagedRest=await observeDrawing(doc,{ids:['a','b','c','d'],offset:paged.nextOffset},budget)
 assert.deepEqual(pagedRest.objects.map(o=>o.id),['c','d']);assert.equal(pagedRest.truncated,false);assert.equal(pagedRest.nextOffset,4)
})

test('full=false keeps the explicit summary mode while the default returns complete objects',async()=>{
 const objects=[circle('c1',10,20,7,{opacity:.4}),rect('r1',30,40,50,60,{rx:4}),path('p1','M0 0 L8 8',{strokeWidth:2}),text('t1',3,4,'字',{fontSize:22})]
 const doc=docOf(...objects),summary=await observeDrawing(doc,{full:false})
 assert.equal(summary.truncated,false);assert.equal(summary.objects.length,4)
 for(const [i,o] of summary.objects.entries()){
  assert.equal(o.label,i+1);assert.ok(Array.isArray(o.bounds))
  for(const key of ['x','y','r','width','height','rx','d','text','fontSize','opacity','strokeWidth','gradient','tx','ty'])assert.equal(key in o,false,key)
  assert.equal(o.id,objects[i].id);assert.equal(o.type,objects[i].type);assert.equal(o.stroke,objects[i].stroke);assert.equal(o.fill,objects[i].fill);assert.equal(o.origin,'unknown')
 }
 assert.deepEqual(Object.keys(summary.objects[0]).sort(),['bounds','editedBy','fill','groupId','id','label','order','origin','stroke','strokeBatch','type'].sort())
 for(const full of [false,0,null]){const legacy=await observeDrawing(doc,{full});assert.equal('x' in legacy.objects[0],false);assert.equal(legacy.objects.length,4)}
 const explicit=await observeDrawing(doc,{full:true})
 assert.equal(explicit.objects[0].r,7);assert.equal(explicit.objects[0].opacity,.4);assert.equal(explicit.objects[1].width,50);assert.equal(explicit.objects[2].d,'M0 0 L8 8');assert.equal(explicit.objects[3].fontSize,22)
 const page=await observeDrawing(doc,{full:false,limit:2})
 assert.equal(page.objects.length,2);assert.equal(page.truncated,true);assert.equal(page.nextOffset,2);assert.equal(page.total,4)
 const rest=await observeDrawing(doc,{full:false,offset:2})
 assert.equal(rest.objects.length,2);assert.equal(rest.truncated,false);assert.equal('x' in rest.objects[0],false)
})

test('full=true pages complete objects with the same budget and offsets',async()=>{
 const objects=Array.from({length:7},(_,i)=>rect('r'+i,i*10,20+i,15+i,25+i,{rx:i}))
 const doc=docOf(...objects),budget={objects:3,bytes:1e6},seen=[]
 let page=await observeDrawing(doc,{full:true},budget)
 while(true){
  assert.ok(page.objects.length<=3);assert.equal(page.total,7);assert.equal(page.nextOffset,page.offset+page.objects.length);assert.equal(page.truncated,page.nextOffset<7)
  for(const o of page.objects){const original=objects[Number(o.id.slice(1))];assert.equal(o.width,original.width);assert.equal(o.height,original.height);assert.equal(o.rx,original.rx);assert.equal(o.x,original.x)}
  seen.push(...page.objects.map(o=>o.id))
  if(!page.truncated)break
  page=await observeDrawing(doc,{full:true,offset:page.nextOffset},budget)
 }
 assert.deepEqual(seen,objects.map(o=>o.id));assert.deepEqual(page.objects.at(-1).id,'r6')
})

test('region limits results by bounds while preserving complete data and paging',async()=>{
 const objects=[circle('left',50,50,10),circle('right',900,600,20),rect('middle',400,300,100,80,{rx:5}),line('farline',1100,700,1150,750)]
 const doc=docOf(...objects)
 const result=await observeDrawing(doc,{region:[0,0,200,200]})
 assert.deepEqual(result.objects.map(o=>o.id),['left']);assert.equal(result.total,1);assert.equal(result.truncated,false);assert.equal(result.nextOffset,1);assert.equal(result.objects[0].r,10);assert.equal(result.objects[0].label,1);assert.deepEqual(result.region,[0,0,200,200])
 const middle=await observeDrawing(doc,{region:[350,250,300,250]})
 assert.deepEqual(middle.objects.map(o=>o.id),['middle']);assert.equal(middle.objects[0].width,100);assert.equal(middle.objects[0].height,80);assert.equal(middle.objects[0].rx,5);assert.equal(middle.objects[0].label,3)
 const brief=await observeDrawing(doc,{region:[350,250,300,250],full:false})
 assert.equal('width' in brief.objects[0],false);assert.equal(brief.objects[0].id,'middle')
 const both=await observeDrawing(doc,{region:[0,0,200,200],ids:['left','right']})
 assert.deepEqual(both.objects.map(o=>o.id),['left'])
 const paged=await observeDrawing(doc,{region:[0,0,1200,800],limit:2})
 assert.deepEqual(paged.objects.map(o=>o.id),['left','right']);assert.equal(paged.truncated,true);assert.equal(paged.nextOffset,2);assert.equal(paged.total,4)
 const pagedRest=await observeDrawing(doc,{region:[0,0,1200,800],offset:2,limit:2})
 assert.deepEqual(pagedRest.objects.map(o=>o.id),['middle','farline']);assert.equal(pagedRest.objects.at(-1).x2,1150);assert.equal(pagedRest.truncated,false);assert.equal(pagedRest.nextOffset,4)
 for(const region of [[-1,0,10,10],[0,0,0,10],[0,0,10,0],[0,0,1201,10],[0,0,10,Infinity],'bad',[0,0,10]])await assert.rejects(observeDrawing(doc,{region}),/观察区域超出画布或尺寸无效/)
})

test('labels preview marking still covers the filtered object set across pages',async()=>{
 const objects=[circle('a',100,100,20),circle('b',400,300,20),circle('c',700,500,20)]
 const doc=docOf(...objects),before=canvases.length
 const result=await observeDrawing(doc,{labels:true,limit:2,region:[0,0,1200,800]})
 assert.ok(result.preview.startsWith('iVBORw0KGgo'));assert.equal(result.objects.length,2);assert.equal(result.truncated,true)
 assert.deepEqual(canvases.slice(before).flatMap(c=>c.drawn).sort(),['1','2','3'])
 const plain=await observeDrawing(doc,{labels:false})
 assert.ok(plain.preview.startsWith('iVBORw0KGgo'));assert.deepEqual(canvases.at(-1).drawn,[])
 const summary=await observeDrawing(doc,{labels:true,full:false,limit:1})
 assert.ok(summary.preview.startsWith('iVBORw0KGgo'));assert.equal(summary.objects.length,1);assert.equal('x' in summary.objects[0],false)
})

test('recent pen hints still describe the whole filtered set across pages',async()=>{
 const objects=[
  circle('a',100,100,10,{strokeBatch:3}),
  circle('b',300,300,10,{strokeBatch:3}),
  circle('c',320,320,10,{strokeBatch:4}),
  circle('d',600,500,10,{strokeBatch:3})
 ]
 const doc={...docOf(...objects),lastStroke:{batch:3,time:1}},result=await observeDrawing(doc,{limit:1})
 assert.equal(result.objects.length,1);assert.equal(result.objects[0].id,'a');assert.equal(result.objects[0].r,10);assert.equal(result.truncated,true)
 assert.deepEqual(result.recentPen,[1,2,4]);assert.ok(Array.isArray(result.candidates)&&result.candidates.length>=1)
 const summary=await observeDrawing(doc,{limit:1,full:false})
 assert.deepEqual(summary.recentPen,[1,2,4]);assert.deepEqual(summary.candidates,result.candidates)
})

test('observing never mutates the document, its objects or revision',async()=>{
 const doc=deepFreeze({...docOf(circle('a',1,2,3),path('p','M0 0 L10 10')),version:7}),snapshot=structuredClone(doc)
 for(const args of [{},{full:false},{full:true},{ids:['a']},{region:[0,0,500,500],labels:true},{limit:1,offset:1},{offset:1,full:true}])await observeDrawing(doc,args)
 assert.deepEqual(doc,snapshot);assert.equal(doc.version,7)
})

test('state/read uses full-first observation and leaves document and revision unchanged',async()=>{
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}
 for(const key of ['sessionStorage','localStorage'])Object.defineProperty(globalThis,key,{value:storage,configurable:true})
 globalThis.location={pathname:'/observe-test'}
 globalThis.fetch=async (_,options)=>{const req=JSON.parse(options.body);return {ok:true,json:async()=>req.action==='save'?{version:'1'}:{}}}
 const {createDrawingModel}=await import('./state.mjs'),m=createDrawingModel('observe')
 const drawn=await m.run({turn:m.snapshot(),args:{action:'draw',objects:[{type:'circle',x:40,y:50,r:30,stroke:'#222222',fill:'#2463eb',strokeWidth:3},{type:'path',d:'M10 20 L80 90',stroke:'#222222',fill:'none',strokeWidth:2}]}})
 assert.equal(drawn.success,true);await m.save()
 const before={doc:m.doc,revision:m.s.revision,ids:m.doc.objects.map(o=>o.id),d:m.doc.objects[1].d}
 const result=await m.run({turn:m.snapshot(),args:{action:'read'}})
 assert.equal(result.success,true);assert.equal(result.truncated,false);assert.equal(result.objects.length,2);assert.equal(result.total,2);assert.equal(result.nextOffset,2);assert.equal(result.offset,0)
 assert.equal(result.objects[0].x,40);assert.equal(result.objects[0].y,50);assert.equal(result.objects[0].r,30);assert.equal(result.objects[1].d,'M10 20 L80 90');assert.equal(result.objects[0].label,1)
 assert.equal(result.document.width,1200);assert.equal(result.document.height,800);assert.deepEqual(result.document.objects.map(o=>o.id),before.ids)
 assert.equal(m.doc,before.doc);assert.equal(m.s.revision,before.revision);assert.equal(m.doc.objects[1].d,before.d);assert.equal(m.s.aiWriteLock,false)
 const state=await m.run({turn:m.snapshot(),args:{action:'state'}})
 assert.equal(state.success,true);assert.equal(state.visible,true);assert.equal(state.truncated,false);assert.equal(state.objects.length,2);assert.equal(state.objects[0].x,40)
 assert.equal(m.doc,before.doc);assert.equal(m.s.revision,before.revision)
})

test('tool schema documents full-first observation and still rejects invalid paging args',async()=>{
 let source=await readFile(new URL('./index.mjs',import.meta.url),'utf8')
 source=source.replace("import {defineTool} from '@deepseek-ai/dsh-tools'",'const defineTool=x=>x')
 source=source.replace(/from '([.][/][^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,import.meta.url).href))
 const {apply}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
 let tool,start
 apply({on(name,fn){if(name==='agent/inbox/claimed')start=fn},effect:f=>f(),tools:{register:x=>{tool=x}},systemPrompt:{section(){},context(){}},webServer:{register(){}},workspaceFiles:{scopeOf:async()=>null}})
 assert.match(tool.description,/one call returns, within budget, all complete editable objects/);assert.match(tool.description,/truncated:false/);assert.match(tool.description,/truncated\/nextOffset/);assert.match(tool.description,/full=false=compact summary/);assert.match(tool.description,/limit=1–500/);assert.match(tool.description,/same safety budget/)
 assert.ok(tool.parameters.offset&&tool.parameters.limit)
 const agent={session:{id:'s'}},ctx={agent}
 for(const args of [{action:'read',offset:-1},{action:'read',offset:1.5},{action:'read',limit:0},{action:'read',limit:501},{action:'read',limit:2.5},{action:'read',limit:'3'},{action:'state',offset:'0'}]){
  start({agent,message:{source:{kind:'user'}}})
  const result=await tool.execute(args,ctx)
  assert.equal(result.error?.code,'INVALID_PAGE',JSON.stringify(args))
 }
})
