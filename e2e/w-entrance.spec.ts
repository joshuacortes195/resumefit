import { expect, test } from "./fixtures";

// what html says about the opening right now
const state = () => document.documentElement.dataset.entrance;

test("someone signed in gets the opening on the dashboard once, and a tap ends it without pressing anything", async ({ page }) => {
  // the front door sends them straight to the dashboard
  await page.goto("/", { waitUntil: "commit" });
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator(".way-in")).toBeVisible();
  // goes away by itself
  await expect(page.locator(".way-in")).toBeHidden();
  expect(await page.evaluate(state)).toBe("done");

  // a refresh doesn't play it again
  await page.reload({ waitUntil: "commit" });
  await expect(page.locator("main")).toBeVisible();
  expect(await page.evaluate(state)).toBe("done");

  // on a fresh session, a tap right where the new scan button is only ends it
  await page.evaluate(() => sessionStorage.clear());
  await page.reload({ waitUntil: "commit" });
  await expect(page.locator(".way-in")).toBeVisible();
  await page.mouse.click(80, 90);
  await expect(page.locator(".way-in")).toBeHidden();
  await page.waitForTimeout(400);
  expect(new URL(page.url()).pathname).toBe("/dashboard");
});
