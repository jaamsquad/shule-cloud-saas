import test from "node:test";
import assert from "node:assert/strict";
import {
    LIVE_ROUTE_LINE_LAYER_ID,
    LIVE_ROUTE_SHADOW_LAYER_ID,
    LIVE_ROUTE_SOURCE_ID,
    registerLiveRouteOverlay,
    updateLiveRouteOverlay,
} from "../src/pages/tenant/modules/transport/liveRouteOverlay.ts";

const emptyRoute = () => ({ type: "FeatureCollection", features: [] });

function fakeMap() {
    let styleLoaded = false;
    const sources = new Map();
    const layers = new Map();
    const addSourceOrder = [];
    return {
        sources,
        layers,
        addSourceOrder,
        setStyleLoaded(value) { styleLoaded = value; },
        isStyleLoaded() { return styleLoaded; },
        getSource(id) { return sources.get(id); },
        addSource(id) {
            addSourceOrder.push(id);
            sources.set(id, { updates: 0, setData(data) { this.lastData = data; this.updates += 1; } });
        },
        getLayer(id) { return layers.get(id); },
        addLayer(layer) {
            if (!sources.has(layer.source)) throw new Error(`Layer ${layer.id} has no source ${layer.source}`);
            layers.set(layer.id, layer);
        },
    };
}

test("does not register the route before the style loads", () => {
    const map = fakeMap();
    assert.equal(registerLiveRouteOverlay(map, emptyRoute()), false);
    assert.equal(map.sources.size, 0);
    assert.equal(map.layers.size, 0);
});

test("registers the exact source before its layers and avoids duplicate registration", () => {
    const map = fakeMap();
    map.setStyleLoaded(true);
    const data = emptyRoute();

    assert.equal(registerLiveRouteOverlay(map, data), true);
    assert.deepEqual(map.addSourceOrder, [LIVE_ROUTE_SOURCE_ID]);
    assert.deepEqual([...map.layers.values()].map(layer => layer.source), [LIVE_ROUTE_SOURCE_ID, LIVE_ROUTE_SOURCE_ID]);
    assert.ok(map.layers.has(LIVE_ROUTE_SHADOW_LAYER_ID));
    assert.ok(map.layers.has(LIVE_ROUTE_LINE_LAYER_ID));

    assert.equal(registerLiveRouteOverlay(map, data), true);
    assert.equal(map.sources.size, 1);
    assert.equal(map.layers.size, 2);
    assert.equal(map.addSourceOrder.length, 1);
});

test("updates existing GeoJSON route data without recreating sources or layers", () => {
    const map = fakeMap();
    map.setStyleLoaded(true);
    registerLiveRouteOverlay(map, emptyRoute());
    const nextData = emptyRoute();

    assert.equal(updateLiveRouteOverlay(map, nextData), true);
    assert.equal(map.sources.get(LIVE_ROUTE_SOURCE_ID).lastData, nextData);
    assert.equal(map.sources.get(LIVE_ROUTE_SOURCE_ID).updates, 2);
    assert.equal(map.addSourceOrder.length, 1);
    assert.equal(map.layers.size, 2);
});

test("waits through a style swap and re-registers on the replacement style", () => {
    const map = fakeMap();
    map.setStyleLoaded(true);
    registerLiveRouteOverlay(map, emptyRoute());

    map.setStyleLoaded(false);
    assert.equal(updateLiveRouteOverlay(map, emptyRoute()), false);
    map.sources.clear();
    map.layers.clear();
    map.setStyleLoaded(true);

    assert.equal(registerLiveRouteOverlay(map, emptyRoute()), true);
    assert.equal(map.sources.size, 1);
    assert.equal(map.layers.size, 2);
});
