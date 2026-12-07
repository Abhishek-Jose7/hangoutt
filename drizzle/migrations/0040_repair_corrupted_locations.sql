-- Repair corrupted out-of-MMR (Bangalore 12.9348, 77.6189) and legacy Dadar fallback (19.0178, 72.8478) rows in locations
UPDATE locations SET lat = 19.229, lng = 72.857, updated_at = CURRENT_TIMESTAMP WHERE (lat < 18.70 OR lat > 19.65 OR lng < 72.60 OR lng > 73.40) AND LOWER(COALESCE(location_name,'')) LIKE '%borivali%';
UPDATE locations SET lat = 19.229, lng = 72.857, updated_at = CURRENT_TIMESTAMP WHERE ABS(lat - 19.0178) < 0.0005 AND ABS(lng - 72.8478) < 0.0005 AND LOWER(COALESCE(location_name,'')) LIKE '%borivali%';
UPDATE locations SET lat = 19.1197, lng = 72.8464, updated_at = CURRENT_TIMESTAMP WHERE ABS(lat - 19.0178) < 0.0005 AND ABS(lng - 72.8478) < 0.0005 AND LOWER(COALESCE(location_name,'')) LIKE '%andheri%';
UPDATE locations SET lat = 19.2215, lng = 73.1644, updated_at = CURRENT_TIMESTAMP WHERE ABS(lat - 19.0178) < 0.0005 AND ABS(lng - 72.8478) < 0.0005 AND LOWER(COALESCE(location_name,'')) LIKE '%ulhasnagar%';
UPDATE locations SET lat = 18.9775, lng = 72.8335, updated_at = CURRENT_TIMESTAMP WHERE ABS(lat - 19.0178) < 0.0005 AND ABS(lng - 72.8478) < 0.0005 AND LOWER(COALESCE(location_name,'')) LIKE '%byculla%';
UPDATE locations SET lat = 19.2618, lng = 72.8595, updated_at = CURRENT_TIMESTAMP WHERE ABS(lat - 19.0178) < 0.0005 AND ABS(lng - 72.8478) < 0.0005 AND LOWER(COALESCE(location_name,'')) LIKE '%dahisar%';
UPDATE locations SET lat = 19.0212, lng = 73.0192, updated_at = CURRENT_TIMESTAMP WHERE ABS(lat - 19.0178) < 0.0005 AND ABS(lng - 72.8478) < 0.0005 AND LOWER(COALESCE(location_name,'')) LIKE '%seawoods%';
UPDATE locations SET lat = 19.457, lng = 72.811, updated_at = CURRENT_TIMESTAMP WHERE ABS(lat - 19.0178) < 0.0005 AND ABS(lng - 72.8478) < 0.0005 AND LOWER(COALESCE(location_name,'')) LIKE '%virar%';
