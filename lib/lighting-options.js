const { supportsBrightness, isPrimaryLight } = require("./lighting-context");
function lightingOptions(snapshot, resolveSpace) {
  return Object.values(snapshot.spaces || {})
    .map((space) => ({
      id: space.id,
      name: space.name || space.id,
      lights: Object.values(snapshot.devices || {})
        .filter(
          (device) =>
            isPrimaryLight(device) && resolveSpace(device) === space.id,
        )
        .map((device) => ({
          id: device.entityId,
          name: device.name || device.entityId,
          available: device.available !== false,
          dimmable: supportsBrightness(device),
        }))
        .sort((a, b) => Number(b.available) - Number(a.available) || Number(b.dimmable) - Number(a.dimmable)),
      hasOccupancy: Boolean(space.occupancy),
      hasIlluminance: Boolean(space.environment?.illuminance),
    }))
    .filter((space) => space.lights.length)
    .sort((a, b) => Number(b.lights.some(l => l.available && l.dimmable)) - Number(a.lights.some(l => l.available && l.dimmable)));
}
module.exports = { lightingOptions };
