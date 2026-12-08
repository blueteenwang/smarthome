function createEnvironment({ HomeState, haRequest }) {
  // ============ Environment snapshot (temp / humidity / illuminance / occupancy) ============
  // Computes a normalized env metrics object from HA states + maintains a rolling history
  // for sparkline visualization on the dashboard hero bar.
  const envHistory = []; // [{ ts, temp, humidity, illum, occupancy, climateRunning }]
  const ENV_HISTORY_MAX = 60; // 60 samples × 30s = 30 minutes of history
  let lastEnvSnapshot = null;

  async function computeEnvSnapshot() {
    try {
      const states = await haRequest("GET", "/api/states");
      if (!Array.isArray(states)) return null;
      HomeState.ingestHaStates(states, Date.now());

      // --- Temperature: prefer climate.current_temperature (one per room) ---
      const roomTemps = []; // { room, temp }
      const climateRunning = []; // entity_ids that are not 'off'
      for (const s of states) {
        if (!s.entity_id || !s.entity_id.startsWith("climate.")) continue;
        const a = s.attributes || {};
        const t = a.current_temperature;
        if (typeof t === "number" && !isNaN(t)) {
          roomTemps.push({ room: a.friendly_name || s.entity_id, temp: t });
        }
        if (s.state && s.state !== "off" && s.state !== "unavailable") {
          climateRunning.push({
            entity_id: s.entity_id,
            name: a.friendly_name,
            mode: s.state,
          });
        }
      }
      const tempAvg = roomTemps.length
        ? roomTemps.reduce((a, b) => a + b.temp, 0) / roomTemps.length
        : null;
      const tempMin = roomTemps.length
        ? Math.min(...roomTemps.map((r) => r.temp))
        : null;
      const tempMax = roomTemps.length
        ? Math.max(...roomTemps.map((r) => r.temp))
        : null;

      // --- Humidity: avg of all device_class=humidity sensors ---
      const humidities = [];
      for (const s of states) {
        const a = s.attributes || {};
        if (a.device_class !== "humidity") continue;
        if (s.state === "unknown" || s.state === "unavailable") continue;
        const v = parseFloat(s.state);
        if (!isNaN(v)) humidities.push(v);
      }
      const humAvg = humidities.length
        ? humidities.reduce((a, b) => a + b, 0) / humidities.length
        : null;

      // --- Illuminance: max + per-room from human-presence/illumination sensors ---
      const illumPoints = []; // { name, lx }
      for (const s of states) {
        const a = s.attributes || {};
        if (a.device_class !== "illuminance") continue;
        if (s.state === "unknown" || s.state === "unavailable") continue;
        const v = parseFloat(s.state);
        if (!isNaN(v))
          illumPoints.push({ name: a.friendly_name || s.entity_id, lx: v });
      }
      const illumMax = illumPoints.length
        ? Math.max(...illumPoints.map((p) => p.lx))
        : null;
      const illumAvg = illumPoints.length
        ? illumPoints.reduce((a, b) => a + b.lx, 0) / illumPoints.length
        : null;

      // Occupancy has one owner; raw ON sensor counts are not room counts.
      let spaces = Object.values(HomeState.snapshot().spaces || {});
      if (spaces.some(space => space.id !== 'home')) spaces = spaces.filter(space => space.id !== 'home');
      const occupancy = {active: 0, total: spaces.length, held: 0, pending: 0, unknown: 0};
      const observedAt = Date.now();
      for (const space of spaces) {
        const value = space.occupancy;
        const fresh = Number.isFinite(value?.updatedAt) && value.updatedAt <= observedAt &&
          observedAt - value.updatedAt <= 60000 && (!value.expiresAt || value.expiresAt > observedAt);
        if (!fresh || value?.decision?.status === 'conflict') occupancy.unknown++;
        else if (value.phase === 'absence-pending') occupancy.pending++;
        else if (value.value === 'occupied' && value.phase === 'motion-held') occupancy.held++;
        else if (value.value === 'occupied' && value.confidence >= 0.7) occupancy.active++;
        else if (value.value !== 'vacant') occupancy.unknown++;
      }

      // --- Online / total devices (rough count) ---
      let totalDevs = 0,
        onlineDevs = 0;
      for (const s of states) {
        const dom = s.entity_id.split(".")[0];
        if (
          [
            "light",
            "switch",
            "climate",
            "cover",
            "fan",
            "vacuum",
            "media_player",
          ].includes(dom)
        ) {
          totalDevs++;
          if (s.state && !["unavailable", "unknown", "off"].includes(s.state))
            onlineDevs++;
        }
      }

      return {
        ts: Date.now(),
        temp: {
          avg: tempAvg !== null ? Math.round(tempAvg * 10) / 10 : null,
          min: tempMin,
          max: tempMax,
          rooms: roomTemps,
        },
        humidity: {
          avg: humAvg !== null ? Math.round(humAvg) : null,
          samples: humidities.length,
        },
        illuminance: {
          max: illumMax !== null ? Math.round(illumMax) : null,
          avg: illumAvg !== null ? Math.round(illumAvg) : null,
          points: illumPoints,
        },
        occupancy,
        climate: {
          runningCount: climateRunning.length,
          running: climateRunning,
        },
        devices: {
          online: onlineDevs,
          total: totalDevs,
        },
      };
    } catch (e) {
      console.error("[Env] computeEnvSnapshot failed:", e.message);
      return null;
    }
  }

  async function sampleEnvHistory() {
    const snap = await computeEnvSnapshot();
    if (!snap) return;
    lastEnvSnapshot = snap;
    envHistory.push({
      ts: snap.ts,
      temp: snap.temp.avg,
      humidity: snap.humidity.avg,
      illum: snap.illuminance.max,
      occupancy: snap.occupancy.active,
      climateRunning: snap.climate.runningCount,
    });
    while (envHistory.length > ENV_HISTORY_MAX) envHistory.shift();
  }

  return {
    sampleEnvHistory,
    computeEnvSnapshot,
    envHistory,
    get lastEnvSnapshot() {
      return lastEnvSnapshot;
    },
  };
}
module.exports = { createEnvironment };
