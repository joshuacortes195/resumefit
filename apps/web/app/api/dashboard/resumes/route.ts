import { dashboardRoute } from "@/lib/dashboard-auth";
import { listResumes } from "@/lib/data/resumes";

// the resumes a dashboard can pick from before it queues an auto apply run
export const GET = dashboardRoute("dashboard", async (_request, user) => {
  // the newest resumes first, with the date each one was last changed
  const resumes = await listResumes(user.id);
  return { resumes: resumes.map(({ id, name, isBase, updatedAt }) => ({ id, name, isBase, updatedAt: updatedAt.toISOString() })) };
});
