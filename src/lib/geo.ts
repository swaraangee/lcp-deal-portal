/**
 * Geocoding + drive time from LCP HQ (16 Old Mill Road, Great Neck, NY 11023).
 *  - GOOGLE_MAPS_API_KEY set  → Google Geocoding + Distance Matrix (traffic-aware)
 *  - otherwise                → OpenStreetMap Nominatim geocoding + OSRM public router (free-flow, no traffic)
 *  - network failure          → straight-line estimate (haversine × 1.3 road factor @ 35 mph metro average)
 * Server-only.
 */
import { prisma } from "./db";
import { LOCATION_TAG } from "./extractors/location";
import { HQ } from "./criteria";

const UA = "LCP-Deal-Portal/1.0 (internal deal sourcing tool; Great Neck NY)";
const googleKey = () => (process.env.GOOGLE_MAPS_API_KEY || "").trim();

export interface LocationInput {
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  locationText?: string | null;
}

export interface DriveResult {
  lat: number | null;
  lng: number | null;
  driveMinutes: number | null;
  driveMiles: number | null;
  driveMethod: "google" | "osrm" | "estimate" | null;
  driveError: string | null;
}

/** Nominatim policy: max 1 request/second. A promise chain keeps concurrent callers in line. */
let nominatimQueue: Promise<void> = Promise.resolve();
function throttleNominatim(): Promise<void> {
  const slot = nominatimQueue.then(() => new Promise<void>((r) => setTimeout(r, 1100)));
  const mine = nominatimQueue;
  nominatimQueue = slot;
  return mine;
}

async function fetchJson(url: string, timeoutMs = 12_000): Promise<unknown> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Candidate geocode queries from most to least precise (falls back to City/State/Zip when no street address). */
export function geocodeQueries(loc: LocationInput): string[] {
  const q: string[] = [];
  const cityState = [loc.city, loc.state].filter(Boolean).join(", ");
  if (loc.address && (loc.city || loc.zip)) q.push([loc.address, cityState, loc.zip].filter(Boolean).join(", "));
  if (loc.city && loc.state) q.push([cityState, loc.zip].filter(Boolean).join(" "));
  if (loc.zip) q.push(`${loc.zip}${loc.state ? `, ${loc.state}` : ""}`);
  const lt = loc.locationText?.replace(LOCATION_TAG, "");
  if (lt) q.push(loc.state && !lt.includes(loc.state) ? `${lt}, ${loc.state}` : lt);
  if (loc.city && !loc.state) q.push(loc.city);
  return [...new Set(q.map((s) => s.trim()).filter((s) => s.length > 2))];
}

