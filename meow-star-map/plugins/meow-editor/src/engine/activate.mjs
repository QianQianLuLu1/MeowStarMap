// The scheduled host shares its ESM cache with other plugins across upgrades.
// Give each installed release its own module URL without restarting the host.
let runtime
export async function activate(ctx){
  const entry=new URL('./background.mjs',import.meta.url)
  entry.searchParams.set('release',ctx.manifest.version)
  runtime=await import(entry.href)
  await runtime.activate(ctx)
}

export function deactivate(){
  const active=runtime
  runtime=undefined
  return active?.deactivate()
}
