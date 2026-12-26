// MakeHuman-js exports paired head/tail nodes. The weighted ____head node
// sits at the real anatomical pivot; the unweighted tail node is a spacer.
// Never animate the spacer or the individual facial/fine-detail bones.
import { AnimationClip, AnimationMixer, LoopOnce, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three'
import { RetargetUtils } from '../retarget/RetargetUtils.ts'

const key = s => s.toLowerCase().replace(/[^a-z0-9]/g,'')
export function mapMakeHuman(bones,sourceBones) {
  const targets = new Map(bones.map(b=>[key(b.name),b.name]))
  // Only recognize the specific split-bone MakeHuman browser export layout.
  if(!['root____head','spine05____head','upperleg01.L____head','upperarm01.R____head','wrist.L____head','head____head'].every(n=>targets.has(key(n)))) return null
  const available = new Set(sourceBones.map(b=>b.name))
  const map=new Map()
  const set=(target,source)=>{
    const name=targets.get(key(target+'____head'))
    if(name&&available.has(source))map.set(name,source)
  }
  set('root','pelvis')
  set('spine05','spine_01');set('spine03','spine_02');set('spine01','spine_03')
  set('neck01','neck_01');set('head','head')
  for(const side of ['L','R']){
    const s=side.toLowerCase(), suffix='.'+side
    const put=(t,src)=>set(t+suffix,src+'_'+s)
    put('clavicle','clavicle');put('upperarm01','upperarm');put('lowerarm01','lowerarm');put('wrist','hand')
    put('upperleg01','thigh');put('lowerleg01','calf');put('foot','foot')
    for(let finger=1;finger<=5;finger++){
      const f=['thumb','index','middle','ring','pinky'][finger-1]
      for(let joint=1;joint<=3;joint++)put('finger'+finger+'-'+joint,f+'_0'+joint)
      put('toe'+finger+'-1','ball')
    }
  }
  return map
}
const wp=b=>b.getWorldPosition(new Vector3())
const wq=b=>b.getWorldQuaternion(new Quaternion())
const depth=b=>{let d=0;for(let p=b.parent;p;p=p.parent)d++;return d}
const clone=s=>RetargetUtils.clone_skeleton(s,RetargetUtils.capture_bone_rest_transforms(s))

// Transfer each mapped source bone's world-space orientation change relative
// to its neutral pose. The target's own intermediate helpers, segment lengths
// and skin bind transforms are retained. Convert to the true parent (which
// may be an unweighted spacer) rather than assuming consecutive humanoid bones.
export function retargetMakeHuman(reference,clip,mapping) {
  const source=clone(reference.src), target=clone(reference.target)
  const sourceByName=new Map(source.bones.map(b=>[b.name,b]))
  const targetByName=new Map(target.bones.map(b=>[b.name,b]))
  const root=source.bones.find(b=>!b.parent?.isBone)
  if(!root)throw new Error('Source humanoid root missing')
  const entries=[...mapping].flatMap(([name,srcName])=>{
    const t=targetByName.get(name), s=sourceByName.get(srcName)
    return t&&s?[{t,s,srcName,offset:wq(s).invert().multiply(wq(t)),values:[]}]:[]
  }).sort((a,b)=>depth(a.t)-depth(b.t))
  const pelvis=entries.find(e=>e.srcName==='pelvis')
  if(!pelvis)throw new Error('MakeHuman pelvis not mapped. Reset bone mapping and retry.')
  const restSource=wp(pelvis.s),restTarget=wp(pelvis.t)
  const scale=Math.abs(restTarget.y)/Math.max(Math.abs(restSource.y),.001)
  const mixer=new AnimationMixer(root), action=mixer.clipAction(clip)
  action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play()
  const times=[],positions=[],frames=Math.max(1,Math.ceil(clip.duration*30))
  for(let frame=0;frame<=frames;frame++){
    const t=frame*clip.duration/frames;times.push(t)
    mixer.setTime(t);root.updateWorldMatrix(true,true)
    for(const e of entries){
      if(e===pelvis){
        const desired=wp(e.s).sub(restSource).multiplyScalar(scale).add(restTarget)
        e.t.position.copy(e.t.parent?e.t.parent.worldToLocal(desired):desired)
        positions.push(...e.t.position.toArray())
      }
      const desired=wq(e.s).multiply(e.offset)
      const parent=e.t.parent?wq(e.t.parent):new Quaternion()
      e.t.quaternion.copy(parent.invert().multiply(desired)).normalize()
      e.t.updateWorldMatrix(true,false)
      // Keep quaternion signs continuous across successive sampled frames.
      const q=e.t.quaternion, a=e.values, n=a.length
      const sign=n&&q.x*a[n-4]+q.y*a[n-3]+q.z*a[n-2]+q.w*a[n-1]<0?-1:1
      a.push(q.x*sign,q.y*sign,q.z*sign,q.w*sign)
    }
  }
  mixer.stopAllAction();mixer.uncacheRoot(root)
  return new AnimationClip(clip.name,clip.duration,[
    ...entries.map(e=>new QuaternionKeyframeTrack(e.t.name+'.quaternion',times,e.values)),
    new VectorKeyframeTrack(pelvis.t.name+'.position',times,positions)
  ])
}
