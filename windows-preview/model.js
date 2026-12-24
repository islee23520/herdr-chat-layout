import * as T from 'three';
import { OrbitControls } from 'addons/controls/OrbitControls.js';

const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const scene = new T.Scene(), camera = new T.PerspectiveCamera(42, 1, 0.01, 1000);
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
const controls = new OrbitControls(camera, canvas);
const sun = new T.DirectionalLight(0xffeedb, 2.5);
sun.position.set(4, 6, 3);
scene.add(new T.HemisphereLight(0xeaf4ff, 0x908397, 2), sun);
const grid = new T.GridHelper(4, 20, 0x728094, 0x394356);
grid.visible = false;
scene.add(grid);

let model, mixer, action, playing = false, pending = false;
let radius = 1, center = new T.Vector3(), last = 0, generation = 0;
let materials = new Map();
const checker = new T.DataTexture(new Uint8Array([
  44,70,135,255, 217,230,244,255, 217,230,244,255, 44,70,135,255,
]), 2, 2);
checker.wrapS = checker.wrapT = T.RepeatWrapping;
checker.repeat.set(12,12);
checker.needsUpdate = true;
const modes = {
  Normals: new T.MeshNormalMaterial({ side: T.DoubleSide }),
  'UV checker': new T.MeshBasicMaterial({ map: checker, side: T.DoubleSide }),
  Wireframe: new T.MeshBasicMaterial({ color: 0x87d5ff, wireframe: true }),
  Solid: new T.MeshStandardMaterial({ color: 0xb8c3d0, side: T.DoubleSide }),
};

function render(now) {
  pending = false;
  const delta = Math.min(0.1, (now-last)/1000);
  last = now;
  if (playing && action) {
    mixer.update(delta * Number($('rate').value));
    $('timeline').value = action.time;
    showTime();
  }
  if (controls.autoRotate) controls.update(delta);
  renderer.render(scene, camera);
  if (playing || controls.autoRotate) request();
}
function request() {
  if (!pending && !document.hidden) { pending = true; requestAnimationFrame(render); }
}
controls.addEventListener('change', request);
document.addEventListener('visibilitychange', request);
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = canvas;
  if (!w || !h) return;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5, Math.sqrt(3000000 / (w*h))));
  renderer.setSize(w, h, false);
  camera.aspect = w/h;
  camera.updateProjectionMatrix();
  request();
}).observe(canvas.parentElement);

function fit(x, y, z) {
  controls.target.copy(center);
  const half = T.MathUtils.degToRad(camera.fov / 2);
  const distance = 1.08 * radius / Math.sin(Math.min(half, Math.atan(Math.tan(half)*camera.aspect)));
  camera.position.copy(center).addScaledVector(new T.Vector3(x,y,z).normalize(), distance);
  controls.update();
  request();
}
function surface() {
  const mode = $('mode').value;
  scene.overrideMaterial = modes[mode] || null;
  const missing = mode === 'UV checker' && [...materials.keys()].some(o => !o.geometry.attributes.uv);
  $('warning').hidden = !missing;
  for (const [obj, entry] of materials) {
    if (mode === 'Albedo' && !entry.flat) {
      const flat = m => new T.MeshBasicMaterial({ map:m.map, color:m.color, side:m.side,
        vertexColors:m.vertexColors, transparent:m.transparent, opacity:m.opacity, alphaTest:m.alphaTest });
      entry.flat = Array.isArray(entry.raw) ? entry.raw.map(flat) : flat(entry.raw);
    }
    obj.material = mode === 'Albedo' ? entry.flat : entry.raw;
  }
  grid.visible = $('grid').ariaPressed === 'true' && !scene.overrideMaterial;
  request();
}
function dispose(root, entries) {
  const textures = new Set(), mats = new Set();
  root.traverse(o => {
    o.geometry?.dispose();
    o.skeleton?.dispose();
    const entry = entries.get(o);
    for (const m of [entry?.raw, entry?.flat, o.material].flat()) if (m) mats.add(m);
  });
  for (const m of mats) {
    for (const t of Object.values(m)) if (t?.isTexture) textures.add(t);
    m.dispose();
  }
  for (const t of textures) { t.dispose(); t.image?.close?.(); }
}

