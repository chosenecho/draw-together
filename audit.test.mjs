import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'

// Optional browser check for environments with Playwright and Chromium installed.
test('Chromium 实际解码整图、局部预览与对话导出的 PNG',async t=>{
  const require=createRequire(import.meta.url)
  let chromium
  try{({chromium}=require(process.env.DRAW_PLAYWRIGHT||'playwright'))}
  catch(e){if(process.env.DRAW_PLAYWRIGHT)throw e;return t.skip('set DRAW_PLAYWRIGHT to a local Playwright installation')}
  const browser=await chromium.launch({headless:true})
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
})
