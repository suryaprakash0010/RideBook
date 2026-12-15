import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Car, Eye, EyeOff, ArrowRight } from 'lucide-react';
import SmoothButton from '../components/SmoothButton';
import { useApp } from '../context/AppContext';

export default function LoginPage() {
  const { login } = useApp();
  const navigate = useNavigate();

  const [email, setEmail] = useState('rider@ridebook.io');
  const [password, setPassword] = useState('password123');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    const res = await login(email, password);
    setLoading(false);
    if (res.ok) navigate('/');
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-neutral-50 flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-2xl bg-white border border-neutral-200 p-8 shadow-sm">
        <div className="flex items-center gap-2.5 mb-6">
          <span className="w-9 h-9 rounded-xl bg-black text-white flex items-center justify-center">
            <Car className="w-5 h-5" />
          </span>
          <span className="text-xl font-bold text-neutral-900">RideBook</span>
        </div>

        <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Welcome back</h1>
        <p className="text-sm text-neutral-500 mt-1">
          Sign in to book rides, track couriers, and manage your account.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
              Email address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full px-3.5 py-3 rounded-xl bg-neutral-100 border border-transparent focus:border-black focus:bg-white text-sm font-medium text-neutral-900 focus:outline-none transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full px-3.5 py-3 pr-10 rounded-xl bg-neutral-100 border border-transparent focus:border-black focus:bg-white text-sm font-medium text-neutral-900 focus:outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPass((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-neutral-900"
                aria-label="Toggle password visibility"
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <SmoothButton
            type="submit"
            loading={loading}
            className="w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <span>Continue</span>
            <ArrowRight className="w-4 h-4" />
          </SmoothButton>
        </form>

        <p className="mt-6 text-center text-sm text-neutral-600">
          Don&apos;t have an account?{' '}
          <Link to="/signup" className="font-semibold text-amber-900 hover:underline">
            Sign up
          </Link>
        </p>
      </div>
    </div>
  );
}
