import {useRef} from 'react'
import {useContentTransition,useMotionTokens} from './motion/react.jsx'

export function FaceBoxes({faces,visible=true}){
  const layer=useRef(null)
  const {ms}=useMotionTokens()
  // Keep detection geometry exact and animate the entire overlay once.
  useContentTransition(layer,faces,{group:'feedback',axis:'none',initial:true,visible,ms:ms.quick,decorative:true})
  return faces?.length ? <span ref={layer} className="me-face-layer">{faces.map(({x,y,w,h,score},i)=>
    <span key={i} className="me-face-box" style={{top:y*100+'%',left:x*100+'%',width:w*100+'%',height:h*100+'%'}}>
      <b>{Math.round(score*100)}%</b>
    </span>)}</span> : null
}
