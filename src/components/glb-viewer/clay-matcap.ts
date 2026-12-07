import * as THREE from "three";

/**
 * Procedurally renders a sculpting-style "clay" matcap: neutral gray, a strong key light
 * from the upper left, a weak fill from the right, low ambient and a soft highlight.
 *
 * A matcap bakes lighting into a sphere image keyed by view-space normals, so the clay
 * look stays contrasty regardless of the HDRI — the even studio environment would
 * otherwise wash a light-gray material out and flatten all surface detail.
 */
export function createClayMatcap(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);

  const key = new THREE.Vector3(-0.5, 0.6, 0.65).normalize();
  const fill = new THREE.Vector3(0.6, -0.2, 0.5).normalize();
  const half = new THREE.Vector3().addVectors(key, new THREE.Vector3(0, 0, 1)).normalize();
  const n = new THREE.Vector3();

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = ((px + 0.5) / size) * 2 - 1;
      const y = 1 - ((py + 0.5) / size) * 2;
      const r2 = x * x + y * y;
      // Pad past the rim so texture filtering at the silhouette doesn't pick up black.
      const z = r2 < 1 ? Math.sqrt(1 - r2) : 0;
      n.set(x, y, z).normalize();

      const diffuse = Math.max(0, n.dot(key));
      const fillLight = Math.max(0, n.dot(fill));
      const spec = Math.pow(Math.max(0, n.dot(half)), 24);

      // Values are authored directly in display (sRGB) space for predictable grays:
      // ~#999 facing the viewer, ~#e0 toward the key light, ~#2a in the core shadow.
      const v = THREE.MathUtils.clamp(0.13 + 0.62 * diffuse + 0.12 * fillLight + 0.1 * spec, 0, 1);
      const byte = Math.round(v * 255);
      const i = (py * size + px) * 4;
      image.data[i] = byte;
      image.data[i + 1] = byte;
      image.data[i + 2] = Math.round(byte * 0.985); // hair warmer, like real clay
      image.data[i + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
