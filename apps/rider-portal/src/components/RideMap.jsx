import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Plus, Minus, LocateFixed } from 'lucide-react';
import { NEARBY_CARS } from '../data/locations';

function createCarIcon(heading = 0) {
  return L.divIcon({
    className: 'custom-car-marker',
    html: `
      <div style="transform: rotate(${heading}deg); width: 28px; height: 28px; display: flex; align-items: center; justify-content: center;">
        <svg viewBox="0 0 36 36" width="26" height="26" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="8" y="4" width="20" height="28" rx="6" fill="#FFFFFF" stroke="#141414" stroke-width="2"/>
          <rect x="10.5" y="9" width="15" height="7" rx="2" fill="#141414"/>
          <rect x="11" y="21" width="14" height="5" rx="1.5" fill="#525252"/>
          <circle cx="11" cy="6" r="1.5" fill="#D4A373"/>
          <circle cx="25" cy="6" r="1.5" fill="#D4A373"/>
        </svg>
      </div>
    `,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function createPinIcon(type, label) {
  const isPickup = type === 'pickup';
  const shape = isPickup
    ? `<span style="width:14px;height:14px;border-radius:9999px;background:#000;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.35);"><span style="width:5px;height:5px;border-radius:9999px;background:#fff;"></span></span>`
    : `<span style="width:14px;height:14px;border-radius:2px;background:#000;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.35);"><span style="width:5px;height:5px;background:#fff;"></span></span>`;

  const prefix = isPickup ? 'From' : 'To';
  const shortLabel = label ? label.split(',')[0] : isPickup ? 'Pickup' : 'Dropoff';

  return L.divIcon({
    className: 'custom-pin-marker',
    html: `
      <div style="display:flex;align-items:center;gap:8px;transform:translate(-7px,-7px);">
        ${shape}
        <div style="background:#fff;color:#141414;padding:5px 10px;border-radius:8px;font-size:12px;font-weight:600;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,0.14);border:1px solid #e5e5e5;">
          ${prefix} ${shortLabel} <span style="color:#737373;margin-left:3px;">&rsaquo;</span>
        </div>
      </div>
    `,
    iconSize: [18, 18],
    iconAnchor: [7, 7],
  });
}

export default function RideMap({
  pickup,
  dropoff,
  pinMode,
  onMapSelect,
  activeOrder,
}) {
  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const dropoffMarkerRef = useRef(null);
  const routeLineRef = useRef(null);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;

    const map = L.map(mapElRef.current, {
      zoomControl: false,
    }).setView([pickup.lat, pickup.lng], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    NEARBY_CARS.forEach((car) => {
      L.marker([car.lat, car.lng], { icon: createCarIcon(car.heading) }).addTo(map);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e) => {
      if (!onMapSelect) return;
      const { lat, lng } = e.latlng;
      onMapSelect({
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        name: `Pinned (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        subtitle: 'Selected on map',
      });
    };

    map.on('click', handleClick);
    return () => map.off('click', handleClick);
  }, [onMapSelect, pinMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pickupMarkerRef.current) pickupMarkerRef.current.remove();
    if (dropoffMarkerRef.current) dropoffMarkerRef.current.remove();
    if (routeLineRef.current) routeLineRef.current.remove();

    pickupMarkerRef.current = L.marker([pickup.lat, pickup.lng], {
      icon: createPinIcon('pickup', pickup.name),
    }).addTo(map);

    if (dropoff) {
      dropoffMarkerRef.current = L.marker([dropoff.lat, dropoff.lng], {
        icon: createPinIcon('dropoff', dropoff.name),
      }).addTo(map);

      const midLat = (pickup.lat + dropoff.lat) / 2 + 0.0025;
      const midLng = (pickup.lng + dropoff.lng) / 2 - 0.0025;

      routeLineRef.current = L.polyline(
        [
          [pickup.lat, pickup.lng],
          [midLat, midLng],
          [dropoff.lat, dropoff.lng],
        ],
        {
          color: '#141414',
          weight: 4,
          opacity: 0.9,
        }
      ).addTo(map);

      const bounds = L.latLngBounds([
        [pickup.lat, pickup.lng],
        [dropoff.lat, dropoff.lng],
      ]);
      map.fitBounds(bounds, { padding: [55, 55], maxZoom: 14 });
    } else {
      map.setView([pickup.lat, pickup.lng], 14);
    }
  }, [pickup, dropoff, activeOrder]);

  return (
    <div className="relative w-full h-full rounded-2xl overflow-hidden border border-neutral-200 bg-neutral-100 shadow-sm">
      <div ref={mapElRef} className="w-full h-full min-h-[420px] lg:min-h-[560px]" />

      {pinMode && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[400] bg-black text-white text-xs font-semibold px-4 py-2 rounded-full shadow-lg flex items-center gap-2">
          <LocateFixed className="w-3.5 h-3.5 text-amber-300" />
          <span>Click anywhere on the map to set {pinMode} location</span>
        </div>
      )}

      {/* Custom Zoom Controls */}
      <div className="absolute bottom-5 right-4 z-[400] flex flex-col bg-white rounded-xl shadow-lg border border-neutral-200 overflow-hidden">
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          className="p-2.5 hover:bg-neutral-100 text-neutral-900 border-b border-neutral-200 transition-colors"
          aria-label="Zoom in"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          className="p-2.5 hover:bg-neutral-100 text-neutral-900 transition-colors"
          aria-label="Zoom out"
        >
          <Minus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
