/* global __MEOW_STYLE__, MSM_HOST, require */
import {createElement} from 'react'

let style
export function activate(ctx){
  style=document.createElement('style')
  style.textContent=__MEOW_STYLE__
  document.head.appendChild(style)
  const screen=initial=>function EditorScreen(){
    const {App}=require('./App.jsx')
    return createElement(App,{ctx,sdk:MSM_HOST.sdk,initial})
  }
  ctx.registerPage({id:'meow.editor.workbench',title:'编辑器',menu:{label:'编辑器',icon:'chart',order:42},component:screen(null)})
  ctx.registerMediaAction({id:'meow.editor.open',label:'影像编辑器',order:5,when:{fileTypes:['image','video'],minFiles:1,maxFiles:5000},
    run:files=>{ctx.ui.openOverlay({title:'影像编辑器',size:'lg',component:screen(files)})}})
}
export function deactivate(){
  style?.remove();style=null
  for(const host of document.querySelectorAll('.me-portal-root'))if(!host.childElementCount)host.remove()
}
