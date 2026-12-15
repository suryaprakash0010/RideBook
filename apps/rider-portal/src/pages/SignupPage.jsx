import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Car, ArrowRight } from 'lucide-react';
import SmoothButton from '../components/SmoothButton';
import { useApp } from '../context/AppContext';

export default function SignupPage() {
  const { signup } = useApp();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    const res = await signup({ name, email, phone, password });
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

        <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Create your account</h1>
        <p className="text-sm text-neutral-500 mt-1">
          Get started with RideBook in under a minute.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
              Full name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Surya Prakash Kahar"
              className="w-full px-3.5 py-3 rounded-xl bg-neutral-100 border border-transparent focus:border-black focus:bg-white text-sm font-medium text-neutral-900 focus:outline-none transition-colors"
            />
          </div>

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
              Phone number
            </label>
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="w-full px-3.5 py-3 rounded-xl bg-neutral-100 border border-transparent focus:border-black focus:bg-white text-sm font-medium text-neutral-900 focus:outline-none transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
              Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full px-3.5 py-3 rounded-xl bg-neutral-100 border border-transparent focus:border-black focus:bg-white text-sm font-medium text-neutral-900 focus:outline-none transition-colors"
            />
          </div>

          <SmoothButton
            type="submit"
            loading={loading}
            className="w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <span>Create account</span>
            <ArrowRight className="w-4 h-4" />
          </SmoothButton>
        </form>

        <p className="mt-6 text-center text-sm text-neutral-600">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-amber-900 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
