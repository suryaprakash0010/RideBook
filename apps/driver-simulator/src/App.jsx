import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { io } from 'socket.io-client';
import {
  Power,
  Navigation,
  MapPin,
  CheckCircle2,
  XCircle,
  IndianRupee,
  Clock,
  Star,
  Plus,
  Minus,
  LocateFixed,
  Compass,
} from 'lucide-react';
import SmoothButton from './components/SmoothButton';
import ToastContainer from './components/ToastContainer';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:4011';
const DRIVER_ID = 'driver-1';
const OFFER_TTL_MS = 15000;

const RAJASTHAN_HUBS = [
  { id: 'jaipur', name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
  { id: 'ajmer', name: 'Ajmer', lat: 26.4499, lng: 74.6399 },
  { id: 'bhilwara', name: 'Bhilwara', lat: 25.3407, lng: 74.6313 },
  { id: 'chittorgarh', name: 'Chittorgarh', lat: 24.8887, lng: 74.6269 },
  { id: 'udaipur', name: 'Udaipur', lat: 24.5854, lng: 73.7125 },
  { id: 'jodhpur', name: 'Jodhpur', lat: 26.2389, lng: 73.0243 },
];

const DEFAULT_DRIVER_POS = { lat: RAJASTHAN_HUBS[0].lat, lng: RAJASTHAN_HUBS[0].lng };

const SAMPLE_OFFER = {
  id: 'sample-order-1',
  type: 'RIDE',
  rider: 'Demo Rider',
  rating: '4.9',
  pickup: 'MI Road, Jaipur',
  dropoff: 'Station Road, Ajmer',
  pickupLat: 26.9124,
  pickupLng: 75.7873,
  dropoffLat: 26.4499,
  dropoffLng: 74.6399,
  fare: 1280,
  distance: '132 km',
};

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDuration(minutes) {
  const mins = Math.max(1, Math.round(minutes));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function formatInr(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function formatTripTime(iso) {
  if (!iso) return 'Just now';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Recent';
  }
}

function computeHeading(fromLat, fromLng, toLat, toLng) {
  const dLat = toLat - fromLat;
  const dLng = toLng - fromLng;
  if (Math.abs(dLat) < 1e-7 && Math.abs(dLng) < 1e-7) return 0;
  const rad = Math.atan2(dLng, dLat);
  return ((rad * 180) / Math.PI + 360) % 360;
}

function createCarIcon(heading = 0) {
  return L.divIcon({
    className: 'driver-car-marker',
    html: `
      <div class="driver-car-rotator" style="transform: rotate(${heading}deg);width:38px;height:38px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 4px 8px rgba(0,0,0,0.32));transition:transform 250ms linear;">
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

function createPinIcon(type, label) {
  const isPickup = type === 'pickup';
  const shape = isPickup
    ? `<span style="width:13px;height:13px;border-radius:9999px;background:#000;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.35);"><span style="width:5px;height:5px;border-radius:9999px;background:#fff;"></span></span>`
    : `<span style="width:13px;height:13px;border-radius:2px;background:#000;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.35);"><span style="width:5px;height:5px;background:#fff;"></span></span>`;
  const prefix = isPickup ? 'Pickup' : 'Dropoff';
  const shortLabel = label ? String(label).split(',')[0] : prefix;
  return L.divIcon({
    className: 'driver-pin-marker',
    html: `
      <div style="display:flex;align-items:center;gap:6px;transform:translate(-6px,-6px);">
        ${shape}
        <span style="background:#fff;color:#141414;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:600;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.14);border:1px solid #e5e5e5;">
          ${prefix}: ${shortLabel}
        </span>
      </div>
    `,
    iconSize: [16, 16],
    iconAnchor: [6, 6],
  });
}

function mapStatusToStage(status) {
  if (status === 'PICKED_UP') return 'IN_PROGRESS';
  if (status === 'PREPARING_OR_ENROUTE') return 'ARRIVED';
  if (status === 'ACCEPTED') return 'EN_ROUTE';
  return 'IDLE';
}

export default function App() {
  const [online, setOnline] = useState(true);
  const [selectedHubId, setSelectedHubId] = useState(
    () => localStorage.getItem('ridebook_driver_hub') || 'jaipur'
  );
  const [earnings, setEarnings] = useState(0);
  const [offer, setOffer] = useState(null);
  const [offerNowMs, setOfferNowMs] = useState(() => Date.now());
  const [activeTrip, setActiveTrip] = useState(null);
  const [tripStage, setTripStage] = useState('IDLE'); // IDLE | EN_ROUTE | ARRIVED | IN_PROGRESS
  const [driverPos, setDriverPos] = useState(() => {
    const savedHub = localStorage.getItem('ridebook_driver_hub') || 'jaipur';
    const hub = RAJASTHAN_HUBS.find((h) => h.id === savedHub) || RAJASTHAN_HUBS[0];
    return { lat: hub.lat, lng: hub.lng };
  });
  const [driverHeading, setDriverHeading] = useState(0);
  const [completedTrips, setCompletedTrips] = useState([]);
  const [toasts, setToasts] = useState([]);

  const [token, setToken] = useState(() => localStorage.getItem('ridebook_driver_token') || '');
  const [driverId, setDriverId] = useState(() => localStorage.getItem('ridebook_driver_id') || DRIVER_ID);
  const [authReady, setAuthReady] = useState(false);

  const socketRef = useRef(null);
  const driverPosRef = useRef(driverPos);
  const driverHeadingRef = useRef(driverHeading);
  const onlineRef = useRef(online);
  const activeTripRef = useRef(activeTrip);
  const toastTimersRef = useRef(new Map());
  const declinedOfferIdsRef = useRef(new Set());

  driverPosRef.current = driverPos;
  driverHeadingRef.current = driverHeading;
  onlineRef.current = online;
  activeTripRef.current = activeTrip;

  const dismissToast = useCallback((id) => {
    const timers = toastTimersRef.current.get(id);
    if (timers) {
      if (timers.fadeTimer) clearTimeout(timers.fadeTimer);
      if (timers.removeTimer) clearTimeout(timers.removeTimer);
    }
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    const removeTimer = setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 280);
    toastTimersRef.current.set(id, { removeTimer });
  }, []);

  const addToast = useCallback(
    (title, message = '', type = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, message, type, leaving: false }]);
      const fadeTimer = setTimeout(() => {
        dismissToast(id);
      }, 4000);
      toastTimersRef.current.set(id, { fadeTimer });
    },
    [dismissToast]
  );

  // Authenticate driver account for API Gateway calls (and validate cached token against DB)
  useEffect(() => {
    let cancelled = false;
    async function authenticateDriver() {
      try {
        if (token && driverId !== DRIVER_ID) {
          const meRes = await fetch(`${API_BASE}/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (meRes.ok) {
            const meData = await meRes.json().catch(() => ({}));
            if (meData?.user?.id && !cancelled) {
              if (meData.user.id !== driverId) {
                localStorage.setItem('ridebook_driver_id', meData.user.id);
                setDriverId(meData.user.id);
              }
              setAuthReady(true);
              return;
            }
          } else if (meRes.status === 401) {
            localStorage.removeItem('ridebook_driver_token');
            localStorage.removeItem('ridebook_driver_id');
          } else {
            if (!cancelled) setAuthReady(true);
            return;
          }
        }

        const password = 'Password123!';
        const savedEmail = localStorage.getItem('ridebook_driver_email') || 'driver-sim@ridebook.local';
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

  // Sync real earnings, completed trips, and restore any active trip from backend
  const syncDriverOrders = useCallback(async () => {
    if (!token) return;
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

      const todayKey = new Date().toDateString();
      const delivered = list.filter((o) => o.status === 'DELIVERED');
      const todaysTotal = delivered
        .filter((o) => new Date(o.updated_at || o.updatedAt || o.created_at || o.createdAt).toDateString() === todayKey)
        .reduce((sum, o) => sum + Number(o.fare_amount ?? o.fareAmount ?? 0), 0);

      setEarnings(Number(todaysTotal.toFixed(2)));
      setCompletedTrips(
        delivered.slice(0, 15).map((o) => ({
          id: o.id,
          type: o.order_type || o.orderType || 'RIDE',
          route: `${String(o.pickup_address || o.pickupAddress || 'Pickup').split(',')[0]} → ${String(o.dropoff_address || o.dropoffAddress || 'Dropoff').split(',')[0]}`,
          fare: Number(o.fare_amount ?? o.fareAmount ?? 0),
          time: formatTripTime(o.updated_at || o.updatedAt || o.created_at || o.createdAt),
        }))
      );

      // Restore active in-progress trip if page was refreshed
      const inProgress = list.find((o) =>
        ['ACCEPTED', 'PREPARING_OR_ENROUTE', 'PICKED_UP'].includes(o.status)
      );
      if (inProgress) {
        setActiveTrip((prev) =>
          prev || {
            id: inProgress.id,
            type: inProgress.order_type || inProgress.orderType || 'RIDE',
            rider: 'Rider',
            rating: '4.9',
            pickup: inProgress.pickup_address || inProgress.pickupAddress || 'Pickup',
            dropoff: inProgress.dropoff_address || inProgress.dropoffAddress || 'Dropoff',
            pickupLat: inProgress.pickup_lat ?? inProgress.pickupLat ?? DEFAULT_DRIVER_POS.lat,
            pickupLng: inProgress.pickup_lng ?? inProgress.pickupLng ?? DEFAULT_DRIVER_POS.lng,
            dropoffLat: inProgress.dropoff_lat ?? inProgress.dropoffLat ?? DEFAULT_DRIVER_POS.lat,
            dropoffLng: inProgress.dropoff_lng ?? inProgress.dropoffLng ?? DEFAULT_DRIVER_POS.lng,
            fare: Number(inProgress.fare_amount ?? inProgress.fareAmount ?? 0),
          }
        );
        setTripStage((prev) => (prev === 'IDLE' ? mapStatusToStage(inProgress.status) : prev));
      }
    } catch {
      // Ignore network errors while offline
    }
  }, [token]);

  useEffect(() => {
    syncDriverOrders();
  }, [syncDriverOrders]);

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
          activeOrderId: activeTripRef.current?.id || null,
          isSimulator: true,
          timestamp: Date.now(),
        });
      }
    });
    socket.on('driver:offer', (incoming) => {
      if (!incoming || activeTripRef.current) return;
      if (declinedOfferIdsRef.current.has(incoming.orderId)) return;
      const expiresAt = incoming.expiresAt && incoming.expiresAt > Date.now()
        ? incoming.expiresAt
        : Date.now() + OFFER_TTL_MS;
      setOfferNowMs(Date.now());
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
        fare: Number(incoming.fareAmount || 150),
        distance: incoming.roadDistanceKm ? `${incoming.roadDistanceKm} km` : 'Live',
        expiresAt,
      });
      addToast('New request received', `${incoming.pickup?.address || 'Pickup'} → ${incoming.dropoff?.address || 'Dropoff'}`, 'info');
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
  }, [authReady, driverId, addToast]);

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

  // Smoothly move driver marker at steady speed during EN_ROUTE or IN_PROGRESS
  useEffect(() => {
    if (!activeTrip || (tripStage !== 'EN_ROUTE' && tripStage !== 'IN_PROGRESS')) return;
    const targetLat = tripStage === 'EN_ROUTE' ? activeTrip.pickupLat : activeTrip.dropoffLat;
    const targetLng = tripStage === 'EN_ROUTE' ? activeTrip.pickupLng : activeTrip.dropoffLng;

    const initialDist = Math.hypot(targetLat - driverPosRef.current.lat, targetLng - driverPosRef.current.lng);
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

  // Poll API Gateway as fallback for incoming assigned orders
  useEffect(() => {
    if (!online || activeTrip || !token) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/orders`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : data.orders || [];
        const pending = list.find(
          (o) =>
            !declinedOfferIdsRef.current.has(o.id) &&
            (o.status === 'PLACED' || o.status === 'DISPATCHING' || o.status === 'CREATED')
        );
        if (pending && !offer) {
          setOfferNowMs(Date.now());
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
            fare: Number(pending.fareAmount ?? pending.fare_amount ?? pending.fare ?? 150),
            distance: 'Live',
            expiresAt: Date.now() + OFFER_TTL_MS,
          });
        }
      } catch {
        // Ignore when offline
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [online, activeTrip, token, offer]);

  const handleDeclineOffer = useCallback(
    async (reason = 'DECLINED') => {
      if (!offer) return;
      const currentOffer = offer;
      declinedOfferIdsRef.current.add(currentOffer.id);
      setOffer(null);

      if (currentOffer.id !== 'sample-order-1') {
        try {
          await fetch(`${API_BASE}/dispatch/offers/${currentOffer.id}/decline`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ driverId }),
          });
        } catch {
          // Ignore network errors
        }
      }

      addToast(
        reason === 'TIMEOUT' ? 'Offer expired' : 'Offer declined',
        reason === 'TIMEOUT'
          ? 'Request timed out after 15 seconds.'
          : 'Looking for the next nearby request.',
        'info'
      );
    },
    [offer, driverId, addToast]
  );

  // Live 15s countdown timer for incoming offer
  useEffect(() => {
    if (!offer?.expiresAt) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setOfferNowMs(now);
      if (now >= offer.expiresAt) {
        clearInterval(timer);
        handleDeclineOffer('TIMEOUT');
      }
    }, 200);
    return () => clearInterval(timer);
  }, [offer?.id, offer?.expiresAt, handleDeclineOffer]);

  // Map setup and markers
  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const carMarkerRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const dropoffMarkerRef = useRef(null);
  const routeLineRef = useRef(null);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current, { zoomControl: false }).setView(
      [driverPosRef.current.lat, driverPosRef.current.lng],
      13
    );
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    carMarkerRef.current = L.marker([driverPosRef.current.lat, driverPosRef.current.lng], {
      icon: createCarIcon(0),
      zIndexOffset: 500,
    })
      .bindPopup('Your Vehicle (RJ 14 RB 4821)')
      .addTo(map);

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      carMarkerRef.current = null;
      pickupMarkerRef.current = null;
      dropoffMarkerRef.current = null;
      routeLineRef.current = null;
    };
  }, []);

  // Update car marker, heading, pickup/dropoff pins, and route polyline
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (carMarkerRef.current) {
      carMarkerRef.current.setLatLng([driverPos.lat, driverPos.lng]);
      const el = carMarkerRef.current.getElement();
      const rotator = el?.querySelector('.driver-car-rotator');
      if (rotator) {
        rotator.style.transform = `rotate(${driverHeading}deg)`;
      }
    }

    if (routeLineRef.current) {
      routeLineRef.current.remove();
      routeLineRef.current = null;
    }
    if (pickupMarkerRef.current) {
      pickupMarkerRef.current.remove();
      pickupMarkerRef.current = null;
    }
    if (dropoffMarkerRef.current) {
      dropoffMarkerRef.current.remove();
      dropoffMarkerRef.current = null;
    }

    const trip = activeTrip || offer;
    if (trip) {
      pickupMarkerRef.current = L.marker([trip.pickupLat, trip.pickupLng], {
        icon: createPinIcon('pickup', trip.pickup),
      }).addTo(map);

      dropoffMarkerRef.current = L.marker([trip.dropoffLat, trip.dropoffLng], {
        icon: createPinIcon('dropoff', trip.dropoff),
      }).addTo(map);

      const coords =
        tripStage === 'IN_PROGRESS'
          ? [
              [driverPos.lat, driverPos.lng],
              [trip.dropoffLat, trip.dropoffLng],
            ]
          : [
              [driverPos.lat, driverPos.lng],
              [trip.pickupLat, trip.pickupLng],
              [trip.dropoffLat, trip.dropoffLng],
            ];

      routeLineRef.current = L.polyline(coords, {
        color: tripStage === 'IN_PROGRESS' ? '#16a34a' : '#141414',
        weight: 4,
        opacity: 0.88,
      }).addTo(map);
    }
  }, [driverPos, driverHeading, activeTrip, offer, tripStage]);

  // Fit bounds when a new offer or active trip appears
  useEffect(() => {
    const map = mapRef.current;
    const trip = activeTrip || offer;
    if (!map || !trip) return;
    const bounds = L.latLngBounds([
      [driverPosRef.current.lat, driverPosRef.current.lng],
      [trip.pickupLat, trip.pickupLng],
      [trip.dropoffLat, trip.dropoffLng],
    ]);
    map.fitBounds(bounds, { padding: [55, 55], maxZoom: 13 });
  }, [activeTrip?.id, offer?.id]);

  function handleHubChange(hubId) {
    if (activeTrip) {
      addToast('Trip in progress', 'Complete your current trip before switching hubs.', 'info');
      return;
    }
    const hub = RAJASTHAN_HUBS.find((h) => h.id === hubId);
    if (!hub) return;
    setSelectedHubId(hub.id);
    localStorage.setItem('ridebook_driver_hub', hub.id);
    setDriverPos({ lat: hub.lat, lng: hub.lng });
    setDriverHeading(0);
    mapRef.current?.setView([hub.lat, hub.lng], 13, { animate: true });
    addToast('Hub updated', `Repositioned to ${hub.name} Hub.`, 'success');
  }

  function handleToggleOnline() {
    const next = !online;
    setOnline(next);
    if (!next) {
      setOffer(null);
      addToast('You are offline', 'Removed from active dispatch.', 'info');
    } else {
      addToast('You are online', 'Ready to receive ride & courier requests.', 'success');
    }
  }

  async function handleAcceptOffer() {
    if (!offer) return;
    const accepted = offer;
    if (accepted.id !== 'sample-order-1') {
      try {
        let res = await fetch(`${API_BASE}/dispatch/offers/${accepted.id}/accept`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ driverId }),
        });
        if (res.status === 404) {
          res = await fetch(`${API_BASE}/orders/${accepted.id}/assign-driver`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ driverId }),
          });
        }
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          if (res.status === 401) {
            localStorage.removeItem('ridebook_driver_token');
            localStorage.removeItem('ridebook_driver_id');
            setToken('');
          }
          addToast('Could not accept ride', errBody.message || `Server error (${res.status})`, 'error');
          return;
        }
      } catch {
        addToast('Connection error', 'Backend API is unreachable.', 'error');
        return;
      }
    }
    setActiveTrip(accepted);
    setOffer(null);
    setTripStage('EN_ROUTE');
    addToast('Ride accepted', `Heading to pickup at ${accepted.pickup}.`, 'success');
  }

  async function updateOrderStage(nextStage, targetStatus) {
    if (!activeTrip) return;
    if (activeTrip.id !== 'sample-order-1') {
      try {
        const res = await fetch(`${API_BASE}/orders/${activeTrip.id}/transition`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ targetStatus }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          addToast('Status update failed', errBody.message || `Error (${res.status})`, 'error');
          return;
        }
      } catch {
        addToast('Connection error', 'Could not reach order service.', 'error');
        return;
      }
    }
    setTripStage(nextStage);
    if (nextStage === 'ARRIVED') {
      addToast('Arrived at pickup', 'Waiting for rider to board.', 'info');
    } else if (nextStage === 'IN_PROGRESS') {
      addToast('Trip started', `En route to ${activeTrip.dropoff}.`, 'success');
    }
  }

  async function handleCompleteTrip() {
    if (!activeTrip) return;
    const finishedTrip = activeTrip;
    if (finishedTrip.id !== 'sample-order-1') {
      try {
        const res = await fetch(`${API_BASE}/orders/${finishedTrip.id}/transition`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ targetStatus: 'DELIVERED' }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          addToast('Could not complete trip', errBody.message || `Error (${res.status})`, 'error');
          return;
        }
      } catch {
        addToast('Connection error', 'Could not reach order service.', 'error');
        return;
      }
    }
    setEarnings((e) => Number((e + Number(finishedTrip.fare || 0)).toFixed(2)));
    setCompletedTrips((prev) => [
      {
        id: finishedTrip.id,
        type: finishedTrip.type || 'RIDE',
        route: `${String(finishedTrip.pickup).split(',')[0]} → ${String(finishedTrip.dropoff).split(',')[0]}`,
        fare: finishedTrip.fare,
        time: 'Just now',
      },
      ...prev,
    ]);
    setActiveTrip(null);
    setTripStage('IDLE');
    addToast('Trip completed', `Earned ${formatInr(finishedTrip.fare)}!`, 'success');
    syncDriverOrders();
  }

  const offerMetrics = useMemo(() => {
    if (!offer) return null;
    const toPickupKm = Number(
      (haversineKm(driverPos.lat, driverPos.lng, offer.pickupLat, offer.pickupLng) * 1.22).toFixed(1)
    );
    const tripKm = Number(
      (haversineKm(offer.pickupLat, offer.pickupLng, offer.dropoffLat, offer.dropoffLng) * 1.22).toFixed(1)
    );
    const remainingMs = Math.max(0, (offer.expiresAt || Date.now()) - offerNowMs);
    const remainingSec = Math.ceil(remainingMs / 1000);
    const progressPct = Math.max(0, Math.min(100, (remainingMs / OFFER_TTL_MS) * 100));
    return { toPickupKm, tripKm, remainingSec, progressPct };
  }, [offer, driverPos.lat, driverPos.lng, offerNowMs]);

  const activeStageMetrics = useMemo(() => {
    if (!activeTrip) return null;
    const targetLat = tripStage === 'IN_PROGRESS' ? activeTrip.dropoffLat : activeTrip.pickupLat;
    const targetLng = tripStage === 'IN_PROGRESS' ? activeTrip.dropoffLng : activeTrip.pickupLng;
    const km = Number((haversineKm(driverPos.lat, driverPos.lng, targetLat, targetLng) * 1.22).toFixed(1));
    const speedKmh = km > 40 ? 58 : 32;
    const etaLabel = formatDuration((km / speedKmh) * 60);
    return { km, etaLabel };
  }, [activeTrip, tripStage, driverPos.lat, driverPos.lng]);

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white border-b border-neutral-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img
              src="/logo.png"
              alt="RideBook"
              className="h-7 w-auto object-contain shrink-0"
            />
            <span className="text-lg font-bold tracking-tight">RideBook Driver</span>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
            {/* Hub Quick-Teleport Selector */}
            <div className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-neutral-100 text-xs font-semibold text-neutral-800">
              <Compass className="w-3.5 h-3.5 text-neutral-600" />
              <select
                value={selectedHubId}
                disabled={Boolean(activeTrip)}
                onChange={(e) => handleHubChange(e.target.value)}
                aria-label="Driver starting hub"
                className="bg-transparent focus:outline-none cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {RAJASTHAN_HUBS.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} Hub
                  </option>
                ))}
              </select>
            </div>

            <div className="hidden sm:flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-neutral-100 text-sm font-semibold">
              <IndianRupee className="w-3.5 h-3.5 text-amber-900" />
              <span>{Number(earnings || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} today</span>
            </div>

            <SmoothButton
              type="button"
              showLoader={false}
              onClick={handleToggleOnline}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold ${
                online
                  ? 'bg-black text-white hover:bg-neutral-800'
                  : 'bg-neutral-200 text-neutral-700 hover:bg-neutral-300'
              }`}
            >
              <Power className="w-4 h-4" />
              <span>{online ? 'Online' : 'Offline'}</span>
            </SmoothButton>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1">
        {/* Left Controls */}
        <div className="lg:col-span-4 space-y-4">
          {/* Incoming Offer with 15s Countdown */}
          {online && offer && !activeTrip && (
            <div className="rb-panel-in relative overflow-hidden rounded-2xl bg-white border border-neutral-200 p-5 shadow-md space-y-4">
              {/* Countdown progress bar */}
              <div className="absolute top-0 left-0 right-0 h-1 bg-neutral-100">
                <div
                  className="h-full bg-amber-600 transition-all duration-200 ease-linear"
                  style={{ width: `${offerMetrics?.progressPct ?? 100}%` }}
                />
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-900/10 text-amber-900">
                  New {offer.type} · {offerMetrics?.remainingSec ?? 15}s
                </span>
                <span className="text-lg font-bold text-neutral-900">{formatInr(offer.fare)}</span>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-neutral-900">{offer.rider}</span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-600">
                  <Star className="w-3.5 h-3.5 text-amber-600 fill-amber-600" />
                  {offer.rating} · {offerMetrics?.toPickupKm ?? 0} km away · {offerMetrics?.tripKm ?? 0} km trip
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
                <SmoothButton
                  type="button"
                  onClick={() => handleDeclineOffer('DECLINED')}
                  className="w-full py-3 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-900 text-sm font-semibold flex items-center justify-center gap-1.5"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Decline</span>
                </SmoothButton>
                <SmoothButton
                  type="button"
                  onClick={handleAcceptOffer}
                  className="w-full py-3 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Accept</span>
                </SmoothButton>
              </div>
            </div>
          )}

          {/* Active Trip */}
          {activeTrip && (() => {
            const stageIndex = tripStage === 'IN_PROGRESS' ? 3 : tripStage === 'ARRIVED' ? 2 : 1;
            const stageSubtitle =
              tripStage === 'ARRIVED'
                ? 'At pickup · Waiting for rider'
                : tripStage === 'IN_PROGRESS'
                  ? `${activeStageMetrics?.km ?? 0} km · ~${activeStageMetrics?.etaLabel ?? 'Live'} to dropoff`
                  : `${activeStageMetrics?.km ?? 0} km · ~${activeStageMetrics?.etaLabel ?? 'Live'} to pickup`;

            return (
              <div className="rb-panel-in rounded-2xl bg-neutral-900 text-white p-5 shadow-lg space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-800/40 text-amber-200">
                    {tripStage.replace('_', ' ')}
                  </span>
                  <span className="text-base font-bold">{formatInr(activeTrip.fare)}</span>
                </div>

                {/* 3-Step Driver Progress Bar */}
                <div className="grid grid-cols-3 gap-1.5">
                  {['En Route', 'At Pickup', 'In Progress'].map((label, idx) => {
                    const reached = stageIndex >= idx + 1;
                    return (
                      <div key={label} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full transition-colors duration-300 ${
                            reached ? 'bg-emerald-400' : 'bg-neutral-700'
                          }`}
                        />
                        <p
                          className={`text-[10px] font-medium text-center ${
                            reached ? 'text-white' : 'text-neutral-500'
                          }`}
                        >
                          {label}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-base font-bold">{activeTrip.rider}</p>
                    <span className="text-xs font-semibold text-emerald-300">{stageSubtitle}</span>
                  </div>
                  <p className="text-xs text-neutral-400 mt-1 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>{tripStage === 'IN_PROGRESS' ? activeTrip.dropoff : activeTrip.pickup}</span>
                  </p>
                </div>

                {tripStage === 'EN_ROUTE' && (
                  <SmoothButton
                    type="button"
                    onClick={() => updateOrderStage('ARRIVED', 'PREPARING_OR_ENROUTE')}
                    className="w-full py-3 rounded-xl bg-white text-black text-sm font-semibold hover:bg-neutral-200"
                  >
                    Arrived at Pickup
                  </SmoothButton>
                )}
                {tripStage === 'ARRIVED' && (
                  <SmoothButton
                    type="button"
                    onClick={() => updateOrderStage('IN_PROGRESS', 'PICKED_UP')}
                    className="w-full py-3 rounded-xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 flex items-center justify-center gap-2"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>Start Trip</span>
                  </SmoothButton>
                )}
                {tripStage === 'IN_PROGRESS' && (
                  <SmoothButton
                    type="button"
                    onClick={handleCompleteTrip}
                    className="w-full py-3 rounded-xl bg-emerald-500 text-white text-sm font-semibold hover:bg-emerald-600"
                  >
                    Complete Trip
                  </SmoothButton>
                )}
              </div>
            );
          })()}

          {!offer && !activeTrip && (
            <div className="rb-panel-in rounded-2xl bg-white border border-neutral-200 p-5 text-center space-y-2.5">
              <p className="text-sm font-bold text-neutral-900">
                {online ? 'Looking for nearby rides...' : 'You are currently offline'}
              </p>
              <p className="text-xs text-neutral-500">
                {online
                  ? 'Stay active in Jaipur, Ajmer, Bhilwara, Chittorgarh, Udaipur or Jodhpur.'
                  : 'Go online to start receiving ride & courier requests.'}
              </p>
              {online && (
                <SmoothButton
                  type="button"
                  onClick={() => {
                    setOfferNowMs(Date.now());
                    setOffer({ ...SAMPLE_OFFER, expiresAt: Date.now() + OFFER_TTL_MS });
                  }}
                  className="mt-1 px-4 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-xs font-semibold text-neutral-900"
                >
                  Simulate New Request
                </SmoothButton>
              )}
            </div>
          )}

          {/* Recent Trips */}
          <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                <Clock className="w-4 h-4" /> Recent Trips
              </h2>
              <span className="text-[11px] font-semibold text-neutral-500">
                {completedTrips.length} {completedTrips.length === 1 ? 'trip' : 'trips'}
              </span>
            </div>
            {completedTrips.length === 0 ? (
              <p className="text-xs text-neutral-500 py-3 text-center">No completed trips yet.</p>
            ) : (
              <div className="divide-y divide-neutral-100 max-h-60 overflow-y-auto pr-1">
                {completedTrips.map((t) => (
                  <div key={t.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between text-xs gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-neutral-900 truncate">{t.route}</p>
                      <p className="text-neutral-400">
                        {t.type} · {t.time}
                      </p>
                    </div>
                    <span className="font-bold text-neutral-900 shrink-0">{formatInr(t.fare)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Map with Custom Controls */}
        <div className="lg:col-span-8">
          <div className="relative w-full h-full min-h-[460px] lg:min-h-[580px] rounded-2xl overflow-hidden border border-neutral-200 shadow-sm">
            <div ref={mapElRef} className="w-full h-full min-h-[460px] lg:min-h-[580px]" />

            <div className="absolute bottom-5 right-4 z-[400] flex flex-col bg-white rounded-xl shadow-lg border border-neutral-200 overflow-hidden">
              <button
                type="button"
                onClick={() => mapRef.current?.setView([driverPos.lat, driverPos.lng], 13, { animate: true })}
                className="rb-btn-smooth p-2.5 hover:bg-neutral-100 text-neutral-900 border-b border-neutral-200"
                aria-label="Center on vehicle"
                title="Center on vehicle"
              >
                <LocateFixed className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                className="rb-btn-smooth p-2.5 hover:bg-neutral-100 text-neutral-900 border-b border-neutral-200"
                aria-label="Zoom in"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                className="rb-btn-smooth p-2.5 hover:bg-neutral-100 text-neutral-900"
                aria-label="Zoom out"
              >
                <Minus className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </main>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
