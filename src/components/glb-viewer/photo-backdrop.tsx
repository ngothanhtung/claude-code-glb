"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

// Reconstruct the viewing ray, including the off-centre projection used to move the character.
// Along it, ground depth = -cameraHeight / rayHeight when the ray's camera-space Z is -1.
const vertexShader = `
  varying vec2 photoUv;
  varying float defocus;
  varying float cropHeight;
  uniform float imageAspect;
  void main() {
    gl_Position = vec4(position.xy, 1., 1.);
    vec2 projectionScale = vec2(projectionMatrix[0].x, projectionMatrix[1].y);
    float aspectRatio = projectionScale.y / projectionScale.x / imageAspect;
    cropHeight = min(1., 1. / aspectRatio);
    photoUv = (uv - 0.5) * min(vec2(aspectRatio, 1. / aspectRatio), 1.) + 0.5;
    vec3 ray = vec3((position.xy + projectionMatrix[2].xy) / projectionScale, -1.);
    float rayHeight = dot(viewMatrix[1].xyz, ray);
    float focusDepth = max(0., -viewMatrix[3].z); // normalized model's ground contact at world origin
    float height = cameraPosition.y;
    float safeHeight = height < 0. ? min(height, -0.0001) : max(height, 0.0001);
    defocus = 1. + focusDepth * rayHeight / safeHeight;
  }
`;

const fragmentShader = `
  varying vec2 photoUv;
  varying float defocus;
  varying float cropHeight;
  uniform sampler2D photo;
  uniform float blur;
  void main() {
    // The one-sided circle of confusion grows with 1 - focusDepth / groundDepth.
    // Beyond the horizon the photograph is treated as infinitely distant.
    float radius = blur * clamp(defocus, 0., 1.);
    float sourceHeight = float(textureSize(photo, 0).y);
    float footprint = max(1., sourceHeight * abs(dFdy(photoUv.y)));
    float blurTexels = radius * sourceHeight * cropHeight;
    float lod = log2(max(footprint, blurTexels));
    vec2 offset = 0.5 * blurTexels / vec2(textureSize(photo, 0));
    gl_FragColor = 0.25 * (
      textureLod(photo, photoUv + offset, lod) + textureLod(photo, photoUv - offset, lod) +
      textureLod(photo, photoUv + vec2(offset.x, -offset.y), lod) +
      textureLod(photo, photoUv + vec2(-offset.x, offset.y), lod)
    );
    #include <colorspace_fragment>
  }
`;

const INITIAL_UNIFORMS = {
  photo: { value: null },
  imageAspect: { value: 1 },
  blur: { value: 0 },
};

export function PhotoBackdrop({ url, blur }: { url: string; blur: number }) {
  const mesh = useRef<THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>>(null);

  useEffect(() => {
    const backdrop = mesh.current;
    if (!backdrop) return;
    // Fiber copies INITIAL_UNIFORMS into the material's own uniforms, so write to those.
    // Hold them here: on unmount, Fiber detaches the shader (restoring the mesh's default
    // material, which has no uniforms) before this effect's cleanup runs.
    const { uniforms } = backdrop.material;
    let active = true;
    const texture = new THREE.TextureLoader().load(url, (loaded) => {
      if (!active) return;
      uniforms.imageAspect.value = loaded.image.width / loaded.image.height;
      uniforms.photo.value = loaded;
      backdrop.visible = true;
    });
    texture.colorSpace = THREE.SRGBColorSpace;
    return () => {
      active = false;
      backdrop.visible = false;
      uniforms.photo.value = null;
      texture.dispose();
    };
  }, [url]);

  return (
    <mesh
      ref={mesh}
      visible={false}
      frustumCulled={false}
      renderOrder={-Infinity}
    >
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        uniforms={INITIAL_UNIFORMS}
        uniforms-blur-value={blur}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  );
}
