import * as THREE from 'three';

type Shape = readonly [number, number, number];
type Coat = { fur: number; paws: number; face: number; iris: number; light: number; metal: number };

const forestCoat: Coat = { fur: 0xf08a32, paws: 0xb3423e, face: 0xffe2b3, iris: 0x62f5de, light: 0x1e5a56, metal: 0xffcd87 };
const unlockedCoats = new Map<string, Coat>([
  ['lumi-firefly', { fur: 0xf1a53d, paws: 0xc85b3d, face: 0xffe8a6, iris: 0xeafe89, light: 0x6c9d22, metal: 0xeaff9b }],
  ['lumi-starlight', { fur: 0xb8a4eb, paws: 0x735289, face: 0xeadcff, iris: 0x8eecff, light: 0x287887, metal: 0xd1bcff }],
  ['lumi-heartgrove', { fur: 0x81bc87, paws: 0x487064, face: 0xe1ffe3, iris: 0xe9ffb8, light: 0x507d33, metal: 0xb2f4c7 }],
  ['lumi-traveler', { fur: 0xee6d57, paws: 0xa3436b, face: 0xffdac7, iris: 0xa1d9fd, light: 0x244b6c, metal: 0xffcd87 }],
  ['lumi-trail-ember', { fur: 0xf75942, paws: 0x96233b, face: 0xffbf9b, iris: 0xffdc63, light: 0x9c371a, metal: 0xffc975 }],
  ['lumi-trail-aurora', { fur: 0x53d9bc, paws: 0x316e86, face: 0xdffff2, iris: 0xc8fcbf, light: 0x27a87b, metal: 0x8afbe4 }],
  ['lumi-trail-crown', { fur: 0xffedc3, paws: 0xbb884d, face: 0xfff7e8, iris: 0xbfcaff, light: 0xa87826, metal: 0xffd257 }],
  ['lumi-frostlight', { fur: 0x81bdaa, paws: 0x434b9c, face: 0xe6f2ff, iris: 0xb7f4fd, light: 0x4972de, metal: 0xb6d4ff }],
  ['lumi-tidekeeper', { fur: 0x2c9fca, paws: 0x59419f, face: 0xe6f6ec, iris: 0xffd782, light: 0x045665, metal: 0xffdd8f }],
]);

