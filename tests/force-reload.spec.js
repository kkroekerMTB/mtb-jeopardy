const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const appUrl = "http://127.0.0.1:4173/index.html";
const publishedBoard = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/latest-game.json"), "utf8"));

test("freshness hint uses New York's selection day, including fallback episodes and missing metadata", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-02T02:00:00Z") });
  let selectionDate = "2026-12-01";
  let apiRequests = 0;
  await page.route("**/api/refresh-game", route => {
    apiRequests += 1;
    return route.abort();
  });
  await page.route("**/data/latest-game.json", route => route.fulfill({ json: {
    ...publishedBoard, selectionDate, selectionMode: "fallback",
    episodeTitle: "Show #1 - Monday, September 10, 1984"
  } }));
  await page.goto(appUrl);
  const button = page.getByRole("button", { name: "Force reload", exact: true });
  await expect(page.locator(".tile")).not.toHaveCount(0);
  await expect(button).not.toHaveClass(/reload-needed/);

  selectionDate = "2026-11-30";
  await page.reload();
  await expect(button).toHaveClass(/reload-needed/);
  await expect(button).toHaveCSS("animation-name", "cheaterboard-pulse");
  await expect(button.locator("img")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(button).toHaveCSS("animation-name", "none");
  await expect(button).toHaveClass(/reload-needed/);

  selectionDate = undefined;
  await page.reload();
  await expect(button).toHaveClass(/reload-needed/);
  expect(apiRequests).toBe(0);
});

test("a tab left open across New York midnight starts pulsing without a dispatch", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-02T04:59:30Z") });
  await page.route("**/data/latest-game.json", route => route.fulfill({
    json: { ...publishedBoard, selectionDate: "2026-12-01" }
  }));
  await page.goto(appUrl);
  await expect(page.locator(".tile")).not.toHaveCount(0);
  const button = page.locator("#forceReload");
  await expect(button).not.toHaveClass(/reload-needed/);
  await page.clock.fastForward(60000);
  await expect(button).toHaveClass(/reload-needed/);
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("standup-jeopardy-location-invitation-seen", "yes");
    localStorage.setItem("standup-jeopardy-theme-music-enabled", "false");
  });
});

test("already published game offers an explicit reload and preserves the board until selected", async ({ page }) => {
  let dispatches = 0;
  await page.route("**/api/refresh-game", async route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers().authorization).toBeUndefined();
    dispatches += 1;
    await route.fulfill({ json: { status: "ready", selectionDate: "2026-12-01" } });
  });
  await page.goto(appUrl);
  await expect(page.locator(".tile")).not.toHaveCount(0);
  await page.evaluate(() => { window.reloadTestMarker = true; });
  await page.getByRole("button", { name: "Force reload", exact: true }).click();
  await expect(page.locator("#forceReloadStatus")).toContainText("reset your current board and score");
  expect(await page.evaluate(() => window.reloadTestMarker)).toBe(true);
  await page.getByRole("button", { name: "Load today's game", exact: true }).click();
  await expect(page.getByRole("button", { name: "Force reload", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.reloadTestMarker)).toBeUndefined();
  expect(dispatches).toBe(1);
});

test("pending refresh polls for the selection date without duplicate dispatch or automatic reload", async ({ page }) => {
  let dispatches = 0;
  let boardRequests = 0;
  await page.route("**/api/refresh-game", async route => {
    dispatches += 1;
    await route.fulfill({ status: 202, json: { status: "pending", selectionDate: "2026-12-01" } });
  });
  await page.route("**/data/latest-game.json?refresh=*", async route => {
    boardRequests += 1;
    await route.fulfill({ json: {
      selectionDate: boardRequests === 1 ? "2026-11-30" : "2026-12-01",
      episodeUrl: "https://www.j-archive.com/showgame.php?game_id=1",
      categories: [{}], clues: [{}]
    } });
  });
  await page.goto(appUrl);
  await page.clock.install();
  await page.getByRole("button", { name: "Force reload", exact: true }).click();
  await expect(page.locator("#forceReloadStatus")).toContainText("you can keep playing");
  await expect(page.locator("#forceReload")).not.toHaveClass(/reload-needed/);
  await page.getByRole("button", { name: "Force reload", exact: true }).click({ force: true });
  expect(dispatches).toBe(1);
  await page.clock.fastForward(10000);
  await expect.poll(() => boardRequests).toBe(1);
  await expect(page.locator("#forceReloadStatus")).toContainText("you can keep playing");
  await page.clock.fastForward(10000);
  await expect(page.getByRole("button", { name: "Load today's game", exact: true })).toBeVisible();
  await expect(page.locator("#forceReload")).not.toHaveClass(/reload-needed/);
  expect(dispatches).toBe(1);
});

test("failed request can be retried without clearing gameplay", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/refresh-game", async route => {
    requests += 1;
    await route.fulfill(requests === 1 ? { status: 503, json: { error: "Not configured" } } :
      { json: { status: "ready", selectionDate: "2026-12-01" } });
  });
  await page.goto(appUrl);
  await page.evaluate(() => { window.reloadTestMarker = true; });
  await page.getByRole("button", { name: "Force reload", exact: true }).click();
  await expect(page.locator("#forceReloadStatus")).toContainText("Couldn't refresh");
  await page.getByRole("button", { name: "Force reload", exact: true }).click();
  await expect(page.getByRole("button", { name: "Load today's game", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.reloadTestMarker)).toBe(true);
});

test("a deployment timeout restores the control without resetting the board", async ({ page }) => {
  await page.route("**/api/refresh-game", route => route.fulfill({
    status: 202, json: { status: "pending", selectionDate: "2026-12-01" }
  }));
  await page.route("**/data/latest-game.json?refresh=*", route => route.fulfill({ status: 503 }));
  await page.goto(appUrl);
  await page.evaluate(() => { window.reloadTestMarker = true; });
  await page.clock.install();
  await page.getByRole("button", { name: "Force reload", exact: true }).click();
  await expect(page.locator("#forceReloadStatus")).toContainText("you can keep playing");
  await page.clock.fastForward(10 * 60 * 1000);
  await expect(page.locator("#forceReloadStatus")).toContainText("Couldn't refresh");
  await expect(page.locator("#forceReload")).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#forceReload")).toHaveClass(/reload-needed/);
  expect(await page.evaluate(() => window.reloadTestMarker)).toBe(true);
});
