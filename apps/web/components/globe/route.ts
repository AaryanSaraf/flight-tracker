import type { AircraftDetails, Airport } from "@flight-tracker/contracts";
import {
  CanvasTexture,
  Group,
  type PerspectiveCamera,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture,
} from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { kilometresBetween, type Point, pointAt, shortestWay } from "@/lib/great-circle";
import type { RestOfRoute } from "@/lib/rest-of-route";
import { FLYING_RADIUS } from "./aircraft-pose";
import { EARTH_RADIUS } from "./earth";

const COLORS = { route: "#ffc145", airport: "#fff3d6", chip: "#101816", ink: "#f6f4ef" };
/** In CSS pixels. The dashes leave room for the light that runs along them. */
const WIDTH = { flown: 4, ahead: 7 };
/** Of the legs before and after this one. */
const OTHER_LEG = { opacity: 0.45 };
/** One dash with its gap takes between one and two times this many CSS pixels. */
const DASH_PIXELS = 20;
/** A light runs from the aircraft to its destination, and again after a pause. */
const LIGHT = { travelSeconds: 2, everySeconds: 3.5, pixels: 110 };
/** Further along than any route is long. */
const NO_LIGHT = 1e6;
/** An airliner moves a third of a pixel in this time at the closest zoom. */
const REDRAW_SECONDS = 1;
/** Closer to the airport than this, a path starts at its runway. */
const AT_THE_AIRPORT_KM = 30;
/** Of an airport's picture, in CSS pixels. Its dot is in the middle. */
const MARK = { width: 120, height: 72, dot: 6 };

export type Route = {
  from: Airport | null;
  to: Airport | null;
  path: AircraftDetails["path"];
  /** Of a flight with stops. */
  rest: RestOfRoute;
};

const DASHES = "if ( mod( vLineDistance + dashOffset, dashSize + gapSize ) > dashSize ) discard;";
/**
 * Dashes with round ends, 0.6 of the line's width, and the light in all of it. The material's own dashes have a
 * length on the ground, so they turn into long stripes closer in. `every` only doubles or halves with the zoom,
 * so half of them always stay in place.
 */
const ROUND_DASHES = /* glsl */ `
  // How much of half the line's width one pixel is, and how much of the way that half width covers.
  float pixel = length(vec2(dFdx(vUv.x), dFdy(vUv.x)));
  float halfWidth = length(vec2(dFdx(vLineDistance), dFdy(vLineDistance))) / pixel;
  // Where two pieces of the line meet, the distance stands still.
  if (halfWidth < 1e-4) discard;
  float fromMiddle = abs(mod(vLineDistance + 0.5 * every, every) - 0.5 * every);
  float pastStraight = max(0.0, fromMiddle - 0.2 * every) / halfWidth;
  float dash = 1.0 - smoothstep(0.6 - pixel, 0.6, length(vec2(vUv.x, pastStraight)));
  float behindLight = vLineDistance - light;
  float glow = behindLight < 0.0 ? 0.0 : max(0.0, 1.0 - behindLight / tail);
  // Round at its head, and from white back to the line's own colour at its tail.
  float beforeRound = max(0.0, 1.0 - behindLight / halfWidth);
  float inLine = 1.0 - smoothstep(1.0 - pixel, 1.0, length(vec2(vUv.x, beforeRound)));
  alpha *= max(dash, glow * inLine);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), glow * glow);
`;

