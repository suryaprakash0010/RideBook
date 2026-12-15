import { parentPort } from 'worker_threads';

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Evaluates a GPS ping for fake-GPS speed anomalies (>180 km/h jump)
 * and applies exponential road-snapping jitter smoothing.
 */
function analyzeGpsPing({ prev, current }) {
  if (!prev || typeof prev.lat !== 'number' || typeof prev.ts !== 'number') {
    return {
      isAnomaly: false,
      speedKmh: 0,
      distanceKm: 0,
      snappedLat: current.lat,
      snappedLng: current.lng,
      reason: null,
    };
  }

  const dtHours = Math.max((current.timestamp - prev.ts) / 3600000, 1 / 3600);
  const distanceKm = haversineKm(prev.lat, prev.lng, current.lat, current.lng);
  const speedKmh = Number((distanceKm / dtHours).toFixed(2));
  const isAnomaly = Boolean(current.simulateSpoof) || (!current.isSimulator && speedKmh > 180);

  // Road-snapping smoothing heuristic (dampen micro-GPS drift < 8 meters)
  const alpha = current.isSimulator ? 1 : distanceKm < 0.008 ? 0.35 : 0.85;
  const snappedLat = Number((prev.lat + alpha * (current.lat - prev.lat)).toFixed(6));
  const snappedLng = Number((prev.lng + alpha * (current.lng - prev.lng)).toFixed(6));

  return {
    isAnomaly,
    speedKmh,
    distanceKm: Number(distanceKm.toFixed(4)),
    snappedLat,
    snappedLng,
    reason: isAnomaly
      ? `Impossible GPS velocity detected (${speedKmh} km/h over ${(distanceKm * 1000).toFixed(0)}m)`
      : null,
  };
}

/**
 * Computes H3 surge multiplier from demand vs supply ratio using smooth logistic scaling.
 */
function computeSurge({ demand, supply }) {
  const effectiveSupply = Math.max(1, Number(supply || 0));
  const ratio = Number(demand || 0) / effectiveSupply;
  if (ratio <= 0.8) return { multiplier: 1.0, tier: 'NORMAL' };
  const raw = 1 + Math.min(2.0, (ratio - 0.8) * 0.65);
  const multiplier = Number(Math.min(3.0, Math.round(raw * 20) / 20).toFixed(2));
  const tier = multiplier >= 2.0 ? 'HIGH' : multiplier >= 1.3 ? 'ELEVATED' : 'NORMAL';
  return { multiplier, tier };
}

parentPort.on('message', ({ taskId, type, payload }) => {
  try {
    let result;
    if (type === 'ANALYZE_GPS') {
      result = analyzeGpsPing(payload);
    } else if (type === 'COMPUTE_SURGE') {
      result = computeSurge(payload);
    } else {
      throw new Error(`Unknown worker task type: ${type}`);
    }
    parentPort.postMessage({ taskId, ok: true, result });
  } catch (err) {
    parentPort.postMessage({ taskId, ok: false, error: err.message });
  }
});
