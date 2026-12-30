import test from 'node:test'
import assert from 'node:assert/strict'
import {createDocument,fromSVG,toSVG,validateDocument} from './model.mjs'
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
    async writeText(name, svg, options) {
      writes.push({ name, options })
      if (options.createMode !== 0o644) throw new Error('not 0o644')
      if (!options.expected && options.kind) throw Error('FS_INVALID_ARGUMENT')
      if (Object.keys(options).some(key => !['createMode', 'expected'].includes(key))) throw new Error('FS_INVALID_ARGUMENT')
      const condition = options.expected
      if (!condition?.kind) throw new Error('FS_INVALID_ARGUMENT')
      if (condition.kind === 'createIfAbsent' && Object.keys(condition).length !== 1) throw new Error('FS_INVALID_ARGUMENT')
      if (condition.kind === 'replaceIfVersion' && (typeof condition.version !== 'string' || Object.keys(condition).length !== 2)) throw new Error('FS_INVALID_ARGUMENT')
      const current = entries.get(name)
      if (condition.kind === 'createIfAbsent' && current) {
        throw new Error('concurrent write')
      }
      if (condition.kind === 'replaceIfVersion' && (!current || current.version !== condition.version)) {
        throw new Error('concurrent write')
      }
      const version = 'v' + ++revision
      entries.set(name, { bytes: Buffer.from(svg), version })
      return { version }
    }
  }
  const ctx = { fs, workspaceFiles: { scopeOf: async sid => sid === 's' ? { sessionId: sid, roots: [{ host: { kind: 'local' }, rootDir: '/work' }] } : null } }
  return { fs, entries, writes, write: (name, svg, options) => fs.writeText(name, svg, options),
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
    { name: '/work/' + file, options: { createMode: 0o644, expected: { kind: 'createIfAbsent' } } },
    { name: '/work/' + file, options: { createMode: 0o644, expected: { kind: 'replaceIfVersion', version: first.version } } }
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

test('opening misses report FS_NOT_FOUND for both thrown and undefined host stats', async () => {
  const w = workspace()
  await assert.rejects(w.open(), { code: 'FS_NOT_FOUND' })
  w.fs.stat = async () => undefined
  await assert.rejects(w.open(), { code: 'FS_NOT_FOUND' })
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
    w.fs.writeText = async (name, svg, options) => {
      w.entries.set(name, rival)
      return write(name, svg, options)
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

test('creation, replacement and deletion guards reject races without a retry', async () => {
  const name = '/work/' + file, bytes = Buffer.from(toSVG(drawing(label))), xml = value => Buffer.from(Uint8Array.from(value ?? [])).toString('utf8')
  const write = async (caseName, version, reject) => {
    const w = workspace()
    const stat = w.fs.stat, original = w.fs.writeText
    let refused
    w.fs.stat = async () => (caseName === 'missing' ? undefined : { type: 'file', version: 'stale' })
    w.fs.writeText = async (...args) => {
      if (reject) throw Object.assign(Error(reject), { code: reject })
      return original(...args)
    }
    try { await w.save(drawing(path), caseName === 'missing' ? 'v1' : version) } catch (error) { refused = error }
    assert.ok(refused)
    const statResult = await stat(name).catch(() => undefined)
    assert.equal(w.entries.has(name), statResult !== undefined)
  }
  for (const mode of ['create', 'replace']) {
    const probe = workspace()
    const original = await probe.save(drawing(circle))
    const known = mode === 'replace' ? (await probe.save(drawing(circle), original.version)).version : undefined
    const before = [...probe.entries]
    const entries = probe.entries
    const orig = probe.fs.writeText
    probe.fs.writeText = async (...args) => {
      entries.clear()
      for (const [key, val] of before) entries.set(key, { bytes: Uint8Array.from(val.bytes), version: val.version })
      entries.set(name, { bytes, version: 'rival' })
      return orig(...args)
    }
    const snapshot = () => entries.get(name)
    probe.fs.stat = async () => { const e = snapshot(); return e && { type: 'file', size: e.bytes.length, version: e.version } }
    await assert.rejects(probe.save(drawing(path), known))
    assert.equal(probe.writes.at(-1).name, name)
    assert.equal(mode === 'replace' ? before[0][1].version !== snapshot().version : before[0][1].version === snapshot().version, true)
    assert.equal(entries.size, 1, `${mode}: no extra target`)
    if (mode === 'replace') assert.deepEqual(Uint8Array.from(entries.get(name).bytes), new Uint8Array(bytes), `${mode}: loser must not overwrite`)
    for (const reason of ['FS_NOT_OBSERVED', 'FS_STALE_VERSION']) await write(reason, 'v1', reason)
  }
  await write('missing', 'v1', false)
  const gone = await write('missing', 'v1', false).then(() => true, () => false)
  assert.equal(gone, true)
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
  workspaceFiles:{scopeOf:async sessionId=>({sessionId,roots:[{host:{kind:'local'},rootDir:'/work'}]})},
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
