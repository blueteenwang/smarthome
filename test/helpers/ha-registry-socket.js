// Synthetic HA protocol adapter for complete-application tests, never a device gateway.
const { createHash } = require('node:crypto');
function attachHaRegistrySocket(server, readDirectory) {
  const sockets = new Set(), subscriptions = new Map();
  function encode(value) {
    const bytes = Buffer.from(JSON.stringify(value)), prefix = Buffer.alloc(bytes.length < 126 ? 2 : 4);
    prefix[0] = 0x81;
    if (bytes.length < 126) prefix[1] = bytes.length;
    else { prefix[1] = 126; prefix.writeUInt16BE(bytes.length, 2); }
    return Buffer.concat([prefix, bytes]);
  }
  server.on('upgrade', (req, socket) => {
    if (req.url !== '/api/websocket') return socket.destroy();
    sockets.add(socket); subscriptions.set(socket, new Map());
    socket.on('close', () => { sockets.delete(socket); subscriptions.delete(socket); }); socket.on('error', () => {});
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.write(encode({ type: 'auth_required' }));
    let buffered = Buffer.alloc(0);
    socket.on('data', chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      while (buffered.length >= 2) {
        let size = buffered[1] & 127, offset = 2;
        if (size === 127) return socket.destroy();
        if (size === 126) { if (buffered.length < 4) return; size = buffered.readUInt16BE(2); offset = 4; }
        const masked = Boolean(buffered[1] & 128), maskLength = masked ? 4 : 0;
        if (buffered.length < offset + maskLength + size) return;
        const opcode = buffered[0] & 15, mask = buffered.subarray(offset, offset + maskLength);
        const bytes = Buffer.from(buffered.subarray(offset + maskLength, offset + maskLength + size));
        buffered = buffered.subarray(offset + maskLength + size);
        if (opcode === 8) return socket.end();
        if (opcode !== 1) continue;
        if (masked) for (let i = 0; i < bytes.length; i++) bytes[i] ^= mask[i % 4];
        let input; try { input = JSON.parse(bytes); } catch { continue; }
        if (input.type === 'auth') { socket.write(encode({ type: 'auth_ok' })); continue; }
        if (input.type === 'ping') { socket.write(encode({type: 'pong', id: input.id})); continue; }
        if (input.type === 'subscribe_events') subscriptions.get(socket).set(input.id, input.event_type);
        if (input.type === 'unsubscribe_events') subscriptions.get(socket).delete(input.subscription);
        const directory = readDirectory();
        const key = { 'config/area_registry/list': 'areas', 'config/device_registry/list': 'devices', 'config/entity_registry/list': 'entities' }[input.type];
        socket.write(encode({ id: input.id, type: 'result', success: true, result: key ? directory[key] : null }));
      }
    });
  });
  return {
    emitStateChange(data, {timeFired=new Date().toISOString(), context={}} = {}) {
      for (const socket of sockets) for (const [id, type] of subscriptions.get(socket) || [])
        if (type === 'state_changed') socket.write(encode({id,type:'event',event:{event_type:type,time_fired:timeFired,context,data}}));
    },
    emitRegistryChange(kind = 'entity') {
      for (const socket of sockets) for (const [id, type] of subscriptions.get(socket) || [])
        if (type === kind + '_registry_updated') socket.write(encode({ id, type: 'event', event: { event_type: type, data: { action: 'update' } } }));
    },
    close() { for (const socket of sockets) socket.destroy(); sockets.clear(); subscriptions.clear(); },
  };
}
module.exports = { attachHaRegistrySocket };
