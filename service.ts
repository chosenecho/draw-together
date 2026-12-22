import {Service} from '@deepseek-ai/cordis'
import {TypertRemoteService,Remote,principalOf,RemoteError} from '@deepseek-ai/dsh-typert-protocol'
import {defineDomain} from '@deepseek-ai/dsh-storage-domain'
import {z} from 'zod'
import {apply} from './index.mjs'

export default class DrawingWorks extends TypertRemoteService {
 static inject=['typert','storageDomain','workspaceFiles','fs','tools','sessions','attachments','systemPrompt']
 constructor(ctx){super(ctx,'drawingWorks')}
 async [Service.init](){
  const domain=await this.ctx.storageDomain.open(defineDomain({name:'drawing_works_v2',version:1,
   tables:{works:{valueSchema:z.object({data:z.string()})}}}))
  this.host=apply(this.ctx,domain.table('works'))
  this.ctx.effect(()=>async()=>{try{await this.host.dispose()}finally{await domain.close()}})
 }
 requireOwner(){
  if(principalOf(this.ctx.invocation)!==undefined)
   throw new RemoteError('drawingWorks/owner-only','Only the owner may access drawings',{})
 }
 @Remote('request')
 async request(body:string){
  this.requireOwner()
  try{
   if(body.length>7000000)throw Error('请求过大')
   return JSON.stringify(await this.host.request(JSON.parse(body)))
  }catch(e){return JSON.stringify({error:e.message,code:e.code})}
 }
 @Remote({mode:'stream'})
 async *watch(body:string,signal:AbortSignal){
  this.requireOwner()
  yield* this.host.watch(JSON.parse(body),signal)
 }
}
