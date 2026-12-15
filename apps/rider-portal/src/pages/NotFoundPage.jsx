import React from 'react';
import { Link } from 'react-router-dom';
import { MapPinOff, ArrowLeft } from 'lucide-react';

export default function NotFoundPage() {
  return (
    <main className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-16 bg-neutral-50">
      <div className="max-w-md w-full text-center rounded-2xl bg-white border border-neutral-200 p-8 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-neutral-100 text-neutral-900 flex items-center justify-center mx-auto mb-4">
          <MapPinOff className="w-7 h-7" />
        </div>
        <p className="text-xs font-bold uppercase tracking-widest text-amber-900">404 Error</p>
        <h1 className="text-2xl font-bold text-neutral-900 mt-1">Page not found</h1>
        <p className="text-sm text-neutral-500 mt-2 leading-relaxed">
          The route you&apos;re looking for doesn&apos;t exist or may have been moved.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </Link>
      </div>
    </main>
  );
}
