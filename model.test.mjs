import test from 'node:test'
import assert from 'node:assert/strict'
import {createDocument,fromSVG,toSVG,validateDocument} from './model.mjs'
import {paginate,OBSERVE_BUDGET} from './observe.mjs'
import {expandProgram} from './program.mjs'
test('SVG roundtrip preserves editable primitives and escapes text',()=>{const d=createDocument();d.objects.push({id:'circle-a',type:'circle',x:40,y:50,r:30,stroke:'#222',fill:'#f00',strokeWidth:3},{id:'label',type:'text',x:20,y:20,text:'<& melon',stroke:'none',fill:'#222',strokeWidth:0});const out=fromSVG(toSVG(d));assert.equal(out.objects[0].r,30);assert.equal(out.objects[1].text,'<& melon')})
test('rejects duplicate IDs, unsafe SVG and invalid paths',()=>{const d=createDocument();d.objects.push({id:'x',type:'circle',x:1,y:2,r:3,stroke:'#000',fill:'none',strokeWidth:2},{id:'x',type:'circle',x:1,y:2,r:3,stroke:'#000',fill:'none',strokeWidth:2});assert.throws(()=>validateDocument(d));assert.throws(()=>fromSVG('<!DOCTYPE svg><svg/>'));assert.throws(()=>fromSVG('<svg><path d="M0 0;evil()"/></svg>'))})

test('opacity remains editable across SVG roundtrips and rejects out-of-range values',()=>{
 const d=createDocument();d.objects.push({id:'fade',type:'rect',x:0,y:0,width:80,height:30,rx:0,tx:0,ty:0,stroke:'none',fill:'#2463eb',strokeWidth:0,opacity:.35})
 const svg=toSVG(d)
 assert.match(svg,/opacity="0.35"/)
 assert.deepEqual(fromSVG(svg),d)
 for(const opacity of [-.01,1.01,NaN])assert.throws(()=>toSVG({...d,objects:[{...d.objects[0],opacity}]}))
})

test('safe linear and radial gradients roundtrip while external SVG references stay rejected',()=>{
 const d=createDocument();d.objects.push({id:'sky',type:'rect',x:0,y:0,width:1200,height:800,rx:0,tx:0,ty:0,stroke:'none',fill:'none',strokeWidth:0,gradient:{type:'linear',x1:0,y1:0,x2:0,y2:1,stops:[{offset:0,color:'#10203f'},{offset:1,color:'#de936b'}]}},{id:'moon',type:'circle',x:500,y:200,r:80,tx:0,ty:0,stroke:'none',fill:'none',strokeWidth:0,gradient:{type:'radial',cx:.5,cy:.5,r:.5,stops:[{offset:0,color:'#fff'},{offset:1,color:'#d99'}]}})
 const svg=toSVG(d);assert.match(svg,/<linearGradient/);assert.match(svg,/<radialGradient/);assert.deepEqual(fromSVG(svg),d)
 assert.throws(()=>fromSVG('<svg><rect id="x" fill="url(https://bad)"/></svg>'))
 assert.throws(()=>toSVG({...d,objects:[{...d.objects[0],gradient:{...d.objects[0].gradient,stops:[{offset:0,color:'url(#x)'},{offset:1,color:'#fff'}]}}]}))
})

test('large object lists paginate by budget with stable offsets and validate bounds',()=>{
 const items=Array.from({length:1300},(_,id)=>({id}))
 const first=paginate(items),rest=paginate(items,first.nextOffset),limited=paginate(items,0,500),last=paginate(items,1200,500)
 assert.equal(first.objects.length,OBSERVE_BUDGET.objects);assert.equal(first.truncated,true);assert.equal(first.nextOffset,OBSERVE_BUDGET.objects)
 assert.equal(rest.objects.length,1300-OBSERVE_BUDGET.objects);assert.equal(rest.objects[0].id,OBSERVE_BUDGET.objects);assert.equal(rest.truncated,false);assert.equal(rest.nextOffset,1300)
 assert.equal(limited.objects.length,500);assert.equal(limited.truncated,true);assert.equal(limited.nextOffset,500)
 assert.equal(last.objects.length,100);assert.equal(last.truncated,false);assert.equal(last.nextOffset,1300)
 assert.throws(()=>paginate(items,-1));assert.throws(()=>paginate(items,0,0));assert.throws(()=>paginate(items,0,501));assert.throws(()=>paginate(items,0,1.5))
})

