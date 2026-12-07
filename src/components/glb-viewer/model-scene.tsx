"use client";

import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import {
  ContactShadows,
  Environment,
  Grid,
  OrbitControls,
  useAnimations,
  useGLTF,
} from "@react-three/drei";
import * as THREE from "three";
import { createClayMatcap } from "./clay-matcap";
import type { ModelStats, ViewerSettings } from "./types";

type ModelSceneProps = {
  url: string;
  settings: ViewerSettings;
  activeAnimation: string | null;
  playing: boolean;
  resetSignal: number;
  onLoaded: (stats: ModelStats) => void;
  onError: (error: Error) => void;
  onCaptureReady: (capture: () => string) => void;
};

/** Where the camera should look and how big the model is, in normalized scene units. */
type Frame = { target: THREE.Vector3; radius: number; animated: boolean };

export default function ModelScene({
  url,
  settings,
  activeAnimation,
  playing,
  resetSignal,
  onLoaded,
  onError,
  onCaptureReady,
}: ModelSceneProps) {
  const [frame, setFrame] = useState<Frame | null>(null);

  return (
    <Canvas
      // Always render at full device resolution (capped at 2x) — no resolution drop while orbiting.
      dpr={[1, 2]}
      camera={{ position: [0, 1, 5], fov: 40, near: 0.01, far: 1000 }}
      // alpha: the CSS gradient behind the canvas acts as the backdrop.
      // No preserveDrawingBuffer (costly) — screenshots render a fresh frame and read it immediately.
      gl={{ antialias: true, alpha: true }}
      onCreated={({ get }) =>
        onCaptureReady(() => {
          const { gl, scene, camera } = get();
          gl.render(scene, camera);
          return gl.domElement.toDataURL("image/png");
        })
      }
    >
      <ToneMapping exposure={settings.exposure} />

      {/* Real studio HDRI (Poly Haven, CC0) — bright, even softbox lighting */}
      <Environment
        files="/hdri/studio_small_09_1k.hdr"
        environmentIntensity={settings.envIntensity}
        environmentRotation={[0, THREE.MathUtils.degToRad(settings.envRotation), 0]}
      />

      <ModelErrorBoundary key={url} onError={onError}>
        <Suspense fallback={null}>
          <NormalizedModel
            url={url}
            clay={settings.clay}
            activeAnimation={activeAnimation}
            playing={playing}
            onLoaded={onLoaded}
            onFrame={setFrame}
          />
        </Suspense>
      </ModelErrorBoundary>

      {frame && (
        // Shadows re-render the whole model from above; for static models bake them once.
        <ContactShadows
          key={`${url}-${frame.animated}`}
          frames={frame.animated ? Infinity : 1}
          position={[0, 0, 0]}
          opacity={0.5}
          scale={8}
          blur={2.4}
          far={3}
        />
      )}

      {settings.showGrid && (
        <Grid
          infiniteGrid
          cellSize={0.1}
          sectionSize={1}
          cellColor="#5a5d63"
          sectionColor="#7a7d84"
          fadeDistance={25}
          fadeStrength={1.5}
        />
      )}

      {/*
        Turntable-style orbit: horizontal drag spins 360° around the model's vertical axis,
        vertical tilt is clamped so the camera can't flip over the top or dive under the floor.
      */}
      <OrbitControls
        makeDefault
        autoRotate={settings.autoRotate}
        autoRotateSpeed={1.5}
        enableDamping
        dampingFactor={0.15}
        rotateSpeed={0.8}
        minPolarAngle={0.1}
        maxPolarAngle={Math.PI * 0.58}
      />
      <CameraRig frame={frame} resetSignal={resetSignal} />
    </Canvas>
  );
}

function ToneMapping({ exposure }: { exposure: number }) {
  // Read the renderer imperatively: three.js objects are meant to be mutated in place.
  const get = useThree((s) => s.get);
  useEffect(() => {
    const { gl, invalidate } = get();
    // Khronos PBR Neutral keeps base colors true instead of crushing midtones like ACES.
    gl.toneMapping = THREE.NeutralToneMapping;
    gl.toneMappingExposure = exposure;
    invalidate();
  }, [get, exposure]);
  return null;
}

