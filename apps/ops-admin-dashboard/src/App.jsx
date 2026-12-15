import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { io } from 'socket.io-client';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080/api';
const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:8080';

const HUBS = [
  { code: 'PAT-HUB-01', name: 'Patna Central Sortation Hub', lat: 25.5941, lng: 85.1376 },
  { code: 'VNS-HUB-02', name: 'Varanasi Linehaul Hub', lat: 25.3176, lng: 82.9739 },
  { code: 'LKO-HUB-03', name: 'Lucknow Regional Gateway', lat: 26.8467, lng: 80.9462 },
  { code: 'DEL-HUB-04', name: 'Delhi NCR Mega Hub', lat: 28.6139, lng: 77.209 },
];

const PARCEL_STEPS = ['PICKED_UP', 'ORIGIN_HUB', 'IN_TRANSIT', 'DEST_HUB', 'OUT_FOR_DELIVERY', 'DELIVERED'];

export default function App() {
  const [section, setSection] = useState('heatmap'); // heatmap | health | dlq | scanner
  const [services, setServices] = useState([]);
  const [anomalies, setAnomalies] = useState([]);
  const [dlqItems, setDlqItems] = useState([]);
  const [parcels, setParcels] = useState([]);
  const [scanAwb, setScanAwb] = useState('');
  const [scanStatus, setScanStatus] = useState('PICKED_UP');
  const [scanHubIdx, setScanHubIdx] = useState(0);
  const [notice, setNotice] = useState('');

  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const hexLayerRef = useRef(null);
  const driverLayerRef = useRef(null);

  // Initialize Leaflet Map for H3 Surge Heatmap
  useEffect(() => {
    if (section !== 'heatmap') return;
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current).setView([25.605, 85.145], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    hexLayerRef.current = L.layerGroup().addTo(map);
    driverLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [section]);

  async function refreshAll() {
    try {
      const [sysRes, surgeRes, anomRes, dlqRes, parcelRes, drvRes] = await Promise.all([
        fetch(`${API_BASE}/system/status`).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_BASE}/location/surge`).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_BASE}/location/anomalies`).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_BASE}/notifications/dlq`).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_BASE}/tracking/parcels`).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_BASE}/location/drivers/nearby?lat=25.605&lng=85.145&radiusKm=15`).then((r) =>
          r.ok ? r.json() : null
        ),
      ]);

      if (sysRes?.services) setServices(sysRes.services);
      if (anomRes?.anomalies) setAnomalies(anomRes.anomalies);
      if (dlqRes?.items) setDlqItems(dlqRes.items);
      if (parcelRes?.parcels) {
        setParcels(parcelRes.parcels);
        if (!scanAwb && parcelRes.parcels[0]?.awb) setScanAwb(parcelRes.parcels[0].awb);
      }

      if (mapRef.current && hexLayerRef.current && surgeRes?.cells) {
        hexLayerRef.current.clearLayers();
        for (const cell of surgeRes.cells) {
          const color =
            cell.multiplier >= 2.0 ? '#ef4444' : cell.multiplier >= 1.3 ? '#f59e0b' : '#22c55e';
          L.polygon(cell.polygon, {
            color,
            fillColor: color,
            fillOpacity: 0.28,
            weight: 1.5,
          })
            .bindTooltip(
              `H3 ${cell.h3Cell}<br/>Surge: ${cell.multiplier}x (${cell.tier})<br/>Demand: ${cell.demand} / Supply: ${cell.supply}`
            )
            .addTo(hexLayerRef.current);
        }
      }

      if (mapRef.current && driverLayerRef.current && drvRes?.drivers) {
        driverLayerRef.current.clearLayers();
        for (const d of drvRes.drivers) {
          L.circleMarker([d.lat, d.lng], {
            radius: 5,
            color: '#38bdf8',
            fillColor: '#38bdf8',
            fillOpacity: 0.9,
          })
            .bindTooltip(`${d.driverId} (${d.vehicleType})`)
            .addTo(driverLayerRef.current);
        }
      }
    } catch (_err) {
      // Poll again on next tick
    }
  }

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 4000);
    const socket = io(WS_URL, { transports: ['websocket', 'polling'] });
    socket.on('connect', () => socket.emit('ops:subscribe'));
    socket.on('fraud:alert', (alert) => {
      setAnomalies((prev) => [alert, ...prev.slice(0, 29)]);
    });
    return () => {
      clearInterval(timer);
      socket.disconnect();
    };
  }, [section]);

  async function simulateDlq() {
    const res = await fetch(`${API_BASE}/notifications/dlq/simulate`, { method: 'POST' });
    const data = await res.json();
    setNotice(data.message || 'Poison pill sent');
    setTimeout(refreshAll, 800);
  }

  async function replayDlq(id) {
    const res = await fetch(`${API_BASE}/notifications/dlq/${id}/replay`, { method: 'POST' });
    const data = await res.json();
    setNotice(res.ok ? `Replayed DLQ message ${id.slice(0, 8)} to ${data.targetRoutingKey}` : data.message);
    setTimeout(refreshAll, 500);
  }

  async function submitHubScan(e) {
    e.preventDefault();
    if (!scanAwb) return;
    const hub = HUBS[scanHubIdx];
    const res = await fetch(`${API_BASE}/tracking/parcels/${scanAwb}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: scanStatus,
        hubCode: hub.code,
        hubName: hub.name,
        lat: hub.lat,
        lng: hub.lng,
        remarks: `Scanned at ${hub.name}`,
      }),
    });
    const data = await res.json();
    setNotice(res.ok ? `Scan queued (${scanAwb} -> ${scanStatus})` : data.message);
    setTimeout(refreshAll, 700);
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-slate-900 border-b border-slate-800 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-cyan-400">RideBook — Ops Admin Dashboard</h1>
          <p className="text-xs text-slate-400">
            H3 Surge Heatmap • Service Health/Metrics • RabbitMQ DLQ Replay • Parcel Hub Barcode Scanner
          </p>
        </div>
        <div className="flex gap-2">
          {[
            ['heatmap', 'H3 Surge & Fraud'],
            ['health', 'System Health'],
            ['dlq', `RabbitMQ DLQ (${dlqItems.length})`],
            ['scanner', 'Hub Barcode Scanner'],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setSection(key)}
              className={`px-3 py-1.5 rounded text-xs font-semibold ${
                section === key ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {notice && (
        <div className="mx-4 mt-3 bg-cyan-950/60 border border-cyan-800 text-cyan-200 text-xs px-4 py-2 rounded">
          {notice}
        </div>
      )}

      <main className="flex-1 p-4">
        {section === 'heatmap' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-lg overflow-hidden min-h-[540px]">
              <div ref={mapElRef} className="w-full h-full min-h-[540px]" />
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-3 overflow-y-auto max-h-[540px]">
              <h2 className="font-semibold text-rose-400">Fake-GPS Fraud Alerts (&gt;180 km/h)</h2>
              {anomalies.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No anomalies yet. Toggle &quot;Fake-GPS Anomaly Test&quot; in Driver Simulator to test worker_threads detection.
                </p>
              ) : (
                anomalies.map((a) => (
                  <div key={a.id} className="bg-rose-950/40 border border-rose-800 rounded p-2.5 text-xs space-y-1">
                    <div className="font-mono text-rose-300 font-semibold">{a.driverId}</div>
                    <div className="text-slate-200">{a.reason}</div>
                    <div className="text-slate-400">{new Date(a.detectedAt).toLocaleTimeString()}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {section === 'health' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {services.map((s) => (
              <div key={s.service} className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm">{s.service}</span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded font-bold ${
                      s.status === 'UP' ? 'bg-emerald-900 text-emerald-300' : 'bg-rose-900 text-rose-300'
                    }`}
                  >
                    {s.status}
                  </span>
                </div>
                <div className="text-xs text-slate-400">Latency: {s.latencyMs} ms</div>
                {s.metrics && (
                  <div className="text-xs text-slate-300 space-y-0.5 font-mono">
                    <div>Uptime: {s.metrics.uptimeSec}s</div>
                    <div>RSS: {s.metrics.rssMb} MB</div>
                    <div>Avg HTTP: {s.metrics.avgLatencyMs} ms</div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {section === 'dlq' && (
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-amber-300">RabbitMQ Dead Letter Queue (DLQ) & Replay</h2>
              <button
                onClick={simulateDlq}
                className="bg-rose-700 hover:bg-rose-600 px-3 py-1.5 rounded text-xs font-semibold"
              >
                Inject Test Poison-Pill Message
              </button>
            </div>
            {dlqItems.length === 0 ? (
              <p className="text-xs text-slate-400">DLQ is clean (0 failed messages).</p>
            ) : (
              <div className="space-y-2">
                {dlqItems.map((item) => (
                  <div
                    key={item.id}
                    className="bg-slate-800/80 border border-slate-700 rounded p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="font-mono text-amber-300">
                        {item.originalQueue} → {item.dlqRoutingKey} (x-death: {item.deathCount})
                      </div>
                      <div className="text-slate-300">{JSON.stringify(item.payload)}</div>
                    </div>
                    <button
                      onClick={() => replayDlq(item.id)}
                      className="bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 rounded font-semibold"
                    >
                      Replay Message
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {section === 'scanner' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <form onSubmit={submitHubScan} className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-3">
              <h2 className="font-semibold text-amber-400">Hub Barcode Scanner (RabbitMQ Webhook)</h2>
              <input
                value={scanAwb}
                onChange={(e) => setScanAwb(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-sm font-mono"
                placeholder="Enter AWB (OMNI-YYYYMMDD-XXXX)"
              />
              <select
                value={scanStatus}
                onChange={(e) => setScanStatus(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-sm"
              >
                {PARCEL_STEPS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              <select
                value={scanHubIdx}
                onChange={(e) => setScanHubIdx(Number(e.target.value))}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-sm"
              >
                {HUBS.map((h, i) => (
                  <option key={h.code} value={i}>
                    {h.code} — {h.name}
                  </option>
                ))}
              </select>
              <button className="w-full bg-amber-600 hover:bg-amber-500 py-2 rounded text-sm font-semibold">
                Scan Parcel Event
              </button>
            </form>

            <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-2">
              <h2 className="font-semibold text-slate-200">Recent Parcels (Click AWB to Select)</h2>
              {parcels.map((p) => (
                <div
                  key={p.awb}
                  onClick={() => setScanAwb(p.awb)}
                  className="bg-slate-800/80 hover:bg-slate-800 cursor-pointer rounded p-2.5 text-xs flex justify-between"
                >
                  <div>
                    <div className="font-mono text-amber-300 font-semibold">{p.awb}</div>
                    <div className="text-slate-400">
                      {p.senderName} → {p.recipientName} ({p.originHub} → {p.destinationHub})
                    </div>
                  </div>
                  <span className="font-bold text-emerald-400">{p.currentStatus}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
