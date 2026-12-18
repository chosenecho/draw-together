import {validateDocument,createDocument} from './model.mjs'

// A deliberately small JSON drawing language. It has no eval, host APIs, or I/O.
const MAX_OBJECTS=5000,MAX_DEPTH=6,MAX_REPEAT=500,MAX_PROGRAM_BYTES=1_000_000,MAX_EXPANDED_COST=3_000_000
export function expandProgram(program){
 if(!program||typeof program!=='object'||Array.isArray(program)||!Array.isArray(program.ops))throw Error('程序必须包含 ops 数组')
 if(new TextEncoder().encode(JSON.stringify(program)).byteLength>MAX_PROGRAM_BYTES)throw Error('绘画程序超过 1 MB')
 if(program.ops.length>MAX_OBJECTS)throw Error('绘画操作过多')
 let seed=Number.isSafeInteger(program.seed)?(program.seed>>>0):0x6d2b79f5
 const random=()=>{seed=(seed+0x6d2b79f5)|0;let t=seed;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296}
 const out=[]
 let expandedWork=0,steps=0,paths=0,letters=0,stops=0
 function limit(){throw Object.assign(Error('绘画计算量超过限制，请拆分程序'),{code:'PROGRAM_LIMIT'})}
 function value(v){
  if(typeof v==='number'){if(!Number.isFinite(v))throw Error('坐标必须是有限数字');return v}
  if(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===1&&Array.isArray(v.random)&&v.random.length===2){const [a,b]=v.random;if(![a,b].every(Number.isFinite)||b<a)throw Error('random 范围无效');return a+random()*(b-a)}
  if(typeof v==='string'||v===null||typeof v==='boolean')return v
  throw Error('不支持的绘画值')
 }
 function walk(ops,depth=0,dx=0,dy=0){
  if(++steps>20000)limit()
  if(depth>MAX_DEPTH||!Array.isArray(ops))throw Error('程序嵌套层级无效')
  for(const op of ops){
   if(out.length>=MAX_OBJECTS)throw Error('绘画对象超过 5000 个')
   if(op?.repeat!==undefined){
    const r=op.repeat
    if(!r||!Number.isInteger(r.count)||r.count<0||r.count>MAX_REPEAT||!Array.isArray(r.ops))throw Error('repeat 参数无效')
    const sx=Number(r.step?.x??0),sy=Number(r.step?.y??0)
    if(!Number.isFinite(sx)||!Number.isFinite(sy))throw Error('repeat 位移无效')
    for(let i=0;i<r.count;i++)walk(r.ops,depth+1,dx+sx*i,dy+sy*i)
    continue
   }
   if(!op||typeof op!=='object'||Array.isArray(op))throw Error('绘画操作无效')
   paths+=typeof op.d==='string'?op.d.length:0
   letters+=typeof op.text==='string'?op.text.length:0
   stops+=op.gradient?.stops?.length??0
   if(paths>2000000||letters>200000||stops>16000||Object.keys(op).length>24)limit()
   const item=Object.create(null)
   for(const [key,v] of Object.entries(op))item[key]=key==='gradient'?v:value(v)
   if(typeof item.type!=='string')throw Error('绘画对象缺少 type')
   const cost=256+(typeof item.d==='string'?item.d.length:0)+(typeof item.text==='string'?item.text.length*2:0)+(Array.isArray(item.gradient?.stops)?item.gradient.stops.length*40:0)
   expandedWork+=cost
   if(expandedWork>MAX_EXPANDED_COST)limit()
   for(const key of ['x','x2'])if(typeof item[key]==='number')item[key]+=dx
   for(const key of ['y','y2'])if(typeof item[key]==='number')item[key]+=dy
   out.push(item)
  }
 }
 walk(program.ops)
 if(!out.length)throw Error('程序没有生成绘画对象')
 const doc=createDocument();doc.objects=out.map((o,i)=>({...o,id:'program-'+i,stroke:o.stroke??'none',fill:o.fill??'#222222',strokeWidth:o.strokeWidth??1}))
 validateDocument(doc)
 Object.defineProperty(out,'expandedWork',{value:expandedWork,enumerable:false})
 return out
}
