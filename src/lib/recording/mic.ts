/** The microphone or audio interface. Asked for only when a member presses Record or Calibrate. */
const INPUT_KEY = "basscally:recording-input";
const INPUT_NAME_KEY = "basscally:recording-input-name";
const OFFSET_KEY = "basscally:recording-offset:";

export type AudioInput = { id: string; label: string };

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // Private browsing may refuse storage; recording still works.
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered this time.
  }
}

export const savedInput = () => stored(INPUT_KEY) ?? "";
/** Some browsers hide the names until the microphone is used again, so the name is kept too. */
export const savedInputName = () => stored(INPUT_NAME_KEY);
/** Only for an input the member picked, so unplugging it for a day does not forget it. */
export function saveInput(input: AudioInput) {
  store(INPUT_KEY, input.id);
  store(INPUT_NAME_KEY, input.label);
}

/** Each input has its own delay, so each keeps its own setting on this device. */
export function savedOffsetMs(input: string): number | null {
  const value = stored(OFFSET_KEY + input);
  return value === null || !Number.isFinite(Number(value)) ? null : Number(value);
}
export const saveOffsetMs = (input: string, ms: number) => store(OFFSET_KEY + input, String(ms));

/** iPhones do not allow a microphone while the page is set to playback only. */
function setAudioSession(type: "playback" | "play-and-record") {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = type;
}

export async function openMic(input: string): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") throw new DOMException("", "NotSupportedError");
  setAudioSession("play-and-record");
  try {
    const ask = (deviceId?: string) => navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) },
    });
    if (!input) return await ask();
    // Browsers may ignore a mere preference. A picked input that is unplugged gives way to the default.
    return await ask(input).catch((error: Error) => {
      if (error.name === "OverconstrainedError" || error.name === "NotFoundError") return ask();
      throw error;
    });
  } catch (error) {
    setAudioSession("playback");
    throw error;
  }
}

/** Lets go of the microphone, so its light goes off and phones return to normal volume. */
export function closeMic(stream: MediaStream | null) {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
  setAudioSession("playback");
}

/** Browsers only give names once the microphone has been allowed. */
export async function listInputs(): Promise<AudioInput[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === "audioinput" && device.deviceId).map((device, i) => ({ id: device.deviceId, label: device.label || `Input ${i + 1}` }));
}

export function micProblem(error: unknown): string {
  switch (error instanceof Error ? error.name : "") {
    case "NotAllowedError":
    case "SecurityError":
      return "The microphone is blocked. Allow it for this site in your browser settings, then press Record again.";
    case "NotFoundError":
      return "No microphone or audio interface was found. Connect one, then press Record again.";
    case "NotReadableError":
      return "Another app is using this input. Close it, then press Record again.";
    case "NotSupportedError":
      return "This browser cannot record from this input. Try another input, or an up-to-date Chrome or Safari.";
    default:
      return "The recording could not start. Press Record to try again.";
  }
}
