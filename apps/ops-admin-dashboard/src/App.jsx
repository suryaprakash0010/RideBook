import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { io } from 'socket.io-client';
import {
  Car,
  Package,
  Users,
  IndianRupee,
  Activity,
  RefreshCw,
  MapPin,
  Server,
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:4011';

const SERVICES = [
  { name: 'API Gateway', port: 4000, url: 'http://localhost:4000/health' },
  { name: 'WS Gateway 1', port: 4011, url: 'http://localhost:4011/health' },
  { name: 'WS Gateway 2', port: 4012, url: 'http://localhost:4012/health' },
  { name: 'Location Service', port: 4020, url: 'http://localhost:4020/health' },
  { name: 'Dispatch Service', port: 4030, url: 'http://localhost:4030/health' },
  { name: 'Order Service', port: 4040, url: 'http://localhost:4040/health' },
  { name: 'Tracking Service', port: 4050, url: 'http://localhost:4050/health' },
  { name: 'Notification Worker', port: 4060, url: 'http://localhost:4060/health' },
];

const DEFAULT_HUBS = [
  { id: 'jaipur', name: 'Jaipur', lat: 26.9124, lng: 75.7873, drivers: 0 },
  { id: 'ajmer', name: 'Ajmer', lat: 26.4499, lng: 74.6399, drivers: 0 },
  { id: 'bhilwara', name: 'Bhilwara', lat: 25.3407, lng: 74.6313, drivers: 0 },
  { id: 'chittorgarh', name: 'Chittorgarh', lat: 24.8887, lng: 74.6269, drivers: 0 },
  { id: 'udaipur', name: 'Udaipur', lat: 24.5854, lng: 73.7125, drivers: 0 },
  { id: 'jodhpur', name: 'Jodhpur', lat: 26.2389, lng: 73.0243, drivers: 0 },
];

const STATUS_BADGE_CLASS = {
  DELIVERED: 'bg-emerald-50 text-emerald-700',
  CANCELLED: 'bg-rose-50 text-rose-700',
  REFUNDED: 'bg-rose-50 text-rose-700',
  PICKED_UP: 'bg-blue-50 text-blue-700',
  ACCEPTED: 'bg-amber-900/10 text-amber-900',
  PREPARING_OR_ENROUTE: 'bg-amber-900/10 text-amber-900',
  PLACED: 'bg-neutral-100 text-neutral-700',
  PAYMENT_PENDING: 'bg-neutral-100 text-neutral-700',
};

function formatInr(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function formatOrderTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function createHubIcon(name, count) {
  return L.divIcon({
    className: 'ops-hub-marker',
    html: `
      <div style="display:flex;align-items:center;gap:6px;transform:translate(-6px,-6px);">
        <span style="width:12px;height:12px;border-radius:9999px;background:#141414;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></span>
        <span style="background:#fff;color:#141414;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,0.12);border:1px solid #e5e5e5;white-space:nowrap;">
          ${name}${count > 0 ? ` (${count})` : ''}
        </span>
      </div>
    `,
    iconSize: [14, 14],
    iconAnchor: [6, 6],
  });
}

function createDriverIcon(activeOrderId) {
  const ringColor = activeOrderId ? '#2563eb' : '#10b981';
  return L.divIcon({
    className: 'ops-driver-marker',
    html: `
      <div style="width:22px;height:22px;border-radius:9999px;background:${ringColor};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;">
        <span style="width:6px;height:6px;border-radius:9999px;background:#fff;"></span>
      </div>
    `,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

export default function App() {
  const [cityFilter, setCityFilter] = useState('ALL');
  const [summary, setSummary] = useState({
    onlineDrivers: 0,
    activeRides: 0,
    activeCouriers: 0,
    todaysRevenue: 0,
    completedToday: 0,
    totalOrders: 0,
  });
  const [hubs, setHubs] = useState(DEFAULT_HUBS);
  const [onlineDrivers, setOnlineDrivers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [healthMap, setHealthMap] = useState(() =>
    Object.fromEntries(SERVICES.map((s) => [s.name, { status: 'checking', latency: null }]))
  );

  const fetchOpsOverview = useCallback(async (selectedCity = cityFilter) => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
      const params = new URLSearchParams({ city: selectedCity, tz });
      const res = await fetch(`${API_BASE}/ops/overview?${params.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.summary) setSummary(data.summary);
      if (Array.isArray(data.hubs)) setHubs(data.hubs);
      if (Array.isArray(data.onlineDrivers)) setOnlineDrivers(data.onlineDrivers);
      if (Array.isArray(data.orders)) setOrders(data.orders);
      setLastSyncedAt(data.timestamp || new Date().toISOString());
    } catch {
      // Keep last known state if API Gateway is temporarily unreachable
    } finally {
      setLoading(false);
    }
  }, [cityFilter]);

  // Initial load + 3-second real-time poll
  useEffect(() => {
    fetchOpsOverview(cityFilter);
    const timer = setInterval(() => {
      fetchOpsOverview(cityFilter);
    }, 3000);
    return () => clearInterval(timer);
  }, [cityFilter, fetchOpsOverview]);

  // Subscribe to ops:live WebSocket room for instant order & driver updates
  useEffect(() => {
    const socket = io(WS_URL, { transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      socket.emit('ops:subscribe');
    });
    socket.on('order:status:update', () => {
      fetchOpsOverview(cityFilter);
    });
    socket.on('driver:offline', () => {
      fetchOpsOverview(cityFilter);
    });
    socket.on('driver:location:update', (loc) => {
      if (!loc?.driverId || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return;
      setOnlineDrivers((prev) => {
        const idx = prev.findIndex((d) => d.driverId === loc.driverId);
        if (idx === -1) {
          fetchOpsOverview(cityFilter);
          return prev;
        }
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          lat: loc.lat,
          lng: loc.lng,
          speedKmh: loc.speedKmh ?? next[idx].speedKmh,
          activeOrderId: loc.activeOrderId || null,
          lastPingAt: loc.timestamp || Date.now(),
        };
        return next;
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [cityFilter, fetchOpsOverview]);

  async function checkAllHealth() {
    const results = await Promise.all(
      SERVICES.map(async (svc) => {
        const start = performance.now();
        try {
          const res = await fetch(svc.url, { signal: AbortSignal.timeout(1500) });
          const latency = Math.round(performance.now() - start);
          return [svc.name, { status: res.ok ? 'healthy' : 'degraded', latency }];
        } catch {
          return [svc.name, { status: 'offline', latency: null }];
        }
      })
    );
    setHealthMap(Object.fromEntries(results));
  }

  useEffect(() => {
    checkAllHealth();
  }, []);

  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const hubMarkersRef = useRef(new Map());
  const driverMarkersRef = useRef(new Map());

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current).setView([25.8, 74.5], 7);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      hubMarkersRef.current.clear();
      driverMarkersRef.current.clear();
    };
  }, []);

  // Update hub markers with live driver counts
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    hubs.forEach((hub) => {
      const popupText = `${hub.name} Hub · ${hub.drivers} online ${hub.drivers === 1 ? 'driver' : 'drivers'}`;
      const existing = hubMarkersRef.current.get(hub.id);
      if (existing) {
        existing.setIcon(createHubIcon(hub.name, hub.drivers));
        existing.setPopupContent(popupText);
      } else {
        const marker = L.marker([hub.lat, hub.lng], {
          icon: createHubIcon(hub.name, hub.drivers),
        })
          .bindPopup(popupText)
          .addTo(map);
        hubMarkersRef.current.set(hub.id, marker);
      }
    });
  }, [hubs]);

  // Render live online driver markers on the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set();
    onlineDrivers.forEach((driver) => {
      if (typeof driver.lat !== 'number' || typeof driver.lng !== 'number') return;
      activeIds.add(driver.driverId);
      const popupHtml = `
        <div style="font-size:12px;line-height:1.4;">
          <strong>${driver.name}</strong><br/>
          <span>${driver.vehicleType}${driver.vehiclePlate ? ` · ${driver.vehiclePlate}` : ''}</span><br/>
          <span>${driver.activeOrderId ? 'On Active Trip' : 'Available'} · ${Math.round(driver.speedKmh || 0)} km/h</span>
        </div>
      `;
      const existing = driverMarkersRef.current.get(driver.driverId);
      if (existing) {
        existing.setLatLng([driver.lat, driver.lng]);
        existing.setIcon(createDriverIcon(driver.activeOrderId));
        existing.setPopupContent(popupHtml);
      } else {
        const marker = L.marker([driver.lat, driver.lng], {
          icon: createDriverIcon(driver.activeOrderId),
          zIndexOffset: 500,
        })
          .bindPopup(popupHtml)
          .addTo(map);
        driverMarkersRef.current.set(driver.driverId, marker);
      }
    });

    for (const [id, marker] of driverMarkersRef.current.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        driverMarkersRef.current.delete(id);
      }
    }
  }, [onlineDrivers]);

  // Pan map when city filter changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (cityFilter === 'ALL') {
      map.setView([25.8, 74.5], 7);
      return;
    }
    const targetHub = hubs.find((h) => h.name === cityFilter);
    if (targetHub) {
      map.setView([targetHub.lat, targetHub.lng], 11);
    }
  }, [cityFilter, hubs]);

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-white border-b border-neutral-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-black text-white flex items-center justify-center">
              <Activity className="w-4 h-4" />
            </span>
            <div>
              <span className="text-lg font-bold tracking-tight">RideBook Ops</span>
              {lastSyncedAt && (
                <span className="hidden sm:inline-block ml-2.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                  Live
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-neutral-100 text-sm font-semibold text-neutral-900 focus:outline-none focus:ring-1 focus:ring-black"
            >
              <option value="ALL">All Rajasthan</option>
              {hubs.map((h) => (
                <option key={h.id} value={h.name}>
                  {h.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                fetchOpsOverview(cityFilter);
                checkAllHealth();
              }}
              className="p-2.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-900 transition-colors"
              aria-label="Refresh"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Online Drivers', value: String(summary.onlineDrivers), icon: Users },
            { label: 'Active Rides', value: String(summary.activeRides), icon: Car },
            { label: 'Active Couriers', value: String(summary.activeCouriers), icon: Package },
            { label: "Today's Revenue", value: formatInr(summary.todaysRevenue), icon: IndianRupee },
          ].map((kpi) => {
            const Icon = kpi.icon;
            return (
              <div
                key={kpi.label}
                className="rounded-2xl bg-white border border-neutral-200 p-5 flex items-center justify-between shadow-sm"
              >
                <div>
                  <p className="text-xs font-semibold text-neutral-500">{kpi.label}</p>
                  <p className="text-2xl font-bold text-neutral-900 mt-1">{kpi.value}</p>
                </div>
                <span className="w-10 h-10 rounded-xl bg-neutral-100 text-neutral-900 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </span>
              </div>
            );
          })}
        </div>

        {/* Map + Live Orders */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-2xl overflow-hidden border border-neutral-200 bg-white shadow-sm min-h-[420px]">
            <div ref={mapElRef} className="w-full h-full min-h-[420px]" />
          </div>

          <div className="lg:col-span-5 rounded-2xl bg-white border border-neutral-200 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
                <MapPin className="w-4 h-4" /> Live Dispatch Feed
              </h2>
              <span className="text-xs font-semibold text-neutral-500">
                {orders.length} {orders.length === 1 ? 'order' : 'orders'}
              </span>
            </div>

            {loading ? (
              <p className="text-xs text-neutral-500 py-6 text-center">Loading live orders...</p>
            ) : orders.length === 0 ? (
              <p className="text-xs text-neutral-500 py-6 text-center">
                No orders recorded yet{cityFilter !== 'ALL' ? ` for ${cityFilter}` : ''}.
              </p>
            ) : (
              <div className="divide-y divide-neutral-100 max-h-[360px] overflow-y-auto pr-1">
                {orders.map((o) => {
                  const shortId = o.id ? `ORD-${String(o.id).slice(0, 8).toUpperCase()}` : 'ORD';
                  const badgeCls = STATUS_BADGE_CLASS[o.status] || 'bg-amber-900/10 text-amber-900';
                  return (
                    <div key={o.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-neutral-900" title={o.id}>
                          {shortId} · {o.orderType}
                        </span>
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${badgeCls}`}>
                          {o.status}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-700 font-medium">
                        {o.pickupAddress} → {o.dropoffAddress}
                      </p>
                      <div className="flex items-center justify-between text-[11px] text-neutral-500">
                        <span>
                          Driver: {o.driverName}
                          {o.createdAt ? ` · ${formatOrderTime(o.createdAt)}` : ''}
                        </span>
                        <span className="font-bold text-neutral-900">{formatInr(o.fare)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Server Health & Microservices */}
        <div className="rounded-2xl bg-white border border-neutral-200 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
              <Server className="w-4 h-4" /> Microservices &amp; Server Health
            </h2>
            <button
              type="button"
              onClick={checkAllHealth}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-xs font-semibold text-neutral-900 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Check Health</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {SERVICES.map((svc) => {
              const info = healthMap[svc.name] || { status: 'offline', latency: null };
              const badgeColor =
                info.status === 'healthy'
                  ? 'bg-emerald-50 text-emerald-700'
                  : info.status === 'checking'
                    ? 'bg-neutral-100 text-neutral-600'
                    : 'bg-rose-50 text-rose-700';
              return (
                <div
                  key={svc.name}
                  className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-xs font-bold text-neutral-900">{svc.name}</p>
                    <p className="text-[11px] text-neutral-500">
                      Port {svc.port}
                      {info.latency !== null ? ` · ${info.latency}ms` : ''}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full capitalize ${badgeColor}`}
                  >
                    {info.status}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
