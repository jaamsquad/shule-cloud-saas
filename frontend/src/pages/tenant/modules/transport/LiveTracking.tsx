import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
    Bus, MapPin, Loader2, RefreshCw, Gauge, BatteryMedium, Clock, Navigation,
    Phone, User, Circle, ExternalLink, Route as RouteIcon, AlertTriangle, LocateFixed,
}
from "lucide-react";
import api from "@/lib/api";
import LiveBusMap, { busLiveStatus } from "./LiveBusMap";

const ago = (iso: string | null) => {
    if (!iso) return "never";
    const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (seconds < 60) return `${seconds}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
};
const kmh = (mps: number | null) => (mps == null ? "—" : `${Math.round(mps * 3.6)} km/h`);
const fmtTime = (iso: any) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—");
const hasLocation = (bus: any) => Number.isFinite(bus?.lat) && Number.isFinite(bus?.lng) && bus.lat >= -90 && bus.lat <= 90 && bus.lng >= -180 && bus.lng <= 180;

export default function LiveTracking() {
    const [selected, setSelected] = useState<string | null>(null);
    const [fitVersion, setFitVersion] = useState(0);

    // Keep the existing map visible while the lightweight live snapshot refreshes.
    const { data, isLoading, refetch, isFetching } = useQuery({
        queryKey: ["transport_live_buses"],
        queryFn: async () => (await api.get("/transport/live/buses")).data,
        refetchInterval: 2_000,
        refetchIntervalInBackground: true,
        refetchOnWindowFocus: true,
        staleTime: 1_500,
        placeholderData: (previous: any) => previous,
    });
    const buses: any[] = data?.buses || [];
    const active = buses.find((bus) => bus.busId === selected) || null;
    const locatedCount = useMemo(() => buses.filter(hasLocation).length, [buses]);
    const onlineCount = useMemo(() => buses.filter((bus) => bus.online).length, [buses]);
    const activeTripCount = useMemo(() => buses.filter((bus) => bus.tripState === "started").length, [buses]);

    useEffect(() => {
        if (!buses.length) return;
        setSelected((current) => {
            if (current && buses.some((bus) => bus.busId === current)) return current;
            return buses.find((bus) => bus.tripState === "started")?.busId
                || buses.find((bus) => bus.online)?.busId
                || buses.find(hasLocation)?.busId
                || buses[0].busId;
        });
    }, [buses]);

    const { data: trailData } = useQuery({
        queryKey: ["transport_live_trail", selected],
        enabled: !!selected,
        refetchInterval: 2_000,
        refetchIntervalInBackground: true,
        queryFn: async () => (await api.get(`/transport/live/trail/${selected}`, { params: { limit: 300 } })).data,
    });
    const trail: any[] = trailData?.trail || [];

    const { data: alertsData } = useQuery({
        queryKey: ["transport_alerts"],
        queryFn: async () => (await api.get("/transport/alerts")).data,
        refetchInterval: 15_000,
    });
    const alerts: any[] = alertsData?.alerts || [];
    const { data: tripsData } = useQuery({
        queryKey: ["transport_trips"],
        queryFn: async () => (await api.get("/transport/live/trips")).data,
        refetchInterval: 15_000,
    });
    const trips: any[] = Array.isArray(tripsData) ? tripsData : [];

    return (
        <div className="min-h-screen flex-1 bg-[#f4f7f6] p-4 sm:p-6">
            <div className="mx-auto max-w-7xl">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#5C67F2] text-white"><MapPin className="h-5 w-5" /></div>
                        <div>
                            <h1 className="text-xl font-black text-slate-800">Live Bus Tracking</h1>
                            <p className="text-xs text-slate-500">Live trips, GPS freshness, and bus movement</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 sm:gap-3">
                        <span className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">
                            <Circle className="h-2.5 w-2.5 fill-emerald-500 text-emerald-500" /> {onlineCount} GPS live
                        </span>
                        <span className="flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800">
                            <Bus className="h-3.5 w-3.5" /> {activeTripCount} trips active
                        </span>
                        <button onClick={() => setFitVersion((value) => value + 1)} disabled={!locatedCount}
                            className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 disabled:opacity-50" title="Fit all buses on the map">
                            <LocateFixed className="h-3.5 w-3.5" /> Fit buses
                        </button>
                        <button onClick={() => void refetch()} className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600">
                            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} /> Refresh
                        </button>
                    </div>
                </div>

                {isLoading ? (
                    <div className="py-24 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-[#5C67F2]" /></div>
                ) : buses.length === 0 ? (
                    <div className="rounded-2xl border border-slate-100 bg-white py-16 text-center shadow-sm">
                        <Bus className="mx-auto mb-3 h-10 w-10 text-slate-300" />
                        <p className="text-sm font-bold text-slate-500">No buses have been added yet.</p>
                        <p className="mt-1 text-xs text-slate-400">Add school routes and buses to see them here.</p>
                    </div>
                ) : (
                    <>
                        <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
                                <div>
                                    <h2 className="flex items-center gap-2 text-sm font-black text-slate-800"><MapPin className="h-4 w-4 text-[#5C67F2]" /> All bus locations</h2>
                                    <p className="mt-0.5 text-[11px] text-slate-500">GPS refreshes every 2 seconds. A green LIVE marker means fresh GPS; an active trip with stale GPS is shown separately.</p>
                                </div>
                                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">{onlineCount} GPS live · {locatedCount} last positions · {buses.length} buses</span>
                            </div>
                            <LiveBusMap buses={buses} selectedBusId={selected} onSelect={setSelected} trail={trail} fitVersion={fitVersion} />
                        </section>

                        {active?.tripState === "started" && !active.online && (
                            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                                <p><b>Trip is active, but GPS has not updated in the last 30 seconds.</b> The map will move when the Driver app sends a fresh location. Check the driver phone’s location permission, mobile data, and that the trip is still running in the app. Last GPS fix: {ago(active.lastSeen)}.</p>
                            </div>
                        )}

                        <section className="mt-5">
                            <div className="mb-3 flex items-center justify-between">
                                <h2 className="text-sm font-black text-slate-800">School buses</h2>
                                <span className="text-xs text-slate-500">Select a bus to view its driver and location trail</span>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                {buses.map((bus) => {
                                    const liveStatus = busLiveStatus(bus);
                                    return <button key={bus.busId} onClick={() => setSelected(bus.busId)}
                                        className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition-colors ${active?.busId === bus.busId ? "border-[#5C67F2] ring-1 ring-[#5C67F2]/30" : "border-slate-100 hover:border-slate-300"}`}>
                                        <div className="mb-2 flex items-center justify-between gap-2">
                                            <span className="flex items-center gap-2 font-black text-slate-800"><Bus className="h-4 w-4 text-[#5C67F2]" /> {bus.routeName || "School bus"}</span>
                                            <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${liveStatus.tone === "live" ? "bg-emerald-100 text-emerald-700" : liveStatus.tone === "stale" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-500"}`}>
                                                <Circle className={`h-2 w-2 ${bus.online ? "fill-emerald-500 text-emerald-500" : liveStatus.tone === "stale" ? "fill-amber-500 text-amber-500" : "fill-slate-400 text-slate-400"}`} /> {liveStatus.label}
                                            </span>
                                        </div>
                                        <div className="space-y-0.5 text-[11px] text-slate-500">
                                            <p className="flex items-center gap-1.5"><RouteIcon className="h-3 w-3" /> Plate: {bus.busPlate || "Not assigned"}</p>
                                            <p className="flex items-center gap-1.5"><User className="h-3 w-3" /> {bus.driverName || "Driver not assigned"}{bus.coDriver ? ` · ${bus.coDriver}` : ""}</p>
                                            {bus.tripState && <p className="font-bold text-amber-700">Trip {bus.tripState}</p>}
                                            <p className="flex items-center gap-1.5"><Clock className="h-3 w-3" /> Last GPS fix {ago(bus.lastSeen)}</p>
                                            {bus.lat != null && bus.lng != null && <p className="font-mono text-[10px]">{bus.lat.toFixed(5)}, {bus.lng.toFixed(5)}</p>}
                                            {(bus.studentCount > 0 || (bus.stops?.length ?? 0) > 0) && <p className="text-slate-400">{bus.studentCount || 0} students · {(bus.stops?.length ?? 0)} stops</p>}
                                        </div>
                                        <div className="mt-2 flex items-center gap-3 text-[11px] font-bold">
                                            <span className="flex items-center gap-1 text-slate-600"><Gauge className="h-3 w-3" /> {bus.online && Number(bus.speed || 0) > 0.5 ? "Moving · " : "Speed · "}{kmh(bus.speed)}</span>
                                            {bus.battery != null && <span className="flex items-center gap-1 text-slate-600"><BatteryMedium className="h-3 w-3" /> {bus.battery}%</span>}
                                        </div>
                                    </button>;
                                })}
                            </div>
                        </section>

                        {active && <section className="mt-5 overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                                <div>
                                    <h2 className="flex items-center gap-2 font-black text-slate-800"><Navigation className="h-4 w-4 text-[#5C67F2]" /> {active.routeName || "School bus"}</h2>
                                    <p className="mt-1 text-xs text-slate-500">{active.busPlate || ""}{active.driverName ? ` · ${active.driverName}` : ""}</p>
                                </div>
                                {hasLocation(active) && <a href={`https://www.google.com/maps?q=${active.lat},${active.lng}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-bold text-[#5C67F2]">Open in Maps <ExternalLink className="h-3 w-3" /></a>}
                            </div>
                            <div className="grid grid-cols-2 divide-x divide-slate-100 border-b border-slate-100 text-center sm:grid-cols-5">
                                <Stat label="Speed" value={kmh(active.speed)} icon={<Gauge className="h-3.5 w-3.5" />} />
                                <Stat label="Battery" value={active.battery != null ? `${active.battery}%` : "—"} icon={<BatteryMedium className="h-3.5 w-3.5" />} />
                                <Stat label="Last seen" value={ago(active.lastSeen)} icon={<Clock className="h-3.5 w-3.5" />} />
                                <Stat label="GPS accuracy" value={active.accuracy != null ? `±${Math.round(active.accuracy)} m` : "—"} icon={<LocateFixed className="h-3.5 w-3.5" />} />
                                <Stat label="Status" value={busLiveStatus(active).label} icon={<Circle className="h-3.5 w-3.5" />} />
                            </div>
                            <div className="grid gap-4 p-5 sm:grid-cols-2">
                                <div><p className="mb-1 text-[10px] font-black uppercase text-slate-400">Driver</p><p className="flex items-center gap-2 text-sm font-bold text-slate-700"><User className="h-4 w-4 text-slate-400" /> {active.driverName || "—"}</p>{active.driverPhone && <a href={`tel:${active.driverPhone}`} className="mt-1 flex items-center gap-1.5 text-xs font-bold text-[#5C67F2]"><Phone className="h-3 w-3" /> {active.driverPhone}</a>}</div>
                                <div><p className="mb-1 text-[10px] font-black uppercase text-slate-400">Coordinates</p><p className="font-mono text-xs text-slate-600">{hasLocation(active) ? `${active.lat.toFixed(5)}, ${active.lng.toFixed(5)}` : "No GPS location reported"}</p></div>
                            </div>
                            <div className="border-t border-slate-100">
                                <div className="flex items-center justify-between px-5 py-3"><h3 className="text-sm font-black text-slate-800">Location trail</h3><span className="text-[11px] text-slate-400">{trail.length} points</span></div>
                                {!trail.length ? <p className="py-8 text-center text-sm text-slate-400">No trail recorded yet.</p> : <div className="max-h-72 overflow-y-auto"><table className="w-full text-xs"><thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="px-4 py-2 text-left font-black">Time</th><th className="px-3 py-2 text-left font-black">Location</th><th className="px-3 py-2 text-center font-black">Speed</th></tr></thead><tbody>{trail.slice().reverse().map((point, index) => <tr key={`${point.at}-${index}`} className="border-t border-slate-50"><td className="px-4 py-2 text-slate-500">{fmtTime(point.at)}</td><td className="px-3 py-2 font-mono text-slate-600">{point.lat?.toFixed(5)}, {point.lng?.toFixed(5)}</td><td className="px-3 py-2 text-center text-slate-600">{kmh(point.speed)}</td></tr>)}</tbody></table></div>}
                            </div>
                        </section>}
                    </>
                )}

                <div className="mt-6 grid gap-6 lg:grid-cols-2">
                    <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
                        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3"><h3 className="flex items-center gap-2 text-sm font-black text-slate-800"><AlertTriangle className="h-4 w-4 text-rose-500" /> Safety Alerts</h3>{alerts.length > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-black text-rose-600">{alerts.length}</span>}</div>
                        {!alerts.length ? <p className="py-8 text-center text-sm text-slate-400">No SOS or incidents reported.</p> : <div className="max-h-72 divide-y divide-slate-50 overflow-y-auto">{alerts.map((alert) => <div key={alert.id} className="flex items-start gap-3 px-5 py-3"><span className={`mt-0.5 flex-shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${alert.kind === "sos" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700"}`}>{alert.kind === "sos" ? "SOS" : "Incident"}</span><div className="min-w-0 flex-1"><p className="text-sm font-bold text-slate-700">{alert.driverName || "Driver"}{alert.routeName ? ` · ${alert.routeName}` : ""}</p><p className="text-xs text-slate-500">{alert.description}</p><p className="mt-0.5 text-[10px] text-slate-400">{fmtTime(alert.at)} · {ago(alert.at)}{alert.lat != null && <> · <a href={`https://www.google.com/maps?q=${alert.lat},${alert.lng}`} target="_blank" rel="noreferrer" className="font-bold text-[#5C67F2]">view location</a></>}</p></div></div>)}</div>}
                    </div>
                    <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
                        <div className="border-b border-slate-100 px-5 py-3"><h3 className="flex items-center gap-2 text-sm font-black text-slate-800"><Navigation className="h-4 w-4 text-[#5C67F2]" /> Trip Activity</h3></div>
                        {!trips.length ? <p className="py-8 text-center text-sm text-slate-400">No trips recorded yet.</p> : <div className="max-h-72 divide-y divide-slate-50 overflow-y-auto">{trips.map((trip) => <div key={trip.id} className="flex items-center justify-between px-5 py-3"><div className="min-w-0"><p className="truncate text-sm font-bold text-slate-700">{trip.driverName || "Driver"}{trip.routeName ? ` · ${trip.routeName}` : ""}</p><p className="text-[10px] text-slate-400">Started {fmtTime(trip.startedAt)}{trip.endedAt ? ` · Ended ${fmtTime(trip.endedAt)}` : ""}</p></div><span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${trip.state === "started" ? "bg-emerald-100 text-emerald-700" : trip.state === "paused" ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-500"}`}>{trip.state}</span></div>)}</div>}
                    </div>
                </div>
            </div>
        </div>
    );
}

function Stat({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
    return <div className="py-3"><p className="flex items-center justify-center gap-1 text-[9px] font-black uppercase tracking-wide text-slate-400">{icon} {label}</p><p className="mt-0.5 text-sm font-black text-slate-700">{value}</p></div>;
}
