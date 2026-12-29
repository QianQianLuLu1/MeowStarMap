// Project, preset and settings conflicts do not depend on media selections.
export function backupConflicts(view,links){
  const drafts=new Set(view.drafts),outfits=new Set(view.outfits),exports=new Set(view.localExports)
  const conflicts=[...view.conflicts]
  for(const ref of view.refs){
    const target=links[ref.id]
    if(!target)continue
    const label=ref.name+' → #'+target+' · '
    if(ref.hasDraft&&drafts.has(target))conflicts.push(label+'草稿')
    if(ref.hasOutfit&&outfits.has(target))conflicts.push(label+'套装')
    if(ref.hasExport&&exports.has(target))conflicts.push(label+'导出记录')
  }
  return conflicts
}
