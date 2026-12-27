CREATE TABLE "game_score_players" (
	"game_id" uuid NOT NULL,
	"period_key" text NOT NULL,
	"user_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"client" text,
	"platform" text,
	"app_version" text,
	CONSTRAINT "game_score_players_pk" PRIMARY KEY("game_id","user_id","period_key")
);
--> statement-breakpoint
ALTER TABLE "game_score_comments" ADD COLUMN "shared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_score_comments" ADD COLUMN "original_owner_id" uuid;--> statement-breakpoint
ALTER TABLE "game_scores" ADD COLUMN "note_friends_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_score_players" ADD CONSTRAINT "game_score_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_score_players" ADD CONSTRAINT "game_score_players_score_fk" FOREIGN KEY ("game_id","owner_id","period_key") REFERENCES "public"."game_scores"("game_id","user_id","period_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_score_players_owner_idx" ON "game_score_players" USING btree ("game_id","owner_id","period_key");--> statement-breakpoint
CREATE INDEX "game_score_players_user_created_idx" ON "game_score_players" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "game_score_comments" ADD CONSTRAINT "game_score_comments_original_owner_id_users_id_fk" FOREIGN KEY ("original_owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE VIEW "public"."game_score_credits" AS (
  SELECT p.game_id, p.user_id, p.owner_id, p.period_key, p.created_at,
    s.score_value, s.score_raw, s.score_summary, s.parse_status,
    CASE WHEN p.user_id = p.owner_id THEN s.entry_source ELSE 'crosspost' END AS entry_source,
    CASE WHEN p.user_id = p.owner_id THEN s.client ELSE p.client END AS client,
    CASE WHEN p.user_id = p.owner_id THEN s.platform ELSE p.platform END AS platform,
    CASE WHEN p.user_id = p.owner_id THEN s.app_version ELSE p.app_version END AS app_version
  FROM game_score_players p JOIN game_scores s
    ON (s.game_id, s.user_id, s.period_key) = (p.game_id, p.owner_id, p.period_key)
);
--> statement-breakpoint
-- The manual backfill has no invitation records. Resolve the owner from
-- the group and entry source. A missing original (cleared or reposted) or
-- a different result must keep its own score. Ambiguous matches fail the PK.
INSERT INTO game_score_players (game_id, period_key, user_id, owner_id, created_at, client, platform, app_version)
SELECT s.game_id, s.period_key, s.user_id, coalesce(o.user_id, s.user_id),
       s.created_at, s.client, s.platform, s.app_version
FROM game_scores s LEFT JOIN game_scores o
  ON s.entry_source = 'crosspost' AND o.entry_source IS DISTINCT FROM 'crosspost'
  AND (s.game_id, s.period_key, s.play_group) = (o.game_id, o.period_key, o.play_group)
  AND s.score_raw = o.score_raw AND s.score_value IS NOT DISTINCT FROM o.score_value
  AND NOT EXISTS (SELECT 1 FROM user_blocks b
    WHERE (b.blocker_id, b.blocked_id) IN ((s.user_id, o.user_id), (o.user_id, s.user_id)));
--> statement-breakpoint
UPDATE game_scores SET note_friends_only = true WHERE play_group IS NOT NULL AND note IS NOT NULL;
--> statement-breakpoint
-- Keep original reply IDs, timestamps, authors, spoilers and audience.
UPDATE game_score_comments c SET score_user_id = p.owner_id, original_owner_id = p.user_id
FROM game_score_players p
WHERE (c.game_id, c.period_key, c.score_user_id) = (p.game_id, p.period_key, p.user_id)
  AND p.user_id <> p.owner_id;
--> statement-breakpoint
INSERT INTO game_score_comments (game_id, period_key, score_user_id, original_owner_id,
  author_id, body, spoiler, created_at, request_id)
SELECT s.game_id, s.period_key, p.owner_id, p.user_id,
  p.user_id, s.note, s.note_spoiler, s.created_at, 'legacy-note-' || gen_random_uuid()
FROM game_scores s JOIN game_score_players p USING (game_id, period_key, user_id)
WHERE p.user_id <> p.owner_id AND s.note IS NOT NULL;
--> statement-breakpoint
-- One reaction per person. Their newest choice wins across the old copies.
INSERT INTO game_score_reactions AS existing
  (game_id, period_key, score_user_id, reactor_user_id, emoji, created_at, updated_at)
SELECT DISTINCT ON (r.game_id, r.period_key, p.owner_id, r.reactor_user_id)
  r.game_id, r.period_key, p.owner_id, r.reactor_user_id, r.emoji, r.created_at, r.updated_at
FROM game_score_reactions r JOIN game_score_players p
  ON (r.game_id, r.period_key, r.score_user_id) = (p.game_id, p.period_key, p.user_id)
WHERE p.user_id <> p.owner_id
ORDER BY r.game_id, r.period_key, p.owner_id, r.reactor_user_id, r.updated_at DESC, p.user_id
ON CONFLICT (game_id, period_key, score_user_id, reactor_user_id)
DO UPDATE SET emoji = excluded.emoji, updated_at = excluded.updated_at
WHERE excluded.updated_at > existing.updated_at;
--> statement-breakpoint
-- Only retire redundant results after moving their credits and content.
DELETE FROM game_scores s USING game_score_players p
WHERE (s.game_id, s.period_key, s.user_id) = (p.game_id, p.period_key, p.user_id)
  AND p.user_id <> p.owner_id AND s.entry_source = 'crosspost';
--> statement-breakpoint
UPDATE game_scores SET entry_source = NULL, play_group = NULL WHERE entry_source = 'crosspost';
--> statement-breakpoint
-- AFTER INSERT only fires for a new score, never for ON CONFLICT UPDATE.
-- A concurrent accept and solo insert contend for exactly the same PK.
CREATE FUNCTION reserve_game_score_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.entry_source = 'crosspost' THEN
    RAISE EXCEPTION 'a shared play must reference its original score';
  END IF;
  INSERT INTO game_score_players (game_id, period_key, user_id, owner_id, created_at)
  VALUES (NEW.game_id, NEW.period_key, NEW.user_id, NEW.user_id, NEW.created_at);
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER game_score_owner AFTER INSERT ON game_scores
FOR EACH ROW EXECUTE FUNCTION reserve_game_score_owner();
