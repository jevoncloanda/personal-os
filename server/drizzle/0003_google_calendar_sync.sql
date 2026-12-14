CREATE TABLE "google_calendar_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"google_subject" text NOT NULL,
	"calendar_id" text DEFAULT 'primary' NOT NULL,
	"access_token" text NOT NULL,
	"refresh_token" text NOT NULL,
	"token_expires_at" timestamp (3) with time zone NOT NULL,
	"sync_token" text,
	"last_synced_at" timestamp (3) with time zone,
	"sync_status" text DEFAULT 'idle' NOT NULL,
	"last_error" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_calendar_connections_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "google_calendar_sync_status" CHECK ("google_calendar_connections"."sync_status" IN ('idle', 'syncing', 'error'))
);
--> statement-breakpoint
ALTER TABLE "sync_records" ADD COLUMN "updated_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "sync_records" ADD COLUMN "deleted_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "sync_records" ADD COLUMN "google_event_id" text;--> statement-breakpoint
ALTER TABLE "sync_records" ADD COLUMN "google_etag" text;--> statement-breakpoint
ALTER TABLE "sync_records" ADD COLUMN "google_updated_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "sync_records" ADD COLUMN "google_insert_id" uuid;--> statement-breakpoint
ALTER TABLE "sync_records" ADD COLUMN "google_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "google_calendar_connections" ADD CONSTRAINT "google_calendar_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sync_records_owner_google_event_idx" ON "sync_records" USING btree ("user_id","google_event_id");--> statement-breakpoint
CREATE INDEX "sync_records_google_pending_idx" ON "sync_records" USING btree ("user_id") WHERE "sync_records"."google_pending";