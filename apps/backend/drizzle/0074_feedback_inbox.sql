ALTER TABLE "feedback" ADD COLUMN "inbox_state" text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "waiting_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "inbox_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "intent" text DEFAULT 'fix' NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "request_key" text;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "payload_digest" text;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "reconciled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "reconciled_by" uuid;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "task_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "dispatch_status" text DEFAULT 'accepted' NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD CONSTRAINT "feedback_builds_reconciled_by_users_id_fk" FOREIGN KEY ("reconciled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_inbox_queue" ON "feedback" USING btree ("inbox_state","waiting_since","id");--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD CONSTRAINT "feedback_builds_request_key_unique" UNIQUE("request_key");--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_inbox_state" CHECK ("feedback"."inbox_state" in ('open','player','closed'));
--> statement-breakpoint
-- Backfill without triggering notifications. Unanswered Planned reports go
-- into Needs reply even if a task was started.
UPDATE feedback f SET inbox_state = CASE
  WHEN EXISTS (SELECT 1 FROM player_messages WHERE feedback_id=f.id)
    THEN CASE WHEN (SELECT from_admin FROM player_messages WHERE feedback_id=f.id
                    ORDER BY created_at DESC, id DESC LIMIT 1) THEN 'player' ELSE 'open' END
  WHEN f.status IN ('done','wont_do') THEN 'closed'
  ELSE 'open' END,
  waiting_since = COALESCE((SELECT min(p.created_at) FROM player_messages p WHERE p.feedback_id=f.id AND NOT p.from_admin
       AND p.created_at > COALESCE((SELECT max(created_at) FROM player_messages WHERE feedback_id=f.id AND from_admin), f.created_at)), f.created_at);
--> statement-breakpoint
UPDATE feedback_builds SET task_ids = ARRAY[task_id] WHERE task_id IS NOT NULL;
