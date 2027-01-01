import {STRESS_POSES,stressClips} from './stress-poses.mjs'
import {prepareCloth,clothPoseCorrections} from './cloth-correction.js'
import {collectMaterials,setMaterialMode,materialMode,captureValidation,validatePose} from './validation.js'
import './style.css'
import { mapMakeHuman, retargetMakeHuman } from './makehuman-retarget.js'
import { createReference, retargetWithReference } from './pose-retarget.js'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { AnimationRetargetService } from '../retarget/AnimationRetargetService.ts'
import { BoneAutoMapper } from '../retarget/bone-automap/BoneAutoMapper.ts'
import { SkeletonType } from '../lib/enums/SkeletonType.ts'
import { RetargetUtils } from '../retarget/RetargetUtils.ts'
import { AnimationUtility } from '../lib/processes/animations-listing/AnimationUtility.ts'
import { ExportAnimationCleanupService } from '../lib/processes/export-to-file/ExportAnimationCleanupService.ts'
import { GlbSkinCleanupService } from '../lib/processes/export-to-file/GlbSkinCleanupService.ts'

const $ = id => document.getElementById(id)
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
const service = AnimationRetargetService.getInstance()
const assets = new URL('../static/assets/', location.href)
const asset = path => new URL(path, assets).href
const scene = new THREE.Scene()
const viewport = $('viewport')
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6))
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.1
viewport.prepend(renderer.domElement)
const camera = new THREE.PerspectiveCamera(36, 1, .01, 1000)
camera.position.set(3, 2, 5)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
scene.add(new THREE.HemisphereLight(0xe6f4ff, 0x566873, 2.3))
const key = new THREE.DirectionalLight(0xfff1db, 2.4); key.position.set(4, 7, 5); scene.add(key)
const fill = new THREE.DirectionalLight(0xb0defe, 1.4); fill.position.set(-4, 3, -4); scene.add(fill)
let grid = new THREE.GridHelper(12, 30, 0x527069, 0x374a53); scene.add(grid)
new ResizeObserver(() => {
  const w = viewport.clientWidth, h = viewport.clientHeight
  if (w && h) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix() }
}).observe(viewport)

