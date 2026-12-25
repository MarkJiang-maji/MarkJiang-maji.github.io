// B5 walkthrough viewer (Claude). Model and baked lighting come from B5-walkthrough-v11-claude.blend.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const $ = (id) => document.getElementById(id);
const view = $('view');
const mobile = matchMedia('(pointer: coarse)').matches;
const Q = new URLSearchParams(location.search);

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
const PR = Math.min(devicePixelRatio, mobile ? 1.75 : 2);
renderer.setPixelRatio(PR);
renderer.toneMapping = Q.get('tm') === 'neutral' ? THREE.NeutralToneMapping : THREE.AgXToneMapping;
// white balance before tone mapping: the baked lamps come out warmer than the phone video (measured wall 155/149/142 vs 173/171/167)
{ const wb = (Q.get('wb') || '0.95,1.0,1.1').split(',').map(Number);
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment;
  const mul = '\n\tcolor *= vec3(' + wb.map((v) => v.toFixed(3)).join(',') + ');';
  for (const f of ['AgXToneMapping', 'NeutralToneMapping'])
    THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace('vec3 ' + f + '( vec3 color ) {', 'vec3 ' + f + '( vec3 color ) {' + mul); }
renderer.toneMappingExposure = +(Q.get('ev') || 3.2);
view.appendChild(renderer.domElement);
// phones can drop the 3D context when memory runs low; say so instead of showing a frozen frame
renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); const d = document.createElement('div'); d.id = 'load'; d.innerHTML = '<div>3D 畫面被瀏覽器暫停了，請重新整理頁面。</div>'; document.body.appendChild(d); });
const scene = new THREE.Scene();
// reflections for metal and glossy parts only (lighting itself comes from the baked lightmap)
const ENV = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

// dusk sky seen through the windows (rendered from the .blend world, stored x60)
new THREE.TextureLoader().load('sky-claude.jpg?v=1798176826', (t) => {
  t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
  scene.background = t; scene.backgroundIntensity = +(Q.get('sky') || 2.4);
});
scene.background = new THREE.Color(0x15151c);

const camera = new THREE.PerspectiveCamera(65, 1, 0.03, 80);
camera.rotation.order = 'YXZ';

// ---------- procedural finishes (the .blend uses node textures glTF cannot carry) ----------
const glsl_hash = `float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}`;
function patterned(mat, body) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <worldpos_vertex>',
      '#include <worldpos_vertex>\n vWP = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vWP;\n' + glsl_hash + '\n' + sh.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n' + body);
  };
  mat.customProgramCacheKey = () => body;
}
// a few strips of the balcony brick sit 7 cm inside the main bath's north wall (x 7.5-9.2, y 4.8-8.6 in plan);
// drop those so the bath's own white wall tile shows, as in the video
const BRICK = `{ if (vWP.x > 7.45 && vWP.x < 9.3 && -vWP.z > 4.7 && -vWP.z < 8.62) discard;
  float u=(vWP.x+vWP.z)/0.227, v=vWP.y/0.06, r=floor(v); u+=mod(r,2.0)*0.5;
  vec2 cell=vec2(floor(u),r); float fu=fract(u), fv=fract(v);
  float s=h21(cell); vec3 c=s<0.35?mix(vec3(0.07),vec3(0.16),s/0.35):mix(vec3(0.3,0.3,0.29),vec3(0.72,0.71,0.69),(s-0.35)/0.65);
  if(fu<0.02||fv<0.07) c=vec3(0.55,0.54,0.52); diffuseColor.rgb=c; }`;
// main bath wall tile: the exported grout-line mesh came out scrambled (a black crackle), so draw the grout here instead
const BATHTILE = `{ if (vWP.x > 7.45 && vWP.x < 9.3 && -vWP.z > 4.7 && -vWP.z < 8.62) {
  float u=(vWP.x - vWP.z)/0.6, v=vWP.y/0.3; vec2 f=fract(vec2(u,v)); vec2 w=fwidth(vec2(u,v))*0.75 + vec2(0.0035, 0.007);
  float g=max(1.0-smoothstep(0.0,w.x,min(f.x,1.0-f.x)), 1.0-smoothstep(0.0,w.y,min(f.y,1.0-f.y)));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62,0.62,0.6), g*0.8); } }`;
