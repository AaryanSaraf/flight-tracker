import { LATITUDE_STEPS, LONGITUDE_STEPS } from "@flight-tracker/contracts";
import { MAX_PREDICTED_SECONDS, RADIANS_PER_SPEED_STEP } from "@/lib/motion";
import { EARTH_RADIUS } from "./earth";

/** High enough that no wing touches the land dots. Real cruising height would be 0.17 above the ocean. */
export const FLYING_RADIUS = EARTH_RADIUS * 1.004;

/** How much is left of aircraft that don't match the search, and of all but the one that is followed. */
const FADED = { search: 0.13, following: 0.16 };

export const float = (value: number) => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/** Set once per frame, and shared by everything that moves with the aircraft. */
export const createPoseUniforms = () => ({
  /** Since the snapshot was taken. */
  seconds: { value: 0 },
  /** Share of the corrections still applied. */
  glide: { value: 0 },
  /** From 0 to 1 while one aircraft is followed, and the others step back. */
  following: { value: 0 },
});

/**
 * Where an aircraft is now, for the vertex shaders of the aircraft and of their labels. The GPU reads the
 * snapshot's columns as they arrived, and does the same sums as `predict` in lib/motion.ts.
 */
export const aircraftPose = /* glsl */ `
  #include <common>

  uniform float seconds;
  uniform float glide;
  uniform float following;

  attribute vec3 latitude;
  attribute vec3 longitude;
  attribute float heading;
  attribute float groundSpeed;
  attribute float positionAge;
  /** 0 for those that don't match the search, or else 1. */
  attribute float bright;
  attribute vec4 correction;

  float whole(vec3 bytes) {
    return dot(bytes, vec3(1.0, 256.0, 65536.0));
  }

  float ageNow() {
    return seconds + positionAge;
  }

  /** The place on a sphere of radius 1, and the direction of flight. */
  void findAircraft(out vec3 place, out vec3 ahead) {
    float lat = (whole(latitude) / ${float(LATITUDE_STEPS)} - 0.5) * PI;
    float lng = (whole(longitude) / ${float(LONGITUDE_STEPS)} - 0.5) * 2.0 * PI;
    float toward = heading / 128.0 * PI;
    float travelled =
      groundSpeed * ${RADIANS_PER_SPEED_STEP} * clamp(ageNow(), 0.0, ${float(MAX_PREDICTED_SECONDS)});

    vec3 up = vec3(cos(lat) * sin(lng), sin(lat), cos(lat) * cos(lng));
    vec3 north = vec3(-sin(lat) * sin(lng), cos(lat), -sin(lat) * cos(lng));
    vec3 east = vec3(cos(lng), 0.0, -sin(lng));
    vec3 forward = north * cos(toward) + east * sin(toward);

    place = normalize(up * cos(travelled) + forward * sin(travelled) + correction.xyz * glide);
    ahead = forward * cos(travelled) - up * sin(travelled);
    ahead = ahead * cos(correction.w * glide) + cross(ahead, place) * sin(correction.w * glide);
  }

  float opacityAt(vec3 place) {
    // A point on a sphere is in sight when it faces the camera by more than radius / distance. Aircraft fade
    // in from there. Those further round are hidden by the Earth, or have faded to nothing at its edge.
    float distance = length(cameraPosition);
    float horizon = ${float(EARTH_RADIUS)} / distance;
    float opacity = smoothstep(horizon, horizon + 0.08, dot(place, cameraPosition) / distance);
    // Old news fades, until it is as faint as it gets when the prediction stops.
    opacity *= mix(1.0, 0.3, smoothstep(240.0, ${float(MAX_PREDICTED_SECONDS)}, ageNow()));
    return opacity * min(bright > 0.5 ? 1.0 : ${float(FADED.search)}, mix(1.0, ${float(FADED.following)}, following));
  }
`;
