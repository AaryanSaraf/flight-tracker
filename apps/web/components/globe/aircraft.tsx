"use client";

import { readCallsigns, type Snapshot } from "@flight-tracker/contracts";
import airport from "@mapbox/maki/icons/airport.svg" with { type: "text" };
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import {
  type BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  ShapeGeometry,
  Vector3,
} from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import type { Callsigns } from "@/lib/callsigns";
import { createDetailLoader } from "@/lib/detail-loader";
import { type FlightBook, indexOfAddress } from "@/lib/flight-book";
import type { LiveFeed } from "@/lib/live-feed";
import { correct, correctionsFor, type Pose, predict, type Shown } from "@/lib/motion";
import { aircraftNear } from "@/lib/pick";
import { brightness, type Filter } from "@/lib/search";
import { kilometresPerPixel } from "@/lib/view";
import { createAircraftMaterial } from "./aircraft-material";
import { createPoseUniforms, FLYING_RADIUS } from "./aircraft-pose";
import { EARTH_RADIUS } from "./earth";
import { useForecast } from "./forecast";
import { createLabels, LABELS_BELOW } from "./labels";
import { createRoute, type Route } from "./route";

const GLIDE_SECONDS = 1.2;
/** `size` is compared with the others, and it is never smaller than `pixels`. */
const SELECTED = { color: "#fff3d6", size: 1.7, pixels: 40 };
/** How fast the others step back, and return. */
const FOLLOW_SECONDS = 0.5;
/** How far from an aircraft a click or a finger still means it, in CSS pixels. */
const REACH = { mouse: 12, touch: 24 };
/** Moving further than this while holding is a drag. */
const DRAG_PIXELS = 5;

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
const OPENING_PIXELS = 8;
const OPENING_HEIGHT = 165;

/** Icon size in CSS pixels at the middle of the globe. It grows as you zoom in, but slower than the land. */
function iconPixels(height: number): number {
  return OPENING_PIXELS * (OPENING_HEIGHT / height) ** 0.75;
}

