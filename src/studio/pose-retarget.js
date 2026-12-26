// A Studio-specific adaptation of Mesh2Motion's humanoid retargeter.
// Some exported Mixamo rigs bind with lowered arms or bent elbows. Build a
// virtual neutral pose on a detached skeleton, never on the uploaded meshes.
import { Quaternion, Vector3 } from 'three'
import { RetargetUtils } from '../retarget/RetargetUtils.ts'
import { Rig } from '../retarget/human-retargeting/Rig.ts'
import { HumanChainConfig } from '../retarget/human-retargeting/HumanChainConfig.ts'
import { HumanClipRetargeter } from '../retarget/human-retargeting/HumanClipRetargeter.ts'

const childrenFor = {}
for (const side of ['l', 'r']) {
  childrenFor['upperarm_'+side] = 'lowerarm_'+side
  childrenFor['lowerarm_'+side] = 'hand_'+side
  childrenFor['hand_'+side] = 'middle_01_'+side
  for (const finger of ['thumb','index','middle','ring','pinky']) {
    childrenFor[finger+'_01_'+side] = finger+'_02_'+side
    childrenFor[finger+'_02_'+side] = finger+'_03_'+side
    childrenFor[finger+'_03_'+side] = finger+'_04_leaf_'+side
  }
}
const worldPos = bone => bone.getWorldPosition(new Vector3())
const worldQuat = bone => bone.getWorldQuaternion(new Quaternion())
function direction(a,b) {
  const d = worldPos(b).sub(worldPos(a))
  return d.lengthSq() > 1e-12 ? d.normalize() : null
}

/** Construct an independent corrected reference for arm chains that deviate
 * substantially from the animation library's neutral pose. */
export function createReference(sourceGroup, liveSkeleton, restTransforms, mapping, force=false) {
  const src = RetargetUtils.create_skeleton_from_group_object(sourceGroup)
  const target = RetargetUtils.clone_skeleton(liveSkeleton, restTransforms)
  if (!src || target.bones.length !== liveSkeleton.bones.length) return null
  const sourceByName = new Map(src.bones.map(b => [b.name,b]))
  const targetByName = new Map(target.bones.map(b => [mapping.get(b.name),b]))
  let needsCorrection = false
  for (const side of ['l','r']) {
    for (const name of ['upperarm_'+side,'lowerarm_'+side]) {
      const child = childrenFor[name], a = sourceByName.get(name), b = sourceByName.get(child), c = targetByName.get(name), d = targetByName.get(child)
      if (a && b && c && d) {
        const x = direction(a,b), y=direction(c,d)
        if (x && y && x.dot(y) < Math.cos(Math.PI/9)) needsCorrection = true
      }
    }
  }
  if (!needsCorrection) return force ? {src,target,corrected:0} : null

  // Compute all corrections in the ORIGINAL bind pose, before moving any bones.
  // Corrections are world-space swings matching anatomical segment directions,
  // retaining the target's roll and original bone lengths.
  const desired = new Map(), swings = new Map()
  for (const [name, child] of Object.entries(childrenFor)) {
    const a = sourceByName.get(name), b = sourceByName.get(child), c = targetByName.get(name), d = targetByName.get(child)
    if (!a || !c) continue
    let correction = null
    if (b && d) {
      const x = direction(a,b), y = direction(c,d)
      if (x && y) correction = new Quaternion().setFromUnitVectors(y,x)
    }
    // A leafless last finger phalanx has no segment to measure; inherit its
    // parent's change of reference so it keeps the original curl relationship.
    if (!correction) {
      for(let parent=c.parent;parent?.isBone&&!correction;parent=parent.parent) correction=swings.get(parent)
    }
    if (correction) {
      swings.set(c,correction)
      desired.set(c,correction.clone().multiply(worldQuat(c)).normalize())
    }
  }
  // Parent-first traversal: convert desired WORLD rotations into local ones
  // using the corrected parent. No translations or skin weights are altered.
  const visit = bone => {
    if (desired.has(bone)) {
      const parent = bone.parent ? worldQuat(bone.parent) : new Quaternion()
      bone.quaternion.copy(parent.invert().multiply(desired.get(bone))).normalize()
    }
    bone.updateWorldMatrix(true,false)
    for (const child of bone.children) if (child.isBone) visit(child)
  }
  for (const root of target.bones.filter(b=>!b.parent?.isBone)) visit(root)
  return {src,target,corrected:desired.size}
}

export function retargetWithReference(reference, clip, mapping) {
  // Retargeter animates its working skeletons. Clone the prepared reference
  // for each clip so preview/export order cannot affect any subsequent clip.
  const src = RetargetUtils.clone_skeleton(reference.src, RetargetUtils.capture_bone_rest_transforms(reference.src))
  const target = RetargetUtils.clone_skeleton(reference.target, RetargetUtils.capture_bone_rest_transforms(reference.target))
  const sourceRig = new Rig(src), targetRig = new Rig(target)
  const cfg = HumanChainConfig.build_mapped_chain_configs(mapping)
  sourceRig.fromConfig(cfg.mesh2motion_config)
  targetRig.fromConfig(cfg.other_rig_config)
  return HumanClipRetargeter.retarget(clip,sourceRig,targetRig,{clip_name:clip.name})
}
