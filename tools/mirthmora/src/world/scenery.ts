import * as THREE from 'three';
import { buildLumi } from './lumi';

export const forestLandmarks = {
  lantern: { x: -2.7, z: 2.8, labelHeight: 1.65 },
  bridge: { x: 2, z: 0.3, labelHeight: 1.5 },
  heartgrove: { x: -0.55, z: -2.8, labelHeight: 1.7 },
} as const;

const pathStart = new THREE.Vector3(-0.3, 0.05, 4.95);
const landmarkPositions = Object.values(forestLandmarks).map(({ x, z }) => new THREE.Vector3(x, 0.09, z));

export function getRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

export function createGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (context) {
    const glow = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    glow.addColorStop(0, '#fff');
    glow.addColorStop(0.17, 'rgba(255,255,255,0.7)');
    glow.addColorStop(0.46, 'rgba(255,255,255,0.17)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(canvas);
}

export function unevenGround(radius: number, bottom: number, height: number) {
  const geometry = new THREE.CylinderGeometry(radius, bottom, height, 72, 1);
  const positions = geometry.getAttribute('position');
  for (let vertex = 0; vertex < positions.count; vertex++) {
    const x = positions.getX(vertex);
    const y = positions.getY(vertex);
    const z = positions.getZ(vertex);
    const angle = Math.atan2(z, x);
    const shape = 1 + 0.059 * Math.sin(angle * 3 + 1) + 0.032 * Math.cos(angle * 8);
    const edge = Math.hypot(x, z) / radius;
    const texture = edge > 0.78 ? (Math.sin(angle * 11) + Math.cos(angle * 21)) * 0.024 : 0;
    positions.setXYZ(vertex, x * shape, y + texture, z * shape * 0.91);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function instanceStaticMeshes(group: THREE.Group, excluded: readonly THREE.Object3D[] = []) {
  const batches = new Map<string, THREE.Mesh[]>();
  const visit = (object: THREE.Object3D) => {
    if (excluded.includes(object)) return;
    if (object instanceof THREE.Mesh && !(object instanceof THREE.InstancedMesh) && !Array.isArray(object.material) && !object.material.transparent) {
      const key = `${object.geometry.id}:${object.material.id}`;
      const existing = batches.get(key);
      if (existing) existing.push(object);
      else batches.set(key, [object]);
    }
    for (const child of object.children) visit(child);
  };
  visit(group);
  group.updateWorldMatrix(true, true);
  const localSpace = group.matrixWorld.clone().invert();
  const transform = new THREE.Matrix4();
  for (const batch of batches.values()) {
    if (batch.length < 3) continue;
    const { geometry, material } = batch[0]!;
    const instances = new THREE.InstancedMesh(geometry, material, batch.length);
    batch.forEach((mesh, index) => {
      instances.setMatrixAt(index, transform.multiplyMatrices(localSpace, mesh.matrixWorld));
      mesh.removeFromParent();
    });
    group.add(instances);
  }
}

export function buildScenery(quality: 'low' | 'high', mode: 'hero' | 'map', cosmetic: string) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x201137, mode === 'map' ? 0.022 : 0.035);
  const air = new THREE.Group();
  const island = new THREE.Group();
  scene.add(air, island);
  const random = getRandom(128441);
  const glows = createGlowTexture();

  function material(color: number, emissive = 0, emissiveIntensity = 0) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.88, emissive, emissiveIntensity });
  }

  const softPurple = new THREE.HemisphereLight(0xd6c8ff, 0x512044, 2.5);
  const moonlight = new THREE.DirectionalLight(0xaab9ff, 2.1);
  moonlight.position.set(-7, 12, -8);
  const warmLight = new THREE.DirectionalLight(0xffdab4, 1.8);
  warmLight.position.set(6, 6, 9);
  scene.add(softPurple, moonlight, warmLight);

  const rock = material(0x302445);
  const shale = material(0x63496a);
  const soil = material(0x26223b);
  const moss = material(0x405452);
  const pathDust = material(0x9a796f, 0x6a3b51, 0.18);
  const trunk = material(0x382943);
  const lilacLeaf = [material(0x613976), material(0x895080), material(0x744b96), material(0xa05080)];
  const brightLeaf = [material(0xa07084), material(0xab768f), material(0xb66f95), material(0x86ad79)];
  const mint = material(0x7deacc, 0x54d7cd, 0.7);
  const turquoise = material(0x5475d0, 0x6d51d2, 0.36);
  const purple = material(0x8154d6, 0xae54f5, 0.45);
  const gold = material(0xd5965e, 0xf0983b, 0.42);
  const timber = material(0x675063);
  const mist = new THREE.MeshBasicMaterial({ color: 0x493663, transparent: true, opacity: 0.11, depthWrite: false });
  const stoneShape = new THREE.DodecahedronGeometry(1, 0);
  const foliageShape = new THREE.IcosahedronGeometry(1, 1);
  const crystalShape = new THREE.CylinderGeometry(0.25, 0.42, 1.2, 5, 1);
  const crystalTip = new THREE.ConeGeometry(0.25, 0.4, 5);
  const twig = new THREE.CylinderGeometry(0.064, 0.115, 1, 6);
  const lampGlass = new THREE.SphereGeometry(0.25, 12, 8);
  const groundShadow = new THREE.PlaneGeometry(2, 2);
  const shade = new THREE.MeshBasicMaterial({ color: 0x130d26, map: glows, transparent: true, opacity: 0.7, depthWrite: false });

  const textureCanvas = document.createElement('canvas');
  textureCanvas.width = 256;
  textureCanvas.height = 256;
  const textureContext = textureCanvas.getContext('2d');
  if (textureContext) {
    const paint = getRandom(74162);
    textureContext.fillStyle = '#fafafa';
    textureContext.fillRect(0, 0, 256, 256);
    for (let index = 0; index < 9900; index++) {
      const grit = 83 + Math.floor(paint() * 143);
      textureContext.fillStyle = `rgba(${grit},${grit},${grit},${0.04 + paint() * 0.15})`;
      textureContext.fillRect(paint() * 256, paint() * 256, 1 + paint() * 6.2, 1 + paint() * 6.2);
    }
    const mossTexture = new THREE.CanvasTexture(textureCanvas);
    mossTexture.colorSpace = THREE.SRGBColorSpace;
    mossTexture.wrapS = THREE.RepeatWrapping;
    mossTexture.wrapT = THREE.RepeatWrapping;
    mossTexture.repeat.set(3, 3);
    moss.map = mossTexture;
    moss.bumpMap = mossTexture;
    moss.bumpScale = 0.047;
    shale.map = mossTexture;
    trunk.map = mossTexture;
  }

  function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, surface: THREE.Material, x: number, y: number, z: number, width: number, height: number, depth: number) {
    const object = new THREE.Mesh(geometry, surface);
    object.position.set(x, y, z);
    object.scale.set(width, height, depth);
    parent.add(object);
    return object;
  }

  function glow(parent: THREE.Object3D, color: number, x: number, y: number, z: number, size: number, opacity: number) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glows, color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    parent.add(sprite);
    return sprite;
  }

  function shadeGround(parent: THREE.Object3D, x: number, z: number, size: number) {
    mesh(parent, groundShadow, shade, x, 0.032, z, size, size, size).rotation.x = -Math.PI / 2;
  }

  for (const layer of [
    { radius: 5.85, bottom: 3.6, height: 0.69, y: -1.23, surface: rock },
    { radius: 6.2, bottom: 5.7, height: 0.54, y: -0.65, surface: shale },
    { radius: 6.3, bottom: 6.12, height: 0.24, y: -0.27, surface: soil },
    { radius: 6.27, bottom: 6.2, height: 0.17, y: -0.1, surface: moss },
  ]) {
    mesh(island, unevenGround(layer.radius, layer.bottom, layer.height), layer.surface, 0, layer.y, 0, 1, 1, 1);
  }

  function branch(parent: THREE.Group, start: THREE.Vector3, end: THREE.Vector3, radius: number) {
    const center = start.clone().add(end).multiplyScalar(0.5);
    const offset = end.clone().sub(start);
    const limb = mesh(parent, twig, trunk, center.x, center.y, center.z, radius, offset.length(), radius);
    limb.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), offset.normalize());
    return limb;
  }

  function tree(x: number, z: number, scale: number, kind: 'lit' | 'regular' | 'dormant') {
    const parent = new THREE.Group();
    parent.position.set(x, 0.01, z);
    parent.scale.setScalar(scale);
    parent.rotation.y = random() * Math.PI * 2;
    const tip = new THREE.Vector3(0.11, 2.8, 0.04);
    branch(parent, new THREE.Vector3(-0.06, 0, 0), new THREE.Vector3(0.075, 1.45, 0.02), 1.8);
    branch(parent, new THREE.Vector3(0.075, 1.45, 0.02), tip, 1.1);
    const canopy = kind === 'lit' ? brightLeaf : lilacLeaf;
    shadeGround(parent, 0, 0, 0.96);
    for (let index = 0; index < 5; index++) {
      const angle = index * Math.PI * 2 / 5;
      const junction = new THREE.Vector3(0.04, 0.85 + index * 0.22, 0.02);
      const cap = new THREE.Vector3(Math.cos(angle) * 0.66, 1.63 + index * 0.18, Math.sin(angle) * 0.57);
      branch(parent, junction, cap, 0.74 - index * 0.07);
      if (kind !== 'dormant') {
        const size = 0.64 - index * 0.043;
        mesh(parent, foliageShape, canopy[index % canopy.length]!, cap.x, cap.y + 0.11, cap.z, size * 1.25, size * 0.82, size);
        mesh(parent, foliageShape, canopy[(index + 1) % canopy.length]!, cap.x * 1.42, cap.y + 0.41, cap.z * 1.38, size * 0.69, size * 0.62, size * 0.75);
      }
    }
    if (kind !== 'dormant') mesh(parent, foliageShape, canopy[1]!, tip.x, tip.y - 0.28, tip.z, 0.64, 0.53, 0.56);
    for (let index = 0; index < 4; index++) {
      const angle = index * Math.PI / 2 + 0.43;
      branch(parent, new THREE.Vector3(0, 0.32, 0), new THREE.Vector3(Math.cos(angle) * 0.47, 0.006, Math.sin(angle) * 0.47), 0.71);
    }
    return parent;
  }

  function crystal(parent: THREE.Object3D, x: number, y: number, z: number, size: number, color: THREE.Material) {
    const cluster = new THREE.Group();
    cluster.position.set(x, y, z);
    for (let index = 0; index < 3; index++) {
      const spike = new THREE.Group();
      const scale = index === 0 ? size : size * (0.38 + 0.2 * random());
      spike.position.set(index * 0.18 * size, 0, -index * 0.13 * size);
      spike.scale.setScalar(scale);
      spike.rotation.set(0.19 * (index - 1), random() * 3, index * -0.22 + 0.07);
      mesh(spike, crystalShape, color, 0, 0.53, 0, 0.78, 1, 0.78);
      mesh(spike, crystalTip, color, 0, 1.315, 0, 0.78, 1, 0.78);
      cluster.add(spike);
    }
    parent.add(cluster);
  }

  const plantLocations = [
    [-5.12, -1.5, 0.92], [-4.23, -2.95, 0.83], [-3.2, -4.15, 1.06], [-1.84, -4.76, 0.8],
    [0.24, -5.05, 0.82], [1.76, -4.72, 1.02], [3.76, -3.46, 0.82], [4.94, -2.38, 1.12],
    [5.38, -0.2, 0.66], [-5.45, 0.13, 0.95], [-4.46, 1.83, 0.62], [4.72, 1.79, 0.62],
  ];
  for (const [x = 0, z = 0, size = 1] of plantLocations) island.add(tree(x, z, size, 'regular'));

  const pathCenters = [pathStart, new THREE.Vector3(-1.9, 0.045, 4.1), landmarkPositions[0]!,
    new THREE.Vector3(-2.1, 0.045, 1.58), new THREE.Vector3(-0.3, 0.045, 0.88), landmarkPositions[1]!,
    new THREE.Vector3(2.64, 0.045, -1.13), new THREE.Vector3(1.82, 0.045, -2.44), landmarkPositions[2]!];
  const route = new THREE.CatmullRomCurve3(pathCenters);
  const ribbon = new THREE.BufferGeometry();
  const ribbonPositions: number[] = [];
  const ribbonTriangles: number[] = [];
  for (let index = 0; index <= 92; index++) {
    const progress = index / 92;
    const point = route.getPointAt(progress);
    const tangent = route.getTangentAt(progress);
    const halfWidth = 0.14 + Math.sin(index * 0.47) * 0.025;
    ribbonPositions.push(point.x - tangent.z * halfWidth, 0.052, point.z + tangent.x * halfWidth);
    ribbonPositions.push(point.x + tangent.z * halfWidth, 0.052, point.z - tangent.x * halfWidth);
    const start = index * 2;
    if (index < 92) ribbonTriangles.push(start, start + 2, start + 1, start + 2, start + 3, start + 1);
  }
  ribbon.setAttribute('position', new THREE.Float32BufferAttribute(ribbonPositions, 3));
  ribbon.setIndex(ribbonTriangles);
  ribbon.computeVertexNormals();
  pathDust.side = THREE.DoubleSide;
  const path = mesh(island, ribbon, pathDust, 0, 0, 0, 1, 1, 1);
  path.name = 'Winding path between restoration sites';
  for (let index = 0; index < 28; index++) {
    const point = route.getPointAt(index / 27);
    const distance = 0.28 + random() * 0.16;
    const direction = index % 2 === 0 ? -1 : 1;
    mesh(island, stoneShape, index % 3 === 2 ? shale : pathDust, point.x + distance * direction, 0.008, point.z, 0.115, 0.043, 0.08);
  }

  function patchStones(parent: THREE.Object3D, amount: number, surface: THREE.Material, height: number, radius: number) {
    const pieces = new THREE.InstancedMesh(stoneShape, surface, amount);
    const object = new THREE.Object3D();
    for (let index = 0; index < amount; index++) {
      const angle = random() * Math.PI * 2;
      const radiusAtPoint = radius * (0.69 + random() * 0.3);
      const size = 0.07 + random() * 0.21;
      object.position.set(Math.cos(angle) * radiusAtPoint, height - random() * size, Math.sin(angle) * radiusAtPoint * 0.89);
      object.rotation.set(random() * 3, random() * 3, random() * 3);
      object.scale.set(size * 1.3, size, size * 0.85);
      object.updateMatrix();
      pieces.setMatrixAt(index, object.matrix);
    }
    parent.add(pieces);
  }

  patchStones(island, quality === 'high' ? 98 : 57, rock, -0.26, 6.35);
  patchStones(island, quality === 'high' ? 64 : 32, shale, 0.071, 5.9);

  const leaf = new THREE.CircleGeometry(1, 6);
  const herb = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 1 });
  const orchardCount = quality === 'high' ? 900 : 260;
  const undergrowth = new THREE.InstancedMesh(leaf, herb, orchardCount);
  const stalk = new THREE.Object3D();
  const stalkColor = new THREE.Color();
  const pathSamples = route.getSpacedPoints(31);
  let plants = 0;
  for (let index = 0; index < orchardCount; index++) {
    const longitude = random() * Math.PI * 2;
    const latitude = 3 + random() * 2.55;
    const size = 0.043 + random() * 0.11;
    stalk.position.set(Math.cos(longitude) * latitude, size * 0.72, Math.sin(longitude) * latitude * 0.86);
    if (pathSamples.some(point => (point.x - stalk.position.x) ** 2 + (point.z - stalk.position.z) ** 2 < 0.13)) continue;
    stalk.rotation.set(-0.5 - random() * 0.8, longitude, random() * 0.4);
    stalk.scale.set(size * 0.53, size * 1.25, size);
    stalk.updateMatrix();
    undergrowth.setMatrixAt(plants, stalk.matrix);
    stalkColor.set(index % 13 === 0 ? 0xd78dbe : index % 3 === 0 ? 0x6c9779 : 0x4d6f6b);
    undergrowth.setColorAt(plants++, stalkColor);
  }
  undergrowth.count = plants;
  island.add(undergrowth);

  const trailCount = quality === 'high' ? 209 : 110;
  const chips = new THREE.InstancedMesh(stoneShape, herb, trailCount);
  for (let index = 0; index < trailCount; index++) {
    const progress = random();
    const point = route.getPointAt(progress);
    const tangent = route.getTangentAt(progress);
    const across = (random() - 0.5) * 0.37;
    const size = 0.013 + random() * 0.035;
    stalk.position.set(point.x - tangent.z * across, 0.06, point.z + tangent.x * across);
    stalk.rotation.set(0.03, random() * Math.PI, 0);
    stalk.scale.set(size, size * 0.21, size * 0.73);
    stalk.updateMatrix();
    chips.setMatrixAt(index, stalk.matrix);
    stalkColor.set(index % 11 === 0 ? 0xf3b684 : index % 3 === 0 ? 0xaf8c96 : 0x865f6d);
    chips.setColorAt(index, stalkColor);
  }
  island.add(chips);
  for (const [x = 0, z = 0, size = 1] of [[-4.68, 2.69, 1.03], [-3.11, 4.42, 0.48], [2.62, 4.3, 0.65], [4.6, 2.64, 0.99], [3.86, -2.12, 0.57], [-3.12, -1.5, 0.67], [-0.72, -4.1, 0.63]]) {
    crystal(island, x, 0.02, z, size, size > 0.65 ? purple : turquoise);
    glow(island, size > 0.65 ? 0xaf73ff : 0x887cff, x, size * 0.84, z + 0.06, size * 1.4, 0.51);
  }

  for (let layer = 0; layer < 3; layer++) {
    const level = mesh(air, new THREE.CircleGeometry(13.8 + layer * 3.9, 65), mist, 0, -1.72 - layer * 0.11, -2, 1, 1, 1);
    level.rotation.x = -Math.PI / 2;
  }

  for (let index = 0; index < 13; index++) {
    const angle = index * Math.PI * 2 / 13;
    const distance = 8.9 + random() * 8;
    const scale = 0.27 + random() * 0.52;
    const x = Math.cos(angle) * distance;
    const z = Math.sin(angle) * distance;
    if (z > 5.3) continue;
    mesh(air, stoneShape, rock, x, -1.72, z, scale * 1.8, scale * 0.84, scale * 1.2).rotation.y = random() * 3;
    crystal(air, x + 0.11, -1.62, z, scale * 0.89, index % 3 === 0 ? turquoise : purple);
  }

  const dormant: THREE.Group[] = [];
  const restored: THREE.Group[] = [];
  for (const position of landmarkPositions) {
    const inactive = new THREE.Group();
    const active = new THREE.Group();
    inactive.position.copy(position);
    active.position.copy(position);
    dormant.push(inactive);
    restored.push(active);
    island.add(inactive, active);
  }

  const ring = new THREE.TorusGeometry(0.99, 0.027, 8, 46);
  const floor = new THREE.CylinderGeometry(0.93, 1, 0.11, 12);
  const bridgeSlat = new THREE.BoxGeometry(1.25, 0.085, 0.21);
  for (let index = 0; index < 3; index++) {
    mesh(dormant[index]!, floor, rock, 0, -0.05, 0, 0.85, 0.7, 0.86);
    mesh(restored[index]!, floor, shale, 0, -0.05, 0, 0.85, 0.7, 0.86);
    mesh(restored[index]!, ring, index === 2 ? mint : gold, 0, 0.027, 0, 0.85, 0.85, 0.85).rotation.x = Math.PI / 2;
  }

  const lanternHabitat = (parent: THREE.Group, lit: boolean) => {
    parent.add(tree(-0.47, -0.24, 0.53, lit ? 'lit' : 'dormant'));
    const pole = branch(parent, new THREE.Vector3(0.36, 0, 0.22), new THREE.Vector3(0.29, 1.42, 0.2), 1.4);
    if (lit) pole.material = timber;
    const crossbar = branch(parent, new THREE.Vector3(0.31, 1.37, 0.2), new THREE.Vector3(-0.08, 1.37, 0.22), 0.67);
    const fixture = mesh(parent, lampGlass, lit ? gold : pathDust, -0.08, 1.16, 0.22, 0.56, 0.82, 0.56);
    if (lit) {
      crossbar.material = gold;
      fixture.material = new THREE.MeshBasicMaterial({ color: 0xffc365 });
      glow(parent, 0xff8b46, -0.08, 1.21, 0.22, 2.3, 0.9);
    }
  };
  lanternHabitat(dormant[0]!, false);
  lanternHabitat(restored[0]!, true);
  for (let index = 0; index < 9; index++) {
    const angle = index * Math.PI * 2 / 9;
    glow(restored[0]!, 0xffcc72, Math.cos(angle) * .79, .62 + random() * .69, Math.sin(angle) * .76, .19, .87);
  }

  for (let plank = 0; plank < 7; plank++) {
    const distance = (plank - 3) * 0.21;
    const y = 0.09 + (1 - Math.min(1, Math.abs(distance))) * 0.24;
    mesh(restored[1]!, bridgeSlat, plank % 2 === 0 ? timber : pathDust, 0, y, distance, 1, 1, 1);
    if (plank % 2 === 0) mesh(dormant[1]!, bridgeSlat, timber, 0.12, 0.08, distance, 0.62, 1, 1).rotation.y = 0.24 * (plank - 3);
  }
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const strut = mesh(restored[1]!, twig, gold, side * 0.55, 0.38, end * 0.66, 1.2, 0.7, 1.2);
      strut.rotation.z = -side * 0.16;
      glow(restored[1]!, 0xffb763, side * 0.55, 0.72, end * 0.66, 0.7, 0.58);
    }
    const rail = mesh(restored[1]!, twig, timber, side * 0.53, 0.63, 0, 0.62, 1.48, 0.62);
    rail.rotation.x = Math.PI / 2;
  }

  for (const side of [-1, 1]) {
    const x = side * .54;
    const z = side * .41;
    mesh(restored[1]!, foliageShape, timber, x, .77, z, .11, .145, .11);
    mesh(restored[1]!, foliageShape, brightLeaf[0]!, x, .887, z + .043, .086, .071, .089);
    mesh(restored[1]!, foliageShape, gold, x - .032, .887, z + .108, .022, .022, .02);
    mesh(restored[1]!, foliageShape, gold, x + .032, .887, z + .108, .022, .022, .02);
  }

  dormant[2]!.add(tree(0, 0, 1.21, 'dormant'));
  restored[2]!.add(tree(0, 0, 1.25, 'lit'));
  glow(restored[2]!, 0x66ffcb, 0, 2.2, 0.24, 3.4, 0.66);
  for (const [x = 0, z = 0] of [[-0.65, -0.1], [0.62, 0.53], [-0.38, 0.62]]) crystal(restored[2]!, x, 0.01, z, 0.38, mint);
  for (const [x = 0, z = 0] of [[.99, .67], [-.94, .43], [.22, 1.06]]) {
    mesh(restored[2]!, foliageShape, brightLeaf[0]!, x, .13, z, .13, .15, .21);
    mesh(restored[2]!, foliageShape, gold, x, .25, z + .11, .081, .075, .085);
    for (const side of [-1, 1]) mesh(restored[2]!, foliageShape, gold, x + side * .045, .362, z + .1, .027, .104, .031).rotation.z = -side * .16;
  }

  const lumi = buildLumi(cosmetic);
  lumi.object.position.set(0.07, 0, 4.24);
  lumi.object.rotation.y = mode === 'hero' ? 0.26 : 0.48;
  lumi.object.scale.setScalar(mode === 'hero' ? 1.39 : 0.62);
  island.add(lumi.object);
  shadeGround(island, 0.07, 4.24, 0.83);
  glow(island, 0xf48a53, 0.27, 0.95, 4.17, mode === 'hero' ? 4.4 : 2.7, 0.31);

  const moteCount = quality === 'high' ? 128 : 56;
  const moteBase = new Float32Array(moteCount * 3);
  const colors = new Float32Array(moteCount * 3);
  const firefly = new THREE.Color();
  for (let index = 0; index < moteCount; index++) {
    const offset = index * 3;
    moteBase[offset] = (random() - 0.5) * 16;
    moteBase[offset + 1] = random() * 5 + 0.3;
    moteBase[offset + 2] = (random() - 0.5) * 14;
    firefly.set(index % 4 === 0 ? 0xffc566 : index % 3 === 0 ? 0x7cefff : 0xc79aff);
    firefly.toArray(colors, offset);
  }
  const moteGeometry = new THREE.BufferGeometry();
  moteGeometry.setAttribute('position', new THREE.BufferAttribute(moteBase.slice(), 3).setUsage(THREE.DynamicDrawUsage));
  moteGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const motes = new THREE.Points(moteGeometry, new THREE.PointsMaterial({
    size: quality === 'high' ? 8 : 6, vertexColors: true, transparent: true, opacity: 0.9, map: glows,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  scene.add(motes);

  instanceStaticMeshes(air);
  instanceStaticMeshes(island, [...dormant, ...restored, lumi.object]);
  for (const landmark of [...dormant, ...restored]) instanceStaticMeshes(landmark);

  return { scene, air, island, lumi, moteBase, motes, dormant, restored };
}
