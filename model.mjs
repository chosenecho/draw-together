import {rows,font} from './text-box.mjs'
const TYPES=new Set(['circle','rect','line','path','text'])
const LIMIT=10000
export function createDocument(){return {width:1200,height:800,objects:[],version:0}}
// SVG permits implicit repeated groups, adjacent signed coordinates and compact arc flags.
function validPath(path){
 if(typeof path!=='string'||path.length>50000||!/^[ \t\r\n]*[Mm]/.test(path))return false
 const arity={m:2,l:2,h:1,v:1,c:6,s:4,q:4,t:2,a:7,z:0}
 const number=/[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y
 let i=0
 function whitespace(){while(i<path.length&&/[ \t\r\n]/.test(path[i]))i++}
 whitespace()
 while(i<path.length){
  const command=path[i++].toLowerCase()
  if(!Object.hasOwn(arity,command))return false
  whitespace()
  if(command==='z')continue
  let first=true
  do{
   for(let j=0;j<arity[command];j++){
    if(!first&&path[i]===','){i++;whitespace()}
    first=false
    if(command==='a'&&(j===3||j===4)){
     if(path[i]!=='0'&&path[i]!=='1')return false
     i++
    }else{
     number.lastIndex=i
     const token=number.exec(path)
     if(!token||!Number.isFinite(Number(token[0])))return false
     i=number.lastIndex
    }
    whitespace()
   }
  }while(i<path.length&&!/[a-z]/i.test(path[i]))
 }
 return true
}

export function validateDocument(doc){
 if(!doc||!Number.isInteger(doc.width)||!Number.isInteger(doc.height)||doc.width<100||doc.height<100||doc.width>10000||doc.height>10000||!Array.isArray(doc.objects)||doc.objects.length>LIMIT) throw Error('画布数据无效')
 const ids=new Set()
 for(const o of doc.objects){
  if(!o||typeof o.id!=='string'||ids.has(o.id)||!TYPES.has(o.type))throw Error('对象标识或类型无效')
  if(o.transform!==undefined)throw Error('请用 tx 和 ty 表示位移')
  ids.add(o.id)
  if(!/^[\w-]{1,100}$/.test(o.id))throw Error('对象标识无效')
  if(![o.stroke,o.fill].every(v=>typeof v==='string'&&/^(none|#[a-f0-9]{3}|#[a-f0-9]{6})$/i.test(v)))throw Error('颜色无效')
  const required={circle:['x','y','r'],rect:['x','y','width','height'],line:['x','y','x2','y2'],path:[],text:['x','y']}[o.type]
  if(required.some(k=>!Number.isFinite(o[k])))throw Error('对象坐标或尺寸无效')
  if(['r','width','height','rx','fontSize'].some(k=>o[k]!==undefined&&(!Number.isFinite(o[k])||o[k]<0||o[k]>10000)))throw Error('对象尺寸无效')
  for(const k of ['x','y','width','height','r','x2','y2','tx','ty'])if(o[k]!==undefined&&(!Number.isFinite(o[k])||Math.abs(o[k])>1e6))throw Error('对象坐标无效')
  if(typeof o.stroke!=='string'||typeof o.fill!=='string'||!Number.isFinite(o.strokeWidth)||o.strokeWidth<0||o.strokeWidth>100)throw Error('对象样式无效')
  if(o.opacity!==undefined&&(!Number.isFinite(o.opacity)||o.opacity<0||o.opacity>1))throw Error('对象透明度无效')
  if(o.gradient!==undefined){
   const g=o.gradient
   if(!g||typeof g!=='object'||o.fill!=='none'||!['linear','radial'].includes(g.type)||!Array.isArray(g.stops)||g.stops.length<2||g.stops.length>16)throw Error('渐变无效')
   const coords=g.type==='linear'?['x1','y1','x2','y2']:['cx','cy','r']
   if(coords.some(k=>g[k]!==undefined&&(!Number.isFinite(g[k])||g[k]<0||g[k]>1)))throw Error('渐变坐标无效')
   let prior=-1
   for(const stop of g.stops){if(!stop||!Number.isFinite(stop.offset)||stop.offset<prior||stop.offset<0||stop.offset>1||typeof stop.color!=='string'||!/^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(stop.color))throw Error('渐变色标无效');prior=stop.offset}
  }
  if(o.type==='path'&&!validPath(o.d))throw Error('自由线条无效')
  if(o.type==='text'&&(typeof o.text!=='string'||o.text.length>10000||/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]/u.test(o.text)))throw Error('文字对象无效')
  if(o.type==='text'&&o.wraps!==undefined){
   if(!Array.isArray(o.wraps)||!o.width||!o.height||!o.fontSize||o.wraps.length>o.text.length||
      o.wraps.some((n,i)=>!Number.isInteger(n)||n<1||n>=o.text.length||n<=(o.wraps[i-1]??0)||/[\udc00-\udfff]/.test(o.text[n])))throw Error('文字排版无效')
  }
 }
 return doc
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export function toSVG(doc){
 validateDocument(doc)
 const defs=doc.objects.filter(o=>o.gradient).map(o=>{const g=o.gradient,coords=g.type==='linear'?' x1="'+(g.x1??0)+'" y1="'+(g.y1??0)+'" x2="'+(g.x2??1)+'" y2="'+(g.y2??0)+'"':' cx="'+(g.cx??.5)+'" cy="'+(g.cy??.5)+'" r="'+(g.r??.5)+'"';return '<'+(g.type==='linear'?'linearGradient':'radialGradient')+' id="dsh-gradient-'+esc(o.id)+'" gradientUnits="objectBoundingBox"'+coords+'>'+g.stops.map(s=>'<stop offset="'+s.offset+'" stop-color="'+esc(s.color)+'"/>').join('')+'</'+(g.type==='linear'?'linearGradient':'radialGradient')+'>'}).join('')
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+doc.width+' '+doc.height+'" width="'+doc.width+'" height="'+doc.height+'">'+(defs?'<defs>'+defs+'</defs>':'')+doc.objects.map(o=>{const fill=o.gradient?'url(#dsh-gradient-'+esc(o.id)+')':esc(o.fill),a='transform="translate('+ (o.tx??0)+' '+(o.ty??0)+')" fill="'+fill+'" stroke="'+esc(o.stroke)+'" stroke-width="'+o.strokeWidth+'"'+(o.opacity===undefined?'':' opacity="'+o.opacity+'"')+' stroke-linecap="round" stroke-linejoin="round"';if(o.type==='circle')return '<circle id="'+esc(o.id)+'" cx="'+o.x+'" cy="'+o.y+'" r="'+o.r+'" '+a+'/>';if(o.type==='rect')return '<rect id="'+esc(o.id)+'" x="'+o.x+'" y="'+o.y+'" width="'+o.width+'" height="'+o.height+'" rx="'+(o.rx??0)+'" '+a+'/>';if(o.type==='line')return '<line id="'+esc(o.id)+'" x1="'+o.x+'" y1="'+o.y+'" x2="'+o.x2+'" y2="'+o.y2+'" '+a+'/>';if(o.type==='path')return '<path id="'+esc(o.id)+'" d="'+esc(o.d)+'" '+a+'/>';if(o.wraps){
   const spans=rows(o).map(r=>'<tspan x="'+r.x+'" y="'+r.y+'" data-hard="'+Number(r.hard)+'">'+esc(r.text)+'</tspan>').join('')
   return '<text id="'+esc(o.id)+'" x="'+o.x+'" y="'+o.y+'" data-width="'+o.width+'" data-height="'+o.height+'" font-size="'+o.fontSize+'" font-family="'+font+'" font-weight="500" xml:space="preserve" font-kerning="none" '+a+'>'+spans+'</text>'
  }
  return '<text id="'+esc(o.id)+'" x="'+o.x+'" y="'+o.y+'" font-size="'+(o.fontSize??28)+'" font-family="sans-serif" '+a+'>'+esc(o.text)+'</text>'}).join('')+'</svg>'
}

// Only accept the flat, editable SVG subset. Never drop unsupported transforms or nested content.
const numeric=/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
function number(value){
 if(!numeric.test(value.trim())||!Number.isFinite(Number(value)))throw Error('SVG 数值无效')
 return Number(value)
}
function numbers(value){return value.trim().split(/\s*,\s*|\s+/).map(number)}
function offset(value){
 if(value===undefined)return [0,0]
 const match=/^translate\s*\(([^()]*)\)$/.exec(value.trim())
 if(!match)throw Error('仅支持 translate 位移')
 const parts=numbers(match[1])
 if(parts.length>2)throw Error('SVG 位移无效')
 return [parts[0],parts[1]??0]
}
const attrs={svg:'xmlns width height viewBox',circle:'cx cy r',rect:'x y width height rx',line:'x1 y1 x2 y2',path:'d',text:'x y font-size font-family data-width data-height font-weight xml:space font-kerning'}
function parseAttrs(type,source){
 const allowed=attrs[type].split(' ')
 if(type!=='svg')allowed.push('id','transform','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','opacity')
 const out=Object.create(null),re=/\s+([\w:-]+)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/y
 let at=0
 while(at<source.length){
  re.lastIndex=at
  const m=re.exec(source)
  if(!m){if(!source.slice(at).trim())break;throw Error('SVG 属性格式错误')}
  if(!allowed.includes(m[1])||m[1] in out)throw Error('SVG 属性重复或不受支持')
  const value=m[2]??m[3]
  if((/url\s*\(|&/i.test(value))&&!(m[1]==='fill'&&/^url\(#dsh-gradient-[\w-]+\)$/.test(value)))throw Error('SVG 属性值无效')
  out[m[1]]=value
  at=re.lastIndex
 }
 return out
}
function decodeText(value){
 const entities={lt:'<',gt:'>',amp:'&',quot:'"',apos:"'"}
 if(/&(?!lt;|gt;|amp;|quot;|apos;)/.test(value))throw Error('SVG 文字实体无效')
 return value.replace(/&(lt|gt|amp|quot|apos);/g,(_,key)=>entities[key])
}
export function fromSVG(xml){
 if(typeof xml!=='string'||xml.length>5*1024*1024)throw Error('SVG 不受支持或过大')
 const root=/^\s*<svg\b([^<>]*)>([\s\S]*)<\/svg\s*>\s*$/.exec(xml)
 if(!root)throw Error('不是支持的 SVG 文件')
 const a=parseAttrs('svg',root[1]),doc=createDocument()
 if(a.xmlns!==undefined&&a.xmlns!=='http://www.w3.org/2000/svg')throw Error('SVG 命名空间无效')
 const vb=a.viewBox===undefined?null:numbers(a.viewBox)
 doc.width=a.width===undefined?vb?.[2]??doc.width:number(a.width)
 doc.height=a.height===undefined?vb?.[3]??doc.height:number(a.height)
 if(vb&&(vb.length!==4||vb[0]!==0||vb[1]!==0||vb[2]!==doc.width||vb[3]!==doc.height))throw Error('不支持此 SVG 视口')
 let body=root[2];const gradients=new Map(),defs=/^\s*<defs>([\s\S]*?)<\/defs>/.exec(body)
 if(defs){let cursor=0,match;const re=/<(linearGradient|radialGradient)\b([^<>]*)>([\s\S]*?)<\/\1>/g
  while((match=re.exec(defs[1]))){if(defs[1].slice(cursor,match.index).trim())throw Error('SVG 渐变定义无效');cursor=match.index+match[0].length
   const type=match[1]==='linearGradient'?'linear':'radial',a=Object.create(null),ar=/\s+([\w-]+)="([^"<>]*)"/g;let am
   while((am=ar.exec(match[2]))){if(am[1] in a)throw Error('SVG 渐变属性重复');a[am[1]]=am[2]}
   const id=/^dsh-gradient-([\w-]{1,100})$/.exec(a.id??'');if(!id||a.gradientUnits!=='objectBoundingBox')throw Error('SVG 渐变标识无效')
   const g={type},coords=type==='linear'?['x1','y1','x2','y2']:['cx','cy','r'];for(const k of coords)if(a[k]!==undefined)g[k]=number(a[k])
   const stops=[],sr=/<stop\s+offset="([^"]+)"\s+stop-color="(#[a-fA-F0-9]{3}(?:[a-fA-F0-9]{3})?)"\s*\/>/g;let sm,stopCursor=0
   while((sm=sr.exec(match[3]))){if(match[3].slice(stopCursor,sm.index).trim())throw Error('SVG 渐变色标无效');stopCursor=sr.lastIndex;stops.push({offset:number(sm[1]),color:sm[2]})}
   if(match[3].slice(stopCursor).trim()||gradients.has(id[1]))throw Error('SVG 渐变内容无效');g.stops=stops;gradients.set(id[1],g)
  }
  if(defs[1].slice(cursor).trim())throw Error('SVG 渐变定义无效');body=body.slice(defs[0].length)
 }
 const tag=/\s*<(circle|rect|line|path|text)\b([^<>]*?)(?:\/>|>((?:<tspan [^<>]*>[^<]*<\/tspan>)*|[^<]*)<\/\1\s*>)/y
 let at=0
 while(at<body.length){
  tag.lastIndex=at
  const m=tag.exec(body)
  if(!m){if(!body.slice(at).trim())break;throw Error('SVG 包含不受支持的内容')}
  at=tag.lastIndex
  const type=m[1],v=parseAttrs(type,m[2]),n=(key,fallback='0')=>number(v[key]??fallback)
  if(type!=='text'&&m[3]?.trim())throw Error('图形内容无效')
  const [tx,ty]=offset(v.transform)
  const o={type,tx,ty,id:v.id??'import-'+(doc.objects.length+1),stroke:v.stroke??'#222222',fill:v.fill??(type==='text'?'#222222':'none'),strokeWidth:n('stroke-width','3')}
  if(v.fill?.startsWith('url(#dsh-gradient-')){const key=v.fill.slice(5,-1).replace(/^dsh-gradient-/,'');if(!gradients.has(key))throw Error('SVG 渐变引用无效');o.fill='none';o.gradient=gradients.get(key)}
  if(v.opacity!==undefined)o.opacity=n('opacity')
  if(type==='circle')Object.assign(o,{x:n('cx'),y:n('cy'),r:n('r')})
  if(type==='rect')Object.assign(o,{x:n('x'),y:n('y'),width:n('width'),height:n('height'),rx:n('rx')})
  if(type==='line')Object.assign(o,{x:n('x1'),y:n('y1'),x2:n('x2'),y2:n('y2')})
  if(type==='path')o.d=v.d
  if(type==='text'){
   Object.assign(o,{x:n('x'),y:n('y'),text:'',fontSize:n('font-size','28')})
   const value=m[3]??''
   if('data-width' in v||'data-height' in v){
    Object.assign(o,{width:n('data-width'),height:n('data-height'),wraps:[]})
    const span=/<tspan x="([^"]+)" y="([^"]+)" data-hard="([01])">([^<]*)<\/tspan>/y
    let cursor=0,i=0
    do{
     span.lastIndex=cursor
     const part=span.exec(value)
     if(!part||number(part[1])!==o.x||number(part[2])!==o.y+i*o.fontSize*1.3||(!i&&part[3]==='1'))throw Error('SVG 文字行无效')
     if(part[3]==='1')o.text+='\n'
     else if(i)o.wraps.push(o.text.length)
     o.text+=decodeText(part[4])
     cursor=span.lastIndex;i++
     if(i>10001||o.text.length>10000)throw Error('文字对象无效')
    }while(cursor<value.length)
   }else{
    if(value.includes('<'))throw Error('SVG 文字行无效')
    o.text=decodeText(value)
   }
  }
  doc.objects.push(o)
  if(doc.objects.length>LIMIT)throw Error('对象过多')
 }
 return validateDocument(doc)
}
