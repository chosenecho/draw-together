import {toSVG} from './model.mjs'

// View transforms and temporary marks never enter the document or its SVG export.
export function createDrawingUI(React, model, show, insertInstruction, {Button, Input, Menu, Modal, Tooltip}) {
  const {createElement:h,useEffect,useRef,useState,useSyncExternalStore}=React
  const uid=()=>crypto.randomUUID()
  const icons={pen:'M3 15L13 5l4 4L7 19H3zM11 7l4 4',erase:'M2.5 13l8-9 7 7-8 9h-2zM6.5 8.5l7 7',shape:'M4 6h12v12H4z',text:'M3 5h14M10 5v14M7 19h6',undo:'M7 5L3 9l4 4M3 9h8a6 6 0 010 12',redo:'M13 5l4 4-4 4M17 9H9a6 6 0 000 12',pan:'M8 11.5V6.5a1 1 0 012 0v5-7a1 1 0 012 0v7-6a1 1 0 012 0v6-3a1 1 0 012 0v7l-3 5H9l-5-7a1 1 0 012-1z',file:'M4 10.5a1.5 1.5 0 110 3 1.5 1.5 0 010-3m6 0a1.5 1.5 0 110 3 1.5 1.5 0 010-3m6 0a1.5 1.5 0 110 3 1.5 1.5 0 010-3',fit:'M3 8V3h5M12 3h5v5M17 12v5h-5M8 17H3v-5'}
  const icon=name=>h('svg',{width:16,height:16,viewBox:'0 0 20 24',fill:'none',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:icons[name]||icons.shape}))
  const css='.dsh-drawing{display:flex;flex-direction:column;height:100%;min-width:0;position:relative;color:var(--dsw-alias-label-primary,currentColor);font-size:13px;line-height:1.4;--dd-focus:var(--dsw-alias-link,#2563eb);container-type:inline-size;overflow:hidden}.dsh-drawing *{box-sizing:border-box}.dsh-drawing button,.dsh-drawing input{font:inherit;color:inherit}.dsh-drawing button{height:32px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:7px;background:transparent;padding:0 8px;cursor:pointer}.dsh-drawing button:hover{background:color-mix(in srgb,currentColor 10%,transparent)}.dsh-drawing button:focus-visible,.dsh-drawing input:focus-visible{outline:2px solid var(--dsw-alias-link,#2563eb);outline-offset:2px}.dsh-drawing button[aria-pressed=true]{background:color-mix(in srgb,var(--dsw-alias-link,#2563eb) 16%,transparent)}.dd-toolbar,.dd-properties{display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid color-mix(in srgb,currentColor 16%,transparent);flex-wrap:wrap}.dd-group,.dd-file,.dd-colors,.dd-zoom{display:flex;align-items:center;gap:4px}.dd-file{margin-left:auto;gap:6px}.dd-toolbar button{width:36px;height:36px;padding:0}.dd-toolbar .dd-file>button:first-child{width:auto;height:36px;padding:0 16px}.dd-toolbar .dd-file button[aria-haspopup=menu]{width:36px;height:36px;padding:0;display:grid;place-items:center}.dd-toolbar .dd-file button[aria-haspopup=menu] svg{display:block;width:18px;height:18px}.dd-properties{min-height:40px;overflow:auto}.dd-properties input[type=color]{width:28px;height:28px;padding:2px;border:1px solid currentColor;border-radius:6px}.dd-properties input[type=range]{width:100px;accent-color:var(--dsw-alias-link,#2563eb)}.dd-swatch{width:22px!important;height:22px!important;padding:0!important;border-radius:50%!important}.dd-workspace{position:relative;flex:1;min-height:120px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:color-mix(in srgb,currentColor 5%,transparent);touch-action:none}.dd-workspace>svg{box-shadow:0 2px 8px #0002}.dd-empty{position:absolute;left:calc(50% + var(--dd-view-x,0px));top:calc(50% + var(--dd-view-y,0px));transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;gap:8px;width:max-content;max-width:min(90%,480px);text-align:center;color:var(--dsw-alias-label-secondary,#686868);font-size:14px;line-height:1.5;pointer-events:none;user-select:none}.dd-empty svg{width:18px;height:18px;flex:0 0 auto}.dd-pop button{display:flex;justify-content:flex-start;align-items:center;gap:8px;width:100%;text-align:left;border:0}.dd-pop hr{border:0;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent)}.dd-muted{opacity:.65;padding:4px 8px}.dd-recent img{object-fit:contain;background:#fff}.dd-notice{position:absolute;z-index:4;left:8px;bottom:38px;display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--dsw-alias-button-floating-fill,#fff);border:1px solid color-mix(in srgb,currentColor 25%,transparent);border-radius:8px;box-shadow:0 5px 18px #0002}.dd-notice{left:auto;right:8px}.dsh-drawing footer{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:34px;padding:4px 8px;font-size:12px;opacity:.85}.dd-status{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dd-backdrop{position:absolute;inset:0;z-index:10;display:grid;place-items:center;background:#0003}.dd-dialog{width:min(360px,calc(100% - 24px));padding:16px;border-radius:10px;background:var(--dsw-alias-button-floating-fill,#fff);box-shadow:0 16px 40px #0005}.dd-dialog h2{font-size:15px;margin:0 0 12px}.dd-dialog input{width:100%;height:34px;padding:6px 8px;border:1px solid currentColor;border-radius:6px;background:transparent}.dd-dialog-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:14px}.dd-recent span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dd-pop .dd-recent{height:46px}.dd-properties label{display:flex;align-items:center;gap:6px}.dd-zoom{flex-shrink:0}.dd-zoom button{height:27px}@container(max-width:420px){.dd-zoom button{padding:0 3px}.dd-properties{gap:4px}.dd-toolbar{gap:4px}.dd-toolbar button{width:29px;height:32px}.dd-toolbar .dd-file button[aria-haspopup=menu]{width:36px;height:36px}.dd-empty{font-size:12px;width:min(90%,360px)}}'
  const theme=`
.dsh-drawing button:not(.dd-swatch){font:inherit;border-radius:9px;cursor:pointer;color:inherit;border:0;background:transparent}
.dsh-drawing button:not(.dd-swatch):enabled:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-drawing button:disabled{cursor:default;opacity:.5}
.dsh-drawing :is(button,input):focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:-2px}
.dsh-drawing .dd-dialog input{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;padding:8px 12px;width:100%;height:40px}
.dsh-drawing :is(.dd-file>button:first-child,.dd-dialog-actions button:last-child):not(.dd-swatch){background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);padding:0 16px;min-height:36px;font-weight:500}

.dd-pop{min-width:180px;max-width:min(340px,90vw)}
.dd-pop button[aria-pressed=true],.dd-grid button[aria-pressed=true]{background:var(--dsw-alias-interactive-bg-active)}
.dd-card[role=dialog]{padding:20px;max-height:100%;overflow:auto}
.dd-card.dd-gallery-card[role=dialog]{width:min(596px,100%)}
.dd-card h2{font-size:15px;margin:0 0 12px}
.dd-card label{display:grid;gap:8px}
.dd-gallery{display:flex;flex-direction:column;gap:14px;overflow:auto}
.dd-gallery h2,.dd-gallery input{margin:0}
.dd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(150px,100%),1fr));gap:6px;overflow:auto;max-height:420px;min-height:112px}
.dd-gallery .dd-grid button{display:grid;height:auto;padding:8px;gap:5px;text-align:left;min-width:0;grid-template-columns:minmax(0,1fr)}
.dd-grid span,.dd-grid small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dd-grid small{color:var(--dsw-alias-label-secondary);font-size:11px}
.dd-thumbnail{aspect-ratio:3/2;display:grid;place-items:center;background:white;border-radius:6px;color:#666}
.dd-thumbnail img{width:100%;height:100%;object-fit:contain;min-height:0}
.dd-backdrop{background:var(--dsw-alias-bg-mask-1)}.dd-dialog label{display:block;font-weight:500}.dd-dialog input{margin-top:8px}.dd-dialog p{line-height:1.5;font-size:13px;overflow-wrap:anywhere}.dd-error{color:var(--dsw-alias-state-error-primary)}.dd-dialog input[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}.dsh-drawing{background:var(--dsw-alias-bg-base)}
.dsh-drawing button[aria-pressed=true]:not(.dd-swatch){background:var(--dsw-alias-interactive-bg-active);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2)}
.dsh-drawing .dd-toolbar .dd-group button{display:grid;place-items:center;padding:0}
.dd-toolbar,.dd-properties{border-color:var(--dsw-alias-border-l1);padding:8px}
.dd-toolbar .dd-group+.dd-group{border-left:1px solid var(--dsw-alias-border-l1);padding-left:6px}
.dd-workspace{background:var(--dsw-alias-bg-layer-1)}
.dd-empty{color:#686868;font-size:14px;line-height:1.55;text-wrap:balance}
.dd-empty svg{width:18px;height:18px}
.dd-dialog,.dd-notice{border:1px solid var(--dsw-alias-border-l1);border-radius:14px;box-shadow:var(--dsw-elevation-panel)}
.dsh-drawing footer{color:var(--dsw-alias-label-secondary);opacity:1;flex-wrap:wrap}
@container(max-width:420px){.dd-empty{font-size:12px}}
`
  function Preview({m,path}){
    const ref=useRef(null),[src,setSrc]=useState('')
    useEffect(()=>{
      let active=true
      const observer=new IntersectionObserver(([entry])=>{
        if(!entry.isIntersecting)return
        observer.disconnect()
        m.call('load',{path}).then(({document})=>{
          if(active)setSrc('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(toSVG(document)))
        }).catch(()=>{if(active)setSrc(null)})
      },{rootMargin:'80px'})
      observer.observe(ref.current)
      return ()=>{active=false;observer.disconnect()}
    },[m,path])
    return h('span',{ref,className:'dd-thumbnail'},src?h('img',{alt:'',src}):src===null?'预览不可用':'')
  }
  function Gallery({m,close,busy,open,error}){
    const [items,setItems]=useState(null),[query,setQuery]=useState(''),[selected,select]=useState('')
    const [failure,setFailure]=useState(''),[refresh,reload]=useState(0)
    useEffect(()=>{
      let active=true
      setFailure('');setItems(null);select('')
      m.call('list').then(data=>{if(active)setItems(data)}).catch(e=>{if(active)setFailure(e.message)})
      return ()=>{active=false}
    },[m,refresh])
    const matches=items?.works.filter(w=>w.path.toLowerCase().includes(query.trim().toLowerCase()))??[]
    return h(Modal,{open:true,headless:true,title:'打开作品',className:'dd-card dd-gallery-card',onClose:close},
      h('div',{className:'dd-gallery'},
        h('h2',null,'打开作品'),
        h(Input,{'data-modal-autofocus':true,type:'search','aria-label':'搜索作品',placeholder:'搜索作品',value:query,disabled:busy,onChange:e=>{setQuery(e.target.value);select('')}}),
        failure?h('div',{role:'alert',className:'dd-error'},failure,h(Button,{onClick:()=>reload(refresh+1)},'重新加载')):
        !matches.length?h('p',{role:'status',className:'dd-muted'},!items?'正在读取工作区…':query?'没有匹配的作品':'工作区暂无可编辑的作品'):
        h('div',{className:'dd-grid'},matches.map(({path,modified})=>{
          const parts=path.split('/'),name=parts.pop().slice(0,-4)
          return h(Button,{key:path,type:'button',title:path,'aria-pressed':selected===path,disabled:busy,
            onClick:()=>select(path),onDoubleClick:()=>open(path),onKeyDown:e=>{if(e.key==='Enter'){e.preventDefault();open(path)}}},
            h(Preview,{path,m}),h('span',null,name),h('small',null,parts.join('/')||'工作区',modified!=null?' · '+new Date(modified).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):''))
        })),
        items?.skipped>0&&h('small',{className:'dd-muted'},'有 '+items.skipped+' 个 SVG 无法读取或编辑'),
        error&&h('div',{className:'dd-error',role:'alert'},error),
        h('div',{className:'dd-dialog-actions'},h(Button,{onClick:close,disabled:busy},'取消'),h(Button,{variant:'primary',disabled:busy||!selected,onClick:()=>open(selected)},busy?'打开中…':'打开'))))
  }
  function Body({sessionId,inputActions}) {
    const m=model(sessionId),s=useSyncExternalStore(m.sub,()=>m.s),host=useRef(),root=useRef(),drag=useRef(),popup=useRef(),input=useRef(),returnTo=useRef()
    const [discard,setDiscard]=useState(null),[menu,setMenu]=useState(''),[dialog,setDialog]=useState(null),[view,setView]=useState({scale:null,x:0,y:0}),[colors,setColors]=useState(s.recentColors??['#2463eb','#111827','#ef4444','#f59e0b','#16a34a']),[flash,setFlash]=useState([]),[size,setSize]=useState({w:700,h:500})
    const doc=m.doc,fit=Math.max(.05,Math.min(8,(size.w-24)/doc.width,(size.h-24)/doc.height)),scale=view.scale??fit
    const err=e=>m.set({status:e.message}),run=fn=>{try{Promise.resolve(fn()).catch(err)}catch(e){err(e)}}
    useEffect(()=>{
      m.isVisible=()=>!!root.current?.getClientRects?.().length&&root.current.clientWidth>0
      m.visibility(true)
      return ()=>{delete m.isVisible;m.visibility(false)}
    },[m])
    useEffect(()=>{void m.view().catch(()=>{})},[sessionId,s.revision,s.visible,size.w>0&&size.h>0])
    useEffect(()=>{const el=host.current;if(!el)return;const ro=new ResizeObserver(()=>setSize({w:el.clientWidth,h:el.clientHeight}));ro.observe(el);return()=>ro.disconnect()},[])
    useEffect(()=>{const el=host.current;if(!el)return;const consume=e=>e.preventDefault();el.addEventListener('wheel',consume,{passive:false});return()=>el.removeEventListener('wheel',consume)},[])
    useEffect(()=>{
      setView({scale:null,x:0,y:0})
      return ()=>{finishHand(drag.current);drag.current=null}
    },[sessionId,s.generation])
    useEffect(()=>{
      const command=s.viewCommand
      if(!command)return
      const {zoom,dx,dy,fit}=command
      setView(v=>({scale:fit?null:zoom??v.scale,x:(fit?0:v.x)+dx,y:(fit?0:v.y)+dy}))
      m.set({viewCommand:null})
    },[s.viewCommand])
    useEffect(()=>{if(!s.changedIds?.length){setFlash([]);return}setFlash(s.changedIds);const t=setTimeout(()=>setFlash([]),1600);return()=>clearTimeout(t)},[s.changedIds])
    useEffect(()=>{
      if(!dialog?.title.includes('文字'))return
      if(m.beginHand?.()===false)return
      return ()=>m.endHand?.()
    },[m,dialog?.title])
    // Modal and Menu own focus, outside dismissal and keyboard navigation.
    // The discard prompt retains its distinct alertdialog role.
    useEffect(()=>{m.confirmDiscard=message=>new Promise(resolve=>setDiscard({message,resolve,locked:m.s.aiWriteLock}));return()=>{delete m.confirmDiscard}},[m])
    useEffect(()=>()=>discard?.resolve(false),[discard])
    useEffect(()=>{if(discard)popup.current?.querySelector('button')?.focus()},[discard])
    useEffect(()=>{
      if(discard?.locked&&!s.aiWriteLock){discard.resolve(false);setDiscard(null)}
    },[discard,s.aiWriteLock])
    const resolveDiscard=value=>{discard.resolve(value);setDiscard(null);requestAnimationFrame(()=>input.current?.focus()||returnTo.current?.focus())}
    const close=()=>{if(dialog?.busy)return;setMenu('');setDialog(null);requestAnimationFrame(()=>returnTo.current?.focus())}
    function openMenu(name,e){returnTo.current=e.currentTarget;setMenu(menu===name?'':name)}
    function ask(title,value,save,fill){setMenu('');setDialog({title,value,save,fill,revision:s.revision,generation:s.generation})}
    async function confirmDialog(e,path){e?.preventDefault();if(dialog.busy||m.s.aiWriteLock)return;const current=dialog,value=path??input.current.value.trim();const fail=error=>setDialog(d=>d?.save===current.save?{...d,busy:false,error}:d);if(!value){fail('请输入'+(dialog.title.includes('文字')?'文字内容':'作品路径或名称'));return}if(dialog.revision!==m.s.revision||(dialog.generation!==m.s.generation)){fail('作品已变化，请取消后重新操作');return}setDialog(d=>({...d,busy:true,error:''}));try{const result=await dialog.save(value,dialog.newColor);if(result===false){fail(m.s.status||'未完成操作，请重试');return}setDialog(d=>{if(d?.save===current.save){requestAnimationFrame(()=>returnTo.current?.focus());return null}return d})}catch(e){fail(e.message||'操作失败，请重试')}}
    function key(e){if(discard){if(e.key==='Escape'){e.stopPropagation();resolveDiscard(false)}if(e.key==='Tab'){e.preventDefault();const list=[...popup.current.querySelectorAll('button')];list[(list.indexOf(document.activeElement)+1)%list.length]?.focus()}return}if(dialog||e.defaultPrevented)return
      if(e.key==='Escape'){e.stopPropagation();cancel();close();return}
      if(menu)return
      const target=e.target;const inText=target?.matches?.('input,textarea')||target?.closest?.('.dd-dialog');if(inText)return;const modified=e.ctrlKey||e.metaKey;if(modified&&!e.altKey){const k=String(e.key||'').toLowerCase();if(k==='s'){e.preventDefault();run(()=>m.save());return}if(k==='+'||k==='='||e.code==='numpadadd'){e.preventDefault();zoom(1.2);return}if(k==='-'||k==='_'||e.code==='numpadsubtract'){e.preventDefault();zoom(1/1.2);return}if(k==='0'||e.code==='digit0'||e.code==='numpad0'){e.preventDefault();setView({scale:1,x:0,y:0});return}if(k==='z'||(k==='y'&&e.ctrlKey&&!e.shiftKey&&!e.metaKey)){e.preventDefault();historyMove(k==='y'||e.shiftKey);return}}if(e.code==='Space'){e.preventDefault();if(!e.repeat)m.set({spacePan:true})}}
    const mac=/Mac|iPhone|iPad/.test(globalThis.navigator?.platform??'')
    function historyMove(redo){
      if(m.s.aiWriteLock||drag.current)return
      // Keep shortcuts inside the panel when the clicked button becomes disabled.
      root.current?.focus({preventScroll:true})
      run(()=>redo?m.redo():m.undo())
    }
    function button(label,action,{glyph,active,disabled=false,allowDuringAI=false,...extra}={}){
      const control=h(Button,{type:'button',size:'sm',variant:glyph?'toolbar':'ghost','aria-label':label,...(active!==undefined?{'aria-pressed':active}:{}),disabled:disabled||(s.aiWriteLock&&!allowDuringAI),onClick:action,...extra},glyph?icon(glyph):label)
      return glyph?h(Tooltip,{label,portal:true,side:glyph==='fit'?'top':'bottom'},control):control
    }
    function tool(label,name,glyph,options={}){return button(label,()=>m.set({tool:name}),{glyph,active:s.tool===name,...options})}
    function point(e){const q=new DOMPoint(e.clientX,e.clientY).matrixTransform(host.current.querySelector('[data-canvas]').getScreenCTM().inverse());return{x:q.x,y:q.y}}
    function finishHand(d){if(d?.hand){d.hand=false;m.endHand?.()}}
    function cancel(){const d=drag.current;finishHand(d);drag.current=null;m.set({preview:null,erasePreview:null})}
    function start(e){if(e.button!==0&&e.button!==1)return;if(drag.current)return;const p=point(e);if(s.spacePan||s.tool==='pan'||e.button===1){drag.current={pan:true,client:{x:e.clientX,y:e.clientY},view};e.currentTarget.setPointerCapture(e.pointerId);return}if(s.aiWriteLock)return;if(!e.target.closest('[data-canvas]'))return;if(s.tool==='text'){if(e.target.closest('text[data-id]'))return;returnTo.current=e.currentTarget;ask('文字','',text=>m.commit({...m.doc,objects:[...m.doc.objects,{id:uid(),type:'text',x:p.x,y:p.y,text,fontSize:28,stroke:'none',fill:s.color,strokeWidth:0}]}));return}try{if(m.beginHand?.()===false)return}catch(e){err(e);return}const d={p,onText:!!e.target.closest('text[data-id]'),id:uid(),pts:[p],revision:s.revision,generation:s.generation,tool:s.tool,objects:doc.objects,hand:true};drag.current=d;e.currentTarget.setPointerCapture(e.pointerId);if(d.tool==='erase')eraseAt(d,p)}
    function move(e){const d=drag.current;if(!d)return;if(d.pan){setView({...d.view,x:d.view.x+e.clientX-d.client.x,y:d.view.y+e.clientY-d.client.y});return}if(d.revision!==m.s.revision||d.generation!==m.s.generation){cancel();err(Error('画布已更新，请重新操作'));return}const p=point(e);if(d.tool==='erase'){eraseAt(d,p);return}const dx=p.x-d.p.x,dy=p.y-d.p.y;d.delta={dx,dy};d.pts.push(p);let o={id:d.id,type:d.tool,x:d.p.x,y:d.p.y,stroke:s.color,fill:'none',strokeWidth:s.size};if(d.tool==='circle')o.r=Math.hypot(dx,dy)||1;else if(d.tool==='rect')Object.assign(o,{x:Math.min(p.x,o.x),y:Math.min(p.y,o.y),width:Math.abs(dx)||1,height:Math.abs(dy)||1});else if(d.tool==='line')Object.assign(o,{x2:p.x,y2:p.y});else if(d.tool==='arrow'){const a=Math.atan2(dy,dx),n=Math.max(12,s.size*3),x=p.x,y=p.y;o={...o,type:'path',d:'M'+d.p.x+' '+d.p.y+' L'+x+' '+y+' M'+(x-n*Math.cos(a-.5))+' '+(y-n*Math.sin(a-.5))+' L'+x+' '+y+' L'+(x-n*Math.cos(a+.5))+' '+(y-n*Math.sin(a+.5))}}else o={...o,type:'path',d:d.pts.map((q,i)=>(i?'L':'M')+q.x.toFixed(2)+' '+q.y.toFixed(2)).join(' ')};d.next=o;m.set({preview:o})}
    function end(e){const d=drag.current;if(!d)return;if(d.pan){drag.current=null;return}move(e);if(drag.current!==d){finishHand(d);return}drag.current=null;m.set({preview:null,erasePreview:null});try{if(d.revision!==m.s.revision||d.generation!==m.s.generation)return;run(()=>{if(d.tool==='erase'){if(d.changed)return m.commit({...doc,objects:d.objects});return}if(d.onText&&d.pts.every(q=>Math.hypot(q.x-d.p.x,q.y-d.p.y)<1))return;if(d.next)return m.commit({...doc,objects:[...doc.objects,d.next]},d.tool)})}finally{finishHand(d)}}
    function eraseAt(d,p){const from=d.last??p,radius=s.size/2;d.last=p;const distance=q=>{const dx=p.x-from.x,dy=p.y-from.y,t=Math.max(0,Math.min(1,((q.x-from.x)*dx+(q.y-from.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(q.x-from.x-t*dx,q.y-from.y-t*dy)};d.objects=d.objects.flatMap(o=>{const tx=o.tx??0,ty=o.ty??0,limit=radius+o.strokeWidth/2,near=q=>distance({x:q.x+tx,y:q.y+ty})<=limit;

// Handwritten strokes consist of M/L coordinates. Cut only touched portions.

if(o.type==='path'&&/^\s*M\s*[-+\d.]/.test(o.d)&&/^\s*M[-+0-9eE.,\s]+(?:L[-+0-9eE.,\s]+)*\s*$/.test(o.d)){const values=o.d.match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)?.map(Number)??[],points=[];for(let i=0;i+1<values.length;i+=2)points.push({x:values[i],y:values[i+1]});let hit=false,parts=[],part=[];const push=q=>{if(!part.length||Math.hypot(q.x-part.at(-1).x,q.y-part.at(-1).y)>.001)part.push(q)};for(let i=0;i<points.length;i++){const a=points[Math.max(0,i-1)],b=points[i],count=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/2));for(let j=i?1:0;j<=count;j++){const q={x:a.x+(b.x-a.x)*j/count,y:a.y+(b.y-a.y)*j/count};if(near(q)){hit=true;if(part.length>1)parts.push(part);part=[]}else push(q)}}if(part.length>1)parts.push(part);if(!hit)return [o];d.changed=true;return parts.map((pts,i)=>({...o,id:i?uid():o.id,d:pts.map((q,k)=>(k?'L':'M')+q.x.toFixed(3)+' '+q.y.toFixed(3)).join(' ')}))}

const el=Array.from(host.current.querySelectorAll('[data-id]')).find(el=>el.dataset.id===o.id);if(!el)return [o];let hit=false;if(typeof el.getTotalLength==='function'){const len=el.getTotalLength(),count=Math.max(1,Math.ceil(len/3));for(let i=0;i<=count&&!hit;i++)hit=near(el.getPointAtLength(len*i/count))}if(!hit&&(o.gradient||o.fill!=='none')&&typeof el.isPointInFill==='function'){const count=Math.max(1,Math.ceil(Math.hypot(p.x-from.x,p.y-from.y)/3));for(let i=0;i<=count&&!hit;i++)hit=el.isPointInFill(new DOMPoint(from.x+(p.x-from.x)*i/count-tx,from.y+(p.y-from.y)*i/count-ty))}if(o.type==='text'){const b=el.getBBox(),count=Math.max(1,Math.ceil(Math.hypot(p.x-from.x,p.y-from.y)/3));for(let i=0;i<=count&&!hit;i++){const x=from.x+(p.x-from.x)*i/count-tx,y=from.y+(p.y-from.y)*i/count-ty;hit=x>=b.x-radius&&x<=b.x+b.width+radius&&y>=b.y-radius&&y<=b.y+b.height+radius}}if(hit){d.changed=true;return []}return [o]});m.set({erasePreview:d.objects})}
    function object(o,preview=false){const p=Array.isArray(s.preview)?s.preview.find(p=>p.id===o.id):s.preview?.id===o.id?s.preview:null;if(!preview&&p)o=p;const hot=flash.includes(o.id);const common={key:o.id,'data-id':o.id,transform:'translate('+(o.tx??0)+' '+(o.ty??0)+')',stroke:o.stroke,fill:o.gradient?'url(#dsh-gradient-'+o.id+')':o.fill,strokeWidth:o.strokeWidth,opacity:o.opacity,strokeLinecap:'round',strokeLinejoin:'round',style:{outline:hot?'3px solid var(--dd-focus)':undefined,outlineOffset:3},onDoubleClick:e=>{e.stopPropagation();if(m.s.aiWriteLock)return;if(o.type==='text'){returnTo.current=e.currentTarget;ask('编辑文字',o.text,(text,fill)=>fill?m.updateObject(o.id,{text,fill,gradient:undefined},s.revision):m.editText(o.id,text,s.revision),o.fill)}}};return o.type==='circle'?h('circle',{...common,cx:o.x,cy:o.y,r:o.r}):o.type==='rect'?h('rect',{...common,x:o.x,y:o.y,width:o.width,height:o.height,rx:o.rx}):o.type==='line'?h('line',{...common,x1:o.x,y1:o.y,x2:o.x2,y2:o.y2}):o.type==='path'?h('path',{...common,d:o.d}):h('text',{...common,x:o.x,y:o.y,fontSize:o.fontSize??28},o.text)}
    function color(value){
      const recentColors=[value,...colors.filter(x=>x!==value)].slice(0,6)
      m.set({color:value,recentColors});setColors(recentColors)
    }
    const menuAction=(label,fn)=>button(label,()=>{setMenu('');run(fn)},{role:'menuitem'})
    const field=(title,value,save)=>()=>ask(title,value,save)
    // Menu exposes no label prop. Name its actual menu surface without nesting roles.
    const menuRows=(name,className,...rows)=>h('div',{className,role:'presentation',
      ref:node=>{node?.closest('[role="menu"]')?.setAttribute('aria-label',name)}},...rows)
    const fileMenu=menuRows('文件菜单','dd-pop',menuAction('新建作品',()=>m.newDocument()),menuAction('打开作品',field('打开作品','',v=>m.open(v))),menuAction('保存作品',()=>m.save()),menuAction('另存为',field('另存为',s.displayName.slice(0,-4)+' 副本',v=>m.saveAs(v))),menuAction('导出 SVG',()=>exportDrawing(doc,s.displayName,'svg')),menuAction('导出 PNG',()=>exportDrawing(doc,s.displayName,'png')),h('hr'),h('div',{className:'dd-muted'},'最近作品'),...(s.recent??[]).map(item=>{const r=item;return h(Button,{key:r.path,type:'button',className:'dd-recent',role:'menuitem',title:r.path,onClick:()=>{close();run(()=>m.open(r.path))}},r.thumbnail?h('img',{src:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(r.thumbnail),alt:'',width:56,height:38}):h('span',{'aria-hidden':true},'▧'),h('span',null,r.name||r.path))}),!(s.recent??[]).length&&h('p',{className:'dd-muted'},'暂无最近作品'))
    const shapeMenu=menuRows('形状菜单','dd-pop dd-shapes',...[['矩形','rect'],['圆形','circle'],['直线','line'],['箭头','arrow']].map(([label,t])=>button(label,()=>{m.set({tool:t});close()},{active:s.tool===t,role:'menuitem'})))
    const aiStatus=s.aiWriteLock?'AI 正在绘画':s.aiStatus==='busy'||s.aiStatus==='error'?s.aiNotice||'处理中…':''
    const status=[...new Set([s.storageError,s.error,aiStatus,s.status||s.notice].filter(Boolean))].join(' · ')||'自动保存'
    const zoom=(f,e)=>setView(v=>{const previous=v.scale??fit,next=Math.max(.05,Math.min(8,previous*f));if(!e||!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return {...v,scale:next};const rect=host.current?.getBoundingClientRect?.()??{left:0,top:0};const px=e.clientX-(rect.left??0),py=e.clientY-(rect.top??0);const currentLeft=(size.w-doc.width*previous)/2+v.x,currentTop=(size.h-doc.height*previous)/2+v.y;const worldX=(px-currentLeft)/previous,worldY=(py-currentTop)/previous;return {...v,scale:next,x:px-worldX*next-(size.w-doc.width*next)/2,y:py-worldY*next-(size.h-doc.height*next)/2}})
    const showColor=['pen','rect','circle','line','arrow','text'].includes(s.tool),showSize=['pen','erase','rect','circle','line','arrow'].includes(s.tool)
    const properties=(showColor||showSize)&&h('div',{className:'dd-properties'},showColor&&h('input',{type:'color',value:s.color,'aria-label':'颜色',disabled:s.aiWriteLock,onChange:e=>color(e.target.value)}),showColor&&h('div',{className:'dd-colors','aria-label':'最近颜色'},...colors.map(c=>h('button',{key:c,type:'button',title:c,'aria-label':'颜色 '+c,'aria-pressed':s.color===c,className:'dd-swatch',style:{background:c},disabled:s.aiWriteLock,onClick:()=>color(c)}))),showSize&&h('label',null,'粗细',h('input',{type:'range',min:1,max:40,value:s.size,'aria-label':'笔画粗细',disabled:s.aiWriteLock,onChange:e=>m.set({size:Number(e.target.value)})})),showSize&&h('svg',{width:42,height:28,'aria-label':s.size+' px 笔画预览'},h('line',{x1:8,x2:34,y1:14,y2:14,stroke:s.color,strokeWidth:s.size,strokeLinecap:'round'})))
    const drafts=s.drafts?.length>0&&h(Menu,{open:menu==='drafts',portal:true,autoFocus:true,align:'end',onClose:()=>setMenu(''),
      anchor:button('找回草稿（'+s.drafts.length+'）',e=>openMenu('drafts',e),{'aria-haspopup':'menu','aria-expanded':menu==='drafts'})},
      menuRows('未确认输入','dd-pop',...s.drafts.map((item,i)=>menuAction(
        (i+1)+' · '+item.name+' · '+item.count+' 项'+' · '+item.id.slice(0,6),()=>m.restore(item)))))
    const conflictNotice=s.saveConflict&&h('div',{className:'dd-notice',role:'status'},h('span',null,'保存冲突，本地修改仍在'),button('另存为',()=>ask('另存为',s.displayName.replace(/\.svg$/i,'')+' 副本',v=>m.saveAs(v))))
    return h('section',{ref:root,className:'dsh-drawing','aria-label':'绘画工作区','aria-busy':!!s.busy,tabIndex:0,onBlur:()=>{if(m.s.spacePan)m.set({spacePan:false})},onKeyDown:key,onKeyUp:e=>{if(e.code==='Space')m.set({spacePan:false})}},h('style',null,css+theme),
      h('header',{className:'dd-toolbar'},h('div',{className:'dd-group',role:'group','aria-label':'历史'},button('撤销（Undo） '+(mac?'⌘ Z':'Ctrl + Z'),()=>historyMove(false),{glyph:'undo',disabled:!s.canUndo}),button('重做（Redo） '+(mac?'⌘ Shift Z':'Ctrl + Shift + Z / Ctrl + Y'),()=>historyMove(true),{glyph:'redo',disabled:!s.canRedo})),
        h('div',{className:'dd-group',role:'group','aria-label':'绘画工具'},tool('画笔','pen','pen'),tool('橡皮擦','erase','erase'),h(Menu,{open:menu==='shape',portal:true,autoFocus:true,align:'start',onClose:()=>setMenu(''),anchor:button('形状',e=>openMenu('shape',e),{glyph:'shape',active:['rect','circle','line','arrow'].includes(s.tool),'aria-haspopup':'menu','aria-expanded':menu==='shape'})},shapeMenu),tool('文字','text','text'),tool('平移','pan','pan',{allowDuringAI:true})),
        h('div',{className:'dd-file'},button('保存作品',()=>run(()=>m.save()),{variant:'primary',disabled:!!s.busy}),drafts,h(Menu,{open:menu==='file',portal:true,autoFocus:true,align:'end',onClose:()=>setMenu(''),anchor:button('更多操作',e=>openMenu('file',e),{glyph:'file','aria-haspopup':'menu','aria-expanded':menu==='file'})},fileMenu))),
      properties,
      h('main',{ref:host,className:'dd-workspace',onPointerDown:start,onPointerMove:move,onPointerUp:end,onPointerCancel:cancel,onLostPointerCapture:cancel,onWheel:e=>{if(e.ctrlKey||e.metaKey)zoom(e.deltaY<0?1.1:1/1.1,e);else setView(v=>({...v,x:v.x-e.deltaX,y:v.y-e.deltaY}))}},h('svg',{'data-canvas':true,role:'img','aria-label':'绘画画布',tabIndex:0,xmlns:'http://www.w3.org/2000/svg',viewBox:'0 0 '+doc.width+' '+doc.height,width:doc.width*scale,height:doc.height*scale,style:{flexShrink:0,background:'#fff',transform:'translate('+view.x+'px,'+view.y+'px)',touchAction:'none',cursor:s.tool==='pan'||s.spacePan?'grab':'crosshair'}},...(doc.objects.some(o=>o.gradient)?[h('defs',null,...doc.objects.filter(o=>o.gradient).map(o=>{const g=o.gradient;return h(g.type==='linear'?'linearGradient':'radialGradient',{key:o.id,id:'dsh-gradient-'+o.id,gradientUnits:'objectBoundingBox',x1:g.x1??0,y1:g.y1??0,x2:g.x2??1,y2:g.y2??0,cx:g.cx??.5,cy:g.cy??.5,r:g.r??.5},...g.stops.map((s,i)=>h('stop',{key:i,offset:s.offset,stopColor:s.color}))) }))]:[]),...(s.erasePreview??doc.objects).map(o=>object(o)),s.preview&&!Array.isArray(s.preview)&&object(s.preview,true)),!doc.objects.length&&!s.preview&&h('div',{className:'dd-empty',style:{'--dd-view-x':view.x+'px','--dd-view-y':view.y+'px'}},icon('pen'),h('span',null,'直接在这里画，或告诉 AI 你想画什么'))),
      conflictNotice,flash.length>0&&h('div',{className:'dd-notice',role:'status'},s.aiNotice||s.notice||'AI 已更新画布',button('撤销此次修改',()=>{if(m.s.generation===s.generation&&m.s.revision===s.revision)historyMove(false);setFlash([])},{disabled:!s.canUndo})),
      h('footer',null,h('span',{role:'status',className:'dd-status',title:status},status),h('div',{className:'dd-zoom'},(s.aiStatus==='busy'||s.aiWriteLock)&&button('停止',()=>run(()=>m.stopTurn?.()),{allowDuringAI:true}),button('缩小',()=>zoom(1/1.2),{allowDuringAI:true}),button('恢复 100%',()=>setView({scale:1,x:0,y:0}),{allowDuringAI:true},),h('span',null,Math.round(scale*100)+'%'),button('放大',()=>zoom(1.2),{allowDuringAI:true}),button('适应窗口',()=>setView({scale:null,x:0,y:0}),{glyph:'fit',allowDuringAI:true}))),
      discard&&h('div',{className:'dd-backdrop'},h('div',{ref:popup,className:'dd-dialog',role:'alertdialog','aria-modal':true,'aria-label':'放弃未保存的修改'},h('h2',null,'放弃未保存的修改？'),h('p',null,'未保存的修改将丢失。'),h('div',{className:'dd-dialog-actions'},s.aiWriteLock&&button('停止',()=>run(()=>m.stopTurn?.()),{allowDuringAI:true}),button('保留修改',()=>resolveDiscard(false),{allowDuringAI:true}),button('放弃修改',()=>resolveDiscard(true),{allowDuringAI:true})))),
      dialog?.title==='打开作品'&&!discard&&h(Gallery,{key:sessionId,m,close,busy:dialog.busy,error:dialog.error,open:path=>confirmDialog(null,path)}),
      dialog&&dialog.title!=='打开作品'&&!discard&&h(Modal,{open:true,headless:true,title:dialog.title,className:'dd-card',onClose:close},h('form',{onSubmit:confirmDialog},h('h2',null,dialog.title),dialog.title==='编辑文字'&&h('label',null,'文字颜色',h('input',{type:'color','aria-label':'文字颜色',value:dialog.newColor||(/^#[0-9a-f]{6}$/i.test(dialog.fill)?dialog.fill:s.color),onChange:e=>{const newColor=e.target.value;setDialog(d=>({...d,newColor}))}})),h('label',null,dialog.title.includes('文字')?'文字内容':'作品名称',h(Input,{'data-modal-autofocus':true,ref:input,'aria-label':dialog.title,'aria-invalid':!!dialog.error,'aria-describedby':'dd-dialog-help-'+sessionId,defaultValue:dialog.value,disabled:dialog.busy,maxLength:dialog.title.includes('文字')?10000:4096})),h('p',{id:'dd-dialog-help-'+sessionId,className:dialog.error?'dd-error':'dd-muted',role:dialog.error?'alert':undefined},dialog.error||(dialog.title.includes('文字')?'':'默认保存到 drawings/，可不填扩展名')),h('div',{className:'dd-dialog-actions'},button('取消',close,{disabled:dialog.busy}),h(Button,{variant:'primary',type:'submit',disabled:dialog.busy},dialog.busy?'处理中…':dialog.title==='打开作品'?'打开':dialog.title==='另存为'?'保存':'应用')))))
  }
  return Body
}

export async function exportDrawing(doc,displayName,format,active=()=>true){
  if(!['svg','png'].includes(format))throw Error('请选择 SVG 或 PNG')
  const name=(displayName||'drawing').replace(/\.svg$/i,'')+'.'+format
  const svg=new Blob([toSVG(doc)],{type:'image/svg+xml'})
  if(format==='svg'&&svg.size>5*1024*1024)throw Error('SVG 文件超过 5 MiB，无法重新打开，请精简后再导出')
  function download(blob){
    if(!active())throw Error('作品已变化或导出已取消')
    const url=URL.createObjectURL(blob)
    try{
      const link=document.createElement('a')
      link.href=url;link.download=name;link.click()
    }finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
  }
  if(format==='svg')return download(svg)
  const url=URL.createObjectURL(svg)
  try{
    await new Promise((resolve,reject)=>{
      const img=new Image()
      img.onload=()=>{
        try{
          const canvas=document.createElement('canvas')
          canvas.width=doc.width;canvas.height=doc.height
          canvas.getContext('2d').drawImage(img,0,0)
          canvas.toBlob(blob=>{
            try{
              if(!blob)throw Error('PNG 导出失败')
              download(blob);resolve()
            }catch(e){reject(e)}
          },'image/png')
        }catch(e){reject(e)}
      }
      img.onerror=()=>reject(Error('PNG 导出失败'))
      img.src=url
    })
  }finally{URL.revokeObjectURL(url)}
}
