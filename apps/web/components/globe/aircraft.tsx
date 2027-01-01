"use client";

import type { Snapshot } from "@flight-tracker/contracts";
import airport from "@mapbox/maki/icons/airport.svg" with { type: "text" };
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import {
  type BufferGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  type PerspectiveCamera,
  ShapeGeometry,
} from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import type { LiveFeed } from "@/lib/live-feed";
import { correctionsFor, type Shown } from "@/lib/motion";
import { createAircraftMaterial } from "./aircraft-material";
import { EARTH_RADIUS } from "./earth";

const GLIDE_SECONDS = 1.2;

/** The aeroplane from Maki, Mapbox's icons for maps (public domain): 1 unit long, its nose towards +y. */
function planeShape(): BufferGeometry {
  const { paths } = new SVGLoader().parse(airport);
  const shape = new ShapeGeometry(
    paths.flatMap((path) => path.toShapes()),
    4,
  );
  // The icon is 15 by 15, and y points down in an SVG.
  return shape.translate(-7.5, -7.5, 0).scale(1 / 15, -1 / 15, 1);
}

/** Small enough at the opening view that Europe is thousands of aircraft and not one patch of colour. */
const OPENING_PIXELS = 5.5;
const OPENING_HEIGHT = 165;

/** Icon size in CSS pixels at the middle of the globe. It grows as you zoom in, but slower than the land. */
function iconPixels(height: number): number {
  return OPENING_PIXELS * (OPENING_HEIGHT / height) ** 0.8;
}

function createLayer() {
  const shape = planeShape();
  const { material, uniforms } = createAircraftMaterial();
  const mesh = new Mesh<BufferGeometry>(new InstancedBufferGeometry(), material);
  // It is always around the whole Earth, so there is nothing to work out.
  mesh.frustumCulled = false;
  let shown: Shown | undefined;
  let arrivedAt = 0;

  const glideAt = (now: number) => {
    const done = Math.min(1, Math.max(0, (now - arrivedAt) / GLIDE_SECONDS));
    return 1 - done * done * (3 - 2 * done);
  };

  return {
    mesh,

    /** `now` is in Unix seconds, here and below. */
    show(snapshot: Snapshot, now: number) {
      const corrections = correctionsFor(shown && { ...shown, glide: glideAt(now) }, snapshot, now);
      const { columns } = snapshot;
      const geometry = new InstancedBufferGeometry();
      geometry.instanceCount = snapshot.count;
      geometry.setIndex(shape.getIndex());
      geometry.setAttribute("position", shape.getAttribute("position"));
      for (const [name, column, size] of [
        ["latitude", columns.latitude, 3],
        ["longitude", columns.longitude, 3],
        ["heading", columns.heading, 1],
        ["groundSpeed", columns.groundSpeed, 1],
        ["positionAge", columns.positionAge, 1],
        ["flags", columns.flags, 1],
        ["correction", corrections, 4],
      ] as const) {
        geometry.setAttribute(name, new InstancedBufferAttribute(column, size));
      }
      // GPU memory isn't garbage collected.
      mesh.geometry.dispose();
      mesh.geometry = geometry;
      shown = { snapshot, corrections, glide: 1 };
      arrivedAt = now;
    },

    /** Returns true while aircraft are gliding, when every frame is different. */
    update(camera: PerspectiveCamera, viewHeight: number, now: number): boolean {
      if (!shown) return false;
      const height = camera.position.length() - EARTH_RADIUS;
      const unitsPerPixel = (2 * height * Math.tan((camera.fov * Math.PI) / 360)) / viewHeight;
      uniforms.seconds.value = now - shown.snapshot.observedAt;
      uniforms.glide.value = glideAt(now);
      uniforms.size.value = iconPixels(height) * unitsPerPixel;
      return uniforms.glide.value > 0;
    },

    dispose() {
      mesh.geometry.dispose();
      shape.dispose();
      material.dispose();
    },
  };
}

export function Aircraft({ feed }: { feed: LiveFeed }) {
  const invalidate = useThree((three) => three.invalidate);
  const [layer, setLayer] = useState<ReturnType<typeof createLayer>>();

  useEffect(() => {
    const created = createLayer();
    let current: Snapshot | undefined;
    const showLatest = () => {
      const snapshot = feed.state().latest?.snapshot;
      if (!snapshot || snapshot === current) return;
      current = snapshot;
      created.show(snapshot, feed.now());
      invalidate();
    };
    showLatest();
    setLayer(created);
    const unsubscribe = feed.subscribe(showLatest);
    return () => {
      unsubscribe();
      created.dispose();
    };
  }, [feed, invalidate]);

  useFrame(({ camera, size }) => {
    if (layer?.update(camera as PerspectiveCamera, size.height, feed.now())) invalidate();
  });

  return layer ? <primitive object={layer.mesh} /> : null;
}
