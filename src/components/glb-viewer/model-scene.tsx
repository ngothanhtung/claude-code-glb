"use client";

import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  Environment,
  Grid,
  useAnimations,
  useGLTF,
} from "@react-three/drei";
import * as THREE from "three";
import type { FrontAxis } from "@/lib/asset-paths";
import { FreeOrbitControls, type CameraControls, type CameraView, type OrbitFrame } from "./free-orbit-controls";
import { GroundShadows } from "./ground-shadows";
import { PhotoBackdrop } from "./photo-backdrop";
import { lensBlurShare, lensFov, screenshotScale, WhiteBalance } from "./look";
import { LIGHTING, type LightingId } from "./lighting";
import { createClayMatcap } from "./clay-matcap";
import { findRig } from "./tripo-rig";
import { captureRigRest, libraryKey, retargetMotion, type LibraryMotion } from "./motion-library";
import { applyLoop, blendActions, displayTime, isFinished, seekAction, setMixerSpeed, type LoopMode, type PlaybackHandle } from "./playback";
import type { ModelStats, ViewerSettings } from "./types";
import type { SceneHandle } from "./auto-rig/auto-rig-card";
import { RigMarkers, type RigMarkersProps } from "./auto-rig/rig-markers";

type ModelSceneProps = {
  url: string;
  /** Axis the model faces; the initial camera looks at it from that side. */
  front: FrontAxis;
  backgroundUrl?: string;
  settings: ViewerSettings;
  /** Clip name from the file, or `library:<id>` for one from the character's motion library. */
  activeAnimation: string | null;
  /** Library layers (`library:<id>`, bone-chain motions) playing on top of the active animation. */
  layers: string[];
  playing: boolean;
  /** Playback rate of every running animation (1 = normal). */
  speed: number;
  /** How the active animation repeats (layers always loop). */
  loop: LoopMode;
  /** Draw the rig's bones over the model. */
  showSkeleton: boolean;
  /** Motion-library clips for this model (null while loading), retargeted onto its rig. */
  library: LibraryMotion[] | null;
  resetSignal: number;
  /** Drag moves the character in the frame instead of rotating (see FreeOrbitControls). */
  moveMode: boolean;
  /** Hands out the camera API (presets, custom view) once mounted. */
  initialView?: CameraView | null;
  onCameraReady: (controls: CameraControls) => void;
  /** Bumped when a skeleton was added to / removed from the loaded scene (auto-rig preview). */
  rigVersion: number;
  /** Auto-rig joint markers to show and drag, if placing them. */
  rigMarkers: Omit<RigMarkersProps, "model"> | null;
  /** Editing tools drawn in the model's root space (bone chains, pose handles). */
  tools?: (model: THREE.Object3D) => ReactNode;
  onLoaded: (stats: ModelStats) => void;
  onError: (error: Error) => void;
  onCaptureReady: (capture: () => string) => void;
  /** Seek / read the active animation (the timeline). */
  onPlaybackReady: (handle: PlaybackHandle) => void;
  /** A "play once" animation reached its end. */
  onAnimationFinished: () => void;
  /** The loaded glTF scene and its parser (for the auto-rig). */
  onSceneReady: (handle: SceneHandle) => void;
};

/** Where the camera should look and how big the model is, in normalized scene units. */
type Frame = { orbit: OrbitFrame; animated: boolean };