export async function geocode(query: string): Promise<{ lat: number; lng: number } | null> {
  const key = query.toLowerCase();
  const cached = await prisma.geoCache.findUnique({ where: { query: key } });
  if (cached) return cached.lat != null && cached.lng != null ? { lat: cached.lat, lng: cached.lng } : null;

  let hit: { lat: number; lng: number } | null = null;
  try {
    if (googleKey()) {
      const data = (await fetchJson(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&components=country:US&key=${googleKey()}`)) as {
        results?: { geometry: { location: { lat: number; lng: number } } }[];
      };
      const loc = data.results?.[0]?.geometry.location;
      if (loc) hit = { lat: loc.lat, lng: loc.lng };
    } else {
      await throttleNominatim();
      const data = (await fetchJson(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=${encodeURIComponent(query)}`)) as { lat: string; lon: string }[];
      if (data[0]) hit = { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
    }
  } catch {
    return null; // transient network error: don't cache
  }
  await prisma.geoCache.upsert({ where: { query: key }, create: { query: key, lat: hit?.lat ?? null, lng: hit?.lng ?? null }, update: { lat: hit?.lat ?? null, lng: hit?.lng ?? null } });
  return hit;
}

function haversineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 3958.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function estimateDrive(lat: number, lng: number) {
  const miles = haversineMiles(HQ, { lat, lng }) * 1.3;
  return { driveMiles: miles, driveMinutes: (miles / 35) * 60 + 5 };
}

async function routeFromHQ(lat: number, lng: number): Promise<Omit<DriveResult, "lat" | "lng">> {
  try {
    if (googleKey()) {
      const data = (await fetchJson(
        `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${encodeURIComponent(HQ.address)}&destinations=${lat},${lng}&departure_time=now&units=imperial&key=${googleKey()}`,
      )) as { rows?: { elements: { status: string; distance?: { value: number }; duration?: { value: number }; duration_in_traffic?: { value: number } }[] }[] };
      const el = data.rows?.[0]?.elements?.[0];
      if (el?.status === "OK" && el.distance && el.duration) {
        return { driveMiles: el.distance.value / 1609.344, driveMinutes: (el.duration_in_traffic ?? el.duration).value / 60, driveMethod: "google", driveError: null };
      }
      throw new Error(`Distance Matrix: ${el?.status ?? "no result"}`);
    }
    const data = (await fetchJson(`https://router.project-osrm.org/route/v1/driving/${HQ.lng},${HQ.lat};${lng},${lat}?overview=false`)) as {
      code: string;
      routes?: { distance: number; duration: number }[];
    };
    const r = data.routes?.[0];
    if (data.code === "Ok" && r) return { driveMiles: r.distance / 1609.344, driveMinutes: r.duration / 60, driveMethod: "osrm", driveError: null };
    throw new Error(`OSRM: ${data.code}`);
  } catch (e) {
    const est = estimateDrive(lat, lng);
    return { ...est, driveMethod: "estimate", driveError: `Routing unavailable (${(e as Error).message}); straight-line estimate` };
  }
}

/** Geocodes the best available location and computes drive time from HQ. Never throws. */
export async function computeDrive(loc: LocationInput, known?: { lat?: number | null; lng?: number | null }): Promise<DriveResult> {
  let point = known?.lat != null && known?.lng != null ? { lat: known.lat, lng: known.lng } : null;
  if (!point) {
    for (const q of geocodeQueries(loc)) {
      point = await geocode(q);
      if (point) break;
    }
  }
  if (!point) {
    const none = geocodeQueries(loc).length === 0;
    return { lat: null, lng: null, driveMinutes: null, driveMiles: null, driveMethod: null, driveError: none ? "No location disclosed" : "Location could not be geocoded" };
  }
  return { lat: point.lat, lng: point.lng, ...(await routeFromHQ(point.lat, point.lng)) };
}

/** One OSRM table request for many destinations (used by the seed). Falls back per-point to estimates. */
export async function batchDriveFromHQ(points: { lat: number; lng: number }[]): Promise<Omit<DriveResult, "lat" | "lng">[]> {
  if (!points.length) return [];
  if (googleKey()) {
    const out = [];
    for (const p of points) out.push(await routeFromHQ(p.lat, p.lng));
    return out;
  }
  try {
    const coords = [`${HQ.lng},${HQ.lat}`, ...points.map((p) => `${p.lng},${p.lat}`)].join(";");
    const data = (await fetchJson(`https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=duration,distance`, 20_000)) as {
      code: string;
      durations?: (number | null)[][];
      distances?: (number | null)[][];
    };
    if (data.code !== "Ok" || !data.durations || !data.distances) throw new Error(`OSRM: ${data.code}`);
    return points.map((p, i) => {
      const dur = data.durations![0][i + 1];
      const dist = data.distances![0][i + 1];
      if (dur == null || dist == null) return { ...estimateDrive(p.lat, p.lng), driveMethod: "estimate" as const, driveError: "No OSRM route; straight-line estimate" };
      return { driveMinutes: dur / 60, driveMiles: dist / 1609.344, driveMethod: "osrm" as const, driveError: null };
    });
  } catch (e) {
    return points.map((p) => ({ ...estimateDrive(p.lat, p.lng), driveMethod: "estimate" as const, driveError: `Routing unavailable (${(e as Error).message}); straight-line estimate` }));
  }
}

export interface OriginPoint {
  lat: number;
  lng: number;
}

/**
 * Drive times from an arbitrary origin (an analyst's city / airport) to many deals.
 * Google Distance Matrix (25 destinations per call) when a key is set, else OSRM table (≤100 per call).
 */
export async function driveMatrix(origin: OriginPoint, points: (OriginPoint & { id: string })[]): Promise<{ method: "google" | "osrm" | "estimate"; drives: Record<string, { minutes: number; miles: number }> }> {
  const drives: Record<string, { minutes: number; miles: number }> = {};
  let method: "google" | "osrm" | "estimate" = googleKey() ? "google" : "osrm";
  const size = googleKey() ? 25 : 100;
  for (let i = 0; i < points.length; i += size) {
    const batch = points.slice(i, i + size);
    try {
      if (googleKey()) {
        const dest = batch.map((p) => `${p.lat},${p.lng}`).join("|");
        const data = (await fetchJson(
          `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${origin.lat},${origin.lng}&destinations=${encodeURIComponent(dest)}&departure_time=now&units=imperial&key=${googleKey()}`,
          20_000,
        )) as { rows?: { elements: { status: string; distance?: { value: number }; duration?: { value: number }; duration_in_traffic?: { value: number } }[] }[] };
        data.rows?.[0]?.elements.forEach((el, k) => {
          if (el.status === "OK" && el.distance && el.duration) drives[batch[k].id] = { minutes: (el.duration_in_traffic ?? el.duration).value / 60, miles: el.distance.value / 1609.344 };
        });
      } else {
        const coords = [`${origin.lng},${origin.lat}`, ...batch.map((p) => `${p.lng},${p.lat}`)].join(";");
        const data = (await fetchJson(`https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=duration,distance`, 20_000)) as {
          code: string;
          durations?: (number | null)[][];
          distances?: (number | null)[][];
        };
        if (data.code !== "Ok") throw new Error(data.code);
        batch.forEach((p, k) => {
          const dur = data.durations?.[0]?.[k + 1];
          const dist = data.distances?.[0]?.[k + 1];
          if (dur != null && dist != null) drives[p.id] = { minutes: dur / 60, miles: dist / 1609.344 };
        });
      }
    } catch {
      // routing service unavailable → straight-line estimate for this batch
      method = "estimate";
      for (const p of batch) {
        const miles = haversineMiles(origin, p) * 1.3;
        drives[p.id] = { minutes: (miles / 35) * 60 + 5, miles };
      }
    }
  }
  return { method, drives };
}
