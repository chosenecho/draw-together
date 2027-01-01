import test from 'node:test'
import assert from 'node:assert/strict'
import {CODE_EXECUTION,drawingRunCodeDescription,drawingRunCodeGuidance,mountDrawingRunCode} from './code-execution.mjs'

import {fixture} from './host-fixture.mjs'

test('stroke decisions use the image and conversation across drawing prompt surfaces',async t=>{
  const sections=[],contexts=[]
  const canvas=fixture(t,{systemPrompt:{section:p=>sections.push(p),context:p=>contexts.push(p)}})
  const guidance=sections.find(p=>p.name==='dsh-drawing-guidance').text
  assert.match(guidance,/image and conversation.*keep, modify or remove/)
  assert.match(guidance,/explicit keep or remove/)
  assert.match(guidance,/Preserve unrelated or uncertain strokes/)
  assert.match(guidance,/Shape, position or recency alone never justify deletion/)
  assert.match(guidance,/keep it until the associated edit is complete/)
  const work=await canvas.host.get('A')
  work.visible=()=>true
  const views=contexts.map(p=>p.text(canvas.agent))
  assert.match(views.join(' '),/revision/)
  const surfaces=[...sections.map(p=>p.text),...views,canvas.tool.description,
    drawingRunCodeDescription(),drawingRunCodeGuidance()]
  for(const text of surfaces){
    assert.doesNotMatch(text,/even if cleanup|replace only those guide|replace rough outlines|crossed-out|target and mark together|plant trees along/i)
  }
})

function harness(initial='standard'){
  const agents=[],handlers=new Map(),included=[],prompts=[],scopes=[]
  const preset=new Map(),presetCallbacks=[]
  let presetAvailable=true
  const base={
    get(name){return name==='agentPresets'&&presetAvailable?{composedPreset:ctx=>preset.get(ctx)}:undefined},
    agents:{list:()=>agents,get:id=>agents.find(a=>a.id===id)},
    on(name,fn){handlers.set(name,fn);return()=>handlers.delete(name)},
    inject(deps,fn){if(deps.includes('agentPresets'))presetCallbacks.push(fn);return {dispose(){presetCallbacks.length=0}}},
  }
  function add(id,mode=initial){const agent={id,ctx:{id}};agents.push(agent);preset.set(agent.ctx,mode);return agent}
  class FakeRegistry{
    constructor(owner,options){this.owner=owner;this.options=options;this.tools=[]}
    register(tool){this.tools.push(tool);return()=>{this.tools=this.tools.filter(x=>x!==tool)}}
    dispose(){this.disposed=true}
  }
  function createScope(){
    const scope={ctx:{tools:{include(registry){included.push({scope,registry});return()=>{const i=included.findIndex(x=>x.scope===scope);if(i>=0)included.splice(i,1)}}},systemPrompt:{section(prompt){prompts.push({scope,prompt});return()=>{const i=prompts.findIndex(x=>x.scope===scope);if(i>=0)prompts.splice(i,1)}}}},dispose(){scope.disposed=true;scopes.push(scope)}}
    return scope
  }
  function mountPresetRegistry(){
    presetAvailable=true
    const disposers=[],service={effect(create){const remove=create();disposers.push(remove);return remove}}
    for(const callback of presetCallbacks)callback(service)
    return ()=>{presetAvailable=false;for(const remove of disposers.splice(0))remove?.()}
  }
  return {base,add,preset,handlers,included,prompts,scopes,FakeRegistry,createScope,mountPresetRegistry,setPresetAvailable:value=>{presetAvailable=value}}
}

