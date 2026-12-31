import { useEffect, useMemo } from "react";
import { MapContainer, Marker, Polyline, Popup, TileLayer, ZoomControl, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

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
};

const validCoordinate = (value: unknown, min: number, max: number): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

const shortLabel = (bus: Bus) => (bus.busPlate || bus.routeName || "BUS").replace(/[^a-z0-9]/gi, "").slice(0, 4).toUpperCase() || "BUS";

function busIcon(bus: Bus, selected: boolean) {
    const fill = selected ? "#4f46e5" : bus.online ? "#059669" : "#64748b";
    const label = shortLabel(bus).replace(/[&<>"']/g, "");
    return L.divIcon({
        className: "shule-bus-marker",
        html: `<div style="display:flex;align-items:center;justify-content:center;min-width:48px;height:32px;padding:0 8px;background:${fill};color:white;border:2px solid white;border-radius:999px;box-shadow:0 2px 8px #0f172a55;font:800 11px/1 system-ui;white-space:nowrap">${label}</div>`,
        iconSize: [56, 36],
        iconAnchor: [28, 18],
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
                                {bus.busPlate && <span className="block text-slate-600">{bus.busPlate}</span>}
                                {bus.driverName && <span className="block text-slate-600">Driver: {bus.driverName}</span>}
                                {bus.accuracy != null && <span className="block text-slate-600">GPS accuracy: ±{Math.round(bus.accuracy)} m</span>}
                                <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${bus.online ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                                    {bus.online ? "Online" : "Last known location"}
                                </span>
                                {bus.lastSeen && <span className="mt-1 block text-xs text-slate-500">Updated {new Date(bus.lastSeen).toLocaleTimeString()}</span>}
                            </div>
                        </Popup>
                    </Marker>
                ))}
                {selectedBusId && trailPoints.length > 1 && <Polyline positions={trailPoints} pathOptions={{ color: "#4f46e5", weight: 4, opacity: 0.8 }} />}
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
