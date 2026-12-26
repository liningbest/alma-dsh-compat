const id = crypto.randomUUID().slice(0,12)
let calls = 0
export function apply(ctx) {
 ctx.tools.register({
  name:'memory_check',description:'Return this in-memory instance ID and invocation count. No arguments.',
  parameters:{type:'object',properties:{},additionalProperties:false},
  execute(){return 'instance='+id+',calls='+(++calls)}
 })
}
