// popup.js — v2
(function () {
  const tokenInput   = document.getElementById("tokenInput");
  const stallSlider  = document.getElementById("stallSlider");
  const stallVal     = document.getElementById("stallVal");
  const backendUrl   = document.getElementById("backendUrl");
  const apiKey       = document.getElementById("apiKey");
  const repoList     = document.getElementById("repoList");
  const repoInput    = document.getElementById("repoInput");
  const addRepoBtn   = document.getElementById("addRepoBtn");
  const saveBtn      = document.getElementById("saveBtn");
  const saveMsg      = document.getElementById("saveMsg");
  const dot          = document.getElementById("dot");
  const statusText   = document.getElementById("statusText");
  const dashLink     = document.getElementById("dashboardLink");

  let repos = [];

  chrome.runtime.sendMessage({ type: "GET_SETTINGS" }, data => {
    tokenInput.value  = data.token || "";
    stallSlider.value = data.stallHours || 24;
    stallVal.textContent = `${data.stallHours || 24}h`;
    backendUrl.value  = data.backendUrl || "";
    apiKey.value      = data.apiKey || "";
    repos = data.enabledRepos || [];
    renderRepos();
    updateStatus();
  });

  stallSlider.addEventListener("input", () => {
    stallVal.textContent = `${stallSlider.value}h`;
  });

  function renderRepos() {
    if (!repos.length) {
      repoList.innerHTML = `<span class="repo-empty">All repositories</span>`;
    } else {
      repoList.innerHTML = repos.map((r, i) => `
        <div class="repo-chip">
          <span>${r}</span>
          <button data-idx="${i}" aria-label="Remove">×</button>
        </div>`).join("");
      repoList.querySelectorAll("[data-idx]").forEach(btn => {
        btn.addEventListener("click", () => {
          repos.splice(parseInt(btn.dataset.idx), 1);
          renderRepos(); updateStatus();
        });
      });
    }
    updateStatus();
  }

  function addRepo() {
    const v = repoInput.value.trim();
    if (!v) return;
    if (!/^[^/]+\/[^/]+$/.test(v)) {
      repoInput.style.borderColor = "#f87171";
      setTimeout(() => repoInput.style.borderColor = "", 1000);
      return;
    }
    if (!repos.includes(v)) { repos.push(v); renderRepos(); }
    repoInput.value = "";
  }

  addRepoBtn.addEventListener("click", addRepo);
  repoInput.addEventListener("keydown", e => { if (e.key === "Enter") addRepo(); });

  function updateStatus() {
    const hasBackend = backendUrl.value.trim() && apiKey.value.trim();
    const hasToken   = tokenInput.value.trim();
    dot.className    = "dot" + (hasToken ? "" : " off");
    if (hasBackend) {
      const url = backendUrl.value.trim().replace(/https?:\/\//, "").replace(/\/$/, "");
      statusText.textContent = url.length > 28 ? url.slice(0, 28) + "…" : url;
      dashLink.href = backendUrl.value.trim().replace(/\/$/, "") + "/dashboard";
    } else {
      statusText.textContent = "not configured";
      dashLink.href = "#";
    }
  }

  [tokenInput, backendUrl, apiKey].forEach(el =>
    el.addEventListener("input", updateStatus)
  );

  saveBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({
      type: "SAVE_SETTINGS",
      payload: {
        token:        tokenInput.value.trim(),
        stallHours:   parseInt(stallSlider.value, 10),
        backendUrl:   backendUrl.value.trim(),
        apiKey:       apiKey.value.trim(),
        enabledRepos: repos,
      },
    }, () => {
      saveMsg.classList.remove("hidden");
      setTimeout(() => saveMsg.classList.add("hidden"), 2000);
      updateStatus();
    });
  });
})();
