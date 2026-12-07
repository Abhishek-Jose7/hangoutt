import 'server-only';
import { MUMBAI_ZONES } from '../algorithms/zoneSelection';
import { ValidationError } from '../errors';
import { RAILWAY_STATIONS, getNearestStation, type Station } from './stations';
export { RAILWAY_STATIONS, getNearestStation, type Station };

export interface GeocodingResult {
  lat: number;
  lng: number;
  formattedAddress: string;
}

export function isWithinMumbaiRegion(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 18.70 && lat <= 19.65 && lng >= 72.60 && lng <= 73.40;
}

const EXTRA_MUMBAI_HUBS: Array<{ keyword: string; lat: number; lng: number; formattedAddress: string }> = [
  { keyword: 'kala ghoda', lat: 18.9281, lng: 72.8323, formattedAddress: 'Kala Ghoda, Fort, Mumbai, Maharashtra, India' },
  { keyword: 'nariman point', lat: 18.9256, lng: 72.8242, formattedAddress: 'Nariman Point, Mumbai, Maharashtra, India' },
  { keyword: 'cuffe parade', lat: 18.9136, lng: 72.8213, formattedAddress: 'Cuffe Parade, Mumbai, Maharashtra, India' },
  { keyword: 'marine drive', lat: 18.9438, lng: 72.8232, formattedAddress: 'Marine Drive, Mumbai, Maharashtra, India' },
  { keyword: 'girgaon', lat: 18.9543, lng: 72.8126, formattedAddress: 'Girgaon, Mumbai, Maharashtra, India' },
  { keyword: 'chowpatty', lat: 18.9543, lng: 72.8126, formattedAddress: 'Girgaon Chowpatty, Mumbai, Maharashtra, India' },
  { keyword: 'malabar hill', lat: 18.9548, lng: 72.7985, formattedAddress: 'Malabar Hill, Mumbai, Maharashtra, India' },
  { keyword: 'walkeshwar', lat: 18.9488, lng: 72.7966, formattedAddress: 'Walkeshwar, Mumbai, Maharashtra, India' },
  { keyword: 'breach candy', lat: 18.9722, lng: 72.8055, formattedAddress: 'Breach Candy, Mumbai, Maharashtra, India' },
  { keyword: 'kemps corner', lat: 18.9636, lng: 72.8049, formattedAddress: 'Kemps Corner, Mumbai, Maharashtra, India' },
  { keyword: 'peddar road', lat: 18.9690, lng: 72.8085, formattedAddress: 'Pedder Road, Mumbai, Maharashtra, India' },
  { keyword: 'tardeo', lat: 18.9718, lng: 72.8142, formattedAddress: 'Tardeo, Mumbai, Maharashtra, India' },
  { keyword: 'worli sea face', lat: 19.0093, lng: 72.8154, formattedAddress: 'Worli Sea Face, Mumbai, Maharashtra, India' },
  { keyword: 'parel', lat: 19.0095, lng: 72.8380, formattedAddress: 'Parel, Mumbai, Maharashtra, India' },
  { keyword: 'lalbaug', lat: 18.9912, lng: 72.8384, formattedAddress: 'Lalbaug, Mumbai, Maharashtra, India' },
  { keyword: 'shivaji park', lat: 19.0270, lng: 72.8385, formattedAddress: 'Shivaji Park, Dadar, Mumbai, Maharashtra, India' },
  { keyword: 'bandra kurla complex', lat: 19.0660, lng: 72.8668, formattedAddress: 'Bandra Kurla Complex (BKC), Mumbai, Maharashtra, India' },
  { keyword: 'pali hill', lat: 19.0605, lng: 72.8266, formattedAddress: 'Pali Hill, Bandra West, Mumbai, Maharashtra, India' },
  { keyword: 'carter road', lat: 19.0695, lng: 72.8235, formattedAddress: 'Carter Road, Bandra West, Mumbai, Maharashtra, India' },
  { keyword: 'bandstand', lat: 19.0445, lng: 72.8195, formattedAddress: 'Bandstand, Bandra West, Mumbai, Maharashtra, India' },
  { keyword: 'lokhandwala', lat: 19.1430, lng: 72.8240, formattedAddress: 'Lokhandwala Complex, Andheri West, Mumbai, Maharashtra, India' },
  { keyword: 'oshiwara', lat: 19.1489, lng: 72.8325, formattedAddress: 'Oshiwara, Andheri West, Mumbai, Maharashtra, India' },
  { keyword: 'veera desai', lat: 19.1319, lng: 72.8325, formattedAddress: 'Veera Desai Road, Andheri West, Mumbai, Maharashtra, India' },
  { keyword: 'chakala', lat: 19.1112, lng: 72.8615, formattedAddress: 'Chakala, Andheri East, Mumbai, Maharashtra, India' },
  { keyword: 'marol', lat: 19.1190, lng: 72.8825, formattedAddress: 'Marol, Andheri East, Mumbai, Maharashtra, India' },
  { keyword: 'saki naka', lat: 19.1038, lng: 72.8880, formattedAddress: 'Saki Naka, Andheri East, Mumbai, Maharashtra, India' },
  { keyword: 'seepz', lat: 19.1246, lng: 72.8746, formattedAddress: 'SEEPZ, Andheri East, Mumbai, Maharashtra, India' },
  { keyword: 'hiranandani gardens', lat: 19.1197, lng: 72.9113, formattedAddress: 'Hiranandani Gardens, Powai, Mumbai, Maharashtra, India' },
  { keyword: 'chandivali', lat: 19.1074, lng: 72.8991, formattedAddress: 'Chandivali, Powai, Mumbai, Maharashtra, India' },
  { keyword: 'mindspace', lat: 19.1774, lng: 72.8342, formattedAddress: 'Mindspace, Malad West, Mumbai, Maharashtra, India' },
  { keyword: 'thakur village', lat: 19.2082, lng: 72.8732, formattedAddress: 'Thakur Village, Kandivali East, Mumbai, Maharashtra, India' },
  { keyword: 'charkop', lat: 19.2116, lng: 72.8256, formattedAddress: 'Charkop, Kandivali West, Mumbai, Maharashtra, India' },
  { keyword: 'ic colony', lat: 19.2452, lng: 72.8473, formattedAddress: 'I.C. Colony, Borivali West, Mumbai, Maharashtra, India' },
  { keyword: 'ghodbunder', lat: 19.2597, lng: 72.9718, formattedAddress: 'Ghodbunder Road, Thane West, Maharashtra, India' },
  { keyword: 'majiwada', lat: 19.2102, lng: 72.9818, formattedAddress: 'Majiwada, Thane West, Maharashtra, India' },
  { keyword: 'hiranandani estate', lat: 19.2547, lng: 72.9825, formattedAddress: 'Hiranandani Estate, Thane West, Maharashtra, India' },
  { keyword: 'viviana', lat: 19.2090, lng: 72.9717, formattedAddress: 'Viviana Mall Area, Thane West, Maharashtra, India' },
  { keyword: 'upvan', lat: 19.2225, lng: 72.9565, formattedAddress: 'Upvan Lake, Thane West, Maharashtra, India' },
  { keyword: 'naupada', lat: 19.1887, lng: 72.9722, formattedAddress: 'Naupada, Thane West, Maharashtra, India' },
  { keyword: 'ulwe', lat: 18.9690, lng: 73.0250, formattedAddress: 'Ulwe, Navi Mumbai, Maharashtra, India' },
  { keyword: 'seawoods', lat: 19.0212, lng: 73.0192, formattedAddress: 'Seawoods, Navi Mumbai, Maharashtra, India' },
  { keyword: 'belapur', lat: 19.0180, lng: 73.0392, formattedAddress: 'CBD Belapur, Navi Mumbai, Maharashtra, India' },
  { keyword: 'kamothe', lat: 19.0170, lng: 73.0955, formattedAddress: 'Kamothe, Navi Mumbai, Maharashtra, India' },
  { keyword: 'kalamboli', lat: 19.0338, lng: 73.1030, formattedAddress: 'Kalamboli, Navi Mumbai, Maharashtra, India' },
  { keyword: 'taloja', lat: 19.0642, lng: 73.1235, formattedAddress: 'Taloja, Navi Mumbai, Maharashtra, India' },
  { keyword: 'bhiwandi', lat: 19.2967, lng: 73.0631, formattedAddress: 'Bhiwandi, Thane District, Maharashtra, India' },
  { keyword: 'vasai west', lat: 19.3820, lng: 72.8150, formattedAddress: 'Vasai West, Palghar, Maharashtra, India' },
  { keyword: 'vasai east', lat: 19.3910, lng: 72.8490, formattedAddress: 'Vasai East, Palghar, Maharashtra, India' },
  { keyword: 'vasai-virar', lat: 19.4180, lng: 72.8210, formattedAddress: 'Vasai-Virar, Maharashtra, India' },
  { keyword: 'vasai virar', lat: 19.4180, lng: 72.8210, formattedAddress: 'Vasai-Virar, Maharashtra, India' },
  { keyword: 'vasai', lat: 19.3820, lng: 72.8320, formattedAddress: 'Vasai, Vasai-Virar, Maharashtra, India' },
  { keyword: 'mira-bhayandar', lat: 19.2952, lng: 72.8544, formattedAddress: 'Mira-Bhayandar, Thane District, Maharashtra, India' },
  { keyword: 'mira bhayandar', lat: 19.2952, lng: 72.8544, formattedAddress: 'Mira-Bhayandar, Thane District, Maharashtra, India' },
  { keyword: 'mira road', lat: 19.2815, lng: 72.8559, formattedAddress: 'Mira Road, Mira-Bhayandar, MMR, Maharashtra, India' },
  { keyword: 'bhayandar', lat: 19.3120, lng: 72.8510, formattedAddress: 'Bhayandar, Mira-Bhayandar, MMR, Maharashtra, India' },
  { keyword: 'virar', lat: 19.4570, lng: 72.8110, formattedAddress: 'Virar, Vasai-Virar, MMR, Maharashtra, India' },
  { keyword: 'kalyan west', lat: 19.2437, lng: 73.1280, formattedAddress: 'Kalyan West, Kalyan-Dombivli, MMR, Maharashtra, India' },
  { keyword: 'kalyan east', lat: 19.2340, lng: 73.1410, formattedAddress: 'Kalyan East, Kalyan-Dombivli, MMR, Maharashtra, India' },
  { keyword: 'kalyan', lat: 19.2403, lng: 73.1305, formattedAddress: 'Kalyan, Kalyan-Dombivli, MMR, Maharashtra, India' },
  { keyword: 'dombivli', lat: 19.2180, lng: 73.0870, formattedAddress: 'Dombivli, Kalyan-Dombivli, MMR, Maharashtra, India' },
  { keyword: 'ulhasnagar', lat: 19.2215, lng: 73.1644, formattedAddress: 'Ulhasnagar, MMR, Maharashtra, India' },
  { keyword: 'ambernath', lat: 19.2060, lng: 73.1850, formattedAddress: 'Ambernath, MMR, Maharashtra, India' },
  { keyword: 'badlapur', lat: 19.1590, lng: 73.2240, formattedAddress: 'Badlapur, MMR, Maharashtra, India' },
  { keyword: 'karjat', lat: 18.9107, lng: 73.3282, formattedAddress: 'Karjat, MMR, Maharashtra, India' },
  { keyword: 'alibaug', lat: 18.6414, lng: 72.8722, formattedAddress: 'Alibaug, MMR, Maharashtra, India' },
  { keyword: 'navi mumbai', lat: 19.0330, lng: 73.0297, formattedAddress: 'Navi Mumbai, MMR, Maharashtra, India' },
  { keyword: 'chhatrapati shivaji', lat: 18.9400, lng: 72.8354, formattedAddress: 'CSMT, Mumbai, Maharashtra, India' },
  { keyword: 'csmt', lat: 18.9400, lng: 72.8354, formattedAddress: 'CSMT, Mumbai, Maharashtra, India' },
  { keyword: 'cst', lat: 18.9400, lng: 72.8354, formattedAddress: 'CSMT, Mumbai, Maharashtra, India' },
  { keyword: 'mumbai airport', lat: 19.0896, lng: 72.8656, formattedAddress: 'CSMIA Airport, Andheri East, Mumbai, Maharashtra, India' },
  { keyword: 'mumbai', lat: 19.0760, lng: 72.8777, formattedAddress: 'Mumbai, Maharashtra, India' },
];

