import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { FrontAxis } from "@/lib/asset-paths";

/** Portrait card format, like a character gallery. */
export const THUMBNAIL_WIDTH = 600;
export const THUMBNAIL_HEIGHT = 800;

type RenderContext = {
  renderer: THREE.WebGLRenderer;
  envMap: THREE.Texture;
  loader: GLTFLoader;
};

let context: Promise<RenderContext> | null = null;

/** One offscreen renderer + prefiltered HDRI, created lazily and reused for every thumbnail. */
function getContext(): Promise<RenderContext> {
  context ??= (async () => {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, false);
    renderer.setClearColor(0x000000, 0); // transparent: the card supplies the backdrop
    // Same look as the interactive viewer (model-scene.tsx).
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const hdr = await new HDRLoader().loadAsync("/hdri/studio_small_09_1k.hdr");
    const envMap = pmrem.fromEquirectangular(hdr).texture;
    hdr.dispose();
    pmrem.dispose();

    const draco = new DRACOLoader().setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.5/");
    const loader = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
    return { renderer, envMap, loader };
  })().catch((error) => {
    context = null; // allow a retry on the next call
    throw error;
  });
  return context;
}

/** Load a .glb, frame it from the front and return a WebP (or PNG where WebP encoding is unsupported). */
export async function renderThumbnail(url: string, front: FrontAxis = "z"): Promise<Blob> {
  const { renderer, envMap, loader } = await getContext();
  const gltf = await loader.loadAsync(url);
  const model = gltf.scene;

  try {
    const scene = new THREE.Scene();
    scene.environment = envMap;
    // A warm key light from the upper left adds the modelling a gallery shot needs.
    const key = new THREE.DirectionalLight(0xfff1e0, 1.1);
    key.position.set(-2, 4, 5);
    scene.add(key);

    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry.attributes.color) {
        for (const m of [obj.material].flat()) {
          if ("vertexColors" in m) (m as THREE.MeshStandardMaterial).vertexColors = true;
        }
      }
    });
    scene.add(model);
    model.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(model);
    if (box.isEmpty()) throw new Error("Model has no geometry");
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    const fov = 28; // long lens = little perspective distortion
    const aspect = THUMBNAIL_WIDTH / THUMBNAIL_HEIGHT;
    const vHalf = THREE.MathUtils.degToRad(fov) / 2;
    const hHalf = Math.atan(Math.tan(vHalf) * aspect);
    const fill = 0.86; // share of the frame the model occupies
    // Looking down the front axis: the other horizontal axis spans the image width.
    const width = front === "x" ? size.z : size.x;
    const depth = front === "x" ? size.x : size.z;
    const distance = Math.max(size.y / 2 / Math.tan(vHalf), width / 2 / Math.tan(hHalf)) / fill + depth / 2;

    const camera = new THREE.PerspectiveCamera(fov, aspect, distance / 100, distance * 10);
    // Head-on front view, camera almost level (Tripo's gallery shots are straight-on).
    const direction = front === "x" ? new THREE.Vector3(1, 0.04, 0) : new THREE.Vector3(0, 0.04, 1);
    camera.position.copy(center).addScaledVector(direction.normalize(), distance);
    camera.lookAt(center);

    renderer.render(scene, camera);
    return await canvasToBlob(renderer.domElement);
  } finally {
    disposeObject(model);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    // Browsers without WebP encoding (Safari) silently fall back to PNG; the server accepts both.
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode thumbnail"))), "image/webp", 0.88);
  });
}

function disposeObject(root: THREE.Object3D) {
  const textures = new Set<THREE.Texture>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry.dispose();
    for (const m of [obj.material].flat() as THREE.Material[]) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) textures.add(value);
      m.dispose();
    }
  });
  textures.forEach((t) => t.dispose());
}