/** Frames the model from the front (glTF faces +Z) with a slight elevation. */
type OrbitLike = {
  target: THREE.Vector3;
  minDistance: number;
  maxDistance: number;
  update: () => void;
};

function CameraRig({ frame, resetSignal }: { frame: Frame | null; resetSignal: number }) {
  const get = useThree((s) => s.get);
  // Subscribe so the rig re-runs once OrbitControls registers as default controls.
  const hasControls = useThree((s) => s.controls !== null);

  useEffect(() => {
    if (!frame || !hasControls) return;
    const { camera, controls, invalidate } = get();
    const orbit = controls as unknown as OrbitLike;
    const fov = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov);
    const distance = (frame.radius / Math.sin(fov / 2)) * 1.05;
    const direction = new THREE.Vector3(0, 0.25, 1).normalize();

    camera.position.copy(frame.target).addScaledVector(direction, distance);
    camera.near = distance / 100;
    camera.far = distance * 100;
    camera.updateProjectionMatrix();

    orbit.target.copy(frame.target);
    orbit.minDistance = frame.radius * 0.3;
    orbit.maxDistance = distance * 6;
    orbit.update();
    invalidate();
  }, [frame, hasControls, resetSignal, get]);

  return null;
}

type ModelProps = {
  url: string;
  clay: boolean;
  activeAnimation: string | null;
  playing: boolean;
  onLoaded: (stats: ModelStats) => void;
  onFrame: (frame: Frame) => void;
};

/** Every model is scaled to ~2 units, stood on the floor (y = 0) and centered on its pivot. */
const NORMALIZED_SIZE = 2;

function NormalizedModel({ url, clay, activeAnimation, playing, onLoaded, onFrame }: ModelProps) {
  const { scene, animations } = useGLTF(url);
  const { actions, mixer } = useAnimations(animations, scene);
  const maxAnisotropy = useThree((s) => s.gl.capabilities.getMaxAnisotropy());

  // Anisotropic filtering keeps textures crisp on surfaces seen at grazing angles
  // (default is 1x, which smears detail as soon as a surface tilts away from the camera).
  useEffect(() => {
    const textures = new Set<THREE.Texture>();
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        forEachMaterial(obj.material, (m) => {
          for (const value of Object.values(m)) {
            if (value instanceof THREE.Texture) textures.add(value);
          }
        });
      }
    });
    textures.forEach((t) => {
      t.anisotropy = maxAnisotropy;
      t.needsUpdate = true;
    });
  }, [scene, maxAnisotropy]);

  const stats = useMemo(() => computeStats(scene, animations), [scene, animations]);
  const layout = useMemo(() => computeLayout(scene), [scene]);

  useEffect(() => {
    onLoaded(stats);
  }, [stats, onLoaded]);

  useEffect(() => {
    onFrame({ ...layout.frame, animated: animations.length > 0 });
  }, [layout, animations, onFrame]);

  // Clay view: swap every mesh to one plain gray material; restore the originals when off.
  const clayMaterial = useMemo(
    () => new THREE.MeshMatcapMaterial({ matcap: createClayMatcap() }),
    [],
  );
  useEffect(
    () => () => {
      clayMaterial.matcap?.dispose();
      clayMaterial.dispose();
    },
    [clayMaterial],
  );
  const originalMaterials = useRef(new Map<THREE.Mesh, THREE.Material | THREE.Material[]>());

  useEffect(() => {
    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const saved = originalMaterials.current;
      if (clay) {
        if (!saved.has(obj)) saved.set(obj, obj.material);
        obj.material = clayMaterial;
        return;
      }
      if (saved.has(obj)) obj.material = saved.get(obj)!;
      // Models with per-vertex colors (e.g. TripoSR output) need vertexColors on the material.
      const hasVertexColors = obj.geometry.attributes.color !== undefined;
      forEachMaterial(obj.material, (m) => {
        if (hasVertexColors && "vertexColors" in m) {
          const std = m as THREE.MeshStandardMaterial;
          std.vertexColors = true;
          // Reconstructed meshes have noisy normals; a glossy finish reflects the HDRI as glassy haze.
          std.roughness = 0.9;
          std.metalness = 0;
          std.needsUpdate = true;
        }
      });
    });
  }, [scene, clay, clayMaterial]);

  useEffect(() => {
    Object.values(actions).forEach((a) => a?.stop());
    if (activeAnimation) actions[activeAnimation]?.reset().fadeIn(0.2).play();
  }, [actions, activeAnimation]);

  useEffect(() => {
    // AnimationMixer is an imperative three.js object; pausing = zero time scale.
    // eslint-disable-next-line react-hooks/immutability
    mixer.timeScale = playing ? 1 : 0;
  }, [mixer, playing]);

  return (
    <group scale={layout.scale}>
      <group position={layout.offset}>
        <primitive object={scene} />
      </group>
    </group>
  );
}

