import { useEffect, useMemo, useRef, useState } from "react";
import {
    AttributionControl,
    LngLatBounds,
    Map as MapLibreMap,
    Marker,
    NavigationControl,
    Popup,
    ScaleControl,
    setWorkerUrl,
    type StyleSpecification,
} from "maplibre-gl";
import mapLibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { Feature, FeatureCollection, LineString } from "geojson";
import { registerLiveRouteOverlay, updateLiveRouteOverlay } from "./liveRouteOverlay";
import "maplibre-gl/dist/maplibre-gl.css";
import "./live-bus-map.css";

setWorkerUrl(mapLibreWorkerUrl);

export type LiveBus = {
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
    battery?: number | null;
    studentCount?: number;
    tripState?: "started" | "paused" | null;
    tripStartedAt?: string | null;
    stops?: Array<{ name?: string; lat?: number | null; lng?: number | null; status?: string; studentCount?: number }>;
};

export type MapLocation = { name?: string; address?: string; lat?: number | null; lng?: number | null };
export type RoadRouteInstruction = { type: string; modifier?: string; roadName?: string; distanceKm: number };
export type RoadRouteSummary = { distanceKm: number; durationMinutes: number; source: "osrm" | "gps"; instructions: RoadRouteInstruction[] } | null;

const LIGHT_STYLE = "https://tiles.openfreemap.org/styles/positron";
const DARK_STYLE = "https://tiles.openfreemap.org/styles/dark";
const OSM_RASTER_FALLBACK: StyleSpecification = {
    version: 8,
    sources: {
        osmFallback: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        },
    },
    layers: [{ id: "osmFallback", type: "raster", source: "osmFallback", minzoom: 0, maxzoom: 19 }],
};
// FOSSGIS operates a free OSRM endpoint with a one-request-per-second limit.
// Set VITE_OSRM_BASE_URL to a ShuleCloud-managed OSRM instance for higher scale.
const OSRM_BASE = String(import.meta.env.VITE_OSRM_BASE_URL || "https://routing.openstreetmap.de/routed-car").replace(/\/+$/, "");

const validCoordinate = (value: unknown, min: number, max: number): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const validPoint = (point?: { lat?: number | null; lng?: number | null } | null) =>
    !!point && validCoordinate(point.lat, -90, 90) && validCoordinate(point.lng, -180, 180);
const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char] || char));
const emptyLine: FeatureCollection<LineString> = { type: "FeatureCollection", features: [] };

export const busLiveStatus = (bus: Pick<LiveBus, "online" | "tripState" | "lastSeen">) => {
    if (bus.online) return { label: "LIVE", tone: "live" as const };
    const lastSeenTime = bus.lastSeen ? new Date(bus.lastSeen).getTime() : 0;
    if (bus.tripState === "started" || bus.tripState === "paused" || (lastSeenTime > 0 && Date.now() - lastSeenTime < 10 * 60_000)) {
        return { label: "STALE", tone: "stale" as const };
    }
    return { label: "OFFLINE", tone: "offline" as const };
};

const busSvg = `<svg viewBox="0 0 64 44" aria-hidden="true"><path d="M5 12a6 6 0 0 1 6-6h28a13 13 0 0 1 13 13v11H5z" fill="#f7c948" stroke="#805d00" stroke-width="2"/><path d="M39 7h1a12 12 0 0 1 12 12v3H39z" fill="#dbeafe" stroke="#805d00" stroke-width="1.5"/><rect x="10" y="11" width="8" height="8" rx="1" fill="#bfdbfe" stroke="#805d00"/><rect x="21" y="11" width="8" height="8" rx="1" fill="#bfdbfe" stroke="#805d00"/><rect x="32" y="11" width="5" height="8" rx="1" fill="#bfdbfe" stroke="#805d00"/><path d="M6 23h45v5H6z" fill="#eab308"/><circle cx="16" cy="31" r="5" fill="#18212f" stroke="#fff" stroke-width="1.5"/><circle cx="42" cy="31" r="5" fill="#18212f" stroke="#fff" stroke-width="1.5"/><circle cx="52" cy="24" r="2" fill="#fff7cc"/></svg>`;

