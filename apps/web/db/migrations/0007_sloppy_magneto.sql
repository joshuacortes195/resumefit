-- an end date on the dashboard and email keys. it can be empty, so keys made before this keep working and older code runs as before
ALTER TABLE "dashboard_tokens" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "email_tokens" ADD COLUMN "expires_at" timestamp with time zone;
