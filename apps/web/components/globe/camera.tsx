"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useRef } from "react";
import { type PerspectiveCamera, Quaternion, Vector3 } from "three";
import { frameFlight } from "@/lib/frame-flight";
import type { Point } from "@/lib/great-circle";
import { EARTH_RADIUS } from "./earth";

/** Where the camera starts. */
export const OPENING = new Vector3(0, 140, 225);

const FLIGHT_MS = 1_200;
/** How often to say where the middle of the view is while it keeps moving. */
const MOVING_REPORT_MS = 10_000;
/** In radians a second at the opening view. Nothing turns this fast by itself. */
const HURRY = 0.3;
const NONE = new Quaternion();

/** When the visitor last touched the globe, in milliseconds of `performance.now()`. */
export type LastInput = RefObject<number>;

/** Close to the ground the same turn moves the view much further, so turning slows down on the way there. */
export const turnShare = (distance: number) =>
  Math.min(1, (distance - EARTH_RADIUS) / (OPENING.length() - EARTH_RADIUS));

/** A place to turn to, or a flight to look at together with its route. */
export type Target = { point: Point } | { flight: Point; ends: readonly [from: Point, to: Point] | null };

type CameraFlight = {
  /** From the first frame, because the click that caused it is input too. */
  startedAt: number | null;
  from: Vector3;
  /** Null to change only the distance, so the globe can go on turning by itself. */
  turn: Quaternion | null;
  distance: number;
};

/**
 * Moves the camera to `target`, unless the visitor takes over. Every new object counts. After the last flight
 * it goes back to the distance it came from, unless the visitor has chosen another one meanwhile.
 */
export function FlyTo({
  target,
  following,
  lastInput,
  moving,
}: {
  target: Target | null;
  /** A flight is chosen. */
  following: boolean;
  lastInput: LastInput;
  /** Set while the camera turns to a target, so that nothing else turns it. */
  moving: RefObject<boolean>;
}) {
  const camera = useThree((three) => three.camera) as PerspectiveCamera;
  const invalidate = useThree((three) => three.invalidate);
  const three = useThree((state) => state.get);
  const current = useRef<CameraFlight | null>(null);
  /** The distance before a flight was chosen, and the one we went to for it. */
  const zoom = useRef<{ before: number; ours: number } | null>(null);

  useEffect(() => {
    if (!target) return;
    const from = camera.position.clone();
    const { width, height } = three().size;
    const { above, distance } =
      "point" in target
        ? { above: target.point, distance: from.length() / EARTH_RADIUS }
        : frameFlight(target.flight, target.ends, { fovDegrees: camera.fov, aspect: width / height });
    const turn = new Quaternion().setFromUnitVectors(
      from.clone().normalize(),
      new Vector3(...above).normalize(),
    );
    current.current = { startedAt: null, from, turn, distance: distance * EARTH_RADIUS };
    if ("flight" in target)
      zoom.current = { before: zoom.current?.before ?? from.length(), ours: distance * EARTH_RADIUS };
    invalidate();
  }, [target, camera, three, invalidate]);

  useEffect(() => {
    if (!following) return;
    return () => {
      if (!zoom.current) return;
      const { before, ours } = zoom.current;
      zoom.current = null;
      const from = camera.position.clone();
      const asWeLeftIt = Math.abs(from.length() / ours - 1) < 0.01;
      if (!current.current && !asWeLeftIt) return;
      current.current = { startedAt: null, from, turn: null, distance: before };
      invalidate();
    };
  }, [following, camera, invalidate]);

  useFrame(() => {
    if (!current.current) return;
    const { from, turn, distance } = current.current;
    current.current.startedAt ??= performance.now();
    const { startedAt } = current.current;
    if (lastInput.current > startedAt) {
      current.current = null;
      moving.current = false;
      return;
    }
    const atOnce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const done = atOnce ? 1 : Math.min(1, (performance.now() - startedAt) / FLIGHT_MS);
    const eased = done * done * (3 - 2 * done);
    if (turn) camera.position.copy(from).applyQuaternion(NONE.clone().slerp(turn, eased));
    camera.position.setLength(from.length() * (distance / from.length()) ** eased);
    moving.current = turn !== null && done < 1;
    if (done === 1) current.current = null;
    invalidate();
  });

  return null;
}

/** Says which place is in the middle of the view: once a quick move is over, and now and then while it turns. */
export function ReportMiddle({ onChange }: { onChange: (middle: Point) => void }) {
  const before = useRef(new Vector3());
  const hurried = useRef(false);
  const reported = useRef({ at: Number.NEGATIVE_INFINITY, from: new Vector3() });

  useFrame(({ camera }, sinceLastFrame) => {
    const distance = camera.position.length();
    const moved = camera.position.distanceTo(before.current);
    before.current.copy(camera.position);
    const hurrying = moved / (distance * sinceLastFrame) > HURRY * turnShare(distance);
    const arrived = moved <= 0.01 || (hurried.current && !hurrying);
    hurried.current = hurrying;
    const { at, from } = reported.current;
    if (!arrived && performance.now() - at < MOVING_REPORT_MS) return;
    if (from.distanceTo(camera.position) < 1) return;
    reported.current = { at: performance.now(), from: camera.position.clone() };
    const { x, y, z } = camera.position.clone().normalize();
    onChange([x, y, z]);
  });

  return null;
}
