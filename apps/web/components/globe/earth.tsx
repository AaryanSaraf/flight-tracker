"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BackSide, Color, type InstancedMesh, Object3D } from "three";
import { type LandDot, readLandDots } from "@/lib/land-dots";

/** In scene units. */
export const EARTH_RADIUS = 100;
/** Fine enough that the edge looks round when zoomed in. */
const SPHERE = [180, 90] as const;

const COLORS = { ocean: "#1b2625", land: "#9fada5", glow: "#8fa39b" };
/** Just clear of the ocean, whose flat faces dip a little below the true sphere. */
const LAND_RADIUS = EARTH_RADIUS * 1.001;
const GLOW_RADIUS = EARTH_RADIUS * 1.1;

/** One object drawn in one call, instead of one for each of 176 countries. */
function Land() {
  const [dots, setDots] = useState<LandDot[]>();
  const mesh = useRef<InstancedMesh>(null);

  useEffect(() => {
    const stopped = new AbortController();
    fetch(new URL("../../data/land.bin", import.meta.url), { signal: stopped.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`The land answered ${response.status}`);
        setDots(readLandDots(await response.arrayBuffer()));
      })
      // Aircraft over a bare ocean are still worth seeing, so this is no reason to fail the page.
      .catch((problem) => {
        if (!stopped.signal.aborted) console.error(problem);
      });
    return () => stopped.abort();
  }, []);

  useLayoutEffect(() => {
    const placed = new Object3D();
    dots?.forEach(({ latitude, longitude, radius }, i) => {
      placed.position.setFromSphericalCoords(
        LAND_RADIUS,
        ((90 - latitude) * Math.PI) / 180,
        (longitude * Math.PI) / 180,
      );
      // Object3D turns its front, +z, towards the target, so this faces away from the Earth's centre.
      placed.lookAt(placed.position.clone().multiplyScalar(2));
      placed.scale.setScalar(radius * EARTH_RADIUS);
      placed.updateMatrix();
      mesh.current?.setMatrixAt(i, placed.matrix);
    });
  }, [dots]);

  if (!dots) return null;
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, dots.length]} frustumCulled={false}>
      <circleGeometry args={[1, 12]} />
      <meshLambertMaterial color={COLORS.land} />
    </instancedMesh>
  );
}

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
      <Land />
      <mesh>
        <sphereGeometry args={[GLOW_RADIUS, ...SPHERE]} />
        <shaderMaterial args={[GLOW]} side={BackSide} transparent depthWrite={false} />
      </mesh>
    </>
  );
}
