"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { Quaternion, Vector3 } from "three";
import type { Point } from "@/lib/great-circle";
import type { LastInput } from "./spin";

const FLIGHT_MS = 1_200;
/** How often to say where the middle of the view is while it keeps moving. */
const MOVING_REPORT_MS = 10_000;
const NONE = new Quaternion();

/** Turns the globe until `target` is in the middle, unless the visitor takes over. Every new object counts. */
export function FlyTo({ target, lastInput }: { target: { point: Point } | null; lastInput: LastInput }) {
  const camera = useThree((three) => three.camera);
  const invalidate = useThree((three) => three.invalidate);
  const flight = useRef<{ startedAt: number; from: Vector3; turn: Quaternion } | null>(null);

  useEffect(() => {
    if (!target) return;
    const from = camera.position.clone();
    const turn = new Quaternion().setFromUnitVectors(
      from.clone().normalize(),
      new Vector3(...target.point).normalize(),
    );
    const atOnce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    flight.current = { startedAt: performance.now() - (atOnce ? FLIGHT_MS : 0), from, turn };
    invalidate();
  }, [target, camera, invalidate]);

  useFrame(() => {
    if (!flight.current) return;
    const { startedAt, from, turn } = flight.current;
    if (lastInput.current > startedAt) {
      flight.current = null;
      return;
    }
    const done = Math.min(1, (performance.now() - startedAt) / FLIGHT_MS);
    const eased = done * done * (3 - 2 * done);
    camera.position.copy(from).applyQuaternion(NONE.clone().slerp(turn, eased));
    if (done === 1) flight.current = null;
    invalidate();
  });

  return null;
}

/** Says which place is in the middle of the view: once the globe rests, and now and then while it turns. */
export function ReportMiddle({ onChange }: { onChange: (middle: Point) => void }) {
  const before = useRef(new Vector3());
  const reported = useRef({ at: Number.NEGATIVE_INFINITY, from: new Vector3() });

  useFrame(({ camera }) => {
    const moving = camera.position.distanceTo(before.current) > 0.01;
    before.current.copy(camera.position);
    const { at, from } = reported.current;
    if (moving && performance.now() - at < MOVING_REPORT_MS) return;
    if (from.distanceTo(camera.position) < 1) return;
    reported.current = { at: performance.now(), from: camera.position.clone() };
    const { x, y, z } = camera.position.clone().normalize();
    onChange([x, y, z]);
  });

  return null;
}
