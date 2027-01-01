# Animation Studio v0.01.5

A separate, static, browser-based humanoid animation workbench using the Mesh2Motion
retargeting engine, bone mapper, GLB cleanup services and animation assets. The original
Mesh2Motion app is unchanged.

## Use
1. Load a rigged humanoid GLB (or the included Mesh2Motion or Mixamo test character).
2. Review bone mapping if needed. The first version assumes one armature with unique bone names.
3. Choose a library clip to preview. Add several clips using + (each added clip also starts preview). Switch between packaged clips with the preview selector or their play buttons.
4. Rename clips in the export package, then export a single GLB. Clips already embedded in
   uploaded GLBs are included by default and can be removed.

All model processing happens locally in the browser. This version does not autorig
unskinned inputs, import external FBX animation clips, or edit timing beyond preview.
Retargeting supports Mesh2Motion, Mixamo-like humanoid skeletons, and the MakeHuman-js
paired head/tail joint export. The latter uses explicit anatomical pivot mapping and
world-space rotation transfer, leaving helper joints, geometry and skin weights intact.
Other humanoid rigs may need mapping corrections. The Studio automatically detects substantially bent/lowered bind-pose arms and prepares a corrected virtual reference on a detached skeleton; it does not alter the uploaded skeleton, geometry, or weights. This is a heuristic for arm chains rather than full-body IK or collision correction. GLB export reserializes the scene,
so unsupported custom glTF extensions may not be preserved.

## Deformation and materials
Open the Deformation & materials section. Fix material visibility applies suggested
opaque or garment cutout modes, Restore original reverses them, and per-material
controls let you compare opaque, masked and blended rendering. Changes are included
in the exported GLB. Check current pose pauses playback and reports separation
of coincident seam vertices, edges stretched above 1.5x or compressed below 0.5x,
and nearby garment vertices behind visible body triangles. Overlap candidates
are heuristic; missing or deeply intersecting body faces cannot be detected,
and these flags are not automatic collision correction.

## Build and host
From the repository root:
```sh
npm ci
npx vite build --config studio.vite.config.js
python -m http.server 8000
```
Open http://localhost:8000/studio/. The production build is committed at /studio/.
For GitHub Pages, serve the main branch from its root and open /studio/.
Do not host only the studio folder: the app accesses the repository's static/assets
and static/test-files directories relative to the built page. The original Vite
configuration and app are unchanged.

Mesh2Motion source is MIT licensed; its core rigs and animations are CC0, subject
to individual asset attributions. Three.js is MIT licensed.

## v0.01.5 — corrective clothing animation
Preview a clip, open **Correct clothing in this animation**, choose the garment,
and run **Correct this clip**. The solver samples the uncorrected clip (including
the current inspection time), projects nearby garment vertices and triangle
centroids out of visible body surfaces, and converts the bounded displacements
to pre-skinning morph targets. Standard glTF weight channels bake the result
into the chosen animation. The original bone animation is unchanged.
Undo affects only the selected garment and clip. Existing morph-target garments
are not edited, and a 96-target per-garment limit bounds mobile memory use.
This is an approximate local contact solver, not full cloth simulation:
open body masks, deep intersections, folded normals, and intermediate poses
can still produce artifacts. Review each corrected clip before export.
