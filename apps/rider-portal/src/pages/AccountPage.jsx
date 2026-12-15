import React from 'react';
import { MapPin, Shield } from 'lucide-react';
import { useApp } from '../context/AppContext';
import SmoothButton from '../components/SmoothButton';
import { Link } from 'react-router-dom';

export default function AccountPage() {
  const { user, logout } = useApp();

  if (!user) {
    return (
      <main className="rb-panel-in max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold text-neutral-900">Sign in to manage your account</h1>
        <p className="text-sm text-neutral-500">
          View your profile, saved places, and tax preferences.
        </p>
        <Link
          to="/login"
          className="rb-btn-smooth inline-flex px-6 py-3 rounded-xl bg-black text-white text-sm font-semibold hover:bg-neutral-800"
        >
          Go to Login
        </Link>
      </main>
    );
  }

  return (
    <main className="rb-panel-in max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Manage account</h1>

      <div className="rounded-2xl bg-white border border-neutral-200 p-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-full bg-neutral-800 text-white flex items-center justify-center text-xl font-bold">
            {user.name?.charAt(0)?.toUpperCase() || 'U'}
          </div>
          <div>
            <p className="text-lg font-bold text-neutral-900">{user.name}</p>
            <p className="text-sm text-neutral-500">{user.email}</p>
            <p className="text-xs text-neutral-400 mt-0.5">{user.phone || '+91 98765 43210'}</p>
          </div>
        </div>
        <SmoothButton
          type="button"
          onClick={logout}
          className="px-4 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-sm font-semibold text-red-600 shrink-0"
        >
          Sign out
        </SmoothButton>
      </div>

      <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-3">
        <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
          <MapPin className="w-4 h-4" /> Saved Places
        </h2>
        <div className="divide-y divide-neutral-100 text-sm">
          <div className="py-2.5 flex justify-between">
            <span className="font-medium text-neutral-900">Home</span>
            <span className="text-neutral-500">MI Road, Pink City, Jaipur</span>
          </div>
          <div className="py-2.5 flex justify-between">
            <span className="font-medium text-neutral-900">Work</span>
            <span className="text-neutral-500">Station Road, Ajmer Junction</span>
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-neutral-200 p-5 flex items-center gap-3 text-sm text-neutral-600">
        <Shield className="w-5 h-5 text-amber-800 shrink-0" />
        <span>Your RideBook account is protected with verified email &amp; trip PINs.</span>
      </div>
    </main>
  );
}