test('standard gets a drawing-only drawing_run_code registry',()=>{
  const h=harness(),agent=h.add('standard'),tool={name:'drawing_canvas'}
  const dispose=mountDrawingRunCode({owner:{ptcRuntime:{}},base:h.base,drawingTool:tool,PtcToolRegistry:h.FakeRegistry,createScope:h.createScope})
  assert.equal(CODE_EXECUTION.PROGRAM_NAME,'drawing_run_code')
  assert.equal(h.included.length,1)
  assert.equal(h.included[0].registry.options.name,'drawing_run_code')
  assert.deepEqual(h.included[0].registry.tools,[tool])
  assert.match(drawingRunCodeDescription(),/tools\.drawing_canvas/)
  assert.match(drawingRunCodeDescription(),/inspect\(\.\.\.\)/)
  assert.doesNotMatch(drawingRunCodeDescription(),/Return only/)
  assert.match(drawingRunCodeGuidance(),/drawing_run_code/)
  dispose()
  assert.equal(h.included.length,0)
  assert.equal(h.prompts.length,0)
  assert.equal(h.scopes[0].disposed,true)
})

test('ptc agents do not receive a second program entry',()=>{
  const h=harness('ptc'),agent=h.add('ptc'),tool={name:'drawing_canvas'}
  const dispose=mountDrawingRunCode({owner:{ptcRuntime:{}},base:h.base,drawingTool:tool,PtcToolRegistry:h.FakeRegistry,createScope:h.createScope})
  assert.equal(h.included.length,0)
  assert.equal(h.prompts.length,0)
  dispose()
  assert.equal(agent.id,'ptc')
})

test('preset changes add and remove the standard drawing program per agent',()=>{
  const h=harness('ptc'),agent=h.add('switch'),tool={name:'drawing_canvas'}
  const dispose=mountDrawingRunCode({owner:{ptcRuntime:{}},base:h.base,drawingTool:tool,PtcToolRegistry:h.FakeRegistry,createScope:h.createScope})
  assert.equal(h.included.length,0)
  h.preset.set(agent.ctx,'standard')
  h.handlers.get('agent-preset/selected')('switch')
  assert.equal(h.included.length,1)
  h.preset.set(agent.ctx,'ptc')
  h.handlers.get('agent-preset/selected')('switch')
  assert.equal(h.included.length,0)
  dispose()
})

test('new standard agents are registered after publication',()=>{
  const h=harness('standard'),tool={name:'drawing_canvas'}
  const dispose=mountDrawingRunCode({owner:{ptcRuntime:{}},base:h.base,drawingTool:tool,PtcToolRegistry:h.FakeRegistry,createScope:h.createScope})
  const agent=h.add('late')
  h.handlers.get('agent/created')({agent})
  assert.equal(h.included.length,1)
  dispose()
})

test('standard registration follows the optional preset registry lifecycle',()=>{
  const h=harness('standard'),tool={name:'drawing_canvas'}
  h.setPresetAvailable(false)
  h.add('existing')
  const dispose=mountDrawingRunCode({owner:{ptcRuntime:{}},base:h.base,drawingTool:tool,PtcToolRegistry:h.FakeRegistry,createScope:h.createScope})
  assert.equal(h.included.length,0)
  const unmount=h.mountPresetRegistry()
  assert.equal(h.included.length,1)
  unmount()
  assert.equal(h.included.length,0)
  dispose()
})

test('stopping a standard drawing program leaves other sessions and the caller signal live',()=>{
  const h=harness(),first=h.add('one'),second=h.add('two')
  h.add('shared','ptc')
  const signals=new Map([[first,new AbortController()],[second,new AbortController()]])
  const runtime={resolve(input){assert.equal(this,runtime);return input},run(spec){assert.equal(this,runtime);return spec.signal}}
  const dispose=mountDrawingRunCode({owner:{ptcRuntime:runtime},base:h.base,drawingTool:{name:'drawing_canvas'},
    PtcToolRegistry:h.FakeRegistry,createScope:h.createScope,programSignal:a=>signals.get(a).signal})
  const caller=new AbortController()
  const programs=h.included.map(({registry})=>{
    const adapter=registry.options.runtime
    return adapter.run(adapter.resolve({signal:caller.signal}))
  })
  assert.equal(programs.length,2)
  signals.get(first).abort()
  assert.equal(programs[0].aborted,true)
  assert.equal(programs[1].aborted,false)
  assert.equal(caller.signal.aborted,false)
  caller.abort()
  assert.equal(programs[1].aborted,true)
  dispose()
  assert.equal(h.included.length,0)
})
