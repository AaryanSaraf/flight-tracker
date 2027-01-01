import type { AircraftDetails, Airport } from "@flight-tracker/contracts";
import { CanvasTexture, Group, type PerspectiveCamera, Sprite, SpriteMaterial, SRGBColorSpace } from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { kilometresBetween, type Point, pointAt, shortestWay } from "@/lib/great-circle";
import type { RestOfRoute } from "@/lib/rest-of-route";
import { FLYING_RADIUS } from "./aircraft-pose";
import { EARTH_RADIUS } from "./earth";

const COLORS = { flown: "#e3a688", airport: "#ffe3b8", chip: "#101816", ink: "#f6f4ef" };
const LEG = { dotted: true, width: 4, opacity: 0.9 };
const OTHER_LEG = { ...LEG, opacity: 0.45 };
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
  /** Of a flight with stops. */
  rest: RestOfRoute;
};

const DASHES = "if ( mod( vLineDistance + dashOffset, dashSize + gapSize ) > dashSize ) discard;";
/**
 * Round dots as wide as the line, 1.5 to 3 widths apart. The material's own dashes have a length on the ground,
 * so they turn into long stripes closer in. These are measured on the screen, and look the same at every zoom
 * and from every side. Between them the distance only doubles or halves, so half of them always stay in place.
 */
const DOTS = /* glsl */ `
  // How much of half the line's width one pixel is, and how much of the way that half width covers.
  float pixel = length(vec2(dFdx(vUv.x), dFdy(vUv.x)));
  float halfWidth = length(vec2(dFdx(vLineDistance), dFdy(vLineDistance))) / pixel;
  // Where two pieces of the line meet, the distance stands still.
  if (halfWidth < 1e-4) discard;
  float every = exp2(ceil(log2(3.0 * halfWidth)));
  float along = (mod(vLineDistance + 0.5 * every, every) - 0.5 * every) / halfWidth;
  alpha *= 1.0 - smoothstep(1.0 - pixel, 1.0, length(vec2(vUv.x, along)));
`;

function createLine(color: string, { dotted = false, width = 2, opacity = 1 } = {}) {
  const material = new LineMaterial({
    color,
    linewidth: width,
    dashed: dotted,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  if (dotted) {
    if (!material.fragmentShader.includes(DASHES)) throw new Error("This three.js draws dashes differently");
    material.fragmentShader = material.fragmentShader.replace(DASHES, DOTS);
  }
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
      if (dotted) line.computeLineDistances();
    },
    dispose() {
      line.geometry.dispose();
      material.dispose();
    },
  };
}

/** The shortest way from each point to the next. */
const waysBetween = (points: readonly Point[]) =>
  points.slice(1).flatMap((point, i) => shortestWay(points[i] ?? point, point));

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
  let code: string | undefined;
  return {
    sprite,
    show(airport: Airport | undefined) {
      if (airport?.icao === code) return;
      code = airport?.icao;
      material.map?.dispose();
      material.map = airport ? drawMark(airport.iata ?? airport.icao) : null;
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
 * The way of the selected flight. Solid where we have seen it, dotted for the shortest way where we haven't:
 * from the origin to where we first saw it, and from where it is now to the destination. If the flight has
 * stops, the legs before and after this one are dotted too, but fainter.
 */
export function createRoute() {
  const flown = createLine(COLORS.flown);
  const [before, ahead] = [createLine(COLORS.airport, LEG), createLine(COLORS.airport, LEG)];
  const [earlier, later] = [createLine(COLORS.airport, OTHER_LEG), createLine(COLORS.airport, OTHER_LEG)];
  const lines = [earlier, later, before, ahead, flown];
  const marks: ReturnType<typeof createMark>[] = [];
  const group = new Group().add(...lines.map(({ line }) => line));
  let route: Route | null = null;
  let drawnAt = Number.NEGATIVE_INFINITY;

  return {
    group,

    show(next: Route | null) {
      if (next === route) return;
      route = next;
      drawnAt = Number.NEGATIVE_INFINITY;
      if (!next) return;
      const { from, to, rest } = next;
      const airports = new Map(
        [from, to, ...rest.before, ...rest.after].flatMap((one) => (one ? [[one.icao, one]] : [])),
      );
      while (marks.length < airports.size) {
        const mark = createMark();
        marks.push(mark);
        group.add(mark.sprite);
      }
      const shown = [...airports.values()];
      for (const [i, mark] of marks.entries()) mark.show(shown[i]);
      earlier.draw(waysBetween(rest.before.map(pointAt)));
      later.draw(waysBetween(rest.after.map(pointAt)));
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
      flown.draw(waysBetween(seen));
      // From its far end, or all dots would move along with the aircraft.
      ahead.draw(route.to ? shortestWay(pointAt(route.to), here) : []);
    },

    dispose() {
      for (const part of [...lines, ...marks]) part.dispose();
    },
  };
}
