import type { AircraftDetails, Airport } from "@flight-tracker/contracts";
import { CanvasTexture, Group, type PerspectiveCamera, Sprite, SpriteMaterial, SRGBColorSpace } from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { kilometresBetween, type Point, pointAt, shortestWay } from "@/lib/great-circle";
import { FLYING_RADIUS } from "./aircraft-pose";
import { EARTH_RADIUS } from "./earth";

const COLORS = { flown: "#e3a688", planned: "#f6f4ef", airport: "#ffe3b8", chip: "#101816", ink: "#f6f4ef" };
/** An airliner moves a third of a pixel in this time at the closest zoom. */
const REDRAW_SECONDS = 1;
/** Closer to the airport than this, a path starts at its runway. */
const AT_THE_AIRPORT_KM = 30;
/** Of an airport's picture, in CSS pixels. Its dot is in the middle. */
const MARK = { width: 120, height: 64, dot: 5 };

export type Route = {
  from: Airport | null;
  to: Airport | null;
  path: AircraftDetails["path"];
};

function createLine(color: string, dashed: boolean) {
  const material = new LineMaterial({
    color,
    linewidth: dashed ? 1.25 : 2,
    dashed,
    dashSize: 1,
    gapSize: 1,
    transparent: true,
    opacity: dashed ? 0.7 : 1,
    depthWrite: false,
  });
  const line = new Line2(new LineGeometry(), material);
  line.frustumCulled = false;
  line.visible = false;
  return {
    line,
    draw(points: readonly Point[]) {
      line.visible = points.length > 1;
      if (!line.visible) return;
      // Each set of points gets new buffers, and GPU memory isn't garbage collected.
      line.geometry.dispose();
      line.geometry = new LineGeometry();
      line.geometry.setPositions(points.flatMap((point) => point.map((axis) => axis * FLYING_RADIUS)));
      if (dashed) line.computeLineDistances();
    },
    dispose() {
      line.geometry.dispose();
      material.dispose();
    },
  };
}

/** A dot, with the airport's code below it. */
function drawMark(code: string): CanvasTexture {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw text");
  [canvas.width, canvas.height] = [2 * MARK.width, 2 * MARK.height];
  context.scale(2, 2);
  const [x, y] = [MARK.width / 2, MARK.height / 2];
  context.fillStyle = COLORS.airport;
  context.beginPath();
  context.arc(x, y, MARK.dot, 0, 2 * Math.PI);
  context.fill();

  context.font = "600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const width = context.measureText(code).width + 12;
  context.fillStyle = COLORS.chip;
  context.beginPath();
  context.roundRect(x - width / 2, y + 10, width, 18, 4);
  context.fill();
  context.fillStyle = COLORS.ink;
  context.fillText(code, x, y + 19.5);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function createMark() {
  // The Earth would cut through it near the edge. It hides itself once it is behind.
  const material = new SpriteMaterial({ depthTest: false, depthWrite: false, sizeAttenuation: false });
  const sprite = new Sprite(material);
  sprite.renderOrder = 2;
  sprite.visible = false;
  let place: Point | undefined;
  return {
    sprite,
    show(airport: Airport | null) {
      material.map?.dispose();
      material.map = airport && drawMark(airport.iata ?? airport.icao);
      material.needsUpdate = true;
      place = airport ? pointAt(airport) : undefined;
      if (place) sprite.position.set(...place).multiplyScalar(FLYING_RADIUS);
    },
    update(camera: PerspectiveCamera, viewHeight: number) {
      const distance = camera.position.length();
      const facing = place ? sprite.position.dot(camera.position) / (distance * FLYING_RADIUS) : -1;
      sprite.visible = facing > EARTH_RADIUS / distance;
      const pixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / viewHeight;
      sprite.scale.set(MARK.width * pixel, MARK.height * pixel, 1);
    },
    dispose() {
      material.map?.dispose();
      material.dispose();
    },
  };
}

/**
 * The way of the selected flight. Solid where we have seen it, dashed for the shortest way where we haven't:
 * from the origin to where we first saw it, and from where it is now to the destination.
 */
export function createRoute() {
  const flown = createLine(COLORS.flown, false);
  const before = createLine(COLORS.planned, true);
  const ahead = createLine(COLORS.planned, true);
  const marks = [createMark(), createMark()] as const;
  const group = new Group().add(before.line, ahead.line, flown.line, marks[0].sprite, marks[1].sprite);
  let route: Route | null = null;
  let drawnAt = Number.NEGATIVE_INFINITY;

  return {
    group,

    show(next: Route | null) {
      if (next === route) return;
      if (next?.from !== route?.from) marks[0].show(next?.from ?? null);
      if (next?.to !== route?.to) marks[1].show(next?.to ?? null);
      route = next;
      drawnAt = Number.NEGATIVE_INFINITY;
    },

    /** `here` is where the aircraft is now, if it is still there. `now` in Unix seconds. */
    update(here: Point | null, camera: PerspectiveCamera, viewHeight: number, now: number) {
      group.visible = route !== null && here !== null;
      if (!route || !here) return;
      for (const mark of marks) mark.update(camera, viewHeight);
      if (now - drawnAt < REDRAW_SECONDS) return;
      drawnAt = now;

      const seen = [...route.path.map(([latitude, longitude]) => pointAt({ latitude, longitude })), here];
      const first = seen[0] ?? here;
      const origin = route.from && pointAt(route.from);
      const unseen = origin !== null && kilometresBetween(origin, first) > AT_THE_AIRPORT_KM;
      before.draw(unseen ? shortestWay(origin, first) : []);
      flown.draw(seen.slice(1).flatMap((point, i) => shortestWay(seen[i] ?? point, point)));
      ahead.draw(route.to ? shortestWay(here, pointAt(route.to)) : []);
    },

    dispose() {
      for (const part of [flown, before, ahead, ...marks]) part.dispose();
    },
  };
}