function showTime() { $('time').textContent = Number($('timeline').value).toFixed(2) + ' s'; }
function clip() {
  mixer.stopAllAction();
  const c = model.animations[$('clips').selectedIndex];
  action = c ? mixer.clipAction(c).reset().play() : null;
  $('timeline').max = c?.duration || 0;
  $('timeline').value = 0;
  mixer.update(0);
  showTime();
  request();
}
function toggle(id) {
  const button = $(id);
  button.ariaPressed = String(button.ariaPressed !== 'true');
  return button.ariaPressed === 'true';
}
$('fit').onclick = () => fit(1,.65,1.7);
$('front').onclick = () => fit(0,0,1);
$('side').onclick = () => fit(1,0,0);
$('spin').onclick = () => { controls.autoRotate = toggle('spin'); request(); };
$('grid').onclick = () => { toggle('grid'); surface(); };
$('light').onclick = () => { canvas.style.background = toggle('light') ? '#e6e9ed' : ''; };
$('mode').onchange = surface;
$('clips').onchange = clip;
$('play').onclick = () => { playing = !playing; $('play').textContent = playing ? 'Pause' : 'Play'; request(); };
$('timeline').oninput = () => {
  if (playing) $('play').click();
  mixer.setTime(Number($('timeline').value));
  showTime();
  request();
};

async function load() {
  const ticket = ++generation;
  const start = performance.now();
  const type = new URLSearchParams(location.search).get('type');
  const fbx = type === 'fbx';
  const Loader = fbx ? (await import('addons/loaders/FBXLoader.js')).FBXLoader
    : (await import('addons/loaders/GLTFLoader.js')).GLTFLoader;
  const result = await new Loader().loadAsync('./asset');
  const root = fbx ? result : result.scene;
  if (!root) throw Error('Missing scene');
  if (ticket !== generation) { dispose(root, new Map()); return; }
  const bounds = new T.Box3().setFromObject(root);
  if (bounds.isEmpty()) throw Error('No geometry');
  const first = !model;
  const oldClip = $('clips').selectedIndex, oldTime = action?.time || 0;
  if (model) {
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    scene.remove(model);
    dispose(model, materials);
    materials = new Map();
  }
  model = root;
  model.animations = result.animations;
  scene.add(model);
  radius = Math.max(.00001, bounds.getBoundingSphere(new T.Sphere()).radius);
  center = bounds.getCenter(new T.Vector3());
  camera.near = radius/1000;
  camera.far = radius*1000;
  camera.updateProjectionMatrix();
  grid.position.copy(center);
  grid.position.y = bounds.min.y;
  grid.scale.setScalar(radius);
  let tris = 0;
  model.traverse(o => {
    if (!o.isMesh) return;
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    materials.set(o, { raw:o.material });
    tris += (o.geometry.index || o.geometry.attributes.position).count / 3;
  });
  mixer = new T.AnimationMixer(model);
  $('clips').replaceChildren(...model.animations.map((a,i) => new Option(a.name || 'Clip '+(i+1), i)));
  document.querySelector('footer').hidden = !model.animations.length;
  $('clips').selectedIndex = Math.max(0, Math.min(oldClip, model.animations.length-1));
  clip();
  if (action) {
    mixer.setTime(Math.min(oldTime, action.getClip().duration));
    $('timeline').value = action.time;
    showTime();
  }
  else { playing = false; $('play').textContent = 'Play'; }
  if (first) fit(1,.65,1.7);
  surface();
  await renderer.compileAsync(scene, camera);
  request();
  $('stats').textContent = materials.size + ' meshes · ' + Math.round(tris).toLocaleString() +
    ' triangles · ' + model.animations.length + ' clips · ' + Math.round(performance.now()-start) + ' ms';
  document.title = $('stats').textContent;
}
function refresh() { load().catch(e => $('stats').textContent = 'Cannot load model: ' + e.message); }
window.chrome.webview.addEventListener('message', refresh);
refresh();
