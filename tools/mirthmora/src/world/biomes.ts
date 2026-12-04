import * as THREE from 'three';
import type { WorldId } from '../levels';
import { buildLumi } from './lumi';
import { createGlowTexture, forestLandmarks, getRandom, instanceStaticMeshes, unevenGround } from './scenery';

type BiomeId = Exclude<WorldId, 'enchanted-forest'>;

export function buildBiomeScenery(world: BiomeId, quality: 'low' | 'high', cosmetic: string) {
  const storm = world === 'stormspire-heights';
  // The Stormspire reuses the pale cloud-stone look of the snowfields, with warm lightning light.
  const snow = world !== 'ocean-of-secrets';
  const scene = new THREE.Scene();
  const island = new THREE.Group();
  const air = new THREE.Group();
  scene.add(island, air);
  scene.fog = new THREE.FogExp2(storm ? 0x2a2a5c : snow ? 0x233b64 : 0x12374e, 0.032);

  const sky = new THREE.HemisphereLight(snow ? 0xe2f1ff : 0x91e1e8, snow ? 0x39496d : 0x48324d, 1.55);
  const key = new THREE.DirectionalLight(storm ? 0xffe9a8 : snow ? 0xbdd6ff : 0x9de9ff, 2.75);
  const rim = new THREE.DirectionalLight(storm ? 0x9fb4ff : snow ? 0xffb4e7 : 0xffbd98, 1.45);
  key.position.set(-5, 11, 8);
  rim.position.set(5, 6, -6);
  scene.add(sky, key, rim);

  const random = getRandom(storm ? 52217 : snow ? 11384 : 73195);
  const glowMap = createGlowTexture();
  const material = (color: number, roughness = 0.85, emissive = 0, emissiveIntensity = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, emissive, emissiveIntensity });
  const base = material(snow ? 0x354871 : 0x15354c);
  const stratum = material(snow ? 0x536c9c : 0x235768);
  const stone = material(snow ? 0x6696b2 : 0x467977);
  const surface = material(snow ? 0xafccee : 0x3f6768);
  const pathStone = material(snow ? 0xf2f9ff : 0xcdb292);
  const gold = material(0xe8a85c, 0.37, 0xf48846, 0.32);
  const bright = material(snow ? 0x7fdfff : 0x90ffe2, 0.32, snow ? 0x2bacff : 0x28dca3, 0.61);
  const azure = material(snow ? 0x507bef : 0x7656a6, 0.42, snow ? 0x368cfe : 0x8c3ef0, 0.15);
  const rose = material(snow ? 0xa99afb : 0xdf5385, 0.63, snow ? 0x5144ff : 0xec3c7d, 0.16);
  const pale = material(snow ? 0xacffec : 0xffe6c3, 0.3, snow ? 0x67ffe5 : 0xffc88d, 1.14);
  const shadow = material(snow ? 0x506586 : 0x506372, 0.93);
  const crystal = new THREE.OctahedronGeometry(1, 0);
  const rock = new THREE.DodecahedronGeometry(1, 0);
  const sphere = new THREE.IcosahedronGeometry(1, 1);
  const box = new THREE.BoxGeometry();
  const column = new THREE.CylinderGeometry(0.75, 1, 1, 8);
  const taper = new THREE.ConeGeometry(1, 1, 7);
  const ring = new THREE.TorusGeometry(1, .038, 7, 42);
  const shadowSurface = new THREE.MeshBasicMaterial({ color: 0x061827, map: glowMap, transparent: true, depthWrite: false, opacity: .42 });
  const groundShadow = new THREE.PlaneGeometry(1, 1);

  function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, finish: THREE.Material,
    x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) {
    const object = new THREE.Mesh(geometry, finish);
    object.position.set(x, y, z);
    object.scale.set(sx, sy, sz);
    parent.add(object);
    return object;
  }

  function glow(parent: THREE.Object3D, color: number, x: number, y: number, z: number, size: number, opacity: number) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowMap, color, opacity, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    }));
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    parent.add(sprite);
  }

  function shade(x: number, z: number, width: number) {
    mesh(island, groundShadow, shadowSurface, x, .006, z, width, width * .88, 1).rotation.x = -Math.PI * .5;
  }

  for (const { radius, bottom, height, y, finish } of [
    { radius: 5.75, bottom: 3.6, height: 0.72, y: -1.07, finish: base },
    { radius: 6.18, bottom: 5.74, height: 0.49, y: -.58, finish: stratum },
    { radius: 6.39, bottom: 6.13, height: 0.17, y: -.24, finish: stone },
    { radius: 6.35, bottom: 6.33, height: 0.15, y: -.085, finish: surface },
  ]) mesh(island, unevenGround(radius, bottom, height), finish, 0, y, 0);

  const positions = Object.values(forestLandmarks);
  const trail = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-.3, .02, 5.05),
    new THREE.Vector3(positions[0].x, .02, positions[0].z),
    new THREE.Vector3(-1.8, .02, 1.1),
    new THREE.Vector3(0, .02, 1),
    new THREE.Vector3(positions[1].x, .02, positions[1].z),
    new THREE.Vector3(2.3, .02, -1.78),
    new THREE.Vector3(positions[2].x, .02, positions[2].z),
  ]);
  for (let index = 0; index < 59; index++) {
    const t = index / 58;
    const point = trail.getPointAt(t);
    const direction = trail.getTangentAt(t);
    const slab = mesh(island, rock, index % 7 === 0 ? stone : pathStone, point.x, .012, point.z, .23 + random() * .12, .031, .116);
    slab.rotation.y = Math.atan2(direction.x, direction.z) + .35 * random();
  }

  function spire(parent: THREE.Object3D, x: number, z: number, size: number, finish: THREE.Material) {
    const jewel = mesh(parent, crystal, finish, x, size * .48, z, size * .31, size * .9, size * .32);
    jewel.rotation.set(.2 * (random() - .5), random() * Math.PI, .43 * (random() - .5));
  }

  function coral(parent: THREE.Object3D, x: number, z: number, size: number, finish: THREE.Material) {
    const stalk = new THREE.Group();
    stalk.position.set(x, 0, z);
    stalk.scale.setScalar(size);
    stalk.rotation.y = random() * 5;
    for (let branch = 0; branch < 5; branch++) {
      const lean = (branch - 2) * .33;
      const height = 1.1 - Math.abs(lean) * .47;
      mesh(stalk, column, finish, lean * .53, height * .44, 0, .08, height, .08).rotation.z = -lean * .9;
      mesh(stalk, sphere, finish, lean * .91, height * .92, 0, .13, .18, .1);
      mesh(stalk, sphere, finish, lean * .66, height * .64, .13, .15, .12, .12);
    }
    parent.add(stalk);
  }

  for (let index = 0; index < 45; index++) {
    const longitude = index * Math.PI * 2 / 45;
    const distance = 4.05 + random() * 1.82;
    const x = Math.cos(longitude) * distance;
    const z = Math.sin(longitude) * distance * .88;
    const size = .27 + random() * .73;
    if (index % 2 === 0) shade(x, z, size * 1.28);
    const footing = mesh(island, rock, index % 2 ? stratum : surface, x, .08, z, .43 * size, .26 * size, .58 * size);
    footing.rotation.set(random(), random() * 3, random());
    if (snow) {
      if (index % 4 === 0) {
        for (let tier = 0; tier < 3; tier++) {
          const width = size * (.57 - tier * .13);
          mesh(island, taper, tier === 0 ? stratum : surface, x, size * (.42 + tier * .33), z, width, size * .9, width);
        }
      } else {
        spire(island, x, z, size, index % 3 ? azure : bright);
        if (index % 3 === 0) spire(island, x + .21, z + .22, size * .57, rose);
      }
    } else if (index % 2 === 0) coral(island, x, z, size, index % 4 === 0 ? rose : azure);
    else {
      mesh(island, column, bright, x, size * .3, z, size * .16, size * .54, size * .16);
      mesh(island, ring, bright, x, size * .57, z, size * .14, size * .14, size * .14).rotation.x = Math.PI * .5;
    }
  }

  const dormant: THREE.Group[] = [];
  const restored: THREE.Group[] = [];
  for (const [index, { x, z }] of positions.entries()) {
    const before = new THREE.Group();
    const after = new THREE.Group();
    before.position.set(x, 0, z);
    after.position.copy(before.position);
    shade(x, z, 2.95);
    mesh(before, column, base, 0, .04, 0, .84, .13, .72);
    mesh(after, column, stone, 0, .04, 0, .84, .13, .72);
    mesh(after, ring, index === 1 ? gold : bright, 0, .12, 0, .81, .64, .85).rotation.x = Math.PI * .5;
    dormant.push(before);
    restored.push(after);
    island.add(before, after);
  }

  const [first, crossing, finale] = dormant as [THREE.Group, THREE.Group, THREE.Group];
  const [firstLit, crossingLit, finaleLit] = restored as [THREE.Group, THREE.Group, THREE.Group];
  const ornament = new THREE.OctahedronGeometry(1);
  const movingRings: THREE.Mesh[] = [];
  const animals: { group: THREE.Group; height: number; radius: number; phase: number }[] = [];

  for (const [index, habitat] of restored.entries()) {
    for (let animal = 0; animal < (snow ? 2 : 5); animal++) {
      const group = new THREE.Group();
      const height = .62 + index * .32 + animal * .09;
      const radius = 1.02 + .35 * random();
      const phase = animal * 2.32 + index * .64;
      group.position.set(radius * Math.cos(phase), height, radius * Math.sin(phase));
      const coat = snow ? (animal === 0 ? pale : gold) : (animal % 2 === 0 ? gold : bright);
      mesh(group, sphere, coat, .02, 0, 0, .23, .104, .085);
      mesh(group, crystal, coat, -.22, 0, 0, .1, .12, .057);
      if (snow) {
        mesh(group, sphere, coat, .09, .08, 0, .09, .08, .078);
        for (const side of [-1, 1]) mesh(group, crystal, coat, -.05, .03, side * .1, .14, .036, .18);
      } else {
        mesh(group, crystal, bright, -.06, .09, 0, .088, .081, .04);
        mesh(group, sphere, shadow, .147, .032, .075, .023, .023, .023);
      }
      habitat.add(group);
      animals.push({ group, height, radius, phase });
    }
  }

  function arch(parent: THREE.Group, lit: boolean, size: number) {
    for (const side of [-1, 1]) {
      mesh(parent, column, lit ? stone : shadow, side * .65 * size, .49 * size, 0, .23 * size, .91 * size, .26 * size);
      mesh(parent, box, lit ? gold : base, side * .65 * size, .94 * size, 0, .52 * size, .14 * size, .44 * size);
      mesh(parent, box, lit ? gold : stratum, side * .65 * size, .17 * size, 0, .59 * size, .13 * size, .47 * size);
    }
    for (let segment = 0; segment < 9; segment++) {
      const angle = (segment + .5) * Math.PI / 9;
      if (!lit && (segment === 3 || segment === 4)) continue;
      const piece = mesh(parent, box, lit ? (segment % 2 ? stone : gold) : shadow,
        Math.cos(angle) * .65 * size, (.89 + Math.sin(angle) * .62) * size, 0, .29 * size, .28 * size, .38 * size);
      piece.rotation.z = angle;
    }
    if (lit) glow(parent, snow ? 0x74eaff : 0x67ffdb, 0, 1.47 * size, .11, 2.8 * size, .7);
  }

  if (snow) {
    for (const [parent, lit] of [[first, false], [firstLit, true]] as const) {
      mesh(parent, column, lit ? stone : shadow, 0, .31, 0, .57, .45, .57);
      for (const side of [-1, 1]) {
        mesh(parent, column, lit ? gold : shadow, side * .36, .75, .03, .08, .67, .08);
        spire(parent, side * .62, .24, .42, lit ? bright : azure);
      }
      mesh(parent, taper, lit ? bright : stratum, 0, 1.18, 0, .55, .4, .5);
      mesh(parent, ornament, lit ? pale : shadow, 0, 1.49, 0, .23, .29, .23);
      if (lit) glow(parent, 0x8ef9ff, 0, 1.31, .05, 3.25, .87);
    }
    for (let plank = -4; plank <= 4; plank++) {
      const y = .15 + .26 * (1 - Math.abs(plank) / 4);
      mesh(crossingLit, box, plank % 2 ? surface : stone, 0, y, plank * .24, .86, .13, .243);
      if (Math.abs(plank) >= 3) mesh(crossing, box, stratum, 0, y - .11, plank * .24, .74, .12, .23).rotation.y = plank * .1;
    }
    for (const side of [-1, 1]) for (const end of [-1, 1]) {
      mesh(crossingLit, column, gold, side * .43, .49, end * .92, .1, .58, .1);
      mesh(crossingLit, ornament, pale, side * .43, .85, end * .92, .13, .17, .13);
      glow(crossingLit, 0xffaf62, side * .43, .86, end * .92, 1.15, .5);
    }
    arch(finale, false, 1.45);
    arch(finaleLit, true, 1.45);
    for (const side of [-1, 1]) {
      mesh(finale, box, azure, side * .35, .77, .01, .7, 1.35, .28);
      spire(finale, side * 1.02, .11, .85, stratum);
      spire(finaleLit, side * 1.02, .11, 1.21, bright);
    }
    mesh(finaleLit, ornament, pale, 0, 2.46, 0, .24, .37, .24);
  } else {
    for (const [parent, lit] of [[first, false], [firstLit, true]] as const) {
      mesh(parent, sphere, lit ? gold : shadow, 0, .3, .09, .81, .13, .67);
      for (let segment = -4; segment <= 4; segment++) {
        const shell = mesh(parent, sphere, lit ? (segment % 3 ? rose : pale) : shadow,
          segment * .13, lit ? .56 : .36, -.17, .18, .67 - Math.abs(segment) * .06, .11);
        shell.rotation.set(lit ? -.53 : -1.24, 0, segment * -.17);
      }
      if (lit) {
        mesh(parent, sphere, pale, 0, .52, .33, .29, .29, .29);
        glow(parent, 0xa1ffe9, 0, .59, .38, 2.4, .79);
        coral(parent, -.77, .38, .38, rose);
        coral(parent, .74, .3, .41, bright);
      }
    }
    arch(crossing, false, 1.07);
    arch(crossingLit, true, 1.07);
    coral(crossingLit, -.8, .18, .5, rose);
    coral(crossingLit, .79, .22, .58, rose);
    for (const [parent, lit] of [[finale, false], [finaleLit, true]] as const) {
      mesh(parent, column, lit ? stone : shadow, 0, .39, 0, .81, .64, .81);
      arch(parent, lit, .75);
      for (let orbit = 0; orbit < 3; orbit++) {
        const object = mesh(parent, ring, lit ? gold : stratum, 0, 1.74, -.16, .91, .91, .91);
        object.rotation.set(orbit * Math.PI / 3, orbit * .64, orbit * .74);
        if (lit) movingRings.push(object);
      }
      if (lit) {
        mesh(parent, ornament, pale, 0, 1.74, -.16, .21, .31, .21);
        glow(parent, 0x92fff4, 0, 1.74, -.02, 2.54, .89);
      }
    }
  }

  const lumi = buildLumi(cosmetic);
  lumi.object.position.set(.06, 0, 4.25);
  lumi.object.rotation.y = .51;
  lumi.object.scale.setScalar(.63);
  island.add(lumi.object);

  const current = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, hue: { value: new THREE.Color(snow ? 0x5fcfb5 : 0x89fffa) } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec2 ribbonUV; void main() { ribbonUV = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: snow
      ? 'uniform float time; uniform vec3 hue; varying vec2 ribbonUV; void main() { float wave = 0.44 + 0.16 * sin(8.0*ribbonUV.x+time*0.6); float soft = exp(-12.0*abs(ribbonUV.y-wave)); float bands = 0.52 + 0.48*pow(abs(sin(37.0*ribbonUV.x-time*0.5)), 2.0); gl_FragColor = vec4(mix(vec3(0.50,0.28,0.83),hue,soft),soft*bands*0.4*sin(3.14159*ribbonUV.x)); }'
      : 'uniform float time; uniform vec3 hue; varying vec2 ribbonUV; void main() { vec2 p = ribbonUV * 43.0; float a = sin(p.x*0.65+p.y*0.92+0.3*sin(p.x+time*0.8)); float b = sin(p.x*0.71-p.y*1.17+time*0.41); float caustic = pow(max(0.0, 0.94-abs(a*b)), 15.0); float falloff = max(0.0,1.0-length((ribbonUV-0.5)*2.0)); gl_FragColor = vec4(hue,caustic*falloff*0.15); }',
  });
  const atmosphere = mesh(air, new THREE.PlaneGeometry(snow ? 17.4 : 12.1, snow ? 4.7 : 10.9), current,
    0, snow ? 4.08 : .047, snow ? -9.3 : 0);
  if (!snow) atmosphere.rotation.x = -Math.PI / 2;

  const moteCount = quality === 'high' ? 96 : 48;
  const moteBase = new Float32Array(moteCount * 3);
  for (let offset = 0; offset < moteBase.length; offset += 3) {
    moteBase[offset] = (random() - .5) * 15;
    moteBase[offset + 1] = random() * 4.2 + .3;
    moteBase[offset + 2] = (random() - .5) * 12;
  }
  const moteGeometry = new THREE.BufferGeometry();
  moteGeometry.setAttribute('position', new THREE.BufferAttribute(moteBase.slice(), 3).setUsage(THREE.DynamicDrawUsage));
  const motes = new THREE.Points(moteGeometry, new THREE.PointsMaterial({
    size: 5.5, color: snow ? 0xd9eeff : 0x97ffed, opacity: snow ? .8 : .62, transparent: true, map: glowMap, depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  scene.add(motes);

  instanceStaticMeshes(island, [...restored, ...dormant, lumi.object]);
  const mobileObjects = [...movingRings, ...animals.map(({ group }) => group)];
  for (const landmark of [...restored, ...dormant]) instanceStaticMeshes(landmark, mobileObjects);
  instanceStaticMeshes(air);

  function update(time: number) {
    current.uniforms.time!.value = time;
    movingRings.forEach((object, index) => { object.rotation.y = index * .64 + time * (.25 + index * .07); });
    for (const { group, height, radius, phase } of animals) {
      const angle = time * (snow ? .7 : .92) + phase;
      group.position.set(radius * Math.cos(angle), height + Math.sin(angle * 2.4) * .12, radius * Math.sin(angle));
      group.rotation.y = -angle - Math.PI * .5;
    }
  }

  return { scene, air, island, lumi, motes, moteBase, dormant, restored, update };
}
