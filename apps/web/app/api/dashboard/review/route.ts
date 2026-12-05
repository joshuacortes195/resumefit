import { dashboardRoute } from "@/lib/dashboard-auth";
import { listReviews } from "@/lib/data/email";

// the job emails the intake could not place on its own, newest first, each with its best guess
export const GET = dashboardRoute("dashboard", async (_request, user) => ({ items: await listReviews(user.id) }));
