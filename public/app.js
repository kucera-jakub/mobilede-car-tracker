const themeChoiceButtons = [...document.querySelectorAll(".theme-choice")];
const urlForm = document.getElementById("url-form");
const listingUrl = document.getElementById("listing-url");
const sourceHtml = document.getElementById("source-html");
const addSourceButton = document.getElementById("add-source-btn");
const modelSelect = document.getElementById("model-select");
const resultsBody = document.getElementById("results-body");
const resultsCount = document.getElementById("results-count");
const message = document.getElementById("message");
const detectedModel = document.getElementById("detected-model");
const detectedPrice = document.getElementById("detected-price");
const fairPrice = document.getElementById("fair-price");
const priceStatus = document.getElementById("price-status");

function applyTheme(theme) {
  const resolved = theme === "vampire" || theme === "halloween" ? theme : "purple";
  document.body.dataset.theme = resolved;
  localStorage.setItem("mobiledeTheme", resolved);
  themeChoiceButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.theme === resolved);
  });
}

function setupThemeChooser() {
  themeChoiceButtons.forEach((button) => {
    button.addEventListener("click", () => applyTheme(button.dataset.theme));
  });
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || `Request failed (${response.status})`);
  }
  return body;
}

function formatEur(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "-";
  return `${amount.toLocaleString()} EUR`;
}

function formatKm(value) {
  const km = Number(value);
  if (!Number.isFinite(km)) return "-";
  return `${km.toLocaleString()} km`;
}

function setMessage(text, type = "info") {
  message.textContent = text;
  message.classList.remove("status-live", "status-dropped");
  if (type === "success") message.classList.add("status-live");
  if (type === "error") message.classList.add("status-dropped");
}

function setAnalysis(result) {
  if (!result) {
    detectedModel.textContent = "-";
    detectedPrice.textContent = "-";
    fairPrice.textContent = "-";
    priceStatus.textContent = "-";
    priceStatus.className = "";
    return;
  }
  detectedModel.textContent = result.listing?.modelBucket || "-";
  detectedPrice.textContent = formatEur(result.listing?.priceEur);
  fairPrice.textContent = formatEur(result.benchmark?.fairPrice);
  const status = String(result.pricing?.status || "unknown");
  priceStatus.textContent = status;
  priceStatus.className = status === "overpriced" ? "status-dropped" : "status-live";
}

function renderRows(rows) {
  const data = Array.isArray(rows) ? rows : [];
  resultsCount.textContent = `${data.length} rows`;
  if (!data.length) {
    resultsBody.innerHTML = `<tr><td colspan="8">No records yet for selected model.</td></tr>`;
    return;
  }
  resultsBody.innerHTML = data
    .map((row) => {
      return `
        <tr>
          <td>${escapeHtml((row.capturedAt || "").slice(0, 10))}</td>
          <td><a href="${escapeHtml(row.url)}" target="_blank" rel="noreferrer">${escapeHtml(row.title || row.id || "")}</a></td>
          <td class="numeric">${formatEur(row.priceEur)}</td>
          <td class="numeric">${formatKm(row.mileageKm)}</td>
          <td class="numeric">${Number(row.powerKw) ? Number(row.powerKw) : "-"}</td>
          <td>${escapeHtml(row.firstRegistration || "-")}</td>
          <td>${escapeHtml(row.fuel || "-")}</td>
          <td>${escapeHtml(row.transmission || "-")}</td>
        </tr>
      `;
    })
    .join("");
}

async function loadRows() {
  try {
    const model = modelSelect.value;
    const out = await fetchJson(`/api/listings?model=${encodeURIComponent(model)}`);
    renderRows(out.rows);
  } catch (error) {
    setMessage(error.message, "error");
  }
}

function isMobileDeUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.hostname.toLowerCase() === "m.mobile.de" && parsed.pathname.includes("/fahrzeuge/details");
  } catch {
    return false;
  }
}

urlForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = String(listingUrl.value || "").trim();
  if (!isMobileDeUrl(url)) {
    setMessage("Please enter a valid mobile.de details link.", "error");
    return;
  }

  const submitButton = document.getElementById("add-url-btn");
  submitButton.disabled = true;
  submitButton.textContent = "Analyzing...";
  try {
    const result = await fetchJson("/api/analyze-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url })
    });
    setAnalysis(result);
    setMessage(`Saved ${result.listing?.id} (${result.listing?.modelBucket}).`, "success");
    listingUrl.value = "";
    if (result.listing?.modelBucket) {
      modelSelect.value = result.listing.modelBucket;
    }
    await loadRows();
  } catch (error) {
    setMessage(error.message, "error");
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Analyze & Save";
  }
});

modelSelect.addEventListener("change", () => {
  loadRows();
});

addSourceButton.addEventListener("click", async () => {
  const url = String(listingUrl.value || "").trim();
  const html = String(sourceHtml.value || "");
  if (!isMobileDeUrl(url)) {
    setMessage("Enter listing URL first, then paste page source.", "error");
    return;
  }
  if (html.length < 200) {
    setMessage("Pasted source is too short.", "error");
    return;
  }

  addSourceButton.disabled = true;
  addSourceButton.textContent = "Parsing...";
  try {
    const result = await fetchJson("/api/analyze-source", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, html })
    });
    setAnalysis(result);
    setMessage(`Saved ${result.listing?.id} (${result.listing?.modelBucket}) from pasted source.`, "success");
    sourceHtml.value = "";
    if (result.listing?.modelBucket) {
      modelSelect.value = result.listing.modelBucket;
    }
    await loadRows();
  } catch (error) {
    setMessage(error.message, "error");
  } finally {
    addSourceButton.disabled = false;
    addSourceButton.textContent = "Parse Pasted Source";
  }
});

setupThemeChooser();
applyTheme(localStorage.getItem("mobiledeTheme") || "vampire");
setAnalysis(null);
loadRows();
