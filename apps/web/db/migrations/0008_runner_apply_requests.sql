-- the cloud runner's key and the queue of auto apply runs. additive only: new tables, nothing existing changes
CREATE TABLE "apply_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"job_id" uuid,
	"apply_url" text NOT NULL,
	"resume_id" uuid,
	"title" text NOT NULL,
	"company" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"message" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "runner_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runner_tokens_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "runner_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "apply_requests" ADD CONSTRAINT "apply_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_requests" ADD CONSTRAINT "apply_requests_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_requests" ADD CONSTRAINT "apply_requests_resume_id_resumes_id_fk" FOREIGN KEY ("resume_id") REFERENCES "public"."resumes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runner_tokens" ADD CONSTRAINT "runner_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "apply_requests_user_created_idx" ON "apply_requests" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "apply_requests_status_created_idx" ON "apply_requests" USING btree ("status","created_at");--> statement-breakpoint
-- same lock as every other table: only the app's own connection reads these, never the public api
ALTER TABLE "runner_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "apply_requests" ENABLE ROW LEVEL SECURITY;
