const { appendFileSync } = require("node:fs");
const { getGameDay } = require("./game-day");
const { fetchPublishedBoard } = require("./refresh-clients");

async function needsGameRefresh({ currentGameDataUrl, now = new Date(), fetchImpl = fetch }) {
  if (!currentGameDataUrl) {
    throw new Error("CURRENT_GAME_DATA_URL is required.");
  }

  const { selectionDate } = getGameDay(now);
  const board = await fetchPublishedBoard(
    (url, options) => fetchImpl(url, { ...options, signal: AbortSignal.timeout(30000) }),
    currentGameDataUrl,
    selectionDate
  );
  return board === null;
}

if (require.main === module) {
  needsGameRefresh({ currentGameDataUrl: process.env.CURRENT_GAME_DATA_URL })
    .then((required) => {
      if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, `required=${required}\n`);
      }
      console.log(required
        ? "Today's published board is missing or stale; recovery is required."
        : "Today's board is already published; skipping recovery.");
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}

module.exports = { needsGameRefresh };
