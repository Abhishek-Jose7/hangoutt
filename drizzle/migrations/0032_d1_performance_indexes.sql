-- D1 Row Read Limit Fix: Add missing indexes to prevent full-table scans
CREATE INDEX IF NOT EXISTS places_image_url_idx ON places(image_url);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS places_source_place_id_idx ON places(source_place_id);
