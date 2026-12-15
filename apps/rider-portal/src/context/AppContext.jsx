import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:4011';

const AppContext = createContext(null);

const INITIAL_NOTIFICATIONS = [
  {
    id: 'n1',
    title: '100% off your next ride',
    message: 'Use promo code RIDE100 for up to ₹30 off your next trip.',
    time: 'Just now',
    unread: true,
  },
  {
    id: 'n2',
    title: 'Welcome to RideBook',
    message: 'Book rides, send couriers, and track deliveries in real time.',
    time: '2h ago',
    unread: false,
  },
];

const INITIAL_HISTORY = [
  {
    id: 'ORD-84920',
    type: 'RIDE',
    pickup: 'NIFT Patna, Mithapur',
    dropoff: 'Patna Junction, Fraser Road',
    fare: 124,
    status: 'COMPLETED',
    vehicle: 'RideBook Go',
    date: 'Today, 2:15 PM',
  },
  {
    id: 'ORD-84711',
    type: 'COURIER',
    pickup: 'Gandhi Maidan, Patna',
    dropoff: 'Patliputra Station, Rukanpura',
    fare: 89,
    status: 'DELIVERED',
    vehicle: 'Courier Express',
    date: 'Yesterday, 6:40 PM',
  },
];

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
      if (res.ok) {
        const data = await res.json();
        const nextUser = data.user || { name: 'Surya Prakash Kahar', email, phone: '+91 98765 43210' };
        const nextToken = data.token || 'demo-jwt-token';
        localStorage.setItem('ridebook_token', nextToken);
        localStorage.setItem('ridebook_user', JSON.stringify(nextUser));
        setToken(nextToken);
        setUser(nextUser);
        addToast('Welcome back', `Signed in as ${nextUser.name}`, 'success');
        return { ok: true };
      }
    } catch {
      // Backend offline — fall back to clean demo auth
    }

    const demoUser = {
      name: email === 'rider@ridebook.io' ? 'Surya Prakash Kahar' : email.split('@')[0],
      email,
      phone: '+91 98765 43210',
    };
    const demoToken = 'demo-ridebook-token';
    localStorage.setItem('ridebook_token', demoToken);
    localStorage.setItem('ridebook_user', JSON.stringify(demoUser));
    setToken(demoToken);
    setUser(demoUser);
    addToast('Signed in', `Welcome back, ${demoUser.name}`, 'success');
    return { ok: true };
  }

  async function signup({ name, email, phone, password }) {
    try {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, phone, password, role: 'RIDER' }),
      });
      if (res.ok) {
        const data = await res.json();
        const nextUser = data.user || { name, email, phone };
        const nextToken = data.token || 'demo-jwt-token';
        localStorage.setItem('ridebook_token', nextToken);
        localStorage.setItem('ridebook_user', JSON.stringify(nextUser));
        setToken(nextToken);
        setUser(nextUser);
        addToast('Account created', `Welcome to RideBook, ${name}!`, 'success');
        return { ok: true };
      }
    } catch {
      // Fallback demo signup
    }

    const demoUser = { name, email, phone };
    const demoToken = 'demo-ridebook-token';
    localStorage.setItem('ridebook_token', demoToken);
    localStorage.setItem('ridebook_user', JSON.stringify(demoUser));
    setToken(demoToken);
    setUser(demoUser);
    addToast('Account created', `Welcome to RideBook, ${name}!`, 'success');
    return { ok: true };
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
    const orderId = `ORD-${Math.floor(10000 + Math.random() * 90000)}`;
    try {
      const res = await fetch(`${API_BASE}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        const order = data.order || { id: orderId, ...payload, status: 'DISPATCHING' };
        setActiveOrder(order);
        setHistory((prev) => [
          {
            id: order.id,
            type: payload.orderType || 'RIDE',
            pickup: payload.pickupAddress,
            dropoff: payload.dropoffAddress,
            fare: payload.fare || 120,
            status: 'DISPATCHING',
            vehicle: payload.vehicleName || 'RideBook Go',
            date: 'Just now',
          },
          ...prev,
        ]);
        pushNotification('Ride requested', `Finding a driver near ${payload.pickupAddress}`);
        addToast('Ride requested', 'Connecting you with a nearby driver...', 'success');
        return order;
      }
    } catch {
      // Graceful demo booking
    }

    const demoOrder = {
      id: orderId,
      ...payload,
      status: 'DRIVER_ASSIGNED',
      driver: {
        name: 'Vikram Singh',
        rating: '4.9',
        vehicle: payload.vehicleName || 'RideBook Go',
        plate: 'BR 01 AB 4821',
        eta: '3 min',
      },
    };
    setActiveOrder(demoOrder);
    setHistory((prev) => [
      {
        id: orderId,
        type: payload.orderType || 'RIDE',
        pickup: payload.pickupAddress,
        dropoff: payload.dropoffAddress,
        fare: payload.fare || 120,
        status: 'ACTIVE',
        vehicle: payload.vehicleName || 'RideBook Go',
        date: 'Just now',
      },
      ...prev,
    ]);
    pushNotification('Driver assigned', `${demoOrder.driver.name} is on the way (${demoOrder.driver.plate})`);
    addToast('Driver on the way', `${demoOrder.driver.name} will arrive in ${demoOrder.driver.eta}.`, 'success');
    return demoOrder;
  }

  function cancelActiveOrder() {
    if (!activeOrder) return;
    setHistory((prev) =>
      prev.map((item) => (item.id === activeOrder.id ? { ...item, status: 'CANCELLED' } : item))
    );
    setActiveOrder(null);
    addToast('Ride cancelled', 'Your ride has been cancelled.', 'info');
  }

  useEffect(() => {
    if (!token || token.startsWith('demo-')) return;
    const socket = io(WS_URL, { auth: { token }, transports: ['websocket'] });
    socketRef.current = socket;
    socket.on('connect', () => setWsStatus('connected'));
    socket.on('disconnect', () => setWsStatus('disconnected'));
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token]);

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