function vehicleHtml(bus: LiveBus, selected: boolean) {
    const status = busLiveStatus(bus);
    const plate = escapeHtml(bus.busPlate || bus.routeName || "School bus");
    return `<span class="sc-ml-bus ${selected ? "is-selected" : ""} is-${status.tone}" aria-label="${plate} ${status.label}">
        <span class="sc-ml-bus-status"></span><span class="sc-ml-bus-art" style="--bus-heading:${Number(bus.heading || 0)}deg">${busSvg}</span>
        <span class="sc-ml-bus-plate">${plate}</span>
    </span>`;
}

function vehiclePopupHtml(bus: LiveBus) {
    const status = busLiveStatus(bus);
    const speed = bus.speed == null ? "—" : `${Math.round(bus.speed * 3.6)} km/h`;
    const updated = bus.lastSeen ? new Date(bus.lastSeen).toLocaleTimeString() : "No GPS fix";
    return `<section class="sc-ml-popup">
        <header><strong>${escapeHtml(bus.routeName || "School bus")}</strong><span class="sc-ml-popup-status ${status.tone}">${status.label}</span></header>
        <p class="sc-ml-popup-plate">${escapeHtml(bus.busPlate || "Plate not assigned")}</p>
        <dl><div><dt>Driver</dt><dd>${escapeHtml(bus.driverName || "Not assigned")}</dd></div><div><dt>Speed</dt><dd>${speed}</dd></div><div><dt>Trip</dt><dd>${bus.tripState === "started" ? "In progress" : bus.tripState === "paused" ? "Paused" : "No active trip"}</dd></div></dl>
        <small>GPS updated ${escapeHtml(updated)}</small>
    </section>`;
}

function makeStopElement(index: number, completed: boolean) {
    const element = document.createElement("div");
    element.className = `sc-ml-stop ${completed ? "is-complete" : ""}`;
    element.textContent = String(index + 1);
    element.setAttribute("aria-label", `${completed ? "Completed" : "Upcoming"} stop ${index + 1}`);
    return element;
}

function makeSchoolElement(name: string) {
    const element = document.createElement("div");
    element.className = "sc-ml-school-pin";
    element.innerHTML = `<span class="sc-ml-school-symbol">⌂</span><span class="sc-ml-school-label">${escapeHtml(name || "School")}</span>`;
    element.setAttribute("aria-label", `${name || "School"} location`);
    return element;
}

function routeCollection(coordinates: number[][]): FeatureCollection<LineString> {
    if (coordinates.length < 2) return emptyLine;
    const feature: Feature<LineString> = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } };
    return { type: "FeatureCollection", features: [feature] };
}

