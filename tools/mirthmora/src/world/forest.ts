import * as THREE from 'three';
import { buildScenery, forestLandmarks } from './scenery';

export type ForestLandmarkId = keyof typeof forestLandmarks;
export type ForestRestoration = number | readonly ForestLandmarkId[];
export interface ForestAnchor { x: number; y: number; visible: boolean }
export type ForestAnchors = Readonly<Record<ForestLandmarkId, ForestAnchor>>;
const landmarkIds = Object.keys(forestLandmarks) as ForestLandmarkId[];

export const forestMarkers = {
  lantern: { id: 'lantern', x: 0.34, y: 0.58, visible: true },
  bridge: { id: 'bridge', x: 0.64, y: 0.46, visible: true },
  heartgrove: { id: 'heartgrove', x: 0.51, y: 0.32, visible: true },
} as const;

export interface ForestOptions {
  mode: 'hero' | 'map';
  restored: ForestRestoration;
  reducedMotion: boolean;
  quality: 'low' | 'high';
  onAnchorsChange?: (anchors: ForestAnchors) => void;
  fallbackImage?: string;
  transparentBackdrop?: boolean;
  cosmetic?: string;
}

export interface ForestView {
  setRestored(restored: ForestRestoration): void;
  dispose(): void;
}

function restoredLandmarks(restored: ForestRestoration) {
  if (typeof restored !== 'number') return new Set(restored.filter(id => landmarkIds.includes(id)));
  const count = Number.isFinite(restored) ? Math.max(0, Math.floor(restored)) : 0;
  return new Set(landmarkIds.slice(0, count));
}

function fallbackView(stage: HTMLDivElement, options: ForestOptions, initial: ForestRestoration) {
  const image = options.fallbackImage ?? `${import.meta.env.BASE_URL}art/forest.webp`;
  stage.style.background = options.transparentBackdrop
    ? (options.fallbackImage ? `url(${JSON.stringify(image)}) center center / contain no-repeat` : 'transparent')
    : `linear-gradient(180deg, #100a26 0%, transparent 28%, #130a2d22 70%, #110925cc 100%), url(${JSON.stringify(image)}) center center / cover no-repeat, radial-gradient(ellipse at center, #3e2467, #1d123b 58%, #100a26)`;
  stage.dataset.forestRendering = 'illustrated';
  const glows = options.mode === 'map' ? [
    'radial-gradient(circle at 34% 58%, #ff9c4b99, transparent 16%)',
    'radial-gradient(circle at 64% 46%, #ffc16e82, transparent 15%)',
    'radial-gradient(circle at 51% 32%, #69efbc99, transparent 18%)',
  ].map(background => {
    const glow = document.createElement('div');
    Object.assign(glow.style, {
      position: 'absolute', inset: '0', background, transition: options.reducedMotion ? 'none' : 'opacity 420ms ease',
    });
    return glow;
  }) : [];
  stage.append(...glows);
  const setRestored = (restored: ForestRestoration) => {
    const milestones = restoredLandmarks(restored);
    glows.forEach((glow, index) => { glow.style.opacity = milestones.has(landmarkIds[index]!) ? '1' : '0'; });
  };
  setRestored(initial);
  options.onAnchorsChange?.(forestMarkers);
  return { setRestored, dispose: () => stage.remove() } satisfies ForestView;
}

function projectAnchors(camera: THREE.Camera): ForestAnchors {
  const position = new THREE.Vector3();
  const project = (id: ForestLandmarkId): ForestAnchor => {
    const landmark = forestLandmarks[id];
    position.set(landmark.x, landmark.labelHeight, landmark.z).project(camera);
    return {
      x: (position.x + 1) * 0.5,
      y: (1 - position.y) * 0.5,
      visible: Math.abs(position.x) <= 1 && Math.abs(position.y) <= 1 && Math.abs(position.z) <= 1,
    };
  };
  return { lantern: project('lantern'), bridge: project('bridge'), heartgrove: project('heartgrove') };
}

function clearScene(scene: THREE.Scene) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  scene.traverse(object => {
    if (object instanceof THREE.InstancedMesh) object.dispose();
    if (object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Sprite) {
      geometries.add(object.geometry);
      for (const material of [object.material].flat()) {
        materials.add(material);
        if ('map' in material && material.map instanceof THREE.Texture) textures.add(material.map);
      }
    }
  });
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
  scene.clear();
}

