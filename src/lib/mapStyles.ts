import type { StyleSpecification } from "maplibre-gl";

/**
 * The only basemap: satellite imagery, no API key needed.
 *
 * Plain raster tile sources, so MapLibre renders them without a token or an
 * account. Attribution is baked into each source and shown by the map's
 * attribution control — keep it there, it is the condition on which these
 * are free to use.
 */

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";

const ESRI_ATTRIBUTION =
  'Tiles &copy; <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, &copy; OpenStreetMap contributors';

/** Esri World Imagery, with place labels drawn over it. */
export const SATELLITE_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    imagery: {
      type: "raster",
      tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`],
      tileSize: 256,
      maxzoom: 19,
      attribution:
        'Imagery &copy; <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics',
    },
    places: {
      type: "raster",
      tiles: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`],
      tileSize: 256,
      maxzoom: 19,
      attribution: ESRI_ATTRIBUTION,
    },
  },
  layers: [
    {
      id: "imagery",
      type: "raster",
      source: "imagery",
      // Slightly dimmed and desaturated so it sits beside the graphite chrome.
      paint: { "raster-brightness-max": 0.86, "raster-saturation": -0.18 },
    },
    { id: "places", type: "raster", source: "places", paint: { "raster-opacity": 0.7 } },
  ],
};
