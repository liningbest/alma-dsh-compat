import {defineTool} from '@deepseek-ai/dsh-tools'
export const inject=['tools']
export const name='memory-check'
export function apply(ctx){
  const tag=crypto.randomUUID().slice(0,12)
  let calls=0, starts=0
  ctx.on("session/event",(session,event)=>{if(event.type==='turn/start')starts++})
  ctx.tools.register(defineTool({
    name:'memory_check',description:'Returns this in-memory instance ID and counts of live turns and invocations. No arguments.',
    parameters:{},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
    async execute(){return 'instance='+tag+',calls='+(++calls)+',turns='+starts}
  }))
}