test('bounded drawing programs repeat and generate deterministic seeded variation',()=>{
 const program={seed:7,ops:[{repeat:{count:4,step:{x:12,y:0},ops:[{type:'circle',x:{random:[0,1]},y:20,r:2,fill:'#fff'}]}}]}
 const first=expandProgram(program)
 assert.deepEqual(first,expandProgram(program));assert.equal(first.length,4);assert.ok(first[1].x>=12&&first[1].x<13)
 assert.throws(()=>expandProgram({ops:[{repeat:{count:501,ops:[]}}]}),/repeat/)
 assert.throws(()=>expandProgram({ops:[{type:'circle',x:1,y:1,r:-1}]}),/尺寸/)
 assert.throws(()=>expandProgram({ops:[{type:'circle',x:{run:'globalThis'},y:1,r:1}]}),/绘画值/)
})

test('program expansion limits aggregate repeated path payload before mutation',()=>{
 const longPath='M0 0L1 1'.padEnd(12000,' ')
 assert.throws(()=>expandProgram({ops:[{repeat:{count:300,ops:[{type:'path',d:longPath,fill:'#fff'}]}}]}),/计算量/)
 const bounded=expandProgram({ops:[{repeat:{count:500,ops:[{type:'circle',x:1,y:1,r:1}]}}]})
 assert.equal(bounded.length,500);assert.ok(bounded.expandedWork<=3_000_000)
})

import { posix } from 'node:path'
import { readDrawing, writeDrawing } from './files.mjs'

const style = { tx: -12.5, ty: 4.75, stroke: '#234', fill: 'none', strokeWidth: 2.5 }
const circle = { ...style, id: 'circle-a', type: 'circle', x: 40, y: 50, r: 30, fill: '#00aa44' }
const path = { ...style, id: 'stripe', type: 'path', d: 'M10 20 C12.5 8 21 4 34 20 q-5 4 -8 0 A5 6 0 0 1 10 20 Z' }
const label = { ...style, id: 'label', type: 'text', x: 10, y: 80, fontSize: 21, text: '西瓜 <&> "&lt;" 🍉', stroke: 'none', fill: '#222', strokeWidth: 0 }
const drawing = (...objects) => ({ ...createDocument(), width: 960, height: 540, objects: structuredClone(objects) })

test('all five primitives retain geometry, order, transforms and text over two saves', () => {
  const doc = drawing(circle, path, label,
    { ...style, type: 'rect', id: 'box', x: 7, y: 20, width: 80, height: 65, rx: 4 },
    { ...style, type: 'line', id: 'edge', x: 1, y: 7, x2: 40, y2: 26 })
  const svg = toSVG(doc)
  assert.match(svg, /viewBox="0 0 960 540"/)
  assert.match(svg, /&lt;&amp;&gt;/)
  assert.match(svg, /transform="translate\(-12\.5[ ,]+4\.75\)"/)
  assert.deepEqual(fromSVG(svg), doc)
  assert.deepEqual(fromSVG(toSVG(fromSVG(svg))), doc)
})

test('moving a path changes its translation without rewriting geometry', () => {
  const moved = fromSVG(toSVG(drawing(path)))
  moved.objects[0].tx += 24
  moved.objects[0].ty -= 12
  assert.deepEqual(fromSVG(toSVG(moved)).objects, [{ ...path, tx: 11.5, ty: -7.25 }])
})

test('unsupported SVG content and invalid model fields fail validation', () => {
  for (const body of ['<script/>', '<foreignObject/>', '<image/>', '<circle fill="url(#x)"/>']) {
    assert.throws(() => fromSVG('<svg>' + body + '</svg>'), body)
  }
  for (const invalid of [{ tx: Infinity }, { ty: NaN }, { tx: '12' }, { id: 'bad id' }, { stroke: 'url(#x)' }, { r: -1 }]) {
    assert.throws(() => toSVG(drawing({ ...circle, ...invalid })))
  }
  for (const d of ['', 'M0 0 L20 30!', 'M' + '0 '.repeat(25001)]) {
    assert.throws(() => toSVG(drawing({ ...path, d })))
  }
})

