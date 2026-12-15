import React, { useState, useRef, useEffect } from 'react';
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
} from 'lucide-react';
import RideMap from '../components/RideMap';
import { PRESET_LOCATIONS, VEHICLE_OPTIONS } from '../data/locations';
import { useApp } from '../context/AppContext';

export default function HomePage({ serviceTab = 'ride', onServiceTabChange }) {
  const { activeOrder, driverLocation, createOrder, cancelActiveOrder, dismissActiveOrder, addToast } = useApp();

  const [pickup, setPickup] = useState(PRESET_LOCATIONS[0]);
  const [dropoff, setDropoff] = useState(PRESET_LOCATIONS[1]);
  const [pickupQuery, setPickupQuery] = useState(PRESET_LOCATIONS[0].name);
  const [dropoffQuery, setDropoffQuery] = useState(PRESET_LOCATIONS[1].name);

  const [activeField, setActiveField] = useState(null); // 'pickup' | 'dropoff' | null
  const [pinMode, setPinMode] = useState(null); // 'pickup' | 'dropoff' | null

  const [pickupTime, setPickupTime] = useState('Pickup now');
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);

  const [riderFor, setRiderFor] = useState('For me');
  const [riderMenuOpen, setRiderMenuOpen] = useState(false);

  const [showVehicles, setShowVehicles] = useState(false);
  const [selectedVehicle, setSelectedVehicle] = useState(VEHICLE_OPTIONS[0]);

  // Courier state
  const [courierMode, setCourierMode] = useState('Send');
  const [recipientName, setRecipientName] = useState('');

  // Rent state
  const [rentHours, setRentHours] = useState('4 hrs · 40 km');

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
        addToast('Location access denied', 'Using default Patna pickup location.', 'info');
        setActiveField(null);
      }
    );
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

  function calcFare(vehicle) {
    if (!pickup || !dropoff) return vehicle.baseFare;
    const dist = Math.hypot(pickup.lat - dropoff.lat, pickup.lng - dropoff.lng) * 111;
    return Math.max(vehicle.baseFare, Math.round(vehicle.baseFare + dist * 16 * vehicle.multiplier));
  }

  async function handleBookRide() {
    await createOrder({
      orderType: 'RIDE',
      pickupAddress: pickup.name,
      dropoffAddress: dropoff.name,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      dropoffLat: dropoff.lat,
      dropoffLng: dropoff.lng,
      vehicleName: selectedVehicle.name,
      fare: calcFare(selectedVehicle),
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
            className={`flex-1 py-2 text-sm font-semibold rounded-lg transition-colors ${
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
            <div className="rounded-2xl bg-white border border-neutral-200 p-5 shadow-sm">
              <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Get a ride</h1>

              {/* Promo Banner */}
              <div className="mt-3 flex items-center gap-2.5 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200/70 text-emerald-900 text-xs font-medium">
                <Tag className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="truncate">100% off your next ride. Up to ₹30 off</span>
              </div>

              {/* Pickup Input */}
              <div className="relative mt-4">
                <div
                  className={`flex items-center gap-3 px-3.5 py-3 rounded-xl bg-neutral-100 border transition-colors ${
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
                </div>

                {activeField === 'pickup' && (
                  <div className="absolute left-0 right-0 mt-1.5 rounded-2xl bg-white shadow-2xl border border-neutral-200 overflow-hidden z-30 max-h-80 overflow-y-auto">
                    <button
                      type="button"
                      onClick={handleAllowLocation}
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100"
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
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100"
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
                        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100 last:border-0"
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

              {/* Dropoff Input */}
              <div className="relative mt-2.5">
                <div
                  className={`flex items-center gap-3 px-3.5 py-3 rounded-xl bg-neutral-100 border transition-colors ${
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
                </div>

                {activeField === 'dropoff' && (
                  <div className="absolute left-0 right-0 mt-1.5 rounded-2xl bg-white shadow-2xl border border-neutral-200 overflow-hidden z-30 max-h-80 overflow-y-auto">
                    {filteredLocations(dropoffQuery).map((loc) => (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() => {
                          setDropoff(loc);
                          setDropoffQuery(loc.name);
                          setActiveField(null);
                        }}
                        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100"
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
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left border-b border-neutral-100"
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
                        addToast('City search', 'Currently serving Patna & NCR regions.', 'info');
                      }}
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 text-left"
                    >
                      <span className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-800 flex items-center justify-center shrink-0">
                        <Globe className="w-4 h-4" />
                      </span>
                      <p className="text-sm font-medium text-neutral-900">Search in a different city</p>
                    </button>
                  </div>
                )}
              </div>

              {/* Pickup Time Dropdown */}
              <div className="relative mt-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setTimeMenuOpen((o) => !o);
                    setRiderMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-between px-3.5 py-3 rounded-xl bg-neutral-100 hover:bg-neutral-200/70 text-sm font-medium text-neutral-900 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-neutral-800" />
                    <span>{pickupTime}</span>
                  </span>
                  <ChevronDown className="w-4 h-4 text-neutral-600" />
                </button>
                {timeMenuOpen && (
                  <div className="absolute left-0 right-0 mt-1.5 rounded-xl bg-white shadow-xl border border-neutral-200 overflow-hidden z-20">
                    {['Pickup now', 'In 15 minutes', 'In 30 minutes', 'Schedule for tomorrow'].map(
                      (opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setPickupTime(opt);
                            setTimeMenuOpen(false);
                          }}
                          className="w-full px-4 py-2.5 text-left text-sm font-medium text-neutral-900 hover:bg-neutral-50"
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
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-neutral-100 hover:bg-neutral-200/70 text-xs font-semibold text-neutral-900 transition-colors"
                >
                  <User className="w-3.5 h-3.5" />
                  <span>{riderFor}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-neutral-600" />
                </button>
                {riderMenuOpen && (
                  <div className="absolute left-0 mt-1.5 w-48 rounded-xl bg-white shadow-xl border border-neutral-200 overflow-hidden z-20">
                    {['For me', 'For someone else'].map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setRiderFor(opt);
                          setRiderMenuOpen(false);
                        }}
                        className="w-full px-4 py-2.5 text-left text-sm font-medium text-neutral-900 hover:bg-neutral-50"
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowVehicles(true)}
                className="mt-4 w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold transition-colors"
              >
                Search
              </button>
            </div>
          )}

          {serviceTab === 'courier' && (
            <form
              onSubmit={handleBookCourier}
              className="rounded-2xl bg-white border border-neutral-200 overflow-hidden shadow-sm"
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
                      className={`py-2 text-sm font-semibold rounded-lg transition-all ${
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
                  <span className="truncate">{pickup.name}</span>
                </div>

                <input
                  type="text"
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  placeholder="Recipient name & phone"
                  className="w-full px-3.5 py-3 rounded-xl bg-neutral-100 text-sm font-medium text-neutral-900 placeholder:text-neutral-500 focus:outline-none focus:ring-1 focus:ring-black focus:bg-white"
                />

                <button
                  type="submit"
                  className="w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold transition-colors"
                >
                  Request Courier · ₹89
                </button>
              </div>
            </form>
          )}

          {serviceTab === 'rent' && (
            <div className="rounded-2xl bg-white border border-neutral-200 p-5 shadow-sm space-y-4">
              <h2 className="text-2xl font-bold text-neutral-900">Hourly Rentals</h2>
              <p className="text-xs text-neutral-600">
                Keep a car and driver for multiple stops around the city.
              </p>
              <div className="space-y-2">
                {['2 hrs · 20 km (₹499)', '4 hrs · 40 km (₹899)', '8 hrs · 80 km (₹1,699)'].map(
                  (pkg) => (
                    <button
                      key={pkg}
                      type="button"
                      onClick={() => setRentHours(pkg)}
                      className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-semibold transition-colors ${
                        rentHours === pkg
                          ? 'border-black bg-neutral-50 text-black'
                          : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
                      }`}
                    >
                      <span>{pkg}</span>
                      <Car className="w-4 h-4" />
                    </button>
                  )
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  createOrder({
                    orderType: 'RENT',
                    pickupAddress: pickup.name,
                    dropoffAddress: rentHours,
                    vehicleName: 'Hourly Sedan',
                    fare: 899,
                  })
                }
                className="w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold transition-colors"
              >
                Book Rental
              </button>
            </div>
          )}

          {/* Vehicle Selection Panel */}
          {showVehicles && serviceTab === 'ride' && !activeOrder && (
            <div className="rounded-2xl bg-white border border-neutral-200 p-4 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-sm font-bold text-neutral-900">Choose a ride</h3>
                <button
                  type="button"
                  onClick={() => setShowVehicles(false)}
                  className="text-xs text-neutral-500 hover:text-black"
                >
                  Close
                </button>
              </div>
              {VEHICLE_OPTIONS.map((v) => {
                const selected = selectedVehicle.id === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVehicle(v)}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all ${
                      selected
                        ? 'border-black bg-neutral-50 ring-1 ring-black'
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
                    <span className="text-sm font-bold text-neutral-900">₹{calcFare(v)}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={handleBookRide}
                className="w-full py-3.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-sm font-semibold transition-colors"
              >
                Request {selectedVehicle.name}
              </button>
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

            return (
              <div className="rounded-2xl bg-white text-neutral-900 border border-neutral-200 p-5 shadow-lg space-y-3">
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${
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
                    <button
                      type="button"
                      onClick={dismissActiveOrder}
                      className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-neutral-900 text-white hover:bg-neutral-800 transition-colors"
                    >
                      Done
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={cancelActiveOrder}
                      className="text-xs text-neutral-500 hover:text-neutral-900 flex items-center gap-1 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" /> Cancel
                    </button>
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
                          className={`text-[10px] font-medium text-center ${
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
                    <span className="text-amber-700">
                      {isFinished ? 'Arrived' : activeOrder.driver?.eta || '3 min'}
                    </span>
                  </p>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {activeOrder.driver?.vehicle || activeOrder.vehicleName || 'RideBook Go'} ·{' '}
                    {activeOrder.driver?.plate || 'BR 01 AB 4821'}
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
            pickup={pickup}
            dropoff={dropoff}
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
