import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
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

const DEFAULT_DRIVER_POS = { lat: 26.9124, lng: 75.7873 };

const SAMPLE_OFFER = {
  id: 'ORD-90412',
  type: 'RIDE',
  rider: 'Surya Prakash',
  rating: '4.9',
  pickup: 'MI Road, Jaipur',
  dropoff: 'Station Road, Ajmer',
  pickupLat: 26.9124,
  pickupLng: 75.7873,
  dropoffLat: 26.4499,
  dropoffLng: 74.6399,
  fare: 1280,
  distance: '135 km',
};

function createCarIcon() {
  return L.divIcon({
    className: 'driver-car-marker',
    html: `
      <div style="width:32px;height:32px;display:flex;align-items:center;justify-content:center;">
        <svg viewBox="0 0 36 36" width="30" height="30" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="8" y="4" width="20" height="28" rx="6" fill="#141414" stroke="#FFFFFF" stroke-width="2"/>
          <rect x="10.5" y="9" width="15" height="7" rx="2" fill="#FFFFFF"/>
          <rect x="11" y="21" width="14" height="5" rx="1.5" fill="#737373"/>
          <circle cx="11" cy="6" r="1.5" fill="#D4A373"/>
          <circle cx="25" cy="6" r="1.5" fill="#D4A373"/>
        </svg>
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

export default function App() {
  const [online, setOnline] = useState(true);
  const [earnings, setEarnings] = useState(1240);
  const [offer, setOffer] = useState(SAMPLE_OFFER);
  const [activeTrip, setActiveTrip] = useState(null);
  const [tripStage, setTripStage] = useState('IDLE'); // IDLE | EN_ROUTE | ARRIVED | IN_PROGRESS
  const [completedTrips, setCompletedTrips] = useState([
    { id: 'ORD-90388', route: 'Udaipur → Chittorgarh', fare: 1120, time: '1h ago' },
    { id: 'ORD-90341', route: 'Bhilwara → Jodhpur', fare: 1850, time: '3h ago' },
  ]);

  // Poll API Gateway for incoming ride/courier orders
  useEffect(() => {
    if (!online || activeTrip) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch('http://localhost:4000/api/orders');
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : data.orders || [];
        const pending = list.find((o) => o.status === 'DISPATCHING' || o.status === 'CREATED');
        if (pending) {
          setOffer({
            id: pending.id,
            type: pending.orderType || 'RIDE',
            rider: pending.riderName || 'Rider',
            rating: '4.9',
            pickup: pending.pickupAddress || 'Jaipur',
            dropoff: pending.dropoffAddress || 'Ajmer',
            pickupLat: pending.pickupLat || 26.9124,
            pickupLng: pending.pickupLng || 75.7873,
            dropoffLat: pending.dropoffLat || 26.4499,
            dropoffLng: pending.dropoffLng || 74.6399,
            fare: pending.fare || 150,
            distance: 'Live',
          });
        }
      } catch {
        // Ignore when offline
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [online, activeTrip]);

  const mapElRef = useRef(null);
  const mapRef = useRef(null);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current).setView([DEFAULT_DRIVER_POS.lat, DEFAULT_DRIVER_POS.lng], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    L.marker([DEFAULT_DRIVER_POS.lat, DEFAULT_DRIVER_POS.lng], {
      icon: createCarIcon(),
    })
      .bindPopup('Your Vehicle (BR 01 AB 4821)')
      .addTo(map);

    if (SAMPLE_OFFER) {
      L.polyline(
        [
          [SAMPLE_OFFER.pickupLat, SAMPLE_OFFER.pickupLng],
          [SAMPLE_OFFER.dropoffLat, SAMPLE_OFFER.dropoffLng],
        ],
        { color: '#141414', weight: 4, opacity: 0.85 }
      ).addTo(map);
    }

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  function handleAcceptOffer() {
    setActiveTrip(offer);
    setOffer(null);
    setTripStage('EN_ROUTE');
  }

  function handleDeclineOffer() {
    setOffer(null);
  }

  function handleCompleteTrip() {
    if (!activeTrip) return;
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
                  onClick={() => setTripStage('ARRIVED')}
                  className="w-full py-3 rounded-xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors"
                >
                  Arrived at Pickup
                </button>
              )}
              {tripStage === 'ARRIVED' && (
                <button
                  type="button"
                  onClick={() => setTripStage('IN_PROGRESS')}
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
