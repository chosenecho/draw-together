const PROGRAM_NAME='drawing_run_code'
const STANDARD_PRESET='standard'
const PROGRAM_DESCRIPTION='Run strict TypeScript scoped-repl statements for efficient drawing. Use top-level await, never top-level return. Its only tool is tools.drawing_canvas. Call tools.drawing_canvas to inspect and edit the current vector artwork. Use inspect(...) to show only the result needed for the next step.'
const PROGRAM_GUIDANCE={
  name:'dsh-drawing-run-code-guidance',
  order:640,
  retirement:'Drawing program guidance is no longer active.',
  text:'Use drawing_run_code for repeated or geometry-heavy drawing work. Inside the program, call tools.drawing_canvas. Inspect the current canvas before editing, preserve unrelated objects, and submit valid editable objects. Use direct drawing_canvas calls for simple operations.'
}

export function drawingRunCodeDescription(){return PROGRAM_DESCRIPTION}
export function drawingRunCodeGuidance(){return PROGRAM_GUIDANCE.text}
export function drawingRunCodeMode(agent,base,standardPreset=STANDARD_PRESET){
  return base?.get?.('agentPresets')?.composedPreset?.(agent?.ctx)===standardPreset?'standard':'other'
}

export function mountDrawingRunCode({owner,base,drawingTool,PtcToolRegistry,createScope,programSignal,standardPreset=STANDARD_PRESET}={}){
  if(!owner||!base||!drawingTool||typeof PtcToolRegistry!=='function'||typeof createScope!=='function')return ()=>{}
  const scopes=new Map()
  let disposed=false
  let presetInjection
  const registerAgent=(agent)=>{
    if(disposed||drawingRunCodeMode(agent,base,standardPreset)!=='standard')return
    let entry=scopes.get(agent)
    if(entry)return
    const scope=createScope(agent.ctx,agent)
    // Only the dedicated drawing registry owns this signal. Shared run_code may
    // be performing unrelated work, so never reset the Agent or cancel its turn.
    const baseRuntime=owner.ptcRuntime
    const runtime=programSignal?Object.create(baseRuntime,{
      resolve:{value:input=>{
        const stop=programSignal(agent)
        const signal=stop&&input.signal?AbortSignal.any([input.signal,stop]):stop??input.signal
        return baseRuntime.resolve({...input,signal})
      }},
      run:{value:spec=>baseRuntime.run(spec)},
      release:{value:owner=>baseRuntime.release(owner)}
    }):baseRuntime
    const registry=new PtcToolRegistry(scope.ctx,{name:PROGRAM_NAME,description:PROGRAM_DESCRIPTION,runtime})
    const removeBinding=registry.register(drawingTool)
    const removeTool=scope.ctx.tools.include(registry)
    let removePrompt
    try{removePrompt=scope.ctx.systemPrompt.section(PROGRAM_GUIDANCE)}catch(error){removeTool();scope.dispose?.();throw error}
    scope.ctx.effect?.(()=>()=>{if(scopes.get(agent)?.scope===scope)scopes.delete(agent)},'dsh-drawing-agent-scope')
    entry={scope,remove:()=>{try{removePrompt?.()}finally{removeTool?.();removeBinding?.();registry.dispose?.();void scope.dispose?.()}}}
    scopes.set(agent,entry)
  }
  const unregisterAgent=(agent)=>{
    const entry=scopes.get(agent)
    if(!entry)return
    scopes.delete(agent);entry.remove()
  }
  const sync=(agent)=>{
    if(drawingRunCodeMode(agent,base,standardPreset)==='standard')registerAgent(agent)
    else unregisterAgent(agent)
  }
  const syncAll=()=>{for(const agent of base.agents?.list?.()??[])sync(agent)}
  const unsubs=[]
  if(typeof base.on==='function'){
    const created=base.on('agent/created',({agent})=>sync(agent));if(typeof created==='function')unsubs.push(created)
    const selected=base.on('agent-preset/selected',id=>{const agent=base.agents?.get?.(id);if(agent)sync(agent)});if(typeof selected==='function')unsubs.push(selected)
  }
  if(typeof base.inject==='function'){
    presetInjection=base.inject(['agentPresets'],presets=>{
      presets.effect?.(()=>()=>{if(!disposed)syncAll()},'dsh-drawing-preset-registry')
      if(!disposed)syncAll()
    })
  }
  syncAll()
  return ()=>{
    if(disposed)return
    disposed=true
    for(const off of unsubs)off?.()
    for(const agent of [...scopes.keys()])unregisterAgent(agent)
    presetInjection?.dispose?.()
  }
}

export async function loadDrawingRunCodeDependencies(){
  const [{PtcToolRegistry},{createScope}]=await Promise.all([
    import('@deepseek-ai/dsh-tool-registry-ptc'),
    import('@deepseek-ai/dsh-scope'),
  ])
  return {PtcToolRegistry,createScope}
}

export function installDrawingRunCode(ctx,drawingTool,options={}){
  const load=options.load??loadDrawingRunCodeDependencies
  let disposed=false,unmount=()=>{}
  const injection=ctx.inject?.(['ptcRuntime','workingDirectory','tools','agents','systemPrompt'],owner=>{
    if(disposed)return
    unmount()
    let stopped=false,disposeManager=()=>{}
    const cleanup=unmount=()=>{if(!stopped){stopped=true;disposeManager()}}
    owner.effect?.(()=>cleanup)
    void Promise.resolve(load()).then(deps=>{
      if(stopped)return
      disposeManager=mountDrawingRunCode({owner,base:owner,drawingTool,...deps,programSignal:options.programSignal,standardPreset:options.standardPreset??STANDARD_PRESET})
    }).catch(error=>ctx.logger?.warn?.(`dsh-drawing code execution unavailable: ${String(error)}`))
  })
  return ()=>{disposed=true;unmount();injection?.dispose?.()}
}

export const CODE_EXECUTION={PROGRAM_NAME,STANDARD_PRESET,PROGRAM_DESCRIPTION}
