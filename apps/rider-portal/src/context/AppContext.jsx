import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:4011';

const AppContext = createContext(null);

const INITIAL_NOTIFICATIONS = [];

const INITIAL_HISTORY = [];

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

  const socketRef = useRef(null);

  function addToast(title, message = '', type = 'info') {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, title, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }

  function dismissToast(id) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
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
        body: JSON.stringify({ name, email, phone, password, role: 'RIDER' }),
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
        const order = data.order;
        setActiveOrder(order);
        setDriverLocation(null);
        setHistory((prev) => [
          {
            id: order.id,
            type: order.orderType || payload.orderType || 'RIDE',
            pickup: order.pickupAddress || payload.pickupAddress,
            dropoff: order.dropoffAddress || payload.dropoffAddress,
            fare: order.fareAmount || payload.fare || 120,
            status: order.status || 'DISPATCHING',
            vehicle: payload.vehicleName || 'RideBook Go',
            date: 'Just now',
          },
          ...prev,
        ]);
        pushNotification('Ride requested', `Finding a driver near ${payload.pickupAddress}`);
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

  // Load real order history from backend when authenticated
  useEffect(() => {
    if (!token) return;
    fetch(`${API_BASE}/orders`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.orders) {
          setHistory(
            data.orders.map((o) => ({
              id: o.id,
              type: o.orderType || 'RIDE',
              pickup: o.pickupAddress || 'Pickup',
              dropoff: o.dropoffAddress || 'Dropoff',
              fare: o.fareAmount || 0,
              status: o.status,
              vehicle: o.vehicleType || 'RideBook Go',
              date: o.createdAt ? new Date(o.createdAt).toLocaleString() : 'Recent',
            }))
          );
        }
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const socket = io(WS_URL, { auth: { token }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    socket.on('connect', () => {
      setWsStatus('connected');
      if (activeOrder?.id) {
        socket.emit('order:subscribe', { orderId: activeOrder.id });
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
      const newStatus = update.status || update.targetStatus;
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
        const stageMessages = {
          DISPATCHING: ['Finding driver', 'Searching for a nearby driver...'],
          DRIVER_ASSIGNED: ['Driver assigned', 'Your driver is on the way to your pickup!'],
          DRIVER_ARRIVED: ['Driver arrived', 'Your driver has arrived at the pickup point.'],
          IN_PROGRESS: ['Trip started', 'You are on your way to the destination.'],
          COMPLETED: ['Ride completed', 'You have arrived! Thanks for riding with RideBook.'],
          CANCELLED: ['Ride cancelled', 'This ride has been cancelled.'],
        };
        const [title, msg] = stageMessages[newStatus] || ['Ride update', `Status: ${newStatus}`];
        pushNotification(title, msg);
        addToast(title, msg, newStatus === 'COMPLETED' ? 'success' : 'info');
        if (newStatus === 'COMPLETED' || newStatus === 'CANCELLED') {
          setDriverLocation(null);
        }
      }
    };

    socket.on('order:status', handleOrderUpdate);
    socket.on('order:updated', handleOrderUpdate);
    socket.on('driver:assigned', handleOrderUpdate);

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token]);

  useEffect(() => {
    if (socketRef.current?.connected && activeOrder?.id) {
      socketRef.current.emit('order:subscribe', { orderId: activeOrder.id });
    }
  }, [activeOrder?.id]);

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
        addToast,
        dismissToast,
        markAllNotificationsRead,
        saveCookieConsent,
        login,
        signup,
        logout,
        createOrder,
        cancelActiveOrder,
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
