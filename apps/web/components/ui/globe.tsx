"use client";

// Adapted from Aceternity UI's globe (https://ui.aceternity.com/components/github-globe).
// Kept: the hex-dot land, the lighting and the atmosphere. Removed: demo arcs, points and random rings,
// which build one object per item. Aircraft get a single instanced layer instead. See docs/TDD.md.
import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useEffect, useState } from "react";
import { Color, Mesh, type MeshPhongMaterial } from "three";
import ThreeGlobe from "three-globe";
import land from "@/data/globe.json";

/** three-globe draws the Earth with this radius, in scene units. */
const RADIUS = 100;

const COLORS = { ocean: "#1b2625", land: "#c9d3cc", atmosphere: "#8fa39b" };

function createEarth(): ThreeGlobe {
  const earth = new ThreeGlobe()
    .hexPolygonsData(land.features)
    .hexPolygonResolution(3)
    .hexPolygonMargin(0.7)
    .hexPolygonColor(() => COLORS.land)
    .showAtmosphere(true)
    .atmosphereColor(COLORS.atmosphere)
    .atmosphereAltitude(0.1);

  const material = earth.globeMaterial() as MeshPhongMaterial;
  material.color = new Color(COLORS.ocean);
  material.emissive = new Color(COLORS.ocean);
  material.emissiveIntensity = 0.3;
  material.shininess = 5;
  return earth;
}

/** three-globe's own cleanup stops its timers but keeps its GPU buffers, so free those first. */
function disposeEarth(earth: ThreeGlobe) {
  earth.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    for (const material of [object.material].flat()) material.dispose();
  });
  earth._destructor();
}

function Earth() {
  const [earth, setEarth] = useState<ThreeGlobe>();

  useEffect(() => {
    const created = createEarth();
    setEarth(created);
    return () => disposeEarth(created);
  }, []);

  return earth ? <primitive object={earth} /> : null;
}

export default function Globe() {
  return (
    <Canvas
      // Above 2x, extra pixels cost a lot of GPU time and are hard to see.
      dpr={[1, 2]}
      camera={{ fov: 50, near: 1, far: 1000, position: [0, 90, 290] }}
      role="img"
      aria-label="Globe. Drag to rotate, scroll to zoom."
    >
      <ambientLight intensity={1.6} />
      <directionalLight position={[-400, 100, 400]} intensity={1.4} />
      <directionalLight position={[-200, 500, 200]} intensity={1} />
      <Earth />
      <OrbitControls
        enablePan={false}
        minDistance={RADIUS * 1.3}
        maxDistance={RADIUS * 4}
        rotateSpeed={0.5}
        zoomSpeed={0.6}
      />
    </Canvas>
  );
}
