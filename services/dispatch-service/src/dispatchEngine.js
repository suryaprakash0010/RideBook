import {
  config,
  REDIS_KEYS,
  acquireDistributedLock,
  releaseDistributedLock,
  getH3Cell,
  getNeighborCells,
  getOsrmRoute,
  RMQ,
  publishPersistent,
  NotFoundError,
} from '@ridebook/shared';

export class DispatchEngine {
  constructor({ redis, rmqChannel, logger, metrics }) {
    this.redis = redis;
    this.rmqChannel = rmqChannel;
    this.logger = logger;
    this.metrics = metrics;
    // In-memory active offers registry: orderId -> { driverId, lockToken, pickup, dropoff, fareAmount, excludedDrivers: Set }
    this.activeOffers = new Map();
  }

  /**
   * 2-Stage Spatial Matching:
   * Stage 1: H3 gridDisk(k=1) + Redis GEOSEARCH top 15 live drivers (with heartbeat check)
   * Stage 2: OSRM road ETA ranking (with automatic Haversine fallback)
   */
  async findRankedCandidates(pickupLat, pickupLng, excludedSet = new Set()) {
    const pickupCell = getH3Cell(pickupLat, pickupLng);
    const neighborCells = new Set(getNeighborCells(pickupCell, 1));

    // Stage 1: Redis GEOSEARCH top 15 within 10km
    const geoCandidates = await this.redis.geosearch(
      REDIS_KEYS.DRIVERS_GEO,
      'FROMLONLAT',
      pickupLng,
      pickupLat,
      'BYRADIUS',
      10,
      'km',
      'WITHDIST',
      'WITHCOORD',
      'ASC',
      'COUNT',
      15
    );

    const stage1 = [];
    for (const [driverId, straightKm, [dLng, dLat]] of geoCandidates) {
      if (excludedSet.has(driverId)) continue;
      const alive = await this.redis.exists(REDIS_KEYS.driverHeartbeat(driverId));
      if (!alive) continue;
      const meta = await this.redis.hgetall(REDIS_KEYS.driverMeta(driverId));
      if (meta.activeOrderId) continue; // Driver already on a trip

      const driverCell = meta.h3Cell || getH3Cell(dLat, dLng);
      stage1.push({
        driverId,
        lat: Number(dLat),
        lng: Number(dLng),
        straightKm: Number(straightKm),
        h3Cell: driverCell,
        inH3Disk: neighborCells.has(driverCell),
        vehicleType: meta.vehicleType || 'SEDAN',
      });
    }

    // Prioritize H3 k=1 disk neighbors, then rank top 5 with OSRM road ETA
    stage1.sort((a, b) => Number(b.inH3Disk) - Number(a.inH3Disk) || a.straightKm - b.straightKm);
    const topForRouting = stage1.slice(0, 5);

    const stage2 = await Promise.all(
      topForRouting.map(async (cand) => {
        const route = await getOsrmRoute(cand.lat, cand.lng, pickupLat, pickupLng, 2000);
        return {
          ...cand,
          etaSec: route.durationSec,
          etaMin: route.etaMin,
          roadDistanceKm: route.distanceKm,
          routeSource: route.source,
          polyline: route.polyline,
        };
      })
    );

    stage2.sort((a, b) => a.etaSec - b.etaSec);
    return { pickupCell, stage1Count: stage1.length, ranked: stage2 };
  }

