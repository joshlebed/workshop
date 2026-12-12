CREATE TABLE "feedback_tasks" (
	"feedback_id" uuid NOT NULL,
	"task_id" text NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_tasks_feedback_id_task_id_pk" PRIMARY KEY("feedback_id","task_id")
);
--> statement-breakpoint
ALTER TABLE "feedback_tasks" ADD CONSTRAINT "feedback_tasks_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_tasks_by_task" ON "feedback_tasks" USING btree ("task_id");
--> statement-breakpoint
INSERT INTO feedback_tasks (feedback_id,task_id,label,created_at)
 SELECT i.feedback_id, b.task_id, left(trim(regexp_replace(b.comment, '\s+', ' ', 'g')), 100), b.created_at
 FROM feedback_build_items i JOIN feedback_builds b ON b.id=i.build_id
 WHERE b.task_id IS NOT NULL ORDER BY b.created_at DESC ON CONFLICT DO NOTHING;
