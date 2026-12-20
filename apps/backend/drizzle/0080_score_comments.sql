CREATE TABLE "game_score_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"score_user_id" uuid NOT NULL,
	"period_key" text NOT NULL,
	"author_id" uuid NOT NULL,
	"request_id" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"client" text,
	"platform" text,
	"app_version" text,
	CONSTRAINT "game_score_comments_body_check" CHECK (char_length("game_score_comments"."body") between 1 and 280 and "game_score_comments"."body" = btrim("game_score_comments"."body"))
);
--> statement-breakpoint
ALTER TABLE "content_reports" ADD COLUMN "comment_id" uuid;--> statement-breakpoint
ALTER TABLE "game_score_comments" ADD CONSTRAINT "game_score_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_score_comments" ADD CONSTRAINT "game_score_comments_score_fk" FOREIGN KEY ("game_id","score_user_id","period_key") REFERENCES "public"."game_scores"("game_id","user_id","period_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_score_comments_thread_idx" ON "game_score_comments" USING btree ("game_id","period_key","score_user_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "game_score_comments_author_request_idx" ON "game_score_comments" USING btree ("author_id","request_id");