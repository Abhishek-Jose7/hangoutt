-- Audit & hardening migration:
-- 1. Persist user preferred travel radius
ALTER TABLE `users` ADD COLUMN `preferred_travel_radius_km` integer DEFAULT 15;
--> statement-breakpoint
-- 2. Rebuild history without invalid group_id/plan_id foreign keys so QUICK outings
--    and deleted-group snapshots persist cleanly with PRAGMA foreign_keys = ON
CREATE TABLE `history_new` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`outing_date` text NOT NULL,
	`group_name` text NOT NULL,
	`plan_name` text NOT NULL,
	`plan_tagline` text NOT NULL,
	`venues_json` text NOT NULL,
	`participants_json` text NOT NULL,
	`total_cost_per_head` integer NOT NULL,
	`winning_categories` text,
	`winning_budget_tier` text,
	`winning_activities` text,
	`source` text DEFAULT 'GROUP' NOT NULL,
	`metadata` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
INSERT INTO `history_new` (
	`id`, `group_id`, `plan_id`, `outing_date`, `group_name`, `plan_name`, `plan_tagline`,
	`venues_json`, `participants_json`, `total_cost_per_head`,
	`winning_categories`, `winning_budget_tier`, `winning_activities`,
	`source`, `metadata`, `created_at`
)
SELECT
	`id`, `group_id`, `plan_id`, `outing_date`, `group_name`, `plan_name`, `plan_tagline`,
	`venues_json`, `participants_json`, `total_cost_per_head`,
	`winning_categories`, `winning_budget_tier`, `winning_activities`,
	COALESCE(`source`, 'GROUP'), `metadata`, `created_at`
FROM `history`;
--> statement-breakpoint
DROP TABLE `history`;
--> statement-breakpoint
ALTER TABLE `history_new` RENAME TO `history`;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `history_group_idx` ON `history` (`group_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `history_source_group_idx` ON `history` (`source`, `group_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `history_created_idx` ON `history` (`created_at`);
--> statement-breakpoint
-- 3. Prevent duplicate venue feedback spam per (user_id, history_id, place_id)
DELETE FROM `venue_feedback`
WHERE `rowid` NOT IN (
	SELECT MIN(`rowid`) FROM `venue_feedback` GROUP BY `user_id`, `history_id`, `place_id`
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `venue_feedback_unique_idx` ON `venue_feedback` (`user_id`, `history_id`, `place_id`);
--> statement-breakpoint
-- 4. Drop redundant non-unique index duplicating place_categories_place_cat_idx
DROP INDEX IF EXISTS `place_categories_place_category_idx`;
--> statement-breakpoint
-- 5. Link exported static public/images/venues/*.jpg files without overwriting or deleting unexported remote image_data blobs
UPDATE `places`
SET `image_url` = '/images/venues/' || replace(replace(`id`, '/', '_'), ' ', '_') || '.jpg'
WHERE `id` IN (
	'curated_doolally_andheri',
	'curated_doolally_khar',
	'GOOGLE_ChIJ79f2HxXJ5zsRDG_Wh5odPUA',
	'GOOGLE_ChIJc1cDbb_R5zsRaO0QnDd1ohQ',
	'GOOGLE_ChIJC7TTYyzP5zsRbG5OunTJQnA',
	'GOOGLE_ChIJEYhNFMHR5zsRUfEU-DoE6CU',
	'GOOGLE_ChIJF16_lsDR5zsRS6bL0y2e7ls',
	'GOOGLE_ChIJG0ZGxsDR5zsR24ossyI9Fh4',
	'GOOGLE_ChIJqSNr-8DR5zsRosXwmBExzRw',
	'GOOGLE_ChIJqXRAMOnR5zsR5WGLzClDb_4',
	'GOOGLE_ChIJW-2JFsHR5zsRZF6I3a1HtoU',
	'GOOGLE_ChIJZfXCesHR5zsRiwOIimOk-kg',
	'GOOGLE_ChIJZRcr15PR5zsRSvh3q6p2P8Y'
) AND (`image_url` IS NULL OR `image_url` = '');
--> statement-breakpoint
UPDATE `places` SET `image_url` = '/images/mumbai_map.webp' WHERE `image_url` = '/images/mumbai_map.png';
--> statement-breakpoint
UPDATE `places` SET `image_url` = NULL WHERE `image_url` = '';
--> statement-breakpoint
-- 6. Clean verified Mumbai / Navi Mumbai / Thane catalog hygiene issues
UPDATE `places`
SET `is_hidden` = 1, `updated_at` = CURRENT_TIMESTAMP
WHERE `id` IN (
	'GOOGLE_ChIJV0JBWlvD5zsRwbTtbiCilwI',
	'GOOGLE_ChIJZ4As9sXO5zsRx01obljK0Ho',
	'district_57d4feb6a2895a7af791',
	'GOOGLE_ChIJ3YiUocPD5zsRDj_iZEPjbF4',
	'GOOGLE_ChIJvxOcY8jD5zsR7_7YTG8Dwc0',
	'district_54c8ec2d8c04ca3e2443',
	'GOOGLE_ChIJCx_3I7_B5zsRnwKqBdHHSxQ',
	'district_e1ff053ca89257495d12',
	'GOOGLE_ChIJSSb5HA7J5zsRq9OoTNCE6Ac',
	'GOOGLE_ChIJMws8j7bJ5zsRdl1bhRVTUN8',
	'district_3442f5164cc6d2951df4',
	'GOOGLE_ChIJkf-YSUS25zsRxoOyItJ1uT8',
	'district_5c71a884e05ac2ad8ac3',
	'district_a66fb5a0e7020505cb6b',
	'GOOGLE_ChIJQQ4F3yq55zsRJRHeEWZerwM',
	'GOOGLE_ChIJ-0Y0Fu6x5zsR5zDJyJyRjeI'
);
--> statement-breakpoint
INSERT OR IGNORE INTO `place_categories` (`id`, `place_id`, `category`)
SELECT lower(hex(randomblob(16))), `place_id`, 'CAFE'
FROM `place_categories`
WHERE `place_id` IN (
	'GOOGLE_ChIJ7zXEkMrp5zsRQJhsOuF3lyU',
	'GOOGLE_ChIJJyh5PJbJ5zsRIPOLyPorfqg',
	'GOOGLE_ChIJVVVVZgC45zsRV4SB6sd1V2M'
) AND `category` = 'PARK';
--> statement-breakpoint
DELETE FROM `place_categories`
WHERE `place_id` IN (
	'GOOGLE_ChIJ7zXEkMrp5zsRQJhsOuF3lyU',
	'GOOGLE_ChIJJyh5PJbJ5zsRIPOLyPorfqg',
	'GOOGLE_ChIJVVVVZgC45zsRV4SB6sd1V2M'
) AND `category` = 'PARK';
