ALTER TABLE "game_score_comments" ADD COLUMN "spoiler" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_scores" ADD COLUMN "note_spoiler" boolean DEFAULT false NOT NULL;