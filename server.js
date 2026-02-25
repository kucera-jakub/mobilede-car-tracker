const express = require("express");
const path = require("path");
const fs = require("fs");
const XLSX = require("xlsx");
const cheerio = require("cheerio");

const app = express();
const port = Number(process.env.PORT || 3020);
const host = String(process.env.HOST || "127.0.0.1");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const MODEL_FILES = {
  A45S: "a45s.xlsx",
  C63: "c63.xlsx"
};
const SHEET = "Listings";
const HEADERS = [
  "id",
  "url",
  "capturedAt",
  "modelBucket",
  "title",
  "priceEur",
  "mileageKm",
  "firstRegistration",
  "year",
  "powerKw",
  "powerHp",
  "fuel",
  "transmission",
  "sellerType",
  "location",
  "equipment",
  "rawTitle"
];

app.use(express.json());
app.use(express.static(PUBLIC_DIR));

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function isValidMobileUrl(url) {
  try {
    const parsed = new URL(String(url || ""));
    return parsed.hostname.toLowerCase() === "m.mobile.de" && parsed.pathname.includes("/fahrzeuge/details");
  } catch {
    return false;
  }
}

function extractListingId(url) {
  try {
    const parsed = new URL(url);
    return String(parsed.searchParams.get("id") || "").trim();
  } catch {
    return "";
  }
}

