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
} from 'lucide-react';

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
  const [orders] = useState(INITIAL_ORDERS);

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
      </main>
    </div>
  );
}
