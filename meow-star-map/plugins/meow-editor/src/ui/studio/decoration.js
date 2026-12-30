// A fixed coordinate system and deterministic points keep tiny swatches,
// screen previews and full-size prints in registration.
export function decoration(asset,color,edge){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=Math.min(2048,Math.max(80,Math.ceil(edge)))
  const c=canvas.getContext('2d')
  const scale=canvas.width/100
  c.scale(scale,scale)
  c.fillStyle=color
  c.strokeStyle=color
  c.lineJoin='round'
  c.lineCap='round'
  let seed=1049
  const random=()=>((seed=seed*16807%2147483647)-1)/2147483646
  const shape=(d,fill=color)=>{
    c.fillStyle=fill
    c.fill(new Path2D(d))
  }
  function star(x,y,size){
    c.save()
    c.translate(x,y)
    c.scale(size/20,size/20)
    shape('M0 -20 Q2 -2 16 0 Q2 2 0 20 Q-2 2 -16 0 Q-2 -2 0 -20')
    c.restore()
  }
  function radial(x,y,r,stops){
    const g=c.createRadialGradient(x,y,0,x,y,r)
    for(const [offset,fill] of stops)g.addColorStop(offset,fill)
    c.fillStyle=g
    c.fillRect(x-r,y-r,2*r,2*r)
  }
  switch(asset){
  case 'stars':
    star(43,54,38);star(78,24,17);star(76,79,11);star(16,23,7)
    break
  case 'blossom':
    for(let i=0;i<5;i++){
      c.save()
      c.translate(50,50);c.rotate(i*2*Math.PI/5)
      shape('M0 0 C-27 -13 -16 -43 -5 -42 L0 -36 L5 -42 C16 -43 27 -13 0 0')
      shape('M0 0 Q-7 -7 0 -28 Q7 -7 0 0','#ffffff72')
      c.restore()
    }
    c.fillStyle='#ffe49a';c.beginPath();c.arc(50,50,7,0,Math.PI*2);c.fill()
    break
  case 'bow':
    for(let i=0;i<2;i++){
      c.save()
      if(i){c.translate(100,0);c.scale(-1,1)}
      shape('M49 45 Q45 80 21 86 L24 72 L13 70 Q30 66 43 43')
      shape('M48 44 Q18 7 8 22 C-3 58 5 66 46 52 Z')
      shape('M12 49 Q19 33 44 47 Q14 39 12 49','#ffffff9a')
      shape('M12 54 Q27 46 46 49 Q20 61 12 54','#40122a55')
      c.restore()
    }
    shape('M42 42 Q50 38 58 42 L58 54 Q50 59 42 54Z')
    shape('M45 43 H49 L46 53 Z','#ffffff76')
    break
  case 'film':
    c.fillRect(1,13,98,74)
    c.clearRect(5,23,90,54)
    for(let x=5;x<95;x+=8)for(const y of [16,80])c.clearRect(x,y,4,4)
    break
  case 'moon':
    shape('M60 5 A45 45 0 1 0 95 62 A38 38 0 0 1 60 5')
    star(67,37,16);star(86,19,7)
    break
  case 'heart':
    shape('M50 90 C26 72 0 52 6 30 Q14 1 50 22 Q86 1 94 30 C100 52 74 72 50 90')
    shape('M16 36 Q21 21 33 23 Q21 27 21 39Z','#fff9')
    break
  case 'bokeh':
    for(let i=0;i<23;i++){
      const r=2+random()*11
      radial(r+(100-2*r)*random(),r+(100-2*r)*random(),r,[[0,color+'32'],[.72,color+'56'],[.84,color+'87'],[1,color+'00']])
    }
    break
  case 'glow':
    radial(50,50,50,[[0,'#fffffff5'],[.2,color+'bf'],[.65,color+'4a'],[1,color+'00']])
    break
  case 'flare':
    radial(50,50,46,[[0,'#ffffff'],[.22,color+'95'],[1,color+'00']])
    c.translate(50,50)
    for(let i=0;i<8;i++){
      c.rotate(Math.PI/4)
      const g=c.createLinearGradient(0,0,0,-50)
      g.addColorStop(0,'#ffffff');g.addColorStop(i%2?.55:1,color+'00')
      shape('M-5 0 Q-1 -5 0 -50 Q1 -5 5 0Z',g)
    }
    break
  case 'prism':
    radial(40,36,34,[[0,'#ffa593ca'],[1,'#ffc7ac00']])
    radial(61,50,36,[[0,color+'ec'],[1,color+'00']])
    radial(40,63,30,[[0,'#bf9df7c4'],[1,'#f497ff00']])
    break
  case 'rays':
    for(let i=0;i<24;i++){
      const x=6+random()*47,y=89+random()*10
      const g=c.createLinearGradient(65,5,x,y)
      g.addColorStop(0,color+'00');g.addColorStop(.24,color+'45');g.addColorStop(1,color+'00')
      shape('M64 5 L'+x+' '+y+' h'+(2+random()*5)+' L72 5 Z',g)
    }
    break
  case 'halo':
    radial(50,50,49,[[0,color+'00'],[.47,color+'12'],[.74,color+'7f'],[.79,'#ffffffe5'],[.85,color+'52'],[1,color+'00']])
    break
  default:throw Error('未知的装饰素材')
  }
  return canvas
}
