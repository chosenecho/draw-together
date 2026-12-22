import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createRenderer} from './renderer.mjs'
import {build} from 'esbuild'

// Optional browser check for environments with Playwright and Chromium installed.
test('Chromium 实际解码整图、局部预览与对话导出的 PNG',async t=>{
  const require=createRequire(import.meta.url)
  let chromium
  try{({chromium}=require(process.env.DRAW_PLAYWRIGHT||'playwright'))}
  catch(e){if(process.env.DRAW_PLAYWRIGHT)throw e;return t.skip('set DRAW_PLAYWRIGHT to a local Playwright installation')}
  const browser=await chromium.launch({headless:true,executablePath:process.env.DSH_DRAWING_CHROMIUM,chromiumSandbox:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('http://localhost/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto('http://localhost/')
  const js=await build({stdin:{contents:"export {createDrawingModel} from './state.mjs'; export {observeDrawing} from './observe.mjs'",resolveDir:process.cwd()},bundle:true,write:false,globalName:'drawing'})
  await page.addScriptTag({content:js.outputFiles[0].text})
  const result=await page.evaluate(async()=>{
    const m=drawing.createDrawingModel('pixels')
    const doc={...m.doc,width:400,height:200,objects:[
      {id:'red',type:'circle',x:50,y:100,r:30,tx:100,stroke:'none',strokeWidth:0,fill:'#ff0000'},
      {id:'blue',type:'rect',x:250,y:60,width:90,height:80,fill:'none',stroke:'none',strokeWidth:0,gradient:{type:'linear',x1:0,x2:1,y1:0,y2:0,stops:[{offset:0,color:'#0000ff'},{offset:1,color:'#000033'}]}}
    ]}
    m.commit(doc)
    const original=JSON.stringify(m.doc)
    async function sample(blob,x,y){
      const img=await createImageBitmap(blob)
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height
      const ctx=c.getContext('2d');ctx.drawImage(img,0,0)
      return [img.width,img.height,...ctx.getImageData(x,y,1,1).data]
    }
    async function preview(args){
      const {preview}=await drawing.observeDrawing(m.doc,args)
      return (await fetch('data:image/png;base64,'+preview)).blob()
    }
    const all=await preview({}),local=await preview({region:[140,50,100,100]})
    const blobs=[]
    HTMLAnchorElement.prototype.click=function(){blobs.push(fetch(this.href).then(r=>r.blob()))}
    const out=await m.run({turnId:1,turn:m.snapshot(),args:{action:'export',format:'png'}})
    return {all:await sample(all,480,320),gradient:await sample(all,830,320),local:await sample(local,128,640),out,png:blobs.length?await sample(await blobs[0],150,100):null,unchanged:original===JSON.stringify(m.doc)}
  })
  assert.deepEqual(result.all,[1280,640,255,0,0,255])
  assert.ok(result.gradient[4]>190&&result.gradient[2]===0)
  assert.deepEqual(result.local,[1280,1280,255,0,0,255])
  assert.ok(result.unchanged)
  assert.equal(result.out.success,true,result.out.error)
  assert.deepEqual(result.png,[400,200,255,0,0,255])

  if(process.env.DSH_DRAWING_CHROMIUM){
    const renderer=createRenderer()
    t.after(()=>renderer.dispose())
    const base={stroke:'none',strokeWidth:0,fill:'#000000'}
    const doc={width:500,height:350,version:9,objects:[
      {...base,id:'rect',type:'rect',x:10,y:50,width:230,height:140,fill:'none',
        gradient:{type:'linear',stops:[{offset:0,color:'#004499'},{offset:1,color:'#00ffff'}]}},
      {...base,id:'line',type:'line',x:10,y:40,x2:450,y2:240,stroke:'#111',strokeWidth:3},
      {...base,id:'curve',type:'path',d:'M10 300 C150 250 20 100 350 330',fill:'none',stroke:'#345',strokeWidth:6},
      {...base,id:'circle',type:'circle',x:75,y:110,r:60,tx:60,ty:20,opacity:0.45},
      {...base,id:'label',type:'text',x:16,y:120,text:'画布 Spring 2026',fontSize:27}
    ]}
    for(const args of [{action:'read',full:true},{action:'state',region:[30,60,210,150],labels:true,limit:3}]){
      const reference=await page.evaluate(([doc,args])=>drawing.observeDrawing(doc,args),[doc,args])
      const actual=await renderer.render(doc,args)
      assert.deepEqual(actual.objects,reference.objects)
      const delta=await page.evaluate(async images=>{
        async function pixels(data){
          const img=await createImageBitmap(await (await fetch('data:image/png;base64,'+data)).blob())
          const canvas=document.createElement('canvas')
          canvas.width=img.width;canvas.height=img.height
          const ctx=canvas.getContext('2d')
          ctx.drawImage(img,0,0)
          return ctx.getImageData(0,0,img.width,img.height).data
        }
        const [a,b]=await Promise.all(images.map(pixels))
        let diff=0,max=0
        for(let i=0;i<a.length;i++)if(a[i]!==b[i]){diff++;max=Math.max(max,Math.abs(a[i]-b[i]))}
        return {diff,max}
      },[actual.preview,reference.preview])
      t.diagnostic(JSON.stringify({args,delta}))
      assert.equal(delta.diff,0)
    }
    const image=await renderer.render(doc,{action:'export'})
    assert.deepEqual(image.pixels,[500,350])
    await assert.rejects(renderer.render(doc,{region:[-1,0,10,10]}))
    assert.equal((await renderer.render(doc,{})).version,9)
    await assert.rejects(renderer.render(doc,{},AbortSignal.abort()))
    t.diagnostic('Host and reference PNGs match on Chromium '+browser.version())
  }
})
