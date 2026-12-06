'use client';

import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

interface MarkerData {
  id: string;
  lngLat: [number, number];
  popupText?: string;
  isActive?: boolean;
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
   * Callback when a marker is clicked.
   */
  onMarkerClick?: (markerId: string) => void;

  /**
   * Additional CSS classes for the map wrapper container.
   */
  className?: string;
}

export default function Map({
  center = [72.8777, 19.076],
  zoom = 11,
  height = '500px',
  width = '100%',
  markers = [],
  onMarkerClick,
  className = '',
}: MapProps) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<maplibregl.Map | null>(null);
  const activeMarkersRef = useRef<maplibregl.Marker[]>([]);
  const onMarkerClickRef = useRef(onMarkerClick);
  const [lng, lat] = center;
  const initialCenterRef = useRef<[number, number]>([lng, lat]);
  const initialZoomRef = useRef<number>(zoom);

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
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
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
            'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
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

    const map = new maplibregl.Map({
      container,
      cooperativeGestures: true,
      style: inlineDarkStyle,
      center: initialCenterRef.current,
      zoom: initialZoomRef.current,
      minZoom: 9,
      maxZoom: 18,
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
  }, []);

  // Fly/pan to center when center or zoom changes
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;
    map.easeTo({
      center: [lng, lat],
      zoom: zoom,
      duration: 1200,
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

      if (markerData.isActive) {
        el.innerHTML = `
          <div style="position: relative; width: 24px; height: 24px; transform: translate(-50%, -50%); display: flex; align-items: center; justify-content: center;">
            <div style="position: absolute; width: 20px; height: 20px; border-radius: 50%; border: 1px solid #DC143C; animation: ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite; opacity: 0.75; top: 50%; left: 50%; transform: translate(-50%, -50%);"></div>
            <div style="width: 10px; height: 10px; border-radius: 50%; background-color: #DC143C; border: 2px solid #0D0A08; box-shadow: 0 0 5px #DC143C;"></div>
          </div>
        `;
      } else {
        el.innerHTML = `
          <div style="position: relative; width: 24px; height: 24px; transform: translate(-50%, -50%); display: flex; align-items: center; justify-content: center; cursor: pointer;">
            <div style="width: 14px; height: 14px; border-radius: 50%; background-color: #00E5A0; border: 2.5px solid #0D0A08; box-shadow: 0 0 6px #00E5A0;"></div>
          </div>
        `;
      }

      el.addEventListener('click', () => {
        onMarkerClickRef.current?.(markerData.id);
      });

      const mapMarker = new maplibregl.Marker({ element: el })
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
  }, [markers]);

  return (
    <div
      ref={mapContainer}
      className={`relative w-full h-full ${className}`}
      style={{ width, height }}
    />
  );
}
