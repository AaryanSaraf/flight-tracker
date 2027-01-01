"use client";

// Adapted from Aceternity UI's globe (https://ui.aceternity.com/components/github-globe).
// Kept: the dotted land, the lighting and the atmosphere. Removed: demo arcs, points and random rings,
// which build one object per item, and the library that drew the rest. See docs/TDD.md.
import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type ComponentRef, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { type Group, WebGLRenderer, type WebGLRendererParameters } from "three";
import { Aircraft } from "@/components/globe/aircraft";
import { EARTH_RADIUS, Earth } from "@/components/globe/earth";
import { Spin } from "@/components/globe/spin";
import { SpinControl } from "@/components/globe/spin-control";
import type { LiveFeed } from "@/lib/live-feed";
import type { SpinSpeed } from "@/lib/spin";

/**
 * Nothing is drawn unless something asks for it. Dragging, spinning and gliding ask for every frame. An
 * airliner at the closest zoom moves a tenth of a pixel a second, so otherwise one frame a second is enough.
 */
const IDLE_FRAME_MS = 1_000;

/** Radians per key press. */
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

export default function Globe({ feed }: { feed: LiveFeed }) {
  // This component only ever runs in a browser, so the visitor's preference is known from the start.
  const [speed, setSpeed] = useState<SpinSpeed>(() =>
    matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "normal",
  );
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const lastInput = useRef(Number.NEGATIVE_INFINITY);

  function onKeyDown(event: KeyboardEvent) {
    const orbit = controls.current;
    if (!orbit) return;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => orbit.setAzimuthalAngle(orbit.getAzimuthalAngle() - KEY_TURN),
      ArrowRight: () => orbit.setAzimuthalAngle(orbit.getAzimuthalAngle() + KEY_TURN),
      ArrowUp: () => orbit.setPolarAngle(orbit.getPolarAngle() - KEY_TURN),
      ArrowDown: () => orbit.setPolarAngle(orbit.getPolarAngle() + KEY_TURN),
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
    <div className="relative h-full">
      <Canvas
        frameloop="demand"
        gl={(options) => createRenderer(options as WebGLRendererParameters)}
        // Above 2x, extra pixels cost a lot of GPU time and are hard to see.
        dpr={[1, 2]}
        camera={{ fov: 50, near: 1, far: 1000, position: [0, 140, 225] }}
        role="application"
        aria-label="Globe with live aircraft. Arrow keys turn it, plus and minus zoom."
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Lights />
        <Earth />
        <Aircraft feed={feed} />
        <IdleFrames />
        <Spin speed={speed} lastInput={lastInput} />
        <OrbitControls
          ref={controls}
          enablePan={false}
          minDistance={EARTH_RADIUS * 1.3}
          maxDistance={EARTH_RADIUS * 4}
          rotateSpeed={0.5}
          zoomSpeed={0.6}
          onStart={() => {
            // Held, so it isn't idle however long the visitor keeps still.
            lastInput.current = Number.POSITIVE_INFINITY;
          }}
          onEnd={() => {
            lastInput.current = performance.now();
          }}
        />
      </Canvas>
      <div className="absolute right-8 bottom-6">
        <SpinControl
          speed={speed}
          onChange={(chosen) => {
            setSpeed(chosen);
            // Someone who picks a speed wants to see it now, not after ten seconds.
            lastInput.current = Number.NEGATIVE_INFINITY;
          }}
        />
      </div>
    </div>
  );
}
