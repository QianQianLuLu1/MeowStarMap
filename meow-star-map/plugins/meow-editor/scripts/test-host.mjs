import {readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'

export function testHost(directory=process.env.MSM_HOST_DIR||process.env.MEOW_HOST_CLIENT_DIR||process.env.MEOW_HOST_REPO){
  const host=directory?resolve(directory):resolve(import.meta.dirname,'../../../C盘清理/.work/host301/meow-star-map')
  const {name,version}=JSON.parse(readFileSync(join(host,'package.json'),'utf8'))
  if(name!=='meow-star-map'||version!=='3.0.1'){
    throw Error('插件验收仅支持喵星图 3.0.1，请检查 MSM_HOST_DIR 或 MEOW_HOST_CLIENT_DIR。当前为 '+name+' '+version)
  }
  return host
}
