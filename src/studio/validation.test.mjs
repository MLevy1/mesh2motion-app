import assert from 'node:assert/strict'
import * as THREE from 'three'
import {collectMaterials,materialMode,setMaterialMode,captureValidation,validatePose} from './validation.js'
const geometry=new THREE.BufferGeometry()
geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,0,0,0,1,0,0,0,1,0],3))
const opaque=new THREE.MeshStandardMaterial({transparent:true,map:new THREE.DataTexture(new Uint8Array([0,0,0,255]),1,1)})
const shirt=new THREE.Mesh(geometry,opaque);shirt.name='shirt'
const masked=new THREE.MeshStandardMaterial({transparent:true,map:new THREE.DataTexture(new Uint8Array([0,0,0,0]),1,1)})
const shorts=new THREE.Mesh(geometry,masked);shorts.name='Short_Jeans'
const hair=new THREE.Mesh(geometry,masked.clone());hair.name='Hair'
const r=collectMaterials([shirt,shorts,hair]);assert.deepEqual(r.map(x=>x.recommended),['OPAQUE','MASK','BLEND'])
setMaterialMode(r[1],'MASK');assert.equal(materialMode(masked),'MASK');assert(masked.depthWrite)
setMaterialMode(r[1],'original');assert.equal(materialMode(masked),'BLEND')
const records=captureValidation([shirt]);assert.equal(validatePose(records)[0].splits,0)
shirt.geometry.attributes.position.setXYZ(3,.01,0,0);assert.equal(validatePose(records)[0].splits,1)
shirt.geometry.attributes.position.setXYZ(1,3,0,0);assert(validatePose(records)[0].stretched>0)
console.log('Material and deformation validation passed')
