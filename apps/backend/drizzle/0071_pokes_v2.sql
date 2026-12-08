CREATE TABLE "challenge_link_joins" (
	"link_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"friendship_created" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"client" text,
	"platform" text,
	"app_version" text,
	CONSTRAINT "challenge_link_joins_link_id_user_id_pk" PRIMARY KEY("link_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "challenge_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"challenger_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"period_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"client" text,
	"platform" text,
	"app_version" text,
	CONSTRAINT "challenge_links_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "friendships" ADD COLUMN "requested_by" uuid;--> statement-breakpoint
ALTER TABLE "friendships" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "game_nudges" ADD COLUMN "kind" text DEFAULT 'poke' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_nudges" ADD COLUMN "pushed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD COLUMN "pokes_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "challenge_link_joins" ADD CONSTRAINT "challenge_link_joins_link_id_challenge_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."challenge_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_link_joins" ADD CONSTRAINT "challenge_link_joins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_links" ADD CONSTRAINT "challenge_links_challenger_id_users_id_fk" FOREIGN KEY ("challenger_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_links" ADD CONSTRAINT "challenge_links_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "challenge_link_joins_user_idx" ON "challenge_link_joins" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "challenge_links_challenger_game_day_idx" ON "challenge_links" USING btree ("challenger_id","game_id","period_key");--> statement-breakpoint
CREATE INDEX "challenge_links_challenger_idx" ON "challenge_links" USING btree ("challenger_id","created_at");--> statement-breakpoint
ALTER TABLE "friendships" ADD CONSTRAINT "friendships_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "friendships_requested_by_idx" ON "friendships" USING btree ("requested_by","created_at");--> statement-breakpoint
ALTER TABLE "game_nudges" ADD CONSTRAINT "game_nudges_kind_check" CHECK ("game_nudges"."kind" IN ('poke', 'challenge'));