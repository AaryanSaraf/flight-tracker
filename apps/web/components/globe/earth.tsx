"use client";

import { BackSide, Color } from "three";

/** In scene units. */
export const EARTH_RADIUS = 100;
/** How far the camera may be from the Earth's centre. */
export const CLOSEST = EARTH_RADIUS * 1.2;
export const FURTHEST = EARTH_RADIUS * 4;
/** Fine enough that the edge looks round when zoomed in. */
const SPHERE = [180, 90] as const;

const COLORS = { ocean: "#1b2625", glow: "#8fa39b" };
const GLOW_RADIUS = EARTH_RADIUS * 1.1;

// From three-globe (https://github.com/vasturiano/three-globe, MIT), which draws it for Aceternity's globe.
// It is the only part of that library we still need, and the library is a third of the whole download.
const GLOW = {
  uniforms: { color: { value: new Color(COLORS.glow) }, earthRadius: { value: EARTH_RADIUS } },
  vertexShader: /* glsl */ `
    uniform float earthRadius;
    // Centroid: never read from outside the glow, which left specks along its edge.
    centroid varying vec3 facing;
    centroid varying vec3 fromCamera;
    varying float pastEdge;

    void main() {
      vec3 centre = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      fromCamera = (modelViewMatrix * vec4(position, 1.0)).xyz;
      facing = normalize(normalMatrix * normal);
      pastEdge = acos(dot(normalize(fromCamera), normalize(centre))) - atan(earthRadius / length(centre));
      gl_Position = projectionMatrix * vec4(fromCamera, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    centroid varying vec3 facing;
    centroid varying vec3 fromCamera;
    varying float pastEdge;

    void main() {
      if (pastEdge < 0.0) discard;
      gl_FragColor = vec4(color, pow(0.1 + dot(facing, normalize(fromCamera)), 3.5));
    }`,
};

export function Earth() {
  return (
    <>
      <mesh>
        <sphereGeometry args={[EARTH_RADIUS, ...SPHERE]} />
        <meshPhongMaterial
          color={COLORS.ocean}
          emissive={COLORS.ocean}
          emissiveIntensity={0.3}
          shininess={5}
        />
      </mesh>
      <mesh>
        <sphereGeometry args={[GLOW_RADIUS, ...SPHERE]} />
        <shaderMaterial args={[GLOW]} side={BackSide} transparent depthWrite={false} />
      </mesh>
    </>
  );
}
