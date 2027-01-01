"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import {
  CircleGeometry,
  Group,
  InstancedMesh,
  MathUtils,
  MeshLambertMaterial,
  Object3D,
  type PerspectiveCamera,
} from "three";
import tiles from "@/data/land-tiles.json";
import { createDetailLoader } from "@/lib/detail-loader";
import { type LandDot, readLandDots } from "@/lib/land-dots";
import { kilometresPerPixel, tilesInView } from "@/lib/view";
import { EARTH_RADIUS } from "./earth";
import { useForecast } from "./forecast";

const COLOR = "#9fada5";
/** Just clear of the ocean, whose flat faces dip a little below the true sphere. */
const LAND_RADIUS = EARTH_RADIUS * 1.001;

/** In kilometres of the Earth per pixel: the finer dots grow in from `from`, and have their full size at `full`. */
const FINE = { from: 4.5, full: 3.2 };
/** The finer grid has 7 times as many dots, so each is this much smaller. */
const FINE_SIZE = 1 / Math.sqrt(7);
const NOTHING: ReadonlySet<number> = new Set();

/** Dots whose size can change without touching each one. */
function createDots(segments: number) {
  const size = { value: 1 };
  const shape = new CircleGeometry(1, segments);
  const material = new MeshLambertMaterial({ color: COLOR });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.dotSize = size;
    shader.vertexShader = `uniform float dotSize;\n${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\ntransformed *= dotSize;",
    );
  };
  const placed = new Object3D();

  return {
    size,
    /** One object drawn in one call, however many dots. */
    mesh(dots: readonly LandDot[]) {
      const mesh = new InstancedMesh(shape, material, dots.length);
      dots.forEach(({ latitude, longitude, radius }, i) => {
        placed.position.setFromSphericalCoords(
          LAND_RADIUS,
          ((90 - latitude) * Math.PI) / 180,
          (longitude * Math.PI) / 180,
        );
        // Object3D turns its front, +z, towards the target, so this faces away from the Earth's centre.
        placed.lookAt(placed.position.clone().multiplyScalar(2));
        placed.scale.setScalar(radius * EARTH_RADIUS);
        placed.updateMatrix();
        mesh.setMatrixAt(i, placed.matrix);
      });
      // We know which are in view, so there is nothing for three.js to work out.
      mesh.frustumCulled = false;
      return mesh;
    },
    dispose() {
      shape.dispose();
      material.dispose();
    },
  };
}

async function getDots(url: string | URL, request: RequestInit): Promise<LandDot[]> {
  const response = await fetch(url, request);
  if (!response.ok) throw new Error(`The land answered ${response.status}`);
  return readLandDots(await response.arrayBuffer());
}

function createLand(onChange: () => void) {
  const [coarse, fine] = [createDots(12), createDots(8)];
  const group = new Group();
  const meshes = new Map<number, InstancedMesh>();
  const stopped = new AbortController();

  getDots(new URL("../../data/land.bin", import.meta.url), { signal: stopped.signal })
    .then((dots) => {
      group.add(coarse.mesh(dots));
      onChange();
    })
    // Aircraft over a bare ocean are still worth seeing, so this is no reason to fail the page.
    .catch((problem) => {
      if (!stopped.signal.aborted) console.error(problem);
    });

  const loader = createDetailLoader<number, LandDot[]>({
    name: "wait for land",
    load: (tile, request) => getDots(`/land/${tiles.version}/${tile}.bin`, request),
    onLoad(tile, dots) {
      const mesh = fine.mesh(dots);
      meshes.set(tile, mesh);
      group.add(mesh);
      onChange();
    },
  });

  return {
    group,

    /** `ahead` is where the camera will probably be in a moment. */
    update(camera: PerspectiveCamera, ahead: PerspectiveCamera, viewHeight: number) {
      const closeEnough = (from: PerspectiveCamera) =>
        kilometresPerPixel(from, viewHeight, EARTH_RADIUS) < FINE.from;
      const inView = closeEnough(camera) ? tilesInView(camera, EARTH_RADIUS, tiles.tiles) : NOTHING;
      // On the way in, what is on the screen now will be there for most of the way.
      const soon = closeEnough(ahead)
        ? tilesInView(inView === NOTHING ? camera : ahead, EARTH_RADIUS, tiles.tiles)
        : NOTHING;
      loader.want(inView, soon);
      for (const [tile, mesh] of meshes) mesh.visible = inView.has(tile);

      const grown = MathUtils.smoothstep(
        -kilometresPerPixel(camera, viewHeight, EARTH_RADIUS),
        -FINE.from,
        -FINE.full,
      );
      fine.size.value = grown;
      coarse.size.value = MathUtils.lerp(1, FINE_SIZE, grown);
    },

    dispose() {
      stopped.abort();
      loader.stop();
      for (const mesh of group.children) (mesh as InstancedMesh).dispose();
      coarse.dispose();
      fine.dispose();
    },
  };
}

/** Dots all over the land, and more in between where you look closer. */
export function Land() {
  const invalidate = useThree((three) => three.invalidate);
  const forecast = useForecast();
  const [land, setLand] = useState<ReturnType<typeof createLand>>();

  useEffect(() => {
    const created = createLand(invalidate);
    setLand(created);
    return () => created.dispose();
  }, [invalidate]);

  useFrame(({ camera, size }) => {
    land?.update(camera as PerspectiveCamera, forecast(camera as PerspectiveCamera), size.height);
  });

  return land ? <primitive object={land.group} /> : null;
}
