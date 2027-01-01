"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useRef } from "react";
import { Vector3 } from "three";
import { type SpinSpeed, spinRate } from "@/lib/spin";
import { type LastInput, turnShare } from "./camera";

const NORTH = new Vector3(0, 1, 0);

/**
 * Turns the globe whenever nobody holds it, by moving the camera, so the aircraft need no extra work. The
 * controls' own `autoRotate` turns a fixed amount per frame, which is twice as fast on a 120 Hz screen.
 */
export function Spin({
  speed,
  lastInput,
  moving,
}: {
  speed: SpinSpeed;
  lastInput: LastInput;
  /** The camera is on its way to something. */
  moving: RefObject<boolean>;
}) {
  const invalidate = useThree((three) => three.invalidate);
  const rate = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new speed has to be drawn
  useEffect(() => invalidate(), [speed, invalidate]);

  useFrame(({ camera }, sinceLastFrame) => {
    const target = moving.current
      ? 0
      : spinRate({
          speed,
          idleSeconds: (performance.now() - lastInput.current) / 1_000,
          share: turnShare(camera.position.length()),
        });
    // After a pause in drawing, the time since the last frame can be long, and the globe must not leap.
    const seconds = Math.min(sinceLastFrame, 0.1);
    // Starts gently, and stops at once.
    rate.current = target === 0 ? 0 : rate.current + (target - rate.current) * (1 - Math.exp(-2 * seconds));
    // It pauses for less time than there is between two frames of a still globe.
    if (speed !== "off") invalidate();
    // Westwards, so the globe turns the way the Earth does.
    if (rate.current !== 0) camera.position.applyAxisAngle(NORTH, -rate.current * seconds);
  });

  return null;
}
