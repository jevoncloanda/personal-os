CREATE TYPE "public"."sync_record_kind" AS ENUM('accounts', 'categories', 'entries', 'budgets', 'subscriptions', 'subscriptionPayments', 'events', 'reminders', 'reminderCompletions', 'libraryItems');--> statement-breakpoint
CREATE TABLE "accounts" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"name" text NOT NULL,
	"currency_code" char(3) NOT NULL,
	"opening_balance_minor" bigint NOT NULL,
	"archived" boolean NOT NULL,
	"type" varchar(10) NOT NULL,
	"notes" text NOT NULL,
	CONSTRAINT "accounts_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "accounts_budget_only_valid" CHECK (
    "accounts"."id" NOT LIKE 'poros:budget:%' OR (
      "accounts"."id" = 'poros:budget:' || "accounts"."currency_code" AND
      "accounts"."notes" = 'Poros budget-only bookkeeping' AND
      NOT "accounts"."archived" AND "accounts"."opening_balance_minor" = 0 AND "accounts"."type" = 'OTHER'
    )
  )
);
--> statement-breakpoint
CREATE TABLE "budgets" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"name" text NOT NULL,
	"currency_code" char(3) NOT NULL,
	"limit_minor" bigint NOT NULL,
	"start_epoch_day" integer NOT NULL,
	"end_exclusive_epoch_day" integer NOT NULL,
	"category_id" varchar(200),
	CONSTRAINT "budgets_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "budgets_valid_period" CHECK ("budgets"."limit_minor" > 0 AND "budgets"."start_epoch_day" < "budgets"."end_exclusive_epoch_day")
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"name" text NOT NULL,
	"kind" varchar(7),
	"archived" boolean NOT NULL,
	CONSTRAINT "categories_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "entries" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"kind" varchar(8) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"occurred_on_epoch_day" integer NOT NULL,
	"from_account_id" varchar(200),
	"to_account_id" varchar(200),
	"category_id" varchar(200),
	"note" text NOT NULL,
	"minute_of_day" integer NOT NULL,
	CONSTRAINT "entries_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "entries_valid_amount_time" CHECK ("entries"."amount_minor" > 0 AND "entries"."minute_of_day" BETWEEN 0 AND 1439),
	CONSTRAINT "entries_valid_accounts" CHECK (
    ("entries"."kind" = 'EXPENSE' AND "entries"."from_account_id" IS NOT NULL AND "entries"."to_account_id" IS NULL) OR
    ("entries"."kind" = 'INCOME' AND "entries"."from_account_id" IS NULL AND "entries"."to_account_id" IS NOT NULL) OR
    ("entries"."kind" = 'TRANSFER' AND "entries"."from_account_id" IS NOT NULL AND "entries"."to_account_id" IS NOT NULL
      AND "entries"."from_account_id" <> "entries"."to_account_id" AND "entries"."category_id" IS NULL)
  )
);
--> statement-breakpoint
CREATE TABLE "events" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"title" text NOT NULL,
	"starts_at_millis" bigint NOT NULL,
	"ends_at_millis" bigint NOT NULL,
	"zone_id" varchar(100) NOT NULL,
	"all_day" boolean NOT NULL,
	"location" text NOT NULL,
	"recurrence" jsonb NOT NULL,
	"notes" text NOT NULL,
	"series_revision" bigint NOT NULL,
	CONSTRAINT "events_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "events_valid_time" CHECK ("events"."starts_at_millis" < "events"."ends_at_millis" AND "events"."series_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "library_items" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"title" text NOT NULL,
	"kind" varchar(6) NOT NULL,
	"status" varchar(9) NOT NULL,
	"progress" integer NOT NULL,
	"total" integer,
	"updated_at_millis" bigint NOT NULL,
	"subtitle" text NOT NULL,
	"description" text NOT NULL,
	"release_year" integer,
	"rating" integer,
	"notes" text NOT NULL,
	"added_at_millis" bigint NOT NULL,
	"started_epoch_day" integer,
	"completed_epoch_day" integer,
	"favorite" boolean NOT NULL,
	"provider" varchar(11),
	"provider_id" varchar(200),
	"season" integer,
	"episode" integer,
	"total_seasons" integer,
	"platform" varchar(11) NOT NULL,
	"hours_played_minutes" integer,
	"completion_percent" integer,
	"author" text NOT NULL,
	"isbn" text NOT NULL,
	CONSTRAINT "library_items_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "library_owner_provider_unique" UNIQUE("user_id","kind","provider","provider_id"),
	CONSTRAINT "library_valid_progress" CHECK ("library_items"."progress" >= 0 AND ("library_items"."total" IS NULL OR
    ("library_items"."total" > 0 AND "library_items"."progress" <= "library_items"."total"))),
	CONSTRAINT "library_paired_provider" CHECK (("library_items"."provider" IS NULL) = ("library_items"."provider_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "reminder_completions" (
	"user_id" uuid NOT NULL,
	"id" varchar(1100) NOT NULL,
	"reminder_id" varchar(200) NOT NULL,
	"series_revision" bigint NOT NULL,
	"occurrence_epoch_day" integer NOT NULL,
	"completed_at_millis" bigint NOT NULL,
	CONSTRAINT "reminder_completions_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "reminder_completions_occurrence_unique" UNIQUE("user_id","reminder_id","series_revision","occurrence_epoch_day")
);
--> statement-breakpoint
CREATE TABLE "reminders" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"title" text NOT NULL,
	"due_at_millis" bigint,
	"completed_at_millis" bigint,
	"recurrence" jsonb NOT NULL,
	"notes" text NOT NULL,
	"zone_id" varchar(100) NOT NULL,
	"date_only" boolean NOT NULL,
	"series_revision" bigint NOT NULL,
	CONSTRAINT "reminders_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "reminders_valid_revision" CHECK ("reminders"."series_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "subscription_payments" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"subscription_id" varchar(200) NOT NULL,
	"due_epoch_day" integer NOT NULL,
	"entry_id" varchar(200) NOT NULL,
	CONSTRAINT "subscription_payments_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "payments_owner_due_unique" UNIQUE("user_id","subscription_id","due_epoch_day"),
	CONSTRAINT "payments_owner_entry_unique" UNIQUE("user_id","entry_id")
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"user_id" uuid NOT NULL,
	"id" varchar(200) NOT NULL,
	"name" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"next_due_epoch_day" integer NOT NULL,
	"active" boolean NOT NULL,
	"recurrence" jsonb NOT NULL,
	"description" text NOT NULL,
	"notes" text NOT NULL,
	"account_id" varchar(200),
	"category_id" varchar(200),
	CONSTRAINT "subscriptions_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "subscriptions_positive_amount" CHECK ("subscriptions"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "sync_changes" (
	"user_id" uuid NOT NULL,
	"cursor" bigint NOT NULL,
	"commit_cursor" bigint NOT NULL,
	"kind" "sync_record_kind" NOT NULL,
	"record_id" varchar(1100) NOT NULL,
	"revision" bigint NOT NULL,
	"data" jsonb,
	CONSTRAINT "sync_changes_user_id_cursor_pk" PRIMARY KEY("user_id","cursor"),
	CONSTRAINT "sync_changes_valid_order" CHECK ("sync_changes"."cursor" > 0 AND "sync_changes"."commit_cursor" >= "sync_changes"."cursor")
);
--> statement-breakpoint
CREATE TABLE "sync_receipts" (
	"user_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"fingerprint" char(64) NOT NULL,
	"outcome" jsonb NOT NULL,
	CONSTRAINT "sync_receipts_user_id_operation_id_pk" PRIMARY KEY("user_id","operation_id")
);
--> statement-breakpoint
CREATE TABLE "sync_records" (
	"user_id" uuid NOT NULL,
	"kind" "sync_record_kind" NOT NULL,
	"record_id" varchar(1100) NOT NULL,
	"revision" bigint NOT NULL,
	"deleted" boolean NOT NULL,
	CONSTRAINT "sync_records_user_id_kind_record_id_pk" PRIMARY KEY("user_id","kind","record_id"),
	CONSTRAINT "sync_records_positive_revision" CHECK ("sync_records"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"cursor" bigint DEFAULT 0 NOT NULL,
	"initialization_id" uuid,
	"initialization_complete" boolean DEFAULT false NOT NULL,
	CONSTRAINT "sync_state_valid_cursor" CHECK ("sync_state"."cursor" >= 0),
	CONSTRAINT "sync_state_valid_init" CHECK (NOT "sync_state"."initialization_complete" OR "sync_state"."initialization_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_user_id_category_id_categories_user_id_id_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_user_id_from_account_id_accounts_user_id_id_fk" FOREIGN KEY ("user_id","from_account_id") REFERENCES "public"."accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_user_id_to_account_id_accounts_user_id_id_fk" FOREIGN KEY ("user_id","to_account_id") REFERENCES "public"."accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_user_id_category_id_categories_user_id_id_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_completions" ADD CONSTRAINT "reminder_completions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_completions" ADD CONSTRAINT "reminder_completions_user_id_reminder_id_reminders_user_id_id_fk" FOREIGN KEY ("user_id","reminder_id") REFERENCES "public"."reminders"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_user_id_subscription_id_subscriptions_user_id_id_fk" FOREIGN KEY ("user_id","subscription_id") REFERENCES "public"."subscriptions"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_user_id_entry_id_entries_user_id_id_fk" FOREIGN KEY ("user_id","entry_id") REFERENCES "public"."entries"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_account_id_accounts_user_id_id_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "public"."accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_category_id_categories_user_id_id_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_changes" ADD CONSTRAINT "sync_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_changes" ADD CONSTRAINT "sync_changes_record_fk" FOREIGN KEY ("user_id","kind","record_id") REFERENCES "public"."sync_records"("user_id","kind","record_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_receipts" ADD CONSTRAINT "sync_receipts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_records" ADD CONSTRAINT "sync_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_state" ADD CONSTRAINT "sync_state_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budgets_owner_scope_start_idx" ON "budgets" USING btree ("user_id","currency_code","category_id","start_epoch_day");--> statement-breakpoint
CREATE INDEX "entries_owner_from_account_idx" ON "entries" USING btree ("user_id","from_account_id");--> statement-breakpoint
CREATE INDEX "entries_owner_to_account_idx" ON "entries" USING btree ("user_id","to_account_id");--> statement-breakpoint
CREATE INDEX "entries_owner_category_idx" ON "entries" USING btree ("user_id","category_id");--> statement-breakpoint
CREATE INDEX "subscriptions_owner_account_idx" ON "subscriptions" USING btree ("user_id","account_id");--> statement-breakpoint
CREATE INDEX "subscriptions_owner_category_idx" ON "subscriptions" USING btree ("user_id","category_id");