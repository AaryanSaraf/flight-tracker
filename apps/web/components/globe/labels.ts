import { CALLSIGN_LENGTH, type Snapshot } from "@flight-tracker/contracts";
import {
  BufferAttribute,
  type BufferGeometry,
  CanvasTexture,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  NearestFilter,
  ShaderMaterial,
  Vector2,
} from "three";
import { type Callsigns, carryOver, labelRoom, noCallsigns, placesBefore } from "@/lib/callsigns";
import { aircraftPose, type createPoseUniforms, FLYING_RADIUS, float } from "./aircraft-pose";

const EARTH_KM = 6_371;
/**
 * In kilometres of the Earth per pixel: labels fade in from `furthest`, and all of them are there at `full`.
 * No screen gets closer than `closest`.
 */
const SCALES = { furthest: 5, full: 4.2, closest: 0.8 };
export const LABELS_BELOW = SCALES.furthest;

const COLORS = { ink: "#f6f4ef", paper: "#1b2625" };
/** How much of a frame may go on working out which labels fit. */
const WORK_MS = 3;

/** In CSS pixels. */
const FONT_SIZE = 11;
const LINE_HEIGHT = 15;
/** Between the aircraft's nose, when it points at its label, and the label. */
const GAP = 2;

/** Callsigns have only digits and capital letters. These are their character codes, and the signs between. */
const [FIRST_LETTER, LETTERS] = [48, 48];
const PER_ROW = 16;

