import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:4011';

const AppContext = createContext(null);

const INITIAL_NOTIFICATIONS = [];

const INITIAL_HISTORY = [];

export const PROMO_CATALOG = {
  RIDEBOOK100: {
    code: 'RIDEBOOK100',
    label: '100% off your next ride · Up to ₹30 off',
    discountType: 'PERCENT',
    value: 100,
    maxDiscount: 30,
  },
  RIDE100: {
    code: 'RIDE100',
    label: '₹100 off on rides above ₹250',
    discountType: 'FLAT',
    value: 100,
    minFare: 250,
  },
  JAIPUR20: {
    code: 'JAIPUR20',
    label: '20% off Rajasthan rides · Up to ₹60',
    discountType: 'PERCENT',
    value: 20,
    maxDiscount: 60,
  },
  WELCOME50: {
    code: 'WELCOME50',
    label: 'Flat ₹50 off your ride',
    discountType: 'FLAT',
    value: 50,
    minFare: 100,
  },
};

export function AppProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem('ridebook_token') || '');
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('ridebook_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [toasts, setToasts] = useState([]);
  const [notifications, setNotifications] = useState(INITIAL_NOTIFICATIONS);
  const [history, setHistory] = useState(INITIAL_HISTORY);
  const [activeOrder, setActiveOrder] = useState(null);
  const [driverLocation, setDriverLocation] = useState(null);
  const [wsStatus, setWsStatus] = useState('disconnected');
  const [cookieConsent, setCookieConsent] = useState(
    () => localStorage.getItem('ridebook_cookie_consent') || ''
  );
  const [activePromo, setActivePromo] = useState(null);

  const socketRef = useRef(null);
  const activeOrderIdRef = useRef(null);
  const lastNotifiedStatusRef = useRef({});
  const toastTimersRef = useRef(new Map());

  function dismissToast(id) {
    const timers = toastTimersRef.current.get(id);
    if (timers) {
      if (timers.fadeTimer) clearTimeout(timers.fadeTimer);
      if (timers.removeTimer) clearTimeout(timers.removeTimer);
    }
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, leaving: true } : t))
    );
    const removeTimer = setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 280);
    toastTimersRef.current.set(id, { removeTimer });
  }

  function addToast(title, message = '', type = 'info') {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, title, message, type, leaving: false }]);
    const fadeTimer = setTimeout(() => {
      dismissToast(id);
    }, 4000);
    toastTimersRef.current.set(id, { fadeTimer });
  }

  function applyPromo(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) {
      addToast('Enter promo code', 'Please type a valid promo code first.', 'info');
      return false;
    }
    const found = PROMO_CATALOG[code] || {
      code,
      label: `Promo ${code} · ₹30 off`,
      discountType: 'FLAT',
      value: 30,
      minFare: 50,
    };
    localStorage.setItem('ridebook_active_promo', JSON.stringify(found));
    setActivePromo(found);
    addToast('Promo applied', `${found.code}: ${found.label}`, 'success');
    return true;
  }

  function removePromo() {
    localStorage.removeItem('ridebook_active_promo');
    setActivePromo(null);
    addToast('Promo removed', 'Standard fare restored.', 'info');
  }

  function toggleDefaultPromo() {
    if (activePromo?.code === 'RIDEBOOK100') {
      removePromo();
    } else {
      applyPromo('RIDEBOOK100');
    }
  }

  function computeDiscount(fare) {
    const raw = Number(fare || 0);
    if (!activePromo || raw <= 0) return { discount: 0, finalFare: raw };
    if (activePromo.minFare && raw < activePromo.minFare) {
      return { discount: 0, finalFare: raw };
    }
    let discount = 0;
    if (activePromo.discountType === 'PERCENT') {
      discount = Math.round((raw * activePromo.value) / 100);
      if (activePromo.maxDiscount) {
        discount = Math.min(discount, activePromo.maxDiscount);
      }
    } else {
      discount = Number(activePromo.value || 0);
    }
    discount = Math.max(0, Math.min(discount, Math.max(0, raw - 10)));
    return { discount, finalFare: Math.max(0, raw - discount) };
  }

  function pushNotification(title, message) {
    setNotifications((prev) => [
      {
        id: `${Date.now()}`,
        title,
        message,
        time: 'Just now',
        unread: true,
      },
      ...prev,
    ]);
  }

  function markAllNotificationsRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  }

  function saveCookieConsent(choice) {
    localStorage.setItem('ridebook_cookie_consent', choice);
    setCookieConsent(choice);
    addToast('Preferences saved', `Cookie preference set to ${choice}.`, 'success');
  }

  async function login(email, password) {
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.token) {
        const rawUser = data.user || {};
        const nextUser = {
          ...rawUser,
          name: rawUser.name || rawUser.fullName || email.split('@')[0],
          email: rawUser.email || email,
        };
        localStorage.setItem('ridebook_token', data.token);
        localStorage.setItem('ridebook_user', JSON.stringify(nextUser));
        setToken(data.token);
        setUser(nextUser);
        addToast('Welcome back', `Signed in as ${nextUser.name}`, 'success');
        return { ok: true };
      }
      const msg = data.message || 'Invalid email or password';
      addToast('Sign in failed', msg, 'error');
      return { ok: false, error: msg };
    } catch {
      addToast('Connection error', 'Backend API is unreachable. Please ensure services are running.', 'error');
      return { ok: false, error: 'Backend API unreachable' };
    }
  }

  async function signup({ name, email, phone, password }) {
    try {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: name, name, email, phone, password, role: 'RIDER' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.token) {
        const rawUser = data.user || {};
        const nextUser = {
          ...rawUser,
          name: rawUser.name || rawUser.fullName || name,
          email: rawUser.email || email,
          phone: rawUser.phone || phone,
        };
        localStorage.setItem('ridebook_token', data.token);
        localStorage.setItem('ridebook_user', JSON.stringify(nextUser));
        setToken(data.token);
        setUser(nextUser);
        addToast('Account created', `Welcome to RideBook, ${name}!`, 'success');
        return { ok: true };
      }
      const msg = data.message || 'Could not create account';
      addToast('Sign up failed', msg, 'error');
      return { ok: false, error: msg };
    } catch {
      addToast('Connection error', 'Backend API is unreachable. Please ensure services are running.', 'error');
      return { ok: false, error: 'Backend API unreachable' };
    }
  }

  function logout() {
    localStorage.removeItem('ridebook_token');
    localStorage.removeItem('ridebook_user');
    setToken('');
    setUser(null);
    setActiveOrder(null);
    addToast('Signed out', 'You have been signed out safely.', 'info');
  }

  async function createOrder(payload) {
    if (!token) {
      addToast('Sign in required', 'Please sign in to book a ride.', 'error');
      return null;
    }
    try {
      const requestBody = {
        orderType: payload.orderType || 'RIDE',
        pickup: {
          lat: Number(payload.pickupLat),
          lng: Number(payload.pickupLng),
          address: payload.pickupAddress || 'Pickup',
        },
        dropoff: {
          lat: Number(payload.dropoffLat),
          lng: Number(payload.dropoffLng),
          address: payload.dropoffAddress || 'Dropoff',
        },
        requirePrepayment: false,
        autoDispatch: true,
      };
      const res = await fetch(`${API_BASE}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(requestBody),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.order) {
        const raw = data.order;
        const order = {
          ...raw,
          orderType: raw.orderType || raw.order_type || payload.orderType || 'RIDE',
          pickupAddress: raw.pickupAddress || raw.pickup_address || payload.pickupAddress || 'Pickup',
          dropoffAddress: raw.dropoffAddress || raw.dropoff_address || payload.dropoffAddress || 'Dropoff',
          pickupLat: raw.pickupLat ?? raw.pickup_lat ?? Number(payload.pickupLat),
          pickupLng: raw.pickupLng ?? raw.pickup_lng ?? Number(payload.pickupLng),
          dropoffLat: raw.dropoffLat ?? raw.dropoff_lat ?? Number(payload.dropoffLat),
          dropoffLng: raw.dropoffLng ?? raw.dropoff_lng ?? Number(payload.dropoffLng),
          fare: Number(raw.fareAmount ?? raw.fare_amount ?? payload.fare ?? 120),
          vehicleName: raw.vehicleType || payload.vehicleName || 'RideBook Go',
        };
        setActiveOrder(order);
        setDriverLocation(null);
        setHistory((prev) => [
          {
            id: order.id,
            type: order.orderType,
            pickup: order.pickupAddress,
            dropoff: order.dropoffAddress,
            fare: order.fare,
            status: order.status || 'PLACED',
            vehicle: order.vehicleName,
            date: 'Just now',
          },
          ...prev,
        ]);
        pushNotification('Ride requested', `Finding a driver near ${order.pickupAddress}`);
        addToast('Ride requested', 'Connecting you with a nearby driver...', 'success');
        return order;
      }
      addToast('Booking failed', data.message || 'Could not create order.', 'error');
      return null;
    } catch {
      addToast('Connection error', 'Could not reach booking service.', 'error');
      return null;
    }
  }

  async function cancelActiveOrder() {
    if (!activeOrder) return;
    try {
      await fetch(`${API_BASE}/orders/${activeOrder.id}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ reason: 'Cancelled by rider' }),
      });
    } catch {
      // Ignore network error on cancel
    }
    setHistory((prev) =>
      prev.map((item) => (item.id === activeOrder.id ? { ...item, status: 'CANCELLED' } : item))
    );
    setActiveOrder(null);
    setDriverLocation(null);
    addToast('Ride cancelled', 'Your ride has been cancelled.', 'info');
  }

  function dismissActiveOrder() {
    if (activeOrder?.id) {
      sessionStorage.setItem('ridebook_dismissed_order', activeOrder.id);
    }
    setActiveOrder(null);
    setDriverLocation(null);
  }

  // Validate session & load real order history / restore in-progress order on refresh
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`${API_BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
      .then((res) => {
        if (res.status === 401 && !cancelled) {
          localStorage.removeItem('ridebook_token');
          localStorage.removeItem('ridebook_user');
          setToken('');
          setUser(null);
          setActiveOrder(null);
          setDriverLocation(null);
          addToast('Session expired', 'Please sign in again.', 'info');
          return false;
        }
        return true;
      })
      .then((valid) => {
        if (!valid || cancelled) return null;
        return fetch(`${API_BASE}/orders`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
      })
      .then((res) => (res && res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.orders) return;
        if (data?.orders) {
          setHistory(
            data.orders.map((o) => ({
              id: o.id,
              type: o.orderType || o.order_type || 'RIDE',
              pickup: o.pickupAddress || o.pickup_address || 'Pickup',
              dropoff: o.dropoffAddress || o.dropoff_address || 'Dropoff',
              fare: Number(o.fareAmount ?? o.fare_amount ?? 0),
              status: o.status,
              vehicle: o.vehicleType || 'RideBook Go',
              date: (o.createdAt || o.created_at) ? new Date(o.createdAt || o.created_at).toLocaleString() : 'Recent',
            }))
          );

          const dismissedId = sessionStorage.getItem('ridebook_dismissed_order');
          const fiveMinAgo = Date.now() - 5 * 60 * 1000;
          const resumable = data.orders.find((o) => {
            if (o.id === dismissedId) return false;
            if (['ACCEPTED', 'PREPARING_OR_ENROUTE', 'PICKED_UP'].includes(o.status)) return true;
            if (['PLACED', 'PAYMENT_PENDING'].includes(o.status)) {
              const createdMs = new Date(o.createdAt || o.created_at || 0).getTime();
              return createdMs >= fiveMinAgo;
            }
            return false;
          });

          if (resumable) {
            setActiveOrder((prev) =>
              prev || {
                ...resumable,
                orderType: resumable.orderType || resumable.order_type || 'RIDE',
                pickupAddress: resumable.pickupAddress || resumable.pickup_address || 'Pickup',
                dropoffAddress: resumable.dropoffAddress || resumable.dropoff_address || 'Dropoff',
                pickupLat: resumable.pickupLat ?? resumable.pickup_lat,
                pickupLng: resumable.pickupLng ?? resumable.pickup_lng,
                dropoffLat: resumable.dropoffLat ?? resumable.dropoff_lat,
                dropoffLng: resumable.dropoffLng ?? resumable.dropoff_lng,
                fare: Number(resumable.fareAmount ?? resumable.fare_amount ?? 0),
                vehicleName: resumable.vehicleType || 'RideBook Go',
              }
            );
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const socket = io(WS_URL, { auth: { token }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    socket.on('connect', () => {
      setWsStatus('connected');
      if (activeOrderIdRef.current) {
        socket.emit('order:subscribe', { orderId: activeOrderIdRef.current });
      }
    });
    socket.on('disconnect', () => setWsStatus('disconnected'));

    socket.on('driver:location:update', (loc) => {
      if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
        setDriverLocation(loc);
      }
    });

    const handleOrderUpdate = (update) => {
      if (!update) return;
      const orderId = update.orderId || update.id;
      const newStatus = update.currentStatus || update.status || update.targetStatus;
      setActiveOrder((prev) => {
        if (!prev || (orderId && prev.id !== orderId)) return prev;
        return {
          ...prev,
          status: newStatus || prev.status,
          driverId: update.driverId || prev.driverId,
          driver: update.driver || prev.driver,
        };
      });
      if (orderId && newStatus) {
        setHistory((prev) =>
          prev.map((item) => (item.id === orderId ? { ...item, status: newStatus } : item))
        );
        if (lastNotifiedStatusRef.current[orderId] !== newStatus) {
          lastNotifiedStatusRef.current[orderId] = newStatus;
          const stageMessages = {
            PLACED: ['Ride requested', 'Searching for a nearby driver...'],
            DISPATCHING: ['Finding driver', 'Searching for a nearby driver...'],
            ACCEPTED: ['Ride confirmed', 'Driver accepted your ride and is on the way to pickup!'],
            DRIVER_ASSIGNED: ['Ride confirmed', 'Your driver is on the way to your pickup!'],
            PREPARING_OR_ENROUTE: ['Driver arrived', 'Your driver has arrived at the pickup point.'],
            DRIVER_ARRIVED: ['Driver arrived', 'Your driver has arrived at the pickup point.'],
            PICKED_UP: ['Ride started', 'Your trip has started! You are on your way to the destination.'],
            IN_PROGRESS: ['Ride started', 'You are on your way to the destination.'],
            DELIVERED: ['Ride finished', 'You have arrived at your destination! Thanks for riding with RideBook.'],
            COMPLETED: ['Ride finished', 'You have arrived at your destination! Thanks for riding with RideBook.'],
            CANCELLED: ['Ride cancelled', 'This ride has been cancelled.'],
          };
          const [title, msg] = stageMessages[newStatus] || ['Ride update', `Status: ${newStatus}`];
          pushNotification(title, msg);
          const isSuccess = ['ACCEPTED', 'DRIVER_ASSIGNED', 'PICKED_UP', 'IN_PROGRESS', 'DELIVERED', 'COMPLETED'].includes(newStatus);
          addToast(title, msg, isSuccess ? 'success' : 'info');
        }
        if (newStatus === 'DELIVERED' || newStatus === 'COMPLETED' || newStatus === 'CANCELLED') {
          setDriverLocation(null);
        }
      }
    };

    socket.on('order:status:update', handleOrderUpdate);
    socket.on('order:status', handleOrderUpdate);
    socket.on('order:updated', handleOrderUpdate);
    socket.on('driver:assigned', handleOrderUpdate);

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token]);

  useEffect(() => {
    activeOrderIdRef.current = activeOrder?.id || null;
    if (socketRef.current?.connected && activeOrder?.id) {
      socketRef.current.emit('order:subscribe', { orderId: activeOrder.id });
    }
  }, [activeOrder?.id]);

  // Fallback status sync while an order is active so UI never stays stale if a WS event is missed
  useEffect(() => {
    const orderId = activeOrder?.id;
    const status = activeOrder?.status;
    if (!token || !orderId) return;
    if (status === 'DELIVERED' || status === 'COMPLETED' || status === 'CANCELLED') return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/orders/${orderId}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = await res.json();
        const o = data?.order;
        if (!o?.status) return;
        setActiveOrder((prev) => {
          if (!prev || prev.id !== orderId || prev.status === o.status) return prev;
          return {
            ...prev,
            status: o.status,
            driverId: o.driver_id || o.driverId || prev.driverId,
          };
        });
        if (lastNotifiedStatusRef.current[orderId] !== o.status) {
          lastNotifiedStatusRef.current[orderId] = o.status;
          const stageMessages = {
            PLACED: ['Ride requested', 'Searching for a nearby driver...'],
            ACCEPTED: ['Ride confirmed', 'Driver accepted your ride and is on the way to pickup!'],
            PREPARING_OR_ENROUTE: ['Driver arrived', 'Your driver has arrived at the pickup point.'],
            PICKED_UP: ['Ride started', 'Your trip has started! You are on your way to the destination.'],
            DELIVERED: ['Ride finished', 'You have arrived at your destination! Thanks for riding with RideBook.'],
            CANCELLED: ['Ride cancelled', 'This ride has been cancelled.'],
          };
          const entry = stageMessages[o.status];
          if (entry && o.status !== 'PLACED') {
            pushNotification(entry[0], entry[1]);
            const isSuccess = ['ACCEPTED', 'PICKED_UP', 'DELIVERED'].includes(o.status);
            addToast(entry[0], entry[1], isSuccess ? 'success' : 'info');
          }
          if (o.status === 'DELIVERED' || o.status === 'CANCELLED') {
            setDriverLocation(null);
          }
        }
      } catch {
        // Ignore transient network errors
      }
    }, 2500);

    return () => clearInterval(timer);
  }, [token, activeOrder?.id, activeOrder?.status]);

  return (
    <AppContext.Provider
      value={{
        token,
        user,
        wsStatus,
        toasts,
        notifications,
        history,
        activeOrder,
        driverLocation,
        cookieConsent,
        activePromo,
        addToast,
        dismissToast,
        markAllNotificationsRead,
        saveCookieConsent,
        applyPromo,
        removePromo,
        toggleDefaultPromo,
        computeDiscount,
        login,
        signup,
        logout,
        createOrder,
        cancelActiveOrder,
        dismissActiveOrder,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
