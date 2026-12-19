import test from 'node:test'
import assert from 'node:assert/strict'
import {createDocument,fromSVG,toSVG,validateDocument} from './model.mjs'
import {expandProgram} from './program.mjs'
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

test('gradient validation enforces stop count, ordering, coordinates, fill and references',()=>{
 const base={id:'g',type:'rect',x:0,y:0,width:10,height:10,stroke:'none',fill:'none',strokeWidth:0}
 const stops=[{offset:0,color:'#000'},{offset:1,color:'#fff'}]
 const gradient=(over={})=>({type:'linear',x1:0,y1:0,x2:1,y2:0,stops,...over})
 const doc=g=>({...createDocument(),objects:[{...base,gradient:g}]})
 const svg=toSVG(doc(gradient({x1:0,y1:0,x2:0,y2:1})))
 for(const invalid of [
  gradient({type:'conic'}),
  gradient({stops:[]}),
  gradient({stops:[{offset:0,color:'#000'}]}),
  gradient({stops:Array.from({length:17},(_,i)=>({offset:i/16,color:'#000'}))}),
  gradient({stops:[{offset:.5,color:'#000'},{offset:.2,color:'#fff'}]}),
  gradient({stops:[{offset:-.1,color:'#000'},{offset:1,color:'#fff'}]}),
  gradient({stops:[{offset:0,color:'#000'},{offset:1.1,color:'#fff'}]}),
  gradient({stops:[{offset:0,color:'red'},{offset:1,color:'#fff'}]}),
  gradient({x1:-.1}),gradient({x2:1.1}),gradient({x1:Infinity}),
  gradient({type:'radial',cx:.5,cy:.5,r:1.2}),
 ])assert.throws(()=>toSVG(doc(invalid)),'gradient should be rejected')
 const many=Array.from({length:16},(_,i)=>({offset:i/15,color:'#0a0'}))
 assert.doesNotThrow(()=>toSVG(doc(gradient({type:'radial',cx:.5,cy:.5,r:.6,stops:many}))))
 assert.throws(()=>toSVG({...createDocument(),objects:[{...base,fill:'#fff',gradient:gradient()}]}),/渐变无效/)
 // A gradient reference must resolve to a unique in-file definition; external/unknown/missing ones fail.
 assert.throws(()=>fromSVG('<svg><rect id="x" x="0" y="0" width="10" height="10" fill="url(#dsh-gradient-nope)"/></svg>'),/渐变引用无效/)
 const def=/<linearGradient[\s\S]*?<\/linearGradient>/.exec(svg)?.[0]
 assert.ok(def)
 assert.throws(()=>fromSVG(svg.replace('</defs>',def+'</defs>')),/渐变内容无效/)
 assert.throws(()=>fromSVG(svg.replace('gradientUnits="objectBoundingBox"','gradientUnits="userSpaceOnUse"')),/渐变标识无效/)
 assert.throws(()=>fromSVG(svg.replace(/<stop offset="0"[^>]*\/>/,'<stop offset="0" stop-color="url(#x)"/>')),/SVG 渐变定义无效|渐变色标无效/)
})

