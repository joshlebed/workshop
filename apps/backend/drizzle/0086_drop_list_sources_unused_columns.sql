DROP INDEX "list_sources_webhook_slug_idx";--> statement-breakpoint
ALTER TABLE "list_sources" DROP COLUMN "secrets";--> statement-breakpoint
ALTER TABLE "list_sources" DROP COLUMN "webhook_slug";--> statement-breakpoint
ALTER TABLE "list_sources" DROP COLUMN "sync_schedule";