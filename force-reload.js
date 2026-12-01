window.jeopardyForceReload = {
  setup(apiUrl) {
    const button = document.getElementById("forceReload");
    const status = document.getElementById("forceReloadStatus");
    let ready = false;
    let busy = false;
    let publishedSelectionDate = null;
    let hasPublishedBoard = false;

    function updateAttention() {
      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"
      }).format(new Date());
      const needsRefresh = hasPublishedBoard &&
        (!publishedSelectionDate || publishedSelectionDate < today);
      button.classList.toggle("reload-needed", needsRefresh && !busy && !ready);
      button.title = ready ? "Load today's game and reset your board" :
        needsRefresh ? "Today's game has not been loaded. Check for a daily refresh." :
        "Check today's published game";
    }

    // Recheck the day for tabs left open overnight without making API requests.
    window.setInterval(updateAttention, 60000);
    window.addEventListener("focus", updateAttention);

    button.addEventListener("click", async () => {
      if (busy) return;
      if (ready) {
        window.location.reload();
        return;
      }
      busy = true;
      updateAttention();
      // Random selection temporarily owns native disabled states in the header.
      button.setAttribute("aria-disabled", "true");
      status.hidden = false;
      status.textContent = "Checking today's game…";
      try {
        const response = await fetch(apiUrl, {
          method: "POST",
          signal: AbortSignal.timeout(35000)
        });
        const result = await response.json();
        if (!response.ok || !["ready", "pending"].includes(result.status)) {
          throw new Error("Game refresh request failed.");
        }
        if (result.status === "ready") {
          showReady();
          return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(result.selectionDate)) {
          throw new Error("Game refresh returned an invalid selection date.");
        }
        status.textContent = "Refreshing today's game. This may take several minutes; you can keep playing.";
        // Poll the published artifact without repeatedly dispatching the workflow.
        const deadline = Date.now() + 10 * 60 * 1000;
        while (Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 10000));
          try {
            const url = new URL("data/latest-game.json", window.location.href);
            url.searchParams.set("refresh", String(Date.now()));
            const published = await fetch(url, {
              cache: "no-store", signal: AbortSignal.timeout(10000)
            });
            if (!published.ok) continue;
            const board = await published.json();
            if (board.selectionDate === result.selectionDate &&
                typeof board.episodeUrl === "string" &&
                board.categories?.length && board.clues?.length) {
              showReady();
              return;
            }
          } catch (error) {
            console.warn("Could not check refreshed game:", error);
          }
        }
        throw new Error("Game refresh timed out.");
      } catch (error) {
        console.error("Could not refresh game:", error);
        status.textContent = "Couldn't refresh today's game. Try again in a few minutes.";
      } finally {
        busy = false;
        button.removeAttribute("aria-disabled");
        updateAttention();
      }
    });

    function showReady() {
      ready = true;
      button.textContent = "Load today's game";
      status.textContent = "Today's game is ready. Loading it will reset your current board and score.";
      updateAttention();
    }

    return {
      setPublishedBoard(board) {
        hasPublishedBoard = true;
        publishedSelectionDate = typeof board.selectionDate === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(board.selectionDate) ? board.selectionDate : null;
        updateAttention();
      }
    };
  }
};