function normalizeText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanNumeric(raw) {
  const value = String(raw || "").replace(/[^\d.,-]/g, "").replace(/\./g, "").replace(",", ".");
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseYear(firstRegistration) {
  const value = String(firstRegistration || "");
  const match = value.match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
}

function parsePowerKw(text) {
  const match = String(text || "").match(/(\d+(?:[.,]\d+)?)\s*kW/i);
  return match ? cleanNumeric(match[1]) : null;
}

function parsePowerHp(text) {
  const match = String(text || "").match(/(\d+(?:[.,]\d+)?)\s*PS/i);
  return match ? cleanNumeric(match[1]) : null;
}

function parseMileage(text) {
  const match = String(text || "").match(/(\d[\d.\s]*)\s*km/i);
  return match ? cleanNumeric(match[1]) : null;
}

function parseFirstRegistration(text) {
  const match = String(text || "").match(/\b(\d{2}\/\d{4}|\d{4})\b/);
  return match ? match[1] : "";
}

function parsePrice(text) {
  const match = String(text || "").match(/(\d[\d.\s]*)\s*€/);
  return match ? cleanNumeric(match[1]) : null;
}

function toModelBucket(title) {
  const text = String(title || "").toUpperCase();
  const condensed = text.replace(/\s+/g, "");
  if (/(AMG)/.test(text) && (/A\s*45/.test(text) || condensed.includes("A45")) && /(?:\bS\b|A45S)/.test(text)) {
    return "A45S";
  }
  if (/(AMG)/.test(text) && (/C\s*63/.test(text) || condensed.includes("C63"))) {
    return "C63";
  }
  return "";
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractStructuredData($) {
  const scripts = $("script[type='application/ld+json']")
    .map((_, el) => $(el).contents().text())
    .get();
  const values = [];
  for (const scriptText of scripts) {
    const parsed = safeJsonParse(scriptText);
    if (!parsed) continue;
    if (Array.isArray(parsed)) values.push(...parsed);
    else values.push(parsed);
  }
  return values;
}

function firstNonEmpty(...items) {
  for (const item of items) {
    const normalized = normalizeText(item);
    if (normalized) return normalized;
  }
  return "";
}

function parseListingHtml(url, html) {
  const $ = cheerio.load(html);
  const text = $("body").text();
  const jsonData = extractStructuredData($);
  const vehicleData = jsonData.find((x) => x && (x["@type"] === "Vehicle" || x["@type"] === "Product")) || {};
  const offers = vehicleData.offers || {};

  const title = firstNonEmpty(
    $("meta[property='og:title']").attr("content"),
    vehicleData.name,
    $("h1").first().text(),
    $("title").text()
  );
  const rawTitle = title;
  const modelBucket = toModelBucket(title);

  const priceEur =
    cleanNumeric(offers.price) ||
    cleanNumeric($("meta[itemprop='price']").attr("content")) ||
    parsePrice(text);

  const mileageKm =
    cleanNumeric(vehicleData.mileageFromOdometer?.value) ||
    parseMileage(text);

  const powerKw =
    parsePowerKw(firstNonEmpty(vehicleData.vehicleEngine?.powerOutput, text));
  const powerHp =
    parsePowerHp(firstNonEmpty(vehicleData.vehicleEngine?.powerOutput, text));

  const firstRegistration = parseFirstRegistration(text);
  const year = parseYear(firstRegistration);

  const fuel = firstNonEmpty(vehicleData.fuelType, text.match(/(Benzin|Diesel|Hybrid|Elektro)/i)?.[0]);
  const transmission = firstNonEmpty(vehicleData.vehicleTransmission, text.match(/(Automatik|Schaltgetriebe|Manual)/i)?.[0]);

  const location = firstNonEmpty(
    vehicleData.offers?.availableAtOrFrom?.address?.addressLocality,
    vehicleData.offers?.seller?.address?.addressLocality
  );
  const sellerType = firstNonEmpty(text.match(/\b(Privatanbieter|Händler|Dealer|Private)\b/i)?.[0]);

  const featureCandidates = $("li")
    .map((_, el) => normalizeText($(el).text()))
    .get()
    .filter((line) => line.length >= 3 && line.length <= 64)
    .filter((line) => !/^mobile\.de|merken|teilen|kontakt/i.test(line));
  const equipment = [...new Set(featureCandidates)].slice(0, 60);

  return {
    id: extractListingId(url),
    url,
    capturedAt: new Date().toISOString(),
    modelBucket,
    title,
    priceEur,
    mileageKm,
    firstRegistration,
    year,
    powerKw,
    powerHp,
    fuel,
    transmission,
    sellerType,
    location,
    equipment,
    rawTitle
  };
}

function dataFileForModel(modelBucket) {
  ensureDataDir();
  const file = MODEL_FILES[modelBucket];
  if (!file) return null;
  return path.join(DATA_DIR, file);
}

function readModelRows(modelBucket) {
  const filePath = dataFileForModel(modelBucket);
  if (!filePath) return [];
  if (!fs.existsSync(filePath)) return [];
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[SHEET];
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json(ws, { defval: "" });
  return rows.map((row) => ({
    ...row,
    priceEur: Number(row.priceEur) || 0,
    mileageKm: Number(row.mileageKm) || 0,
    year: Number(row.year) || null,
    powerKw: Number(row.powerKw) || null,
    powerHp: Number(row.powerHp) || null,
    equipment: String(row.equipment || "")
      .split("|")
      .map((x) => normalizeText(x))
      .filter(Boolean)
  }));
}

function writeModelRows(modelBucket, rows) {
  const filePath = dataFileForModel(modelBucket);
  if (!filePath) return;
  const outputRows = rows.map((row) => ({
    id: row.id || "",
    url: row.url || "",
    capturedAt: row.capturedAt || "",
    modelBucket: row.modelBucket || "",
    title: row.title || "",
    priceEur: Number(row.priceEur) || 0,
    mileageKm: Number(row.mileageKm) || 0,
    firstRegistration: row.firstRegistration || "",
    year: Number(row.year) || "",
    powerKw: Number(row.powerKw) || "",
    powerHp: Number(row.powerHp) || "",
    fuel: row.fuel || "",
    transmission: row.transmission || "",
    sellerType: row.sellerType || "",
    location: row.location || "",
    equipment: Array.isArray(row.equipment) ? row.equipment.join(" | ") : String(row.equipment || ""),
    rawTitle: row.rawTitle || ""
  }));
  const ws = XLSX.utils.json_to_sheet(outputRows, { header: HEADERS });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, SHEET);
  XLSX.writeFile(wb, filePath);
}

function hasDuplicate(modelRows, listing) {
  return modelRows.some((row) => String(row.id || "") === String(listing.id || "")) ||
    modelRows.some((row) => String(row.url || "").trim().toLowerCase() === String(listing.url || "").trim().toLowerCase());
}

function toSet(values) {
  return new Set((Array.isArray(values) ? values : []).map((x) => normalizeText(String(x || "").toLowerCase())).filter(Boolean));
}

function jaccardScore(a, b) {
  const setA = toSet(a);
  const setB = toSet(b);
  if (!setA.size && !setB.size) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = new Set([...setA, ...setB]).size;
  return union ? intersection / union : 0;
}

function similarityScore(reference, candidate) {
  let score = 0;

  if (reference.fuel && candidate.fuel && reference.fuel.toLowerCase() === candidate.fuel.toLowerCase()) score += 0.1;
  if (
    reference.transmission &&
    candidate.transmission &&
    reference.transmission.toLowerCase() === candidate.transmission.toLowerCase()
  ) score += 0.1;

  const yearDiff = Math.abs((Number(reference.year) || 0) - (Number(candidate.year) || 0));
  if (yearDiff <= 1) score += 0.2;
  else if (yearDiff <= 2) score += 0.1;

  const mileageDiff = Math.abs((Number(reference.mileageKm) || 0) - (Number(candidate.mileageKm) || 0));
  score += Math.max(0, 0.2 - mileageDiff / 300000);

  const powerDiff = Math.abs((Number(reference.powerKw) || 0) - (Number(candidate.powerKw) || 0));
  score += Math.max(0, 0.2 - powerDiff / 120);

  score += 0.2 * jaccardScore(reference.equipment, candidate.equipment);

  return Math.max(0, Math.min(1, score));
}

function weightedFairPrice(reference, comparables) {
  const scored = comparables
    .map((row) => ({ row, score: similarityScore(reference, row) }))
    .filter((x) => x.score >= 0.35 && Number(x.row.priceEur) > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);

  if (!scored.length) {
    return {
      fairPrice: null,
      confidence: "low",
      comparableCount: 0,
      topComparables: []
    };
  }

  const weighted = scored.reduce(
    (acc, item) => {
      const weight = Math.max(0.01, item.score * item.score);
      acc.sum += item.row.priceEur * weight;
      acc.weight += weight;
      return acc;
    },
    { sum: 0, weight: 0 }
  );

  const fairPrice = weighted.weight ? weighted.sum / weighted.weight : null;
  const avgScore = scored.reduce((sum, x) => sum + x.score, 0) / scored.length;
  const confidence = scored.length >= 10 && avgScore > 0.55 ? "high" : scored.length >= 5 ? "medium" : "low";

  return {
    fairPrice,
    confidence,
    comparableCount: scored.length,
    topComparables: scored.slice(0, 5).map((x) => ({
      id: x.row.id,
      title: x.row.title,
      priceEur: x.row.priceEur,
      score: Number(x.score.toFixed(3))
    }))
  };
}

function classifyPricing(listing, fairPrice) {
  if (!Number.isFinite(fairPrice) || fairPrice <= 0 || !Number.isFinite(Number(listing.priceEur))) {
    return { status: "unknown", deltaEur: null, deltaPct: null };
  }
  const deltaEur = Number(listing.priceEur) - fairPrice;
  const deltaPct = fairPrice ? (deltaEur / fairPrice) * 100 : 0;
  let status = "fair";
  if (deltaPct >= 8) status = "overpriced";
  else if (deltaPct <= -8) status = "underpriced";
  return { status, deltaEur, deltaPct };
}

async function fetchListingPage(url) {
  const response = await fetch(url, {
    headers: {
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      "accept-language": "en-US,en;q=0.9,de;q=0.8"
    }
  });
  if (!response.ok) {
    if (response.status === 403) {
      throw new Error(
        "mobile.de blocked automated fetch (403). Use fallback: open the listing in your browser and paste page source HTML."
      );
    }
    throw new Error(`Source request failed (${response.status})`);
  }
  return response.text();
}

function normalizeListingForStorage(listing) {
  return {
    ...listing,
    priceEur: Number(listing.priceEur),
    mileageKm: Number(listing.mileageKm) || 0,
    year: Number(listing.year) || "",
    powerKw: Number(listing.powerKw) || "",
    powerHp: Number(listing.powerHp) || ""
  };
}

function analyzeAndPersistListing(listing) {
  if (!listing.id) {
    return { ok: false, status: 400, payload: { error: "Could not extract listing id from URL." } };
  }
  if (!listing.modelBucket || !MODEL_FILES[listing.modelBucket]) {
    return {
      ok: false,
      status: 400,
      payload: {
        error: "Unsupported car type. Only Mercedes A AMG 45 S and Mercedes C AMG 63 are accepted.",
        detectedTitle: listing.title || listing.rawTitle || ""
      }
    };
  }
  if (!Number.isFinite(Number(listing.priceEur)) || Number(listing.priceEur) <= 0) {
    return { ok: false, status: 400, payload: { error: "Could not parse price from listing page." } };
  }

  const existingRows = readModelRows(listing.modelBucket);
  if (hasDuplicate(existingRows, listing)) {
    return {
      ok: false,
      status: 409,
      payload: {
        error: "Listing already saved.",
        model: listing.modelBucket,
        id: listing.id
      }
    };
  }

  const benchmark = weightedFairPrice(listing, existingRows);
  const pricing = classifyPricing(listing, benchmark.fairPrice);
  const rowToSave = normalizeListingForStorage(listing);

  const updatedRows = [...existingRows, rowToSave];
  writeModelRows(listing.modelBucket, updatedRows);

  return {
    ok: true,
    status: 201,
    payload: {
      message: "Listing saved and analyzed.",
      listing: rowToSave,
      benchmark: {
        ...benchmark,
        fairPrice: benchmark.fairPrice ? Number(benchmark.fairPrice.toFixed(2)) : null
      },
      pricing: {
        status: pricing.status,
        deltaEur: Number.isFinite(pricing.deltaEur) ? Number(pricing.deltaEur.toFixed(2)) : null,
        deltaPct: Number.isFinite(pricing.deltaPct) ? Number(pricing.deltaPct.toFixed(2)) : null
      }
    }
  };
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "mobilede-car-tracker"
  });
});

