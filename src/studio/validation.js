import * as THREE from 'three'
const garmentPattern=/clothes?|clothing|jeans|shirt|tee(?:_|\b)|pants|trousers|shorts?|skirts?|dress|jacket|hoodie|coat|sweater|shoes?|boots?|socks?|bikini|swim|vest|blouse|top(?:_|\b)|sleeve/i
const excluded=/hair|pony.?tail|scalp|lash|brow|tongue|teeth|eye|skin|body/i
const materials=m=>Array.isArray(m.material)?m.material:[m.material]
export function isGarment(mesh){return !excluded.test(mesh.name)&&garmentPattern.test(mesh.name+' '+materials(mesh).map(m=>m?.name).join(' '))}
export function textureAlpha(map){
 if(!map)return false
 try{const im=map.image;if(!im)return null;if(im.data&&im.data.length===im.width*im.height*4){for(let i=3;i<im.data.length;i+=4)if(im.data[i]<255)return true;return false}
 const c=document.createElement('canvas');c.width=im.width||im.naturalWidth;c.height=im.height||im.naturalHeight;if(!c.width||!c.height)return null
 const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,0,0)
 const p=ctx.getImageData(0,0,c.width,c.height).data;for(let i=3;i<p.length;i+=4)if(p[i]<255)return true;return false
 }catch{return null}
}
export function materialMode(m){return m.transparent?'BLEND':m.alphaTest>0?'MASK':'OPAQUE'}
export function recommendedMode(m,alpha,garment){
 if(m.opacity<.9999||m.alphaMap||!m.transparent)return materialMode(m)
 if(alpha===false)return 'OPAQUE'
 if(alpha===true&&garment)return 'MASK'
 return materialMode(m)
}
export function collectMaterials(meshes){
 const result=new Map(),alpha=new Map()
 for(const mesh of meshes)for(const mat of materials(mesh)){
  if(!mat)continue;if(result.has(mat)){const r=result.get(mat);r.names.push(mesh.name);r.garment&&=isGarment(mesh);continue}
  if(!alpha.has(mat.map))alpha.set(mat.map,textureAlpha(mat.map))
  result.set(mat,{mat,names:[mesh.name],garment:isGarment(mesh),alpha:alpha.get(mat.map),original:{transparent:mat.transparent,alphaTest:mat.alphaTest,depthWrite:mat.depthWrite}})
 }
 for(const r of result.values())r.recommended=recommendedMode(r.mat,r.alpha,r.garment)
 return [...result.values()]
}
export function setMaterialMode(r,mode){
 const m=r.mat
 if(mode==='original')Object.assign(m,r.original)
 else {m.transparent=mode==='BLEND';m.alphaTest=mode==='MASK'?(r.original.alphaTest||.1):0;m.depthWrite=mode!=='BLEND'}
 m.needsUpdate=true
}
function vertices(mesh,posed){
 const p=mesh.geometry.attributes.position,v=new THREE.Vector3(),out=new Float32Array(p.count*3)
 for(let i=0;i<p.count;i++){if(posed)mesh.getVertexPosition(i,v);else v.fromBufferAttribute(p,i);v.applyMatrix4(mesh.matrixWorld);v.toArray(out,i*3)}
 return out
}
const dist=(a,i,j)=>Math.hypot(a[3*i]-a[3*j],a[3*i+1]-a[3*j+1],a[3*i+2]-a[3*j+2])
const vec=(a,i,v)=>v.fromArray(a,i*3)
export function captureValidation(meshes){
 return meshes.map(mesh=>{const p=vertices(mesh,false),g=mesh.geometry,index=g.index,edges=new Set(),seams=[],seen=new Map()
 for(let i=0;i<p.length/3;i++){const key=[p[i*3],p[i*3+1],p[i*3+2]].map(v=>Math.round(v*100000)).join('/');if(seen.has(key))seams.push([seen.get(key),i]);else seen.set(key,i)}
 const tris=index?index.count:p.length/3
 for(let i=0;i+2<tris;i+=3){const a=index?index.getX(i):i,b=index?index.getX(i+1):i+1,c=index?index.getX(i+2):i+2;for(const [x,y] of [[a,b],[b,c],[c,a]])edges.add(Math.min(x,y)+'/'+Math.max(x,y))}
 return {mesh,p,seams,edges:[...edges].map(k=>k.split('/').map(Number)),garment:isGarment(mesh)}
 })
}
// Near-surface overlap heuristic: the nearest visible body triangle has an outward
// normal and the garment sample lies behind it. Not a closed-volume collision test.
function bodyIndex(body,p,height){
 const cell=height*.025,reach=height*.018,idx=body.geometry.index,triangles=new Map()
 const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3()
 for(let i=0,n=idx?idx.count:p.length/3;i+2<n;i+=3){
  const tri=[idx?idx.getX(i):i,idx?idx.getX(i+1):i+1,idx?idx.getX(i+2):i+2];vec(p,tri[0],a);vec(p,tri[1],b);vec(p,tri[2],c)
  const min=['x','y','z'].map(k=>Math.floor((Math.min(a[k],b[k],c[k])-reach)/cell)),max=['x','y','z'].map(k=>Math.floor((Math.max(a[k],b[k],c[k])+reach)/cell))
  if(max.some((v,j)=>v-min[j]>20))continue
  for(let x=min[0];x<=max[0];x++)for(let y=min[1];y<=max[1];y++)for(let z=min[2];z<=max[2];z++){const k=x+'/'+y+'/'+z;if(!triangles.has(k))triangles.set(k,[]);triangles.get(k).push(tri)}
 }
 const t=new THREE.Triangle(),q=new THREE.Vector3(),n=new THREE.Vector3(),v=new THREE.Vector3()
 return point=>{const list=triangles.get([point.x,point.y,point.z].map(x=>Math.floor(x/cell)).join('/'))||[];let closest=reach*reach,signed=Infinity;for(const ids of list){vec(p,ids[0],t.a);vec(p,ids[1],t.b);vec(p,ids[2],t.c);t.closestPointToPoint(point,q);v.subVectors(point,q);const d=v.lengthSq();if(d>=closest)continue;t.getNormal(n);closest=d;signed=v.dot(n)}return signed< -height*.0015}
}
export function validatePose(records){
 if(!records.length)return []
 const pose=records.map(r=>({...r,deformed:vertices(r.mesh,true)})),body=pose.find(r=>/\bbody\b|_body$/i.test(r.mesh.name))||null
 let height=1.7
 if(body){let lo=Infinity,hi=-Infinity;for(let i=1;i<body.p.length;i+=3){lo=Math.min(lo,body.p[i]);hi=Math.max(hi,body.p[i])}height=Math.max(hi-lo,.001)}
 const contact=body?bodyIndex(body.mesh,body.deformed,height):null, point=new THREE.Vector3()
 return pose.map(r=>{let splits=0,stretched=0,eligible=0,maxSplit=0,overlap=0,sampled=0
 for(const [i,j] of r.seams){const d=dist(r.deformed,i,j)-dist(r.p,i,j);maxSplit=Math.max(maxSplit,d);if(d>height*.0006)splits++}
 for(const [i,j] of r.edges){const d=dist(r.p,i,j);if(d<height*.001)continue;eligible++;const ratio=dist(r.deformed,i,j)/d;if(ratio>1.5||ratio<.5)stretched++}
 if(contact&&r.garment){const step=Math.max(1,Math.ceil(r.deformed.length/3/1000));for(let i=0;i<r.deformed.length/3;i+=step){sampled++;if(contact(vec(r.deformed,i,point)))overlap++}}
 return {name:r.mesh.name,seams:r.seams.length,splits,maxSplit,stretched,eligible,overlap,sampled}
 })
}
