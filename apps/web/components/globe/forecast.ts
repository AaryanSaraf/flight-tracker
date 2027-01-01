import { useState } from "react";
import { PerspectiveCamera } from "three";
import { createForecast } from "@/lib/view";
import { CLOSEST, FURTHEST } from "./earth";

/** Visitors who asked their browser to save data get only what is on the screen. */
const savesData = () =>
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/**
 * Returns a function that gives the camera as it will probably be in a moment, for loading what it will see.
 * Call it in every frame. It is the same camera every time.
 */
export function useForecast(): (camera: PerspectiveCamera) => PerspectiveCamera {
  const [look] = useState(() => {
    if (savesData()) return (camera: PerspectiveCamera) => camera;
    const forecast = createForecast({ closest: CLOSEST, furthest: FURTHEST });
    const ahead = new PerspectiveCamera();
    return (camera: PerspectiveCamera) => {
      ahead.copy(camera, false);
      ahead.position.copy(forecast(camera.position, performance.now()));
      ahead.lookAt(0, 0, 0);
      return ahead;
    };
  });
  return look;
}
