import { expect, test } from "@playwright/test";

const features = [
  ["/requirements", "requirements"],
  ["/task-breakdown", "task_breakdown"],
  ["/code-review", "code_review"],
  ["/business-improvement", "business_improvement"],
] as const;

for (const [path, feature] of features) {
  test(`${feature} generates and displays a demo result`, async ({ page }) => {
    await page.goto(path);
    await page.getByRole("button", { name: "サンプル入力" }).click();

    const responsePromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/ai/generate") &&
        response.request().method() === "POST",
    );
    await page.locator('button[type="submit"]').click();
    const response = await responsePromise;
    expect(response.ok()).toBe(true);
    const { data } = await response.json();
    expect(data).toMatchObject({ feature, mode: "demo" });
    expect(data.output_markdown.trim()).not.toBe("");
    const expectedHeading = feature === "requirements" ? "機能要件" : "入力概要";
    await expect(page.getByRole("heading", { name: expectedHeading, exact: true })).toBeVisible();
  });

  test(`${feature} validates input and handles a service failure`, async ({ page }) => {
    let submissions = 0;
    await page.route("**/api/ai/generate", async (route) => {
      submissions++;
      await route.fulfill({
        status: 503,
        headers: { "Access-Control-Allow-Origin": "*" },
        json: { message: "E2E service unavailable" },
      });
    });

    await page.goto(path);
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText(/ハイライトされた項目を修正/)).toBeVisible();
    expect(submissions).toBe(0);

    await page.getByRole("button", { name: "サンプル入力" }).click();
    const submit = page.locator('button[type="submit"]');
    await submit.click();
    await expect(page.getByText("E2E service unavailable")).toBeVisible();
    await expect(submit).toBeEnabled();
  });
}
