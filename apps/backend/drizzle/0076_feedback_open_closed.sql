ALTER TABLE "feedback" DROP CONSTRAINT "feedback_inbox_state";--> statement-breakpoint
-- Waiting conversations still need to be discoverable. Invalidate old selections.
UPDATE feedback SET inbox_state='open', inbox_revision=inbox_revision+1 WHERE inbox_state='player';
--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_inbox_state" CHECK ("feedback"."inbox_state" in ('open','closed'));