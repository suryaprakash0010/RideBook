import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Car,
  Package,
  KeyRound,
  ReceiptText,
  User,
  HelpCircle,
  Wallet,
  Tag,
  FileText,
  LogOut,
  ChevronDown,
} from 'lucide-react';
import { useApp } from '../context/AppContext';

export default function Navbar({ activeServiceTab, onServiceTabChange }) {
  const { user, logout, notifications, markAllNotificationsRead } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const profileRef = useRef(null);
  const notifRef = useRef(null);

  const unreadCount = notifications.filter((n) => n.unread).length;

  useEffect(() => {
    function handleClickOutside(e) {
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setProfileOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  function handleTabClick(tabId) {
    if (onServiceTabChange) {
      onServiceTabChange(tabId);
    }
    if (location.pathname !== '/') {
      navigate('/');
    }
  }

  return (
    <header className="sticky top-0 z-50 bg-white border-b border-neutral-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Left: Brand + Service Tabs */}
        <div className="flex items-center gap-6 sm:gap-8">
          <Link
            to="/"
            className="flex items-center gap-2 text-xl font-bold tracking-tight text-black"
          >
            <span className="w-8 h-8 rounded-lg bg-black text-white flex items-center justify-center">
              <Car className="w-4 h-4" />
            </span>
            <span>RideBook</span>
          </Link>

          <nav className="hidden md:flex items-center gap-1 h-16">
            {[
              { id: 'ride', label: 'Ride', icon: Car },
              { id: 'courier', label: 'Courier', icon: Package },
              { id: 'rent', label: 'Rent', icon: KeyRound },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === '/' && activeServiceTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleTabClick(item.id)}
                  className={`rb-btn-smooth relative h-full px-3.5 flex items-center gap-2 text-sm font-medium ${
                    isActive ? 'text-black' : 'text-neutral-500 hover:text-black'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                  <span
                    className={`absolute bottom-0 left-2 right-2 h-[3px] bg-black rounded-t-full transition-all duration-200 ${
                      isActive ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-0'
                    }`}
                  />
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: Activity, Notifications, Auth / User Menu */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <Link
            to="/activity"
            className={`hidden sm:inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-sm font-medium transition-colors ${
              location.pathname === '/activity'
                ? 'bg-neutral-900 text-white'
                : 'bg-neutral-100 text-neutral-900 hover:bg-neutral-200'
            }`}
          >
            <ReceiptText className="w-4 h-4" />
            <span>Activity</span>
          </Link>

          {/* Notifications Bell */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => {
                setNotifOpen((o) => !o);
                if (!notifOpen && unreadCount > 0) markAllNotificationsRead();
              }}
              className="rb-btn-smooth relative p-2.5 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-900"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-700 ring-2 ring-white animate-pulse" />
              )}
            </button>

            {notifOpen && (
              <div className="rb-panel-in absolute right-0 mt-2 w-80 rounded-2xl bg-white shadow-2xl border border-neutral-200 overflow-hidden z-50">
                <div className="px-4 py-3 border-b border-neutral-100 flex items-center justify-between">
                  <span className="text-sm font-bold text-neutral-900">Notifications</span>
                  <span className="text-xs text-neutral-500">{notifications.length} total</span>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-neutral-100">
                  {notifications.length === 0 ? (
                    <p className="px-4 py-6 text-xs text-neutral-500 text-center">
                      No notifications yet. Ride updates will appear smoothly here.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <div key={n.id} className="px-4 py-3 hover:bg-neutral-50 transition-colors">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-neutral-900">{n.title}</p>
                          <span className="text-[11px] text-neutral-400 shrink-0">{n.time}</span>
                        </div>
                        <p className="text-xs text-neutral-600 mt-1 leading-relaxed">{n.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Auth Buttons or User Profile Dropdown */}
          {!user ? (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-sm font-medium text-neutral-900 hover:bg-neutral-100 transition-colors"
              >
                <User className="w-4 h-4" />
                <span>Login</span>
              </Link>
              <Link
                to="/signup"
                className="inline-flex items-center px-4 py-2 rounded-full text-sm font-semibold bg-black text-white hover:bg-neutral-800 transition-colors"
              >
                Sign up
              </Link>
            </div>
          ) : (
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((o) => !o)}
                className="rb-btn-smooth flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-full bg-neutral-100 hover:bg-neutral-200"
              >
                <span className="w-7 h-7 rounded-full bg-neutral-700 text-white flex items-center justify-center text-xs font-bold">
                  {user.name?.charAt(0)?.toUpperCase() || 'U'}
                </span>
                <span className="hidden sm:inline text-sm font-semibold text-neutral-900 max-w-[120px] truncate">
                  {(user.name || user.fullName || user.email || 'User').split(' ')[0]}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-neutral-600 transition-transform duration-200 ${
                    profileOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {profileOpen && (
                <div className="rb-panel-in absolute right-0 mt-2 w-80 rounded-2xl bg-white shadow-2xl border border-neutral-200 p-4 z-50">
                  <div className="flex items-center justify-between gap-3 pb-4">
                    <div className="min-w-0">
                      <p className="text-lg font-bold text-neutral-900 truncate">{user.name || user.fullName || 'User'}</p>
                      <p className="text-xs text-neutral-500 truncate">{user.email}</p>
                    </div>
                    <div className="w-12 h-12 rounded-full bg-neutral-600 text-white flex items-center justify-center shrink-0">
                      <User className="w-6 h-6" />
                    </div>
                  </div>

                  {/* Quick 3-tile grid: Help, Wallet, Activity */}
                  <div className="grid grid-cols-3 gap-2.5 pb-3">
                    <Link
                      to="/help"
                      onClick={() => setProfileOpen(false)}
                      className="flex flex-col items-center justify-center gap-1.5 py-3 rounded-xl bg-neutral-100 hover:bg-neutral-200 transition-colors"
                    >
                      <HelpCircle className="w-5 h-5 text-neutral-900" />
                      <span className="text-xs font-semibold text-neutral-900">Help</span>
                    </Link>
                    <Link
                      to="/wallet"
                      onClick={() => setProfileOpen(false)}
                      className="flex flex-col items-center justify-center gap-1.5 py-3 rounded-xl bg-neutral-100 hover:bg-neutral-200 transition-colors"
                    >
                      <Wallet className="w-5 h-5 text-neutral-900" />
                      <span className="text-xs font-semibold text-neutral-900">Wallet</span>
                    </Link>
                    <Link
                      to="/activity"
                      onClick={() => setProfileOpen(false)}
                      className="flex flex-col items-center justify-center gap-1.5 py-3 rounded-xl bg-neutral-100 hover:bg-neutral-200 transition-colors"
                    >
                      <ReceiptText className="w-5 h-5 text-neutral-900" />
                      <span className="text-xs font-semibold text-neutral-900">Activity</span>
                    </Link>
                  </div>

                  <div className="divide-y divide-neutral-100">
                    <Link
                      to="/account"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-3 py-3 px-2 rounded-lg hover:bg-neutral-50 text-sm font-medium text-neutral-900 transition-colors"
                    >
                      <User className="w-4 h-4 text-neutral-600" />
                      <span>Manage account</span>
                    </Link>
                    <Link
                      to="/wallet"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-3 py-3 px-2 rounded-lg hover:bg-neutral-50 text-sm font-medium text-neutral-900 transition-colors"
                    >
                      <Tag className="w-4 h-4 text-neutral-600" />
                      <span>Promotions</span>
                    </Link>
                    <Link
                      to="/account"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-3 py-3 px-2 rounded-lg hover:bg-neutral-50 text-sm font-medium text-neutral-900 transition-colors"
                    >
                      <FileText className="w-4 h-4 text-neutral-600" />
                      <span>Tax profile</span>
                    </Link>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      logout();
                    }}
                    className="mt-3 w-full py-2.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-sm font-semibold text-red-600 flex items-center justify-center gap-2 transition-colors"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
