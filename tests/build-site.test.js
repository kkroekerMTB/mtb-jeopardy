const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { buildSite } = require("../scripts/build-site");

test("Pages artifact contains every local media file referenced by index.html", async (t) => {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "mtb-jeopardy-site-"));
  const outputDirectory = path.join(temporaryRoot, "_site");
  t.after(() => fs.rm(temporaryRoot, { recursive: true, force: true }));

  await buildSite(outputDirectory);

  const html = await fs.readFile(path.join(outputDirectory, "index.html"), "utf8");
  const mediaPaths = Array.from(html.matchAll(/(?:src|href)="(media\/[^"]+)"/g), (match) => match[1]);

  assert.ok(mediaPaths.length > 0, "index.html should reference at least one local media file");
  for (const mediaPath of mediaPaths) {
    await assert.doesNotReject(
      fs.access(path.join(outputDirectory, mediaPath)),
      `${mediaPath} should be included in the Pages artifact`
    );
  }
});

test("Pages artifact configures and self-hosts browser telemetry", async (t) => {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "mtb-jeopardy-site-"));
  const outputDirectory = path.join(temporaryRoot, "_site");
  t.after(() => fs.rm(temporaryRoot, { recursive: true, force: true }));

  await buildSite(outputDirectory, {
    browserTelemetryConnectionString: "InstrumentationKey=test-key"
  });

  const html = await fs.readFile(path.join(outputDirectory, "index.html"), "utf8");
  const telemetryConfig = await fs.readFile(
    path.join(outputDirectory, "telemetry-config.js"),
    "utf8"
  );

  assert.match(html, /src="assets\/applicationinsights-web\.min\.js"/);
  assert.doesNotMatch(html, /node_modules/);
  assert.match(telemetryConfig, /InstrumentationKey=test-key/);
  await assert.doesNotReject(
    fs.access(path.join(outputDirectory, "assets", "applicationinsights-web.min.js"))
  );
  await assert.doesNotReject(fs.access(path.join(outputDirectory, "telemetry.js")));
  await assert.doesNotReject(fs.access(path.join(outputDirectory, "session-upload.js")));
  for (const asset of ["cheaterboard.js", "cheaterboard.css", "location-sharing.js", "random-question.js", "random-question.css", "force-reload.js"]) {
    assert.ok(html.includes(asset), `${asset} should be referenced by the deployed page`);
    await assert.doesNotReject(fs.access(path.join(outputDirectory, asset)));
  }
  await assert.doesNotReject(fs.access(path.join(
    outputDirectory,
    "data",
    "jeopardy-session-template.json"
  )));
  await assert.doesNotReject(fs.access(path.join(
    outputDirectory,
    "data",
    "jeopardy-session.schema.json"
  )));
});
