ALTER TABLE "feedback_builds" ADD COLUMN "request_key" text;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "task_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "dispatch_status" text DEFAULT 'accepted' NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD CONSTRAINT "feedback_builds_request_key_unique" UNIQUE("request_key");
--> statement-breakpoint
UPDATE feedback_builds SET task_ids = ARRAY[task_id] WHERE task_id IS NOT NULL;
