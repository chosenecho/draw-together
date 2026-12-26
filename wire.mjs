import {createTypertRemoteInfo} from '@deepseek-ai/dsh-typert-protocol/remote-info'
import {z} from 'zod'
const codec={mode:'strict',typeSymbol:'string',create:()=>z.string(),jsonSchema:{type:'string'}}
const base={service:'drawingWorks',invocation:{kind:'direct'},description:'Drawing session',result:codec,sourceLocation:{file:'service.ts',line:1,column:1}}
export const remote=createTypertRemoteInfo({package:'dsh-drawing-together',methods:{
 'drawingWorks/request':{...base,parameters:[{name:'body',source:'json',codec,strictCodec:codec}]},
 'drawingWorks/watch':{...base,parameters:[{name:'body',source:'json',codec,strictCodec:codec}],mode:'stream',cancellation:{parameter:'signal'}}
}},z)
export const TYPERT={package:'dsh-drawing-together',face:'host',schemas:[],get invocations(){return remote.descriptors},model:{services:[],events:[],objects:[]}}
