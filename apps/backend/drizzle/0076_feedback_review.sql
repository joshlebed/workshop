ALTER TABLE "feedback_builds" ADD COLUMN "payload_digest" text;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "reconciled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "reconciled_by" uuid;--> statement-breakpoint
ALTER TABLE "feedback_followups" ADD COLUMN "deferred_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD CONSTRAINT "feedback_builds_reconciled_by_users_id_fk" FOREIGN KEY ("reconciled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;