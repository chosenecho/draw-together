var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __knownSymbol = (name, symbol) => (symbol = Symbol[name]) ? symbol : /* @__PURE__ */ Symbol.for("Symbol." + name);
var __typeError = (msg) => {
  throw TypeError(msg);
};
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
var __decoratorStart = (base) => [, , , __create(base?.[__knownSymbol("metadata")] ?? null)];
var __decoratorStrings = ["class", "method", "getter", "setter", "accessor", "field", "value", "get", "set"];
var __expectFn = (fn) => fn !== void 0 && typeof fn !== "function" ? __typeError("Function expected") : fn;
var __decoratorContext = (kind, name, done, metadata, fns) => ({ kind: __decoratorStrings[kind], name, metadata, addInitializer: (fn) => done._ ? __typeError("Already initialized") : fns.push(__expectFn(fn || null)) });
var __decoratorMetadata = (array, target) => __defNormalProp(target, __knownSymbol("metadata"), array[3]);
var __runInitializers = (array, flags, self, value) => {
  for (var i = 0, fns = array[flags >> 1], n = fns && fns.length; i < n; i++) flags & 1 ? fns[i].call(self) : value = fns[i].call(self, value);
  return value;
};
var __decorateElement = (array, flags, name, decorators, target, extra) => {
  var fn, it, done, ctx, access, k = flags & 7, s = !!(flags & 8), p = !!(flags & 16);
  var j = k > 3 ? array.length + 1 : k ? s ? 1 : 2 : 0, key = __decoratorStrings[k + 5];
  var initializers = k > 3 && (array[j - 1] = []), extraInitializers = array[j] || (array[j] = []);
  var desc = k && (!p && !s && (target = target.prototype), k < 5 && (k > 3 || !p) && __getOwnPropDesc(k < 4 ? target : { get [name]() {
    return __privateGet(this, extra);
  }, set [name](x) {
    return __privateSet(this, extra, x);
  } }, name));
  k ? p && k < 4 && __name(extra, (k > 2 ? "set " : k > 1 ? "get " : "") + name) : __name(target, name);
  for (var i = decorators.length - 1; i >= 0; i--) {
    ctx = __decoratorContext(k, name, done = {}, array[3], extraInitializers);
    if (k) {
      ctx.static = s, ctx.private = p, access = ctx.access = { has: p ? (x) => __privateIn(target, x) : (x) => name in x };
      if (k ^ 3) access.get = p ? (x) => (k ^ 1 ? __privateGet : __privateMethod)(x, target, k ^ 4 ? extra : desc.get) : (x) => x[name];
      if (k > 2) access.set = p ? (x, y) => __privateSet(x, target, y, k ^ 4 ? extra : desc.set) : (x, y) => x[name] = y;
    }
    it = (0, decorators[i])(k ? k < 4 ? p ? extra : desc[key] : k > 4 ? void 0 : { get: desc.get, set: desc.set } : target, ctx), done._ = 1;
    if (k ^ 4 || it === void 0) __expectFn(it) && (k > 4 ? initializers.unshift(it) : k ? p ? extra = it : desc[key] = it : target = it);
    else if (typeof it !== "object" || it === null) __typeError("Object expected");
    else __expectFn(fn = it.get) && (desc.get = fn), __expectFn(fn = it.set) && (desc.set = fn), __expectFn(fn = it.init) && initializers.unshift(fn);
  }
  return k || __decoratorMetadata(array, target), desc && __defProp(target, name, desc), p ? k ^ 4 ? extra : desc : target;
};
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
var __accessCheck = (obj, member, msg) => member.has(obj) || __typeError("Cannot " + msg);
var __privateIn = (member, obj) => Object(obj) !== obj ? __typeError('Cannot use the "in" operator on this value') : member.has(obj);
var __privateGet = (obj, member, getter) => (__accessCheck(obj, member, "read from private field"), getter ? getter.call(obj) : member.get(obj));
var __privateSet = (obj, member, value, setter) => (__accessCheck(obj, member, "write to private field"), setter ? setter.call(obj, value) : member.set(obj, value), value);
var __privateMethod = (obj, member, method) => (__accessCheck(obj, member, "access private method"), method);
var _watch_dec, _request_dec, _a, _init, _b;
import { Service } from "@deepseek-ai/cordis";
import { TypertRemoteService, Remote, principalOf, RemoteError } from "@deepseek-ai/dsh-typert-protocol";
import { defineDomain } from "@deepseek-ai/dsh-storage-domain";
import { z } from "zod";
import { apply } from "./index.mjs";
class DrawingWorks extends (_b = TypertRemoteService) {
  constructor(ctx) {
    super(ctx, "drawingWorks");
    __runInitializers(_init, 5, this);
  }
  async [(_a = Service.init, _request_dec = [Remote("request")], _watch_dec = [Remote({ mode: "stream" })], _a)]() {
    const domain = await this.ctx.storageDomain.open(defineDomain({
      name: "drawing_works_v2",
      version: 1,
      tables: { works: { valueSchema: z.object({ data: z.string() }) } }
    }));
    this.host = apply(this.ctx, domain.table("works"));
    this.ctx.effect(() => async () => {
      try {
        await this.host.dispose();
      } finally {
        await domain.close();
      }
    });
  }
  requireOwner() {
    if (principalOf(this.ctx.invocation) !== void 0)
      throw new RemoteError("drawingWorks/owner-only", "Only the owner may access drawings", {});
  }
  async request(body) {
    this.requireOwner();
    try {
      if (body.length > 7e6) throw Error("\u8BF7\u6C42\u8FC7\u5927");
      return JSON.stringify(await this.host.request(JSON.parse(body)));
    } catch (e) {
      return JSON.stringify({ error: e.message, code: e.code });
    }
  }
  async *watch(body, signal) {
    this.requireOwner();
    yield* this.host.watch(JSON.parse(body), signal);
  }
}
_init = __decoratorStart(_b);
__decorateElement(_init, 1, "request", _request_dec, DrawingWorks);
__decorateElement(_init, 1, "watch", _watch_dec, DrawingWorks);
__decoratorMetadata(_init, DrawingWorks);
__publicField(DrawingWorks, "inject", ["typert", "storageDomain", "workspaceFiles", "fs", "tools", "sessions", "attachments", "systemPrompt"]);
export {
  DrawingWorks as default
};
