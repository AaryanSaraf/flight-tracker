/** Every callsign is stored at this length, filled up with spaces. */
export const CALLSIGN_LENGTH = 8;

const SPACE = 32;

/**
 * 8 bytes of ASCII for each aircraft, in the same order as the snapshot of the same version. Nothing but
 * spaces means that the aircraft sent none. Kept this plain so that the GPU can read it as it is.
 */
export function encodeCallsigns(callsigns: readonly string[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(CALLSIGN_LENGTH * callsigns.length).fill(SPACE);
  callsigns.forEach((callsign, i) => {
    for (let letter = 0; letter < Math.min(CALLSIGN_LENGTH, callsign.length); letter++) {
      const code = callsign.charCodeAt(letter);
      // Aircraft send only letters, digits and spaces. Anything else is a receiver's mistake.
      const sendable = (code >= 48 && code <= 57) || (code >= 65 && code <= 90);
      if (sendable) bytes[CALLSIGN_LENGTH * i + letter] = code;
    }
  });
  return bytes;
}

/** Throws unless there is exactly one for each of the `count` aircraft. */
export function readCallsigns(buffer: ArrayBuffer, count: number): Uint8Array<ArrayBuffer> {
  if (buffer.byteLength !== CALLSIGN_LENGTH * count)
    throw new Error(`The callsigns of ${count} aircraft can't be ${buffer.byteLength} bytes long`);
  return new Uint8Array(buffer);
}