export function buildLumi(cosmetic: string) {
  const lumi = new THREE.Group();
  const coat = unlockedCoats.get(cosmetic) ?? forestCoat;
  const orange = new THREE.MeshStandardMaterial({ color: coat.fur, roughness: 0.8 });
  const darkOrange = new THREE.MeshStandardMaterial({ color: coat.paws, roughness: 0.83 });
  const cream = new THREE.MeshStandardMaterial({ color: coat.face, roughness: 0.9 });
  const chest = new THREE.MeshStandardMaterial({ color: 0xfff2d8, roughness: 0.88 });
  const brown = new THREE.MeshStandardMaterial({ color: 0x30162a, roughness: 0.68 });
  const iris = new THREE.MeshStandardMaterial({ color: coat.iris, emissive: coat.light, roughness: 0.37 });
  const gold = new THREE.MeshStandardMaterial({ color: coat.metal, emissive: coat.light, metalness: 0.45, roughness: 0.58 });
  const eyeShine = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const smooth = new THREE.SphereGeometry(1, 24, 16);
  const earShape = new THREE.ConeGeometry(1, 2, 7, 1);

  function shape(group: THREE.Group, material: THREE.Material, position: Shape, scale: Shape, rotation = 0, geometry: THREE.BufferGeometry = smooth) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    mesh.rotation.z = rotation;
    group.add(mesh);
    return mesh;
  }

  shape(lumi, orange, [0, 0.62, -0.13], [0.4, 0.58, 0.42]);
  shape(lumi, chest, [0, 0.68, 0.24], [0.26, 0.42, 0.18]);
  shape(lumi, darkOrange, [-0.28, 0.25, -0.15], [0.22, 0.24, 0.29], -0.3);
  shape(lumi, darkOrange, [0.28, 0.25, -0.15], [0.22, 0.24, 0.29], 0.3);
  for (const side of [-1, 1]) {
    shape(lumi, orange, [side * 0.16, 0.31, 0.26], [0.12, 0.29, 0.12], side * 0.08);
    shape(lumi, brown, [side * 0.16, 0.1, 0.32], [0.125, 0.1, 0.15]);
    shape(lumi, cream, [side * 0.18, 0.62, 0.26], [0.13, 0.27, 0.12], side * 0.42);
  }

  const head = new THREE.Group();
  head.position.y = 1.28;
  lumi.add(head);
  shape(head, orange, [0, 0, 0], [0.57, 0.39, 0.45]);
  shape(head, orange, [0, 0.18, -0.07], [0.37, 0.23, 0.36]);
  for (const side of [-1, 1]) {
    shape(head, darkOrange, [side * 0.39, 0.39, -0.09], [0.2, 0.39, 0.18], -side * 0.25, earShape);
    shape(head, cream, [side * 0.405, 0.38, 0.04], [0.115, 0.25, 0.078], -side * 0.25, earShape);
    shape(head, cream, [side * 0.33, -0.12, 0.22], [0.3, 0.16, 0.31], side * 0.22);
    shape(head, chest, [side * 0.47, -0.055, 0.15], [0.16, 0.09, 0.12], -side * 0.45);
    shape(head, brown, [side * 0.245, 0.038, 0.372], [0.113, 0.153, 0.082], -side * 0.17);
    shape(head, iris, [side * 0.238, 0.034, 0.438], [0.075, 0.1, 0.025], -side * 0.15);
    shape(head, brown, [side * 0.227, 0.035, 0.459], [0.035, 0.082, 0.012]);
    shape(head, eyeShine, [side * 0.238 - 0.02, 0.079, 0.466], [0.021, 0.025, 0.011]);
  }
  shape(head, chest, [0, -0.2, 0.38], [0.31, 0.145, 0.26]);
  shape(head, brown, [0, -0.15, 0.624], [0.115, 0.074, 0.074]);
  shape(head, eyeShine, [-0.028, -0.121, 0.681], [0.031, 0.013, 0.008], -0.25);
  shape(head, gold, [0, 0.2, 0.388], [0.051, 0.09, 0.024], 0.15, new THREE.OctahedronGeometry(1));

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.295, 0.025, 7, 32), gold);
  collar.position.y = 0.91;
  collar.rotation.x = Math.PI / 2.15;
  lumi.add(collar);
  shape(lumi, gold, [0, 0.86, 0.34], [0.094, 0.129, 0.049], 0, new THREE.OctahedronGeometry(1));
  shape(lumi, iris, [0, 0.86, 0.38], [0.045, 0.06, 0.02], 0, new THREE.OctahedronGeometry(1));

  const tail = new THREE.Group();
  tail.position.set(0.15, 0.12, -0.38);
  lumi.add(tail);
  const bend = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.13, 0), new THREE.Vector3(0.41, 0.12, -0.16),
    new THREE.Vector3(0.81, 0.31, -0.13), new THREE.Vector3(0.98, 0.58, 0.04),
    new THREE.Vector3(1.08, 0.79, 0.25),
  ]);
  const tailSegments = 28;
  const sideSegments = 12;
  const tube = new THREE.TubeGeometry(bend, tailSegments, 0.23, sideSegments, false);
  const coordinates = tube.getAttribute('position');
  const point = new THREE.Vector3();
  const center = new THREE.Vector3();
  for (let segment = 0; segment <= tailSegments; segment++) {
    const progress = segment / tailSegments;
    const radius = 0.008 + Math.sin(progress * Math.PI) ** 0.58;
    bend.getPointAt(progress, center);
    for (let around = 0; around <= sideSegments; around++) {
      const vertex = segment * (sideSegments + 1) + around;
      point.fromBufferAttribute(coordinates, vertex).sub(center).multiplyScalar(radius).add(center);
      coordinates.setXYZ(vertex, point.x, point.y, point.z);
    }
  }
  const tipStart = 19 * sideSegments * 6;
  tube.addGroup(0, tipStart, 0);
  tube.addGroup(tipStart, tailSegments * sideSegments * 6 - tipStart, 1);
  tube.computeVertexNormals();
  tail.add(new THREE.Mesh(tube, [orange, chest]));

  return { object: lumi, head, tail };
}
