"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useRef } from "react";
import { Vector3 } from "three";
import { type SpinSpeed, spinRate } from "@/lib/spin";

const NORTH = new Vector3(0, 1, 0);

/** When the visitor last touched the globe, in milliseconds of `performance.now()`. */
export type LastInput = RefObject<number>;

/**
 * Turns the globe while nobody touches it, by moving the camera, so the aircraft need no extra work. The
 * controls' own `autoRotate` turns a fixed amount per frame, which is twice as fast on a 120 Hz screen.
 */
export function Spin({ speed, busy, lastInput }: { speed: SpinSpeed; busy: boolean; lastInput: LastInput }) {
  const invalidate = useThree((three) => three.invalidate);
  const openingDistance = useRef(0);
  const rate = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new speed has to be drawn
  useEffect(() => invalidate(), [speed, busy, invalidate]);

  // Closing a flight or clearing the search is input too, so the globe waits as long as after any other.
  useEffect(() => {
    if (!busy) return;
    return () => {
      lastInput.current = performance.now();
    };
  }, [busy, lastInput]);

  useFrame(({ camera }, sinceLastFrame) => {
    const distance = camera.position.length();
    openingDistance.current ||= distance;
    const target = spinRate({
      speed,
      busy,
      idleSeconds: (performance.now() - lastInput.current) / 1_000,
      distance,
      openingDistance: openingDistance.current,
    });
    // After a pause in drawing, the time since the last frame can be long, and the globe must not leap.
    const seconds = Math.min(sinceLastFrame, 0.1);
    // Starts gently, and stops at once.
    rate.current = target === 0 ? 0 : rate.current + (target - rate.current) * (1 - Math.exp(-2 * seconds));
    if (rate.current === 0) return;
    // Westwards, so the globe turns the way the Earth does.
    camera.position.applyAxisAngle(NORTH, -rate.current * seconds);
    invalidate();
  });

  return null;
}