let makeHumanRig=false, reference, manifest, source, sourceBones = [], model, targetBones = [], meshes = [], mappingType, mapping = new Map()
let mixer, currentAction, currentClip, activeId, helper, snapshots = [], existing = []
let previewLoading=false, queuedPreview=null
let materialRecords=[],validationRecords=[]
let clothPrepared=null, clothBakes=new Map(), clothOriginals=new Map()
let library = [], selected = new Map(), cache = new Map(), rawCache = new Map(), busy = false, modelName = '', last = performance.now()
function status(message, error = false) { $('status').textContent = message; $('status').dataset.error = String(error) }
function setBusy(value) {
  busy = value
  for (const id of ['file','demo','mixamo-demo','reset-map']) $(id).disabled = value
  $('export').disabled = value || !model || !selected.size
  syncClothUI()
}
function playLabel() { $('play').textContent = currentAction && !currentAction.paused && currentAction.isRunning() ? 'Pause' : 'Play' }
renderer.setAnimationLoop(now => {
  const dt = Math.min((now-last)/1000, .05); last = now
  if (mixer) mixer.update(dt)
  controls.update()
  renderer.render(scene,camera)
  if (currentAction && currentClip) {
    $('seek').value = String(currentAction.time)
    $('time').textContent = currentAction.time.toFixed(2)+' / '+currentClip.duration.toFixed(2)+'s'
    playLabel()
  }
})
function frame() {
  if (!model) return
  model.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(model, true)
  if (box.isEmpty()) return
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3())
  const h = Math.max(size.y,size.x*.65,size.z*.65,.02)
  const distance = Math.max(h / (2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))) * 1.38, size.x / (2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*Math.max(camera.aspect,.2))*1.4)
  controls.target.copy(center); camera.position.copy(center).add(new THREE.Vector3(distance*.25, distance*.10, distance))
  camera.near = Math.max(h/1000,.0001); camera.far = Math.max(h*150,100); camera.updateProjectionMatrix()
  controls.minDistance = h*.15; controls.maxDistance = h*30; controls.update()
  grid.position.set(center.x,box.min.y,center.z); grid.scale.setScalar(h/3)
}
function captureRest() {
  snapshots = []
  model.traverse(o => snapshots.push({o, p:o.position.clone(),q:o.quaternion.clone(),s:o.scale.clone(), morph:o.morphTargetInfluences?.slice()}))
}
function resetPose() {
  if (mixer) {mixer.stopAllAction(); if(model) mixer.uncacheRoot(model); mixer = undefined}
  for(const a of snapshots) {a.o.position.copy(a.p); a.o.quaternion.copy(a.q); a.o.scale.copy(a.s); if(a.morph) a.o.morphTargetInfluences.splice(0,a.morph.length,...a.morph)}
  model?.updateMatrixWorld(true)
  currentAction = currentClip = undefined; activeId = undefined
  $('play').disabled = $('seek').disabled = true; $('seek').value = '0'; $('time').textContent = '0.00 / 0.00s'; $('preview-label').textContent = 'Rest pose'; playLabel(); syncPreviewSelection();syncClothUI()
}
function updateMapping() {
  resetPose()
  if(clothBakes.size)clearClothBakes()
  service.set_bone_mappings(mapping)
  const boneRest = targetBones.map(b=>{const a=snapshots.find(s=>s.o===b);return {position:a.p,quaternion:a.q,scale:a.s}})
  reference = mapping.size ? createReference(source,meshes[0].skeleton,boneRest,mapping,makeHumanRig) : null
  $('mapping-count').textContent = mapping.size+'/'+targetBones.length
  const required = ['pelvis','head','upperarm_l','upperarm_r','thigh_l','thigh_r','calf_l','calf_r']
  const missing = required.filter(n=>![...mapping.values()].includes(n))
  $('model-info').replaceChildren()
  const head = document.createElement('strong'); head.textContent = modelName
  const stats = document.createElement('div'); stats.textContent = meshes.length+' skinned mesh(es) · '+targetBones.length+' bones · '+mappingType+' mapping'
  const warning = document.createElement('div'); warning.textContent = missing.length ? 'Review unmapped major joints: '+missing.join(', ') : 'Major humanoid joints mapped.'
  $('model-info').append(head,stats,warning)
  if(reference?.corrected){const note=document.createElement('div');note.textContent='Arm rest-pose correction active.';$('model-info').append(note)}
  cache.clear(); renderLibrary()
}
function renderMapping() {
  $('mapping').replaceChildren()
  const sorted = sourceBones.map(b=>b.name).sort()
  for(const b of targetBones){
    const row = document.createElement('label'); row.className='map-row'; const title=document.createElement('span');title.textContent=b.name
    const sel=document.createElement('select');sel.setAttribute('aria-label','Source for '+b.name);sel.add(new Option('Unmapped',''))
    for(const name of sorted) sel.add(new Option(name,name))
    sel.value=mapping.get(b.name)||''
    sel.onchange=()=>{if(busy){sel.value=mapping.get(b.name)||'';return} if(sel.value) mapping.set(b.name,sel.value);else mapping.delete(b.name);updateMapping();status('Bone mapping updated. Preview an animation to check it.')}
    row.append(title,sel);$('mapping').append(row)
  }
}
function autoMap() {
  const nativeMapping = mapMakeHuman(targetBones,sourceBones)
  makeHumanRig = !!nativeMapping
  mappingType = BoneAutoMapper.detect_mapping_type(sourceBones.map(b=>b.name), targetBones.map(b=>b.name))
  mapping = nativeMapping || BoneAutoMapper.map_bones(sourceBones,targetBones,mappingType)
  service.set_target_mapping_type(mappingType)
  if(makeHumanRig) mappingType='MakeHuman-js'
  updateMapping();renderMapping()
}
function disposeModel(root) {
  const materials=new Set(), textures=new Set(), geometries=new Set()
  root.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)for(const m of Array.isArray(o.material)?o.material:[o.material]){materials.add(m);for(const v of Object.values(m))if(v?.isTexture)textures.add(v)}})
  geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose())
}
async function loadCharacter(load, name) {
  if (busy) return
  setBusy(true);status('Loading '+name+'…')
  try {
    await ready
    const gltf=await load()
    const candidates=[];gltf.scene.traverse(o=>{if(o.isSkinnedMesh&&o.skeleton?.bones.length)candidates.push(o)})
    if(!candidates.length){disposeModel(gltf.scene);throw Error('This GLB does not contain a skinned humanoid. Load a GLB with bones and skin weights.')}
    const first=candidates[0].skeleton.bones
    const all=Array.from(new Set(candidates.flatMap(m=>m.skeleton.bones)))
    const names=new Set(all.map(b=>b.name))
    if(names.size!==all.length){disposeModel(gltf.scene);throw Error('Multiple distinct bones share the same name. Export the character with one shared armature and unique bone names.')}
    if(!candidates.every(m=>m.skeleton.bones.every(b=>first.includes(b)))){disposeModel(gltf.scene);throw Error('This version requires one shared armature across all skinned meshes.')}
    if(model){resetPose();scene.remove(model);if(helper){scene.remove(helper);helper.dispose()}disposeModel(model)}
    model=gltf.scene; modelName=name; meshes=candidates;targetBones=first
    model.updateMatrixWorld(true)
    RetargetUtils.reset_skinned_mesh_to_rest_pose(model)
    captureRest()
    clothPrepared=prepareCloth(meshes);clothBakes=new Map();clothOriginals=new Map();renderClothGarments()
    materialRecords=collectMaterials(meshes);validationRecords=captureValidation(meshes);renderValidation();$('pose-review').textContent=''
    scene.add(model)
    helper=new THREE.SkeletonHelper(model);helper.visible=$('bones').getAttribute('aria-pressed')==='true';scene.add(helper)
    service.set_target_armature(model);service.set_root_correction_x_degrees(0)
    cache.clear(); selected.clear()
    existing=gltf.animations.map((clip,i)=>({id:'original-'+i,name:clip.name||'Original '+(i+1),duration:clip.duration,tags:/^Native[ _]Stress/i.test(clip.name)?['Existing GLB','Anatomical stress tests']:['Existing GLB'],loop:true,root_motion:false,original:clip}))
    for(const entry of existing) selected.set(entry.id,{entry,name:uniqueName(entry.name)})
    autoMap();frame();$('empty-view').hidden=true
    renderPackage();renderLibrary()
    status('Character ready. Tap a clip name to play it, or + to add it to the GLB. Adding any clip also starts its preview.')
  }catch(e){console.error(e);status(e.message||String(e),true)}
  finally{setBusy(false)}
}
function clothKey(id,mesh){return id+'|'+mesh.uuid}
function chosenGarment(){return clothPrepared?.garments.find(r=>r.mesh.uuid===$('cloth-garment').value)}
function currentEntry(){return [...existing,...library].find(e=>e.id===activeId)}
function renderClothGarments(){
 const sel=$('cloth-garment');sel.replaceChildren()
 for(const r of clothPrepared?.garments||[]){const m=r.mesh;if(!m.morphTargetInfluences?.length)sel.add(new Option(m.name,m.uuid))}
 syncClothUI()
}
function syncClothUI(){
 const r=chosenGarment(),valid=!!r&&!!activeId&&!!currentClip,has=valid&&clothBakes.has(clothKey(activeId,r.mesh))
 $('cloth-bake').disabled=busy||!valid;$('cloth-undo').disabled=busy||!has;$('cloth-garment').disabled=busy||!$('cloth-garment').options.length
 $('cloth-bake').textContent=has?'Recalculate correction':'Correct this clip'
 $('cloth-status').textContent=has?'Correction baked into this clip. Export includes the corrective shapes.':!clothPrepared?.garments.length?'No supported body / garments detected.':!valid?'Preview an animation, then choose the garment to correct.':'Fits the selected garment across sampled poses. Original bones and textures stay intact.'
}
function rebuildClothMesh(mesh){
 const records=[...clothBakes.values()].filter(r=>r.mesh===mesh),original=clothOriginals.get(mesh)
 if(!original)return
 if(mesh.geometry!==original)mesh.geometry.dispose()
 if(!records.length){mesh.geometry=original;mesh.morphTargetInfluences=undefined;mesh.morphTargetDictionary=undefined;clothOriginals.delete(mesh)}
 else{
  // A new geometry invalidates the renderer's morph texture even when counts match.
  mesh.geometry=original.clone();mesh.geometry.morphTargetsRelative=true
  const shapes=[];for(const r of records){r.offset=shapes.length;for(const delta of r.deltas){const attr=new THREE.Float32BufferAttribute(delta,3);attr.name='Cloth_'+shapes.length;shapes.push(attr)}}
  mesh.geometry.morphAttributes.position=shapes;mesh.updateMorphTargets()
 }
 const snap=snapshots.find(s=>s.o===mesh);if(snap)snap.morph=mesh.morphTargetInfluences?.slice()
}
function clearClothBakes(){const affected=[...clothOriginals.keys()];clothBakes.clear();for(const mesh of affected)rebuildClothMesh(mesh);syncClothUI()}
function withClothCorrections(clip,entry){
 const records=[...clothBakes.values()].filter(r=>r.id===entry.id)
 if(!records.length)return clip
 const out=clip.clone()
 for(const r of records){
  const n=r.mesh.morphTargetInfluences.length,values=new Float32Array(n*r.times.length)
  for(let i=0;i<r.times.length;i++)values[i*n+r.offset+i]=1
  out.tracks.push(new THREE.NumberKeyframeTrack(r.mesh.uuid+'.morphTargetInfluences',r.times,values))
 }
 return out
}
function seekPaused(t){if(!currentAction)return;currentAction.paused=true;currentAction.time=Math.min(t,currentClip.duration);mixer.update(0);playLabel()}
$('cloth-garment').onchange=syncClothUI
$('cloth-bake').onclick=async()=>{
 const choice=chosenGarment(),entry=currentEntry();if(busy||!choice||!entry)return
 const t=currentAction.time,mesh=choice.mesh,key=clothKey(entry.id,mesh),old=clothBakes.get(key),otherCount=[...clothBakes.values()].filter(r=>r.mesh===mesh&&r!==old).reduce((a,r)=>a+r.times.length,0)
 setBusy(true);let sampling
 try{
  const clip=await getClip(entry)
  // Cap shapes per mesh for mobile GPU memory. Include the exact inspected pose.
  const count=Math.max(2,Math.min(40,Math.ceil(clip.duration*10)+1)),times=Array.from(new Set([...Array.from({length:count},(_,i)=>Math.fround(clip.duration*i/(count-1))),Math.fround(t)])).sort((a,b)=>a-b)
  if(otherCount+times.length>96)throw Error('This garment has reached the 96-shape limit. Undo another correction or use a shorter clip.')
  if(clip.tracks.some(track=>{const b=THREE.PropertyBinding.parseTrackName(track.name);return b.propertyName==='morphTargetInfluences'&&THREE.PropertyBinding.findNode(model,b.nodeName)===mesh}))throw Error('This clip already animates morph targets on this garment.')
  resetPose();sampling=new THREE.AnimationMixer(model);const action=sampling.clipAction(clip);action.setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;action.play();action.paused=true
  const prepared={...clothPrepared,garments:[choice]},deltas=[];let max=0
  for(let i=0;i<times.length;i++){
   status('Correcting '+mesh.name+' · pose '+(i+1)+'/'+times.length);await new Promise(r=>setTimeout(r,0))
   action.time=times[i];sampling.update(0);model.updateMatrixWorld(true);for(const m of meshes)m.skeleton.update()
   const result=clothPoseCorrections(prepared)[0];if(!result.delta.every(Number.isFinite))throw Error('Nonfinite clothing correction')
   deltas.push(result.delta);max=Math.max(max,result.max)
  }
  sampling.stopAllAction();sampling.uncacheRoot(model);sampling=null;resetPose()
  if(!clothOriginals.has(mesh))clothOriginals.set(mesh,mesh.geometry)
  clothBakes.set(key,{id:entry.id,mesh,times,deltas});rebuildClothMesh(mesh)
  playClip(withClothCorrections(clip,entry),entry);seekPaused(t)
  status('Corrected '+mesh.name+' across '+times.length+' poses · '+entry.name+'. Scrub to compare; export preserves the correction.')
 }catch(e){console.error(e);if(sampling){sampling.stopAllAction();sampling.uncacheRoot(model)}resetPose();try{playClip(withClothCorrections(await getClip(entry),entry),entry);seekPaused(t)}catch{}status(e.message||String(e),true)}
 finally{setBusy(false)}
}
$('cloth-undo').onclick=async()=>{
 const r=chosenGarment(),entry=currentEntry();if(busy||!r||!entry)return
 const t=currentAction.time;resetPose();clothBakes.delete(clothKey(entry.id,r.mesh));rebuildClothMesh(r.mesh)
 playClip(withClothCorrections(await getClip(entry),entry),entry);seekPaused(t);status('Clothing correction removed from '+entry.name)
}
function renderValidation(){
 const root=$('material-review');root.replaceChildren()
 for(const r of materialRecords){
  const row=document.createElement('label');row.className='map-row';const title=document.createElement('span');title.textContent=r.names.join(', ')+' · '+(r.mat.name||'Material')
  const sel=document.createElement('select');sel.setAttribute('aria-label','Visibility for '+r.names.join(', '))
  for(const mode of ['OPAQUE','MASK','BLEND'])sel.add(new Option(mode==='MASK'?'Cutout':mode==='BLEND'?'Blend':'Opaque',mode))
  sel.value=materialMode(r.mat);sel.onchange=()=>setMaterialMode(r,sel.value)
  row.append(title,sel)
  if(r.recommended!==materialMode(r.mat)){const note=document.createElement('small');note.textContent='Suggested: '+r.recommended;row.append(note)}
  root.append(row)
 }
 for(const id of ['auto-materials','restore-materials','check-pose'])$(id).disabled=!model
}
$('auto-materials').onclick=()=>{if(busy||!model)return;let changed=0;for(const r of materialRecords)if(r.recommended!==materialMode(r.mat)){setMaterialMode(r,r.recommended);changed++}renderValidation();status(changed+' material(s) corrected. Preview the animation again; export includes these changes.')}
$('restore-materials').onclick=()=>{if(busy||!model)return;for(const r of materialRecords)setMaterialMode(r,'original');renderValidation();status('Original materials restored.')}
$('check-pose').onclick=()=>{
 if(busy||!model)return
 if(currentAction){currentAction.paused=true;playLabel()}
 model.updateMatrixWorld(true);for(const m of meshes)m.skeleton.update()
 const result=validatePose(validationRecords),root=$('pose-review');root.replaceChildren()
 const heading=document.createElement('p');heading.textContent='Pose at '+(currentAction?.time??0).toFixed(2)+'s · '+(currentClip?.name||'Rest');root.append(heading)
 for(const r of result){if(!r.seams&&!r.eligible&&!r.sampled)continue;const row=document.createElement('p');row.textContent=r.name+': '+r.splits+'/'+r.seams+' seam splits · '+r.stretched+'/'+r.eligible+' distorted edges'+(r.sampled?' · '+r.overlap+'/'+r.sampled+' near-body overlap candidates':'');root.append(row)}
 const note=document.createElement('small');note.textContent='Overlap candidates use only nearby visible body triangles, not a complete collision test. Removed body faces and deep penetration may be missed. Edge distortion is a review flag, not necessarily an error.';root.append(note)
}
function uniqueName(name, id) {
  const safe=name.trim().replace(/\s+/g,'_')||'Animation'
  const names=new Set([...selected].filter(([k])=>k!==id).map(([,v])=>v.name))
  let result=safe,i=2;while(names.has(result))result=safe+'_'+i++;return result
}
function syncPreviewSelection() {
  const picker=$('package-preview')
  picker.value=selected.has(activeId)?activeId:''
  for(const button of $('package').querySelectorAll('.package-play')){
    const active=button.dataset.clipId===activeId
    button.setAttribute('aria-pressed',String(active))
  }
}
function renderPackage() {
  $('package-count').textContent=String(selected.size);$('export-count').textContent=String(selected.size)
  $('package-empty').hidden=!!selected.size;$('package').replaceChildren()
  const picker=$('package-preview')
  picker.replaceChildren(new Option('Choose a packaged animation',''))
  $('package-preview-row').hidden=!selected.size
  for(const [id,p] of selected)picker.add(new Option(p.name,id))
  for(const [id,p] of selected){
    const row=document.createElement('div');row.className='package-item'
    const input=document.createElement('input');input.value=p.name;input.setAttribute('aria-label','Export name for '+p.entry.name)
    input.onchange=()=>{p.name=uniqueName(input.value,id);input.value=p.name;const option=[...picker.options].find(o=>o.value===id);if(option)option.textContent=p.name}
    const play=document.createElement('button');play.className='package-play';play.textContent='▶︎';play.dataset.clipId=id;play.setAttribute('aria-label','Preview packaged '+p.entry.name);play.onclick=()=>previewClip(p.entry)
    const remove=document.createElement('button');remove.textContent='×';remove.setAttribute('aria-label','Remove '+p.entry.name);remove.onclick=()=>{if(busy)return;selected.delete(id);renderPackage();renderLibrary()}
    row.append(play,input,remove);$('package').append(row)
  }
  $('export').disabled=busy||!model||!selected.size
  syncPreviewSelection()
}
function toggle(entry) {
  if(!model){status('Load a rigged character first.',true);return}
  if(busy)return
  const adding=!selected.has(entry.id)
  if(!adding)selected.delete(entry.id)
  else selected.set(entry.id,{entry,name:uniqueName(entry.name)})
  renderPackage();renderLibrary()
  if(adding) previewClip(entry)
}
function renderLibrary() {
  const q=$('search').value.trim().toLowerCase(), category=$('category').value
  const entries=[...existing,...library].filter(e=>(!category||e.tags.includes(category))&&(!q||[e.name,...e.tags].join(' ').toLowerCase().includes(q)))
  $('library-count').textContent=entries.length+'/'+(library.length+existing.length)
  $('library').replaceChildren()
  for(const entry of entries){
    const row=document.createElement('div');row.className='clip'+(activeId===entry.id?' active':'')
    const preview=document.createElement('button');preview.className='preview';preview.setAttribute('aria-label','Preview '+entry.name)
    const name=document.createElement('span');name.className='clip-name';name.textContent=entry.name
    const meta=document.createElement('span');meta.className='clip-meta';meta.textContent=entry.duration.toFixed(2)+'s · '+(entry.loop?'Loop':'One shot')+(entry.root_motion?' · Root motion':'')
    preview.append(name,meta);preview.onclick=()=>previewClip(entry)
    const add=document.createElement('button');add.className='add';add.textContent=selected.has(entry.id)?'✓':'+';add.setAttribute('aria-label',(selected.has(entry.id)?'Remove ':'Add ')+entry.name);add.setAttribute('aria-pressed',String(selected.has(entry.id)));add.onclick=()=>toggle(entry)
    row.append(preview,add);$('library').append(row)
  }
}
function stressRaw(entry){
 const test=stressClips(THREE,source,sourceBones,false).find(c=>c.id===entry.stress);
 const tracks=[],times=[0,.6,1.6,2.2];
 for(const t of test.tracks){
  if(t.q.some((v,i)=>Math.abs(v-t.restQ[i])>1e-6))tracks.push(new THREE.QuaternionKeyframeTrack(t.name+'.quaternion',times,[...t.restQ,...t.q,...t.q,...t.restQ]));
  if(t.p.some((v,i)=>Math.abs(v-t.restP[i])>1e-6))tracks.push(new THREE.VectorKeyframeTrack(t.name+'.position',times,[...t.restP,...t.p,...t.p,...t.restP]));
 }
 return new THREE.AnimationClip(entry.name,2.2,tracks);
}
async function getClip(entry) {
  if(cache.has(entry.id))return cache.get(entry.id)
  let clip
  if(entry.original)clip=entry.original.clone()
  else {
    if(!mapping.size)throw Error('No bones mapped. Review the bone mapping.')
    let raw=rawCache.get(entry.id)
    if(!raw&&entry.stress){raw=stressRaw(entry);rawCache.set(entry.id,raw)}
    if(!raw){const gltf=await loader.loadAsync(asset(entry.file));raw=gltf.animations.find(a=>a.name===entry.name)||gltf.animations[0];if(!raw)throw Error('Animation file has no clips: '+entry.name);rawCache.set(entry.id,raw)}
    const sourceClip=raw.clone()
    AnimationUtility.clean_track_data([sourceClip],'pelvis')
    clip=makeHumanRig ? retargetMakeHuman(reference,sourceClip,mapping) : reference ? retargetWithReference(reference,sourceClip,mapping) : service.retarget_animation_clip(sourceClip)
  }
  ExportAnimationCleanupService.clean_clips_for_export([clip],[model])
  if(!clip.tracks.length||!(clip.duration>0))throw Error('No usable animation tracks for '+entry.name+' on this character.')
  if(clip.tracks.some(t=>!t.values.every(Number.isFinite)))throw Error('Invalid animation data in '+entry.name)
  cache.set(entry.id,clip);return clip
}
function playClip(clip,entry) {
  resetPose();mixer=new THREE.AnimationMixer(model); currentClip=clip;currentAction=mixer.clipAction(clip)
  $('loop').checked=entry.loop
  currentAction.setLoop(entry.loop?THREE.LoopRepeat:THREE.LoopOnce,entry.loop?Infinity:1)
  currentAction.clampWhenFinished=true;currentAction.play();activeId=entry.id
  $('preview-label').textContent=entry.name;$('play').disabled=$('seek').disabled=false;$('seek').max=clip.duration;$('seek').value=0
  mixer.update(0);playLabel();renderLibrary();syncPreviewSelection();syncClothUI()
}
async function previewClip(entry) {
  if(!model){status('Load a rigged character first.',true);return}
  if(previewLoading){queuedPreview=entry;return}
  if(busy)return
  previewLoading=true;setBusy(true);status('Preparing '+entry.name+'…')
  await new Promise(r=>setTimeout(r,0))
  try{const clip=await getClip(entry);if(!queuedPreview){playClip(withClothCorrections(clip,entry),entry);status(entry.name+' · '+currentClip.tracks.length+' animated tracks.')}}
  catch(e){console.error(e);status(e.message||String(e),true);syncPreviewSelection()}
  finally{
    previewLoading=false;setBusy(false)
    const next=queuedPreview;queuedPreview=null
    if(next)previewClip(next)
  }
}
function setLoop(){
  if(!currentAction)return
  currentAction.setLoop($('loop').checked?THREE.LoopRepeat:THREE.LoopOnce,$('loop').checked?Infinity:1)
}
for(const p of STRESS_POSES)$('stress-pose').add(new Option(p.label,p.id))
const canonical=s=>(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
async function stressPreview(native){
 if(busy||!model){status('Load a rigged GLB first.',true);return}
 const p=STRESS_POSES.find(p=>p.id===$('stress-pose').value);
 const entry=native?existing.find(e=>canonical(e.name)===canonical('Native Stress '+p.label)):library.find(e=>e.stress===p.id);
 if(!entry){status('No matching native pose. Export a benchmark GLB from Character Studio → Stress tests.',true);return}
 await previewClip(entry);
 if(activeId===entry.id&&currentAction){seekPaused(1.1);status(entry.name+' · held at 1.10s. Use Check current pose to inspect.')}
}
$('stress-native').onclick=()=>stressPreview(true)
$('stress-retarget').onclick=()=>stressPreview(false)
$('play').onclick=()=>{if(!currentAction)return;if(currentAction.isRunning()){currentAction.paused=true}else{if(currentAction.time>=currentClip.duration-.001){currentAction.reset();setLoop()}currentAction.paused=false;currentAction.play()}playLabel()}
$('seek').oninput=()=>{if(!currentAction)return;currentAction.enabled=true;currentAction.paused=true;currentAction.time=Number($('seek').value);mixer.update(0);playLabel()}
$('loop').onchange=setLoop
$('package-preview').onchange=()=>{const p=selected.get($('package-preview').value);if(p)previewClip(p.entry);else syncPreviewSelection()}
$('bones').onclick=()=>{const value=$('bones').getAttribute('aria-pressed')!=='true';$('bones').setAttribute('aria-pressed',String(value));if(helper)helper.visible=value}
$('frame').onclick=frame;$('rest').onclick=()=>{if(model&&!busy){resetPose();renderLibrary();status('Rest pose.')}}
$('search').oninput=renderLibrary;$('category').onchange=renderLibrary
document.querySelectorAll('.chip').forEach(b=>b.onclick=()=>{$('search').value=b.dataset.filter;renderLibrary()})
$('file').onchange=()=>{const f=$('file').files[0];$('file').value='';if(f)loadCharacter(async()=>loader.parseAsync(await f.arrayBuffer(),''),f.name)}
$('demo').onclick=()=>loadCharacter(()=>loader.loadAsync(new URL('../static/test-files/retarget%20testing/m2m-sample-rig.glb',location.href).href),'Mesh2Motion sample')
$('mixamo-demo').onclick=()=>loadCharacter(()=>loader.loadAsync(new URL('../static/test-files/retarget%20testing/mixamo-sample-rig.glb',location.href).href),'Mixamo sample')
$('reset-map').onclick=()=>{if(model&&!busy){autoMap();status('Automatic bone mapping restored.')}}
$('export').onclick=async()=>{
  if(!model||busy||!selected.size)return
  setBusy(true);resetPose();renderLibrary()
  try{
    const clips=[];let i=0
    for(const p of selected.values()){
      status('Preparing animation '+(++i)+' of '+selected.size+' · '+p.entry.name)
      await new Promise(r=>setTimeout(r,0))
      const clip=withClothCorrections(await getClip(p.entry),p.entry).clone();clip.name=p.name;clips.push(clip)
    }
    resetPose();status('Packing geometry, textures, skeleton and '+clips.length+' animations…')
    await new Promise(r=>setTimeout(r,0))
    const output=await new GLTFExporter().parseAsync(model,{binary:true,onlyVisible:false,animations:clips})
    const glb=GlbSkinCleanupService.remove_skin_skeleton_properties(output)
    // Verify the container's animation table before downloading.
    const view=new DataView(glb);const json=JSON.parse(new TextDecoder().decode(new Uint8Array(glb,20,view.getUint32(12,true))))
    if(json.animations?.length!==clips.length||!json.skins?.length)throw Error('Export validation failed: animation or skin count did not match.')
    const url=URL.createObjectURL(new Blob([glb],{type:'model/gltf-binary'}))
    const a=document.createElement('a');a.href=url;a.download=($('filename').value.trim().replace(/\.glb$/i,'').replace(/[\\/:*?"<>|]/g,'_')||'character-animated')+'.glb';a.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
    status('Exported '+clips.length+' named animations · '+(glb.byteLength/1048576).toFixed(1)+' MB. Check your Downloads.')
  }catch(e){console.error(e);status(e.message||String(e),true)}finally{setBusy(false)}
}
const ready=(async()=>{
  const response=await fetch(asset('manifest.json'));if(!response.ok)throw Error('Animation catalog could not load.')
  manifest=(await response.json()).rigs.human
  library=manifest.animations.map((a,i)=>({...a,id:'library-'+i})).concat(STRESS_POSES.map(p=>({id:'stress-'+p.id,name:'Retarget Stress · '+p.label,tags:['Anatomical stress tests'],duration:2.2,loop:false,root_motion:false,stress:p.id})))
  for(const tag of [...new Set(library.flatMap(l=>l.tags))].sort())$('category').add(new Option(tag,tag))
  $('category').add(new Option('Existing GLB','Existing GLB'))
  source=(await loader.loadAsync(asset(manifest.skeleton.file))).scene
  sourceBones=RetargetUtils.collect_bones(source)
  if(!sourceBones.length)throw Error('Source skeleton failed to load.')
  service.set_source_armature(source);service.set_skeleton_type(SkeletonType.Human)
  renderLibrary();status(library.length+' human animations ready. Load a rigged GLB or try a sample.')
})()
ready.catch(e=>{console.error(e);status(e.message||String(e),true)})
