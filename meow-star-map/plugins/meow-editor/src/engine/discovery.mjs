import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {imageInput} from './inspect.mjs'

// Compute the low-frequency 8 x 8 block of the 32 x 32 DCT.
const n=32, cos=Array.from({length:8},(_,k)=>Array.from({length:n},(_,i)=>Math.cos((i+.5)*k*Math.PI/n)))
export async function imageSignature(path){
  const input=await imageInput(path)
  const rgb=await input.autoOrient().flatten({background:'#fff'}).toColourspace('srgb')
    .resize(n,n,{fit:'fill'}).raw().toBuffer()
  const sums=[0,0,0], rows=new Float64Array(n*8)
  let sum=0,square=0
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=3*(y*n+x)
    for(let c=0;c<3;c++)sums[c]+=rgb[i+c]
    const gray=.299*rgb[i]+.587*rgb[i+1]+.114*rgb[i+2]
    sum+=gray;square+=gray*gray
    for(let k=0;k<8;k++)rows[y*8+k]+=gray*cos[k][x]
  }
  const values=[]
  for(let v=0;v<8;v++)for(let u=0;u<8;u++){
    let value=0
    for(let y=0;y<n;y++)value+=cos[v][y]*rows[y*8+u]
    values.push(value)
  }
  // Median of AC coefficients reduces the influence of exposure.
  const median=values.slice(1).sort((a,b)=>a-b)[31]
  const hash=values.reduce((a,v)=>(a<<1n)|BigInt(v>median),0n).toString(16).padStart(16,'0')
  return {hash,mean:sums.map(c=>Math.round(c/(n*n))),flat:square/(n*n)-(sum/(n*n))**2<9}
}

export async function fileDigest(path){
  const h=createHash('sha256')
  for await(const bytes of createReadStream(path))h.update(bytes)
  return {digest:h.digest('hex')}
}
