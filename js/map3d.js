// 3D map of Leonida: GTADB community map texture (CC BY 4.0) draped over an approximate relief,
// with HTML markers projected on top. Same public API as the 2D map in map.js.
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';

const HEIGHT_SCALE = 3.2;   // world units for a full-white heightmap pixel (≈ 720 m, exaggerated)
const SEA = new THREE.Color('#2f90b0');
const HORIZON = new THREE.Color('#7a3a78');

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && c.getContext('webgl2'));
  } catch { return false; }
}

export function createMap3D(container, data, { onSelect } = {}) {
  const W = data.meta.world.w, H = data.meta.world.h;
  const cfg = data.meta.map;

  // ---------- renderer / scene ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'map-canvas';
  container.appendChild(renderer.domElement);

  const overlay = document.createElement('div');
  overlay.className = 'map-overlay';
  container.appendChild(overlay);

  const scene = new THREE.Scene();
  scene.background = skyTexture();
  scene.fog = new THREE.Fog(HORIZON, 160, 460);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1000);
  // three r155+ light units: intensity ≈ π gives the texture's own brightness on flat ground.
  scene.add(new THREE.HemisphereLight('#fff6ee', '#b9a6d6', 2.7));
  const sun = new THREE.DirectionalLight('#ffd0a8', 1.1);
  sun.position.set(-60, 35, 20); // low western sun
  scene.add(sun);

  // Sea that runs past the edge of the texture into the fog.
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(1400, 1400),
    new THREE.MeshLambertMaterial({ color: SEA }),
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(W / 2, -0.05, H / 2);
  scene.add(sea);

  // ---------- terrain ----------
  const SEG_X = 280, SEG_Y = Math.round(SEG_X * H / W);
  const geo = new THREE.PlaneGeometry(W, H, SEG_X, SEG_Y);
  geo.rotateX(-Math.PI / 2);
  geo.translate(W / 2, 0, H / 2);
  const terrainMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const terrain = new THREE.Mesh(geo, terrainMat);
  scene.add(terrain);

  let heights = null, hW = 0, hH = 0;
  function heightAt(x, z) {
    if (!heights) return 0;
    const u = Math.min(hW - 1, Math.max(0, (x / W) * (hW - 1)));
    const v = Math.min(hH - 1, Math.max(0, (z / H) * (hH - 1)));
    const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(hW - 1, x0 + 1), y1 = Math.min(hH - 1, y0 + 1);
    const tx = u - x0, ty = v - y0;
    const g = (xx, yy) => heights[yy * hW + xx];
    const top = g(x0, y0) * (1 - tx) + g(x1, y0) * tx;
    const bot = g(x0, y1) * (1 - tx) + g(x1, y1) * tx;
    return ((top * (1 - ty) + bot * ty) / 255) * HEIGHT_SCALE;
  }

  const loader = new THREE.TextureLoader();
  const maxTex = renderer.capabilities.maxTextureSize;
  function loadTexture(url) {
    return new Promise((res, rej) => loader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      res(t);
    }, undefined, rej));
  }
  const ready = Promise.all([
    loadTexture(cfg.texture[0]).then((t) => { terrainMat.map = t; terrainMat.needsUpdate = true; dirty = true; }),
    loadImageData(cfg.height).then((img) => {
      hW = img.width; hH = img.height;
      heights = new Float32Array(hW * hH);
      for (let i = 0; i < hW * hH; i++) heights[i] = img.data[i * 4];
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      placeAll();
      dirty = true;
    }),
  ]).then(() => {
    // Sharper texture once the first view is up, if the GPU allows it.
    if (cfg.texture[1] && maxTex >= 4096) {
      loadTexture(cfg.texture[1]).then((t) => { const old = terrainMat.map; terrainMat.map = t; terrainMat.needsUpdate = true; old?.dispose(); dirty = true; }).catch(() => {});
    }
  });

  // ---------- controls ----------
  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = false;
  controls.minDistance = 2.5;
  controls.maxDistance = 170;
  controls.maxPolarAngle = 1.2;
  controls.zoomToCursor = true;
  controls.addEventListener('change', () => {
    // keep the target over Leonida
    controls.target.x = Math.min(W + 10, Math.max(-10, controls.target.x));
    controls.target.z = Math.min(H + 10, Math.max(-10, controls.target.z));
    dirty = true;
  });
  let flat = false;

  function setView(target, distance, polar = 0.72, azimuth = 0) {
    const t = new THREE.Vector3(target.x, heightAt(target.x, target.z), target.z);
    const off = new THREE.Vector3().setFromSphericalCoords(distance, flat ? 0.0001 : polar, azimuth);
    return { target: t, position: t.clone().add(off) };
  }
  function overview() {
    const aspect = Math.max(0.3, size.w / size.h);
    const dist = Math.max(H * 1.05, (W * 1.1) / aspect) * 1.05;
    return setView({ x: W / 2, z: H / 2 + 8 }, dist * 0.95, 0.78, 0);
  }

  // ---------- animation ----------
  let anim = null;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function flyTo({ target, position }, ms = 1300) {
    if (reduceMotion.matches) { controls.target.copy(target); camera.position.copy(position); controls.update(); dirty = true; return; }
    const t0 = performance.now();
    const fromT = controls.target.clone(), fromP = camera.position.clone();
    // Lift the camera mid-flight for long hops so it reads as travel across the map.
    const hop = Math.min(40, fromT.distanceTo(target) * 0.35);
    anim = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      controls.target.lerpVectors(fromT, target, e);
      camera.position.lerpVectors(fromP, position, e);
      camera.position.y += Math.sin(Math.PI * e) * hop;
      if (k >= 1) anim = null;
    };
  }
  function focusAt(x, z, dist) {
    const cur = camera.position.distanceTo(controls.target);
    const az = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
    flyTo(setView({ x, z }, dist ?? Math.min(cur, 22), 0.85, az));
  }

  // ---------- markers (HTML overlay) ----------
  const markers = new Map();
  for (const loc of data.locations) {
    const el = document.createElement('button');
    el.className = `m3 type-${loc.type}`;
    el.type = 'button';
    el.setAttribute('aria-label', loc.name);
    el.innerHTML = `<i class="m3-dot"></i><span class="m3-label">${escapeHtml(loc.name)}</span>`;
    el.addEventListener('click', (e) => { e.stopPropagation(); onSelect?.({ type: 'location', location: loc }); });
    overlay.appendChild(el);
    markers.set(loc.id, { el, loc, p: new THREE.Vector3(loc.x, 0, loc.y) });
  }
  const regionLabels = data.regions.map((r) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'r3';
    el.style.setProperty('--region', r.color);
    el.textContent = r.name;
    el.addEventListener('click', (e) => { e.stopPropagation(); onSelect?.({ type: 'region', region: r }); });
    overlay.appendChild(el);
    const [x, z] = r.labelAt || [W / 2, H / 2];
    return { el, p: new THREE.Vector3(x, 0, z) };
  });
  function placeAll() {
    for (const m of markers.values()) m.p.y = heightAt(m.p.x, m.p.z) + 0.05;
    for (const r of regionLabels) r.p.y = heightAt(r.p.x, r.p.z) + 1.5;
    if (wp) placeWaypoint();
  }

  const anchors = [];
  function clearAnchors() { for (const a of anchors) a.el.remove(); anchors.length = 0; }

  // ---------- waypoint ----------
  const wpGroup = new THREE.Group();
  scene.add(wpGroup);
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color('#ff4f9a') }, uTime: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 uColor; uniform float uTime; varying vec2 vUv; void main(){ float a = pow(1.0 - vUv.y, 1.6) * (0.55 + 0.15 * sin(uTime * 3.0 + vUv.y * 12.0)); gl_FragColor = vec4(uColor * 1.4, a); }',
    side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.2, 18, 24, 1, true), beamMat);
  beam.position.y = 9;
  const ringMat = new THREE.MeshBasicMaterial({ color: '#ff4f9a', transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.44, 48), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  wpGroup.add(beam, ring);
  wpGroup.visible = false;

  let routeMesh = null;
  const dashTex = dashTexture();
  const routeMat = new THREE.MeshBasicMaterial({ map: dashTex, color: '#ff4f9a', transparent: true, depthWrite: false });

  let wp = null; // { to, from }
  const wpPin = document.createElement('div');
  wpPin.className = 'm3-waypoint';
  wpPin.innerHTML = '<svg viewBox="-22 -32 44 48" width="40" height="44" aria-hidden="true"><path d="M0,-30 C-14,-30 -20,-18 -20,-11 C-20,2 0,14 0,14 C0,14 20,2 20,-11 C20,-18 14,-30 0,-30Z" fill="#FF4F9A" stroke="#FFE6C7" stroke-width="2"/><circle cy="-12" r="6.5" fill="#1E1033"/></svg>';
  wpPin.hidden = true;
  overlay.appendChild(wpPin);

  function placeWaypoint() {
    const { to, from } = wp;
    const y = heightAt(to.x, to.y);
    wpGroup.position.set(to.x, y, to.y);
    wpGroup.visible = true;
    if (routeMesh) { scene.remove(routeMesh); routeMesh.geometry.dispose(); routeMesh = null; }
    if (from && from.id !== to.id) {
      const a = new THREE.Vector3(from.x, heightAt(from.x, from.y) + 0.2, from.y);
      const b = new THREE.Vector3(to.x, y + 0.2, to.y);
      const d = a.distanceTo(b);
      const mid = a.clone().lerp(b, 0.5); mid.y += Math.max(2, d * 0.28);
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      routeMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 0.09, 6, false), routeMat);
      dashTex.repeat.set(Math.max(4, d * 1.2), 1);
      scene.add(routeMesh);
    }
    dirty = true;
  }

  // ---------- render loop ----------
  let size = { w: 1, h: 1 };
  let dirty = true;
  const v = new THREE.Vector3();
  function resize() {
    const r = container.getBoundingClientRect();
    size = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
    renderer.setSize(size.w, size.h, false);
    renderer.domElement.style.width = size.w + 'px';
    renderer.domElement.style.height = size.h + 'px';
    camera.aspect = size.w / size.h;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(container);
  resize();
  { const o = overview(); controls.target.copy(o.target); camera.position.copy(o.position); controls.update(); }

  function project(p, el, extraClassToggle) {
    v.copy(p).project(camera);
    const visible = v.z < 1 && v.x > -1.15 && v.x < 1.15 && v.y > -1.15 && v.y < 1.15;
    if (!visible) { el.style.display = 'none'; return false; }
    el.style.display = '';
    el.style.transform = `translate3d(${((v.x + 1) / 2 * size.w).toFixed(1)}px, ${((1 - v.y) / 2 * size.h).toFixed(1)}px, 0)`;
    return true;
  }

  function updateOverlay() {
    const dist = camera.position.distanceTo(controls.target);
    overlay.dataset.zoom = dist < 16 ? 'near' : dist < 45 ? 'mid' : 'far';
    for (const m of markers.values()) project(m.p, m.el);
    for (const r of regionLabels) project(r.p, r.el);
    for (const a of anchors) project(a.p, a.el);
    if (wp) {
      v.set(wp.to.x, heightAt(wp.to.x, wp.to.y) + 0.1, wp.to.y);
      wpPin.hidden = !project(v, wpPin);
    }
  }

  let raf;
  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (anim) { anim(now); dirty = true; }
    const moved = controls.update();
    if (wpGroup.visible) {
      const t = (now / 1000) % 2;
      ring.scale.setScalar(0.6 + t * 1.6);
      ringMat.opacity = Math.max(0, 1 - t / 2);
      beamMat.uniforms.uTime.value = now / 1000;
      dashTex.offset.x = -(now / 1000) * 0.8;
      dirty = true;
    }
    if (!dirty && !moved) return;
    dirty = false;
    renderer.render(scene, camera);
    updateOverlay();
  }
  raf = requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf); else raf = requestAnimationFrame(loop);
  });

  // ---------- public API ----------
  function renderState(state, run) {
    const taskLocs = new Set();
    for (const t of data.tasks) if (t.locationId && !state.done[t.id]) taskLocs.add(t.locationId);
    for (const { el, loc } of markers.values()) {
      el.classList.toggle('visited', !!state.visited[loc.id]);
      el.classList.toggle('has-tasks', taskLocs.has(loc.id));
      el.classList.toggle('is-waypoint', run?.waypointId === loc.id);
    }
    for (const r of regionLabels) r.el.classList.remove('active');
    if (run) regionLabels[data.regions.findIndex((r) => r.id === run.regionId)]?.el.classList.add('active');

    clearAnchors();
    if (!run) {
      wp = null; wpGroup.visible = false; wpPin.hidden = true;
      if (routeMesh) { scene.remove(routeMesh); routeMesh = null; }
      dirty = true;
      return;
    }
    const to = data.locations.find((l) => l.id === run.waypointId);
    const from = run.fromId && data.locations.find((l) => l.id === run.fromId);
    if (!wp || wp.to !== to || wp.from !== from) { wp = { to, from }; placeWaypoint(); }
    for (const it of run.items) {
      const t = it.taskId && data.tasks.find((x) => x.id === it.taskId);
      const l = t?.locationId && data.locations.find((x) => x.id === t.locationId);
      if (!l || l.id === to.id) continue;
      const el = document.createElement('div');
      el.className = 'm3-anchor';
      el.title = t.title;
      overlay.appendChild(el);
      anchors.push({ el, p: new THREE.Vector3(l.x, heightAt(l.x, l.y) + 0.1, l.y) });
    }
    dirty = true;
  }

  return {
    ready,
    renderState,
    focusRun(run) {
      const to = data.locations.find((l) => l.id === run.waypointId);
      if (to) focusAt(to.x, to.y, 20);
    },
    focusLocation(loc) { focusAt(loc.x, loc.y, Math.min(camera.position.distanceTo(controls.target), 14)); },
    zoomIn() { const p = camera.position.clone().sub(controls.target).multiplyScalar(1 / 1.6); flyTo({ target: controls.target.clone(), position: controls.target.clone().add(p) }, 350); },
    zoomOut() { const p = camera.position.clone().sub(controls.target).multiplyScalar(1.6); if (p.length() < controls.maxDistance) flyTo({ target: controls.target.clone(), position: controls.target.clone().add(p) }, 350); },
    reset() { flyTo(overview()); },
    toggleTilt() {
      flat = !flat;
      controls.maxPolarAngle = flat ? 0.0001 : 1.2;
      controls.enableRotate = !flat;
      const cur = camera.position.distanceTo(controls.target);
      flyTo(setView({ x: controls.target.x, z: controls.target.z }, cur, 0.72, 0), 600);
      return !flat;
    },
  };
}

// ---------- helpers ----------
function loadImageData(url) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      res(ctx.getImageData(0, 0, c.width, c.height));
    };
    img.onerror = rej;
    img.src = url;
  });
}

function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#1E1033');
  grad.addColorStop(0.55, '#4a2163');
  grad.addColorStop(0.8, '#7a3a78');
  grad.addColorStop(1, '#ff8a5c');
  g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function dashTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 4;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 36, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
