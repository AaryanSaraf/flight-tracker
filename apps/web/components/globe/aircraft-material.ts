import { LATITUDE_STEPS, LONGITUDE_STEPS } from "@flight-tracker/contracts";
import { Color, DoubleSide, ShaderMaterial } from "three";
import { MAX_PREDICTED_SECONDS, RADIANS_PER_SPEED_STEP } from "@/lib/motion";
import { EARTH_RADIUS } from "./earth";

const COLOR = "#e3a688";
/** High enough that no wing touches the land dots. Real cruising height would be 0.17 above the ocean. */
const FLYING_RADIUS = EARTH_RADIUS * 1.004;

const float = (value: number) => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/**
 * Draws every aircraft in one call. The GPU reads the snapshot's columns as they arrived and works out where
 * each aircraft is now, with the same sums as `predict` in lib/motion.ts.
 */
const vertexShader = /* glsl */ `
  // Seconds since the snapshot was taken, share of the corrections still applied, and icon size in the scene.
  uniform float seconds;
  uniform float glide;
  uniform float size;

  attribute vec3 latitude;
  attribute vec3 longitude;
  attribute float heading;
  attribute float groundSpeed;
  attribute float positionAge;
  attribute float flags;
  attribute vec4 correction;

  varying float opacity;

  float whole(vec3 bytes) {
    return dot(bytes, vec3(1.0, 256.0, 65536.0));
  }

  void main() {
    float lat = (whole(latitude) / ${float(LATITUDE_STEPS)} - 0.5) * PI;
    float lng = (whole(longitude) / ${float(LONGITUDE_STEPS)} - 0.5) * 2.0 * PI;
    float toward = heading / 128.0 * PI;
    float age = seconds + positionAge;
    float travelled = groundSpeed * ${RADIANS_PER_SPEED_STEP} * clamp(age, 0.0, ${float(MAX_PREDICTED_SECONDS)});

    vec3 up = vec3(cos(lat) * sin(lng), sin(lat), cos(lat) * cos(lng));
    vec3 north = vec3(-sin(lat) * sin(lng), cos(lat), -sin(lat) * cos(lng));
    vec3 east = vec3(cos(lng), 0.0, -sin(lng));
    vec3 forward = north * cos(toward) + east * sin(toward);

    vec3 place = normalize(up * cos(travelled) + forward * sin(travelled) + correction.xyz * glide);

    vec3 ahead = forward * cos(travelled) - up * sin(travelled);
    ahead = ahead * cos(correction.w * glide) + cross(ahead, place) * sin(correction.w * glide);
    vec3 right = cross(ahead, place);

    // A point on a sphere is in sight when it faces the camera by more than radius / distance. Aircraft fade
    // in from there. Those further round are hidden by the Earth, or have faded to nothing at its edge.
    float distance = length(cameraPosition);
    float horizon = ${float(EARTH_RADIUS)} / distance;
    opacity = smoothstep(horizon, horizon + 0.08, dot(place, cameraPosition) / distance);
    // Old news fades, until it is as faint as it gets when the prediction stops.
    opacity *= mix(1.0, 0.3, smoothstep(240.0, ${float(MAX_PREDICTED_SECONDS)}, age));
    bool onGround = mod(flags, 2.0) > 0.5;
    opacity *= onGround ? 0.45 : 1.0;

    vec3 corner = place * ${float(FLYING_RADIUS)} + (right * position.x + ahead * position.y) * size;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(corner, 1.0);
  }`;

const fragmentShader = /* glsl */ `
  uniform vec3 color;
  varying float opacity;

  void main() {
    gl_FragColor = vec4(color, opacity);
    #include <colorspace_fragment>
  }`;

export function createAircraftMaterial() {
  const uniforms = {
    color: { value: new Color(COLOR) },
    seconds: { value: 0 },
    glide: { value: 0 },
    size: { value: 1 },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: `#include <common>\n${vertexShader}`,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  return { material, uniforms };
}