// Simulate only the host's versioned filesystem. Use the plugin for all SVG I/O.
const file = '作品/西瓜.svg'
function workspace() {
  const entries = new Map()
  const writes = []
  let revision = 0
  const fs = {
    resolve: (name, options) => posix.resolve(options?.cwd ?? '/', name),
    contains: (root, name) => name.startsWith(root + '/'),
    async stat(name) {
      const entry = entries.get(name)
      if (!entry) throw Object.assign(new Error('missing'), { code: 'FS_NOT_FOUND' })
      return { type: 'file', size: entry.bytes.length, version: entry.version }
    },
    async readBytes(name) { return entries.get(name).bytes },
    async writeText(name, svg, condition) {
      writes.push({ name, condition })
      const current = entries.get(name)
      if (condition.kind === 'createIfAbsent' ? current : !current || current.version !== condition.version) {
        throw new Error('concurrent write')
      }
      const version = 'v' + ++revision
      entries.set(name, { bytes: Buffer.from(svg), version })
      return { version }
    }
  }
  const ctx = { fs, workspaceFiles: { scopeOf: async sid => sid === 's' ? { workspaceRoot: '/work' } : null } }
  return { fs, entries, writes,
    save: (doc, version, name = file) => writeDrawing(ctx, 's', name, doc, version),
    open: (name = file) => readDrawing(ctx, 's', name) }
}

test('one-to-many replacement persists in order and retains neighboring objects', async () => {
  const w = workspace()
  const before = drawing(label, circle, { ...path, id: 'other' })
  const first = await w.save(before)
  const loaded = await w.open()
  assert.deepEqual(loaded.document, before)
  assert.equal(loaded.version, first.version)
  const after = drawing(label, { ...circle, id: 'melon' }, path, before.objects[2])
  const second = await w.save(after, loaded.version)
  assert.notEqual(second.version, first.version)
  assert.deepEqual((await w.open()).document, after)
  assert.deepEqual(w.writes, [
    { name: '/work/' + file, condition: { kind: 'createIfAbsent' } },
    { name: '/work/' + file, condition: { kind: 'replaceIfVersion', version: first.version } }
  ])
})

test('invalid replacement batch never writes a partial drawing', async () => {
  const w = workspace()
  const before = drawing(circle, label)
  const { version } = await w.save(before)
  for (const invalid of [path, { ...path, id: label.id }, { ...circle, r: -1 }]) {
    await assert.rejects(w.save(drawing(path, invalid, label), version))
    assert.equal(w.writes.length, 1)
    assert.deepEqual((await w.open()).document, before)
  }
})

test('existing, stale and deleted file conflicts leave the latest state intact', async () => {
  const w = workspace()
  const first = await w.save(drawing(circle))
  const latest = await w.save(drawing(path), first.version)
  await assert.rejects(w.save(drawing(label)))
  await assert.rejects(w.save(drawing(label), first.version))
  assert.deepEqual((await w.open()).document, drawing(path))
  w.entries.clear()
  await assert.rejects(w.save(drawing(label), latest.version))
  assert.equal(w.entries.size, 0)
  assert.equal(w.writes.length, 2)
})

test('rejects a version change during read', async () => {
  const w = workspace()
  const first = await w.save(drawing(circle))
  const read = w.fs.readBytes
  w.fs.readBytes = async name => {
    const bytes = await read(name)
    await w.save(drawing(path), first.version)
    return bytes
  }
  await assert.rejects(w.open(), /变化|冲突|版本/)
  w.fs.readBytes = read
  assert.deepEqual((await w.open()).document, drawing(path))
})

test('invalid workspace paths are rejected before storage access', async () => {
  const w = workspace()
  let stats = 0
  const stat = w.fs.stat
  w.fs.stat = name => { stats++; return stat(name) }
  for (const name of ['../x.svg', '..\\x.svg', '/work-other/x.svg', 'x.txt', 'bad\0.svg']) {
    await assert.rejects(w.open(name))
    await assert.rejects(w.save(drawing(circle), undefined, name))
  }
  assert.equal(stats, 0)
  assert.equal(w.writes.length, 0)
})

test('invalid UTF-8 and oversized files fail before import', async () => {
  const w = workspace()
  await w.save(drawing(label))
  const entry = w.entries.get('/work/' + file)
  entry.bytes = Buffer.concat([entry.bytes, Buffer.from([0xff])])
  await assert.rejects(w.open())
  entry.bytes = Buffer.alloc(5 * 1024 * 1024 + 1)
  let reads = 0
  w.fs.readBytes = async () => { reads++; return entry.bytes }
  await assert.rejects(w.open())
  assert.equal(reads, 0)
})

test('atomic create and replace preconditions also protect the stat-to-write window', async () => {
  for (const replace of [false, true]) {
    const w = workspace()
    const initial = replace ? await w.save(drawing(circle)) : undefined
    const write = w.fs.writeText
    const rival = { bytes: Buffer.from(toSVG(drawing(label))), version: 'rival-version' }
    w.fs.writeText = async (name, svg, condition) => {
      w.entries.set(name, rival)
      return write(name, svg, condition)
    }
    await assert.rejects(w.save(drawing(path), initial?.version), /concurrent write/)
    assert.equal(w.entries.get('/work/' + file), rival)
    assert.deepEqual((await w.open()).document, drawing(label))
  }
})

