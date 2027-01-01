import { Color, DoubleSide, ShaderMaterial } from "three";
import { aircraftPose, type createPoseUniforms, FLYING_RADIUS, float } from "./aircraft-pose";

const COLOR = "#e3a688";

/** Draws every aircraft in one call. */
const vertexShader = /* glsl */ `
  ${aircraftPose}

  /** Of the icon, in the scene. */
  uniform float size;
  varying float opacity;

  void main() {
    vec3 place, ahead;
    findAircraft(place, ahead);
    vec3 right = cross(ahead, place);
    opacity = opacityAt(place);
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

export function createAircraftMaterial(pose: ReturnType<typeof createPoseUniforms>) {
  const uniforms = {
    ...pose,
    color: { value: new Color(COLOR) },
    size: { value: 1 },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  return { material, uniforms };
}
