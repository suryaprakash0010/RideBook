import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Plus, Minus, LocateFixed } from 'lucide-react';

function createCarIcon(heading = 0) {
  return L.divIcon({
    className: 'custom-car-marker',
    html: `
      <div class="car-rotator" style="transform: rotate(${heading}deg); width: 38px; height: 38px; display: flex; align-items: center; justify-content: center; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.32));">
        <svg viewBox="0 0 40 40" width="36" height="36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="6" y="9" width="3" height="7" rx="1.5" fill="#171717"/>
          <rect x="31" y="9" width="3" height="7" rx="1.5" fill="#171717"/>
          <rect x="6" y="24" width="3" height="7" rx="1.5" fill="#171717"/>
          <rect x="31" y="24" width="3" height="7" rx="1.5" fill="#171717"/>
          <rect x="9" y="4" width="22" height="32" rx="8" fill="#141414" stroke="#FFFFFF" stroke-width="2"/>
          <path d="M12 11C12 9.89543 12.8954 9 14 9H26C27.1046 9 28 9.89543 28 11V16.5C28 17.3284 27.3284 18 26.5 18H13.5C12.6716 18 12 17.3284 12 16.5V11Z" fill="#38BDF8" fill-opacity="0.85"/>
          <rect x="13" y="19.5" width="14" height="6.5" rx="2" fill="#262626"/>
          <path d="M13 28H27L26 31.5C25.7 32.4 24.9 33 24 33H16C15.1 33 14.3 32.4 14 31.5L13 28Z" fill="#525252"/>
          <rect x="11.5" y="5" width="4.5" height="2" rx="1" fill="#FDE047"/>
          <rect x="24" y="5" width="4.5" height="2" rx="1" fill="#FDE047"/>
          <rect x="11.5" y="33.5" width="4.5" height="1.5" rx="0.75" fill="#EF4444"/>
          <rect x="24" y="33.5" width="4.5" height="1.5" rx="0.75" fill="#EF4444"/>
        </svg>
      </div>
    `,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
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
  driverLocation,
}) {
  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const dropoffMarkerRef = useRef(null);
  const driverMarkerRef = useRef(null);
  const routeLineRef = useRef(null);
  const driverRouteLineRef = useRef(null);
  const animFrameRef = useRef(null);
  const currentCarStateRef = useRef(null);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;

    const map = L.map(mapElRef.current, {
      zoomControl: false,
    }).setView([pickup.lat, pickup.lng], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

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
  }, [pickup, dropoff]);

  // Live driver marker & stage-based route movement with smooth interpolation
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    if (!driverLocation) {
      if (driverMarkerRef.current) {
        driverMarkerRef.current.remove();
        driverMarkerRef.current = null;
      }
      if (driverRouteLineRef.current) {
        driverRouteLineRef.current.remove();
        driverRouteLineRef.current = null;
      }
      currentCarStateRef.current = null;
      return;
    }

    const targetLat = driverLocation.lat;
    const targetLng = driverLocation.lng;
    const targetHeading = driverLocation.heading || 0;
    const status = activeOrder?.status;

    const getRouteTarget = () => {
      if (
        status === 'ACCEPTED' ||
        status === 'DRIVER_ASSIGNED' ||
        status === 'EN_ROUTE' ||
        status === 'PREPARING_OR_ENROUTE' ||
        status === 'DRIVER_ARRIVED'
      ) {
        return { latlng: [pickup.lat, pickup.lng], style: { color: '#2563eb', weight: 4, dashArray: '6, 8', opacity: 0.9 } };
      }
      if ((status === 'PICKED_UP' || status === 'IN_PROGRESS') && dropoff) {
        return { latlng: [dropoff.lat, dropoff.lng], style: { color: '#16a34a', weight: 4, opacity: 0.95 } };
      }
      return null;
    };

    const routeTarget = getRouteTarget();
    if (!routeTarget && driverRouteLineRef.current) {
      driverRouteLineRef.current.remove();
      driverRouteLineRef.current = null;
    }

    if (!driverMarkerRef.current || !currentCarStateRef.current) {
      const pos = [targetLat, targetLng];
      driverMarkerRef.current = L.marker(pos, {
        icon: createCarIcon(targetHeading),
      }).addTo(map);
      currentCarStateRef.current = { lat: targetLat, lng: targetLng, heading: targetHeading };
      if (routeTarget) {
        if (driverRouteLineRef.current) {
          driverRouteLineRef.current.setLatLngs([pos, routeTarget.latlng]);
          driverRouteLineRef.current.setStyle(routeTarget.style);
        } else {
          driverRouteLineRef.current = L.polyline([pos, routeTarget.latlng], routeTarget.style).addTo(map);
        }
      }
      map.panTo(pos, { animate: true, duration: 0.6 });
      return;
    }

    const startState = { ...currentCarStateRef.current };
    if (routeTarget) {
      if (driverRouteLineRef.current) {
        driverRouteLineRef.current.setLatLngs([[startState.lat, startState.lng], routeTarget.latlng]);
        driverRouteLineRef.current.setStyle(routeTarget.style);
      } else {
        driverRouteLineRef.current = L.polyline(
          [[startState.lat, startState.lng], routeTarget.latlng],
          routeTarget.style
        ).addTo(map);
      }
    }

    // Shortest-angle interpolation for heading
    const deltaHeading = ((targetHeading - startState.heading + 540) % 360) - 180;
    // Slightly longer than the 500ms GPS tick so motion is continuous, slow, and smooth
    const duration = 520;
    const startTime = performance.now();

    const animate = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(elapsed / duration, 1);

      const lat = startState.lat + (targetLat - startState.lat) * t;
      const lng = startState.lng + (targetLng - startState.lng) * t;
      const heading = startState.heading + deltaHeading * t;

      currentCarStateRef.current = { lat, lng, heading };
      if (driverMarkerRef.current) {
        driverMarkerRef.current.setLatLng([lat, lng]);
        const el = driverMarkerRef.current.getElement();
        const rotator = el?.querySelector('.car-rotator');
        if (rotator) {
          rotator.style.transform = `rotate(${heading}deg)`;
        }
      }
      if (driverRouteLineRef.current && routeTarget) {
        driverRouteLineRef.current.setLatLngs([[lat, lng], routeTarget.latlng]);
      }

      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(animate);
      } else {
        animFrameRef.current = null;
      }
    };

    animFrameRef.current = requestAnimationFrame(animate);
    if (!map.getBounds().pad(-0.15).contains([targetLat, targetLng])) {
      map.panTo([targetLat, targetLng], { animate: true, duration: 1.0, easeLinearity: 1 });
    }

    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };
  }, [driverLocation, activeOrder?.status, pickup, dropoff]);

  return (
    <div className="relative w-full h-full rounded-2xl overflow-hidden border border-neutral-200 bg-neutral-100 shadow-sm">
      <div ref={mapElRef} className="w-full h-full min-h-[420px] lg:min-h-[560px]" />

      {pinMode && (
        <div className="rb-panel-in absolute top-4 left-1/2 -translate-x-1/2 z-[400] bg-white text-neutral-900 border border-neutral-200 text-xs font-semibold px-4 py-2 rounded-full shadow-lg flex items-center gap-2">
          <LocateFixed className="w-3.5 h-3.5 text-amber-600 animate-pulse" />
          <span>Click anywhere on the map to set {pinMode} location</span>
        </div>
      )}

      {/* Custom Zoom Controls */}
      <div className="absolute bottom-5 right-4 z-[400] flex flex-col bg-white rounded-xl shadow-lg border border-neutral-200 overflow-hidden">
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          className="rb-btn-smooth p-2.5 hover:bg-neutral-100 text-neutral-900 border-b border-neutral-200"
          aria-label="Zoom in"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          className="rb-btn-smooth p-2.5 hover:bg-neutral-100 text-neutral-900"
          aria-label="Zoom out"
        >
          <Minus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
