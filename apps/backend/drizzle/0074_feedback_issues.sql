CREATE TABLE "feedback_followups" (
	"release_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"handled_by" uuid,
	"skipped_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_followups_release_id_user_id_pk" PRIMARY KEY("release_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "feedback_issue_reports" (
	"issue_id" uuid NOT NULL,
	"feedback_id" uuid NOT NULL,
	"follow" boolean DEFAULT false NOT NULL,
	CONSTRAINT "feedback_issue_reports_issue_id_feedback_id_pk" PRIMARY KEY("issue_id","feedback_id")
);
--> statement-breakpoint
CREATE TABLE "feedback_issue_tasks" (
	"issue_id" uuid NOT NULL,
	"task_id" text NOT NULL,
	"intent" text NOT NULL,
	"stage" text DEFAULT 'working' NOT NULL,
	"prs" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_issue_tasks_issue_id_task_id_pk" PRIMARY KEY("issue_id","task_id"),
	CONSTRAINT "feedback_task_stage" CHECK ("feedback_issue_tasks"."stage" in ('working','attention','review','completed','failed'))
);
--> statement-breakpoint
CREATE TABLE "feedback_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"state" text DEFAULT 'investigating' NOT NULL,
	"urgent" boolean DEFAULT false NOT NULL,
	"owner_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_issues_state" CHECK ("feedback_issues"."state" in ('investigating','planned','released','declined'))
);
--> statement-breakpoint
CREATE TABLE "feedback_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"issue_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"proof" text NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "inbox_state" text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "waiting_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "review_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "inbox_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "issue_id" uuid;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD COLUMN "intent" text DEFAULT 'fix' NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_followups" ADD CONSTRAINT "feedback_followups_release_id_feedback_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."feedback_releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_followups" ADD CONSTRAINT "feedback_followups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_followups" ADD CONSTRAINT "feedback_followups_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_issue_reports" ADD CONSTRAINT "feedback_issue_reports_issue_id_feedback_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."feedback_issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_issue_reports" ADD CONSTRAINT "feedback_issue_reports_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_issue_tasks" ADD CONSTRAINT "feedback_issue_tasks_issue_id_feedback_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."feedback_issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_issues" ADD CONSTRAINT "feedback_issues_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_releases" ADD CONSTRAINT "feedback_releases_issue_id_feedback_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."feedback_issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_releases" ADD CONSTRAINT "feedback_releases_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_issue_reports_by_report" ON "feedback_issue_reports" USING btree ("feedback_id");--> statement-breakpoint
CREATE INDEX "feedback_issues_sort" ON "feedback_issues" USING btree ("updated_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_release_per_target" ON "feedback_releases" USING btree ("issue_id","platform") WHERE "feedback_releases"."active";--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_builds" ADD CONSTRAINT "feedback_builds_issue_id_feedback_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."feedback_issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_inbox_queue" ON "feedback" USING btree ("inbox_state","review_at","waiting_since","id");--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_inbox_state" CHECK ("feedback"."inbox_state" in ('open','player','team','closed'));
--> statement-breakpoint
-- Backfill without triggering notifications. Unanswered Planned reports go
-- into review even if a task was started. Never infer a release from a task.
UPDATE feedback f SET inbox_state = CASE
  WHEN EXISTS (SELECT 1 FROM player_messages WHERE feedback_id=f.id)
    THEN CASE WHEN (SELECT from_admin FROM player_messages WHERE feedback_id=f.id
                    ORDER BY created_at DESC, id DESC LIMIT 1) THEN 'player' ELSE 'open' END
  WHEN f.status IN ('done','wont_do') THEN 'closed'
  ELSE 'open' END,
  waiting_since = COALESCE((SELECT min(p.created_at) FROM player_messages p WHERE p.feedback_id=f.id AND NOT p.from_admin
       AND p.created_at > COALESCE((SELECT max(created_at) FROM player_messages WHERE feedback_id=f.id AND from_admin), f.created_at)), f.created_at);
--> statement-breakpoint
INSERT INTO feedback_issues (id, title, state, owner_id, created_at, updated_at)
 SELECT b.id, COALESCE(NULLIF(left(trim(regexp_replace(b.comment, '\s+', ' ', 'g')), 120), ''), 'Review existing task'),
 'planned', b.created_by, b.created_at, b.created_at FROM feedback_builds b
 WHERE EXISTS (SELECT 1 FROM feedback_build_items i WHERE i.build_id=b.id);
--> statement-breakpoint
UPDATE feedback_builds b SET issue_id=b.id FROM feedback_issues i WHERE i.id=b.id;
--> statement-breakpoint
INSERT INTO feedback_issue_reports (issue_id, feedback_id)
 SELECT build_id,feedback_id FROM feedback_build_items;
--> statement-breakpoint
INSERT INTO feedback_issue_tasks (issue_id,task_id,intent,stage,updated_at)
 SELECT issue_id, task_id, 'fix','review',created_at FROM feedback_builds
 WHERE issue_id IS NOT NULL AND task_id IS NOT NULL;
