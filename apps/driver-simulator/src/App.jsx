import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { io } from 'socket.io-client';
import {
  Car,
  Power,
  Navigation,
  MapPin,
  CheckCircle2,
  XCircle,
  IndianRupee,
  Clock,
  Star,
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:4011';
const DRIVER_ID = 'driver-1';
const DEFAULT_DRIVER_POS = { lat: 26.9124, lng: 75.7873 };
const SAMPLE_OFFER = {
  id: 'sample-order-1',
  type: 'RIDE',
  rider: 'Demo Rider',
  rating: '4.9',
  pickup: 'Jaipur',
  dropoff: 'Ajmer',
  pickupLat: 26.9124,
  pickupLng: 75.7873,
  dropoffLat: 26.4499,
  dropoffLng: 74.6399,
  fare: 5715,
  distance: '125 km',
};

function computeHeading(fromLat, fromLng, toLat, toLng) {
  const dLat = toLat - fromLat;
  const dLng = toLng - fromLng;
  if (Math.abs(dLat) < 1e-7 && Math.abs(dLng) < 1e-7) return 0;
  const rad = Math.atan2(dLng, dLat);
  return ((rad * 180) / Math.PI + 360) % 360;
}

function createCarIcon() {
  return L.divIcon({
    className: 'driver-car-marker',
    html: `
      <div style="width:38px;height:38px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 4px 8px rgba(0,0,0,0.32));">
        <svg viewBox="0 0 40 40" width="36" height="36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="6" y="9" width="3" height="7" rx="1.5" fill="#171717"/>
          <rect x="31" y="9" width="3" height="7" rx="1.5" fill="#171717"/>
          <rect x="6" y="24" width="3" height="7" rx="1.5" fill="#171717"/>
          <rect x="31" y="24" width="3" height="7" rx="1.5" fill="#171717"/>
          <rect x="9" y="4" width="22" height="32" rx="8" fill="#141414" stroke="#FFFFFF" stroke-width="2"/>
          <path d="M12 11C12 9.89543 12.8954 9 14 9H26C27.1046 9 28 9.89543 28 11V16.5C28 17.3284 27.3284 18 26.5 18H13.5C12.6716 18 12 17.3284 12 16.5V11Z" fill="#38BDF8" fill-opacity="0.85"/>
          <rect x="13" y="19.5" width="14" height="6.5" rx="2" fill="#262626"/>
          <path d="M13 28H27L26 31.5C25.7 32.4 24.9 33 24 33H16C15.1 33 14.3 32.4 14 31.5L13 28Z" fill="#525252"/>
          <rect x="11.5" y="5" width="4.5" height="2" rx="1" fill="#FDE047"/>
          <rect x="24" y="5" width="4.5" height="2" rx="1" fill="#FDE047"/>
          <rect x="11.5" y="33.5" width="4.5" height="1.5" rx="0.75" fill="#EF4444"/>
          <rect x="24" y="33.5" width="4.5" height="1.5" rx="0.75" fill="#EF4444"/>
        </svg>
      </div>
    `,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });
}

export default function App() {
  const [online, setOnline] = useState(true);
  const [earnings, setEarnings] = useState(0);
  const [offer, setOffer] = useState(null);
  const [activeTrip, setActiveTrip] = useState(null);
  const [tripStage, setTripStage] = useState('IDLE'); // IDLE | EN_ROUTE | ARRIVED | IN_PROGRESS
  const [driverPos, setDriverPos] = useState(DEFAULT_DRIVER_POS);
  const [driverHeading, setDriverHeading] = useState(0);
  const [completedTrips, setCompletedTrips] = useState([]);
  const [token, setToken] = useState(() => localStorage.getItem('ridebook_driver_token') || '');
  const [driverId, setDriverId] = useState(() => localStorage.getItem('ridebook_driver_id') || DRIVER_ID);
  const [authReady, setAuthReady] = useState(() => Boolean(localStorage.getItem('ridebook_driver_id')));
  const socketRef = useRef(null);
  const driverPosRef = useRef(driverPos);
  const driverHeadingRef = useRef(driverHeading);
  const onlineRef = useRef(online);
  driverPosRef.current = driverPos;
  driverHeadingRef.current = driverHeading;
  onlineRef.current = online;

  // Obtain a JWT token for authenticated API Gateway requests (/api/orders)
  useEffect(() => {
    if (token && driverId !== DRIVER_ID) {
      setAuthReady(true);
      return;
    }
    let cancelled = false;
    async function authenticateDriver() {
      const password = 'Password123!';
      const savedEmail = localStorage.getItem('ridebook_driver_email') || 'driver-sim@ridebook.local';
      try {
        let res = await fetch(`${API_BASE}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: savedEmail, password }),
        });
        let usedEmail = savedEmail;
        if (!res.ok) {
          res = await fetch(`${API_BASE}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: savedEmail, password, fullName: 'Driver One', role: 'DRIVER' }),
          });
          if (res.status === 409) {
            usedEmail = `driver-sim-${Date.now()}@ridebook.local`;
            res = await fetch(`${API_BASE}/auth/register`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: usedEmail, password, fullName: 'Driver One', role: 'DRIVER' }),
            });
          }
        }
        if (res.ok) {
          const data = await res.json();
          if (data?.token && !cancelled) {
            localStorage.setItem('ridebook_driver_email', usedEmail);
            localStorage.setItem('ridebook_driver_token', data.token);
            setToken(data.token);
            if (data.user?.id) {
              localStorage.setItem('ridebook_driver_id', data.user.id);
              setDriverId(data.user.id);
            }
          }
        }
      } catch {
        // Ignore when offline
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    }
    authenticateDriver();
    return () => {
      cancelled = true;
    };
  }, [token, driverId]);

  // Connect to WebSocket Gateway for live offers & GPS location streaming
  useEffect(() => {
    if (!authReady) return;
    const socket = io(WS_URL, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    socket.on('connect', () => {
      socket.emit('driver:register', { driverId, vehicleType: 'SEDAN' });
      if (onlineRef.current) {
        socket.emit('driver:location', {
          driverId,
          lat: driverPosRef.current.lat,
          lng: driverPosRef.current.lng,
          heading: driverHeadingRef.current,
          vehicleType: 'SEDAN',
          activeOrderId: activeTrip?.id || null,
          isSimulator: true,
          timestamp: Date.now(),
        });
      }
    });
    socket.on('driver:offer', (incoming) => {
      if (!incoming || activeTrip) return;
      setOffer({
        id: incoming.orderId,
        type: incoming.orderType || 'RIDE',
        rider: incoming.riderName || 'Rider',
        rating: '4.9',
        pickup: incoming.pickup?.address || 'Pickup',
        dropoff: incoming.dropoff?.address || 'Dropoff',
        pickupLat: incoming.pickup?.lat ?? DEFAULT_DRIVER_POS.lat,
        pickupLng: incoming.pickup?.lng ?? DEFAULT_DRIVER_POS.lng,
        dropoffLat: incoming.dropoff?.lat ?? DEFAULT_DRIVER_POS.lat,
        dropoffLng: incoming.dropoff?.lng ?? DEFAULT_DRIVER_POS.lng,
        fare: incoming.fareAmount || 150,
        distance: incoming.roadDistanceKm ? `${incoming.roadDistanceKm} km` : 'Live',
      });
    });

    const handleBeforeUnload = () => {
      socket.emit('driver:offline', { driverId });
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [authReady, driverId, activeTrip]);

  // Stream driver GPS location to ws-gateway every 500ms when online (or notify offline immediately)
  useEffect(() => {
    if (!authReady) return;
    if (!online) {
      if (socketRef.current?.connected) {
        socketRef.current.emit('driver:offline', { driverId });
      }
      return;
    }
    if (socketRef.current?.connected) {
      socketRef.current.emit('driver:register', { driverId, vehicleType: 'SEDAN' });
      socketRef.current.emit('driver:location', {
        driverId,
        lat: driverPos.lat,
        lng: driverPos.lng,
        heading: driverHeading,
        vehicleType: 'SEDAN',
        activeOrderId: activeTrip?.id || null,
        isSimulator: true,
        timestamp: Date.now(),
      });
    }
    const timer = setInterval(() => {
      if (socketRef.current?.connected) {
        socketRef.current.emit('driver:location', {
          driverId,
          lat: driverPos.lat,
          lng: driverPos.lng,
          heading: driverHeading,
          vehicleType: 'SEDAN',
          activeOrderId: activeTrip?.id || null,
          isSimulator: true,
          timestamp: Date.now(),
        });
      }
    }, 500);
    return () => clearInterval(timer);
  }, [authReady, online, driverId, driverPos, driverHeading, activeTrip?.id]);

  // Slowly and smoothly move driver marker at constant speed when stage is EN_ROUTE or IN_PROGRESS
  useEffect(() => {
    if (!activeTrip || (tripStage !== 'EN_ROUTE' && tripStage !== 'IN_PROGRESS')) return;
    const targetLat = tripStage === 'EN_ROUTE' ? activeTrip.pickupLat : activeTrip.dropoffLat;
    const targetLng = tripStage === 'EN_ROUTE' ? activeTrip.pickupLng : activeTrip.dropoffLng;

    const initialDist = Math.hypot(targetLat - driverPos.lat, targetLng - driverPos.lng);
    // ~60 seconds (120 ticks at 500ms) for a full leg, slow and steady
    const stepSize = Math.max(initialDist / 120, 0.00008);

    const timer = setInterval(() => {
      setDriverPos((prev) => {
        const dLat = targetLat - prev.lat;
        const dLng = targetLng - prev.lng;
        const dist = Math.hypot(dLat, dLng);
        if (dist <= stepSize || dist < 0.00015) {
          return { lat: targetLat, lng: targetLng };
        }
        setDriverHeading(computeHeading(prev.lat, prev.lng, targetLat, targetLng));
        const ratio = stepSize / dist;
        return {
          lat: prev.lat + dLat * ratio,
          lng: prev.lng + dLng * ratio,
        };
      });
    }, 500);
    return () => clearInterval(timer);
  }, [activeTrip?.id, tripStage]);

  // Poll API Gateway for incoming ride/courier orders
  useEffect(() => {
    if (!online || activeTrip || !token) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/orders`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          localStorage.removeItem('ridebook_driver_token');
          setToken('');
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : data.orders || [];
        const pending = list.find(
          (o) =>
            o.status === 'PLACED' ||
            o.status === 'DISPATCHING' ||
            o.status === 'CREATED' ||
            o.status === 'DRIVER_ASSIGNED'
        );
        if (pending) {
          setOffer({
            id: pending.id,
            type: pending.orderType || pending.order_type || 'RIDE',
            rider: pending.riderName || 'Rider',
            rating: '4.9',
            pickup: pending.pickupAddress || pending.pickup_address || 'Jaipur',
            dropoff: pending.dropoffAddress || pending.dropoff_address || 'Ajmer',
            pickupLat: pending.pickupLat ?? pending.pickup_lat ?? 26.9124,
            pickupLng: pending.pickupLng ?? pending.pickup_lng ?? 75.7873,
            dropoffLat: pending.dropoffLat ?? pending.dropoff_lat ?? 26.4499,
            dropoffLng: pending.dropoffLng ?? pending.dropoff_lng ?? 74.6399,
            fare: pending.fareAmount ?? pending.fare_amount ?? pending.fare ?? 150,
            distance: 'Live',
          });
        }
      } catch {
        // Ignore when offline
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [online, activeTrip, token]);

  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const carMarkerRef = useRef(null);
  const routeLineRef = useRef(null);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current).setView([DEFAULT_DRIVER_POS.lat, DEFAULT_DRIVER_POS.lng], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    carMarkerRef.current = L.marker([DEFAULT_DRIVER_POS.lat, DEFAULT_DRIVER_POS.lng], {
      icon: createCarIcon(),
    })
      .bindPopup('Your Vehicle (BR 01 AB 4821)')
      .addTo(map);

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update car marker & route polyline on map when driverPos or activeTrip changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (carMarkerRef.current) {
      carMarkerRef.current.setLatLng([driverPos.lat, driverPos.lng]);
    }
    if (routeLineRef.current) {
      routeLineRef.current.remove();
      routeLineRef.current = null;
    }
    const trip = activeTrip || offer;
    if (trip) {
      routeLineRef.current = L.polyline(
        [
          [driverPos.lat, driverPos.lng],
          [trip.pickupLat, trip.pickupLng],
          [trip.dropoffLat, trip.dropoffLng],
        ],
        { color: '#141414', weight: 4, opacity: 0.85 }
      ).addTo(map);
    }
  }, [driverPos, activeTrip, offer]);

  async function handleAcceptOffer() {
    if (!offer) return;
    try {
      await fetch(`${API_BASE}/orders/${offer.id}/assign-driver`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ driverId }),
      });
    } catch {
      // Ignore if offline
    }
    setActiveTrip(offer);
    setOffer(null);
    setTripStage('EN_ROUTE');
  }

  function handleDeclineOffer() {
    setOffer(null);
  }

  async function updateOrderStage(nextStage, targetStatus) {
    if (!activeTrip) return;
    setTripStage(nextStage);
    try {
      await fetch(`${API_BASE}/orders/${activeTrip.id}/transition`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ targetStatus }),
      });
    } catch {
      // Ignore if offline
    }
  }

  async function handleCompleteTrip() {
    if (!activeTrip) return;
    try {
      await fetch(`${API_BASE}/orders/${activeTrip.id}/transition`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ targetStatus: 'DELIVERED' }),
      });
    } catch {
      // Ignore if offline
    }
    setEarnings((e) => e + activeTrip.fare);
    setCompletedTrips((prev) => [
      {
        id: activeTrip.id,
        route: `${activeTrip.pickup.split(',')[0]} → ${activeTrip.dropoff.split(',')[0]}`,
        fare: activeTrip.fare,
        time: 'Just now',
      },
      ...prev,
    ]);
    setActiveTrip(null);
    setTripStage('IDLE');
  }

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white border-b border-neutral-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-black text-white flex items-center justify-center">
              <Car className="w-4 h-4" />
            </span>
            <span className="text-lg font-bold tracking-tight">RideBook Driver</span>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-neutral-100 text-sm font-semibold">
              <IndianRupee className="w-3.5 h-3.5 text-amber-900" />
              <span>{earnings} today</span>
            </div>

            <button
              type="button"
              onClick={() => setOnline((o) => !o)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
                online
                  ? 'bg-black text-white hover:bg-neutral-800'
                  : 'bg-neutral-200 text-neutral-700 hover:bg-neutral-300'
              }`}
            >
              <Power className="w-4 h-4" />
              <span>{online ? 'Online' : 'Offline'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1">
        {/* Left Controls */}
        <div className="lg:col-span-4 space-y-4">
          {/* Incoming Offer */}
          {online && offer && !activeTrip && (
            <div className="rounded-2xl bg-white border border-neutral-200 p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-900/10 text-amber-900">
                  New {offer.type} Request
                </span>
                <span className="text-lg font-bold text-neutral-900">₹{offer.fare}</span>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-neutral-900">{offer.rider}</span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-600">
                  <Star className="w-3.5 h-3.5 text-amber-600 fill-amber-600" />
                  {offer.rating} · {offer.distance}
                </span>
              </div>

              <div className="space-y-2 text-xs text-neutral-600 bg-neutral-50 p-3.5 rounded-xl border border-neutral-200">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-black shrink-0" />
                  <span className="font-medium text-neutral-900">{offer.pickup}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-black shrink-0" />
                  <span className="font-medium text-neutral-900">{offer.dropoff}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleDeclineOffer}
                  className="py-3 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-900 text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Decline</span>
                </button>
                <button
                  type="button"
                  onClick={handleAcceptOffer}
                  className="py-3 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Accept</span>
                </button>
              </div>
            </div>
          )}

          {/* Active Trip */}
          {activeTrip && (
            <div className="rounded-2xl bg-neutral-900 text-white p-5 shadow-lg space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-800/40 text-amber-200">
                  {tripStage.replace('_', ' ')}
                </span>
                <span className="text-base font-bold">₹{activeTrip.fare}</span>
              </div>

              <div>
                <p className="text-base font-bold">{activeTrip.rider}</p>
                <p className="text-xs text-neutral-400 mt-1 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" />
                  {tripStage === 'IN_PROGRESS' ? activeTrip.dropoff : activeTrip.pickup}
                </p>
              </div>

              {tripStage === 'EN_ROUTE' && (
                <button
                  type="button"
                  onClick={() => updateOrderStage('ARRIVED', 'PREPARING_OR_ENROUTE')}
                  className="w-full py-3 rounded-xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors"
                >
                  Arrived at Pickup
                </button>
              )}
              {tripStage === 'ARRIVED' && (
                <button
                  type="button"
                  onClick={() => updateOrderStage('IN_PROGRESS', 'PICKED_UP')}
                  className="w-full py-3 rounded-xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors flex items-center justify-center gap-2"
                >
                  <Navigation className="w-4 h-4" />
                  <span>Start Trip</span>
                </button>
              )}
              {tripStage === 'IN_PROGRESS' && (
                <button
                  type="button"
                  onClick={handleCompleteTrip}
                  className="w-full py-3 rounded-xl bg-emerald-500 text-white text-sm font-semibold hover:bg-emerald-600 transition-colors"
                >
                  Complete Trip
                </button>
              )}
            </div>
          )}

          {!offer && !activeTrip && (
            <div className="rounded-2xl bg-white border border-neutral-200 p-5 text-center space-y-2">
              <p className="text-sm font-bold text-neutral-900">
                {online ? 'Looking for nearby rides...' : 'You are currently offline'}
              </p>
              <p className="text-xs text-neutral-500">
                {online
                  ? 'Stay in high-demand areas like Jaipur & Udaipur.'
                  : 'Go online to start receiving ride requests.'}
              </p>
              {online && (
                <button
                  type="button"
                  onClick={() => setOffer(SAMPLE_OFFER)}
                  className="mt-2 px-4 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-xs font-semibold text-neutral-900 transition-colors"
                >
                  Simulate New Request
                </button>
              )}
            </div>
          )}

          {/* Recent Trips */}
          <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-3">
            <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
              <Clock className="w-4 h-4" /> Recent Trips
            </h2>
            <div className="divide-y divide-neutral-100">
              {completedTrips.map((t) => (
                <div key={t.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-neutral-900">{t.route}</p>
                    <p className="text-neutral-400">{t.time}</p>
                  </div>
                  <span className="font-bold text-neutral-900">₹{t.fare}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Map */}
        <div className="lg:col-span-8">
          <div className="w-full h-full min-h-[460px] lg:min-h-[580px] rounded-2xl overflow-hidden border border-neutral-200 shadow-sm">
            <div ref={mapElRef} className="w-full h-full min-h-[460px] lg:min-h-[580px]" />
          </div>
        </div>
      </main>
    </div>
  );
}
