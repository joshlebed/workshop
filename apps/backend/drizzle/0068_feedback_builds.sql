CREATE TABLE "feedback_build_items" (
	"build_id" uuid NOT NULL,
	"feedback_id" uuid NOT NULL,
	CONSTRAINT "feedback_build_items_build_id_feedback_id_pk" PRIMARY KEY("build_id","feedback_id")
);
--> statement-breakpoint
CREATE TABLE "feedback_builds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_by" uuid,
	"comment" text NOT NULL,
	"task_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feedback_build_items" ADD CONSTRAINT "feedback_build_items_build_id_feedback_builds_id_fk" FOREIGN KEY ("build_id") REFERENCES "public"."feedback_builds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_build_items" ADD CONSTRAINT "feedback_build_items_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD CONSTRAINT "feedback_builds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_build_items_feedback_idx" ON "feedback_build_items" USING btree ("feedback_id");