function createLayer() {
  const shape = planeShape();
  const pose = createPoseUniforms();
  const { material, uniforms, stepBack } = createAircraftMaterial(pose);
  const labels = createLabels(pose);
  const mesh = new Mesh<BufferGeometry>(new InstancedBufferGeometry(), material);
  // It is always around the whole Earth, so there is nothing to work out.
  mesh.frustumCulled = false;
  // The selected one again, larger and on top of the others.
  const highlight = new Mesh(
    shape,
    new MeshBasicMaterial({
      color: new Color(SELECTED.color),
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    }),
  );
  highlight.matrixAutoUpdate = false;
  highlight.renderOrder = 3;
  highlight.visible = false;
  const route = createRoute();
  const group = new Group().add(mesh, labels.mesh, route.group, highlight);
  let selected: number | null = null;
  let shown: Shown | undefined;
  let arrivedAt = 0;
  /** From 0 to 1, how far the others have stepped back. */
  let following = 0;
  let updatedAt = 0;
  const selectedPose: Pose = [0, 0, 0, 0, 0, 0];
  const [up, ahead, right, scaling] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

  const glideAt = (now: number) => {
    const done = Math.min(1, Math.max(0, (now - arrivedAt) / GLIDE_SECONDS));
    return 1 - done * done * (3 - 2 * done);
  };

  return {
    group,

    /** `now` is in Unix seconds, here and below. */
    show(snapshot: Snapshot, bright: Uint8Array, now: number) {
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
        ["bright", bright, 1],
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

    /** Which aircraft stand out, in the order of the snapshot shown last. */
    light(bright: Uint8Array) {
      const attribute = mesh.geometry.getAttribute("bright") as InstancedBufferAttribute | undefined;
      if (attribute?.count !== bright.length) return;
      attribute.set(bright);
      attribute.needsUpdate = true;
      labels.refit();
    },

    select(address: number | null, way: Route | null) {
      selected = address;
      route.show(way);
    },

    /** The address of the aircraft at a place on the canvas, but none of the faded ones. */
    at(
      camera: PerspectiveCamera,
      view: { width: number; height: number },
      place: readonly [x: number, y: number],
      reach: number,
      now: number,
    ) {
      if (!shown) return null;
      const bright = mesh.geometry.getAttribute("bright").array;
      const seen = { camera, ...view, radius: EARTH_RADIUS };
      return aircraftNear(shown.snapshot, now, seen, place, reach, (i) => bright[i] === 1);
    },

    /**
     * Returns true while the next frame will be different: aircraft are gliding or stepping back, labels are on
     * their way, or a light runs along the route.
     */
    update(camera: PerspectiveCamera, view: { width: number; height: number; dpr: number }, now: number) {
      if (!shown) return false;
      const height = camera.position.length() - EARTH_RADIUS;
      const unitsPerPixel = (2 * height * Math.tan((camera.fov * Math.PI) / 360)) / view.height;
      pose.seconds.value = now - shown.snapshot.observedAt;
      pose.glide.value = glideAt(now);
      uniforms.size.value = iconPixels(height) * unitsPerPixel;
      const scale = kilometresPerPixel(camera, view.height, EARTH_RADIUS);
      const moreLabels = labels.update(scale, iconPixels(height), view, now);

      const index = selected === null ? -1 : indexOfAddress(shown.snapshot.columns.address, selected);
      const step = (now - updatedAt) / FOLLOW_SECONDS;
      updatedAt = now;
      following = index >= 0 ? Math.min(1, following + step) : Math.max(0, following - step);
      stepBack(following);
      highlight.visible = index >= 0;
      if (index >= 0) {
        correct(
          predict(shown.snapshot, index, now, selectedPose),
          shown.corrections,
          index,
          pose.glide.value,
        );
        up.set(selectedPose[0], selectedPose[1], selectedPose[2]);
        ahead.set(selectedPose[3], selectedPose[4], selectedPose[5]);
        const size = Math.max(SELECTED.pixels, SELECTED.size * iconPixels(height)) * unitsPerPixel;
        highlight.matrix
          .makeBasis(right.crossVectors(ahead, up), ahead, up)
          .scale(scaling.setScalar(size))
          .setPosition(up.x * FLYING_RADIUS, up.y * FLYING_RADIUS, up.z * FLYING_RADIUS);
      }
      const moreRoute = route.update(
        index >= 0 ? [selectedPose[0], selectedPose[1], selectedPose[2]] : null,
        camera,
        view.height,
        now,
      );
      const stepping = following > 0 && following < 1;
      return pose.glide.value > 0 || stepping || moreLabels || moreRoute;
    },

    dispose() {
      mesh.geometry.dispose();
      shape.dispose();
      material.dispose();
      labels.dispose();
      highlight.material.dispose();
      route.dispose();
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

/** What the visitor chose, and who is who. */
export type Choice = {
  book: FlightBook | null;
  filter: Filter | null;
  /** The address of an aircraft. */
  selected: number | null;
  /** Of the selected aircraft. */
  route: Route | null;
  /** Null for a click on nothing, which lets go of the selected aircraft. */
  onSelect: (address: number | null) => void;
};

export function Aircraft({ feed, choice }: { feed: LiveFeed; choice: Choice }) {
  const invalidate = useThree((three) => three.invalidate);
  const three = useThree((state) => state.get);
  // What arrives later, such as the next version, has to know the latest choice.
  const latestChoice = useRef(choice);
  latestChoice.current = choice;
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
      const { book, filter, selected } = latestChoice.current;
      layer.show(latest.snapshot, brightness(latest.snapshot, book, filter, selected), feed.now());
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

  // Once the page is at rest, or choosing the first flight would wait for four shaders. docs/PERF.md has the numbers.
  useEffect(() => {
    if (!parts) return;
    const prepare = () => {
      const { gl, camera, scene } = three();
      gl.compile(parts.layer.group, camera, scene);
    };
    // Not every Safari can tell when it is at rest.
    if (!("requestIdleCallback" in window)) {
      const timer = setTimeout(prepare, 1_000);
      return () => clearTimeout(timer);
    }
    const waiting = requestIdleCallback(prepare);
    return () => cancelIdleCallback(waiting);
  }, [parts, three]);

  const { book, filter, selected, route } = choice;
  useEffect(() => {
    const snapshot = feed.state().latest?.snapshot;
    if (!parts || !snapshot) return;
    parts.layer.light(brightness(snapshot, book, filter, selected));
    invalidate();
  }, [parts, feed, book, filter, selected, invalidate]);

  useEffect(() => {
    parts?.layer.select(selected, route);
    invalidate();
  }, [parts, selected, route, invalidate]);

  // Clicks and the hand over an aircraft. A drag that ends on one is no click.
  useEffect(() => {
    if (!parts) return;
    // Where the controls listen too. They capture the pointer, so the canvas itself never hears it let go.
    const canvas = (three().events.connected as HTMLElement | undefined) ?? three().gl.domElement;
    const listening = new AbortController();
    let pressedAt: readonly [number, number] | null = null;
    let moved: PointerEvent | null = null;
    const find = (event: PointerEvent) => {
      const { camera, size } = three();
      const reach = event.pointerType === "mouse" ? REACH.mouse : REACH.touch;
      const place = [event.offsetX, event.offsetY] as const;
      return parts.layer.at(camera as PerspectiveCamera, size, place, reach, feed.now());
    };
    const on = (name: "pointerdown" | "pointerup" | "pointermove", run: (event: PointerEvent) => void) =>
      canvas.addEventListener(name, run, { signal: listening.signal });
    on("pointerdown", (event) => {
      pressedAt = event.isPrimary ? [event.offsetX, event.offsetY] : null;
    });
    on("pointerup", (event) => {
      if (!pressedAt) return;
      const drag = Math.hypot(event.offsetX - pressedAt[0], event.offsetY - pressedAt[1]);
      pressedAt = null;
      if (drag > DRAG_PIXELS) return;
      const found = find(event);
      const { selected, onSelect } = latestChoice.current;
      if (found !== null || selected !== null) onSelect(found);
    });
    on("pointermove", (event) => {
      if (event.pointerType !== "mouse" || event.buttons > 0) return;
      // Once per frame is enough, however often the mouse reports.
      if (!moved) {
        requestAnimationFrame(() => {
          if (moved && !listening.signal.aborted) canvas.style.cursor = find(moved) === null ? "" : "pointer";
          moved = null;
        });
      }
      moved = event;
    });
    return () => listening.abort();
  }, [parts, feed, three]);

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