/**
 * The rotation pivot is the vertex centroid (projected on XZ), not the bounding-box center.
 * For asymmetric poses — e.g. a character holding a sword out to one side — the box center
 * sits off the body, which makes the model swing around an empty point instead of turning
 * in place. The centroid stays inside the body mass.
 */
function computeLayout(scene: THREE.Object3D) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  if (box.isEmpty()) {
    return {
      scale: 1,
      offset: new THREE.Vector3(),
      frame: { target: new THREE.Vector3(0, 0.5, 0), radius: 1 },
    };
  }

  const pivot = vertexCentroid(scene) ?? box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const scale = NORMALIZED_SIZE / Math.max(size.x, size.y, size.z);
  const offset = new THREE.Vector3(-pivot.x, -box.min.y, -pivot.z);

  // Model box in normalized (scaled + offset) space.
  const placed = box.clone().translate(offset);
  placed.min.multiplyScalar(scale);
  placed.max.multiplyScalar(scale);

  // Orbit around the vertical axis through the pivot, at mid height.
  const target = new THREE.Vector3(0, (placed.min.y + placed.max.y) / 2, 0);
  // Radius = farthest box corner from the target, so the whole model stays in view at any angle.
  let radius = 0;
  for (const x of [placed.min.x, placed.max.x])
    for (const y of [placed.min.y, placed.max.y])
      for (const z of [placed.min.z, placed.max.z])
        radius = Math.max(radius, target.distanceTo(new THREE.Vector3(x, y, z)));

  return { scale, offset, frame: { target, radius } };
}

/** Mean world-space vertex position, sampled down to ~100k vertices for large meshes. */
function vertexCentroid(scene: THREE.Object3D): THREE.Vector3 | null {
  const meshes: THREE.Mesh[] = [];
  let total = 0;
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry.attributes.position) {
      meshes.push(obj);
      total += obj.geometry.attributes.position.count;
    }
  });
  if (total === 0) return null;

  const stride = Math.max(1, Math.floor(total / 100_000));
  const sum = new THREE.Vector3();
  const v = new THREE.Vector3();
  let n = 0;
  for (const mesh of meshes) {
    // getX/Y/Z de-normalize quantized (KHR_mesh_quantization) attributes for us.
    const position = mesh.geometry.attributes.position;
    for (let i = 0; i < position.count; i += stride) {
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      sum.add(v);
      n++;
    }
  }
  return n > 0 ? sum.divideScalar(n) : null;
}

function forEachMaterial(
  material: THREE.Material | THREE.Material[],
  fn: (m: THREE.Material) => void,
) {
  if (Array.isArray(material)) material.forEach(fn);
  else fn(material);
}

function computeStats(scene: THREE.Object3D, animations: THREE.AnimationClip[]): ModelStats {
  let meshes = 0;
  let vertices = 0;
  let triangles = 0;
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    meshes++;
    const geometry = obj.geometry as THREE.BufferGeometry;
    const position = geometry.attributes.position;
    if (position) {
      vertices += position.count;
      triangles += geometry.index ? geometry.index.count / 3 : position.count / 3;
    }
    forEachMaterial(obj.material, (m) => {
      materials.add(m);
      for (const value of Object.values(m)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    });
  });

  const box = new THREE.Box3().setFromObject(scene);
  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());

  return {
    meshes,
    materials: materials.size,
    vertices,
    triangles: Math.round(triangles),
    textures: textures.size,
    animations: animations.map((a) => a.name),
    size: { x: size.x, y: size.y, z: size.z },
  };
}

class ModelErrorBoundary extends Component<
  { children: ReactNode; onError: (error: Error) => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    this.props.onError(error);
  }

  render() {
    return this.state.hasError ? null : this.props.children;
  }
}
