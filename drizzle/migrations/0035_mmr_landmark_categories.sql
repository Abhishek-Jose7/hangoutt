-- Correct 11 untyped landmark venues imported from 0034 so forts, caves, beaches,
-- sanctuaries, and Nehru Planetarium appear under PARK / MUSEUM instead of RESTAURANT.
UPDATE place_categories
SET category = 'PARK'
WHERE place_id IN (
  'mmr_53547c98c50e', 'mmr_91b77c9b3bc3', 'mmr_e663637d75d2', 'mmr_db7dafd74103',
  'mmr_80287a67fef8', 'mmr_72abd59a7214', 'mmr_312da5d3a220', 'mmr_ed48aad9b3d7',
  'mmr_cb71d7a6db5a', 'mmr_2ff616bc7d07'
) AND category = 'RESTAURANT';
--> statement-breakpoint
UPDATE place_costs
SET mandatory_cost = 0, optional_cost_min = 0, optional_cost_max = 0
WHERE place_id IN (
  'mmr_53547c98c50e', 'mmr_91b77c9b3bc3', 'mmr_e663637d75d2', 'mmr_db7dafd74103',
  'mmr_80287a67fef8', 'mmr_72abd59a7214', 'mmr_312da5d3a220', 'mmr_ed48aad9b3d7',
  'mmr_cb71d7a6db5a', 'mmr_2ff616bc7d07'
);
--> statement-breakpoint
UPDATE place_categories
SET category = 'MUSEUM'
WHERE place_id = 'mmr_b4955eaf3d32' AND category = 'RESTAURANT';
--> statement-breakpoint
UPDATE place_costs
SET mandatory_cost = 150, optional_cost_min = 0, optional_cost_max = 100
WHERE place_id = 'mmr_b4955eaf3d32';
