// The backdrop of the landing page: a tortoise shell of hexagons, and the machines lending it a hand, beaming their work in.
import * as THREE from "/three.js";

const canvas = document.querySelector("canvas");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
} catch {
  canvas.remove(); // no WebGL: the page reads the same without it
}
if (renderer) run();

function run() {
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200),
    world = new THREE.Group(),
    colors = ["#34f5c5", "#3de8ff", "#a78bfa", "#ffc857"].map((c) => new THREE.Color(c));
  scene.fog = new THREE.FogExp2("#02060f", 0.018);
  scene.add(world);
  const glow = new THREE.CanvasTexture(dot());
  const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false };

  // the shell: a hexagon grid wrapped over a dome
  const R = 9,
    cells = [];
  for (let q = -6; q <= 6; q++)
    for (let r = -6; r <= 6; r++) {
      const x = 1.5 * q * 0.86,
        z = Math.sqrt(3) * (r + q / 2) * 0.86;
      if (Math.hypot(x, z) <= 8) cells.push(new THREE.Vector3(x, Math.sqrt(R * R - x * x - z * z), z));
    }
  const hex = new THREE.CylinderGeometry(0.8, 0.8, 0.28, 6);
  const tiles = new THREE.InstancedMesh(hex, new THREE.MeshStandardMaterial({ color: "#0d4d63", metalness: 0.7, roughness: 0.25, flatShading: true, transparent: true, opacity: 0.88 }), cells.length);
  const edgeShape = new THREE.EdgesGeometry(hex, 30);
  const edgeMaterial = new THREE.LineBasicMaterial({ color: "#3de8ff", opacity: 0.55, ...additive });
  const up = new THREE.Vector3(0, 1, 0),
    place = new THREE.Object3D(),
    shell = new THREE.Group();
  const edges = cells.map(() => shell.add(new THREE.LineSegments(edgeShape, edgeMaterial)).children.at(-1));
  shell.add(tiles);
  const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: "#3de8ff", opacity: 0.5, ...additive }));
  core.scale.setScalar(20);
  core.position.y = 4;
  shell.add(core);
  shell.position.y = -5;
  world.add(shell);
  scene.add(new THREE.HemisphereLight("#bfefff", "#02060f", 1.6));
  const lamps = [colors[0], colors[2], colors[3]].map((c) => scene.add(new THREE.PointLight(c, 260, 60)).children.at(-1));

  /** A wave runs from the top of the shell to its rim, lifting and lighting each tile. */
  const breathe = (t) => {
    cells.forEach((c, i) => {
      const wave = Math.max(0, Math.sin(t * 1.6 - Math.hypot(c.x, c.z) * 0.75)) ** 6;
      place.position.copy(c).multiplyScalar(1 + wave * 0.07);
      place.quaternion.setFromUnitVectors(up, c.clone().normalize());
      place.updateMatrix();
      tiles.setMatrixAt(i, place.matrix);
      tiles.setColorAt(i, i % 13 === 0 ? colors[3] : new THREE.Color("#ffffff").lerp(colors[0], wave).multiplyScalar(1 + wave * 2.5));
      edges[i].position.copy(place.position);
      edges[i].quaternion.copy(place.quaternion);
    });
    tiles.instanceMatrix.needsUpdate = true;
    tiles.instanceColor.needsUpdate = true;
  };

  // the helpers: one orbiting light per worker lent (at least a few), each sending pulses to the shell
  const lent = Math.min(36, Math.max(9, +canvas.dataset.helpers || 0));
  const helpers = Array.from({ length: lent }, (_, i) => {
    const color = colors[i % 3];
    const node = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, ...additive }));
    node.scale.setScalar(1.1 + (i % 4) * 0.25);
    const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color, opacity: 0.14, ...additive }));
    const pulse = new THREE.Sprite(node.material);
    pulse.scale.setScalar(0.55);
    world.add(node, beam, pulse);
    return { node, beam, pulse, radius: 11.5 + (i % 5) * 1.1, speed: (0.08 + (i % 7) * 0.016) * (i % 2 ? 1 : -1), phase: i * 2.39996, height: ((i * 7) % 13) - 4, target: cells[(i * 37) % cells.length] };
  });
  const orbit = (t) => {
    for (const h of helpers) {
      const a = h.phase + t * h.speed;
      h.node.position.set(Math.cos(a) * h.radius, h.height + Math.sin(t * 0.7 + h.phase) * 1.2, Math.sin(a) * h.radius);
      const to = h.target.clone().applyMatrix4(shell.matrix);
      h.beam.geometry.setFromPoints([h.node.position, to]);
      h.pulse.position.lerpVectors(h.node.position, to, (t * 0.45 + h.phase) % 1);
    }
  };

  // dust all around, for depth
  const n = 1600,
    at = new Float32Array(n * 3),
    tint = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(18 + Math.random() * 60);
    at.set([v.x, v.y, v.z], i * 3);
    colors[i % 3].toArray(tint, i * 3);
  }
  const dust = new THREE.BufferGeometry();
  dust.setAttribute("position", new THREE.BufferAttribute(at, 3));
  dust.setAttribute("color", new THREE.BufferAttribute(tint, 3));
  const stars = new THREE.Points(dust, new THREE.PointsMaterial({ size: 0.45, map: glow, vertexColors: true, ...additive }));
  scene.add(stars);

  let mx = 0,
    my = 0,
    wide = true,
    drawn = false;
  const size = () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    wide = camera.aspect > 1.1;
    drawn = false; // a new size takes its place at once
    camera.updateProjectionMatrix();
  };
  const draw = (ms) => {
    const t = ms / 1000,
      down = Math.min(1, scrollY / innerHeight); // past the first screen the shell steps back, so the numbers read
    breathe(t);
    shell.rotation.y = t * 0.09;
    shell.updateMatrix();
    orbit(t);
    stars.rotation.y = t * 0.012;
    lamps.forEach((l, i) => l.position.set(Math.cos(t * 0.5 + i * 2.1) * 14, 7, Math.sin(t * 0.5 + i * 2.1) * 14));
    const aside = wide ? 11 * (1 - down) : 0; // beside the headline, then centered behind the numbers
    world.position.x = still || !drawn ? aside : world.position.x + (aside - world.position.x) * 0.06;
    drawn = true;
    camera.position.set(mx * 7, 9 - my * 5 + down * 16, 36 + down * 14 + (wide ? 0 : 16));
    camera.lookAt(0, -down * 3, 0);
    canvas.style.opacity = String((wide ? 1 : 0.5) * (1 - down * 0.6));
    renderer.render(scene, camera);
  };
  addEventListener("resize", () => {
    size();
    if (still) draw(0);
  });
  addEventListener("pointermove", (e) => {
    mx = e.clientX / innerWidth - 0.5;
    my = e.clientY / innerHeight - 0.5;
  });
  size();
  if (still) draw(0);
  else renderer.setAnimationLoop(draw);
}

/** A soft round light, drawn once and reused. */
function dot() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d"),
    fill = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fill.addColorStop(0, "rgba(255,255,255,1)");
  fill.addColorStop(0.3, "rgba(255,255,255,.45)");
  fill.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = fill;
  g.fillRect(0, 0, 64, 64);
  return c;
}
