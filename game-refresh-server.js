const { getGameDay } = require("./scripts/game-day");
const { fetchPublishedBoard } = require("./scripts/refresh-clients");

const REFRESH_COOLDOWN_MS = 10 * 60 * 1000;

function registerGameRefresh(app, {
    fetchImpl = fetch,
    now = () => new Date(),
    token = process.env.GAME_REFRESH_GITHUB_TOKEN,
    currentGameDataUrl = process.env.CURRENT_GAME_DATA_URL ||
        "https://kkroekerMTB.github.io/mtb-jeopardy/data/latest-game.json"
} = {}) {
    let pending = null;
    let lastDispatch = null;

    async function requestRefresh() {
        const currentTime = now();
        const { selectionDate } = getGameDay(currentTime);
        const board = await fetchPublishedBoard(
            (url, options) => fetchImpl(url, { ...options, signal: AbortSignal.timeout(15000) }),
            currentGameDataUrl,
            selectionDate
        );
        if (board) {
            return { status: "ready", selectionDate };
        }
        if (lastDispatch && lastDispatch.selectionDate === selectionDate &&
            currentTime.getTime() - lastDispatch.time < REFRESH_COOLDOWN_MS) {
            return { status: "pending", selectionDate };
        }
        if (!token) {
            return { status: "unavailable", error: "Game refresh is not configured." };
        }

        const response = await fetchImpl(
            "https://api.github.com/repos/kkroekerMTB/mtb-jeopardy/actions/workflows/refresh-game.yml/dispatches",
            {
                method: "POST",
                headers: {
                    Accept: "application/vnd.github+json",
                    Authorization: `Bearer ${token}`,
                    "X-GitHub-Api-Version": "2026-03-10"
                },
                body: JSON.stringify({ ref: "main" }),
                signal: AbortSignal.timeout(15000)
            }
        );
        if (!response.ok) {
            throw new Error(`GitHub refresh dispatch failed with status ${response.status}.`);
        }
        lastDispatch = { selectionDate, time: currentTime.getTime() };
        return { status: "pending", selectionDate };
    }

    app.post("/api/refresh-game", async (req, res) => {
        res.set("Cache-Control", "no-store");
        try {
            // Share the check and dispatch so simultaneous requests cannot race.
            if (!pending) {
                pending = requestRefresh().finally(() => { pending = null; });
            }
            const result = await pending;
            return res.status(result.status === "ready" ? 200 :
                result.status === "pending" ? 202 : 503).json(result);
        } catch (error) {
            console.error("Game refresh failed:", error.message);
            return res.status(502).json({ error: "Could not request a game refresh. Please try again." });
        }
    });
}

module.exports = { registerGameRefresh };
