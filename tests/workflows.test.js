const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { needsGameRefresh } = require("../scripts/check-game-freshness");

const workflowsDirectory = path.resolve(__dirname, "..", ".github", "workflows");

test("scheduled recovery skips a current board across New York date and DST boundaries", async () => {
  for (const [instant, selectionDate] of [
    ["2026-12-02T04:59:00Z", "2026-12-01"],
    ["2026-12-02T05:00:00Z", "2026-12-02"],
    ["2026-03-08T10:47:00Z", "2026-03-08"],
    ["2026-11-01T11:47:00Z", "2026-11-01"]
  ]) {
    const required = await needsGameRefresh({
      currentGameDataUrl: "https://example.com/data/latest-game.json",
      now: new Date(instant),
      fetchImpl: async (url, options) => {
        assert.equal(new URL(url).searchParams.get("selection-date"), selectionDate);
        assert.equal(options.cache, "no-store");
        assert.ok(options.signal instanceof AbortSignal);
        return Response.json({ selectionDate, episodeUrl: "episode", categories: [{}], clues: [{}] });
      }
    });
    assert.equal(required, false);
  }
});

test("scheduled recovery requests deployment for missing, stale, or undated boards", async () => {
  for (const response of [
    new Response(null, { status: 404 }),
    Response.json({ selectionDate: "2026-12-01", episodeUrl: "episode", categories: [{}], clues: [{}] }),
    Response.json({ episodeUrl: "episode", categories: [{}], clues: [{}] })
  ]) {
    assert.equal(await needsGameRefresh({
      currentGameDataUrl: "https://example.com/data/latest-game.json",
      now: new Date("2026-12-02T11:47:00Z"),
      fetchImpl: async () => response
    }), true);
  }
});

test("freshness lookup failures fail the check instead of triggering a deployment", async () => {
  for (const fetchImpl of [
    async () => new Response(null, { status: 503 }),
    async () => new Response("invalid JSON"),
    async () => Response.json({ selectionDate: "2026-12-02" }),
    async () => { throw new Error("Network unavailable"); }
  ]) {
    await assert.rejects(needsGameRefresh({
      currentGameDataUrl: "https://example.com/data/latest-game.json",
      now: new Date("2026-12-02T11:47:00Z"),
      fetchImpl
    }));
  }
  await assert.rejects(needsGameRefresh({}), /CURRENT_GAME_DATA_URL is required/);
});

test("GitHub workflows use Node 24-compatible action releases", () => {
  const workflows = fs.readdirSync(workflowsDirectory)
    .filter((fileName) => /\.ya?ml$/.test(fileName))
    .map((fileName) => ({
      fileName,
      contents: fs.readFileSync(path.join(workflowsDirectory, fileName), "utf8")
    }));
  workflows.push({
    fileName: "main_app-mtb-jeopardy.yml",
    contents: fs.readFileSync(path.resolve(__dirname, "..", "main_app-mtb-jeopardy.yml"), "utf8")
  });

  const deprecatedActions = [
    /actions\/checkout@v[1-4]\b/,
    /actions\/setup-node@v[1-4]\b/,
    /actions\/(?:upload|download)-artifact@v[1-5]\b/,
    /actions\/upload-pages-artifact@v[1-4]\b/,
    /actions\/deploy-pages@v[1-4]\b/
  ];

  for (const workflow of workflows) {
    for (const deprecatedAction of deprecatedActions) {
      assert.doesNotMatch(
        workflow.contents,
        deprecatedAction,
        `${workflow.fileName} should not use ${deprecatedAction}`
      );
    }
  }
});
