/* Hands over the raw microphone (first input) and what the player is sending out (second input), sample for sample. */
const SIZE = 8192;
class TakeRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.live = true;
    this.begin();
    this.port.onmessage = () => { this.send(true); this.live = false; };
  }
  begin() { this.mic = new Float32Array(SIZE); this.sent = new Float32Array(SIZE); this.used = 0; this.frame = -1; }
  send(last) {
    this.port.postMessage({ frame: this.frame, mic: this.mic.slice(0, this.used), sent: this.sent.slice(0, this.used), last });
    this.begin();
  }
  process(inputs) {
    if (!this.live) return false;
    if (this.frame < 0) this.frame = currentFrame;
    const mic = inputs[0][0];
    const sent = inputs[1][0];
    if (mic) this.mic.set(mic, this.used);
    if (sent) this.sent.set(sent, this.used);
    this.used += 128;
    if (this.used === SIZE) this.send(false);
    return true;
  }
}
registerProcessor("basscally-take-recorder", TakeRecorder);
