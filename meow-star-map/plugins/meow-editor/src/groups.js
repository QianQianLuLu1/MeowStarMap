export function groupIdentical(items){
  const groups=new Map()
  for(const {id,digest} of items){
    if(!digest)continue
    if(!groups.has(digest))groups.set(digest,[])
    groups.get(digest).push({id})
  }
  return [...groups.values()].filter(row=>row.length>1)
}
function ones(v){
  v-=(v>>>1)&0x55555555
  v=(v&0x33333333)+((v>>>2)&0x33333333)
  return (((v+(v>>>4))&0x0f0f0f0f)*0x01010101)>>>24
}
// A BK tree of representatives bounds searches by Hamming distance. Avoid
// chaining nearly identical pairs into a group with unrelated endpoints.
export function similarityIndex(limit=8){
  const groups=[]
  let root
  function add(item){
    if(!item.hash)return
    const hi=parseInt(item.hash.slice(0,8),16),lo=parseInt(item.hash.slice(8),16)
    const stack=root?[root]:[]
    let best,dist=limit+1
    while(stack.length){
      const node=stack.pop()
      const d=ones(hi^node.hi)+ones(lo^node.lo)
      if(d<dist){
        for(const g of node.groups){
          const color=item.mean&&g.item.mean?Math.max(...item.mean.map((c,i)=>Math.abs(c-g.item.mean[i]))):0
          if(color<=(item.flat||g.item.flat?15:90)){best=g;dist=d;break}
        }
      }
      if(!dist)break
      for(const [step,next] of node.edges)if(Math.abs(step-d)<dist)stack.push(next)
    }
    if(best){best.items.push({id:item.id,distance:dist});return}
    const group={item,items:[{id:item.id,distance:0}]}
    groups.push(group)
    const next={hi,lo,edges:new Map(),groups:[group]}
    if(!root){root=next;return}
    let node=root
    for(;;){
      const d=ones(hi^node.hi)+ones(lo^node.lo)
      if(!d){node.groups.push(group);return}
      if(!node.edges.has(d)){node.edges.set(d,next);return}
      node=node.edges.get(d)
    }
  }
  return {add,results:()=>groups.filter(g=>g.items.length>1).map(g=>g.items)}
}
export function groupSimilar(items,limit){
  const index=similarityIndex(limit)
  for(const item of items)index.add(item)
  return index.results()
}
