'use client';

import { memo, useEffect, useRef } from 'react';
import { preconnect } from 'react-dom';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

interface MarkerData {
  id: string;
  lngLat: [number, number];
  popupText?: string;
  isActive?: boolean;
  label?: string;
}

interface MapProps {
  /**
   * The longitude and latitude coordinates to center the map on.
   * Format: [lng, lat]
   * @default [72.8777, 19.076] (Mumbai)
   */
  center?: [number, number];

  /**
   * Initial zoom level of the map.
   * @default 11
   */
  zoom?: number;

  /**
   * Height of the map container.
   * @default '500px'
   */
  height?: string;

  /**
   * Width of the map container.
   * @default '100%'
   */
  width?: string;

  /**
   * List of dynamic markers to display.
   */
  markers?: MarkerData[];

  /**
   * Optional ordered [lng, lat] path coordinates to draw a route polyline.
   */
  routeCoordinates?: [number, number][];

  /**
   * Automatically fit the viewport to include all markers/route coordinates.
   */
  fitMarkers?: boolean;

  /**
   * Callback when a marker is clicked.
   */
  onMarkerClick?: (markerId: string) => void;

  /**
   * Additional CSS classes for the map wrapper container.
   */
  className?: string;

  /**
   * Tile style provider.
   * @default 'esri'
   */
  tileProvider?: 'esri' | 'openfreemap';
}

