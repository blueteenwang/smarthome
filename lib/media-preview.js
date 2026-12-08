/** Bounded MJPEG parsing and latest-frame fanout. No IO or timers on import. */
function createMediaPreview({
  boundary = "novahubframe",
  now = Date.now,
  maxFrameBytes = 2 * 1024 * 1024,
} = {}) {
  const clients = new Set(),
    waiting = new WeakSet();
  let buffer = Buffer.alloc(0),
    latest = null,
    frameAt = null,
    frames = 0,
    dropped = 0,
    rejected = 0,
    times = [];
  const packet = (jpeg) =>
    Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`,
      ),
      jpeg,
      Buffer.from("\r\n"),
    ]);
  function write(client, data) {
    if (client.destroyed || client.writableEnded) {
      clients.delete(client);
      return;
    }
    if (waiting.has(client) || client.writableNeedDrain) {
      dropped++;
      return;
    }
    try {
      if (!client.write(data)) {
        waiting.add(client);
        client.once("drain", () => waiting.delete(client));
      }
    } catch {
      clients.delete(client);
    }
  }
  function publish(jpeg) {
    latest = Buffer.from(jpeg);
    frameAt = now();
    frames++;
    times.push(frameAt);
    if (times.length > 60) times.shift();
    const data = packet(latest);
    for (const client of clients) write(client, data);
  }
  function push(chunk) {
    if (chunk.length > maxFrameBytes * 2) {
      buffer = Buffer.alloc(0);
      rejected++;
      return [];
    }
    buffer = Buffer.concat([buffer, chunk]);
    const output = [];
    while (buffer.length) {
      const start = buffer.indexOf(Buffer.from([0xff, 0xd8]));
      if (start < 0) {
        buffer = buffer.at(-1) === 0xff ? buffer.subarray(-1) : Buffer.alloc(0);
        break;
      }
      const end = buffer.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
      if (end < 0) {
        buffer = buffer.subarray(start);
        if (buffer.length > maxFrameBytes) {
          buffer = Buffer.alloc(0);
          rejected++;
        }
        break;
      }
      const frame = buffer.subarray(start, end + 2);
      buffer = buffer.subarray(end + 2);
      if (frame.length > maxFrameBytes) {
        rejected++;
        continue;
      }
      publish(frame);
      output.push(frame);
    }
    return output;
  }
  return {
    clients,
    push,
    add(client) {
      clients.add(client);
      if (latest && now() - frameAt < 2500) write(client, packet(latest));
    },
    remove(client) {
      clients.delete(client);
      waiting.delete(client);
    },
    reset() {
      buffer = Buffer.alloc(0);
      latest = null;
      frameAt = null;
      frames = 0;
      times = [];
    },
    snapshot() {
      return latest ? { jpeg: latest, at: frameAt } : null;
    },
    stats() {
      const age = frameAt !== null ? now() - frameAt : null;
      const recent = times.filter((t) => now() - t <= 3000);
      const span = recent.length > 1 ? recent.at(-1) - recent[0] : 0;
      return {
        completeFrames: frames,
        frameAgeMs: age,
        observedFps:
          age !== null && age < 3000 && span > 0
            ? Math.round(((recent.length - 1) * 10000) / span) / 10
            : 0,
        droppedPreviewFrames: dropped,
        rejectedFrames: rejected,
        bufferedBytes: buffer.length,
      };
    },
  };
}
module.exports = { createMediaPreview };