app.get("/api/models", (_req, res) => {
  res.json({
    models: Object.keys(MODEL_FILES)
  });
});

app.get("/api/listings", (req, res) => {
  const model = String(req.query.model || "").trim().toUpperCase();
  if (!MODEL_FILES[model]) {
    return res.status(400).json({ error: "Invalid model. Use A45S or C63." });
  }
  const rows = readModelRows(model).sort((a, b) => String(b.capturedAt || "").localeCompare(String(a.capturedAt || "")));
  return res.json({ model, count: rows.length, rows });
});

app.post("/api/analyze-url", async (req, res) => {
  const url = String(req.body?.url || "").trim();
  if (!isValidMobileUrl(url)) {
    return res.status(400).json({ error: "Invalid mobile.de URL. Expect https://m.mobile.de/fahrzeuge/details.html?id=..." });
  }

  try {
    const html = await fetchListingPage(url);
    const listing = parseListingHtml(url, html);
    const result = analyzeAndPersistListing(listing);
    return res.status(result.status).json(result.payload);
  } catch (error) {
    return res.status(502).json({ error: error.message || "Failed to fetch/parse source page." });
  }
});

app.post("/api/analyze-source", (req, res) => {
  const url = String(req.body?.url || "").trim();
  const html = String(req.body?.html || "");

  if (!isValidMobileUrl(url)) {
    return res.status(400).json({ error: "Invalid mobile.de URL. Expect https://m.mobile.de/fahrzeuge/details.html?id=..." });
  }
  if (!html || html.length < 200) {
    return res.status(400).json({ error: "Source HTML is missing or too short." });
  }

  try {
    const listing = parseListingHtml(url, html);
    const result = analyzeAndPersistListing(listing);
    return res.status(result.status).json(result.payload);
  } catch (error) {
    return res.status(400).json({ error: error.message || "Failed to parse provided source HTML." });
  }
});

app.listen(port, host, () => {
  // eslint-disable-next-line no-console
  console.log(`mobile.de Car Tracker running on http://${host}:${port}`);
});