test('control characters and Windows absolute paths never reach storage', async () => {
  const w = workspace()
  for (const name of ['bad' + String.fromCharCode(0) + '.svg', 'bad\n.svg', 'C:\\temp\\x.svg', '\\\\host\\share\\x.svg']) {
    await assert.rejects(w.save(drawing(circle), undefined, name))
    await assert.rejects(w.open(name))
  }
  assert.equal(w.writes.length, 0)
})

test('storage failures propagate without retrying as an unconditional overwrite', async () => {
  const w = workspace()
  const { version } = await w.save(drawing(circle))
  const expected = new Error('disk full')
  let calls = 0
  w.fs.writeText = async () => { calls++; throw expected }
  await assert.rejects(w.save(drawing(path), version), error => error === expected)
  assert.equal(calls, 1)
  assert.deepEqual((await w.open()).document, drawing(circle))
  w.fs.stat = async () => { throw Object.assign(new Error('denied'), { code: 'FS_PERMISSION_DENIED' }) }
  await assert.rejects(w.save(drawing(path), version), /denied/)
  assert.equal(calls, 1)
})

test('asynchronous containment denial stops reads and writes before stat', async () => {
  const w = workspace()
  const checked = []
  w.fs.contains = async (root, name) => { checked.push([root, name]); return false }
  w.fs.stat = async () => assert.fail('out-of-workspace target reached stat')
  await assert.rejects(w.open(), /工作区/)
  await assert.rejects(w.save(drawing(circle)), /工作区/)
  assert.deepEqual(checked, [['/work', '/work/' + file], ['/work', '/work/' + file]])
  assert.equal(w.writes.length, 0)
})

test('backslash traversal, drive-relative and network paths fail before resolution', async () => {
  const w = workspace()
  w.fs.resolve = () => assert.fail('invalid path reached resolve')
  for (const name of ['a/../x.svg', 'a\\..\\x.svg', 'C:x.svg', '//server/share/x.svg', '/x.svg', 'x.svg:stream', '', null, 12]) {
    await assert.rejects(w.open(name), /工作区/)
    await assert.rejects(w.save(drawing(circle), undefined, name), /工作区/)
  }
})

test('a valid nested Unicode path and uppercase extension retain exact identity', async () => {
  const w = workspace()
  const name = '画稿/夏天 西瓜.SVG'
  const saved = await w.save(drawing(label), undefined, name)
  assert.equal(saved.path, name)
  const loaded = await w.open(name)
  assert.equal(loaded.path, name)
  assert.equal(loaded.version, saved.version)
  assert.deepEqual(loaded.document, drawing(label))
  assert.equal(w.writes[0].name, '/work/' + name)
})

test('short reads and files becoming directories cannot be accepted as stable reads', async () => {
  for (const change of ['short', 'directory']) {
    const w = workspace()
    await w.save(drawing(circle))
    const read = w.fs.readBytes
    const stat = w.fs.stat
    w.fs.readBytes = async name => {
      const bytes = await read(name)
      if (change === 'directory') w.fs.stat = async name => ({ ...await stat(name), type: 'directory' })
      return change === 'short' ? bytes.subarray(0, bytes.length - 1) : bytes
    }
    await assert.rejects(w.open(), /变化/)
    assert.equal(w.writes.length, 1)
  }
})

test('directories are never read or overwritten even with a matching version', async () => {
  const w = workspace()
  const { version } = await w.save(drawing(circle))
  const stat = w.fs.stat
  w.fs.stat = async name => ({ ...await stat(name), type: 'directory' })
  w.fs.readBytes = async () => assert.fail('directory reached readBytes')
  await assert.rejects(w.open())
  await assert.rejects(w.save(drawing(path), version))
  await assert.rejects(w.save(drawing(path)))
  assert.equal(w.writes.length, 1)
})

test('嵌套空循环和重复文字受累计预算约束',()=>{
 const repeat=(count,...ops)=>({repeat:{count,ops}})
 assert.throws(()=>expandProgram({ops:[repeat(500,repeat(500))]}),{code:'PROGRAM_LIMIT'})
 const label={type:'text',x:1,y:1,text:'字'.repeat(10000)}
 assert.equal(expandProgram({ops:[repeat(20,label)]}).length,20)
 assert.throws(()=>expandProgram({ops:[repeat(21,label)]}),{code:'PROGRAM_LIMIT'})
})
