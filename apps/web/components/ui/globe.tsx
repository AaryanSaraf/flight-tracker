"use client";

// Adapted from Aceternity UI's globe (https://ui.aceternity.com/components/github-globe).
// Kept: the dotted land, the lighting and the atmosphere. Removed: demo arcs, points and random rings,
// which build one object per item, and the library that drew the rest. See docs/TDD.md.
import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type ComponentRef, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { type Group, WebGLRenderer, type WebGLRendererParameters } from "three";
import { Aircraft, type Choice } from "@/components/globe/aircraft";
import { FlyTo, OPENING, ReportMiddle, type Target, turnShare } from "@/components/globe/camera";
import { CLOSEST, Earth, FURTHEST } from "@/components/globe/earth";
import { Land } from "@/components/globe/land";
import { Spin } from "@/components/globe/spin";
import { SpinControl } from "@/components/globe/spin-control";
import type { Point } from "@/lib/great-circle";
import type { LiveFeed } from "@/lib/live-feed";
import { type SpinSpeed, spinSpeed } from "@/lib/spin";

/**
 * Nothing is drawn unless something asks for it. Dragging, spinning and gliding ask for every frame. An
 * airliner at the closest zoom moves a sixth of a pixel a second, so otherwise one frame a second is enough.
 */
const IDLE_FRAME_MS = 1_000;

/** How fast the globe turns under the mouse, and in radians per key press. */
const TURN_SPEED = 0.5;
const KEY_TURN = 0.05;

function IdleFrames() {
  const invalidate = useThree((three) => three.invalidate);
  useEffect(() => {
    const timer = setInterval(invalidate, IDLE_FRAME_MS);
    return () => clearInterval(timer);
  }, [invalidate]);
  return null;
}

/** They follow the camera, or the far side of the Earth would be dark when it turns into view. */
function Lights() {
  const group = useRef<Group>(null);
  useFrame(({ camera }) => group.current?.quaternion.copy(camera.quaternion));
  return (
    <>
      <ambientLight intensity={1.6} />
      <group ref={group}>
        <directionalLight position={[-400, -50, 400]} intensity={1.4} />
        <directionalLight position={[-200, 400, 350]} intensity={1} />
      </group>
    </>
  );
}

/** Starting the GPU takes a while. Waiting for it after a pause lets the page respond in the meantime. */
async function createRenderer(options: WebGLRendererParameters) {
  const renderer = new WebGLRenderer(options);
  await new Promise((resolve) => setTimeout(resolve));
  return renderer;
}

export type GlobeProps = {
  feed: LiveFeed;
  choice: Choice;
  /** What to turn to. Every new object turns the globe again. */
  target: Target | null;
  onMiddleChange: (middle: Point) => void;
};

export default function Globe({ feed, choice, target, onMiddleChange }: GlobeProps) {
  const [picked, setPicked] = useState<SpinSpeed | null>(null);
  // This component only ever runs in a browser, so the visitor's preference is known from the start.
  const [reducedMotion] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const following = choice.selected !== null;
  const speed = spinSpeed(picked, { following, reducedMotion });
  const moving = useRef(false);
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const lastInput = useRef(Number.NEGATIVE_INFINITY);

  function onKeyDown(event: KeyboardEvent) {
    const orbit = controls.current;
    if (!orbit) return;
    const turn = KEY_TURN * turnShare(orbit.getDistance());
    const actions: Record<string, () => void> = {
      ArrowLeft: () => orbit.setAzimuthalAngle(orbit.getAzimuthalAngle() - turn),
      ArrowRight: () => orbit.setAzimuthalAngle(orbit.getAzimuthalAngle() + turn),
      ArrowUp: () => orbit.setPolarAngle(orbit.getPolarAngle() - turn),
      ArrowDown: () => orbit.setPolarAngle(orbit.getPolarAngle() + turn),
      "+": () => orbit.dollyIn(),
      "=": () => orbit.dollyIn(),
      "-": () => orbit.dollyOut(),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    lastInput.current = performance.now();
    // Smoothing would spread one press over many frames, and the next press would cancel what is left of it.
    orbit.enableDamping = false;
    action();
    orbit.enableDamping = true;
  }

  return (
    <div className="relative flex h-full flex-col">
      <Canvas
        frameloop="demand"
        gl={(options) => createRenderer(options as WebGLRendererParameters)}
        // Above 2x, extra pixels cost a lot of GPU time and are hard to see.
        dpr={[1, 2]}
        camera={{ fov: 50, near: 1, far: 1000, position: OPENING.toArray() }}
        role="application"
        aria-label="Globe with live aircraft. Arrow keys turn it, plus and minus zoom. Use the search or the list to choose an aircraft."
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Lights />
        <Earth />
        <Land />
        <Aircraft feed={feed} choice={choice} />
        <IdleFrames />
        <Spin speed={speed} lastInput={lastInput} moving={moving} />
        <FlyTo target={target} following={following} lastInput={lastInput} moving={moving} />
        <ReportMiddle onChange={onMiddleChange} />
        <OrbitControls
          ref={controls}
          enablePan={false}
          minDistance={CLOSEST}
          maxDistance={FURTHEST}
          rotateSpeed={TURN_SPEED}
          zoomSpeed={0.6}
          onChange={() => {
            const orbit = controls.current;
            if (orbit) orbit.rotateSpeed = TURN_SPEED * turnShare(orbit.getDistance());
          }}
          onStart={() => {
            // Held, so it isn't idle however long the visitor keeps still.
            lastInput.current = Number.POSITIVE_INFINITY;
          }}
          onEnd={() => {
            lastInput.current = performance.now();
          }}
        />
      </Canvas>
      <div className="self-center pb-4 md:absolute md:right-8 md:bottom-6 md:pb-0">
        <SpinControl speed={speed} onChange={setPicked} />
      </div>
    </div>
  );
}
