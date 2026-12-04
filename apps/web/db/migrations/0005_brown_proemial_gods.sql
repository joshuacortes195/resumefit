-- the dashboard key and the tracker stage history. both are locked to the app's own connection like every other table
CREATE TABLE "dashboard_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboard_tokens_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "dashboard_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "job_stage_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"from_status" "job_status" NOT NULL,
	"to_status" "job_status" NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dashboard_tokens" ADD CONSTRAINT "dashboard_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_stage_changes" ADD CONSTRAINT "job_stage_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_stage_changes" ADD CONSTRAINT "job_stage_changes_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_stage_changes_user_time_idx" ON "job_stage_changes" USING btree ("user_id","changed_at");--> statement-breakpoint
ALTER TABLE "dashboard_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "job_stage_changes" ENABLE ROW LEVEL SECURITY;
