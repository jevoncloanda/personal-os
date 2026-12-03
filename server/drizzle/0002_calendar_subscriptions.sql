CREATE TABLE "calendar_subscriptions" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"include_events" boolean DEFAULT true NOT NULL,
	"include_reminders" boolean DEFAULT true NOT NULL,
	"include_renewals" boolean DEFAULT false NOT NULL,
	"token_digest" char(64),
	"encrypted_token" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_subscriptions_token_digest_unique" UNIQUE("token_digest"),
	CONSTRAINT "calendar_token_pair" CHECK (("calendar_subscriptions"."token_digest" IS NULL) = ("calendar_subscriptions"."encrypted_token" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "calendar_subscriptions" ADD CONSTRAINT "calendar_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;