/** Every letter once, in one picture, at the exact size it has on the screen. */
function drawAlphabet(pixelRatio: number) {
  const canvas = document.createElement("canvas");
  const font = `500 ${FONT_SIZE * pixelRatio}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw text");
  context.font = font;
  // Whole pixels, or the letters would be blurred.
  const width = Math.ceil(context.measureText("W").width);
  const height = Math.round(LINE_HEIGHT * pixelRatio);
  canvas.width = PER_ROW * width;
  canvas.height = (LETTERS / PER_ROW) * height;
  // Changing the size of a canvas resets it.
  context.font = font;
  context.fillStyle = "white";
  context.textAlign = "center";
  context.textBaseline = "middle";
  for (let i = 0; i < LETTERS; i++) {
    const [column, row] = [i % PER_ROW, Math.floor(i / PER_ROW)];
    context.fillText(String.fromCharCode(FIRST_LETTER + i), (column + 0.5) * width, (row + 0.55) * height);
  }
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  return { texture, letter: new Vector2(width, height) };
}

const vertexShader = /* glsl */ `
  ${aircraftPose}

  /** In pixels of the screen, not CSS pixels. */
  uniform vec2 screen;
  uniform vec2 letter;
  uniform float gap;
  /** Angle each CSS pixel covers, seen from the Earth's centre, and how much of every label to show. */
  uniform float scale;
  uniform float shown;

  attribute float letterIndex;
  attribute vec4 firstLetters;
  attribute vec4 lastLetters;
  attribute float room;

  varying float opacity;
  varying vec2 inAlphabet;

  void main() {
    vec3 place, ahead;
    findAircraft(place, ahead);
    int i = int(letterIndex);
    float code = i < 4 ? firstLetters[i] : lastLetters[i - 4];
    opacity = opacityAt(place) * shown * bright * (1.0 - following) * smoothstep(1.0, 1.04, room / scale);
    if (opacity == 0.0 || code < ${float(FIRST_LETTER)}) {
      // Nothing to draw. Outside the view, the GPU drops it here.
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec4 aircraft = projectionMatrix * modelViewMatrix * vec4(place * ${float(FLYING_RADIUS)}, 1.0);
    vec2 pixel = floor((aircraft.xy / aircraft.w * 0.5 + 0.5) * screen);
    pixel += vec2(gap + (letterIndex + position.x) * letter.x, floor((position.y - 0.5) * letter.y));
    gl_Position = vec4((pixel / screen * 2.0 - 1.0) * aircraft.w, aircraft.zw);

    float number = code - ${float(FIRST_LETTER)};
    vec2 cell = vec2(mod(number, ${float(PER_ROW)}), floor(number / ${float(PER_ROW)}));
    inAlphabet = (cell + vec2(position.x, 1.0 - position.y)) / vec2(${float(PER_ROW)}, ${float(LETTERS / PER_ROW)});
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D alphabet;
  uniform vec3 ink;
  uniform vec3 paper;
  varying float opacity;
  varying vec2 inAlphabet;

  void main() {
    float drawn = texture2D(alphabet, inAlphabet).a;
    gl_FragColor = vec4(mix(paper, ink, drawn), opacity * mix(0.75, 1.0, drawn));
    #include <colorspace_fragment>
  }`;

/** One rectangle for each letter of the longest callsign. */
function letterShape() {
  const corners: number[] = [];
  const indexes: number[] = [];
  const triangles: number[] = [];
  for (let i = 0; i < CALLSIGN_LENGTH; i++) {
    corners.push(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0);
    indexes.push(i, i, i, i);
    triangles.push(...[0, 1, 2, 0, 2, 3].map((corner) => 4 * i + corner));
  }
  return {
    position: new BufferAttribute(new Float32Array(corners), 3),
    letterIndex: new BufferAttribute(new Float32Array(indexes), 1),
    triangles,
  };
}

/**
 * The callsign beside each aircraft, once the view is close enough. All of them are drawn in one call, and
 * they move like the aircraft, on the GPU.
 */
export function createLabels(pose: ReturnType<typeof createPoseUniforms>) {
  const shape = letterShape();
  const uniforms = {
    ...pose,
    alphabet: { value: null as CanvasTexture | null },
    ink: { value: new Color(COLORS.ink) },
    paper: { value: new Color(COLORS.paper) },
    screen: { value: new Vector2() },
    letter: { value: new Vector2() },
    gap: { value: 0 },
    scale: { value: 1 },
    shown: { value: 0 },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    // The Earth would cut off labels near its edge. Those behind it have no opacity.
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new Mesh<BufferGeometry>(new InstancedBufferGeometry(), material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  // After the aircraft.
  mesh.renderOrder = 1;

  let drawnFor = 0;
  let current:
    | {
        snapshot: Snapshot;
        geometry: BufferGeometry;
        letters: InstancedInterleavedBuffer;
        room: InstancedBufferAttribute;
      }
    | undefined;
  /** Working out which labels fit: still to start, or under way. Until it is done, the last answer counts. */
  let work: "due" | ReturnType<typeof labelRoom> | undefined;

  function fitLabels(now: number) {
    if (!current || !work) return;
    if (work === "due") {
      const { snapshot, letters, geometry } = current;
      const bright = geometry.getAttribute("bright").array;
      work = labelRoom(snapshot, letters.array as Callsigns, now, {
        furthest: SCALES.furthest / EARTH_KM,
        closest: SCALES.closest / EARTH_KM,
        counts: (i) => bright[i] === 1,
      });
    }
    const until = performance.now() + WORK_MS;
    while (performance.now() < until) {
      const step = work.next();
      if (!step.done) continue;
      current.room.set(step.value);
      current.room.needsUpdate = true;
      work = undefined;
      return;
    }
  }

  return {
    mesh,

    /** `aircraft` is what draws the same snapshot's aircraft. Its columns are used again, not copied. */
    show(snapshot: Snapshot, aircraft: BufferGeometry) {
      let callsigns = noCallsigns(snapshot.count);
      let fits = new Float32Array(snapshot.count);
      if (current) {
        // Labels must not vanish until the names of this version arrive.
        const places = placesBefore(current.snapshot, snapshot);
        callsigns = carryOver(current.letters.array as Callsigns, places, CALLSIGN_LENGTH, callsigns);
        fits = carryOver(current.room.array as typeof fits, places, 1, fits);
      }
      const geometry = new InstancedBufferGeometry();
      geometry.instanceCount = snapshot.count;
      for (const [name, attribute] of Object.entries(aircraft.attributes))
        geometry.setAttribute(name, attribute);
      geometry.setAttribute("position", shape.position);
      geometry.setAttribute("letterIndex", shape.letterIndex);
      geometry.setIndex(shape.triangles);
      const letters = new InstancedInterleavedBuffer(callsigns, CALLSIGN_LENGTH);
      geometry.setAttribute("firstLetters", new InterleavedBufferAttribute(letters, 4, 0));
      geometry.setAttribute("lastLetters", new InterleavedBufferAttribute(letters, 4, 4));
      const room = new InstancedBufferAttribute(fits, 1);
      geometry.setAttribute("room", room);
      mesh.geometry.dispose();
      mesh.geometry = geometry;
      current = { snapshot, geometry, letters, room };
      work = "due";
    },

    /** The same aircraft, whose names have arrived. A new geometry would take the aircraft's columns with it. */
    rename(callsigns: Callsigns) {
      if (!current) return;
      current.letters.set(callsigns, 0);
      current.letters.needsUpdate = true;
      work = "due";
    },

    /** After a change in which aircraft are bright. Faded ones get no label, so there is room for others. */
    refit() {
      work = "due";
    },

    /** Returns true while there is more to do. `scale` is in kilometres per CSS pixel, `icon` is the size of an aircraft in them, `now` in Unix seconds. */
    update(scale: number, icon: number, view: { width: number; height: number; dpr: number }, now: number) {
      mesh.visible = scale < SCALES.furthest && current !== undefined;
      if (!mesh.visible) return false;
      if (drawnFor !== view.dpr) {
        uniforms.alphabet.value?.dispose();
        const { texture, letter } = drawAlphabet(view.dpr);
        uniforms.alphabet.value = texture;
        uniforms.letter.value = letter;
        drawnFor = view.dpr;
      }
      fitLabels(now);
      uniforms.screen.value.set(view.width * view.dpr, view.height * view.dpr);
      uniforms.gap.value = Math.round((icon / 2 + GAP) * view.dpr);
      uniforms.scale.value = scale / EARTH_KM;
      uniforms.shown.value = Math.min(1, (SCALES.furthest - scale) / (SCALES.furthest - SCALES.full));
      return work !== undefined;
    },

    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      uniforms.alphabet.value?.dispose();
    },
  };
}