export default function LiveBusMap({
    buses,
    selectedBusId,
    onSelect,
    trail = [],
    fitVersion = 0,
    schoolLocation,
    stops = [],
    completedStopIndexes = [],
    onRoadRoute,
}: {
    buses: LiveBus[];
    selectedBusId: string | null;
    onSelect: (id: string) => void;
    trail?: Array<{ lat?: number | null; lng?: number | null; at?: string | null }>;
    fitVersion?: number;
    schoolLocation?: MapLocation | null;
    stops?: LiveBus["stops"];
    completedStopIndexes?: number[];
    onRoadRoute?: (route: RoadRouteSummary) => void;
}) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const busMarkersRef = useRef(new Map<string, Marker>());
    const stopMarkersRef = useRef(new Map<string, Marker>());
    const schoolMarkerRef = useRef<Marker | null>(null);
    const routeDataRef = useRef<FeatureCollection<LineString>>(emptyLine);
    const routeSourceReadyRef = useRef(false);
    const routeAbortRef = useRef<AbortController | null>(null);
    const routeRequestAtRef = useRef(0);
    const fallbackTimerRef = useRef<number | null>(null);
    const fallbackTimerDelayRef = useRef<number | null>(null);
    const fallbackAttemptedRef = useRef(false);
    const loggedMapErrorsRef = useRef(new Set<string>());
    const loggedRouteErrorRef = useRef('');
    const routeCacheRef = useRef(new Map<string, { geometry: number[][]; distanceKm: number; durationMinutes: number; instructions: RoadRouteInstruction[] }>());
    const [styleMode, setStyleMode] = useState<"light" | "dark">("light");
    const [basemapFallback, setBasemapFallback] = useState(false);
    const [basemapError, setBasemapError] = useState("");
    const [routeSourceLabel, setRouteSourceLabel] = useState<"road" | "gps" | "none">("none");
    const [routeSummary, setRouteSummary] = useState<RoadRouteSummary>(null);

    const selectedBus = buses.find((bus) => bus.busId === selectedBusId) || null;
    const locatedBuses = useMemo(() => buses.filter(validPoint), [buses]);
    const validStops = useMemo(() => (stops || []).map((stop, originalIndex) => ({ stop, originalIndex }))
        .filter(({ stop }) => validPoint(stop)), [stops]);
    const fitKey = useMemo(() => [
        selectedBusId || "",
        locatedBuses.map((bus) => bus.busId).sort().join(","),
        validPoint(schoolLocation) ? `${schoolLocation!.lat},${schoolLocation!.lng}` : "school-none",
        validStops.map(({ stop }) => `${stop.lat},${stop.lng}`).join(";"),
    ].join("|"), [selectedBusId, locatedBuses, schoolLocation, validStops]);

    const updateRouteSource = (map: MapLibreMap) => {
        if (mapRef.current !== map || !routeSourceReadyRef.current || !map.isStyleLoaded()) return;
        try {
            if (!updateLiveRouteOverlay(map, routeDataRef.current)) {
                routeSourceReadyRef.current = false;
                return;
            }
        } catch (error: any) {
            routeSourceReadyRef.current = false;
            const message = String(error?.message || error || "Could not update the live route.");
            if (loggedRouteErrorRef.current !== message) {
                loggedRouteErrorRef.current = message;
                console.warn("MapLibre live route update failed", message);
            }
        }
    };

    useEffect(() => {
        if (!containerRef.current || mapRef.current) return;
        const startPoint = validPoint(schoolLocation) ? schoolLocation : locatedBuses[0];
        const map = new MapLibreMap({
            container: containerRef.current,
            style: LIGHT_STYLE,
            center: validPoint(startPoint) ? [startPoint.lng!, startPoint.lat!] : [36.8219, -1.2921],
            zoom: validPoint(startPoint) ? 12 : 6,
            attributionControl: false,
            pitchWithRotate: true,
            dragRotate: true,
            touchPitch: true,
        });
        map.addControl(new NavigationControl({ showCompass: true, showZoom: true, visualizePitch: true }), "top-right");
        map.addControl(new ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-left");
        map.addControl(new AttributionControl({
            compact: true,
            customAttribution: '<a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">Routing by OSRM / FOSSGIS</a> · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">Fix the map</a>',
        }), "bottom-right");
        mapRef.current = map;

        const ensureRouteLayer = () => {
            if (mapRef.current !== map || !map.isStyleLoaded()) return;
            try {
                if (!registerLiveRouteOverlay(map, routeDataRef.current)) return;
                routeSourceReadyRef.current = true;
                loggedRouteErrorRef.current = '';
                setBasemapError("");
            } catch (error: any) {
                routeSourceReadyRef.current = false;
                const message = String(error?.message || error || 'Could not register the live route overlay.');
                if (loggedRouteErrorRef.current !== message) {
                    loggedRouteErrorRef.current = message;
                    console.warn('MapLibre live route overlay could not be registered', message);
                }
                setBasemapError(message);
            }
        };
        const clearFallbackTimer = () => {
            if (fallbackTimerRef.current != null) window.clearTimeout(fallbackTimerRef.current);
            fallbackTimerRef.current = null;
            fallbackTimerDelayRef.current = null;
        };
        const useRasterFallback = (message: string) => {
            if (mapRef.current !== map || fallbackAttemptedRef.current) return;
            clearFallbackTimer();
            fallbackAttemptedRef.current = true;
            routeSourceReadyRef.current = false;
            setBasemapError(message);
            setBasemapFallback(true);
            map.setStyle(OSM_RASTER_FALLBACK, { diff: false });
        };
        const scheduleRasterFallback = (message: string, delay = 2_500) => {
            setBasemapError(message);
            if (fallbackAttemptedRef.current) return;
            if (fallbackTimerRef.current != null && fallbackTimerDelayRef.current != null && fallbackTimerDelayRef.current <= delay) return;
            clearFallbackTimer();
            fallbackTimerDelayRef.current = delay;
            fallbackTimerRef.current = window.setTimeout(() => useRasterFallback(message), delay);
        };
        map.on("style.load", () => {
            clearFallbackTimer();
            loggedMapErrorsRef.current.clear();
            if (map.isStyleLoaded()) ensureRouteLayer();
            else map.once("idle", ensureRouteLayer);
            if (routeSourceReadyRef.current) setBasemapError("");
            fallbackTimerDelayRef.current = 10_000;
            fallbackTimerRef.current = window.setTimeout(() => {
                if (!map.areTilesLoaded()) {
                    useRasterFallback("Map tiles did not finish loading. Trying the OpenStreetMap fallback.");
                } else {
                    clearFallbackTimer();
                }
            }, 10_000);
            map.once("idle", clearFallbackTimer);
        });
        map.on("idle", () => updateRouteSource(map));
        map.on("error", (event) => {
            // GPS markers still work when third-party map requests fail. Surface
            // that separately, then recover with the OSM raster map if vector tiles
            // cannot load from the current network.
            const error = event.error;
            if ((error as any)?.name === 'AbortError') return;
            const message = error?.message || "The map style or tiles could not be loaded.";
            if (!loggedMapErrorsRef.current.has(message)) {
                loggedMapErrorsRef.current.add(message);
                console.warn("MapLibre style/tile request failed", message);
            }
            scheduleRasterFallback(message);
        });
        // Some proxies keep a blocked style request pending without emitting a
        // useful error. Don't leave the user on an empty canvas indefinitely.
        fallbackTimerDelayRef.current = 10_000;
        fallbackTimerRef.current = window.setTimeout(
            () => useRasterFallback("The vector map did not finish loading. Trying the OpenStreetMap fallback."),
            10_000,
        );

        return () => {
            clearFallbackTimer();
            routeAbortRef.current?.abort();
            busMarkersRef.current.forEach((marker) => marker.remove());
            stopMarkersRef.current.forEach((marker) => marker.remove());
            schoolMarkerRef.current?.remove();
            busMarkersRef.current.clear();
            stopMarkersRef.current.clear();
            map.remove();
            mapRef.current = null;
            routeSourceReadyRef.current = false;
        };
    // Map instance is created once. Live GPS points update markers and GeoJSON sources below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Create the map once, then mutate marker coordinates without replacing the map/canvas.
    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        const currentIds = new Set(locatedBuses.map((bus) => bus.busId));
        busMarkersRef.current.forEach((marker, id) => {
            if (!currentIds.has(id)) { marker.remove(); busMarkersRef.current.delete(id); }
        });
        locatedBuses.forEach((bus) => {
            const marker = busMarkersRef.current.get(bus.busId);
            if (marker) {
                marker.setLngLat([bus.lng!, bus.lat!]);
                const element = marker.getElement();
                element.innerHTML = vehicleHtml(bus, bus.busId === selectedBusId);
                element.classList.toggle("is-selected-marker", bus.busId === selectedBusId);
                element.onclick = () => {
                    onSelect(bus.busId);
                    new Popup({ closeButton: true, closeOnClick: true, offset: 34, maxWidth: "280px", className: "sc-ml-popup-shell" })
                        .setLngLat([bus.lng!, bus.lat!]).setHTML(vehiclePopupHtml(bus)).addTo(map);
                };
                marker.setRotationAlignment("map");
            } else {
                const element = document.createElement("button");
                element.type = "button";
                element.className = "sc-ml-bus-marker";
                element.innerHTML = vehicleHtml(bus, bus.busId === selectedBusId);
                element.title = `${bus.busPlate || bus.routeName || "School bus"} · ${busLiveStatus(bus).label}`;
                element.onclick = () => {
                    onSelect(bus.busId);
                    new Popup({ closeButton: true, closeOnClick: true, offset: 34, maxWidth: "280px", className: "sc-ml-popup-shell" })
                        .setLngLat([bus.lng!, bus.lat!]).setHTML(vehiclePopupHtml(bus)).addTo(map);
                };
                const nextMarker = new Marker({ element, anchor: "center", rotationAlignment: "map" })
                    .setLngLat([bus.lng!, bus.lat!]).addTo(map);
                busMarkersRef.current.set(bus.busId, nextMarker);
            }
        });
    }, [locatedBuses, selectedBusId, onSelect]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        const stopIds = new Set(validStops.map(({ originalIndex }) => String(originalIndex)));
        stopMarkersRef.current.forEach((marker, id) => {
            if (!stopIds.has(id)) { marker.remove(); stopMarkersRef.current.delete(id); }
        });
        validStops.forEach(({ stop, originalIndex }) => {
            const key = String(originalIndex);
            const completed = completedStopIndexes.includes(originalIndex);
            const previous = stopMarkersRef.current.get(key);
            if (previous) {
                previous.setLngLat([stop.lng!, stop.lat!]);
                previous.getElement().classList.toggle("is-complete", completed);
                previous.getElement().textContent = String(originalIndex + 1);
            } else {
                const marker = new Marker({ element: makeStopElement(originalIndex, completed), anchor: "bottom" })
                    .setLngLat([stop.lng!, stop.lat!]).setPopup(new Popup({ offset: 20 }).setHTML(`<strong>${escapeHtml(stop.name || `Stop ${originalIndex + 1}`)}</strong>`)).addTo(map);
                stopMarkersRef.current.set(key, marker);
            }
        });
    }, [validStops, completedStopIndexes]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        if (!validPoint(schoolLocation)) {
            schoolMarkerRef.current?.remove(); schoolMarkerRef.current = null; return;
        }
        const label = schoolLocation?.name || "School";
        if (schoolMarkerRef.current) {
            schoolMarkerRef.current.setLngLat([schoolLocation.lng!, schoolLocation.lat!]);
            schoolMarkerRef.current.getElement().querySelector(".sc-ml-school-label")!.textContent = label;
        } else {
            schoolMarkerRef.current = new Marker({ element: makeSchoolElement(label), anchor: "bottom" })
                .setLngLat([schoolLocation.lng!, schoolLocation.lat!])
                .setPopup(new Popup({ offset: 25 }).setHTML(`<strong>${escapeHtml(label)}</strong><br/><small>School route origin</small>`))
                .addTo(map);
        }
    }, [schoolLocation]);

    // Draw the true GPS trail immediately; replace it with an OSRM road route when
    // the school's saved pin and a real bus coordinate are both available.
    const gpsCoordinates = useMemo(() => trail.filter(validPoint).map((point) => [point.lng!, point.lat!]), [trail]);
    const routeKey = validPoint(schoolLocation) && validPoint(selectedBus)
        ? `${selectedBus!.busId}:${schoolLocation!.lng},${schoolLocation!.lat}:${(Math.round(selectedBus!.lng! * 200) / 200).toFixed(3)},${(Math.round(selectedBus!.lat! * 200) / 200).toFixed(3)}`
        : "";

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        const fallbackCoordinates = gpsCoordinates.length > 1
            ? gpsCoordinates
            : validPoint(selectedBus) ? [[selectedBus!.lng!, selectedBus!.lat!]] : [];
        if (routeSourceLabel !== "road") {
            routeDataRef.current = routeCollection(fallbackCoordinates);
            setRouteSourceLabel(fallbackCoordinates.length > 1 ? "gps" : "none");
        }
        if (routeSourceLabel !== "road") updateRouteSource(map);
    }, [gpsCoordinates, selectedBus?.lat, selectedBus?.lng, routeSourceLabel]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        if (!routeKey || !validPoint(schoolLocation) || !validPoint(selectedBus)) {
            routeAbortRef.current?.abort();
            setRouteSummary(null);
            onRoadRoute?.(null);
            return;
        }
        const cache = routeCacheRef.current.get(routeKey);
        if (cache) {
            routeDataRef.current = routeCollection(cache.geometry);
            updateRouteSource(map);
            const summary = { distanceKm: cache.distanceKm, durationMinutes: cache.durationMinutes, instructions: cache.instructions, source: "osrm" as const };
            setRouteSummary(summary); setRouteSourceLabel("road"); onRoadRoute?.(summary);
            return;
        }

        setRouteSummary(null);
        setRouteSourceLabel("gps");
        onRoadRoute?.(null);
        const controller = new AbortController();
        routeAbortRef.current?.abort();
        routeAbortRef.current = controller;
        const delay = Math.max(0, 1_100 - (Date.now() - routeRequestAtRef.current));
        const timer = window.setTimeout(async () => {
            routeRequestAtRef.current = Date.now();
            try {
                const coordinates = `${schoolLocation!.lng},${schoolLocation!.lat};${selectedBus!.lng},${selectedBus!.lat}`;
                const response = await fetch(`${OSRM_BASE}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=true`, { signal: controller.signal });
                if (!response.ok) throw new Error(`OSRM returned ${response.status}`);
                const result = await response.json();
                const route = result?.code === "Ok" ? result.routes?.[0] : null;
                if (!Array.isArray(route?.geometry?.coordinates) || route.geometry.coordinates.length < 2) throw new Error("OSRM did not return road geometry");
                const value = {
                    geometry: route.geometry.coordinates as number[][],
                    distanceKm: Number(route.distance || 0) / 1000,
                    durationMinutes: Number(route.duration || 0) / 60,
                    instructions: (route.legs || []).flatMap((leg: any) => leg.steps || []).map((step: any) => ({
                        type: String(step.maneuver?.type || "continue"),
                        modifier: step.maneuver?.modifier ? String(step.maneuver.modifier) : "",
                        roadName: String(step.name || ""),
                        distanceKm: Number(step.distance || 0) / 1000,
                    })),
                };
                routeCacheRef.current.set(routeKey, value);
                routeDataRef.current = routeCollection(value.geometry);
                updateRouteSource(map);
                const summary = { distanceKm: value.distanceKm, durationMinutes: value.durationMinutes, instructions: value.instructions, source: "osrm" as const };
                setRouteSummary(summary); setRouteSourceLabel("road"); onRoadRoute?.(summary);
            } catch (error: any) {
                if (error?.name !== "AbortError") {
                    setRouteSummary(null);
                    onRoadRoute?.(null);
                }
            }
        }, delay + 450);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [routeKey, schoolLocation?.lat, schoolLocation?.lng, selectedBus?.lat, selectedBus?.lng, onRoadRoute]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !fitKey) return;
        const points: [number, number][] = [
            ...locatedBuses.map((bus) => [bus.lng!, bus.lat!] as [number, number]),
            ...(validPoint(schoolLocation) ? [[schoolLocation!.lng!, schoolLocation!.lat!] as [number, number]] : []),
            ...validStops.map(({ stop }) => [stop.lng!, stop.lat!] as [number, number]),
        ];
        if (!points.length) return;
        if (points.length === 1) map.easeTo({ center: points[0], zoom: Math.max(map.getZoom(), 13), duration: 650 });
        else {
            const bounds = new LngLatBounds(points[0], points[0]);
            points.slice(1).forEach((point) => bounds.extend(point));
            map.fitBounds(bounds, { padding: 65, maxZoom: 15, duration: 650 });
        }
    }, [fitKey, fitVersion]);

    const changeStyle = () => {
        const map = mapRef.current;
        if (!map) return;
        const next = styleMode === "light" ? "dark" : "light";
        setStyleMode(next);
        fallbackAttemptedRef.current = false;
        setBasemapFallback(false);
        setBasemapError("");
        if (fallbackTimerRef.current != null) window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerDelayRef.current = 10_000;
        routeSourceReadyRef.current = false;
        map.setStyle(next === "light" ? LIGHT_STYLE : DARK_STYLE, { diff: false });
        fallbackTimerRef.current = window.setTimeout(() => {
            if (!map.isStyleLoaded()) {
                setBasemapError("The vector map did not finish loading. Trying the OpenStreetMap fallback.");
                fallbackAttemptedRef.current = true;
                setBasemapFallback(true);
                routeSourceReadyRef.current = false;
                map.setStyle(OSM_RASTER_FALLBACK, { diff: false });
            }
        }, 10_000);
    };

    const retryVectorStyle = () => {
        const map = mapRef.current;
        if (!map) return;
        fallbackAttemptedRef.current = false;
        setBasemapFallback(false);
        setBasemapError("");
        if (fallbackTimerRef.current != null) window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerDelayRef.current = 10_000;
        routeSourceReadyRef.current = false;
        map.setStyle(styleMode === "light" ? LIGHT_STYLE : DARK_STYLE, { diff: false });
        fallbackTimerRef.current = window.setTimeout(() => {
            if (!map.isStyleLoaded()) {
                fallbackAttemptedRef.current = true;
                setBasemapFallback(true);
                setBasemapError("The vector map did not finish loading. Trying the OpenStreetMap fallback.");
                routeSourceReadyRef.current = false;
                map.setStyle(OSM_RASTER_FALLBACK, { diff: false });
            }
        }, 10_000);
    };

    return (
        <div className="sc-maplibre-shell">
            <div ref={containerRef} className="sc-maplibre-canvas" aria-label="Live school bus map" />
            <div className="sc-maplibre-overlay sc-maplibre-top-left">
                <span className="sc-maplibre-route-count">{locatedBuses.length} of {buses.length} buses on map</span>
            </div>
            <div className="sc-maplibre-overlay sc-maplibre-top-right">
                <button type="button" onClick={changeStyle} className="sc-maplibre-style-button" title="Switch map appearance">{styleMode === "light" ? "Dark map" : "Light map"}</button>
                {routeSourceLabel === "road" && routeSummary && <span className="sc-maplibre-distance">Road route · {routeSummary.distanceKm.toFixed(1)} km</span>}
                {routeSourceLabel === "gps" && <span className="sc-maplibre-distance">Live GPS trail</span>}
            </div>
            {basemapFallback && <div className="sc-maplibre-fallback-label">Vector tiles unavailable · using OpenStreetMap fallback</div>}
            {basemapError && <div className="sc-maplibre-error"><div><b>Map layer failed to load</b><span>{basemapError}</span></div><button type="button" onClick={retryVectorStyle}>Retry vector map</button></div>}
            {!validPoint(schoolLocation) && <div className="sc-maplibre-school-hint">Set the school pin in Institute Profile to show the school origin and road distance.</div>}
            {!locatedBuses.length && <div className="sc-maplibre-no-gps"><b>No bus GPS location yet</b><span>Live markers appear when a driver app sends a location.</span></div>}
        </div>
    );
}
