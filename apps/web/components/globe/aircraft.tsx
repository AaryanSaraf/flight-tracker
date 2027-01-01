"use client";

import { readCallsigns, type Snapshot } from "@flight-tracker/contracts";
import airport from "@mapbox/maki/icons/airport.svg" with { type: "text" };
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import {
  type BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  type PerspectiveCamera,
  ShapeGeometry,
} from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import type { Callsigns } from "@/lib/callsigns";
import { createDetailLoader } from "@/lib/detail-loader";
import type { LiveFeed } from "@/lib/live-feed";
import { correctionsFor, type Shown } from "@/lib/motion";
import { kilometresPerPixel } from "@/lib/view";
import { createAircraftMaterial } from "./aircraft-material";
import { createPoseUniforms } from "./aircraft-pose";
import { EARTH_RADIUS } from "./earth";
import { useForecast } from "./forecast";
import { createLabels, LABELS_BELOW } from "./labels";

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
  const pose = createPoseUniforms();
  const { material, uniforms } = createAircraftMaterial(pose);
  const labels = createLabels(pose);
  const mesh = new Mesh<BufferGeometry>(new InstancedBufferGeometry(), material);
  // It is always around the whole Earth, so there is nothing to work out.
  mesh.frustumCulled = false;
  const group = new Group().add(mesh, labels.mesh);
  let shown: Shown | undefined;
  let arrivedAt = 0;

  const glideAt = (now: number) => {
    const done = Math.min(1, Math.max(0, (now - arrivedAt) / GLIDE_SECONDS));
    return 1 - done * done * (3 - 2 * done);
  };

  return {
    group,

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
      labels.show(snapshot, geometry);
      shown = { snapshot, corrections, glide: 1 };
      arrivedAt = now;
    },

    name: labels.rename,

    /** Returns true while the next frame will be different: aircraft are gliding, or labels are on their way. */
    update(camera: PerspectiveCamera, view: { width: number; height: number; dpr: number }, now: number) {
      if (!shown) return false;
      const height = camera.position.length() - EARTH_RADIUS;
      const unitsPerPixel = (2 * height * Math.tan((camera.fov * Math.PI) / 360)) / view.height;
      pose.seconds.value = now - shown.snapshot.observedAt;
      pose.glide.value = glideAt(now);
      uniforms.size.value = iconPixels(height) * unitsPerPixel;
      const scale = kilometresPerPixel(camera, view.height, EARTH_RADIUS);
      const moreLabels = labels.update(scale, iconPixels(height), view, now);
      return pose.glide.value > 0 || moreLabels;
    },

    dispose() {
      mesh.geometry.dispose();
      shape.dispose();
      material.dispose();
      labels.dispose();
    },
  };
}

/** Most of a visit is spent looking at the whole Earth, without names, so they only come for a closer look. */
function createCallsignLoader(feed: LiveFeed, onLoad: (version: number, callsigns: Callsigns) => void) {
  return createDetailLoader<number, Callsigns>({
    name: "wait for callsigns",
    onLoad,
    async load(version, request) {
      const count = feed.state().latest?.snapshot.count ?? 0;
      const response = await fetch(`/api/v1/snapshots/${version}/callsigns`, request);
      if (!response.ok) throw new Error(`The callsigns answered ${response.status}`);
      return readCallsigns(await response.arrayBuffer(), count);
    },
  });
}

export function Aircraft({ feed }: { feed: LiveFeed }) {
  const invalidate = useThree((three) => three.invalidate);
  const forecast = useForecast();
  const [parts, setParts] = useState<{
    layer: ReturnType<typeof createLayer>;
    loader: ReturnType<typeof createCallsignLoader>;
  }>();

  useEffect(() => {
    const layer = createLayer();
    let version: number | undefined;
    const showLatest = () => {
      const { latest } = feed.state();
      if (!latest || latest.live.version === version) return;
      version = latest.live.version;
      layer.show(latest.snapshot, feed.now());
      invalidate();
    };
    const loader = createCallsignLoader(feed, (named, callsigns) => {
      if (named !== version) return;
      layer.name(callsigns);
      invalidate();
    });
    showLatest();
    setParts({ layer, loader });
    const unsubscribe = feed.subscribe(showLatest);
    return () => {
      unsubscribe();
      loader.stop();
      layer.dispose();
    };
  }, [feed, invalidate]);

  useFrame((state) => {
    if (!parts) return;
    const camera = state.camera as PerspectiveCamera;
    const view = { ...state.size, dpr: state.viewport.dpr };
    if (parts.layer.update(camera, view, feed.now())) invalidate();

    const version = feed.state().latest?.live.version;
    const closeEnough = (from: PerspectiveCamera) =>
      kilometresPerPixel(from, view.height, EARTH_RADIUS) < LABELS_BELOW;
    const wanted = new Set(version === undefined ? [] : [version]);
    const none = new Set<number>();
    parts.loader.want(closeEnough(camera) ? wanted : none, closeEnough(forecast(camera)) ? wanted : none);
  });

  return parts ? <primitive object={parts.layer.group} /> : null;
}
