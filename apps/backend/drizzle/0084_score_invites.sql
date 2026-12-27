CREATE TABLE "score_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"period_key" text NOT NULL,
	"play_group" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"client" text,
	"platform" text,
	"app_version" text
);
--> statement-breakpoint
ALTER TABLE "game_scores" ADD COLUMN "play_group" uuid;--> statement-breakpoint
ALTER TABLE "score_invites" ADD CONSTRAINT "score_invites_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_invites" ADD CONSTRAINT "score_invites_score_fk" FOREIGN KEY ("game_id","sender_id","period_key") REFERENCES "public"."game_scores"("game_id","user_id","period_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "score_invites_once" ON "score_invites" USING btree ("play_group","sender_id","recipient_id");--> statement-breakpoint
CREATE INDEX "score_invites_recipient_day" ON "score_invites" USING btree ("recipient_id","period_key");