  async dispatchOrder({ orderId, pickup, dropoff, fareAmount, excludedDrivers = new Set() }) {
    const { pickupCell, stage1Count, ranked } = await this.findRankedCandidates(
      pickup.lat,
      pickup.lng,
      excludedDrivers
    );

    for (const candidate of ranked) {
      const lockKey = REDIS_KEYS.driverLock(candidate.driverId);
      const lockToken = await acquireDistributedLock(
        this.redis,
        lockKey,
        config.timings.dispatchLockTtlSec
      );
      if (!lockToken) {
        this.metrics.inc('dispatch_lock_contention_total', 1);
        continue;
      }

      const offer = {
        orderId,
        driverId: candidate.driverId,
        lockToken,
        pickup,
        dropoff,
        fareAmount,
        etaMin: candidate.etaMin,
        roadDistanceKm: candidate.roadDistanceKm,
        routeSource: candidate.routeSource,
        pickupCell,
        expiresAt: Date.now() + config.timings.offerTimeoutMs,
        excludedDrivers,
      };
      this.activeOffers.set(orderId, offer);

      // Push live offer to driver over WebSocket via Redis Pub/Sub
      await this.redis.publish(
        REDIS_KEYS.WS_BROADCAST_CHANNEL,
        JSON.stringify({
          room: `driver:${candidate.driverId}`,
          event: 'driver:offer',
          payload: {
            orderId,
            driverId: candidate.driverId,
            pickup,
            dropoff,
            fareAmount,
            etaMin: candidate.etaMin,
            roadDistanceKm: candidate.roadDistanceKm,
            routeSource: candidate.routeSource,
            expiresAt: offer.expiresAt,
          },
        })
      );

      // Schedule 15-second RabbitMQ Delay Queue timeout
      publishPersistent(
        this.rmqChannel,
        RMQ.EXCHANGES.DELAY,
        RMQ.ROUTING_KEYS.DELAY_OFFER,
        {
          orderId,
          driverId: candidate.driverId,
          lockToken,
          offeredAt: Date.now(),
        }
      );

      this.metrics.inc('dispatch_offers_sent_total', 1);
      this.logger.info(
        { orderId, driverId: candidate.driverId, etaMin: candidate.etaMin, stage1Count },
        'Dispatched offer to driver with 15s delay timeout'
      );

      return {
        matched: true,
        driverId: candidate.driverId,
        etaMin: candidate.etaMin,
        roadDistanceKm: candidate.roadDistanceKm,
        routeSource: candidate.routeSource,
        stage1Count,
        pickupCell,
      };
    }

    this.logger.warn({ orderId, stage1Count }, 'No available unlocked drivers found for order');
    return { matched: false, stage1Count, pickupCell, reason: 'NO_AVAILABLE_DRIVERS' };
  }

  async acceptOffer(orderId, driverId) {
    const offer = this.activeOffers.get(orderId);
    if (!offer || offer.driverId !== driverId) {
      throw new NotFoundError('No active offer found for this driver and order');
    }

    this.activeOffers.delete(orderId);
    await releaseDistributedLock(this.redis, REDIS_KEYS.driverLock(driverId), offer.lockToken);
    await this.redis.hset(REDIS_KEYS.driverMeta(driverId), 'activeOrderId', orderId);

    // Transition order in order-service to ACCEPTED
    const res = await fetch(`${config.services.order}/orders/${orderId}/assign-driver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ driverId }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.message || `Order service assign-driver failed (${res.status})`);
    }
    const updatedOrder = await res.json();
    this.metrics.inc('dispatch_offers_accepted_total', 1);
    return updatedOrder;
  }

  async declineOrTimeoutOffer(orderId, driverId, reason = 'DECLINED') {
    const offer = this.activeOffers.get(orderId);
    if (!offer || offer.driverId !== driverId) {
      return { ignored: true, reason: 'Offer already resolved' };
    }

    this.activeOffers.delete(orderId);
    await releaseDistributedLock(this.redis, REDIS_KEYS.driverLock(driverId), offer.lockToken);
    offer.excludedDrivers.add(driverId);

    this.metrics.inc(`dispatch_offers_${reason.toLowerCase()}_total`, 1);
    this.logger.info({ orderId, driverId, reason }, 'Offer not accepted, attempting auto-reassignment');

    return this.dispatchOrder({
      orderId,
      pickup: offer.pickup,
      dropoff: offer.dropoff,
      fareAmount: offer.fareAmount,
      excludedDrivers: offer.excludedDrivers,
    });
  }
}
