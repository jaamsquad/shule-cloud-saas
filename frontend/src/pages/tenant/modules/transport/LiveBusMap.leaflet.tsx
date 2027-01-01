import { useEffect, useMemo } from "react";
import { MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, ZoomControl, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./live-bus-map.css";

type Bus = {
    busId: string;
    routeName?: string;
    busPlate?: string;
    driverName?: string;
    driverPhone?: string;
    online?: boolean;
    lastSeen?: string | null;
    lat?: number | null;
    lng?: number | null;
    speed?: number | null;
    heading?: number | null;
    accuracy?: number | null;
    tripState?: "started" | "paused" | null;
    tripStartedAt?: string | null;
};

const validCoordinate = (value: unknown, min: number, max: number): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char] || char));

export const busLiveStatus = (bus: Pick<Bus, "online" | "tripState">) => {
    if (bus.online) return bus.tripState === "started"
        ? { label: "LIVE · TRIP ACTIVE", tone: "live" }
        : { label: "GPS LIVE", tone: "live" };
    if (bus.tripState === "started") return { label: "TRIP ACTIVE · GPS STALE", tone: "stale" };
    if (bus.tripState === "paused") return { label: "TRIP PAUSED", tone: "stale" };
    return { label: "LAST KNOWN LOCATION", tone: "offline" };
};

function busIcon(bus: Bus, selected: boolean) {
    const status = busLiveStatus(bus);
    const statusColor = status.tone === "live" ? "#16a34a" : status.tone === "stale" ? "#f59e0b" : "#94a3b8";
    const label = escapeHtml((bus.busPlate || bus.routeName || "School bus").trim().slice(0, 18));
    const rotation = Number.isFinite(bus.heading) ? Number(bus.heading) - 90 : -90;
    return L.divIcon({
        className: "sc-live-bus-icon",
        html: `<div class="sc-bus-marker-wrap ${selected ? "is-selected" : ""}">
            <span class="sc-bus-status-dot ${bus.online ? "is-live" : ""}" style="--bus-status:${statusColor}"></span>
            <svg class="sc-bus-vehicle" style="transform:rotate(${rotation}deg)" viewBox="0 0 56 40" role="img" aria-label="Yellow school bus">
                <path d="M5 11a6 6 0 0 1 6-6h25a11 11 0 0 1 11 11v12H5z" fill="#f5c518" stroke="#805d00" stroke-width="2"/>
                <path d="M35 6h2a10 10 0 0 1 10 10v3H35z" fill="#dbeafe" stroke="#805d00" stroke-width="1.5"/>
                <rect x="10" y="10" width="7" height="8" rx="1" fill="#bfdbfe" stroke="#805d00" stroke-width="1"/>
                <rect x="20" y="10" width="7" height="8" rx="1" fill="#bfdbfe" stroke="#805d00" stroke-width="1"/>
                <rect x="29" y="10" width="5" height="8" rx="1" fill="#bfdbfe" stroke="#805d00" stroke-width="1"/>
                <path d="M6 22h41v5H6z" fill="#eab308"/><path d="M4 28h44" stroke="#422006" stroke-width="2"/>
                <circle cx="15" cy="29" r="5" fill="#1f2937" stroke="#f8fafc" stroke-width="1.5"/><circle cx="39" cy="29" r="5" fill="#1f2937" stroke="#f8fafc" stroke-width="1.5"/>
                <circle cx="48" cy="22" r="2" fill="#fef3c7"/>
            </svg>
            <span class="sc-bus-plate">${label}</span>
        </div>`,
        iconSize: [104, 72],
        iconAnchor: [52, 36],
    });
}

function FitLocations({ buses, fitVersion }: { buses: Bus[]; fitVersion: number }) {
    const map = useMap();
    const locations = buses.filter((bus) => validCoordinate(bus.lat, -90, 90) && validCoordinate(bus.lng, -180, 180));
    const ids = locations.map((bus) => bus.busId).sort().join("|");

    useEffect(() => {
        if (!locations.length) return;
        const points = locations.map((bus) => [bus.lat!, bus.lng!] as [number, number]);
        if (points.length === 1) map.setView(points[0], Math.max(map.getZoom(), 13), { animate: true });
        else map.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 14, animate: true });
    // Refit when the set of located buses changes or the user explicitly requests it,
    // not on every GPS poll (which would fight the user's map gestures).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, ids, fitVersion]);

    return null;
}

