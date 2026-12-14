import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { io } from 'socket.io-client';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:8080';

const DEFAULT_PICKUP = { lat: 25.6093, lng: 85.1376, address: 'Gandhi Maidan, Patna' };
const DEFAULT_DROPOFF = { lat: 25.5941, lng: 85.1714, address: 'Patna Junction, Station Road' };

export default function App() {
  const [tab, setTab] = useState('ride'); // 'ride' | 'parcel'
  const [token, setToken] = useState(localStorage.getItem('omni_rider_token') || '');
  const [user, setUser] = useState(null);
  const [email, setEmail] = useState('rider@ridebook.io');
  const [password, setPassword] = useState('password123');
  const [wsInstance, setWsInstance] = useState('disconnected');

  // Booking state
  const [orderType, setOrderType] = useState('RIDE');
  const [pickup, setPickup] = useState(DEFAULT_PICKUP);
  const [dropoff, setDropoff] = useState(DEFAULT_DROPOFF);
  const [activeOrder, setActiveOrder] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');

  // Parcel AWB state
  const [senderName, setSenderName] = useState('Aarav Sharma');
  const [recipientName, setRecipientName] = useState('Priya Verma');
  const [awbQuery, setAwbQuery] = useState('');
  const [parcelData, setParcelData] = useState(null);

  // Map refs
  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const dropoffMarkerRef = useRef(null);
  const driverMarkerRef = useRef(null);
  const routeLineRef = useRef(null);
  const socketRef = useRef(null);
  const lastVersionRef = useRef(0);
  const lastEventTsRef = useRef(Date.now());
  const animFrameRef = useRef(null);

  // Smooth marker interpolation between GPS pings
  function smoothMoveMarker(marker, targetLat, targetLng, durationMs = 2800) {
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    const start = marker.getLatLng();
    const startTime = performance.now();

    function step(now) {
      const t = Math.min(1, (now - startTime) / durationMs);
      const lat = start.lat + (targetLat - start.lat) * t;
      const lng = start.lng + (targetLng - start.lng) * t;
      marker.setLatLng([lat, lng]);
      if (t < 1) animFrameRef.current = requestAnimationFrame(step);
    }
    animFrameRef.current = requestAnimationFrame(step);
  }

  // Initialize Leaflet OSM Map
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current).setView([DEFAULT_PICKUP.lat, DEFAULT_PICKUP.lng], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    pickupMarkerRef.current = L.circleMarker([DEFAULT_PICKUP.lat, DEFAULT_PICKUP.lng], {
      radius: 9,
      color: '#22c55e',
      fillColor: '#22c55e',
      fillOpacity: 0.9,
    })
      .bindPopup('Pickup')
      .addTo(map);

    dropoffMarkerRef.current = L.circleMarker([DEFAULT_DROPOFF.lat, DEFAULT_DROPOFF.lng], {
      radius: 9,
      color: '#ef4444',
      fillColor: '#ef4444',
      fillOpacity: 0.9,
    })
      .bindPopup('Dropoff')
      .addTo(map);

    map.on('click', (e) => {
      const { lat, lng } = e.latlng;
      setDropoff({
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        address: `Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      });
      dropoffMarkerRef.current.setLatLng([lat, lng]);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Socket.IO connection with exponential backoff + missed-event sync
  useEffect(() => {
    const socket = io(WS_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
    });
    socketRef.current = socket;

    socket.on('ws:welcome', ({ instanceId }) => {
      setWsInstance(instanceId);
    });

    socket.on('connect', async () => {
      if (activeOrder?.id) {
        socket.emit('order:subscribe', { orderId: activeOrder.id });
        // Catch up missed events since disconnect
        try {
          const res = await fetch(
            `${WS_URL}/ws/sync?room=order:${activeOrder.id}&since=${lastEventTsRef.current}`
          );
          if (res.ok) {
            const { events } = await res.json();
            for (const ev of events || []) {
              if (ev.event === 'order:status:update') applyMonotonicTimeline(ev.payload);
            }
          }
        } catch (_err) {
          // Ignore sync error on fresh start
        }
      }
    });

    socket.on('driver:location:update', (payload) => {
      lastEventTsRef.current = Date.now();
      if (!mapRef.current) return;
      if (!driverMarkerRef.current) {
        driverMarkerRef.current = L.circleMarker([payload.lat, payload.lng], {
          radius: 10,
          color: '#38bdf8',
          fillColor: '#0284c7',
          fillOpacity: 1,
        })
          .bindPopup(`Driver ${payload.driverId}`)
          .addTo(mapRef.current);
      } else {
        smoothMoveMarker(driverMarkerRef.current, payload.lat, payload.lng);
      }
    });

    socket.on('order:status:update', (payload) => {
      lastEventTsRef.current = Date.now();
      applyMonotonicTimeline(payload);
    });

    return () => {
      socket.disconnect();
    };
  }, [activeOrder?.id]);

  // Monotonic stateVersion guard so out-of-order WS/SSE frames never regress UI
  function applyMonotonicTimeline(incoming) {
    if (!incoming?.stateVersion) return;
    if (incoming.stateVersion < lastVersionRef.current) return;
    lastVersionRef.current = incoming.stateVersion;
    setTimeline((prev) => ({
      ...(prev || {}),
      ...incoming,
    }));
  }

  // Subscribe to SSE stream when activeOrder changes
  useEffect(() => {
    if (!activeOrder?.id) return;
    const es = new EventSource(`${API_BASE}/tracking/orders/${activeOrder.id}/stream`);
    es.addEventListener('status', (e) => {
      try {
        const data = JSON.parse(e.data);
        applyMonotonicTimeline(data);
      } catch (_err) {
        // Ignore malformed frame
      }
    });
    return () => es.close();
  }, [activeOrder?.id]);

  async function handleLogin(e) {
    e.preventDefault();
    setStatusMsg('Signing in...');
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.message || 'Login failed');
      return;
    }
    localStorage.setItem('omni_rider_token', data.token);
    setToken(data.token);
    setUser(data.user);
    setStatusMsg(`Signed in as ${data.user.fullName}`);
  }

  async function handleBookOrder() {
    if (!token) {
      setStatusMsg('Please sign in first.');
      return;
    }
    setStatusMsg('Booking & matching nearest driver...');
    const idempotencyKey = `rider-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const res = await fetch(`${API_BASE}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        orderType,
        pickup,
        dropoff,
        autoDispatch: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.message || 'Booking failed');
      return;
    }
    lastVersionRef.current = 0;
    setActiveOrder(data.order);
    socketRef.current?.emit('order:subscribe', { orderId: data.order.id });

    if (data.route?.polyline && mapRef.current) {
      if (routeLineRef.current) routeLineRef.current.remove();
      routeLineRef.current = L.polyline(data.route.polyline, { color: '#38bdf8', weight: 4 }).addTo(
        mapRef.current
      );
      mapRef.current.fitBounds(routeLineRef.current.getBounds(), { padding: [30, 30] });
    }

    setStatusMsg(
      data.dispatchResult?.matched
        ? `Matched driver ${data.dispatchResult.driverId} (ETA ${data.dispatchResult.etaMin}m via ${data.dispatchResult.routeSource})`
        : `Order ${data.order.id.slice(0, 8)} placed (Fare INR ${data.order.fare_amount}). Waiting for online drivers.`
    );
  }

  async function handlePayOrder() {
    if (!activeOrder) return;
    const res = await fetch(`${API_BASE}/orders/${activeOrder.id}/pay`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    setStatusMsg(res.ok ? 'Mock payment confirmed!' : data.message);
  }

  async function handleCancelOrder() {
    if (!activeOrder) return;
    const res = await fetch(`${API_BASE}/orders/${activeOrder.id}/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reason: 'Rider requested cancellation' }),
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMsg(
        data.sagaRefundTriggered
          ? 'Order cancelled — Saga compensating refund issued!'
          : 'Order cancelled.'
      );
    } else {
      setStatusMsg(data.message || 'Cancel failed');
    }
  }

  async function handleBookParcel(e) {
    e.preventDefault();
    const res = await fetch(`${API_BASE}/tracking/parcels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderName,
        recipientName,
        originHub: 'PAT-HUB-01',
        destinationHub: 'DEL-HUB-04',
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setAwbQuery(data.awb);
      setParcelData(data.parcel);
      setStatusMsg(`Parcel booked! AWB: ${data.awb}`);
    }
  }

  async function handleTrackAwb(e) {
    e.preventDefault();
    if (!awbQuery.trim()) return;
    const res = await fetch(`${API_BASE}/tracking/parcels/${awbQuery.trim()}`);
    const data = await res.json();
    if (res.ok) {
      setParcelData(data.parcel);
      setStatusMsg(`AWB loaded (Redis Cache: ${data.cacheHit ? 'HIT' : 'MISS'})`);
      if (mapRef.current && data.parcel.scans?.length) {
        const coords = data.parcel.scans.map((s) => [s.lat, s.lng]);
        if (routeLineRef.current) routeLineRef.current.remove();
        routeLineRef.current = L.polyline(coords, { color: '#f59e0b', weight: 4 }).addTo(mapRef.current);
        mapRef.current.setView(coords[coords.length - 1], 6);
      }
    } else {
      setStatusMsg(data.message || 'AWB not found');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-slate-900 border-b border-slate-800 px-6 py-3 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-sky-400">RideBook — Rider & Parcel Portal</h1>
          <p className="text-xs text-slate-400">
            WS Node: <span className="text-emerald-400 font-mono">{wsInstance}</span> | Click map to move dropoff pin
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setTab('ride')}
            className={`px-3 py-1.5 rounded text-sm font-medium ${tab === 'ride' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
          >
            Ride & Delivery
          </button>
          <button
            onClick={() => setTab('parcel')}
            className={`px-3 py-1.5 rounded text-sm font-medium ${tab === 'parcel' ? 'bg-amber-600 text-white' : 'bg-slate-800 text-slate-300'}`}
          >
            Hub-to-Hub Parcel (AWB)
          </button>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-4 p-4">
        {/* Left Control Column */}
        <div className="space-y-4 overflow-y-auto">
          {!token && (
            <form onSubmit={handleLogin} className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-3">
              <h2 className="font-semibold text-slate-200">Sign In (Demo Rider)</h2>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-sm"
                placeholder="Email"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-sm"
                placeholder="Password"
              />
              <button className="w-full bg-sky-600 hover:bg-sky-500 py-2 rounded text-sm font-semibold">
                Sign In
              </button>
            </form>
          )}

          {statusMsg && (
            <div className="bg-slate-900 border border-sky-800 text-sky-300 text-xs rounded p-3">
              {statusMsg}
            </div>
          )}

          {tab === 'ride' ? (
            <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-3">
              <h2 className="font-semibold text-slate-200">Book Ride / On-Demand Delivery</h2>
              <div className="flex gap-2">
                {['RIDE', 'DELIVERY'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setOrderType(t)}
                    className={`flex-1 py-1.5 rounded text-xs font-semibold ${orderType === t ? 'bg-emerald-600' : 'bg-slate-800'}`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="text-xs space-y-1 text-slate-300">
                <div>Pickup: {pickup.address}</div>
                <div>Dropoff: {dropoff.address}</div>
              </div>
              <button
                onClick={handleBookOrder}
                className="w-full bg-emerald-600 hover:bg-emerald-500 py-2 rounded text-sm font-semibold"
              >
                Request {orderType}
              </button>

              {activeOrder && (
                <div className="border-t border-slate-800 pt-3 space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Order ID</span>
                    <span className="font-mono">{activeOrder.id.slice(0, 12)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Status (v{timeline?.stateVersion || activeOrder.version})</span>
                    <span className="font-bold text-amber-400">
                      {timeline?.currentStatus || activeOrder.status}
                    </span>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button onClick={handlePayOrder} className="flex-1 bg-indigo-600 py-1.5 rounded text-xs">
                      Mock Pay
                    </button>
                    <button onClick={handleCancelOrder} className="flex-1 bg-rose-700 py-1.5 rounded text-xs">
                      Cancel (Saga)
                    </button>
                  </div>
                  {(timeline?.currentStatus === 'DELIVERED') && (
                    <a
                      href={`${API_BASE}/notifications/invoices/${activeOrder.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="block text-center bg-sky-700 py-1.5 rounded text-xs font-semibold"
                    >
                      Download PDF Invoice
                    </a>
                  )}
                  <div className="space-y-1 pt-2">
                    <div className="text-xs font-semibold text-slate-400">CQRS Live Timeline</div>
                    {(timeline?.events || []).map((ev, i) => (
                      <div key={i} className="text-xs bg-slate-800/70 rounded p-2 flex justify-between">
                        <span>{ev.status} (v{ev.stateVersion})</span>
                        <span className="text-slate-400">{new Date(ev.timestamp).toLocaleTimeString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-4">
              <form onSubmit={handleBookParcel} className="space-y-2">
                <h2 className="font-semibold text-amber-400">Book Hub-to-Hub Parcel</h2>
                <input
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-1.5 text-sm"
                  placeholder="Sender Name"
                />
                <input
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-1.5 text-sm"
                  placeholder="Recipient Name"
                />
                <button className="w-full bg-amber-600 hover:bg-amber-500 py-1.5 rounded text-sm font-semibold">
                  Generate AWB
                </button>
              </form>

              <form onSubmit={handleTrackAwb} className="space-y-2 border-t border-slate-800 pt-3">
                <h3 className="text-sm font-semibold">Public AWB Tracker</h3>
                <div className="flex gap-2">
                  <input
                    value={awbQuery}
                    onChange={(e) => setAwbQuery(e.target.value)}
                    className="flex-1 bg-slate-800 border border-slate-700 rounded px-3 py-1.5 text-sm font-mono"
                    placeholder="OMNI-YYYYMMDD-XXXX"
                  />
                  <button className="bg-sky-600 px-3 py-1.5 rounded text-sm font-semibold">Track</button>
                </div>
              </form>

              {parcelData && (
                <div className="space-y-2 border-t border-slate-800 pt-3">
                  <div className="flex justify-between text-xs">
                    <span className="font-mono text-amber-300">{parcelData.awb}</span>
                    <span className="font-bold text-emerald-400">{parcelData.currentStatus}</span>
                  </div>
                  {(parcelData.scans || []).map((s, idx) => (
                    <div key={idx} className="bg-slate-800/70 rounded p-2 text-xs">
                      <div className="font-semibold text-slate-200">
                        {s.status} — {s.hubName} ({s.hubCode})
                      </div>
                      <div className="text-slate-400">
                        {s.remarks} • {new Date(s.scannedAt).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Live Map */}
        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-lg overflow-hidden min-h-[520px]">
          <div ref={mapElRef} className="w-full h-full min-h-[520px]" />
        </div>
      </div>
    </div>
  );
}