type LookupEntry = { keyword: string; lat: number; lng: number; formattedAddress: string; isBroadCity: boolean };
let cachedLookupEntries: LookupEntry[] | null = null;

const BROAD_CITY_KEYWORDS = new Set([
  'mumbai',
  'navi mumbai',
  'thane',
  'vasai-virar',
  'vasai virar',
  'kalyan-dombivli',
  'kalyan dombivli',
  'mira-bhayandar',
  'mira bhayandar',
]);

function getLookupEntries(): LookupEntry[] {
  if (cachedLookupEntries) return cachedLookupEntries;
  const entries = new Map<string, LookupEntry>();
  const add = (keyword: string, lat: number, lng: number, formattedAddress: string) => {
    const key = keyword.trim().toLowerCase();
    if (key.length >= 2 && !entries.has(key)) {
      entries.set(key, { keyword: key, lat, lng, formattedAddress, isBroadCity: BROAD_CITY_KEYWORDS.has(key) });
    }
  };

  for (const hub of EXTRA_MUMBAI_HUBS) {
    add(hub.keyword, hub.lat, hub.lng, hub.formattedAddress);
  }
  for (const zone of MUMBAI_ZONES) {
    add(zone.name, zone.lat, zone.lng, `${zone.name}, Mumbai Metropolitan Region, Maharashtra, India`);
  }
  for (const station of RAILWAY_STATIONS) {
    const shortName = station.name
      .replace(/\s*\([^)]*\)/g, '')
      .replace(/\s+Junction\s+Railway\s+Station/i, '')
      .replace(/\s+Railway\s+Station/i, '')
      .trim();
    add(station.name, station.lat, station.lng, `${station.name}, Maharashtra, India`);
    add(shortName, station.lat, station.lng, `${shortName}, Maharashtra, India`);
  }

  // Match specific neighbourhoods/stations BEFORE broad city umbrellas ("Khar, Mumbai" -> Khar,
  // "Seawoods, Navi Mumbai" -> Seawoods), and within each tier match longest keyword first.
  cachedLookupEntries = Array.from(entries.values()).sort((a, b) => {
    if (a.isBroadCity !== b.isBroadCity) return a.isBroadCity ? 1 : -1;
    return b.keyword.length - a.keyword.length;
  });
  return cachedLookupEntries;
}

export async function geocodeAddress(address: string): Promise<GeocodingResult> {
  const lower = address.toLowerCase().trim();
  const coordinateMatch = lower.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (coordinateMatch) {
    const lat = Number(coordinateMatch[1]);
    const lng = Number(coordinateMatch[2]);
    if (!isWithinMumbaiRegion(lat, lng)) {
      throw new ValidationError('Hangoutt currently supports coordinates across the Mumbai Metropolitan Region (MMR).');
    }
    return { lat, lng, formattedAddress: `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
  }

  for (const entry of getLookupEntries()) {
    if (lower.includes(entry.keyword)) {
      return {
        lat: entry.lat,
        lng: entry.lng,
        formattedAddress: entry.formattedAddress,
      };
    }
  }

  throw new ValidationError(
    `Could not locate "${address}" across MMR (Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli, Vasai-Virar, Panvel). Try a neighborhood or station name.`
  );
}

// 70+ railway stations extracted to ./stations for shared client/server lookup.
async function reverseGeocode(lat: number, lng: number): Promise<string> {
  const nearest = getNearestStation(lat, lng);
  return nearest.name;
}
export { reverseGeocode };