test('hostile SVG never executes, never injects markup, and stays inside the flat editable subset',()=>{
 const text='</text><script>alert(1)</script>&"\'<img src=x onerror=alert(1)>'
 const d=createDocument()
 d.objects.push({id:'safe-text',type:'text',x:10,y:20,text,stroke:'none',fill:'#222222',strokeWidth:0},{id:'safe-line',type:'line',x:0,y:0,x2:10,y2:10,stroke:'#000000',fill:'none',strokeWidth:1})
 const svg=toSVG(d)
 assert.equal(svg.includes('<script>'),false)
 assert.equal(svg.includes('<img'),false)
 assert.equal(svg.includes('</text><script'),false)
 assert.ok(svg.includes('&lt;/text&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;&quot;'))
 const decoded=fromSVG(svg)
 assert.equal(decoded.objects[0].text,text,'escaped text roundtrips byte-for-byte as literal text')
 assert.deepEqual([decoded.objects[1].x,decoded.objects[1].y,decoded.objects[1].x2,decoded.objects[1].y2],[0,0,10,10])
 for(const xml of [
  '<!DOCTYPE svg><svg/>',
  '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg><text x="1" y="1">&xxe;</text></svg>',
  '<svg onload="alert(1)"><circle cx="1" cy="1" r="1"/></svg>',
  '<svg><circle id="x" cx="1" cy="1" r="1" onclick="alert(1)"/></svg>',
  '<svg><circle cx="1" cy="1" r="1" style="fill:url(https://evil.invalid/x)"/></svg>',
  '<svg><a href="javascript:alert(1)"><circle cx="1" cy="1" r="1"/></a></svg>',
  '<svg><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject></svg>',
  '<svg><style>circle{fill:url(https://evil.invalid/x)}</style><circle cx="1" cy="1" r="1"/></svg>',
  '<svg><image href="https://evil.invalid/x.png"/></svg>',
  '<svg><script>alert(1)</script><circle cx="1" cy="1" r="1"/></svg>',
  '<svg><circle cx="1" cy="1" r="1" fill="url(https://evil.invalid/x)"/></svg>',
  '<svg><circle cx="1" cy="1" r="1" fill="url(#dsh-gradient-missing)"/></svg>',
  '<svg><text x="1" y="1">&#x3c;script&#x3e;alert(1)&#x3c;/script&#x3e;</text></svg>',
  '<svg><text x="1" y="1">bad\u0001text</text></svg>',
  '<svg><text x="1" y="1"><script>alert(1)</script></text></svg>',
  '<svg><text x="1" y="1">&unknown;</text></svg>',
  '<svg><text x="1" y="1">x</text><script>alert(1)</script></svg>',
 ])assert.throws(()=>fromSVG(xml),xml)
 // Attribute values are generated only from validated numbers/colours/ids, never raw text.
 for(const invalid of [{id:'x" onload="alert(1)'},{stroke:'url(https://evil.invalid/x)'},{fill:'" onload="alert(1)'}])
  assert.throws(()=>toSVG({...d,objects:[{...d.objects[1],...invalid}]}))
 for(const badText of ['bad\u0000text','bad\ud800text','字'.repeat(10001)])
  assert.throws(()=>toSVG({...createDocument(),objects:[{id:'t',type:'text',x:1,y:1,text:badText,stroke:'none',fill:'#222222',strokeWidth:0}]}),/文字对象无效/)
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

test('program validation rejects malformed ops and enforces size, depth, object and value limits',()=>{
 const circle={type:'circle',x:1,y:1,r:1}
 const repeat=(count,ops=[])=>({repeat:{count,ops}})
 const nested=n=>n===0?circle:{repeat:{count:1,ops:[nested(n-1)]}}
 for(const [program,pattern] of [
  [null,/程序必须包含 ops 数组/],
  [{},/程序必须包含 ops 数组/],
  [{ops:[]},/程序没有生成绘画对象/],
  [{ops:[{x:1}]},/缺少 type/],
  [{ops:[42]},/绘画操作无效/],
  [{ops:[repeat(2,[{type:'circle',x:{random:[2,1]},y:1,r:1}])]},/random 范围无效/],
  [{ops:[{type:'circle',x:{random:[0]},y:1,r:1}]},/不支持的绘画值/],
  [{ops:[{type:'circle',x:{random:[0,Infinity]},y:1,r:1}]},/random 范围无效/],
  [{ops:[repeat(-1,[circle])]},/repeat 参数无效/],
  [{ops:[repeat(1.5,[circle])]},/repeat 参数无效/],
  [{ops:[repeat(501,[circle])]},/repeat 参数无效/],
  [{ops:[{repeat:{count:2,step:{x:'bad'},ops:[circle]}}]},/repeat 位移无效/],
  [{ops:Array.from({length:5001},()=>circle)},/绘画操作过多/],
  [{ops:[circle],pad:'x'.repeat(1_000_000)},/绘画程序超过 1 MB/],
 ])assert.throws(()=>expandProgram(program),pattern,JSON.stringify(program)?.slice(0,120))
 assert.equal(expandProgram({ops:[nested(6)]}).length,1,'six nested repeats are allowed')
 assert.throws(()=>expandProgram({ops:[nested(7)]}),/程序嵌套层级无效/)
 assert.throws(()=>expandProgram({ops:[repeat(0,[circle])]}),/程序没有生成绘画对象/)
 const wide={type:'circle',x:1,y:1,r:1}
 for(let i=0;i<22;i++)wide['extra'+i]=i
 assert.throws(()=>expandProgram({ops:[wide]}),{code:'PROGRAM_LIMIT'})
 const full={ops:[repeat(500,[repeat(10,[circle])])]}
 assert.equal(expandProgram(full).length,5000,'5000 generated objects are allowed')
 assert.throws(()=>expandProgram({ops:[circle,repeat(500,[repeat(10,[circle])])]}),/绘画对象超过 5000 个/)
})

test('program aggregate gradient stops and expanded work are bounded',()=>{
 const stops=Array.from({length:16},(_,i)=>({offset:i/15,color:'#0a0'}))
 const gradientOp={type:'rect',x:0,y:0,width:10,height:10,stroke:'none',fill:'none',strokeWidth:0,gradient:{type:'linear',stops}}
 // 16 stops per object crosses the 16,000 cumulative stop budget after 1,001 objects.
 assert.throws(()=>expandProgram({ops:[{repeat:{count:500,ops:[{repeat:{count:3,ops:[gradientOp]}}]}}]}),{code:'PROGRAM_LIMIT'})
 // 5,000 paths of 400 chars stay inside the path-character budget but exceed the 3,000,000 work budget.
 const longPath=('M0 0'+' L1 1'.repeat(80)).slice(0,400)
 assert.equal(longPath.length,400)
 const pathOp={type:'path',d:longPath,stroke:'none',fill:'#fff'}
 assert.throws(()=>expandProgram({ops:[{repeat:{count:500,ops:[{repeat:{count:10,ops:[pathOp]}}]}}]}),{code:'PROGRAM_LIMIT'})
})

import { posix } from 'node:path'
import { readDrawing, writeDrawing, listDrawings } from './files.mjs'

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

test('oversized SVG output is rejected before any write',async()=>{
 const w=workspace()
 const d='M0 0'+' L1 1'.repeat(8000) // 40,005 chars, inside the per-path limit
 const doc=drawing(...Array.from({length:140},(_,i)=>({...path,id:'p'+i,d})))
 assert.ok(Buffer.byteLength(toSVG(doc))>5*1024*1024)
 await assert.rejects(w.save(doc),/SVG 文件超过 5 MiB/)
 assert.equal(w.writes.length,0)
 assert.equal(w.entries.size,0)
})

test('empty file version is treated as create-if-absent and never overwrites an existing file',async()=>{
 const w=workspace()
 const first=await w.save(drawing(circle))
 for(const version of ['',null,undefined]){
  await assert.rejects(w.save(drawing(path),version),/已存在/)
  assert.deepEqual((await w.open()).document,drawing(circle))
 }
 assert.equal(w.writes.length,1)
 assert.equal((await w.open()).version,first.version)
})

test('listDrawings walks workspace SVGs, skips hidden, oversized and unreadable entries, and sorts by modification time',async()=>{
 const entries=new Map(),dirs=new Map()
 const put=(name,svg,extra={})=>entries.set(name,{bytes:Buffer.from(svg),version:'v-'+name,...extra})
 put('/work/old.svg',toSVG(drawing(circle)))
 put('/work/new.SVG',toSVG(drawing(path)))
 put('/work/nested/deep.svg',toSVG(drawing(label)))
 put('/work/broken.svg','<svg><script>alert(1)</script></svg>')
 entries.set('/work/huge.svg',{bytes:Buffer.alloc(0),version:'huge'})
 const entry=(name,extra={})=>({name,type:'file',target:'/work/'+name,size:entries.get('/work/'+name)?.bytes.length??10,mtimeMs:100,...extra})
 dirs.set('/work',[
  entry('old.svg'),
  entry('new.SVG',{mtimeMs:300}),
  entry('broken.svg',{mtimeMs:250}),
  entry('missing.svg',{mtimeMs:50}),
  entry('huge.svg',{size:5*1024*1024+1,mtimeMs:400}),
  entry('notes.txt',{mtimeMs:500}),
  entry('.hidden.svg',{mtimeMs:500}),
  {name:'node_modules',type:'directory',target:'/work/node_modules'},
  {name:'outside',type:'directory',target:'/work-other'},
  {name:'nested',type:'directory',target:'/work/nested'},
 ])
 dirs.set('/work/nested',[
  entry('nested/deep.svg',{name:'deep.svg',target:'/work/nested/deep.svg',mtimeMs:200}),
  {name:'again',type:'directory',target:'/work/nested'}, // cycle back to an already visited target
  {name:'escape.svg',type:'file',target:'/work-other/escape.svg',size:10,mtimeMs:900},
 ])
 const ctx={
  fs:{resolve:(name,options)=>posix.resolve(options?.cwd??'/',name),contains:(root,name)=>name.startsWith(root+'/'),
   async stat(name){const e=entries.get(name);if(!e)throw Object.assign(new Error('missing'),{code:'FS_NOT_FOUND'});return {type:'file',size:e.bytes.length,version:e.version}},
   async readBytes(name){return entries.get(name).bytes},
   async listDir(target,signal){signal?.throwIfAborted();return dirs.get(target)??[]}},
  workspaceFiles:{scopeOf:async()=>({workspaceRoot:'/work'})},
 }
 const result=await listDrawings(ctx,'s')
 assert.deepEqual(result.works,[
  {path:'new.SVG',modified:300},
  {path:'nested/deep.svg',modified:200},
  {path:'old.svg',modified:100},
 ])
 assert.equal(result.skipped,2,'invalid SVG and missing file are skipped and counted; oversized and non-SVG entries are ignored')
 const controller=new AbortController();controller.abort()
 await assert.rejects(listDrawings(ctx,'s',controller.signal))
 await assert.rejects(listDrawings({...ctx,workspaceFiles:{scopeOf:async()=>null}},'s'),/工作区不可用/)
})
