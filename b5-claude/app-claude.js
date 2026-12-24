// B5 v11 walkthrough viewer (Claude). Model: b5-v11-claude.glb exported from B5-walkthrough-v11-claude.blend.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = (id) => document.getElementById(id);
const view = $('view');
const mobile = matchMedia('(pointer: coarse)').matches;

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: !mobile, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.15;
view.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.75;
scene.add(new THREE.HemisphereLight(0xfff2e2, 0x8f8a80, 1.1));

// dusk sky seen through the windows (as filmed at 00:13-03:00)
{
  const c = document.createElement('canvas'); c.width = 4; c.height = 512;
  const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 512);
  gr.addColorStop(0.0, '#141a33'); gr.addColorStop(0.30, '#2e2c4f'); gr.addColorStop(0.44, '#6b5070');
  gr.addColorStop(0.49, '#b07a78'); gr.addColorStop(0.505, '#1b1a1f'); gr.addColorStop(0.6, '#0e0e10'); gr.addColorStop(1, '#070708');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 512);
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
  scene.background = t;
}

const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 80);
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
  mat.needsUpdate = true;
}
const BRICK = `{ float u=(vWP.x+vWP.z)/0.227, v=vWP.y/0.06, r=floor(v); u+=mod(r,2.0)*0.5;
  vec2 cell=vec2(floor(u),r); float fu=fract(u), fv=fract(v);
  float s=h21(cell); vec3 c=mix(vec3(0.07,0.065,0.06),vec3(0.5,0.45,0.38),s);
  if(fu<0.02||fv<0.07) c=vec3(0.35,0.33,0.3); diffuseColor.rgb=c; }`;
const TERRAZZO = `{ vec2 q=floor(vWP.xz*140.0); float s=h21(q);
  vec3 c=s<0.25?vec3(0.1):(s<0.55?vec3(0.3):(s<0.85?vec3(0.46,0.46,0.45):vec3(0.74,0.74,0.72))); diffuseColor.rgb=c; }`;

function finish(mesh) {
  const m = mesh.material; if (!m) return;
  const n = m.name || '';
  if (/Window glass|north glass|glazing/i.test(n)) {
    mesh.material = new THREE.MeshPhysicalMaterial({ name: n, color: 0x2a3438, transparent: true, opacity: 0.16, roughness: 0.04, depthWrite: false });
    mesh.renderOrder = 2;
  } else if (/Shower glass|shower (panel|door)/i.test(n)) {
    mesh.material = new THREE.MeshPhysicalMaterial({ name: n, color: 0xdfeeee, transparent: true, opacity: 0.12, roughness: 0.03, depthWrite: false });
    mesh.renderOrder = 2;
  } else if (/Flush LED diffuser/.test(n)) {
    m.emissive = new THREE.Color(0xfff1df); m.emissiveIntensity = 2.5; m.color.set(0xffffff);
  } else if (/strip brick/.test(n)) {
    patterned(m, BRICK);
  } else if (n === 'Main Bath' || /Walkthrough finish 27|tiles · Main Bath/.test(n)) {
    patterned(m, TERRAZZO);
  } else if (/woodgrain/.test(n)) {
    m.color.set(0xb4b1aa); m.roughness = 0.5;
  }
}

// ---------- viewpoints taken from the cameras in the .blend (Blender Z-up -> three Y-up) ----------
const ROOMS = [['A_entry', '玄關'], ['B_living', '客餐廳'], ['C2_kitchen', '廚房'], ['D_bath', '主浴'], ['E_bedroom', '主臥'], ['F_balcony', '陽台']];
const EYE = 1.45;
const state = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, top: false };
let views = {};
function goTo(key) {
  const v = views[key]; if (!v) return;
  const [p, r] = v;
  state.pos.set(p[0], EYE, -p[1]);
  state.yaw = r[2]; state.pitch = THREE.MathUtils.clamp(r[0] - Math.PI / 2, -0.9, 0.9);
  setTop(false);
}
const highParts = [];
function setTop(on) {
  state.top = on;
  highParts.forEach((o) => (o.visible = !on));
  document.querySelectorAll('#rooms .btn').forEach((b) => b.classList.toggle('on', on ? b.dataset.k === 'top' : false));
  $('joy').style.display = on ? 'none' : '';
}

// ---------- load ----------
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
Promise.all([
  fetch('scene-claude.json').then((r) => r.json()),
  new Promise((res, rej) => loader.load('b5-v11-claude.glb', res, (e) => {
    if (e.total) $('bar').firstElementChild.style.width = (100 * e.loaded / e.total).toFixed(0) + '%';
  }, rej)),
]).then(([info, gltf]) => {
  views = info.cams;
  const model = gltf.scene; scene.add(model);
  model.traverse((o) => {
    if (!o.isMesh) return;
    finish(o);
    o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
    const n = (o.material && o.material.name) || '';
    if (b.min.y > 2.0 || /^Ceiling ·|beam|drop|Flush LED|conduit|pipe|soffit|Smoke|vent|heater|grille|Panasonic/i.test(n)) highParts.push(o);
  });
  const rooms = $('rooms');
  for (const [k, label] of ROOMS) {
    const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.dataset.k = k;
    b.onclick = () => goTo(k); rooms.appendChild(b);
  }
  const t = document.createElement('button'); t.className = 'btn'; t.textContent = '俯視'; t.dataset.k = 'top';
  t.onclick = () => setTop(!state.top); rooms.appendChild(t);
  goTo('A_entry');
  $('load').remove();
  window.__b5ready = true;
}).catch((e) => { $('msg').textContent = '模型載入失敗：' + e.message; console.error(e); });

// ---------- input: keys, drag-to-look, on-screen joystick ----------
const keys = new Set();
addEventListener('keydown', (e) => keys.add(e.code));
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

let look = null;
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => { look = { id: e.pointerId, x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!look || look.id !== e.pointerId) return;
  const dx = e.clientX - look.x, dy = e.clientY - look.y; look.x = e.clientX; look.y = e.clientY;
  if (state.top) { topPan.x -= dx * topScale(); topPan.z -= dy * topScale(); return; }
  const k = mobile ? 0.006 : 0.004;
  state.yaw -= dx * k; state.pitch = THREE.MathUtils.clamp(state.pitch - dy * k, -1.3, 1.3);
});
const endLook = (e) => { if (look && look.id === e.pointerId) look = null; };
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

// ---------- loop ----------
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h;
  camera.fov = w < h ? 72 : 60; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

const clock = new THREE.Clock();
const fwd = new THREE.Vector3(), right = new THREE.Vector3();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (state.top) {
    camera.position.set(topPan.x, 19, topPan.z);
    camera.rotation.set(-Math.PI / 2, 0, 0);
  } else {
    let mx = 0, mz = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
    if (keys.has('KeyA')) mx -= 1;
    if (keys.has('KeyD')) mx += 1;
    if (keys.has('ArrowLeft')) state.yaw += 1.8 * dt;
    if (keys.has('ArrowRight')) state.yaw -= 1.8 * dt;
    mx += joy.x; mz -= joy.y;
    const sp = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 3.0 : 1.5) * dt;
    fwd.set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
    right.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
    state.pos.addScaledVector(fwd, mz * sp).addScaledVector(right, mx * sp);
    camera.position.copy(state.pos);
    camera.rotation.set(state.pitch, state.yaw, 0);
  }
  renderer.render(scene, camera);
});
