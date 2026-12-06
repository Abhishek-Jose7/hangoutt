import 'server-only';
import { MUMBAI_ZONES } from '../algorithms/zoneSelection';
import { ValidationError } from '../errors';

export interface GeocodingResult {
  lat: number;
  lng: number;
  formattedAddress: string;
}

export function isWithinMumbaiRegion(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 18.80 && lat <= 19.50 && lng >= 72.60 && lng <= 73.30;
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
  { keyword: 'navi mumbai', lat: 19.0330, lng: 73.0297, formattedAddress: 'Navi Mumbai, Maharashtra, India' },
  { keyword: 'chhatrapati shivaji', lat: 18.9400, lng: 72.8354, formattedAddress: 'CSMT, Mumbai, Maharashtra, India' },
  { keyword: 'csmt', lat: 18.9400, lng: 72.8354, formattedAddress: 'CSMT, Mumbai, Maharashtra, India' },
  { keyword: 'cst', lat: 18.9400, lng: 72.8354, formattedAddress: 'CSMT, Mumbai, Maharashtra, India' },
  { keyword: 'mumbai airport', lat: 19.0896, lng: 72.8656, formattedAddress: 'CSMIA Airport, Andheri East, Mumbai, Maharashtra, India' },
  { keyword: 'mumbai', lat: 19.0760, lng: 72.8777, formattedAddress: 'Mumbai, Maharashtra, India' },
];

type LookupEntry = { keyword: string; lat: number; lng: number; formattedAddress: string };
let cachedLookupEntries: LookupEntry[] | null = null;

