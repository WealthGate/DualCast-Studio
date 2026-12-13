// The helper pipe may split a packet at any byte, including mid-sample.
// Copy each byte once into the final IPC payload, even on wide interfaces.
export function asioFrames(samples: number, accept: (packet: Float32Array) => void) {
  let packet = new Float32Array(samples);
  let bytes = new Uint8Array(packet.buffer);
  let position = 0;
  return (chunk: Buffer) => {
    let offset = 0;
    while (offset < chunk.length) {
      const count = Math.min(bytes.length - position, chunk.length - offset);
      bytes.set(chunk.subarray(offset, offset + count), position);
      offset += count;
      position += count;
      if (position === bytes.length) {
        accept(packet);
        packet = new Float32Array(samples);
        bytes = new Uint8Array(packet.buffer);
        position = 0;
      }
    }
  };
}
