import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { io } from 'socket.io-client';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:8080';
const CENTER = { lat: 25.605, lng: 85.145 };
const VEHICLES = ['BIKE', 'AUTO', 'SEDAN', 'VAN'];

async function fetchOsrmWaypoints(startLat, startLng, endLat, endLng) {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('OSRM failed');
    const data = await res.json();
    const coords = data?.routes?.[0]?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length > 2) {
      return coords.map(([lng, lat]) => [lat, lng]);
    }
  } catch (_err) {
    // Fallback interpolated loop
  }
  const pts = [];
  const steps = 20;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    pts.push([startLat + (endLat - startLat) * t, startLng + (endLng - startLng) * t]);
  }
  return pts;
}

export default function App() {
  const [wsInstance, setWsInstance] = useState('disconnected');
  const [running, setRunning] = useState(false);
  const [fakeGpsMode, setFakeGpsMode] = useState(false);
  const [driverCount, setDriverCount] = useState(0);
  const [offers, setOffers] = useState([]);
  const [activeTrip, setActiveTrip] = useState(null);
  const [token, setToken] = useState('');
  const [logs, setLogs] = useState([]);

  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const socketRef = useRef(null);
  const driversRef = useRef([]);
  const markersRef = useRef(new Map());
  const timerRef = useRef(null);
  const fakeGpsRef = useRef(false);

  fakeGpsRef.current = fakeGpsMode;

  function addLog(msg) {
    setLogs((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev.slice(0, 29)]);
  }

  // Auto-login demo driver for order transitions
  useEffect(() => {
    fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'driver@ridebook.io', password: 'password123' }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.token) setToken(d.token);
      })
      .catch(() => {});
  }, []);

  // Init Leaflet Map
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current).setView([CENTER.lat, CENTER.lng], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Socket.IO connection
  useEffect(() => {
    const socket = io(WS_URL, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('ws:welcome', ({ instanceId }) => {
      setWsInstance(instanceId);
      addLog(`Connected to ${instanceId}`);
    });

    socket.on('driver:offer', (offer) => {
      addLog(`Offer received for Driver ${offer.driverId}: Order ${offer.orderId.slice(0, 8)} (INR ${offer.fareAmount})`);
      setOffers((prev) => [offer, ...prev.filter((o) => o.orderId !== offer.orderId)]);
    });

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      socket.disconnect();
    };
  }, []);

  async function spawnFleet() {
    if (running) return;
    addLog('Spawning 25 virtual drivers on OSRM road routes...');

    // Fetch 5 distinct real OSRM road corridors around Patna and distribute 25 drivers along them
    const corridorSpecs = [
      [25.612, 85.125, 25.595, 85.172],
      [25.622, 85.141, 25.588, 85.136],
      [25.608, 85.105, 25.609, 85.165],
      [25.592, 85.118, 25.619, 85.159],
      [25.601, 85.132, 25.615, 85.148],
    ];
    const corridors = await Promise.all(
      corridorSpecs.map(([a, b, c, d]) => fetchOsrmWaypoints(a, b, c, d))
    );

    const fleet = [];
    for (let i = 0; i < 25; i += 1) {
      // Use deterministic valid UUIDs so order-service UUID & FK checks pass for all simulated drivers
      const driverId =
        i === 0
          ? '22222222-2222-2222-2222-222222222222'
          : `22222222-2222-2222-2222-2222222220${String(i + 1).padStart(2, '0')}`;
      const path = corridors[i % corridors.length];
      const idx = Math.floor((i / 25) * path.length) % path.length;
      const [lat, lng] = path[idx];
      const vehicleType = VEHICLES[i % VEHICLES.length];

      fleet.push({
        driverId,
        vehicleType,
        path,
        idx,
        dir: 1,
        lat,
        lng,
        activeOrderId: null,
      });

      socketRef.current?.emit('driver:register', { driverId, vehicleType });

      if (mapRef.current) {
        const marker = L.circleMarker([lat, lng], {
          radius: i === 0 ? 9 : 6,
          color: i === 0 ? '#f59e0b' : '#38bdf8',
          fillColor: i === 0 ? '#f59e0b' : '#0284c7',
          fillOpacity: 0.9,
        })
          .bindTooltip(`${driverId} (${vehicleType})`)
          .addTo(mapRef.current);
        markersRef.current.set(driverId, marker);
      }
    }

    driversRef.current = fleet;
    setDriverCount(fleet.length);
    setRunning(true);

    // Emit GPS pings every 3.5 seconds
    timerRef.current = setInterval(() => {
      for (let i = 0; i < driversRef.current.length; i += 1) {
        const d = driversRef.current[i];
        let nextIdx = d.idx + d.dir;
        if (nextIdx >= d.path.length || nextIdx < 0) {
          d.dir *= -1;
          nextIdx = Math.max(0, Math.min(d.path.length - 1, d.idx + d.dir));
        }
        d.idx = nextIdx;
        let [lat, lng] = d.path[d.idx];

        // If Fake-GPS test mode is ON, teleport driver 0 by ~65 km to trigger >180km/h anomaly
        const isSpoofPing = fakeGpsRef.current && i === 0;
        if (isSpoofPing) {
          lat += 0.6;
          lng += 0.6;
          addLog(`Injected Fake-GPS teleport on ${d.driverId} (>180 km/h)`);
        }

        d.lat = lat;
        d.lng = lng;

        const marker = markersRef.current.get(d.driverId);
        if (marker) marker.setLatLng([lat, lng]);

        socketRef.current?.emit('driver:location', {
          driverId: d.driverId,
          lat,
          lng,
          vehicleType: d.vehicleType,
          activeOrderId: d.activeOrderId,
          timestamp: Date.now(),
          simulateSpoof: isSpoofPing,
        });
      }
    }, 3500);

    addLog('25 drivers active and streaming GPS pings every 3.5s');
  }

  function stopFleet() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    setRunning(false);
    addLog('Fleet simulation paused (drivers will auto-evict from Redis after 60s heartbeat TTL)');
  }

  async function acceptOffer(offer) {
    const res = await fetch(`${API_BASE}/dispatch/offers/${offer.orderId}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ driverId: offer.driverId }),
    });
    const data = await res.json();
    if (res.ok) {
      addLog(`Accepted Order ${offer.orderId.slice(0, 8)} by ${offer.driverId}`);
      setOffers((prev) => prev.filter((o) => o.orderId !== offer.orderId));
      setActiveTrip({ orderId: offer.orderId, driverId: offer.driverId, status: 'ACCEPTED' });
      const drv = driversRef.current.find((d) => d.driverId === offer.driverId);
      if (drv) {
        drv.activeOrderId = offer.orderId;
        (async () => {
          try {
            const orderRes = await fetch(`${API_BASE}/orders/${offer.orderId}`, {
              headers: token ? { Authorization: `Bearer ${token}` } : {},
            });
            if (orderRes.ok) {
              const orderData = await orderRes.json();
              const o = orderData.order || orderData;
              if (o.pickup_lat && o.pickup_lng && o.dropoff_lat && o.dropoff_lng) {
                const tripPath = await fetchOsrmRoute(
                  [o.pickup_lat, o.pickup_lng],
                  [o.dropoff_lat, o.dropoff_lng]
                );
                if (tripPath?.length > 1) {
                  drv.path = tripPath;
                  drv.idx = 0;
                  drv.dir = 1;
                }
              }
            }
          } catch (_e) {
            // Keep existing corridor path if route fetch fails
          }
        })();
      }
    } else {
      addLog(`Accept failed: ${data.message}`);
    }
  }

  async function declineOffer(offer) {
    await fetch(`${API_BASE}/dispatch/offers/${offer.orderId}/decline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ driverId: offer.driverId }),
    });
    setOffers((prev) => prev.filter((o) => o.orderId !== offer.orderId));
    addLog(`Declined Order ${offer.orderId.slice(0, 8)} — dispatch auto-reassigning`);
  }

  async function advanceTrip(targetStatus) {
    if (!activeTrip || !token) return;
    const res = await fetch(`${API_BASE}/orders/${activeTrip.orderId}/transition`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ targetStatus }),
    });
    const data = await res.json();
    if (res.ok) {
      addLog(`Order ${activeTrip.orderId.slice(0, 8)} -> ${targetStatus}`);
      if (targetStatus === 'DELIVERED') {
        const drv = driversRef.current.find((d) => d.driverId === activeTrip.driverId);
        if (drv) drv.activeOrderId = null;
        setActiveTrip(null);
      } else {
        setActiveTrip({ ...activeTrip, status: targetStatus });
      }
    } else {
      addLog(`Transition failed: ${data.message}`);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-slate-900 border-b border-slate-800 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-amber-400">RideBook — Driver Fleet Simulator</h1>
          <p className="text-xs text-slate-400">
            WS Node: <span className="text-emerald-400 font-mono">{wsInstance}</span> | Active Drivers: {driverCount}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs bg-rose-950/60 border border-rose-800 px-3 py-1.5 rounded cursor-pointer">
            <input
              type="checkbox"
              checked={fakeGpsMode}
              onChange={(e) => setFakeGpsMode(e.target.checked)}
            />
            <span className="text-rose-300 font-semibold">Fake-GPS Anomaly Test (&gt;180 km/h)</span>
          </label>
          {!running ? (
            <button
              onClick={spawnFleet}
              className="bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 rounded text-sm font-semibold"
            >
              1-Click Spawn 25 Drivers
            </button>
          ) : (
            <button
              onClick={stopFleet}
              className="bg-rose-600 hover:bg-rose-500 px-4 py-1.5 rounded text-sm font-semibold"
            >
              Pause Fleet
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-4 p-4">
        <div className="space-y-4 overflow-y-auto">
          {/* Incoming Offers */}
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-3">
            <h2 className="font-semibold text-amber-300">Incoming Dispatch Offers (15s TTL)</h2>
            {offers.length === 0 ? (
              <p className="text-xs text-slate-400">No pending offers. Book a ride in Rider Portal to trigger matching.</p>
            ) : (
              offers.map((offer) => (
                <div key={offer.orderId} className="bg-slate-800 rounded p-3 space-y-2 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span>Order {offer.orderId.slice(0, 8)}</span>
                    <span className="text-emerald-400">INR {offer.fareAmount}</span>
                  </div>
                  <div className="text-slate-300">
                    Driver: <span className="font-mono">{offer.driverId}</span> | ETA: {offer.etaMin}m ({offer.routeSource})
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => acceptOffer(offer)}
                      className="flex-1 bg-emerald-600 py-1.5 rounded font-semibold"
                    >
                      Accept
                    </button>
                    <button
                      onClick={() => declineOffer(offer)}
                      className="flex-1 bg-rose-700 py-1.5 rounded font-semibold"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Active Trip FSM Controls */}
          {activeTrip && (
            <div className="bg-slate-900 border border-emerald-800 rounded-lg p-4 space-y-2">
              <h2 className="font-semibold text-emerald-400">Active Trip: {activeTrip.orderId.slice(0, 8)}</h2>
              <div className="text-xs text-slate-300">Current FSM State: {activeTrip.status}</div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  onClick={() => advanceTrip('PREPARING_OR_ENROUTE')}
                  className="bg-sky-700 py-1.5 rounded text-xs font-semibold"
                >
                  Enroute
                </button>
                <button
                  onClick={() => advanceTrip('PICKED_UP')}
                  className="bg-indigo-700 py-1.5 rounded text-xs font-semibold"
                >
                  Picked Up
                </button>
                <button
                  onClick={() => advanceTrip('DELIVERED')}
                  className="bg-emerald-700 py-1.5 rounded text-xs font-semibold"
                >
                  Delivered
                </button>
              </div>
            </div>
          )}

          {/* Live Simulator Telemetry Log */}
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-2">
            <h2 className="font-semibold text-slate-300 text-sm">Telemetry Event Log</h2>
            <div className="space-y-1 max-h-64 overflow-y-auto font-mono text-[11px] text-slate-400">
              {logs.map((l, i) => (
                <div key={i}>{l}</div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-lg overflow-hidden min-h-[520px]">
          <div ref={mapElRef} className="w-full h-full min-h-[520px]" />
        </div>
      </div>
    </div>
  );
}
