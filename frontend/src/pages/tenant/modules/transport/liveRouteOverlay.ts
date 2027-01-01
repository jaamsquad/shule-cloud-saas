import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { FeatureCollection, LineString } from "geojson";

export const LIVE_ROUTE_SOURCE_ID = "shulecloud-live-route";
export const LIVE_ROUTE_SHADOW_LAYER_ID = "shulecloud-live-route-shadow";
export const LIVE_ROUTE_LINE_LAYER_ID = "shulecloud-live-route-line";

export function registerLiveRouteOverlay(map: MapLibreMap, data: FeatureCollection<LineString>): boolean {
    if (!map.isStyleLoaded()) return false;
    let source = map.getSource<GeoJSONSource>(LIVE_ROUTE_SOURCE_ID);
    if (!source) {
        map.addSource(LIVE_ROUTE_SOURCE_ID, { type: "geojson", data });
        source = map.getSource<GeoJSONSource>(LIVE_ROUTE_SOURCE_ID);
    }
    if (!source || typeof source.setData !== "function") {
        throw new Error(`GeoJSON route source ${LIVE_ROUTE_SOURCE_ID} was not registered.`);
    }
    if (!map.getLayer(LIVE_ROUTE_SHADOW_LAYER_ID)) {
        map.addLayer({ id: LIVE_ROUTE_SHADOW_LAYER_ID, type: "line", source: LIVE_ROUTE_SOURCE_ID, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 10, "line-opacity": 0.95 } });
    }
    if (!map.getLayer(LIVE_ROUTE_LINE_LAYER_ID)) {
        map.addLayer({ id: LIVE_ROUTE_LINE_LAYER_ID, type: "line", source: LIVE_ROUTE_SOURCE_ID, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#2878ed", "line-width": 5, "line-opacity": 0.95 } });
    }
    source.setData(data);
    return true;
}

export function updateLiveRouteOverlay(map: MapLibreMap, data: FeatureCollection<LineString>): boolean {
    if (!map.isStyleLoaded()) return false;
    const source = map.getSource<GeoJSONSource>(LIVE_ROUTE_SOURCE_ID);
    if (!source || typeof source.setData !== "function") return false;
    source.setData(data);
    return true;
}