export default function ModelScene({
  url,
  front,
  backgroundUrl,
  settings,
  activeAnimation,
  layers,
  playing,
  speed,
  loop,
  showSkeleton,
  library,
  resetSignal,
  moveMode,
  initialView,
  onCameraReady,
  rigVersion,
  rigMarkers,
  tools,
  onLoaded,
  onError,
  onCaptureReady,
  onPlaybackReady,
  onAnimationFinished,
  onSceneReady,
}: ModelSceneProps) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const rotation = THREE.MathUtils.degToRad(settings.envRotation);

  return (
    <Canvas
      // Always render at full device resolution (capped at 2x) — no resolution drop while orbiting.
      dpr={[1, 2]}
      camera={{ position: [0, 1, 5], fov: 40, near: 0.01, far: 1000 }}
      // alpha: the CSS gradient behind the canvas acts as the backdrop.
      // No preserveDrawingBuffer (costly) — screenshots render a fresh frame and read it immediately.
      gl={{ antialias: true, alpha: true }}
      // Variance shadow maps: the cast shadow (ground-shadows.tsx) blurs smoothly, without grain.
      shadows="variance"
      onCreated={({ get }) =>
        onCaptureReady(() => {
          // A fresh frame at screenshot resolution (same shape, more pixels), then back.
          const { gl, scene, camera, size, viewport } = get();
          gl.setPixelRatio(screenshotScale(size.width, size.height, window.devicePixelRatio));
          gl.render(scene, camera);
          const url = gl.domElement.toDataURL("image/png");
          gl.setPixelRatio(viewport.dpr);
          return url;
        })
      }
    >
      {backgroundUrl && <PhotoBackdrop key={backgroundUrl} url={backgroundUrl} blur={lensBlurShare(settings)} />}
      <ToneMapping exposure={settings.exposure} />
      <WhiteBalance kelvin={settings.temperature} />

      <Lighting id={settings.lighting} intensity={settings.envIntensity} rotation={rotation} />

      <ModelErrorBoundary key={url} onError={onError}>
        <Suspense fallback={null}>
          <NormalizedModel
            url={url}
            clay={settings.clay}
            activeAnimation={activeAnimation}
            layers={layers}
            playing={playing}
            speed={speed}
            loop={loop}
            showSkeleton={showSkeleton}
            library={library}
            rigVersion={rigVersion}
            rigMarkers={rigMarkers}
            tools={tools}
            onLoaded={onLoaded}
            onFrame={setFrame}
            onPlaybackReady={onPlaybackReady}
            onAnimationFinished={onAnimationFinished}
            onSceneReady={onSceneReady}
          />
        </Suspense>
      </ModelErrorBoundary>

      <Floor>
        {frame && <GroundShadows settings={settings} modelKey={url} animated={frame.animated} />}

        {/* A grid drawn over a photo background looks wrong; only show it on the default backdrop. */}
        {settings.showGrid && !backgroundUrl && (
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
      </Floor>

      <FreeOrbitControls
        frame={frame?.orbit ?? null}
        initialView={initialView}
        front={front}
        resetSignal={resetSignal}
        autoRotate={settings.autoRotate}
        autoRotateSpeed={settings.autoRotateSpeed}
        moveMode={moveMode}
        fov={lensFov(settings)}
        onReady={onCameraReady}
      />
    </Canvas>
  );
}

/**
 * HDRI lighting for the model only (never rendered as a background). Each preset is wrapped in
 * Suspense with the studio HDRI as fallback, so switching presets never leaves the model unlit.
 */
function Lighting({ id, intensity, rotation }: { id: LightingId; intensity: number; rotation: number }) {
  const env = (file: string) => (
    <Environment files={file} environmentIntensity={intensity} environmentRotation={[0, rotation, 0]} />
  );
  if (id === "studio") return env(LIGHTING.studio.file);
  return (
    <Suspense fallback={env(LIGHTING.studio.file)}>
      {env(LIGHTING[id].file)}
    </Suspense>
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

/**
 * Grid + contact shadow. Hidden while the camera is below the floor plane (free orbit lets you
 * look from underneath), where they would only be drawn across the model.
 */
function Floor({ children }: { children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    if (ref.current) ref.current.visible = camera.position.y > 0;
  });
  return <group ref={ref}>{children}</group>;
}

type ModelProps = {
  url: string;
  clay: boolean;
  activeAnimation: string | null;
  layers: string[];
  playing: boolean;
  speed: number;
  loop: LoopMode;
  showSkeleton: boolean;
  library: LibraryMotion[] | null;
  rigVersion: number;
  rigMarkers: Omit<RigMarkersProps, "model"> | null;
  tools?: (model: THREE.Object3D) => ReactNode;
  onLoaded: (stats: ModelStats) => void;
  onFrame: (frame: Frame) => void;
  onPlaybackReady: (handle: PlaybackHandle) => void;
  onAnimationFinished: () => void;
  onSceneReady: (handle: SceneHandle) => void;
};

/** Every model is scaled to ~2 units, stood on the floor (y = 0) and centered on its pivot. */
const NORMALIZED_SIZE = 2;

function NormalizedModel({
  url,
  clay,
  activeAnimation,
  layers,
  playing,
  speed,
  loop,
  showSkeleton,
  library,
  rigVersion,
  rigMarkers,
  tools,
  onLoaded,
  onFrame,
  onPlaybackReady,
  onAnimationFinished,
  onSceneReady,
}: ModelProps) {
  const { scene, animations, parser } = useGLTF(url);
  useEffect(() => onSceneReady({ scene, parser }), [scene, parser, onSceneReady]);
  // Clips in the file, plus the character's motion library (<model folder>/animations), which
  // arrives asynchronously; the rest pose it's mapped onto is captured now, on the first
  // render, while the model is still unposed.
  // The auto-rig adds / removes a skeleton by mutating the scene in place; rigVersion marks that.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rigRest = useMemo(() => captureRigRest(scene), [scene, rigVersion]);
  // Selection key (`library:walk`) → current clip name (which also carries the file version).
  // Layers (bone-chain motions) play as recorded, on the bones of the same names.
  const libraryClips = useMemo(
    () =>
      (library ?? []).flatMap((motion) => {
        const key = libraryKey(motion.id);
        if (motion.rest) return rigRest ? [{ key, clip: retargetMotion(motion, rigRest) }] : [];
        const clip = motion.clip.clone();
        clip.name = `${key}#${motion.version}`;
        return [{ key, clip }];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rigVersion: see rigRest
    [library, rigRest, rigVersion],
  );
  const clips = useMemo(
    () => [...animations, ...libraryClips.map((l) => l.clip)],
    [animations, libraryClips],
  );
  const { actions, mixer } = useAnimations(clips, scene);
  const maxAnisotropy = useThree((s) => s.gl.capabilities.getMaxAnisotropy());

  // Anisotropic filtering keeps textures crisp on surfaces seen at grazing angles
  // (default is 1x, which smears detail as soon as a surface tilts away from the camera).
  useEffect(() => {
    const textures = new Set<THREE.Texture>();
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true; // for the cast shadow on the floor (it never shades the model itself)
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

  // eslint-disable-next-line react-hooks/exhaustive-deps -- see rigRest
  const stats = useMemo(() => computeStats(scene, animations), [scene, animations, rigVersion]);
  const layout = useMemo(() => computeLayout(scene), [scene]);

  useEffect(() => {
    onLoaded(stats);
  }, [stats, onLoaded]);

  const hasAnimations = clips.length > 0;
  useEffect(() => {
    onFrame({ orbit: layout.frame, animated: hasAnimations });
  }, [layout, hasAnimations, onFrame]);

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

  // The active animation plus any layers; the rest fade out. Switching the active animation
  // cross-fades; switching layers leaves a running animation alone (and the reverse).
  const clipName = useCallback(
    (key: string) => libraryClips.find((l) => l.key === key)?.clip.name ?? key,
    [libraryClips],
  );
  const activeAction = activeAnimation ? (actions[clipName(activeAnimation)] ?? null) : null;
  const layerKey = layers.join("|");
  const previous = useRef(new Set<string>());
  useEffect(() => {
    const wanted = new Set([...(activeAnimation ? [clipName(activeAnimation)] : []), ...layerKey.split("|").filter(Boolean).map(clipName)]);
    blendActions(actions, wanted, previous.current);
    previous.current = wanted;
  }, [actions, activeAnimation, layerKey, clipName]);

  // Loop mode applies to the active animation; layers keep looping.
  useEffect(() => {
    if (activeAction) applyLoop(activeAction, loop);
  }, [activeAction, loop]);

  // Pausing = zero time scale. Pressing play on a finished one-shot starts it over.
  useEffect(() => {
    if (playing && activeAction && isFinished(activeAction)) seekAction(activeAction, mixer, 0);
    setMixerSpeed(mixer, playing ? speed : 0);
  }, [mixer, playing, speed, activeAction]);

  useEffect(() => {
    const onFinished = (e: { action: THREE.AnimationAction }) => {
      if (e.action === activeAction) onAnimationFinished();
    };
    mixer.addEventListener("finished", onFinished);
    return () => mixer.removeEventListener("finished", onFinished);
  }, [mixer, activeAction, onAnimationFinished]);

  useEffect(() => {
    onPlaybackReady({
      state: () =>
        activeAction
          ? { time: displayTime(activeAction), duration: activeAction.getClip().duration, finished: isFinished(activeAction) }
          : null,
      seek: (time) => {
        if (activeAction) seekAction(activeAction, mixer, time);
      },
    });
  }, [activeAction, mixer, onPlaybackReady]);

  return (
    <>
      <group scale={layout.scale}>
        <group position={layout.offset}>
          <primitive object={scene} />
          {rigMarkers && <RigMarkers {...rigMarkers} model={scene} />}
          {tools?.(scene)}
        </group>
      </group>
      {showSkeleton && stats.bones > 0 && <SkeletonOverlay key={rigVersion} root={scene} />}
    </>
  );
}

const JOINT_COLOR = new THREE.Color("#fbbf24");
const BONE_COLOR = new THREE.Color("#7dd3fc");

/**
 * Bones drawn on top of the mesh (no depth test): lines between joints plus a dot per joint,
 * since WebGL lines are always 1 px. Lives in world space at the scene root — SkeletonHelper
 * reads the bones' world matrices, which already include the normalizing transform.
 */
function SkeletonOverlay({ root }: { root: THREE.Object3D }) {
  const scene = useThree((s) => s.scene);

  const overlay = useMemo(() => {
    const lines = new THREE.SkeletonHelper(root);
    lines.setColors(BONE_COLOR, BONE_COLOR);
    lines.renderOrder = 999;
    const bones = lines.bones;
    const joints = new THREE.Points(
      new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(bones.length * 3), 3)),
      new THREE.PointsMaterial({ color: JOINT_COLOR, size: 5, sizeAttenuation: false, depthTest: false, transparent: true }),
    );
    joints.renderOrder = 1000;
    joints.frustumCulled = false;
    return { lines, joints, bones };
  }, [root]);

  useEffect(() => {
    const { lines, joints } = overlay;
    scene.add(lines, joints);
    return () => {
      scene.remove(lines, joints);
      lines.dispose();
      joints.geometry.dispose();
      (joints.material as THREE.Material).dispose();
    };
  }, [scene, overlay]);

  const point = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const position = overlay.joints.geometry.attributes.position as THREE.BufferAttribute;
    overlay.bones.forEach((bone, i) => {
      point.setFromMatrixPosition(bone.matrixWorld);
      position.setXYZ(i, point.x, point.y, point.z);
    });
    // Imperative three.js buffer, re-uploaded every frame while the overlay is shown.
    // eslint-disable-next-line react-hooks/immutability
    position.needsUpdate = true;
  });

  return null;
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

  const bones = new Set<THREE.Bone>();
  scene.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh) obj.skeleton.bones.forEach((b) => bones.add(b));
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
    bones: bones.size,
    tripoRig: findRig(scene) !== null,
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
