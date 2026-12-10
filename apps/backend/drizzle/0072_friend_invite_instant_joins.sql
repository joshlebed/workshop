CREATE TABLE "friend_invite_joins" (
	"token" text NOT NULL,
	"inviter_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"friendship_created" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"client" text,
	"platform" text,
	"app_version" text,
	CONSTRAINT "friend_invite_joins_token_user_id_pk" PRIMARY KEY("token","user_id")
);
--> statement-breakpoint
ALTER TABLE "friend_requests" ADD COLUMN "invite_issued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "friend_invite_joins" ADD CONSTRAINT "friend_invite_joins_inviter_id_users_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friend_invite_joins" ADD CONSTRAINT "friend_invite_joins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "friend_invite_joins_inviter_user_idx" ON "friend_invite_joins" USING btree ("inviter_id","user_id");