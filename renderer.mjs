import {userInfo} from 'node:os'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {validateDocument} from './model.mjs'

function executable(){
 const paths=[process.env.DSH_DRAWING_CHROMIUM,
  ...[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].flatMap(root=>
    root?[root+'/Google/Chrome/Application/chrome.exe',root+'/Microsoft/Edge/Application/msedge.exe']:[]),
  '/usr/bin/chromium','/usr/bin/google-chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
 const path=paths.find(p=>p&&existsSync(p))
 if(!path)throw Error('后台预览需要 Chrome、Edge 或 Chromium，请配置 DSH_DRAWING_CHROMIUM')
 return path
}

// One isolated browser context per render. Only validated vectors cross the boundary.
export function browserEnvironment(){
 const allowed=/^(PATH|SYSTEMROOT|WINDIR|PATHEXT|COMSPEC|PROGRAMFILES(?:\(X86\))?|SYSTEMDRIVE|TEMP|TMP|TMPDIR|LANG|LC_ALL|LOCALAPPDATA|APPDATA|XDG_RUNTIME_DIR|FONTCONFIG_PATH)$/i
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>allowed.test(key)))
 // libuv can reinsert an inherited, redirected USERPROFILE on Windows.
 if(process.platform==='win32')env.USERPROFILE=userInfo().homedir
 return env
}

export function createRenderer(){
 let browser,idle,closed=false,tail=Promise.resolve(),pending=0
 const cache=new WeakMap()
 async function close(){
  clearTimeout(idle)
  const old=browser
  browser=null
  await old?.close().catch(()=>{})
 }
 async function render(doc,args,signal){
  if(closed)throw Error('渲染已关闭')
  validateDocument(doc)
  signal?.throwIfAborted()
  const key=JSON.stringify(args)
  if(cache.get(doc)?.key===key)return cache.get(doc).result
  if(closed||pending>=8)throw Error('后台渲染暂不可用')
  pending++
  const task=tail.then(async()=>{
   if(closed)throw Error('渲染已关闭')
   signal?.throwIfAborted()
   clearTimeout(idle)
   if(!browser?.isConnected()){
    const {chromium}=await import('playwright-core')
    const executablePath=executable()
    browser=await chromium.launch({executablePath,env:browserEnvironment(),headless:true,timeout:15000,
     chromiumSandbox:true,args:['--disable-background-networking']}).catch(e=>{
      if(e.message.includes('non-default data directory'))throw Error('后台浏览器拒绝临时目录')
      if(e.message.includes('Timeout'))throw Error('后台浏览器启动超时')
      throw Error('后台浏览器启动失败，请检查 Chromium 安装、权限和临时目录')
     })
   }
   let timer,context
   async function run(){
    context=await browser.newContext({offline:true,serviceWorkers:'block'})
    const page=await context.newPage()
    await page.addScriptTag({path:fileURLToPath(new URL('./observe.js',import.meta.url))})
    const result=await page.evaluate(([doc,args])=>args.action==='export'?Observe.png(doc):Observe.observeDrawing(doc,args),[doc,args])
    if(!result.preview?.startsWith('iVBORw0KGgo'))throw Error('PNG 生成失败')
    return result
   }
   let abort
   try{
    const limit=new Promise((_,reject)=>{
     timer=setTimeout(()=>reject(Error('后台渲染超时')),10000)
     abort=()=>reject(Error('后台渲染取消'))
     signal?.addEventListener('abort',abort,{once:true})
    })
    if(closed)throw Error('渲染已关闭')
    if(signal?.aborted)throw Error('后台渲染取消')
    const result=await Promise.race([run(),limit])
    cache.set(doc,{key,result})
    return result
   }catch(e){await close();throw Error(/^后台渲染/.test(e.message)?e.message:'后台预览生成失败，请核对观察范围、图形 ID 或浏览器状态')}
   finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
    await context?.close().catch(()=>{})
    idle=setTimeout(close,30000);idle.unref()
   }
  })
  tail=task.catch(()=>{}).finally(()=>pending--)
  if(!signal)return task
  // A queued cancellation must not wait for preceding renders or a cold launch.
  let cancel
  const cancelled=new Promise((_,reject)=>{
   cancel=()=>reject(Error('后台渲染取消'))
   signal.addEventListener('abort',cancel,{once:true})
  })
  try{return await Promise.race([task,cancelled])}
  finally{signal.removeEventListener('abort',cancel)}
 }
 return {render,async dispose(){closed=true;await close();await tail;await close()}}
}