export function mountForestWorld(container: HTMLElement, options: ForestOptions): ForestView {
  const stage = document.createElement('div');
  stage.className = `forest-stage forest-stage--${options.mode}`;
  stage.setAttribute('aria-hidden', 'true');
  const backdrop = options.fallbackImage ?? `${import.meta.env.BASE_URL}art/forest.webp`;
  const background = options.mode === 'map'
    ? `linear-gradient(120deg, #100925c9, #1e0d40a0 55%, #130925ce), url(${JSON.stringify(backdrop)}) 55% center / cover no-repeat, #1e153c`
    : 'radial-gradient(ellipse at 48% 46%, #362463, #1f153c 56%, #100a26 100%)';
  Object.assign(stage.style, {
    position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none',
    background: options.transparentBackdrop ? 'transparent' : background,
  });
  container.append(stage);
  let restored = new Set<ForestLandmarkId>();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: options.quality === 'high', depth: true, stencil: false });
  if (!context) return fallbackView(stage, options, options.restored);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, context });
  } catch {
    return fallbackView(stage, options, options.restored);
  }
  renderer.setClearColor(0x160b31, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  stage.dataset.forestRendering = 'webgl';
  stage.append(canvas);

  const scenery = buildScenery(options.quality, options.mode, options.cosmetic ?? 'lumi');
  if (options.transparentBackdrop) {
    scenery.scene.add(scenery.lumi.object);
    scenery.air.visible = false;
    scenery.island.visible = false;
    scenery.motes.visible = false;
  }
  const camera = new THREE.OrthographicCamera(-8, 8, 7, -7, 0.2, 65);
  const cameraTarget = options.mode === 'map' ? new THREE.Vector3(0, 0.34, 0.11) : new THREE.Vector3(-0.13, 1.05, 3.27);
  const baseAngle = options.mode === 'map' ? 0.29 : 0.21;
  const cameraY = options.mode === 'map' ? 11.4 : 4.4;
  const cameraDistance = options.mode === 'map' ? 14.6 : 9.7;
  let azimuth = baseAngle;
  let wantedAzimuth = baseAngle;
  let width = 0;
  let height = 0;
  let raf = 0;
  let visible = true;
  let disposed = false;
  let dragStart: number | undefined;
  let dragHeading = baseAngle;
  let fallback: ForestView | undefined;
  let lastFrameTime = 0;
  let tween = -1;
  let tweenLandmark: ForestLandmarkId | undefined;
  let ambientAnimation = !options.reducedMotion;
  let slowFrames = 0;
  let resolutionLimit = options.quality === 'high' ? 1.5 : 1;

  function setRestored(selection: ForestRestoration, animate = true) {
    const next = restoredLandmarks(selection);
    const newest = [...next].filter(id => !restored.has(id)).at(-1);
    restored = next;
    for (const [index, id] of landmarkIds.entries()) {
      const active = restored.has(id);
      scenery.restored[index]!.visible = active;
      scenery.restored[index]!.scale.setScalar(1);
      scenery.dormant[index]!.visible = !active;
    }
    if (tweenLandmark && !restored.has(tweenLandmark)) {
      tween = -1;
      tweenLandmark = undefined;
    }
    if (!options.reducedMotion && animate && newest) {
      tween = performance.now();
      tweenLandmark = newest;
    }
    fallback?.setRestored(selection);
    if (!raf && width && height && !disposed && !fallback) render(performance.now());
    start();
  }

  function aim() {
    camera.position.set(
      cameraTarget.x + Math.sin(azimuth) * cameraDistance,
      cameraY,
      cameraTarget.z + Math.cos(azimuth) * cameraDistance,
    );
    camera.lookAt(cameraTarget);
    camera.updateMatrixWorld();
    if (options.mode === 'map') options.onAnchorsChange?.(projectAnchors(camera));
  }

  function render(now: number) {
    if (disposed || fallback || !width || !height) return;
    const settling = Math.abs(wantedAzimuth - azimuth) > 0.0003;
    if (settling) {
      azimuth = ambientAnimation ? azimuth + (wantedAzimuth - azimuth) * 0.15 : wantedAzimuth;
      aim();
    }
    if (!options.reducedMotion) {
      const clock = (ambientAnimation ? now : lastFrameTime) / 1000;
      scenery.lumi.head.rotation.z = Math.sin(clock * 1.15) * 0.047;
      scenery.lumi.head.rotation.y = Math.sin(clock * 0.54) * 0.1;
      scenery.lumi.tail.rotation.y = Math.sin(clock * 1.52) * 0.2;
      scenery.lumi.object.position.y = 0.016 + Math.sin(clock * 2) * 0.015;
      const positions = scenery.motes.geometry.getAttribute('position');
      for (let index = 0; index < positions.count; index++) {
        const offset = index * 3;
        positions.setXYZ(index,
          scenery.moteBase[offset]! + Math.sin(clock * 0.37 + index) * 0.3,
          scenery.moteBase[offset + 1]! + Math.sin(clock * 0.63 + index * 1.4) * 0.19,
          scenery.moteBase[offset + 2]! + Math.cos(clock * 0.42 + index) * 0.27);
      }
      positions.needsUpdate = true;
      if (tween >= 0 && tweenLandmark) {
        const elapsed = (now - tween) / 570;
        const landmark = scenery.restored[landmarkIds.indexOf(tweenLandmark)];
        landmark?.scale.setScalar(elapsed < 1 ? 1 + Math.sin(elapsed * Math.PI) * 0.13 : 1);
        if (elapsed >= 1) {
          tween = -1;
          tweenLandmark = undefined;
        }
      }
    }
    renderer.render(scenery.scene, camera);
  }

  function animate(now: number) {
    raf = 0;
    if (disposed || fallback || !visible || document.hidden) return;
    const active = Math.abs(wantedAzimuth - azimuth) > 0.0003 || tween >= 0;
    const interval = active ? 16 : options.quality === 'high' ? 30 : 47;
    const elapsed = now - lastFrameTime;
    if (elapsed >= interval) {
      if (ambientAnimation && lastFrameTime) {
        if (elapsed > 76 && elapsed < 2500) slowFrames++;
        else slowFrames = Math.max(0, slowFrames - 1);
        if (slowFrames >= 5) {
          ambientAnimation = false;
          resolutionLimit = 0.72;
          sizeRenderer();
        }
      }
      lastFrameTime = now;
      render(now);
    }
    start();
  }

  function start() {
    const moving = Math.abs(wantedAzimuth - azimuth) > 0.0003 || tween >= 0;
    if (!raf && width && height && visible && !disposed && !options.reducedMotion && !document.hidden && !fallback && (ambientAnimation || moving)) {
      raf = requestAnimationFrame(animate);
    }
  }

  function sizeRenderer() {
    const ratio = Math.min(resolutionLimit, window.devicePixelRatio || 1);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
  }

  function resize() {
    if (disposed || fallback) return;
    const box = container.getBoundingClientRect();
    width = Math.round(box.width);
    height = Math.round(box.height);
    if (!width || !height) return;
    const aspect = width / height;
    const viewHeight = options.mode === 'map' ? Math.max(11.1, 12 / aspect) : Math.max(4.5, 4.4 / aspect);
    camera.left = -viewHeight * aspect / 2;
    camera.right = viewHeight * aspect / 2;
    camera.top = viewHeight / 2;
    camera.bottom = -viewHeight / 2;
    camera.updateProjectionMatrix();
    sizeRenderer();
    aim();
    render(performance.now());
    start();
  }

  function pointerDown(event: PointerEvent) {
    if (options.reducedMotion || options.mode !== 'map' || event.button !== 0) return;
    dragStart = event.clientX;
    dragHeading = wantedAzimuth;
  }

  function pointerMove(event: PointerEvent) {
    if (options.reducedMotion) return;
    if (options.mode === 'map') {
      if (dragStart === undefined) return;
      wantedAzimuth = THREE.MathUtils.clamp(dragHeading - (event.clientX - dragStart) * 0.005, -0.32, 0.95);
    } else {
      const bounds = container.getBoundingClientRect();
      const horizontal = (event.clientX - bounds.x) / Math.max(1, bounds.width) - 0.5;
      wantedAzimuth = baseAngle + horizontal * 0.18;
    }
    start();
  }

  function pointerFinish() {
    dragStart = undefined;
    if (options.mode === 'hero') wantedAzimuth = baseAngle;
    start();
  }

  function contextLost(event: Event) {
    event.preventDefault();
    cancelAnimationFrame(raf);
    raf = 0;
    canvas.remove();
    fallback = fallbackView(stage, options, [...restored]);
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  const intersectionObserver = new IntersectionObserver(entries => {
    visible = entries[0]?.isIntersecting ?? true;
    start();
  });
  intersectionObserver.observe(container);
  container.addEventListener('pointerdown', pointerDown);
  container.addEventListener('pointermove', pointerMove);
  container.addEventListener('pointerleave', pointerFinish);
  container.addEventListener('pointerup', pointerFinish);
  container.addEventListener('pointercancel', pointerFinish);
  document.addEventListener('visibilitychange', start);
  canvas.addEventListener('webglcontextlost', contextLost);
  setRestored(options.restored, false);
  resize();

  return {
    setRestored,
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      container.removeEventListener('pointerdown', pointerDown);
      container.removeEventListener('pointermove', pointerMove);
      container.removeEventListener('pointerleave', pointerFinish);
      container.removeEventListener('pointerup', pointerFinish);
      container.removeEventListener('pointercancel', pointerFinish);
      document.removeEventListener('visibilitychange', start);
      canvas.removeEventListener('webglcontextlost', contextLost);
      clearScene(scenery.scene);
      renderer.dispose();
      renderer.forceContextLoss();
      (fallback?.dispose ?? (() => stage.remove()))();
    },
  };
}
