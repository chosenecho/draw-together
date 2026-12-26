var Observe = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // observe.mjs
  var observe_exports = {};
  __export(observe_exports, {
    OBSERVE_BUDGET: () => OBSERVE_BUDGET,
    observeDrawing: () => observeDrawing,
    paginate: () => paginate,
    png: () => png
  });

  // text-box.mjs
  var font = "system-ui, Microsoft YaHei, sans-serif";
  var segmenter = new Intl.Segmenter(void 0, { granularity: "grapheme" });
  function rows(o) {
    const lines = [];
    let start = 0;
    for (const end of [...o.wraps ?? [], o.text.length]) {
      for (const [i, text] of o.text.slice(start, end).split("\n").entries()) {
        lines.push({ text, hard: i > 0, x: o.x, y: o.y + lines.length * (o.fontSize ?? 28) * 1.3 });
      }
      start = end;
    }
    return lines;
  }

  // model.mjs
  var TYPES = /* @__PURE__ */ new Set(["circle", "rect", "line", "path", "text"]);
  var LIMIT = 1e4;
  function validPath(path) {
    if (typeof path !== "string" || path.length > 5e4 || !/^[ \t\r\n]*[Mm]/.test(path)) return false;
    const arity = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
    const number = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
    let i = 0;
    function whitespace() {
      while (i < path.length && /[ \t\r\n]/.test(path[i])) i++;
    }
    whitespace();
    while (i < path.length) {
      const command = path[i++].toLowerCase();
      if (!Object.hasOwn(arity, command)) return false;
      whitespace();
      if (command === "z") continue;
      let first = true;
      do {
        for (let j = 0; j < arity[command]; j++) {
          if (!first && path[i] === ",") {
            i++;
            whitespace();
          }
          first = false;
          if (command === "a" && (j === 3 || j === 4)) {
            if (path[i] !== "0" && path[i] !== "1") return false;
            i++;
          } else {
            number.lastIndex = i;
            const token = number.exec(path);
            if (!token || !Number.isFinite(Number(token[0]))) return false;
            i = number.lastIndex;
          }
          whitespace();
        }
      } while (i < path.length && !/[a-z]/i.test(path[i]));
    }
    return true;
  }
  function validateDocument(doc) {
    if (!doc || !Number.isInteger(doc.width) || !Number.isInteger(doc.height) || doc.width < 100 || doc.height < 100 || doc.width > 1e4 || doc.height > 1e4 || !Array.isArray(doc.objects) || doc.objects.length > LIMIT) throw Error("\u753B\u5E03\u6570\u636E\u65E0\u6548");
    const ids = /* @__PURE__ */ new Set();
    for (const o of doc.objects) {
      if (!o || typeof o.id !== "string" || ids.has(o.id) || !TYPES.has(o.type)) throw Error("\u5BF9\u8C61\u6807\u8BC6\u6216\u7C7B\u578B\u65E0\u6548");
      if (o.transform !== void 0) throw Error("\u8BF7\u7528 tx \u548C ty \u8868\u793A\u4F4D\u79FB");
      ids.add(o.id);
      if (!/^[\w-]{1,100}$/.test(o.id)) throw Error("\u5BF9\u8C61\u6807\u8BC6\u65E0\u6548");
      if (![o.stroke, o.fill].every((v) => typeof v === "string" && /^(none|#[a-f0-9]{3}|#[a-f0-9]{6})$/i.test(v))) throw Error("\u989C\u8272\u65E0\u6548");
      const required = { circle: ["x", "y", "r"], rect: ["x", "y", "width", "height"], line: ["x", "y", "x2", "y2"], path: [], text: ["x", "y"] }[o.type];
      if (required.some((k) => !Number.isFinite(o[k]))) throw Error("\u5BF9\u8C61\u5750\u6807\u6216\u5C3A\u5BF8\u65E0\u6548");
      if (["r", "width", "height", "rx", "fontSize"].some((k) => o[k] !== void 0 && (!Number.isFinite(o[k]) || o[k] < 0 || o[k] > 1e4))) throw Error("\u5BF9\u8C61\u5C3A\u5BF8\u65E0\u6548");
      for (const k of ["x", "y", "width", "height", "r", "x2", "y2", "tx", "ty"]) if (o[k] !== void 0 && (!Number.isFinite(o[k]) || Math.abs(o[k]) > 1e6)) throw Error("\u5BF9\u8C61\u5750\u6807\u65E0\u6548");
      if (typeof o.stroke !== "string" || typeof o.fill !== "string" || !Number.isFinite(o.strokeWidth) || o.strokeWidth < 0 || o.strokeWidth > 100) throw Error("\u5BF9\u8C61\u6837\u5F0F\u65E0\u6548");
      if (o.opacity !== void 0 && (!Number.isFinite(o.opacity) || o.opacity < 0 || o.opacity > 1)) throw Error("\u5BF9\u8C61\u900F\u660E\u5EA6\u65E0\u6548");
      if (o.gradient !== void 0) {
        const g = o.gradient;
        if (!g || typeof g !== "object" || o.fill !== "none" || !["linear", "radial"].includes(g.type) || !Array.isArray(g.stops) || g.stops.length < 2 || g.stops.length > 16) throw Error("\u6E10\u53D8\u65E0\u6548");
        const coords = g.type === "linear" ? ["x1", "y1", "x2", "y2"] : ["cx", "cy", "r"];
        if (coords.some((k) => g[k] !== void 0 && (!Number.isFinite(g[k]) || g[k] < 0 || g[k] > 1))) throw Error("\u6E10\u53D8\u5750\u6807\u65E0\u6548");
        let prior = -1;
        for (const stop of g.stops) {
          if (!stop || !Number.isFinite(stop.offset) || stop.offset < prior || stop.offset < 0 || stop.offset > 1 || typeof stop.color !== "string" || !/^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(stop.color)) throw Error("\u6E10\u53D8\u8272\u6807\u65E0\u6548");
          prior = stop.offset;
        }
      }
      if (o.type === "path" && !validPath(o.d)) throw Error("\u81EA\u7531\u7EBF\u6761\u65E0\u6548");
      if (o.type === "text" && (typeof o.text !== "string" || o.text.length > 1e4 || /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]/u.test(o.text))) throw Error("\u6587\u5B57\u5BF9\u8C61\u65E0\u6548");
      if (o.type === "text" && o.wraps !== void 0) {
        if (!Array.isArray(o.wraps) || !o.width || !o.height || !o.fontSize || o.wraps.length > o.text.length || o.wraps.some((n, i) => !Number.isInteger(n) || n < 1 || n >= o.text.length || n <= (o.wraps[i - 1] ?? 0) || /[\udc00-\udfff]/.test(o.text[n]))) throw Error("\u6587\u5B57\u6392\u7248\u65E0\u6548");
      }
    }
    return doc;
  }
  var esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  function toSVG(doc) {
    validateDocument(doc);
    const defs = doc.objects.filter((o) => o.gradient).map((o) => {
      const g = o.gradient, coords = g.type === "linear" ? ' x1="' + (g.x1 ?? 0) + '" y1="' + (g.y1 ?? 0) + '" x2="' + (g.x2 ?? 1) + '" y2="' + (g.y2 ?? 0) + '"' : ' cx="' + (g.cx ?? 0.5) + '" cy="' + (g.cy ?? 0.5) + '" r="' + (g.r ?? 0.5) + '"';
      return "<" + (g.type === "linear" ? "linearGradient" : "radialGradient") + ' id="dsh-gradient-' + esc(o.id) + '" gradientUnits="objectBoundingBox"' + coords + ">" + g.stops.map((s) => '<stop offset="' + s.offset + '" stop-color="' + esc(s.color) + '"/>').join("") + "</" + (g.type === "linear" ? "linearGradient" : "radialGradient") + ">";
    }).join("");
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + doc.width + " " + doc.height + '" width="' + doc.width + '" height="' + doc.height + '">' + (defs ? "<defs>" + defs + "</defs>" : "") + doc.objects.map((o) => {
      const fill = o.gradient ? "url(#dsh-gradient-" + esc(o.id) + ")" : esc(o.fill), a = 'transform="translate(' + (o.tx ?? 0) + " " + (o.ty ?? 0) + ')" fill="' + fill + '" stroke="' + esc(o.stroke) + '" stroke-width="' + o.strokeWidth + '"' + (o.opacity === void 0 ? "" : ' opacity="' + o.opacity + '"') + ' stroke-linecap="round" stroke-linejoin="round"';
      if (o.type === "circle") return '<circle id="' + esc(o.id) + '" cx="' + o.x + '" cy="' + o.y + '" r="' + o.r + '" ' + a + "/>";
      if (o.type === "rect") return '<rect id="' + esc(o.id) + '" x="' + o.x + '" y="' + o.y + '" width="' + o.width + '" height="' + o.height + '" rx="' + (o.rx ?? 0) + '" ' + a + "/>";
      if (o.type === "line") return '<line id="' + esc(o.id) + '" x1="' + o.x + '" y1="' + o.y + '" x2="' + o.x2 + '" y2="' + o.y2 + '" ' + a + "/>";
      if (o.type === "path") return '<path id="' + esc(o.id) + '" d="' + esc(o.d) + '" ' + a + "/>";
      if (o.wraps) {
        const spans = rows(o).map((r) => '<tspan x="' + r.x + '" y="' + r.y + '" data-hard="' + Number(r.hard) + '">' + esc(r.text) + "</tspan>").join("");
        return '<text id="' + esc(o.id) + '" x="' + o.x + '" y="' + o.y + '" data-width="' + o.width + '" data-height="' + o.height + '" font-size="' + o.fontSize + '" font-family="' + font + '" font-weight="500" xml:space="preserve" font-kerning="none" ' + a + ">" + spans + "</text>";
      }
      return '<text id="' + esc(o.id) + '" x="' + o.x + '" y="' + o.y + '" font-size="' + (o.fontSize ?? 28) + '" font-family="sans-serif" ' + a + ">" + esc(o.text) + "</text>";
    }).join("") + "</svg>";
  }

  // observe.mjs
  var cached;
  function measure(doc) {
    const svg = new DOMParser().parseFromString(toSVG(doc), "image/svg+xml").documentElement;
    if (svg.localName !== "svg") throw Error("\u753B\u5E03 SVG \u89E3\u6790\u5931\u8D25");
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;contain:strict";
    host.attachShadow({ mode: "closed" }).append(svg);
    document.body.append(host);
    try {
      const elements = Array.from(svg.children).filter((el) => el.localName !== "defs");
      const bounds = elements.map((el, i) => {
        const o = doc.objects[i], b = el.getBBox(), pad = o.stroke === "none" ? 0 : o.strokeWidth / 2;
        const x = b.x + (o.tx ?? 0), y = b.y + (o.ty ?? 0);
        const left = Math.floor(x - pad), top = Math.floor(y - pad);
        return [left, top, Math.ceil(x + b.width + pad) - left, Math.ceil(y + b.height + pad) - top];
      });
      return { doc, svg, bounds };
    } finally {
      host.remove();
    }
  }
  function near([x, y, w, h], [a, b, c, d], gap = 0) {
    return x <= a + c + gap && a <= x + w + gap && y <= b + d + gap && b <= y + h + gap;
  }
  function mark(ctx, items, [x, y, w, h]) {
    const sx = ctx.canvas.width / w, sy = ctx.canvas.height / h, used = [];
    ctx.font = "bold 15px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const { bounds: [a, b, c, d], label } of items) {
      const px = (a + c / 2 - x) * sx, py = (b + d / 2 - y) * sy;
      const width = Math.ceil(ctx.measureText(String(label)).width) + 10;
      const left = Math.max(0, Math.min(ctx.canvas.width - width, Math.round(px - width / 2)));
      let top = Math.max(0, Math.min(ctx.canvas.height - 22, Math.round(py - 11)));
      const start = top;
      let step = 0;
      while (used.some((box) => near(box, [left, top, width, 22]))) {
        if (++step > Math.ceil(ctx.canvas.height / 24) * 2) throw Error("\u7F16\u53F7\u8FC7\u5BC6\uFF0C\u8BF7\u7F29\u5C0F\u89C2\u5BDF\u533A\u57DF\u6216\u6307\u5B9A\u5BF9\u8C61");
        top = start + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 24;
        if (top < 0 || top + 22 > ctx.canvas.height) {
          top = start;
          continue;
        }
      }
      if (top + 22 > ctx.canvas.height) throw Error("\u7F16\u53F7\u8FC7\u5BC6\uFF0C\u8BF7\u7F29\u5C0F\u89C2\u5BDF\u533A\u57DF\u6216\u6307\u5B9A\u5BF9\u8C61");
      used.push([left, top, width, 22]);
      ctx.strokeStyle = ctx.fillStyle = "#2446ab";
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(left + width / 2, top + 11);
      ctx.stroke();
      ctx.fillRect(left, top, width, 22);
      ctx.fillStyle = "#fff";
      ctx.fillText(label, left + width / 2, top + 11);
    }
  }
  var OBSERVE_BUDGET = Object.freeze({ objects: 1e3, bytes: 128 * 1024 });
  var utf8 = new TextEncoder();
  var editableFields = ["id", "type", "x", "y", "r", "width", "height", "rx", "x2", "y2", "d", "text", "fontSize", "stroke", "fill", "strokeWidth", "opacity", "gradient", "tx", "ty"];
  function editableObject(object, label, bounds) {
    const result = {};
    for (const field of editableFields) if (Object.hasOwn(object, field)) result[field] = object[field];
    result.label = label;
    result.bounds = bounds;
    return result;
  }
  function paginate(items, offset = 0, limit, budget = OBSERVE_BUDGET) {
    if (!Number.isInteger(offset) || offset < 0 || limit !== void 0 && (!Number.isInteger(limit) || limit < 1 || limit > 500)) throw Error("\u5206\u9875\u53C2\u6570\u65E0\u6548");
    if (!Number.isInteger(budget.objects) || budget.objects < 1 || !Number.isInteger(budget.bytes) || budget.bytes < 1) throw Error("\u89C2\u5BDF\u9884\u7B97\u65E0\u6548");
    const cap = Math.min(limit ?? budget.objects, budget.objects), objects = [];
    let bytes = 2;
    while (objects.length < cap && offset + objects.length < items.length) {
      const item = items[offset + objects.length], size = utf8.encode(JSON.stringify(item)).length + (objects.length ? 1 : 0);
      if (objects.length && bytes + size > budget.bytes) break;
      objects.push(item);
      bytes += size;
    }
    const nextOffset = offset + objects.length;
    return { objects, total: items.length, offset, truncated: nextOffset < items.length, nextOffset };
  }
  async function render(cache, region, labels, items) {
    const key = JSON.stringify([region, labels ? items.map((o) => o.label) : null]);
    if (cache.key === key) return cache.image;
    const [, , w, h] = region, scale = labels === null ? 1 : 1280 / Math.max(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const svg = cache.svg.cloneNode(true);
    svg.setAttribute("viewBox", region.join(" "));
    svg.setAttribute("width", canvas.width);
    svg.setAttribute("height", canvas.height);
    svg.setAttribute("preserveAspectRatio", "none");
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      if (labels) mark(ctx, items, region);
      const image = { preview: canvas.toDataURL("image/png").split(",")[1], pixels: [canvas.width, canvas.height] };
      cache.key = key;
      cache.image = image;
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function png(doc) {
    if (doc.width * doc.height > 32e6) throw Error("PNG \u5BFC\u51FA\u8D85\u8FC7 3200 \u4E07\u50CF\u7D20\u9650\u5236");
    return render(measure(doc), [0, 0, doc.width, doc.height], null, []);
  }
  async function observeDrawing(doc, args, budget = OBSERVE_BUDGET) {
    const { width, height } = doc, region = args.region ?? [0, 0, width, height];
    if (!Array.isArray(region) || region.length !== 4 || !region.every(Number.isFinite) || region[0] < 0 || region[1] < 0 || region[2] < 1 || region[3] < 1 || region[0] + region[2] > width || region[1] + region[3] > height)
      throw Error("\u89C2\u5BDF\u533A\u57DF\u8D85\u51FA\u753B\u5E03\u6216\u5C3A\u5BF8\u65E0\u6548");
    const ids = args.ids && new Set(args.ids);
    if (ids && doc.objects.filter((o) => ids.has(o.id)).length !== ids.size) throw Error("\u627E\u4E0D\u5230\u6307\u5B9A\u7684\u56FE\u5F62");
    if (cached?.doc !== doc) cached = measure(doc);
    const summary = args.full === false || !ids && args.full !== true, items = [];
    doc.objects.forEach((o, i) => {
      const bounds = cached.bounds[i];
      if (ids && !ids.has(o.id) || args.region && !near(bounds, region)) return;
      items.push(summary ? { id: o.id, type: o.type, label: i + 1, bounds } : editableObject(o, i + 1, bounds));
    });
    const page = paginate(items, args.offset ?? 0, args.limit ?? void 0, budget);
    const image = await render(cached, region, !!args.labels, items);
    return { ...image, width, height, version: doc.version ?? 0, region, ...page };
  }
  return __toCommonJS(observe_exports);
})();
