import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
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

const HUBS = [
  { id: 'jaipur', name: 'Jaipur', lat: 26.9124, lng: 75.7873, drivers: 42 },
  { id: 'ajmer', name: 'Ajmer', lat: 26.4499, lng: 74.6399, drivers: 18 },
  { id: 'bhilwara', name: 'Bhilwara', lat: 25.3407, lng: 74.6313, drivers: 14 },
  { id: 'chittorgarh', name: 'Chittorgarh', lat: 24.8887, lng: 74.6269, drivers: 11 },
  { id: 'udaipur', name: 'Udaipur', lat: 24.5854, lng: 73.7125, drivers: 29 },
  { id: 'jodhpur', name: 'Jodhpur', lat: 26.2389, lng: 73.0243, drivers: 24 },
];

const INITIAL_ORDERS = [
  {
    id: 'ORD-90412',
    type: 'RIDE',
    city: 'Jaipur',
    route: 'MI Road, Jaipur → Station Road, Ajmer',
    driver: 'Vikram Singh',
    fare: 1280,
    status: 'IN_PROGRESS',
  },
  {
    id: 'ORD-90409',
    type: 'COURIER',
    city: 'Udaipur',
    route: 'Fateh Sagar, Udaipur → Chittorgarh Fort',
    driver: 'Rohan Meena',
    fare: 640,
    status: 'DISPATCHING',
  },
  {
    id: 'ORD-90395',
    type: 'RIDE',
    city: 'Jodhpur',
    route: 'Clock Tower, Jodhpur → Bhilwara',
    driver: 'Arjun Rathore',
    fare: 1850,
    status: 'COMPLETED',
  },
];

function createHubIcon(name) {
  return L.divIcon({
    className: 'ops-hub-marker',
    html: `
      <div style="display:flex;align-items:center;gap:6px;transform:translate(-6px,-6px);">
        <span style="width:12px;height:12px;border-radius:9999px;background:#141414;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></span>
        <span style="background:#fff;color:#141414;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,0.12);border:1px solid #e5e5e5;white-space:nowrap;">
          ${name}
        </span>
      </div>
    `,
    iconSize: [14, 14],
    iconAnchor: [6, 6],
  });
}

export default function App() {
  const [cityFilter, setCityFilter] = useState('ALL');
  const [orders, setOrders] = useState(INITIAL_ORDERS);
  const [healthMap, setHealthMap] = useState(() =>
    Object.fromEntries(SERVICES.map((s) => [s.name, { status: 'checking', latency: null }]))
  );

  // Poll API Gateway for live orders
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const res = await fetch('http://localhost:4000/api/orders');
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : data.orders || [];
        if (list.length > 0) {
          setOrders(
            list.map((o) => ({
              id: o.id,
              type: o.orderType || 'RIDE',
              city: (o.pickupAddress || 'Jaipur').split(',')[0],
              route: `${o.pickupAddress || 'Jaipur'} → ${o.dropoffAddress || 'Ajmer'}`,
              driver: o.driverName || 'Assigned Driver',
              fare: o.fare || 150,
              status: o.status || 'DISPATCHING',
            }))
          );
        }
      } catch {
        // Keep current orders if offline
      }
    }, 3000);
    return () => clearInterval(timer);
  }, []);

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

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current).setView([25.8, 74.5], 7);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    HUBS.forEach((hub) => {
      L.marker([hub.lat, hub.lng], { icon: createHubIcon(hub.name) })
        .bindPopup(`${hub.name} Hub · ${hub.drivers} online drivers`)
        .addTo(map);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const filteredOrders = orders.filter((o) =>
    cityFilter === 'ALL' ? true : o.city === cityFilter
  );

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-white border-b border-neutral-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-black text-white flex items-center justify-center">
              <Activity className="w-4 h-4" />
            </span>
            <span className="text-lg font-bold tracking-tight">RideBook Ops</span>
          </div>

          <div className="flex items-center gap-3">
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-neutral-100 text-sm font-semibold text-neutral-900 focus:outline-none focus:ring-1 focus:ring-black"
            >
              <option value="ALL">All Rajasthan</option>
              {HUBS.map((h) => (
                <option key={h.id} value={h.name}>
                  {h.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => window.location.reload()}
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
            { label: 'Online Drivers', value: '138', icon: Users },
            { label: 'Active Rides', value: '24', icon: Car },
            { label: 'Active Couriers', value: '12', icon: Package },
            { label: "Today's Revenue", value: '₹48,920', icon: IndianRupee },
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
                {filteredOrders.length} orders
              </span>
            </div>

            <div className="divide-y divide-neutral-100">
              {filteredOrders.map((o) => (
                <div key={o.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-neutral-900">
                      {o.id} · {o.type}
                    </span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-900/10 text-amber-900">
                      {o.status}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-700 font-medium">{o.route}</p>
                  <div className="flex items-center justify-between text-[11px] text-neutral-500">
                    <span>Driver: {o.driver}</span>
                    <span className="font-bold text-neutral-900">₹{o.fare}</span>
                  </div>
                </div>
              ))}
            </div>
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
