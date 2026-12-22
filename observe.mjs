import {toSVG} from './model.mjs'

// Only retain the most recent immutable document and its last rendered view.
let cached
function measure(doc){
  const svg=new DOMParser().parseFromString(toSVG(doc),'image/svg+xml').documentElement
  if(svg.localName!=='svg')throw Error('画布 SVG 解析失败')
  const host=document.createElement('div')
  host.style.cssText='position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;contain:strict'
  host.attachShadow({mode:'closed'}).append(svg)
  document.body.append(host)
  try{
    const elements=Array.from(svg.children).filter(el=>el.localName!=='defs')
    const bounds=elements.map((el,i)=>{
      const o=doc.objects[i],b=el.getBBox(),pad=o.stroke==='none'?0:o.strokeWidth/2
      const x=b.x+(o.tx??0),y=b.y+(o.ty??0)
      const left=Math.floor(x-pad),top=Math.floor(y-pad)
      return [left,top,Math.ceil(x+b.width+pad)-left,Math.ceil(y+b.height+pad)-top]
    })
    return {doc,svg,bounds}
  }finally{host.remove()}
}

function near([x,y,w,h],[a,b,c,d],gap=0){
  return x<=a+c+gap&&a<=x+w+gap&&y<=b+d+gap&&b<=y+h+gap
}
function mark(ctx,items,[x,y,w,h]){
  const sx=ctx.canvas.width/w,sy=ctx.canvas.height/h,used=[]
  ctx.font='bold 15px sans-serif'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  for(const {bounds:[a,b,c,d],label} of items){
    const px=(a+c/2-x)*sx,py=(b+d/2-y)*sy
    const width=Math.ceil(ctx.measureText(String(label)).width)+10
    const left=Math.max(0,Math.min(ctx.canvas.width-width,Math.round(px-width/2)))
    let top=Math.max(0,Math.min(ctx.canvas.height-22,Math.round(py-11)))
    const start=top
    let step=0
    while(used.some(box=>near(box,[left,top,width,22]))){
      if(++step>Math.ceil(ctx.canvas.height/24)*2)throw Error('编号过密，请缩小观察区域或指定对象')
      top=start+(step%2?1:-1)*Math.ceil(step/2)*24
      if(top<0||top+22>ctx.canvas.height){
        top=start
        continue
      }
    }
    if(top+22>ctx.canvas.height)throw Error('编号过密，请缩小观察区域或指定对象')
    used.push([left,top,width,22])
    ctx.strokeStyle=ctx.fillStyle='#2446ab'
    ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(left+width/2,top+11);ctx.stroke()
    ctx.fillRect(left,top,width,22)
    ctx.fillStyle='#fff';ctx.fillText(label,left+width/2,top+11)
  }
}

// One page must fit both object-count and serialized-byte limits.
// Bytes are the UTF-8 size of the page's serialized objects once; explicit limit can only narrow a page.
export const OBSERVE_BUDGET=Object.freeze({objects:1000,bytes:128*1024})
const utf8=new TextEncoder()
const editableFields=['id','type','x','y','r','width','height','rx','x2','y2','d','text','fontSize','stroke','fill','strokeWidth','opacity','gradient','tx','ty']
function editableObject(object,label,bounds){
  const result={}
  for(const field of editableFields)if(Object.hasOwn(object,field))result[field]=object[field]
  result.label=label
  result.bounds=bounds
  return result
}
export function paginate(items,offset=0,limit,budget=OBSERVE_BUDGET){
 if(!Number.isInteger(offset)||offset<0||(limit!==undefined&&(!Number.isInteger(limit)||limit<1||limit>500)))throw Error('分页参数无效')
 if(!Number.isInteger(budget.objects)||budget.objects<1||!Number.isInteger(budget.bytes)||budget.bytes<1)throw Error('观察预算无效')
 const cap=Math.min(limit??budget.objects,budget.objects),objects=[]
 let bytes=2 // JSON array brackets; each additional item contributes its JSON size plus a comma.
 while(objects.length<cap&&offset+objects.length<items.length){
  const item=items[offset+objects.length],size=utf8.encode(JSON.stringify(item)).length+(objects.length?1:0)
  if(objects.length&&bytes+size>budget.bytes)break
  objects.push(item);bytes+=size
 }
 const nextOffset=offset+objects.length
 return {objects,total:items.length,offset,truncated:nextOffset<items.length,nextOffset}
}

async function render(cache,region,labels,items){
  const key=JSON.stringify([region,labels?items.map(o=>o.label):null])
  if(cache.key===key)return cache.image
  const [,,w,h]=region,scale=labels===null?1:1280/Math.max(w,h)
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale))
  const svg=cache.svg.cloneNode(true)
  svg.setAttribute('viewBox',region.join(' '))
  svg.setAttribute('width',canvas.width);svg.setAttribute('height',canvas.height)
  svg.setAttribute('preserveAspectRatio','none')
  const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}))
  try{
    const img=new Image()
    img.src=url
    await img.decode()
    // Read back every frame as PNG. Keep preview rasterization on the CPU.
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(img,0,0)
    if(labels)mark(ctx,items,region)
    const image={preview:canvas.toDataURL('image/png').split(',')[1],pixels:[canvas.width,canvas.height]}
    cache.key=key;cache.image=image
    return image
  }finally{URL.revokeObjectURL(url)}
}

export async function png(doc){
  if(doc.width*doc.height>32000000)throw Error('PNG 导出超过 3200 万像素限制')
  return render(measure(doc),[0,0,doc.width,doc.height],null,[])
}

export async function observeDrawing(doc,args,budget=OBSERVE_BUDGET){
  const {width,height}=doc,region=args.region??[0,0,width,height]
  if(!Array.isArray(region)||region.length!==4||!region.every(Number.isFinite)||
    region[0]<0||region[1]<0||region[2]<1||region[3]<1||region[0]+region[2]>width||region[1]+region[3]>height)
    throw Error('观察区域超出画布或尺寸无效')
  const ids=args.ids&&new Set(args.ids)
  if(ids&&doc.objects.filter(o=>ids.has(o.id)).length!==ids.size)throw Error('找不到指定的图形')
  if(cached?.doc!==doc)cached=measure(doc)
  const summary=args.full===false||(!ids&&args.full!==true),items=[]
  doc.objects.forEach((o,i)=>{
    const bounds=cached.bounds[i]
    if(ids&&!ids.has(o.id)||args.region&&!near(bounds,region))return
    items.push(summary?{id:o.id,type:o.type,label:i+1,bounds}:editableObject(o,i+1,bounds))
  })
  const page=paginate(items,args.offset??0,args.limit??undefined,budget)
  const image=await render(cached,region,!!args.labels,items)
  return { ...image, width, height, version:doc.version??0, region, ...page }
}
