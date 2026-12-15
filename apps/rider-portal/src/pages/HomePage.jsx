import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Clock,
  ChevronDown,
  User,
  MapPin,
  LocateFixed,
  MessageSquarePlus,
  Globe,
  Tag,
  Car,
  Users,
  ShieldCheck,
  X,
  Package,
  ArrowUpDown,
  Route,
  Sparkles,
  Check,
  Info,
} from 'lucide-react';
import RideMap from '../components/RideMap';
import SmoothButton from '../components/SmoothButton';
import { PRESET_LOCATIONS, VEHICLE_OPTIONS } from '../data/locations';
import { useApp } from '../context/AppContext';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';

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
  const mins = Math.max(2, Math.round(minutes));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export default function HomePage({ serviceTab = 'ride', onServiceTabChange }) {
  const {
    activeOrder,
    driverLocation,
    activePromo,
    applyPromo,
    removePromo,
    toggleDefaultPromo,
    computeDiscount,
    createOrder,
    cancelActiveOrder,
    dismissActiveOrder,
    addToast,
  } = useApp();

  const [pickup, setPickup] = useState(PRESET_LOCATIONS[0]);
  const [dropoff, setDropoff] = useState(PRESET_LOCATIONS[1]);
  const [pickupQuery, setPickupQuery] = useState('');
  const [dropoffQuery, setDropoffQuery] = useState('');
  const [swapRotated, setSwapRotated] = useState(false);

  const [activeField, setActiveField] = useState(null); // 'pickup' | 'dropoff' | null
  const [pinMode, setPinMode] = useState(null); // 'pickup' | 'dropoff' | null

  const [pickupTime, setPickupTime] = useState('Pickup now');
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);

  const [riderFor, setRiderFor] = useState('For me');
  const [riderMenuOpen, setRiderMenuOpen] = useState(false);

  const [showVehicles, setShowVehicles] = useState(false);
  const [selectedVehicle, setSelectedVehicle] = useState(VEHICLE_OPTIONS[0]);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [showPromoInput, setShowPromoInput] = useState(false);
  const [promoCodeInput, setPromoCodeInput] = useState('');

  const [surgeMultiplier, setSurgeMultiplier] = useState(1.0);
  const [surgeTier, setSurgeTier] = useState('NORMAL');

  // Courier state
  const [courierMode, setCourierMode] = useState('Send');
  const [recipientName, setRecipientName] = useState('');

  // Rent state
  const [rentHours, setRentHours] = useState('4 hrs · 40 km (₹899)');

  const formRef = useRef(null);

  useEffect(() => {
    function handleOutside(e) {
      if (formRef.current && !formRef.current.contains(e.target)) {
        setActiveField(null);
        setTimeMenuOpen(false);
        setRiderMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Fetch live H3 surge estimate near pickup (graceful fallback to 1.0x)
  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/location/surge`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.cells?.length) return;
        let closest = null;
        let bestDist = Infinity;
        for (const cell of data.cells) {
          if (!cell?.center) continue;
          const d = haversineKm(pickup.lat, pickup.lng, cell.center.lat, cell.center.lng);
          if (d < bestDist) {
            bestDist = d;
            closest = cell;
          }
        }
        if (closest && bestDist <= 5) {
          setSurgeMultiplier(Math.max(1, Number(closest.multiplier || 1)));
          setSurgeTier(closest.tier || 'NORMAL');
        } else {
          setSurgeMultiplier(1.0);
          setSurgeTier('NORMAL');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSurgeMultiplier(1.0);
          setSurgeTier('NORMAL');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pickup.lat, pickup.lng]);

  const routeMetrics = useMemo(() => {
    if (!pickup || !dropoff) {
      return { roadKm: 0, etaLabel: '0 min' };
    }
    const straightKm = haversineKm(pickup.lat, pickup.lng, dropoff.lat, dropoff.lng);
    const roadKm = Number((straightKm * 1.22).toFixed(1));
    const avgSpeedKmh = roadKm > 40 ? 58 : 32;
    const durationMin = (roadKm / avgSpeedKmh) * 60;
    return {
      roadKm,
      etaLabel: formatDuration(durationMin),
    };
  }, [pickup, dropoff]);

  function getFareDetails(vehicle) {
    const ratePerKm = Number((16 * vehicle.multiplier).toFixed(2));
    const distanceCharge = Math.round(routeMetrics.roadKm * ratePerKm);
    const basePlusDistance = Math.max(vehicle.baseFare, vehicle.baseFare + distanceCharge);
    const surgedFare = Math.round(basePlusDistance * surgeMultiplier);
    const surgeExtra = Math.max(0, surgedFare - basePlusDistance);
    const { discount, finalFare } = computeDiscount(surgedFare);
    return {
      baseFare: vehicle.baseFare,
      ratePerKm,
      distanceCharge,
      surgeExtra,
      rawFare: surgedFare,
      discount,
      finalFare,
    };
  }

  function handleAllowLocation() {
    if (!navigator.geolocation) {
      addToast('Location unavailable', 'Browser geolocation is not supported.', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = {
          id: 'current',
          name: 'Current Location',
          subtitle: `${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setPickup(loc);
        setPickupQuery(loc.name);
        setActiveField(null);
        addToast('Location updated', 'Using your current GPS location.', 'success');
      },
      () => {
        addToast('Location access denied', 'Using default Jaipur pickup location.', 'info');
        setActiveField(null);
      }
    );
  }

  function handleSwapLocations() {
    const prevPickup = pickup;
    const prevDropoff = dropoff;
    const prevPickupQ = pickupQuery;
    const prevDropoffQ = dropoffQuery;
    setPickup(prevDropoff);
    setDropoff(prevPickup);
    setPickupQuery(prevDropoffQ);
    setDropoffQuery(prevPickupQ);
    setSwapRotated((r) => !r);
    setActiveField(null);
  }

  function handleMapSelect(loc) {
    if (pinMode === 'pickup') {
      setPickup(loc);
      setPickupQuery(loc.name);
      setPinMode(null);
      addToast('Pickup updated', loc.name, 'success');
    } else {
      setDropoff(loc);
      setDropoffQuery(loc.name);
      setPinMode(null);
      addToast('Dropoff updated', loc.name, 'success');
    }
  }

  function filteredLocations(query) {
    const q = query.trim().toLowerCase();
    if (!q) return PRESET_LOCATIONS;
    return PRESET_LOCATIONS.filter(
      (l) => l.name.toLowerCase().includes(q) || l.subtitle.toLowerCase().includes(q)
    );
  }

  async function handleBookRide() {
    const details = getFareDetails(selectedVehicle);
    await createOrder({
      orderType: 'RIDE',
      pickupAddress: pickup.name,
      dropoffAddress: dropoff.name,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      dropoffLat: dropoff.lat,
      dropoffLng: dropoff.lng,
      vehicleName: selectedVehicle.name,
      fare: details.finalFare,
      pickupTime,
      riderFor,
    });
  }

  async function handleBookCourier(e) {
    e.preventDefault();
    await createOrder({
      orderType: 'DELIVERY',
      pickupAddress: pickup.name,
      dropoffAddress: dropoff.name,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      dropoffLat: dropoff.lat,
      dropoffLng: dropoff.lng,
      vehicleName: `Courier (${courierMode})`,
      fare: 89,
      recipientName: recipientName || 'Recipient',
    });
  }

  async function handleBookRental() {
    const match = rentHours.match(/₹([\d,]+)/);
    const rentalFare = match ? Number(match[1].replace(/,/g, '')) : 899;
    await createOrder({
      orderType: 'RIDE',
      pickupAddress: pickup.name,
      dropoffAddress: `${dropoff.name} · ${rentHours}`,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      dropoffLat: dropoff.lat,
      dropoffLng: dropoff.lng,
      vehicleName: 'Hourly Sedan',
      fare: rentalFare,
    });
  }

  const selectedFare = getFareDetails(selectedVehicle);

  const activePickupLat = activeOrder?.pickupLat ?? activeOrder?.pickup_lat;
  const activePickupLng = activeOrder?.pickupLng ?? activeOrder?.pickup_lng;
  const activePickupName = activeOrder?.pickupAddress || activeOrder?.pickup_address;
  const activeDropoffLat = activeOrder?.dropoffLat ?? activeOrder?.dropoff_lat;
  const activeDropoffLng = activeOrder?.dropoffLng ?? activeOrder?.dropoff_lng;
  const activeDropoffName = activeOrder?.dropoffAddress || activeOrder?.dropoff_address;

  const mapPickup = useMemo(() => {
    if (activeOrder && typeof activePickupLat === 'number' && typeof activePickupLng === 'number') {
      return { lat: activePickupLat, lng: activePickupLng, name: activePickupName || pickup.name };
    }
    return pickup;
  }, [activeOrder, activePickupLat, activePickupLng, activePickupName, pickup]);

  const mapDropoff = useMemo(() => {
    if (activeOrder && typeof activeDropoffLat === 'number' && typeof activeDropoffLng === 'number') {
      return { lat: activeDropoffLat, lng: activeDropoffLng, name: activeDropoffName || dropoff?.name };
    }
    return dropoff;
  }, [activeOrder, activeDropoffLat, activeDropoffLng, activeDropoffName, dropoff]);

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 lg:py-8">
      {/* Mobile Service Tabs */}
      <div className="flex md:hidden items-center gap-2 mb-4 bg-neutral-100 p-1 rounded-xl">
        {[
          { id: 'ride', label: 'Ride' },
          { id: 'courier', label: 'Courier' },
          { id: 'rent', label: 'Rent' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onServiceTabChange?.(t.id)}
            className={`rb-btn-smooth flex-1 py-2 text-sm font-semibold rounded-lg ${
              serviceTab === t.id ? 'bg-white text-black shadow-sm' : 'text-neutral-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Booking Card */}
        <div className="lg:col-span-4 space-y-4" ref={formRef}>
          {serviceTab === 'ride' && (
            <div className="rb-panel-in rounded-2xl bg-white border border-neutral-200 p-5 shadow-sm">
              <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Get a ride</h1>

              {/* Interactive Promo Banner Toggle */}
              <button
                type="button"
                onClick={toggleDefaultPromo}
                className={`rb-btn-smooth mt-3 w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-medium text-left ${
                  activePromo
                    ? 'bg-emerald-100/90 border-emerald-400 text-emerald-950 shadow-sm'
                    : 'bg-emerald-50 border-emerald-200/70 text-emerald-900 hover:bg-emerald-100/70'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Tag className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="truncate">
                    {activePromo
                      ? `${activePromo.code}: ${activePromo.label}`
                      : '100% off your next ride. Up to ₹30 off'}
                  </span>
                </span>
                <span
                  className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    activePromo
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white text-emerald-800 border border-emerald-300'
                  }`}
                >
                  {activePromo ? (
                    <>
                      <Check className="w-3 h-3" /> Applied
                    </>
                  ) : (
                    'Apply'
                  )}
                </span>
              </button>

              {/* Pickup + Dropoff + Swap Button */}
              <div className="relative mt-4 space-y-2.5">
                {/* Pickup Input */}
                <div className="relative">
                  <div
                    className={`flex items-center gap-3 px-3.5 py-3 pr-10 rounded-xl bg-neutral-100 border transition-all duration-200 ${
                      activeField === 'pickup' ? 'border-black bg-white ring-1 ring-black' : 'border-transparent'
                    }`}
                  >
                    <span className="w-3.5 h-3.5 rounded-full bg-black flex items-center justify-center shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                    </span>
                    <input
                      type="text"
                      value={pickupQuery}
                      onFocus={() => setActiveField('pickup')}
                      onChange={(e) => setPickupQuery(e.target.value)}
                      placeholder="Pickup location"
                      className="w-full bg-transparent text-sm font-medium text-neutral-900 placeholder:text-neutral-500 focus:outline-none"
                    />
                    {pickupQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setPickupQuery('');
                          setActiveField('pickup');
                        }}
                        className="rb-btn-smooth p-1 rounded-full text-neutral-400 hover:text-neutral-900 hover:bg-neutral-200/60"
                        aria-label="Clear pickup"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {activeField === 'pickup' && (
                    <div className="rb-panel-in absolute left-0 right-0 mt-1.5 rounded-2xl bg-white shadow-2xl border border-neutral-200 overflow-hidden z-30 max-h-80 overflow-y-auto">
                      <button
                        type="button"
                        onClick={handleAllowLocation}
                        className="rb-btn-smooth w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100"
                      >
                        <span className="w-8 h-8 rounded-full bg-black text-white flex items-center justify-center shrink-0">
                          <LocateFixed className="w-4 h-4" />
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-neutral-900">Allow location access</p>
                          <p className="text-xs text-neutral-500">It provides your pickup address</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPinMode('pickup');
                          setActiveField(null);
                        }}
                        className="rb-btn-smooth w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100"
                      >
                        <span className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-800 flex items-center justify-center shrink-0">
                          <MessageSquarePlus className="w-4 h-4" />
                        </span>
                        <p className="text-sm font-medium text-neutral-900">Set location on map</p>
                      </button>
                      {filteredLocations(pickupQuery).map((loc) => (
                        <button
                          key={loc.id}
                          type="button"
                          onClick={() => {
                            setPickup(loc);
                            setPickupQuery(loc.name);
                            setActiveField(null);
                          }}
                          className="rb-btn-smooth w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100 last:border-0"
                        >
                          <span className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-700 flex items-center justify-center shrink-0">
                            <MapPin className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-neutral-900 truncate">{loc.name}</p>
                            <p className="text-xs text-neutral-500 truncate">{loc.subtitle}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Swap Button */}
                <button
                  type="button"
                  onClick={handleSwapLocations}
                  title="Swap pickup and dropoff"
                  aria-label="Swap pickup and dropoff"
                  className="rb-btn-smooth absolute right-2 top-[34px] z-20 w-8 h-8 rounded-full bg-white border border-neutral-200 shadow-md flex items-center justify-center text-neutral-800 hover:bg-neutral-900 hover:text-white"
                >
                  <ArrowUpDown
                    className={`w-3.5 h-3.5 transition-transform duration-300 ${
                      swapRotated ? 'rotate-180' : 'rotate-0'
                    }`}
                  />
                </button>

                {/* Dropoff Input */}
                <div className="relative">
                  <div
                    className={`flex items-center gap-3 px-3.5 py-3 pr-10 rounded-xl bg-neutral-100 border transition-all duration-200 ${
                      activeField === 'dropoff' ? 'border-black bg-white ring-1 ring-black' : 'border-transparent'
                    }`}
                  >
                    <span className="w-3.5 h-3.5 rounded-[3px] bg-black flex items-center justify-center shrink-0">
                      <span className="w-1.5 h-1.5 bg-white" />
                    </span>
                    <input
                      type="text"
                      value={dropoffQuery}
                      onFocus={() => setActiveField('dropoff')}
                      onChange={(e) => setDropoffQuery(e.target.value)}
                      placeholder="Dropoff location"
                      className="w-full bg-transparent text-sm font-medium text-neutral-900 placeholder:text-neutral-500 focus:outline-none"
                    />
                    {dropoffQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setDropoffQuery('');
                          setActiveField('dropoff');
                        }}
                        className="rb-btn-smooth p-1 rounded-full text-neutral-400 hover:text-neutral-900 hover:bg-neutral-200/60"
                        aria-label="Clear dropoff"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {activeField === 'dropoff' && (
                    <div className="rb-panel-in absolute left-0 right-0 mt-1.5 rounded-2xl bg-white shadow-2xl border border-neutral-200 overflow-hidden z-30 max-h-80 overflow-y-auto">
                      {filteredLocations(dropoffQuery).map((loc) => (
                        <button
                          key={loc.id}
                          type="button"
                          onClick={() => {
                            setDropoff(loc);
                            setDropoffQuery(loc.name);
                            setActiveField(null);
                          }}
                          className="rb-btn-smooth w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100"
                        >
                          <span className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-700 flex items-center justify-center shrink-0">
                            <MapPin className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-neutral-900 truncate">{loc.name}</p>
                            <p className="text-xs text-neutral-500 truncate">{loc.subtitle}</p>
                          </div>
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setPinMode('dropoff');
                          setActiveField(null);
                        }}
                        className="rb-btn-smooth w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100"
                      >
                        <span className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-800 flex items-center justify-center shrink-0">
                          <MessageSquarePlus className="w-4 h-4" />
                        </span>
                        <p className="text-sm font-medium text-neutral-900">Set location on map</p>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveField(null);
                          addToast(
                            'Rajasthan coverage',
                            'Serving Jaipur, Ajmer, Bhilwara, Chittorgarh, Udaipur & Jodhpur.',
                            'info'
                          );
                        }}
                        className="rb-btn-smooth w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left"
                      >
                        <span className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-800 flex items-center justify-center shrink-0">
                          <Globe className="w-4 h-4" />
                        </span>
                        <p className="text-sm font-medium text-neutral-900">Search in a different city</p>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Live Route Distance & ETA Strip */}
              <div className="mt-2.5 px-3 py-2 rounded-xl bg-neutral-50 border border-neutral-200/80 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-neutral-700">
                  <Route className="w-3.5 h-3.5 text-neutral-900" />
                  <span>{routeMetrics.roadKm} km</span>
                  <span className="text-neutral-400">·</span>
                  <span>~{routeMetrics.etaLabel}</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    surgeMultiplier > 1
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  {surgeMultiplier.toFixed(1)}x {surgeMultiplier > 1 ? surgeTier : 'Normal'}
                </span>
              </div>

              {/* Pickup Time Dropdown */}
              <div className="relative mt-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setTimeMenuOpen((o) => !o);
                    setRiderMenuOpen(false);
                  }}
                  className="rb-btn-smooth w-full flex items-center justify-between px-3.5 py-3 rounded-xl bg-neutral-100 hover:bg-neutral-200/70 text-sm font-medium text-neutral-900"
                >
                  <span className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-neutral-800" />
                    <span>{pickupTime}</span>
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-neutral-600 transition-transform duration-200 ${
                      timeMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {timeMenuOpen && (
                  <div className="rb-panel-in absolute left-0 right-0 mt-1.5 rounded-xl bg-white shadow-xl border border-neutral-200 overflow-hidden z-20">
                    {['Pickup now', 'In 15 minutes', 'In 30 minutes', 'Schedule for tomorrow'].map(
                      (opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setPickupTime(opt);
                            setTimeMenuOpen(false);
                          }}
                          className="rb-btn-smooth w-full px-4 py-2.5 text-left text-sm font-medium text-neutral-900 hover:bg-neutral-50"
                        >
                          {opt}
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>

              {/* For Me Dropdown */}
              <div className="relative mt-2.5 inline-block">
                <button
                  type="button"
                  onClick={() => {
                    setRiderMenuOpen((o) => !o);
                    setTimeMenuOpen(false);
                  }}
                  className="rb-btn-smooth inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-neutral-100 hover:bg-neutral-200/70 text-xs font-semibold text-neutral-900"
                >
                  <User className="w-3.5 h-3.5" />
                  <span>{riderFor}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-neutral-600 transition-transform duration-200 ${
                      riderMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {riderMenuOpen && (
                  <div className="rb-panel-in absolute left-0 mt-1.5 w-48 rounded-xl bg-white shadow-xl border border-neutral-200 overflow-hidden z-20">
                    {['For me', 'For someone else'].map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setRiderFor(opt);
                          setRiderMenuOpen(false);
                        }}
                        className="rb-btn-smooth w-full px-4 py-2.5 text-left text-sm font-medium text-neutral-900 hover:bg-neutral-50"
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <SmoothButton
                type="button"
                minFeedbackMs={260}
                onClick={() => setShowVehicles(true)}
                className="w-full mt-4 py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold"
              >
                Search
              </SmoothButton>
            </div>
          )}

          {serviceTab === 'courier' && (
            <form
              onSubmit={handleBookCourier}
              className="rb-panel-in rounded-2xl bg-white border border-neutral-200 overflow-hidden shadow-sm"
            >
              <div className="h-32 bg-gradient-to-br from-[#5C3D2E] via-[#8B5E3C] to-[#D4A373] p-5 flex items-end justify-between text-white">
                <div>
                  <span className="text-[11px] uppercase tracking-wider font-semibold bg-black/25 px-2.5 py-1 rounded-full">
                    Express Delivery
                  </span>
                  <h2 className="text-2xl font-bold mt-2">Courier</h2>
                </div>
                <Package className="w-10 h-10 text-white/90" />
              </div>

              <div className="p-5 space-y-3">
                <p className="text-xs text-neutral-600 leading-relaxed">
                  Have a courier deliver something for you. Get packages delivered in the time it
                  takes to drive there.
                </p>

                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-neutral-100">
                  {['Send', 'Receive'].map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setCourierMode(mode)}
                      className={`rb-btn-smooth py-2 text-sm font-semibold rounded-lg ${
                        courierMode === mode
                          ? 'bg-white text-black border border-black/80 shadow-sm'
                          : 'text-neutral-600'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 px-3.5 py-3 rounded-xl bg-neutral-100 text-sm font-medium text-neutral-900">
                  <span className="w-3 h-3 rounded-full bg-black shrink-0" />
                  <span className="truncate">{pickup.name} → {dropoff.name}</span>
                </div>

                <input
                  type="text"
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  placeholder="Recipient name & phone"
                  className="w-full px-3.5 py-3 rounded-xl bg-neutral-100 text-sm font-medium text-neutral-900 placeholder:text-neutral-500 focus:outline-none focus:ring-1 focus:ring-black focus:bg-white transition-all"
                />

                <SmoothButton
                  type="submit"
                  className="w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold"
                >
                  Request Courier · ₹89
                </SmoothButton>
              </div>
            </form>
          )}

          {serviceTab === 'rent' && (
            <div className="rb-panel-in rounded-2xl bg-white border border-neutral-200 p-5 shadow-sm space-y-4">
              <h2 className="text-2xl font-bold text-neutral-900">Hourly Rentals</h2>
              <p className="text-xs text-neutral-600">
                Keep a car and driver for multiple stops around {pickup.name}.
              </p>
              <div className="space-y-2">
                {['2 hrs · 20 km (₹499)', '4 hrs · 40 km (₹899)', '8 hrs · 80 km (₹1,699)'].map(
                  (pkg) => (
                    <button
                      key={pkg}
                      type="button"
                      onClick={() => setRentHours(pkg)}
                      className={`rb-btn-smooth w-full flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-semibold ${
                        rentHours === pkg
                          ? 'border-black bg-neutral-50 text-black ring-1 ring-black/10'
                          : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
                      }`}
                    >
                      <span>{pkg}</span>
                      <Car className="w-4 h-4" />
                    </button>
                  )
                )}
              </div>
              <SmoothButton
                type="button"
                onClick={handleBookRental}
                className="w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold"
              >
                Book Rental
              </SmoothButton>
            </div>
          )}

          {/* Vehicle Selection Panel */}
          {showVehicles && serviceTab === 'ride' && !activeOrder && (
            <div className="rb-panel-in rounded-2xl bg-white border border-neutral-200 p-4 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <div>
                  <h3 className="text-sm font-bold text-neutral-900">Choose a ride</h3>
                  <p className="text-[11px] text-neutral-500">
                    {pickup.name} → {dropoff.name} · {routeMetrics.roadKm} km (~{routeMetrics.etaLabel})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowVehicles(false)}
                  className="rb-btn-smooth text-xs text-neutral-500 hover:text-black px-2 py-1 rounded-lg hover:bg-neutral-100"
                >
                  Close
                </button>
              </div>

              {VEHICLE_OPTIONS.map((v) => {
                const selected = selectedVehicle.id === v.id;
                const fare = getFareDetails(v);
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVehicle(v)}
                    className={`rb-btn-smooth w-full flex items-center justify-between p-3 rounded-xl border text-left ${
                      selected
                        ? 'border-black bg-neutral-50 ring-1 ring-black shadow-sm'
                        : 'border-neutral-200 hover:bg-neutral-50'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-neutral-100 flex items-center justify-center">
                        <Car className="w-5 h-5 text-neutral-900" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-neutral-900">{v.name}</span>
                          <span className="inline-flex items-center gap-0.5 text-[11px] text-neutral-600">
                            <Users className="w-3 h-3" /> {v.seats}
                          </span>
                        </div>
                        <p className="text-xs text-neutral-500">
                          {v.eta} away · {v.subtitle}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      {fare.discount > 0 && (
                        <span className="block text-[11px] text-neutral-400 line-through">
                          ₹{fare.rawFare}
                        </span>
                      )}
                      <span className="text-sm font-bold text-neutral-900">₹{fare.finalFare}</span>
                    </div>
                  </button>
                );
              })}

              {/* Fare Breakdown + Promo Controls */}
              <div className="pt-1 space-y-2">
                <div className="flex items-center justify-between text-xs px-1">
                  <button
                    type="button"
                    onClick={() => setShowBreakdown((b) => !b)}
                    className="rb-btn-smooth inline-flex items-center gap-1.5 font-semibold text-neutral-700 hover:text-black"
                  >
                    <Info className="w-3.5 h-3.5" />
                    <span>Fare breakdown</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        showBreakdown ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowPromoInput((p) => !p)}
                    className="rb-btn-smooth inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-900"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    <span>{activePromo ? activePromo.code : 'Add promo'}</span>
                  </button>
                </div>

                {showBreakdown && (
                  <div className="rb-panel-in rounded-xl bg-neutral-50 border border-neutral-200 p-3 text-xs space-y-1.5 text-neutral-600">
                    <div className="flex justify-between">
                      <span>Base fare ({selectedVehicle.name})</span>
                      <span className="font-medium text-neutral-900">₹{selectedFare.baseFare}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Distance ({routeMetrics.roadKm} km × ₹{selectedFare.ratePerKm}/km)</span>
                      <span className="font-medium text-neutral-900">₹{selectedFare.distanceCharge}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Live demand ({surgeMultiplier.toFixed(1)}x)</span>
                      <span className="font-medium text-neutral-900">
                        {selectedFare.surgeExtra > 0 ? `+₹${selectedFare.surgeExtra}` : '₹0'}
                      </span>
                    </div>
                    {selectedFare.discount > 0 && (
                      <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>Promo ({activePromo.code})</span>
                        <span>-₹{selectedFare.discount}</span>
                      </div>
                    )}
                    <div className="pt-1.5 border-t border-neutral-200 flex justify-between font-bold text-neutral-900">
                      <span>Estimated total</span>
                      <span>₹{selectedFare.finalFare}</span>
                    </div>
                  </div>
                )}

                {showPromoInput && (
                  <div className="rb-panel-in rounded-xl bg-neutral-50 border border-neutral-200 p-2.5 space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={promoCodeInput}
                        onChange={(e) => setPromoCodeInput(e.target.value)}
                        placeholder="Enter code (e.g. JAIPUR20)"
                        className="flex-1 px-3 py-2 rounded-lg bg-white border border-neutral-200 text-xs font-medium focus:outline-none focus:border-black"
                      />
                      <SmoothButton
                        type="button"
                        showTopSpinner={false}
                        wrapperClassName="shrink-0"
                        onClick={() => {
                          if (applyPromo(promoCodeInput)) {
                            setPromoCodeInput('');
                            setShowPromoInput(false);
                          }
                        }}
                        className="px-3.5 py-2 rounded-lg bg-black text-white text-xs font-semibold hover:bg-neutral-800"
                      >
                        Apply
                      </SmoothButton>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {['RIDEBOOK100', 'JAIPUR20', 'WELCOME50'].map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => {
                            applyPromo(code);
                            setShowPromoInput(false);
                          }}
                          className="rb-btn-smooth text-[11px] font-semibold px-2 py-1 rounded-md bg-white border border-neutral-200 hover:border-black text-neutral-800"
                        >
                          {code}
                        </button>
                      ))}
                      {activePromo && (
                        <button
                          type="button"
                          onClick={removePromo}
                          className="rb-btn-smooth text-[11px] font-semibold px-2 py-1 rounded-md bg-rose-50 text-rose-700 hover:bg-rose-100"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <SmoothButton
                type="button"
                onClick={handleBookRide}
                className="w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold"
              >
                Request {selectedVehicle.name} · ₹{selectedFare.finalFare}
              </SmoothButton>
            </div>
          )}

          {/* Active Order Card */}
          {activeOrder && (() => {
            const st = activeOrder.status;
            const isFinished = st === 'DELIVERED' || st === 'COMPLETED';
            const stageStep =
              isFinished ? 4 :
              st === 'PICKED_UP' || st === 'IN_PROGRESS' ? 3 :
              st === 'PREPARING_OR_ENROUTE' || st === 'DRIVER_ARRIVED' ? 2 :
              st === 'ACCEPTED' || st === 'DRIVER_ASSIGNED' ? 1 : 0;
            const statusLabels = {
              PLACED: 'Finding Driver',
              DISPATCHING: 'Finding Driver',
              ACCEPTED: 'Ride Confirmed',
              DRIVER_ASSIGNED: 'Ride Confirmed',
              PREPARING_OR_ENROUTE: 'Driver Arrived',
              DRIVER_ARRIVED: 'Driver Arrived',
              PICKED_UP: 'Ride Started',
              IN_PROGRESS: 'Ride Started',
              DELIVERED: 'Ride Finished',
              COMPLETED: 'Ride Finished',
            };
            const statusTitle = statusLabels[st] || st;
            const steps = ['Confirmed', 'Arrived', 'Started', 'Finished'];

            const pLat = activeOrder.pickupLat ?? activeOrder.pickup_lat ?? pickup?.lat;
            const pLng = activeOrder.pickupLng ?? activeOrder.pickup_lng ?? pickup?.lng;
            const dLat = activeOrder.dropoffLat ?? activeOrder.dropoff_lat ?? dropoff?.lat;
            const dLng = activeOrder.dropoffLng ?? activeOrder.dropoff_lng ?? dropoff?.lng;

            let stageRightText = 'Searching';
            let stageRightClass = 'text-amber-700';

            if (isFinished) {
              stageRightText = 'Arrived at destination';
              stageRightClass = 'text-emerald-700';
            } else if (stageStep === 3) {
              if (
                driverLocation &&
                typeof dLat === 'number' &&
                typeof dLng === 'number'
              ) {
                const remKm = haversineKm(driverLocation.lat, driverLocation.lng, dLat, dLng) * 1.22;
                const remSpeed = remKm > 40 ? 58 : 32;
                stageRightText = `${formatDuration((remKm / remSpeed) * 60)} to dropoff`;
              } else {
                stageRightText = 'On trip';
              }
              stageRightClass = 'text-blue-700';
            } else if (stageStep === 2) {
              stageRightText = 'At pickup';
              stageRightClass = 'text-emerald-700';
            } else if (stageStep === 1) {
              if (
                driverLocation &&
                typeof pLat === 'number' &&
                typeof pLng === 'number'
              ) {
                const toPickupKm = haversineKm(driverLocation.lat, driverLocation.lng, pLat, pLng) * 1.22;
                const etaMin = Math.max(1, Math.round((toPickupKm / 32) * 60));
                stageRightText = `${etaMin} min away`;
              } else {
                stageRightText = activeOrder.driver?.eta ? `${activeOrder.driver.eta} away` : 'On the way';
              }
              stageRightClass = 'text-amber-700';
            }

            return (
              <div className="rb-panel-in rounded-2xl bg-white text-neutral-900 border border-neutral-200 p-5 shadow-lg space-y-3">
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full transition-colors duration-300 ${
                      isFinished
                        ? 'bg-emerald-100 text-emerald-800'
                        : stageStep >= 3
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {statusTitle}
                  </span>
                  {isFinished ? (
                    <SmoothButton
                      type="button"
                      showTopSpinner={false}
                      wrapperClassName="shrink-0"
                      onClick={dismissActiveOrder}
                      className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-neutral-900 text-white hover:bg-neutral-800"
                    >
                      Done
                    </SmoothButton>
                  ) : (
                    <SmoothButton
                      type="button"
                      onClick={cancelActiveOrder}
                      className="text-xs text-neutral-500 hover:text-neutral-900 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-neutral-100 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" /> Cancel
                    </SmoothButton>
                  )}
                </div>

                {/* Live Ride Progress Bar */}
                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {steps.map((label, idx) => {
                    const reached = stageStep >= idx + 1;
                    return (
                      <div key={label} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full transition-colors duration-300 ${
                            reached ? 'bg-black' : 'bg-neutral-200'
                          }`}
                        />
                        <p
                          className={`text-[10px] font-medium text-center transition-colors ${
                            reached ? 'text-neutral-900' : 'text-neutral-400'
                          }`}
                        >
                          {label}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div>
                  <p className="text-base font-bold text-neutral-900">
                    {activeOrder.driver?.name || (stageStep >= 1 ? 'Driver Assigned' : 'Matching nearby driver...')} ·{' '}
                    <span className={stageRightClass}>
                      {stageRightText}
                    </span>
                  </p>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {activeOrder.driver?.vehicle || activeOrder.vehicleName || 'RideBook Go'} ·{' '}
                    {activeOrder.driver?.plate || 'RJ 14 RB 4821'}
                  </p>
                </div>
                <div className="pt-2 border-t border-neutral-200 text-xs text-neutral-600 flex justify-between">
                  <span>
                    {activeOrder.pickupAddress || activeOrder.pickup_address} &rarr;{' '}
                    {activeOrder.dropoffAddress || activeOrder.dropoff_address}
                  </span>
                  <span className="font-bold text-neutral-900">
                    ₹{activeOrder.fare ?? activeOrder.fareAmount ?? activeOrder.fare_amount ?? 0}
                  </span>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Right Column: Interactive Map */}
        <div className="lg:col-span-8">
          <RideMap
            pickup={mapPickup}
            dropoff={mapDropoff}
            pinMode={pinMode}
            onMapSelect={handleMapSelect}
            activeOrder={activeOrder}
            driverLocation={driverLocation}
          />
        </div>
      </div>
    </main>
  );
}
