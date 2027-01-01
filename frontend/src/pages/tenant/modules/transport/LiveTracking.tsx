import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
    AlertTriangle, Bus, ChevronDown, ChevronLeft, Circle, Clock, Gauge, MapPin,
    Navigation, Phone, RefreshCw, Route as RouteIcon, User,
} from "lucide-react";
import api from "@/lib/api";
import LiveBusMap, { busLiveStatus, type LiveBus, type MapLocation, type RoadRouteSummary } from "./LiveBusMap";

type DetailTab = "stops" | "details" | "parents";
const validCoordinate = (value: unknown, min: number, max: number): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const hasLocation = (bus?: LiveBus | null) => !!bus && validCoordinate(bus.lat, -90, 90) && validCoordinate(bus.lng, -180, 180);
const kmh = (mps?: number | null) => mps == null ? "—" : `${Math.round(mps * 3.6)} km/h`;
const fmtTime = (value?: string | null) => value
    ? new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "—";
const ago = (value?: string | null) => {
    if (!value) return "never";
    const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
    if (seconds < 60) return `${seconds}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
};
const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
    const radians = (value: number) => value * Math.PI / 180;
    const dLat = radians(b.lat - a.lat);
    const dLng = radians(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};
const stopStatusComplete = (status?: string) => /^(complete|completed|done|picked[_ -]?up|dropped)$/i.test(String(status || ""));
const formatRoadInstruction = (step: NonNullable<RoadRouteSummary>["instructions"][number]) => {
    const modifier = String(step.modifier || "").replace(/_/g, " ");
    const type = String(step.type || "continue").replace(/_/g, " ");
    const action = type === "depart" ? "Start"
        : type === "arrive" ? "Arrive"
            : type === "turn" ? `Turn${modifier ? ` ${modifier}` : ""}`
                : type === "roundabout" || type === "rotary" ? "At the roundabout"
                    : type === "merge" ? "Merge"
                        : type === "on ramp" ? "Take the ramp"
                            : type === "off ramp" ? "Take the exit"
                                : type === "fork" ? `Keep${modifier ? ` ${modifier}` : ""}`
                                    : type === "end of road" ? `At the end of the road${modifier ? `, turn ${modifier}` : ""}`
                                        : "Continue";
    const road = step.roadName ? ` onto ${step.roadName}` : "";
    const length = step.distanceKm > 0.05 ? ` · ${step.distanceKm.toFixed(1)} km` : "";
    return `${action}${road}${length}`;
};

export default function LiveTracking() {
    const [selected, setSelected] = useState<string | null>(null);
    const [fitVersion, setFitVersion] = useState(0);
    const [routesOpen, setRoutesOpen] = useState(false);
    const [detailTab, setDetailTab] = useState<DetailTab>("stops");
    const [roadRoute, setRoadRoute] = useState<RoadRouteSummary>(null);

    const { data, isLoading, refetch, isFetching } = useQuery({
        queryKey: ["transport_live_buses"],
        queryFn: async () => (await api.get("/transport/live/buses")).data,
        refetchInterval: 2_000,
        refetchIntervalInBackground: true,
        refetchOnWindowFocus: true,
        staleTime: 1_500,
        placeholderData: (previous: any) => previous,
    });
    const buses: LiveBus[] = data?.buses || [];
    const schoolLocation: MapLocation | null = data?.schoolLocation || null;
    const active = buses.find((bus) => bus.busId === selected) || null;
    const locatedCount = useMemo(() => buses.filter(hasLocation).length, [buses]);
    const onlineCount = useMemo(() => buses.filter((bus) => bus.online).length, [buses]);
    const activeTripCount = useMemo(() => buses.filter((bus) => bus.tripState === "started").length, [buses]);

    useEffect(() => {
        if (!buses.length) { setSelected(null); return; }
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
    const trail: Array<{ lat?: number; lng?: number; speed?: number; at?: string }> = trailData?.trail || [];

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

    const tripTrail = useMemo(() => {
        if (!active?.tripStartedAt) return active?.tripState === "started" ? trail : [];
        const start = new Date(active.tripStartedAt).getTime();
        return trail.filter((point) => !point.at || new Date(point.at).getTime() >= start);
    }, [active?.tripStartedAt, active?.tripState, trail]);
    const completedStopIndexes = useMemo(() => {
        if (!active?.stops?.length) return [];
        return active.stops.flatMap((stop, index) => {
            if (stopStatusComplete(stop.status)) return [index];
            if (!validCoordinate(stop.lat, -90, 90) || !validCoordinate(stop.lng, -180, 180)) return [];
            const reachedByTrail = tripTrail.some((point) => validCoordinate(point.lat, -90, 90) && validCoordinate(point.lng, -180, 180)
                && distanceKm({ lat: stop.lat!, lng: stop.lng! }, { lat: point.lat, lng: point.lng }) <= 0.15);
            const reachedNow = hasLocation(active) && distanceKm({ lat: stop.lat!, lng: stop.lng! }, { lat: active.lat!, lng: active.lng! }) <= 0.15;
            return reachedByTrail || reachedNow ? [index] : [];
        });
    }, [active, tripTrail]);

    const completedSet = useMemo(() => new Set(completedStopIndexes), [completedStopIndexes]);
    const stops = active?.stops || [];
    const geocodedStops = stops.filter((stop) => validCoordinate(stop.lat, -90, 90) && validCoordinate(stop.lng, -180, 180));
    const completedGeocodedCount = stops.reduce((count, stop, index) => count + (completedSet.has(index)
        && validCoordinate(stop.lat, -90, 90) && validCoordinate(stop.lng, -180, 180) ? 1 : 0), 0);
    const nextStop = stops.find((stop, index) => !completedSet.has(index)) || null;
    const lastCompletedIndex = [...completedStopIndexes].reverse()[0];
    const lastCompletedStop = lastCompletedIndex == null ? null : stops[lastCompletedIndex];
    const nearbyStop = hasLocation(active) ? stops.find((stop) => validCoordinate(stop.lat, -90, 90) && validCoordinate(stop.lng, -180, 180)
        && distanceKm({ lat: stop.lat!, lng: stop.lng! }, { lat: active.lat!, lng: active.lng! }) <= 0.15) : null;
    const directDistance = hasLocation(active) && validCoordinate(schoolLocation?.lat, -90, 90) && validCoordinate(schoolLocation?.lng, -180, 180)
        ? distanceKm({ lat: active.lat!, lng: active.lng! }, { lat: schoolLocation!.lat!, lng: schoolLocation!.lng! }) : null;
    const liveStatus = active ? busLiveStatus(active) : null;
    const progressPercent = geocodedStops.length ? Math.round(completedGeocodedCount / geocodedStops.length * 100) : 0;

    return (
        <div className="min-h-screen flex-1 bg-[#f5f7f8] p-3 sm:p-5">
            <div className="mx-auto max-w-[1680px]">
                <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e8f0fe] text-[#2878ed]"><Bus className="h-5 w-5" /></div>
                        <div>
                            <h1 className="text-lg font-black text-slate-800">Live bus tracking</h1>
                            <p className="text-[11px] text-slate-500">School routes · GPS refreshes every 2 seconds</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-2 text-[11px] font-bold text-emerald-700"><Circle className="h-2.5 w-2.5 fill-emerald-500 text-emerald-500" />{onlineCount} live</span>
                        <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold text-slate-600 sm:inline-flex"><Bus className="h-3.5 w-3.5" />{activeTripCount} trips</span>
                        <button type="button" onClick={() => setFitVersion((version) => version + 1)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600">Fit map</button>
                        <button type="button" onClick={() => void refetch()} className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600"><RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />Refresh</button>
                    </div>
                </header>

                {isLoading ? (
                    <div className="grid min-h-[620px] place-items-center rounded-2xl border border-slate-200 bg-white text-sm font-bold text-slate-500">Loading live routes…</div>
                ) : buses.length === 0 ? (
                    <div className="grid min-h-[500px] place-items-center rounded-2xl border border-slate-200 bg-white p-8 text-center">
                        <div><Bus className="mx-auto mb-3 h-10 w-10 text-slate-300" /><p className="text-sm font-bold text-slate-600">No buses are assigned to routes yet.</p><p className="mt-1 text-xs text-slate-400">Add buses and routes under Transport to start tracking.</p></div>
                    </div>
                ) : (
                    <section className="grid overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:grid-cols-[390px_minmax(0,1fr)]">
                        <aside className="relative z-10 flex min-h-[620px] flex-col border-b border-slate-200 xl:max-h-[calc(100vh-145px)] xl:min-h-[620px] xl:border-b-0 xl:border-r">
                            <div className="relative border-b border-slate-100 px-4 pb-4 pt-3">
                                <div className="flex items-center justify-between">
                                    <button type="button" onClick={() => setRoutesOpen((open) => !open)} className="flex items-center gap-1 text-xs font-bold text-[#2878ed]"><ChevronLeft className="h-4 w-4" />All routes<ChevronDown className={`ml-1 h-3.5 w-3.5 transition-transform ${routesOpen ? "rotate-180" : ""}`} /></button>
                                    {active && <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${liveStatus?.tone === "live" ? "text-emerald-700" : liveStatus?.tone === "stale" ? "text-amber-700" : "text-rose-700"}`}><Circle className={`h-2.5 w-2.5 fill-current`} />{liveStatus?.label}</span>}
                                </div>
                                {routesOpen && <div className="absolute left-3 right-3 top-11 z-30 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                                    {buses.map((bus) => {
                                        const status = busLiveStatus(bus);
                                        return <button type="button" key={bus.busId} onClick={() => { setSelected(bus.busId); setRoutesOpen(false); setDetailTab("stops"); }} className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left hover:bg-slate-50 ${bus.busId === selected ? "bg-blue-50" : ""}`}>
                                            <span className="min-w-0"><span className="block truncate text-xs font-bold text-slate-800">{bus.routeName || "School bus"}</span><span className="block truncate text-[10px] text-slate-500">{bus.busPlate || "Plate not assigned"} · {bus.driverName || "Driver not assigned"}</span></span>
                                            <span className={`ml-2 text-[9px] font-black ${status.tone === "live" ? "text-emerald-700" : status.tone === "stale" ? "text-amber-700" : "text-rose-700"}`}>{status.label}</span>
                                        </button>;
                                    })}
                                </div>}
                                {active ? <>
                                    <h2 className="mt-3 text-xl font-black tracking-tight text-slate-900">{active.routeName || "School route"}</h2>
                                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500"><User className="h-3.5 w-3.5" />{active.driverName || "Driver not assigned"}</p>
                                    <p className="mt-4 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wide text-[#2878ed]"><Navigation className="h-3.5 w-3.5" />{active.tripState === "started" ? "Live trip in progress" : active.tripState === "paused" ? "Trip paused" : "Route tracking"}</p>

                                    <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[11px]">
                                        <Info label="Current location" value={nearbyStop?.name || (hasLocation(active) ? `${active.lat!.toFixed(5)}, ${active.lng!.toFixed(5)}` : "Waiting for GPS")} tone="green" />
                                        <Info label="Last completed stop" value={lastCompletedStop?.name || "No stop reached yet"} tone="green" />
                                        <Info label="Current speed" value={active.online ? kmh(active.speed) : "GPS stale"} tone="green" />
                                        <Info label="En route to" value={nextStop?.name || (active.tripState === "started" ? "School / route end" : "—")} tone="green" />
                                    </div>
                                    <p className="mt-3 flex items-center gap-1.5 text-[10px] text-slate-500"><Clock className="h-3 w-3" />Last updated {ago(active.lastSeen)}</p>

                                    <div className="mt-4 rounded-xl bg-[#f7f9fc] px-3 py-3">
                                        <div className="mb-2 flex items-center justify-between gap-2">
                                            <span className="text-[10px] font-black uppercase tracking-wide text-slate-500">Route progress</span>
                                            <span className="text-[10px] font-bold text-slate-600">{geocodedStops.length ? `${completedGeocodedCount} of ${geocodedStops.length} stops reached` : "Stop pins not set"}</span>
                                        </div>
                                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-[#2878ed] transition-[width] duration-500" style={{ width: `${progressPercent}%` }} /></div>
                                        <p className="mt-2 text-[10px] text-slate-500">{roadRoute ? `${roadRoute.distanceKm.toFixed(1)} km by road from school · about ${Math.max(1, Math.round(roadRoute.durationMinutes))} min` : directDistance != null ? `${directDistance.toFixed(1)} km direct from school` : "Set the school map pin to show distance and road route"}</p>
                                        {!!roadRoute?.instructions?.length && <div className="mt-1.5 rounded-lg bg-white px-2.5 py-2 text-[10px] text-blue-800"><p className="mb-1 font-black uppercase tracking-wide">OSRM road directions</p>{roadRoute.instructions.slice(0, 3).map((step, index) => <p key={`${step.type}-${step.roadName}-${index}`} className="py-0.5">{index + 1}. {formatRoadInstruction(step)}</p>)}</div>}
                                    </div>
                                </> : <p className="mt-5 text-xs text-slate-500">Select a route to see bus details.</p>}
                            </div>

                            <div className="grid grid-cols-3 border-b border-slate-100 px-3 pt-1">
                                {([ ["stops", "Stops"], ["details", "Details"], ["parents", "Parents"] ] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setDetailTab(key)} className={`border-b-2 px-2 py-3 text-[10px] font-black uppercase tracking-wide transition-colors ${detailTab === key ? "border-[#f2bd21] text-slate-800" : "border-transparent text-slate-400 hover:text-slate-600"}`}>{label}</button>)}
                            </div>

                            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                                {!active ? <p className="py-8 text-center text-xs text-slate-400">Choose a route first.</p> : detailTab === "stops" ? (
                                    <div>
                                        <div className="mb-2 grid grid-cols-[28px_1fr_auto] gap-2 text-[9px] font-black uppercase text-slate-400"><span>#</span><span>Route stop</span><span>Students</span></div>
                                        <ol className="relative space-y-0.5">
                                            <li className="relative grid grid-cols-[28px_1fr_auto] items-start gap-2 rounded-lg px-1 py-2.5">
                                                <span className="relative z-10 grid h-6 w-6 place-items-center rounded-full border-2 border-emerald-600 bg-white text-[9px] font-black text-emerald-700">⌂</span>
                                                <div><p className="text-xs font-bold text-slate-700">{schoolLocation?.name || "School"}</p><p className="mt-0.5 text-[10px] text-slate-400">Trip origin · school pin</p></div>
                                                <span className="text-[10px] text-slate-400">—</span>
                                            </li>
                                            {stops.map((stop, index) => {
                                                const complete = completedSet.has(index);
                                                const hasPoint = validCoordinate(stop.lat, -90, 90) && validCoordinate(stop.lng, -180, 180);
                                                return <li key={`${stop.name}-${index}`} className={`relative grid grid-cols-[28px_1fr_auto] items-start gap-2 rounded-lg px-1 py-2.5 ${complete ? "bg-emerald-50" : ""}`}>
                                                    <span className={`relative z-10 grid h-6 w-6 place-items-center rounded-full border-2 bg-white text-[9px] font-black ${complete ? "border-emerald-600 text-emerald-700" : "border-blue-500 text-blue-600"}`}>{index + 1}</span>
                                                    <div><p className={`text-xs font-bold ${complete ? "text-emerald-800" : "text-slate-700"}`}>{stop.name || `Stop ${index + 1}`}</p><p className="mt-0.5 text-[10px] text-slate-400">{complete ? "Reached by GPS" : hasPoint ? "Upcoming stop" : "Add a stop pin to track progress"}</p></div>
                                                    <span className="pt-1 text-[10px] text-slate-500">{stop.studentCount || 0}</span>
                                                </li>;
                                            })}
                                        </ol>
                                        {!stops.length && <p className="py-8 text-center text-xs text-slate-400">No stops have been added to this route.</p>}
                                    </div>
                                ) : detailTab === "details" ? (
                                    <div className="space-y-3">
                                        <DetailRow icon={<Bus className="h-3.5 w-3.5" />} label="Registration number" value={active.busPlate || "Not assigned"} />
                                        <DetailRow icon={<User className="h-3.5 w-3.5" />} label="Driver" value={active.driverName || "Not assigned"} />
                                        <DetailRow icon={<RouteIcon className="h-3.5 w-3.5" />} label="Students on route" value={String(active.studentCount || 0)} />
                                        <DetailRow icon={<Gauge className="h-3.5 w-3.5" />} label="Speed" value={active.online ? kmh(active.speed) : "Unavailable"} />
                                        <DetailRow icon={<MapPin className="h-3.5 w-3.5" />} label="GPS accuracy" value={active.accuracy == null ? "—" : `±${Math.round(active.accuracy)} m`} />
                                        {active.driverPhone && <a href={`tel:${active.driverPhone}`} className="mt-2 flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700"><Phone className="h-3.5 w-3.5" />Call driver</a>}
                                        {hasLocation(active) && <a href={`https://www.openstreetmap.org/?mlat=${active.lat}&mlon=${active.lng}#map=16/${active.lat}/${active.lng}`} target="_blank" rel="noreferrer" className="block text-[10px] font-bold text-blue-700">Open bus position in OpenStreetMap</a>}
                                    </div>
                                ) : (
                                    <div className="py-5 text-center">
                                        <User className="mx-auto mb-2 h-7 w-7 text-slate-300" />
                                        <p className="text-xs font-bold text-slate-600">{active.studentCount || 0} students assigned to this route</p>
                                        <p className="mx-auto mt-1 max-w-[250px] text-[10px] leading-relaxed text-slate-400">Parent contacts are managed on student and parent profiles.</p>
                                        <Link to="/parents" className="mt-3 inline-flex text-[10px] font-bold text-blue-700">Open parents directory</Link>
                                    </div>
                                )}
                            </div>
                            {active?.tripState === "started" && !active.online && <div className="border-t border-amber-200 bg-amber-50 px-4 py-3 text-[10px] leading-relaxed text-amber-900"><span className="flex items-center gap-1.5 font-black"><AlertTriangle className="h-3.5 w-3.5" />Trip active · GPS stale</span><p className="mt-1">Check the driver app's location permission and mobile data. Last fix: {ago(active.lastSeen)}.</p></div>}
                        </aside>

                        <div className="relative min-h-[580px] bg-slate-100">
                            <LiveBusMap
                                buses={buses}
                                selectedBusId={selected}
                                onSelect={setSelected}
                                trail={tripTrail}
                                fitVersion={fitVersion}
                                schoolLocation={schoolLocation}
                                stops={stops}
                                completedStopIndexes={completedStopIndexes}
                                onRoadRoute={setRoadRoute}
                            />
                        </div>
                    </section>
                )}

                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                        <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3"><h2 className="flex items-center gap-2 text-xs font-black text-slate-800"><AlertTriangle className="h-4 w-4 text-rose-500" />Safety alerts</h2><span className="text-[10px] font-bold text-slate-400">{alerts.length}</span></header>
                        {!alerts.length ? <p className="px-4 py-7 text-center text-xs text-slate-400">No SOS or incidents reported.</p> : <div className="max-h-56 divide-y divide-slate-50 overflow-y-auto">{alerts.map((alert) => <div key={alert.id} className="px-4 py-2.5"><p className="text-xs font-bold text-slate-700">{alert.driverName || "Driver"}{alert.routeName ? ` · ${alert.routeName}` : ""}</p><p className="mt-0.5 text-[11px] text-slate-500">{alert.description}</p><p className="mt-1 text-[9px] text-slate-400">{fmtTime(alert.at)} · {ago(alert.at)}</p></div>)}</div>}
                    </section>
                    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                        <header className="border-b border-slate-100 px-4 py-3"><h2 className="flex items-center gap-2 text-xs font-black text-slate-800"><Navigation className="h-4 w-4 text-blue-600" />Trip activity</h2></header>
                        {!trips.length ? <p className="px-4 py-7 text-center text-xs text-slate-400">No trips recorded yet.</p> : <div className="max-h-56 divide-y divide-slate-50 overflow-y-auto">{trips.map((trip) => <div key={trip.id} className="flex items-center justify-between gap-3 px-4 py-2.5"><div className="min-w-0"><p className="truncate text-xs font-bold text-slate-700">{trip.driverName || "Driver"}{trip.routeName ? ` · ${trip.routeName}` : ""}</p><p className="text-[9px] text-slate-400">Started {fmtTime(trip.startedAt)}{trip.endedAt ? ` · Ended ${fmtTime(trip.endedAt)}` : ""}</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-black uppercase ${trip.state === "started" ? "bg-emerald-100 text-emerald-700" : trip.state === "paused" ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-500"}`}>{trip.state}</span></div>)}</div>}
                    </section>
                </div>
            </div>
        </div>
    );
}

function Info({ label, value, tone }: { label: string; value: string; tone?: "green" }) {
    return <div className="min-w-0"><p className="text-[10px] font-medium text-slate-500">{label}</p><p className={`mt-0.5 truncate text-xs font-bold ${tone === "green" ? "text-emerald-800" : "text-slate-700"}`} title={value}>{value}</p></div>;
}

function DetailRow({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
    return <div className="flex items-center justify-between gap-2 border-b border-slate-50 pb-2"><span className="flex items-center gap-2 text-[10px] text-slate-500">{icon}{label}</span><span className="text-right text-[10px] font-bold text-slate-700">{value}</span></div>;
}