export default function LiveBusMap({
    buses,
    selectedBusId,
    onSelect,
    trail = [],
    fitVersion = 0,
}: {
    buses: Bus[];
    selectedBusId: string | null;
    onSelect: (id: string) => void;
    trail?: Array<{ lat?: number; lng?: number }>;
    fitVersion?: number;
}) {
    const located = useMemo(() => buses.filter((bus) =>
        validCoordinate(bus.lat, -90, 90) && validCoordinate(bus.lng, -180, 180)), [buses]);
    const trailPoints = useMemo(() => trail.filter((point) =>
        validCoordinate(point.lat, -90, 90) && validCoordinate(point.lng, -180, 180))
        .map((point) => [point.lat!, point.lng!] as [number, number]), [trail]);

    return (
        <div className="relative h-[420px] sm:h-[500px] lg:h-[560px] w-full overflow-hidden rounded-b-2xl bg-slate-100">
            <MapContainer center={[-0.5, 37.9]} zoom={6} scrollWheelZoom zoomControl={false} preferCanvas className="h-full w-full">
                <TileLayer
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                    keepBuffer={4}
                />
                <ZoomControl position="bottomright" />
                <FitLocations buses={buses} fitVersion={fitVersion} />
                {located.map((bus) => (
                    <Marker
                        key={bus.busId}
                        position={[bus.lat!, bus.lng!]}
                        icon={busIcon(bus, bus.busId === selectedBusId)}
                        eventHandlers={{ click: () => onSelect(bus.busId) }}
                        zIndexOffset={bus.busId === selectedBusId ? 1000 : 0}
                    >
                        <Popup>
                            <div className="min-w-40 text-sm">
                                <b className="block text-slate-900">{bus.routeName || "School bus"}</b>
                                <span className="block text-slate-600">Plate: {bus.busPlate || "Not assigned"}</span>
                                {bus.driverName && <span className="block text-slate-600">Driver: {bus.driverName}</span>}
                                <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${bus.online ? "bg-emerald-100 text-emerald-700" : bus.tripState === "started" || bus.tripState === "paused" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}>
                                    {busLiveStatus(bus).label}
                                </span>
                                <span className="mt-1 block text-slate-600">{bus.online && Number(bus.speed || 0) > 0.5 ? `Moving · ${Math.round(Number(bus.speed) * 3.6)} km/h` : bus.online ? "GPS updating · stopped" : "Movement unavailable until GPS updates"}</span>
                                {bus.accuracy != null && <span className="block text-slate-600">GPS accuracy: ±{Math.round(bus.accuracy)} m</span>}
                                {bus.lastSeen && <span className="mt-1 block text-xs text-slate-500">Updated {new Date(bus.lastSeen).toLocaleTimeString()}</span>}
                            </div>
                        </Popup>
                        <Tooltip direction="bottom" offset={[0, 28]} permanent={bus.busId === selectedBusId} opacity={1} className="sc-bus-marker-tooltip">
                            <span className="font-extrabold">{bus.busPlate || bus.routeName || "School bus"}</span>
                            {bus.busId === selectedBusId && <span className="block">{bus.driverName || "Driver not assigned"} · {busLiveStatus(bus).label}</span>}
                        </Tooltip>
                    </Marker>
                ))}
                {selectedBusId && trailPoints.length > 1 && <Polyline positions={trailPoints} pathOptions={{ color: "#eab308", weight: 5, opacity: 0.9 }} />}
            </MapContainer>
            {!located.length && (
                <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center p-6">
                    <div className="rounded-xl border border-white/70 bg-white/95 px-5 py-4 text-center shadow-lg">
                        <p className="text-sm font-bold text-slate-700">No bus has sent a GPS location yet</p>
                        <p className="mt-1 text-xs text-slate-500">Locations appear here as soon as a driver app reports GPS.</p>
                    </div>
                </div>
            )}
            <div className="pointer-events-none absolute left-3 top-3 z-[500] rounded-lg bg-white/95 px-3 py-2 text-xs font-bold text-slate-700 shadow">
                {located.length} of {buses.length} buses on map
            </div>
        </div>
    );
}
