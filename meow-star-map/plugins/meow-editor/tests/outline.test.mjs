import test from 'node:test'
import assert from 'node:assert/strict'
import {insertAt,updatePoint,removePoint} from '../src/ui/outline.js'

const shape=[{x:.1,y:.1},{x:.9,y:.1},{x:.9,y:.9},{x:.1,y:.9}]
test('点击边界插入顶点，拖动顶点只更新一处，靠近闭合边的点追加到末尾',()=>{
  const point={x:.45,y:.105}
  const i=insertAt(shape,point,800,500)
  assert.equal(i,1)
  const next=updatePoint(shape,i,point,true)
  assert.deepEqual(next,[shape[0],point,...shape.slice(1)])
  assert.equal(insertAt(shape,{x:.102,y:.5},800,500),4)
  assert.equal(insertAt(shape,{x:.5,y:.5},800,500),4)
  assert.equal(insertAt(shape.slice(0,2),point,800,500),2)
  assert.deepEqual(updatePoint(shape,0,point,false),[point,...shape.slice(1)])
  assert.equal(shape.length,4)
})
test('指定移除轮廓点，少于三个点时关闭透明、描边与突破，保护区独立',()=>{
  assert.deepEqual(removePoint('subject',shape,1),{subject:[shape[0],...shape.slice(2)]})
  assert.deepEqual(removePoint('subject',shape.slice(0,3),0),{subject:shape.slice(1,3),matte:null,cutout:false,outline:0,breakout:false})
  assert.deepEqual(removePoint('protect',shape,1),{protect:[shape[0],...shape.slice(2)]})
})