function createLine({ dashed = false, opacity = 1 } = {}) {
  const material = new LineMaterial({
    color: COLORS.route,
    linewidth: dashed ? WIDTH.ahead : WIDTH.flown,
    dashed,
    transparent: true,
    opacity,
    depthWrite: false,
    // It would turn the brightest colours on the globe dull.
    toneMapped: false,
  });
  const uniforms = {
    /** Of the way, from one dash to the next. */
    every: { value: 1 },
    /** Where on the way the light is, and how much of the way it covers. */
    light: { value: NO_LIGHT },
    tail: { value: 1 },
  };
  if (dashed) {
    if (!material.fragmentShader.includes(DASHES)) throw new Error("This three.js draws dashes differently");
    Object.assign(material.uniforms, uniforms);
    const declared = Object.keys(uniforms).map((name) => `uniform float ${name};\n`);
    material.fragmentShader = declared.join("") + material.fragmentShader.replace(DASHES, ROUND_DASHES);
  }
  const line = new Line2(new LineGeometry(), material);
  line.frustumCulled = false;
  line.visible = false;
  line.renderOrder = 1;
  let length = 0;
  return {
    line,
    draw(points: readonly Point[]) {
      line.visible = points.length > 1;
      if (!line.visible) return;
      // Each set of points gets new buffers, and GPU memory isn't garbage collected.
      line.geometry.dispose();
      line.geometry = new LineGeometry();
      line.geometry.setPositions(points.flatMap((point) => point.map((axis) => axis * FLYING_RADIUS)));
      if (!dashed) return;
      line.computeLineDistances();
      length = line.geometry.getAttribute("instanceDistanceEnd").getX(points.length - 2);
    },
    /** `light` is how far the light has come, from 0 at the line's last point to 1 past its first. */
    update(unitsPerPixel: number, light: number | null) {
      uniforms.every.value = 2 ** Math.ceil(Math.log2(DASH_PIXELS * unitsPerPixel));
      uniforms.tail.value = Math.min(LIGHT.pixels * unitsPerPixel, length / 2);
      uniforms.light.value = light === null ? NO_LIGHT : length - light * (length + uniforms.tail.value);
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

  context.font = "600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const width = context.measureText(code).width + 14;
  context.fillStyle = COLORS.chip;
  context.beginPath();
  context.roundRect(x - width / 2, y + 12, width, 21, 4);
  context.fill();
  context.fillStyle = COLORS.ink;
  context.fillText(code, x, y + 23);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function createMark() {
  // The Earth would cut through it near the edge. It hides itself once it is behind.
  const material = new SpriteMaterial({
    // Empty until there is an airport. Without one, its shader would be another.
    map: new Texture(),
    depthTest: false,
    depthWrite: false,
    sizeAttenuation: false,
    toneMapped: false,
  });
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
 * The way of the selected flight. Solid for what it has flown: where we have seen it, and the shortest way from
 * its origin to where we first did. Dashed for the shortest way from here to its destination. If the flight has
 * stops, the legs before and after this one are drawn the same way, but fainter.
 */
export function createRoute() {
  const [flown, ahead] = [createLine(), createLine({ dashed: true })];
  const [earlier, later] = [createLine(OTHER_LEG), createLine({ dashed: true, ...OTHER_LEG })];
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const lines = [earlier, later, flown, ahead];
  const marks = [createMark(), createMark()];
  const group = new Group().add(...lines.map(({ line }) => line), ...marks.map(({ sprite }) => sprite));
  let route: Route | null = null;
  let drawnAt = Number.NEGATIVE_INFINITY;

  function draw({ from, to, path }: Route, here: Point) {
    const seen = [...path.map(([latitude, longitude]) => pointAt({ latitude, longitude })), here];
    const first = seen[0] ?? here;
    const origin = from && pointAt(from);
    const unseen = origin !== null && kilometresBetween(origin, first) > AT_THE_AIRPORT_KM;
    flown.draw(waysBetween(unseen ? [origin, ...seen] : seen));
    // From its far end, or all dashes would move along with the aircraft.
    ahead.draw(to ? shortestWay(pointAt(to), here) : []);
  }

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

    /**
     * `here` is where the aircraft is now, if it is still there. `now` in Unix seconds. Returns true if the next
     * frame will be different.
     */
    update(here: Point | null, camera: PerspectiveCamera, viewHeight: number, now: number): boolean {
      group.visible = route !== null && here !== null;
      if (!route || !here) return false;
      for (const mark of marks) mark.update(camera, viewHeight);
      if (now - drawnAt >= REDRAW_SECONDS) {
        drawnAt = now;
        draw(route, here);
      }
      const height = camera.position.length() - EARTH_RADIUS;
      const unitsPerPixel = (2 * height * Math.tan((camera.fov * Math.PI) / 360)) / viewHeight;
      const light = ((performance.now() / 1_000) % LIGHT.everySeconds) / LIGHT.travelSeconds;
      ahead.update(unitsPerPixel, still.matches || light > 1 ? null : light);
      later.update(unitsPerPixel, null);
      return ahead.line.visible && !still.matches;
    },

    dispose() {
      for (const part of [...lines, ...marks]) part.dispose();
    },
  };
}
