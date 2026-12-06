-- Comprehensive query index pass (D1 & SQLite).
-- Eliminates full-table scans on votes, groups, experiences, caches, and ledger aggregations.
CREATE INDEX IF NOT EXISTS places_image_url_idx ON places (image_url);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS places_source_place_id_idx ON places (source_place_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS places_featured_reviews_idx ON places (is_hidden, business_status, is_featured, review_count);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS group_members_user_idx ON group_members (user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS invites_revoked_idx ON invites (revoked);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS invites_group_revoked_created_idx ON invites (group_id, revoked, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS member_travel_metrics_plan_idx ON member_travel_metrics (plan_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS member_travel_metrics_user_idx ON member_travel_metrics (user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS budgets_user_idx ON budgets (user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS locations_user_idx ON locations (user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS groups_creator_status_idx ON groups (creator_id, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS votes_plan_idx ON votes (plan_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS votes_user_idx ON votes (user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS votes_group_plan_idx ON votes (group_id, plan_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS experiences_city_active_end_idx ON experiences (city, is_active, end_date);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS experiences_active_trending_idx ON experiences (is_active, trending_score);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS featured_experiences_exp_idx ON featured_experiences (experience_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS itinerary_cache_group_idx ON itinerary_cache (group_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ranking_metrics_times_gen_idx ON ranking_metrics (times_generated);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS venues_cache_expires_idx ON venues_cache (expires_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS experience_cache_expires_idx ON experience_cache (expires_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS zone_fallbacks_zone_idx ON zone_fallbacks (zone_name);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cost_ledger_at_user_idx ON cost_ledger (at, user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cost_ledger_at_op_prov_idx ON cost_ledger (at, operation, provider);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rate_limit_windows_start_idx ON rate_limit_windows (window_start_unix);
