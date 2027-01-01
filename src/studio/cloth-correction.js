import * as THREE from 'three'
import {isGarment} from './validation.js'
const V=()=>new THREE.Vector3()
const vec=(a,i,v)=>v.fromArray(a,i*3)
const read=(m)=>{const p=m.geometry.attributes.position,out=new Float32Array(p.count*3),v=V();for(let i=0;i<p.count;i++){m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld).toArray(out,i*3)}return out}
function triangles(g){const a=g.index,n=a?a.count:g.attributes.position.count,out=[];for(let i=0;i+2<n;i+=3)out.push(a?[a.getX(i),a.getX(i+1),a.getX(i+2)]:[i,i+1,i+2]);return out}
function surface(body,p,reach){
 const cell=reach,grid=new Map(),tris=[],a=V(),b=V(),c=V(),t=new THREE.Triangle(),q=V(),diff=V()
 for(const ids of triangles(body.geometry)){
  vec(p,ids[0],a);vec(p,ids[1],b);vec(p,ids[2],c);const ab=b.clone().sub(a),ac=c.clone().sub(a),n=ab.cross(ac);if(n.lengthSq()<1e-13)continue;n.normalize()
  const min=['x','y','z'].map(k=>Math.floor((Math.min(a[k],b[k],c[k])-reach)/cell)),max=['x','y','z'].map(k=>Math.floor((Math.max(a[k],b[k],c[k])+reach)/cell))
  if(max.some((v,j)=>v-min[j]>12))continue
  const id=tris.push({t:new THREE.Triangle(a.clone(),b.clone(),c.clone()),n})-1
  for(let x=min[0];x<=max[0];x++)for(let y=min[1];y<=max[1];y++)for(let z=min[2];z<=max[2];z++){const k=x+'/'+y+'/'+z;if(!grid.has(k))grid.set(k,[]);grid.get(k).push(id)}
 }
 return (point,normal,clearance,out)=>{
  let best=reach*reach,signed=Infinity,hit=null
  for(const idx of grid.get([point.x,point.y,point.z].map(v=>Math.floor(v/cell)).join('/'))||[]){
   const {t,n}=tris[idx];if(normal&&n.dot(normal)<.05)continue
   t.closestPointToPoint(point,q);diff.subVectors(point,q);const d=diff.lengthSq();if(d>=best)continue
   // Don't pull garment edges sideways toward an unrelated body boundary.
   const s=diff.dot(n);if(d-s*s>clearance*clearance*9+.000025)continue
   best=d;signed=s;hit=n
  }
  if(hit&&signed<clearance)return out.copy(hit).multiplyScalar(clearance-signed)
  return out.set(0,0,0)
 }
}
function weldGroups(p,scale){
 const unique=[],map=new Map(),ids=[]
 for(let i=0;i<p.count;i++){const k=[p.getX(i),p.getY(i),p.getZ(i)].map(v=>Math.round(v/scale)).join('/');let j=map.get(k);if(j===undefined){j=unique.length;map.set(k,j);unique.push(i)}ids.push(j)}
 return {unique,ids}
}
export function prepareCloth(meshes){
 const body=meshes.find(m=>/\bbody\b|_body$/i.test(m.name))
 if(!body)return null
 const p=body.geometry.attributes.position;let lo=Infinity,hi=-Infinity;for(let i=0;i<p.count;i++){lo=Math.min(lo,p.getY(i));hi=Math.max(hi,p.getY(i))}
 const height=Math.max(hi-lo,.001)
 const garments=meshes.filter(m=>m!==body&&isGarment(m)&&m.isSkinnedMesh).map(mesh=>{
  const {unique,ids}=weldGroups(mesh.geometry.attributes.position,height*1e-6),neighbors=unique.map(()=>new Set()),faces=[]
  for(const t of triangles(mesh.geometry)){const f=t.map(i=>ids[i]);if(new Set(f).size!==3)continue;faces.push(f);for(const [a,b] of [[f[0],f[1]],[f[1],f[2]],[f[2],f[0]]]){neighbors[a].add(b);neighbors[b].add(a)}}
  return {mesh,unique,ids,neighbors,faces}
 })
 return {body,height,garments}
}
// Convert a desired world displacement back to pre-skinning morph-target space.
function unskin(mesh,i,d,out){
 const g=mesh.geometry,index=g.attributes.skinIndex,weights=g.attributes.skinWeight,bone=mesh.skeleton
 const sum=new THREE.Matrix4();sum.elements.fill(0);const temp=new THREE.Matrix4()
 for(let k=0;k<4;k++){const w=weights.getComponent(i,k);if(!w)continue;const j=index.getComponent(i,k);temp.multiplyMatrices(bone.bones[j].matrixWorld,bone.boneInverses[j]);for(let m=0;m<16;m++)sum.elements[m]+=temp.elements[m]*w}
 sum.multiply(mesh.bindMatrix).premultiply(mesh.bindMatrixInverse).premultiply(mesh.matrixWorld)
 const linear=new THREE.Matrix3().setFromMatrix4(sum);if(Math.abs(linear.determinant())<1e-5)return out.set(0,0,0)
 return out.copy(d).applyMatrix3(linear.invert())
}
export function clothPoseCorrections(prepared,{strength=1,passes=3}={}){
 if(!prepared)return []
 const {body,height,garments}=prepared,clearance=height*.0025,reach=height*.045,limit=height*.045,contact=surface(body,read(body),reach)
 const result=[]
 for(const r of garments){
  const full=read(r.mesh),base=r.unique.map(i=>vec(full,i,V())),current=base.map(v=>v.clone()),normal=base.map(V)
  const a=V(),b=V(),n=V(),q=V(),suggest=V(),tmp=V(),average=V()
  for(let pass=0;pass<passes;pass++){
   normal.forEach(v=>v.set(0,0,0));for(const [i,j,k] of r.faces){a.subVectors(current[j],current[i]);b.subVectors(current[k],current[i]);n.crossVectors(a,b);normal[i].add(n);normal[j].add(n);normal[k].add(n)}normal.forEach(v=>v.normalize())
   const pushes=base.map(V);const offer=(i,d)=>{if(d.lengthSq()>pushes[i].lengthSq())pushes[i].copy(d)}
   for(let i=0;i<current.length;i++)offer(i,contact(current[i],normal[i],clearance,suggest))
   for(const [i,j,k] of r.faces){
    q.copy(current[i]).add(current[j]).add(current[k]).multiplyScalar(1/3);n.copy(normal[i]).add(normal[j]).add(normal[k]).normalize()
    const d=contact(q,n,clearance,suggest);if(d.lengthSq()>1e-10){offer(i,d);offer(j,d);offer(k,d)}
   }
   for(let i=0;i<current.length;i++){
    average.set(0,0,0);for(const j of r.neighbors[i])average.add(pushes[j]);average.multiplyScalar(.35/Math.max(1,r.neighbors[i].size))
    tmp.copy(pushes[i]);if(average.dot(normal[i])>0&&average.lengthSq()>tmp.lengthSq())tmp.copy(average)
    tmp.add(current[i]).sub(base[i]);if(tmp.length()>limit)tmp.setLength(limit);current[i].copy(base[i]).add(tmp)
   }
  }
  const delta=new Float32Array(r.ids.length*3);let changed=0,max=0
  for(let i=0;i<r.ids.length;i++){const j=r.ids[i];tmp.subVectors(current[j],base[j]).multiplyScalar(strength);const d=tmp.length();if(d>height*.0001){changed++;max=Math.max(max,d);unskin(r.mesh,i,tmp,q).toArray(delta,i*3)}}
  result.push({mesh:r.mesh,delta,changed,max})
 }
 return result
}