function getLookupEntries(): LookupEntry[] {
  if (cachedLookupEntries) return cachedLookupEntries;
  const entries = new Map<string, LookupEntry>();
  const add = (keyword: string, lat: number, lng: number, formattedAddress: string) => {
    const key = keyword.trim().toLowerCase();
    if (key.length >= 2 && !entries.has(key)) {
      entries.set(key, { keyword: key, lat, lng, formattedAddress });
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

  // Match longest place name first so e.g. "lower parel" beats "parel" and "navi mumbai" beats "mumbai".
  cachedLookupEntries = Array.from(entries.values()).sort((a, b) => b.keyword.length - a.keyword.length);
  return cachedLookupEntries;
}

export async function geocodeAddress(address: string): Promise<GeocodingResult> {
  const lower = address.toLowerCase().trim();
  const coordinateMatch = lower.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (coordinateMatch) {
    const lat = Number(coordinateMatch[1]);
    const lng = Number(coordinateMatch[2]);
    if (!isWithinMumbaiRegion(lat, lng)) {
      throw new ValidationError('Hangoutt currently supports coordinates in Mumbai, Navi Mumbai, and Thane only.');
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
    `Could not locate "${address}" in Mumbai, Navi Mumbai, or Thane. Try a neighborhood or station name (e.g., Bandra, Thane, Vashi).`
  );
}

export interface Station {
  name: string;
  lat: number;
  lng: number;
}

// 70+ railway stations in Mumbai, Navi Mumbai, and Thane
export const RAILWAY_STATIONS: Station[] = [
  // South Mumbai / Central
  { name: 'Chhatrapati Shivaji Maharaj Terminus (CSMT) Railway Station', lat: 18.9400, lng: 72.8354 },
  { name: 'Churchgate Railway Station', lat: 18.9345, lng: 72.8272 },
  { name: 'Masjid Railway Station', lat: 18.9515, lng: 72.8380 },
  { name: 'Sandhurst Road Railway Station', lat: 18.9610, lng: 72.8385 },
  { name: 'Byculla Railway Station', lat: 18.9775, lng: 72.8335 },
  { name: 'Charni Road Railway Station', lat: 18.9518, lng: 72.8185 },
  { name: 'Marine Lines Railway Station', lat: 18.9448, lng: 72.8236 },
  { name: 'Grant Road Railway Station', lat: 18.9630, lng: 72.8175 },
  { name: 'Mumbai Central Railway Station', lat: 18.9696, lng: 72.8194 },
  { name: 'Mahalaxmi Railway Station', lat: 18.9825, lng: 72.8242 },
  { name: 'Lower Parel Railway Station', lat: 18.9950, lng: 72.8315 },
  { name: 'Prabhadevi Railway Station', lat: 19.0135, lng: 72.8290 },
  { name: 'Currey Road Railway Station', lat: 18.9958, lng: 72.8338 },
  { name: 'Chinchpokli Railway Station', lat: 18.9875, lng: 72.8322 },
  { name: 'Cotton Green Railway Station', lat: 18.9862, lng: 72.8436 },
  { name: 'Reay Road Railway Station', lat: 18.9735, lng: 72.8405 },
  { name: 'Dockyard Road Railway Station', lat: 18.9665, lng: 72.8398 },
  { name: 'Sewri Railway Station', lat: 19.0002, lng: 72.8550 },
  { name: 'Wadala Road Railway Station', lat: 19.0225, lng: 72.8575 },

  // Dadar / Central Hub
  { name: 'Dadar Railway Station', lat: 19.0178, lng: 72.8478 },
  { name: 'Matunga Railway Station', lat: 19.0268, lng: 72.8495 },
  { name: 'Matunga Road Railway Station', lat: 19.0305, lng: 72.8415 },
  { name: 'Sion Railway Station', lat: 19.0375, lng: 72.8647 },
  { name: 'Mahim Junction Railway Station', lat: 19.0410, lng: 72.8402 },
  { name: 'Bandra Railway Station', lat: 19.0596, lng: 72.8295 },
  { name: 'Khar Road Railway Station', lat: 19.0690, lng: 72.8360 },
  { name: 'Santacruz Railway Station', lat: 19.0822, lng: 72.8415 },
  { name: 'Vile Parle Railway Station', lat: 19.0988, lng: 72.8373 },

  // Western Suburbs
  { name: 'Andheri Railway Station', lat: 19.1136, lng: 72.8697 },
  { name: 'Jogeshwari Railway Station', lat: 19.1360, lng: 72.8488 },
  { name: 'Ram Mandir Railway Station', lat: 19.1510, lng: 72.8472 },
  { name: 'Goregaon Railway Station', lat: 19.1648, lng: 72.8492 },
  { name: 'Malad Railway Station', lat: 19.1860, lng: 72.8485 },
  { name: 'Kandivali Railway Station', lat: 19.2045, lng: 72.8522 },
  { name: 'Borivali Railway Station', lat: 19.2290, lng: 72.8573 },
  { name: 'Dahisar Railway Station', lat: 19.2483, lng: 72.8596 },
  { name: 'Mira Road Railway Station', lat: 19.2815, lng: 72.8559 },
  { name: 'Bhayandar Railway Station', lat: 19.3120, lng: 72.8510 },
  { name: 'Naigaon Railway Station', lat: 19.3490, lng: 72.8435 },
  { name: 'Vasai Road Railway Station', lat: 19.3820, lng: 72.8320 },
  { name: 'Nallasopara Railway Station', lat: 19.4180, lng: 72.8190 },
  { name: 'Virar Railway Station', lat: 19.4570, lng: 72.8110 },

  // Central Suburbs / Central Line
  { name: 'Kurla Railway Station', lat: 19.0607, lng: 72.8826 },
  { name: 'Vidyavihar Railway Station', lat: 19.0792, lng: 72.8968 },
  { name: 'Ghatkopar Railway Station', lat: 19.0860, lng: 72.9082 },
  { name: 'Vikhroli Railway Station', lat: 19.1120, lng: 72.9290 },
  { name: 'Kanjurmarg Railway Station', lat: 19.1300, lng: 72.9460 },
  { name: 'Bhandup Railway Station', lat: 19.1450, lng: 72.9380 },
  { name: 'Nahur Railway Station', lat: 19.1585, lng: 72.9470 },
  { name: 'Mulund Railway Station', lat: 19.1726, lng: 72.9563 },
  { name: 'Thane Railway Station', lat: 19.1860, lng: 72.9630 },
  { name: 'Kalwa Railway Station', lat: 19.1960, lng: 72.9960 },
  { name: 'Mumbra Railway Station', lat: 19.1905, lng: 73.0235 },
  { name: 'Diva Junction Railway Station', lat: 19.1890, lng: 73.0425 },
  { name: 'Kopar Railway Station', lat: 19.2085, lng: 73.0780 },
  { name: 'Dombivli Railway Station', lat: 19.2180, lng: 73.0870 },
  { name: 'Thakurli Railway Station', lat: 19.2290, lng: 73.0990 },
  { name: 'Kalyan Junction Railway Station', lat: 19.2360, lng: 73.1300 },
  { name: 'Ulhasnagar Railway Station', lat: 19.2215, lng: 73.1644 },
  { name: 'Ambernath Railway Station', lat: 19.2060, lng: 73.1850 },
  { name: 'Badlapur Railway Station', lat: 19.1590, lng: 73.2240 },
  { name: 'Shahad Railway Station', lat: 19.2520, lng: 73.1550 },
  { name: 'Ambivli Railway Station', lat: 19.2740, lng: 73.1490 },
  { name: 'Titwala Railway Station', lat: 19.2995, lng: 73.2080 },

  // Harbour / Trans-Harbour / Navi Mumbai
  { name: 'GTB Nagar Railway Station', lat: 19.0375, lng: 72.8680 },
  { name: 'Chunabhatti Railway Station', lat: 19.0490, lng: 72.8790 },
  { name: 'Chembur Railway Station', lat: 19.0620, lng: 72.8980 },
  { name: 'Tilak Nagar Railway Station', lat: 19.0655, lng: 72.8940 },
  { name: 'Govandi Railway Station', lat: 19.0550, lng: 72.9150 },
  { name: 'Mankhurd Railway Station', lat: 19.0515, lng: 72.9320 },
  { name: 'Vashi Railway Station', lat: 19.0745, lng: 72.9978 },
  { name: 'Sanpada Railway Station', lat: 19.0675, lng: 73.0078 },
  { name: 'Juinagar Railway Station', lat: 19.0545, lng: 73.0165 },
  { name: 'Nerul Railway Station', lat: 19.0330, lng: 73.0180 },
  { name: 'Seawoods - Darave Railway Station', lat: 19.0212, lng: 73.0192 },
  { name: 'CBD Belapur Railway Station', lat: 19.0180, lng: 73.0392 },
  { name: 'Kharghar Railway Station', lat: 19.0222, lng: 73.0644 },
  { name: 'Mansarovar Railway Station', lat: 19.0215, lng: 73.0845 },
  { name: 'Khandeshwar Railway Station', lat: 19.0210, lng: 73.0995 },
  { name: 'Panvel Railway Station', lat: 18.9894, lng: 73.1175 },
  { name: 'Turbhe Railway Station', lat: 19.0750, lng: 73.0180 },
  { name: 'Kopar Khairane Railway Station', lat: 19.0980, lng: 73.0090 },
  { name: 'Ghansoli Railway Station', lat: 19.1245, lng: 73.0005 },
  { name: 'Rabale Railway Station', lat: 19.1415, lng: 72.9980 },
  { name: 'Airoli Railway Station', lat: 19.1580, lng: 72.9970 }
];

export function getNearestStation(lat: number, lng: number): Station {
  const toRad = (x: number) => (x * Math.PI) / 180;
  const R = 6371; // km
  
  let nearest: Station = RAILWAY_STATIONS[0];
  let minDist = Infinity;
  
  for (const station of RAILWAY_STATIONS) {
    const dLat = toRad(station.lat - lat);
    const dLng = toRad(station.lng - lng);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat)) *
        Math.cos(toRad(station.lat)) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const dist = R * c;
    
    if (dist < minDist) {
      minDist = dist;
      nearest = station;
    }
  }
  
  return nearest;
}

export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  // Always return the nearest railway station name
  const nearest = getNearestStation(lat, lng);
  return nearest.name;
}