// kitchen walls are tiled to the ceiling in the video (30 x 60 cm, pale grout)
const KITCHENTILE = `{ float u=(vWP.x - vWP.z)/0.6, v=vWP.y/0.3; vec2 f=fract(vec2(u,v)); vec2 w=fwidth(vec2(u,v))*0.75 + vec2(0.0035, 0.007);
  float g=max(1.0-smoothstep(0.0,w.x,min(f.x,1.0-f.x)), 1.0-smoothstep(0.0,w.y,min(f.y,1.0-f.y)));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.66,0.65,0.62), g*0.75); }`;
const TERRAZZO = `{ vec2 q=floor(vWP.xz*150.0); float s=h21(q); float t=h21(q+17.0);   // darker, coarser speckle, as on the video's bath floor
  vec3 c=s<0.3?vec3(0.09,0.09,0.1):(s<0.62?vec3(0.24,0.24,0.25):(s<0.9?vec3(0.4,0.4,0.39):vec3(0.62,0.61,0.59)));
  diffuseColor.rgb=mix(c, vec3(0.28), 0.25*t); }`;

let LM = null, LMI = Math.PI, lmCPU = null, lmScale = 1;
const matCache = new Map();
function finish(mesh) {
  const m = mesh.material; if (!m) return;
  const n = m.name || '';
  if (n === 'Walkthrough finish 15') { mesh.visible = false; return; }  // scrambled grout-line mesh in the main bath (see BATHTILE)
  if (matCache.has(m)) { mesh.material = matCache.get(m); return; }
  let out = m;
  if (/Window glass|north glass|glazing|Shower glass/i.test(n)) {
    out = new THREE.MeshPhysicalMaterial({ name: n, color: /Shower/.test(n) ? 0xdfeeee : 0x2a3438, transparent: true,
      opacity: /Shower/.test(n) ? 0.12 : 0.18, roughness: 0.04, depthWrite: false, envMapIntensity: 0 });
    mesh.renderOrder = 2;
  } else if (/Flush LED diffuser/.test(n)) {
    out = new THREE.MeshBasicMaterial({ name: n, color: new THREE.Color(1.0, 0.95, 0.88).multiplyScalar(1.6) });
  } else {
    if (/strip brick/.test(n)) patterned(m, BRICK);
    else if (/^(Finish 7|Walkthrough finish 4)$/.test(n)) patterned(m, BATHTILE);
    else if (/^Kitchen (north|south east|balcony upper|balcony lower)$/.test(n)) patterned(m, KITCHENTILE);
    else if (n === 'Walkthrough finish 2') {  // floor drains are dark matte steel in the video; shower frames stay chrome
      patterned(m, `{ if (vWP.y < 0.03) diffuseColor.rgb = vec3(0.16,0.16,0.155); }`);
      const pb = m.onBeforeCompile; m.onBeforeCompile = (sh, r) => { pb(sh, r);
        sh.fragmentShader = sh.fragmentShader.replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n if (vWP.y < 0.03) { metalnessFactor = 0.0; roughnessFactor = 0.7; }')
          .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n if (vWP.y < 0.03) { radiance *= 0.0; iblIrradiance *= 0.0; }'); };  // keep chrome on frames and the smoke detector
      const pk = m.customProgramCacheKey; m.customProgramCacheKey = () => pk() + '|drain'; }  // floor drains are dark steel in the video; shower frames stay chrome
    else if (n === 'Walkthrough finish 17') m.color.setRGB(0.26, 0.012, 0.012);  // fire alarm box: deep red in the video, came out salmon
    else if (/^Walkthrough finish (1[89]|2[0-6])$/.test(n)) {  // balcony brick tiles: the video shows greys and charcoal, not browns
      const l = m.color.r * 0.3 + m.color.g * 0.59 + m.color.b * 0.11; m.color.setRGB(l * 1.02, l, l * 0.97); }
    else if (n === 'Main Bath' || /Walkthrough finish 27|tiles · Main Bath/.test(n)) patterned(m, TERRAZZO);
    else if (/woodgrain/.test(n)) { m.color.set(0xb4b1aa); m.roughness = 0.5; }
    else if (GLOSSY.test(n)) { m.color.set(0xe6e3de); m.userData.lmBoost = 1.2; m.roughness = 0.6; }  // the mirror pass gives the gloss; a glossy base would darken the tile at grazing angles
    else if (n === 'Service Balcony' || n === 'Secondary Ensuite' || n === 'Guest Bath') { m.color.set(0x8f8a82); m.userData.lmBoost = FLOOR ? 1.0 : 1.8; }
    else if (/^(Entry \/ Living \/ Dining|Main Bedroom|Bedroom 1|Bedroom 2|Secondary Bedroom|Kitchen)$/.test(n)) { m.color.set(0xd2cec7); m.userData.lmBoost = FLOOR ? 1.0 : 2.4; }
    if (m.emissive && m.emissiveIntensity > 0 && m.emissive.getHex() !== 0) m.emissiveIntensity *= 0.6;
    m.lightMap = LM; m.lightMapIntensity = LMI * (m.userData.lmBoost || 1);
    // faces were turned to face the rooms before baking, so draw one side only: this ends the flicker where a
    // back face sits a millimetre behind a finish layer (e.g. the balcony sill)
    if (!Q.has('both')) m.side = THREE.FrontSide;
    if (FLOOR && FLOOR_MATS.test(n)) addFloorLM(m);
    const k = m.metalness > 0.4 ? 0.55 : (m.roughness < 0.3 && !GLOSSY.test(n) ? 0.12 : 0);
    m.envMap = k > 0 ? ENV : null; m.envMapIntensity = k;
    if (m.metalness > 0.4) m.roughness = Math.max(m.roughness, 0.3);
    if (/Brushed stainless/.test(n)) { m.color.set(0xb0b0ae); m.roughness = 0.38; m.envMapIntensity = 0.16; }  // hood and sterilizer read as steel, not white
  }
  matCache.set(m, out); mesh.material = out;
}


// ---------- glossy porcelain floor: real mirror reflection of windows and lamps, faded by a fresnel term ----------
const GLOSSY = /^Grout and ceramic tiles · (Entry \/ Living \/ Dining|Main Bedroom|Bedroom 1|Bedroom 2|Secondary Bedroom|Kitchen)$/;
const FloorShader = {
  name: 'B5FloorReflection',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, strength: { value: 1 }, expo: { value: 5 } },
  vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vW;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main(){ vUv = textureMatrix * vec4(position,1.0); vec4 w = modelMatrix*vec4(position,1.0); vW=w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `uniform vec3 color; uniform sampler2D tDiffuse; uniform float strength; uniform float expo; varying vec4 vUv; varying vec3 vW;
    #include <logdepthbuf_pars_fragment>
    void main(){
      #include <logdepthbuf_fragment>
      vec3 uvw = vUv.xyz / vUv.w; vec2 d = vec2(0.0015, 0.0025);
      vec3 r = texture2D(tDiffuse, uvw.xy).rgb*0.4 + texture2D(tDiffuse, uvw.xy+d).rgb*0.15 + texture2D(tDiffuse, uvw.xy-d).rgb*0.15
             + texture2D(tDiffuse, uvw.xy+vec2(d.x,-d.y)).rgb*0.15 + texture2D(tDiffuse, uvw.xy+vec2(-d.x,d.y)).rgb*0.15;
      vec3 v = normalize(cameraPosition - vW); float c = clamp(v.y, 0.0, 1.0);
      float F = 0.10 + 0.62*pow(1.0-c, 4.0);
      // the reflection is added on top of an already exposed floor, so expose it here and keep it soft,
      // otherwise the reflected sky and lamps clip to white
      // blend over the floor (not add): dark frames and the dusk sky show in the reflection as in the video,
      // instead of everything bright adding up to white
      float a = clamp(F * strength * 0.75, 0.0, 0.9);
      gl_FragColor = vec4(r * color, a);   // linear; the renderer's own tone mapping and exposure apply, same as the room
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
let floorMirror = null;
function buildFloorMirror(model) {
  const pos = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  model.traverse((o) => {
    if (!o.isMesh) return; const nm = o.material.name || '';
    if (!o.isMesh || !/^(Entry \/ Living \/ Dining|Main Bedroom|Bedroom 1|Bedroom 2|Secondary Bedroom|Kitchen)$/.test(nm)) return;  // the full floor slab under the tiles
    const g = o.geometry, P = g.attributes.position, I = g.index;
    const n = I ? I.count : P.count;
    for (let i = 0; i < n; i += 3) {
      const ia = I ? I.getX(i) : i, ib = I ? I.getX(i + 1) : i + 1, ic = I ? I.getX(i + 2) : i + 2;
      a.fromBufferAttribute(P, ia).applyMatrix4(o.matrixWorld); b.fromBufferAttribute(P, ib).applyMatrix4(o.matrixWorld); c.fromBufferAttribute(P, ic).applyMatrix4(o.matrixWorld);
      if (Math.max(a.y, b.y, c.y) > 0.03 || Math.min(a.y, b.y, c.y) < -0.01) continue;
      pos.push(a.x, -a.z, 0, b.x, -b.z, 0, c.x, -c.z, 0);
    }
  });
  if (!pos.length) return;
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const k = mobile ? 0.5 : 0.75;
  floorMirror = new Reflector(geo, { shader: FloorShader, textureWidth: innerWidth * k * devicePixelRatio, textureHeight: innerHeight * k * devicePixelRatio, clipBias: 0.0005, multisample: 0, color: 0xffffff });
  floorMirror.material.transparent = true; floorMirror.material.toneMapped = true; floorMirror.material.blending = THREE.NormalBlending; floorMirror.material.depthWrite = false;
  floorMirror.material.uniforms.strength.value = +(Q.get('refl') || 1.6);
  // the mirrored camera looks up through the windows into the bright upper sky; the video's floor shows a dim purple sky there
  { const orig = floorMirror.onBeforeRender; const SKYK = +(Q.get('reflsky') || 0.1);
    floorMirror.onBeforeRender = function (...args) { const sc = args[1], bi = sc.backgroundIntensity; sc.backgroundIntensity = bi * SKYK; orig.apply(this, args); sc.backgroundIntensity = bi; }; }
  floorMirror.rotation.x = -Math.PI / 2; floorMirror.position.y = 0.009;  floorMirror.renderOrder = 1;  // y 9 mm: above every tile (compressed positions put some tiles 4-5 mm up)
  scene.add(floorMirror);
}


// ---------- soft glare around the ceiling lights, as a phone camera shows them ----------
function addGlare(lamps) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,248,236,1)'); gr.addColorStop(0.18, 'rgba(255,244,228,0.55)'); gr.addColorStop(0.5, 'rgba(255,240,220,0.12)'); gr.addColorStop(1, 'rgba(255,240,220,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  for (const [x, y, z, e] of lamps) {
    if (z < 2.4 || e < 20) continue;            // only the flush ceiling LEDs
    const m = new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, toneMapped: false });
    const sp = new THREE.Sprite(m); sp.position.set(x, z - 0.03, -y); sp.scale.setScalar(0.75); sp.renderOrder = 3;
    scene.add(sp); highParts.push(sp);
  }
}


// ---------- grout: the slab under the tiles is mostly in the tiles' shadow in the bake, so the thin
// visible gaps came out black; light them with the average of their own room's tiles instead ----------
const GROUT_ROOMS = ['Entry / Living / Dining', 'Main Bedroom', 'Bedroom 1', 'Bedroom 2', 'Secondary Bedroom', 'Kitchen', 'Service Balcony', 'Secondary Ensuite', 'Guest Bath'];
function lightGrout(model) {
  if (FLOOR) return;
  const tiles = {}, bases = {};
  model.traverse((o) => {
    if (!o.isMesh) return; const n = o.material.name || '';
    for (const r of GROUT_ROOMS) { if (n === r) (bases[r] = bases[r] || []).push(o); if (n === 'Grout and ceramic tiles · ' + r) (tiles[r] = tiles[r] || []).push(o); }
  });
  for (const r of GROUT_ROOMS) {
    if (!bases[r] || !tiles[r] || !lmCPU) continue;
    let sum = 0, cnt = 0;
    for (const t of tiles[r]) {
      const uv = t.geometry.attributes.uv1; if (!uv) continue;
      const step = Math.max(1, Math.floor(uv.count / 400));
      for (let i = 0; i < uv.count; i += step) {
        const u = Math.min(511, Math.max(0, Math.floor(uv.getX(i) * 512))), v = Math.min(511, Math.max(0, Math.floor(uv.getY(i) * 512)));
        const k = (v * 512 + u) * 4; const E = (srgb2lin(lmCPU[k]) + srgb2lin(lmCPU[k + 1]) + srgb2lin(lmCPU[k + 2])) / 3 / lmScale;
        if (E > 0) { sum += E; cnt++; }
      }
    }
    if (!cnt) continue;
    const E = sum / cnt, alb = /Balcony|Ensuite|Guest/.test(r) ? 0.32 : 0.62;
    const mat = new THREE.MeshBasicMaterial({ name: r + ' grout', color: new THREE.Color(alb * E, alb * E * 0.98, alb * E * 0.95) });
    for (const b of bases[r]) b.material = mat;
  }
}


// ---------- floors light from a plan-view map: neighbouring tiles share one smooth light field ----------
let FLOOR = null;   // { tex, box: Vector4(x0, y0, w, h), k }
const FLOOR_MATS = /^(Grout and ceramic tiles · .*|Entry \/ Living \/ Dining|Main Bedroom|Bedroom 1|Bedroom 2|Secondary Bedroom|Kitchen|Service Balcony|Secondary Ensuite|Guest Bath|Main Bath|Walkthrough finish 27|Common hall floor dark \| claude)$/;
function addFloorLM(mat) {
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev && prev !== THREE.Material.prototype.onBeforeCompile) prev.call(mat, sh, r);
    sh.uniforms.floorLM = { value: FLOOR.tex }; sh.uniforms.floorBox = { value: FLOOR.box }; sh.uniforms.floorI = { value: FLOOR.k };
    if (!/varying vec3 vWP;/.test(sh.vertexShader)) {
      sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vWP = (modelMatrix * vec4(transformed,1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vWP;\n' + sh.fragmentShader;
    }
    sh.fragmentShader = 'uniform sampler2D floorLM; uniform vec4 floorBox; uniform float floorI;\n' + sh.fragmentShader.replace('#include <lights_fragment_maps>',
      THREE.ShaderChunk.lights_fragment_maps.replace(
        'vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );\n\t\tvec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;',
        'vec3 lightMapIrradiance;\n\t\tif (vWP.y < 0.04) { vec2 fuv = vec2((vWP.x - floorBox.x) / floorBox.z, (-vWP.z - floorBox.y) / floorBox.w);\n\t\t  lightMapIrradiance = texture2D(floorLM, fuv).rgb * floorI * lightMapIntensity / ' + LMI.toFixed(6) + '; }\n\t\telse lightMapIrradiance = texture2D( lightMap, vLightMapUv ).rgb * lightMapIntensity;'));
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '|floorlm';
}

// ---------- viewpoints ----------
const ROOMS = [['A_entry', '玄關'], ['B_living', '客餐廳'], ['C2_kitchen', '廚房'], ['D_bath', '主浴'], ['E_bedroom', '主臥'], ['F_balcony', '陽台']];
const EYE = 1.5, RADIUS = 0.22;
const state = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, pitch: 0, top: false };
let views = {};
function goTo(key) {
  const v = views[key]; if (!v) return;
  const [p, r] = v;
  state.pos.set(p[0], EYE, -p[1]); state.vel.set(0, 0, 0);
  state.yaw = r[2]; state.pitch = THREE.MathUtils.clamp(r[0] - Math.PI / 2, -0.6, 0.6) * 0.6;
  setTop(false);
}
const highParts = [];
function setTop(on) {
  state.top = on;
  highParts.forEach((o) => (o.visible = !on));
  if (floorMirror) floorMirror.visible = !on;
  document.querySelectorAll('#rooms .btn').forEach((b) => b.classList.toggle('on', on ? b.dataset.k === 'top' : false));
  $('joy').style.display = on ? 'none' : '';
}

// ---------- doors ----------
const doors = [];        // {pivot, closed, open, target, cur}
const colliders = [];    // meshes used for walking collision
function makeDoor(root, d) {
  const node = root.getObjectByName(d.node); if (!node) return;
  const pivot = new THREE.Group(); pivot.name = 'pivot ' + d.node;
  pivot.position.set(d.hinge[0], 0, -d.hinge[1]);
  root.add(pivot); pivot.updateMatrixWorld(true); pivot.attach(node);
  const door = { pivot, closed: d.closed, open: d.open, cur: 0, target: 0 };
  node.traverse((o) => { o.userData.door = door; });
  doors.push(door);
}
function toggleDoor(door) {
  const isOpen = Math.abs(door.target - door.open) < Math.abs(door.target - door.closed);
  door.target = isOpen ? door.closed : door.open;
}

// ---------- load ----------
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const texLoader = new THREE.TextureLoader();
const bar = $('bar').firstElementChild;
Promise.all([
  fetch('scene-claude.json?v=1798176826').then((r) => r.json()),
  new Promise((res, rej) => texLoader.load('lm-claude.jpg?v=1798176826', res, undefined, rej)),
  new Promise((res) => texLoader.load('floor-claude.jpg?v=1798176826', res, undefined, () => res(null))),
  new Promise((res, rej) => loader.load('b5-claude.glb?v=1798176826', res, (e) => {
    if (e.total) bar.style.width = (100 * e.loaded / e.total).toFixed(0) + '%';
  }, rej)),
]).then(([info, lm, fl, gltf]) => {
  views = info.cams;
  if (fl && info.floorLM && !Q.has('nofloor')) { fl.colorSpace = THREE.SRGBColorSpace; const f = info.floorLM;
    FLOOR = { tex: fl, box: new THREE.Vector4(f.x0, f.y0, f.w, f.h), k: Math.PI / f.scale }; }
  lm.flipY = false; lm.colorSpace = THREE.SRGBColorSpace; lm.channel = 1;
  lm.anisotropy = 4; LM = lm; LMI = Math.PI / (info.lmScale || 1);
  { const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
    g.drawImage(lm.image, 0, 0, 512, 512); lmCPU = g.getImageData(0, 0, 512, 512).data; lmScale = info.lmScale || 1; }
  const model = gltf.scene; scene.add(model);
  model.updateMatrixWorld(true);
  for (const d of info.doors || []) makeDoor(model, d);
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!o.isMesh) return;
    finish(o);
    o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
    const n = (o.material && o.material.name) || '';
    if (b.min.y > 2.0 || /^Ceiling ·|beam|drop|Flush LED|conduit|pipe|soffit|Smoke|vent|heater|grille|Panasonic/i.test(n)) highParts.push(o);
    if (b.min.y < 1.6 && b.max.y > 0.12) { o.geometry.computeBoundsTree(); colliders.push(o); }
    else if (o.material.lightMap) { o.geometry.computeBoundsTree(); meterExtra.push(o); }
  });
  buildFloorMirror(model);
  lightGrout(model);
  addGlare(info.lamps || []);
  const rooms = $('rooms');
  for (const [k, label] of ROOMS) {
    const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.dataset.k = k;
    b.onclick = () => goTo(k); rooms.appendChild(b);
  }
  const t = document.createElement('button'); t.className = 'btn'; t.textContent = '俯視'; t.dataset.k = 'top';
  t.onclick = () => setTop(!state.top); rooms.appendChild(t);
  goTo(SHOT || Q.get('room') || 'A_entry');
  if (SHOT) { const v = views[SHOT]; state.pitch = v[1][0] - Math.PI / 2; resize(); document.querySelectorAll('#top,#joy,#hint').forEach((e) => (e.style.display = 'none')); }
  $('load').remove();
  window.__b5 = { THREE, scene, camera, state, doors, goTo, renderer, pickDoor, keys, joy, setTop };
  window.__b5ready = true;
}).catch((e) => { $('msg').textContent = '模型載入失敗：' + e.message; console.error(e); });

// ---------- input: keys, drag-to-look, tap a door, on-screen joystick ----------
const keys = new Set();
addEventListener('keydown', (e) => { keys.add(e.code); if (e.code === 'KeyE') useAhead(); });
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

const ray = new THREE.Raycaster();
function pickDoor(ndcX, ndcY) {
  ray.setFromCamera({ x: ndcX, y: ndcY }, camera); ray.far = 3.5; ray.firstHitOnly = true;
  const hits = ray.intersectObjects(colliders, false);
  const h = hits[0]; if (!h) return false;
  let door = h.object.userData.door;
  if (!door) {  // tapped the frame or the wall right beside a door: take the nearest door within reach
    let best = 1.25;
    for (const d of doors) {
      const dist = Math.hypot(h.point.x - d.pivot.position.x, h.point.z - d.pivot.position.z);
      if (dist < best) { best = dist; door = d; }
    }
  }
  if (door) { toggleDoor(door); return true; }
  return false;
}
function useAhead() { pickDoor(0, 0); }

let look = null;
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => {
  look = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!look || look.id !== e.pointerId) return;
  const dx = e.clientX - look.x, dy = e.clientY - look.y; look.x = e.clientX; look.y = e.clientY;
  if (state.top) { topPan.x -= dx * topScale(); topPan.z -= dy * topScale(); return; }
  const k = mobile ? 0.005 : 0.0035;
  state.yaw += dx * k; state.pitch = THREE.MathUtils.clamp(state.pitch + dy * k, -1.2, 1.2);
});
const endLook = (e) => {
  if (!look || look.id !== e.pointerId) return;
  const moved = Math.hypot(e.clientX - look.sx, e.clientY - look.sy), dt = performance.now() - look.t;
  look = null;
  if (e.type === 'pointerup' && moved < 8 && dt < 400 && !state.top) {
    const r = canvas.getBoundingClientRect();
    pickDoor(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }
};
canvas.addEventListener('pointerup', endLook); canvas.addEventListener('pointercancel', endLook);

const joy = { x: 0, y: 0, id: null };
const pad = $('joy'), knob = $('knob');
function joyMove(e) {
  const r = pad.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let dx = e.clientX - cx, dy = e.clientY - cy; const R = r.width / 2 - 18, d = Math.hypot(dx, dy);
  if (d > R) { dx *= R / d; dy *= R / d; }
  joy.x = dx / R; joy.y = dy / R; knob.style.transform = `translate(${dx}px,${dy}px)`;
}
pad.addEventListener('pointerdown', (e) => { joy.id = e.pointerId; pad.setPointerCapture(e.pointerId); joyMove(e); e.preventDefault(); });
pad.addEventListener('pointermove', (e) => { if (e.pointerId === joy.id) joyMove(e); });
const joyEnd = (e) => { if (e.pointerId !== joy.id) return; joy.id = null; joy.x = joy.y = 0; knob.style.transform = ''; };
pad.addEventListener('pointerup', joyEnd); pad.addEventListener('pointercancel', joyEnd);

// ---------- top view ----------
const topPan = new THREE.Vector3(1.7, 0, -6.2);
const topScale = () => 0.02;

// ---------- collision: rays at knee and chest height, slide along walls ----------
const cRay = new THREE.Raycaster(); cRay.firstHitOnly = true;
const tmpO = new THREE.Vector3(), tmpD = new THREE.Vector3();
function blocked(from, dir, dist) {
  for (const h of [0.35, 0.95, 1.45]) {
    tmpO.set(from.x, h, from.z); tmpD.copy(dir);
    cRay.set(tmpO, tmpD); cRay.far = dist + RADIUS;
    if (cRay.intersectObjects(colliders, false).length) return true;
  }
  return false;
}
function moveWithCollision(step) {
  const len = step.length(); if (len < 1e-6) return;
  const dir = step.clone().divideScalar(len);
  if (!blocked(state.pos, dir, len)) { state.pos.add(step); return; }
  for (const axis of [new THREE.Vector3(step.x, 0, 0), new THREE.Vector3(0, 0, step.z)]) {
    const l = axis.length(); if (l < 1e-6) continue;
    if (!blocked(state.pos, axis.clone().divideScalar(l), l)) state.pos.add(axis);
  }
}


// ---------- auto exposure, like the phone camera in the video: meter what is in view ----------
const meterRay = new THREE.Raycaster(); meterRay.firstHitOnly = true;
const srgb2lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
let evCur = null; const EV_C = +(Q.get('evc') || 0.35), EV_A = +(Q.get('eva') || 0.9), EV_MAX = +(Q.get('evmax') || 20);  // fitted Dec 25 by measuring wall/floor colours against the video in the bedroom and living room
function meter() {
  if (!lmCPU) return null;
  let sum = 0, n = 0;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) {
    meterRay.setFromCamera({ x: -0.8 + i * 0.4, y: -0.6 + j * 0.4 }, camera); meterRay.far = 30;
    const h = meterRay.intersectObjects(colliders.concat(meterExtra), false)[0];
    if (!h || !h.uv1) continue;
    const u = Math.min(511, Math.max(0, Math.floor(h.uv1.x * 512))), v = Math.min(511, Math.max(0, Math.floor(h.uv1.y * 512)));
    const k = (v * 512 + u) * 4;
    const E = (0.2126 * srgb2lin(lmCPU[k]) + 0.7152 * srgb2lin(lmCPU[k + 1]) + 0.0722 * srgb2lin(lmCPU[k + 2])) / lmScale;
    const c = h.object.material.color; const alb = c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : 0.6;
    sum += Math.log(Math.max(E * alb, 1e-4)); n++;
  }
  return n ? Math.exp(sum / n) : null;
}
const meterExtra = [];


// ---------- room names in the top view ----------
const ROOM_LABELS = [['玄關', -3.4, 7.9], ['客餐廳', 1.9, 4.6], ['廚房', 3.9, 9.7], ['主臥', 8.2, 2.4], ['主浴', 8.4, 6.7],
  ['臥室一', 5.0, 1.9], ['臥室二', 5.6, 7.5], ['次臥', 1.0, 10.5], ['客浴', 6.15, 5.45], ['次臥浴室', 3.9, 11.65], ['工作陽台', 7.2, 10.9]];
const labelEls = ROOM_LABELS.map(([t, x, y]) => {
  const e = document.createElement('div'); e.className = 'rlabel'; e.textContent = t; document.body.appendChild(e);
  e.addEventListener('click', () => { state.pos.set(x, EYE, -y); state.vel.set(0, 0, 0); state.pitch = 0; setTop(false); });  // tap a name to stand in that room
  return e;
});
const lv = new THREE.Vector3();
function placeLabels() {
  ROOM_LABELS.forEach(([, x, y], i) => {
    const e = labelEls[i];
    if (!state.top) { e.style.display = 'none'; return; }
    lv.set(x, 0.1, -y).project(camera);
    e.style.display = 'block';
    e.style.left = ((lv.x * 0.5 + 0.5) * innerWidth) + 'px'; e.style.top = ((0.5 - lv.y * 0.5) * innerHeight) + 'px';
  });
}

// ---------- loop ----------
const SHOT = Q.get('shot');   // ?shot=B_living: portrait 9:16 frame with the filmed lens, for side-by-side checks
function resize() {
  let w = innerWidth, h = innerHeight;
  if (SHOT) { w = Math.round(h * 9 / 16); renderer.domElement.style.width = w + 'px'; renderer.domElement.style.margin = '0 auto'; }
  const asp = w / h;
  renderer.setPixelRatio(PR); renderer.setSize(w, h, false); camera.aspect = asp;
  // some browsers hand back a smaller drawing buffer than asked for (memory caps on phones and remote
  // browsers); rendering at the asked size would then show only one corner, so match what we got
  const gl = renderer.getContext(), cv = renderer.domElement;
  if (gl.drawingBufferWidth < cv.width - 1 || gl.drawingBufferHeight < cv.height - 1) {
    renderer.setPixelRatio(PR * Math.min(gl.drawingBufferWidth / cv.width, gl.drawingBufferHeight / cv.height));
    renderer.setSize(w, h, false);
  }
  // portrait phones: keep ~84 deg across like the filmed video; landscape: 62 deg tall
  camera.fov = asp < 1 ? THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(42)) / asp)) : 62;
  if (SHOT && views[SHOT]) camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(18 / views[SHOT][2]));
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

const clock = new THREE.Clock();
let hintTick = 0;
const doorTip = document.createElement('div'); doorTip.id = 'doortip'; doorTip.textContent = '點一下門就會開關'; document.body.appendChild(doorTip);
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), want = new THREE.Vector3();
function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  for (const d of doors) {
    if (Math.abs(d.cur - d.target) > 1e-4) {
      d.cur += (d.target - d.cur) * Math.min(1, dt * 5);
      if (Math.abs(d.cur - d.target) < 0.002) d.cur = d.target;
      d.pivot.rotation.y = d.cur; d.pivot.updateMatrixWorld(true);
    }
  }
  if (state.top) {
    camera.position.set(topPan.x, 19, topPan.z);
    camera.rotation.set(-Math.PI / 2, 0, 0);
  } else {
    let mx = 0, mz = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
    if (keys.has('KeyA')) mx -= 1;
    if (keys.has('KeyD')) mx += 1;
    if (keys.has('ArrowLeft')) state.yaw += 1.6 * dt;
    if (keys.has('ArrowRight')) state.yaw -= 1.6 * dt;
    // joystick: up/down walks, left/right turns gently and strafes a little
    mz -= joy.y; mx += joy.x * 0.35; state.yaw -= joy.x * 1.1 * dt;
    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.4 : 1.25;
    fwd.set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
    right.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
    want.set(0, 0, 0).addScaledVector(fwd, mz).addScaledVector(right, mx);
    if (want.length() > 1) want.normalize();
    want.multiplyScalar(speed);
    state.vel.lerp(want, Math.min(1, dt * 8));
    moveWithCollision(state.vel.clone().multiplyScalar(dt));
    camera.position.set(state.pos.x, EYE, state.pos.z);
    camera.rotation.set(state.pitch, state.yaw, 0);
  }
  placeLabels();
  if (state.top) renderer.toneMappingExposure = 11;
  else if (!Q.has('ev') && (hintTick % 6 === 0)) {
    const L = meter();
    if (L) { const target = THREE.MathUtils.clamp(EV_C * Math.pow(L, -EV_A), 2.5, EV_MAX); evCur = evCur == null ? target : evCur + (target - evCur) * 0.25; renderer.toneMappingExposure = evCur; window.__ev = [L, target]; }
  }
  if (!state.top && (++hintTick % 10 === 0)) {
    ray.setFromCamera({ x: 0, y: 0 }, camera); ray.far = 2.6; ray.firstHitOnly = true;
    const h = ray.intersectObjects(colliders, false)[0];
    const near = h && (h.object.userData.door || doors.some((d) => Math.hypot(h.point.x - d.pivot.position.x, h.point.z - d.pivot.position.z) < 1.25));
    doorTip.style.opacity = near ? '1' : '0';
  }
  if (floorMirror) floorMirror.material.uniforms.expo.value = renderer.toneMappingExposure;
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(tick);
// a hidden or covered browser window pauses animation frames; ?debug keeps drawing for remote checks
if (Q.has('debug')) setInterval(tick, 250);
