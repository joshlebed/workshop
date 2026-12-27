CREATE TABLE "highscore_device_days" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"platform" text NOT NULL,
	"model_id" text DEFAULT '' NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "highscore_device_days_user_id_day_platform_model_id_pk" PRIMARY KEY("user_id","day","platform","model_id")
);
--> statement-breakpoint
ALTER TABLE "highscore_device_days" ADD CONSTRAINT "highscore_device_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "highscore_device_days_day_idx" ON "highscore_device_days" USING btree ("day");