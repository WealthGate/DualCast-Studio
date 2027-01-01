/* One continuous mono stream per routed input. The ASIO clock and the Web
   Audio clock are independent, so consume at a slowly corrected ratio. */
class AsioInputProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.rate = options.processorOptions.rate;
    this.target = this.rate * options.processorOptions.bufferMs / 1000;
    this.ring = new Float32Array(Math.ceil(this.rate * 0.6));
    this.read = 0;
    this.write = 0;
    this.playing = false;
    this.last = 0;
    this.gain = 0;
    this.correction = 0;
    this.port.onmessage = ({ data }) => {
      if (data === "stop") { this.stopped = true; return; }
      if (typeof data === "number") { this.target = this.rate * data / 1000; return; }
      for (let i = 0; i < data.length; i++) this.ring[this.write++ % this.ring.length] = data[i];
      if (this.write - this.read >= this.ring.length) {
        this.read = this.write - this.target;
        this.playing = false;
      }
    };
  }
  process(_inputs, outputs) {
    if (this.stopped) return false;
    const mono = outputs[0][0];
    const queued = this.write - this.read;
    if (!this.playing && queued >= this.target) { this.playing = true; this.gain = 0; }
    const drift = Math.max(-0.005, Math.min(0.005, (queued - this.target) / this.rate * 0.03));
    this.correction += (drift - this.correction) * 0.002;
    const step = this.rate / sampleRate * (1 + this.correction);
    for (let i = 0; i < mono.length; i++) {
      const index = Math.floor(this.read);
      if (this.playing && index + 1 < this.write) {
        const first = this.ring[index % this.ring.length];
        const second = this.ring[(index + 1) % this.ring.length];
        this.gain = Math.min(1, this.gain + 1 / 96);
        this.last = first + (second - first) * (this.read - index);
        mono[i] = this.last * this.gain;
        this.read += step;
      } else {
        this.playing = false;
        this.last *= 0.94;
        mono[i] = this.last * this.gain;
      }
    }
    return true;
  }
}
registerProcessor("openchurch-asio-input", AsioInputProcessor);
