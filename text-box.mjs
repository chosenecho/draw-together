// x/y are the first SVG baseline, including for legacy text objects.
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi))
export const baseline = (size) => 6 + size * 1.06
export const font = 'system-ui, Microsoft YaHei, sans-serif'
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
let context
export function wrap(text, size, width) {
  context ??= globalThis.document?.createElement?.('canvas')?.getContext?.('2d')
  if (context) {
    context.font = '500 ' + size + 'px ' + font
    context.fontKerning = 'none'
  }
  const widths = new Map(),
    breaks = []
  let used = 0
  for (const { segment, index } of segmenter.segment(text)) {
    if (segment === '\n') {
      used = 0
      continue
    }
    if (!widths.has(segment)) widths.set(segment, context?.measureText?.(segment).width ?? size)
    const advance = widths.get(segment)
    if (used && used + advance > width - 20 + 0.05) {
      breaks.push(index)
      used = 0
    }
    used += advance
  }
  return breaks
}
export function rows(o) {
  const lines = []
  let start = 0
  for (const end of [...(o.wraps ?? []), o.text.length]) {
    for (const [i, text] of o.text.slice(start, end).split('\n').entries()) {
      lines.push({ text, hard: i > 0, x: o.x, y: o.y + lines.length * (o.fontSize ?? 28) * 1.3 })
    }
    start = end
  }
  return lines
}
export function bounds(o) {
  const size = o.fontSize ?? 28
  return {
    left: o.x + (o.tx ?? 0) - 10,
    top: o.y + (o.ty ?? 0) - baseline(size),
    width: o.width ?? Math.max(200, 20 + size * o.text.length),
    height: o.height ?? Math.ceil(size * 1.3 + 13),
  }
}
export function layout(doc, b) {
  const { fontSize: size, text } = b
  const width = Math.min(doc.width, Math.max(b.width, 64, size + 21))
  const wraps = wrap(text, size, width)
  const need = Math.ceil(13 + (text.split('\n').length + wraps.length) * size * 1.3)
  const height = Math.min(doc.height, Math.max(40, b.want, need))
  return {
    ...b,
    width,
    height,
    wraps,
    overflow: need > doc.height || size + 20 > width,
    left: clamp(b.left, 0, doc.width - width),
    top: clamp(b.top, 0, doc.height - height),
  }
}
export function adjust(b, dir, dx, dy) {
  if (dir === 'move') return { ...b, left: b.left + dx, top: b.top + dy }
  const x = clamp(dx, -Infinity, b.width - Math.max(64, b.fontSize + 21)),
    y = Math.min(dy, b.height - 40)
  return {
    ...b,
    ...(dir.includes('w')
      ? { left: b.left + x, width: b.width - x }
      : dir.includes('e')
        ? { width: b.width + dx }
        : {}),
    ...(dir.includes('n')
      ? { top: b.top + y, want: b.height - y }
      : dir.includes('s')
        ? { want: b.height + dy }
        : {}),
  }
}
export function editedObjects(doc, b, remove = false) {
  if (remove || !b.text.trim()) return b.old ? doc.objects.filter((o) => o.id !== b.id) : doc.objects
  const { id, old, text, fill, width, height, fontSize, wraps } = b
  const next = {
    ...(old ?? { id, type: 'text', stroke: 'none', strokeWidth: 0 }),
    text,
    fill,
    width,
    height,
    fontSize,
    wraps,
    x: b.left + 10 - (old?.tx ?? 0),
    y: b.top + baseline(fontSize) - (old?.ty ?? 0),
  }
  if (old?.fill !== fill) delete next.gradient
  if (!old) return [...doc.objects, next]
  if (['left', 'top', 'width', 'height', 'fontSize', 'fill', 'text'].every((k) => b[k] === b.initial[k]))
    return doc.objects
  return doc.objects.map((o) => (o.id === id ? next : o))
}
