CREATE TABLE "feedback_topics" (
	"feedback_id" uuid NOT NULL,
	"topic" text NOT NULL,
	CONSTRAINT "feedback_topics_feedback_id_topic_pk" PRIMARY KEY("feedback_id","topic")
);
--> statement-breakpoint
ALTER TABLE "feedback_topics" ADD CONSTRAINT "feedback_topics_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_topics_by_topic" ON "feedback_topics" USING btree ("topic");