function Map({
  center = [72.8777, 19.076],
  zoom = 11,
  height = '500px',
  width = '100%',
  markers = [],
  routeCoordinates,
  fitMarkers = false,
  onMarkerClick,
  className = '',
  tileProvider = 'esri',
}: MapProps) {
  preconnect(
    tileProvider === 'openfreemap' ? 'https://tiles.openfreemap.org' : 'https://services.arcgisonline.com',
    { crossOrigin: 'anonymous' }
  );
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<maplibregl.Map | null>(null);
  const activeMarkersRef = useRef<maplibregl.Marker[]>([]);
  const onMarkerClickRef = useRef(onMarkerClick);
  const [lng, lat] = center;
  const initialCenterRef = useRef<[number, number]>([lng, lat]);
  const initialZoomRef = useRef<number>(zoom);
  const lastCameraRef = useRef<{ lng: number; lat: number; zoom: number }>({ lng, lat, zoom });

  useEffect(() => {
    onMarkerClickRef.current = onMarkerClick;
  }, [onMarkerClick]);

  // Initialize the Map once using an inline Esri Dark Gray Canvas raster style so
  // tiles start downloading on the first network hop (zero style/glyph waterfall,
  // no API key required, and zero domain-referer watermarks).
  useEffect(() => {
    const container = mapContainer.current;
    if (!container) return;

    const inlineDarkStyle: maplibregl.StyleSpecification = {
      version: 8,
      sources: {
        'dark-basemap': {
          type: 'raster',
          // ArcGIS MapServer raster tiles use {z}/{y}/{x} order and peak at zoom 16 in MMR;
          // capping source maxzoom at 16 lets MapLibre overzoom cleanly up to maxZoom 18.
          // Single fast edge host (`services.arcgisonline.com`) maximizes HTTP/2 multiplexing.
          tiles: [
            'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 16,
          attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, OSM',
        },
        'dark-reference': {
          type: 'raster',
          tiles: [
            'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 16,
        },
      },
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#0D0A08' },
        },
        {
          id: 'dark-basemap-layer',
          type: 'raster',
          source: 'dark-basemap',
          paint: {
            'raster-fade-duration': 0,
            'raster-contrast': 0.16,
            'raster-brightness-max': 0.86,
          },
        },
        {
          id: 'dark-reference-layer',
          type: 'raster',
          source: 'dark-reference',
          paint: {
            'raster-fade-duration': 0,
            'raster-opacity': 0.9,
          },
        },
      ],
    };

    maplibregl.setMaxParallelImageRequests(24);

    const map = new maplibregl.Map({
      container,
      cooperativeGestures: true,
      style: tileProvider === 'openfreemap' ? 'https://tiles.openfreemap.org/styles/liberty' : inlineDarkStyle,
      center: initialCenterRef.current,
      zoom: initialZoomRef.current,
      minZoom: 9,
      maxZoom: 18,
      pitchWithRotate: false,
      dragRotate: false,
      touchPitch: false,
      renderWorldCopies: false,
      refreshExpiredTiles: false,
      fadeDuration: 0,
      attributionControl: { compact: true },
    });

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(container);

    mapInstance.current = map;

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapInstance.current = null;
    };
  }, [tileProvider]);

  // Fly/pan smoothly when camera coordinates actually change after mount
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;
    const prev = lastCameraRef.current;
    if (
      Math.abs(prev.lng - lng) < 1e-6 &&
      Math.abs(prev.lat - lat) < 1e-6 &&
      Math.abs(prev.zoom - zoom) < 1e-4
    ) {
      return;
    }
    lastCameraRef.current = { lng, lat, zoom };
    map.easeTo({
      center: [lng, lat],
      zoom: zoom,
      duration: 650,
    });
  }, [lng, lat, zoom]);

  // Update markers dynamically when markers array changes
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    // Remove old markers
    activeMarkersRef.current.forEach((marker) => marker.remove());
    activeMarkersRef.current = [];

    // Add new markers
    markers.forEach((markerData) => {
      const el = document.createElement('div');
      el.className = 'custom-marker-wrapper';
      el.style.width = markerData.isActive ? '32px' : '24px';
      el.style.height = markerData.isActive ? '32px' : '24px';
      el.style.display = 'flex';
      el.style.alignItems = 'center';
      el.style.justifyContent = 'center';
      el.style.cursor = markerData.isActive ? 'default' : 'pointer';

      if (markerData.label) {
        const badgeSize = markerData.isActive ? 28 : 24;
        el.style.width = `${badgeSize}px`;
        el.style.height = `${badgeSize}px`;
        el.textContent = '';
        const pill = document.createElement('span');
        pill.style.width = `${badgeSize}px`;
        pill.style.height = `${badgeSize}px`;
        pill.style.borderRadius = '9999px';
        pill.style.display = 'inline-flex';
        pill.style.alignItems = 'center';
        pill.style.justifyContent = 'center';
        pill.style.fontSize = '10px';
        pill.style.fontWeight = '700';
        pill.style.fontFamily = 'monospace';
        pill.style.color = '#FFFFFF';
        pill.style.backgroundColor = markerData.isActive ? '#DC143C' : '#18181b';
        pill.style.border = markerData.isActive ? '2px solid #FFFFFF' : '2px solid #DC143C';
        pill.style.boxShadow = '0 2px 10px rgba(0,0,0,0.45)';
        pill.textContent = markerData.label;
        el.appendChild(pill);
      } else if (markerData.isActive) {
        // Exact even integer sizes (32 / 16 / 10) share the exact (16, 16) center with no translate() collision.
        el.innerHTML = `
          <span style="position: relative; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
            <span style="position: absolute; inset: 0; margin: auto; width: 16px; height: 16px; border-radius: 50%; box-sizing: border-box; border: 1px solid #DC143C; transform-origin: center center; animation: marker-ping 1.6s cubic-bezier(0, 0, 0.2, 1) infinite; will-change: transform, opacity; pointer-events: none;"></span>
            <span style="position: relative; width: 10px; height: 10px; border-radius: 50%; box-sizing: border-box; background-color: #DC143C; border: 2px solid #0D0A08; box-shadow: 0 0 6px #DC143C;"></span>
          </span>
        `;
      } else {
        el.innerHTML = `
          <span style="position: relative; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center;">
            <span style="width: 14px; height: 14px; border-radius: 50%; box-sizing: border-box; background-color: #00E5A0; border: 2.5px solid #0D0A08; box-shadow: 0 0 6px #00E5A0;"></span>
          </span>
        `;
      }

      el.addEventListener('click', () => {
        onMarkerClickRef.current?.(markerData.id);
      });

      const mapMarker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(markerData.lngLat)
        .addTo(map);

      if (markerData.popupText) {
        const popupEl = document.createElement('div');
        popupEl.style.color = '#0a0a0c';
        popupEl.style.fontFamily = 'monospace';
        popupEl.style.fontSize = '11px';
        popupEl.style.padding = '2px 4px';
        popupEl.style.fontWeight = 'bold';
        popupEl.textContent = markerData.popupText;
        const popup = new maplibregl.Popup({ offset: 15, closeButton: false })
          .setDOMContent(popupEl);
        mapMarker.setPopup(popup);
      }

      activeMarkersRef.current.push(mapMarker);
    });

    if (fitMarkers && markers.length > 0) {
      const bounds = new maplibregl.LngLatBounds();
      markers.forEach((m) => bounds.extend(m.lngLat));
      (routeCoordinates ?? []).forEach((pt) => bounds.extend(pt));
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 52, maxZoom: 15, duration: 500 });
      }
    }
  }, [markers, fitMarkers, routeCoordinates]);

  // Draw or update optional route polyline overlay
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    const coords = routeCoordinates && routeCoordinates.length >= 2 ? routeCoordinates : [];
    const applyRoute = () => {
      const existingSource = map.getSource('hangout-route') as maplibregl.GeoJSONSource | undefined;
      const featureCollection: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: coords.length >= 2
          ? [{
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: coords },
            }]
          : [],
      };

      if (existingSource) {
        existingSource.setData(featureCollection);
      } else if (coords.length >= 2) {
        map.addSource('hangout-route', { type: 'geojson', data: featureCollection });
        map.addLayer({
          id: 'hangout-route-glow',
          type: 'line',
          source: 'hangout-route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#DC143C', 'line-width': 7, 'line-opacity': 0.25 },
        });
        map.addLayer({
          id: 'hangout-route-line',
          type: 'line',
          source: 'hangout-route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#ff4d6d', 'line-width': 3, 'line-opacity': 0.95 },
        });
      }
    };

    if (map.isStyleLoaded()) {
      applyRoute();
    } else {
      map.once('load', applyRoute);
    }
  }, [routeCoordinates]);

  return (
    <div
      ref={mapContainer}
      className={`relative w-full h-full ${className}`}
      style={{ width, height, backgroundColor: '#0D0A08' }}
    />
  );
}

export default memo(Map);
