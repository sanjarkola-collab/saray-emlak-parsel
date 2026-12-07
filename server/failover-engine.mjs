import { createHash } from "node:crypto";

const GLOBAL_DEADLINE_BUDGET_MS = 25000;
const CACHE_TTL_MS = 60000;
const MAX_CACHE_SIZE = 200;
const COOLDOWN_MS = 60000;

const cache = new Map();
const circuitState = new Map();

const PROVIDERS = [
  { id: "gemini", name: "Google Gemini", envKey: "GEMINI_API_KEY", model: "gemini-2.5-flash", timeoutMs: 6500 },
  { id: "groq", name: "Groq", envKey: "GROQ_API_KEY", model: "llama-3.3-70b-versatile", timeoutMs: 5000 },
  { id: "openrouter", name: "OpenRouter", envKey: "OPENROUTER_API_KEY", model: "google/gemini-2.0-flash-exp:free", timeoutMs: 5000 },
  { id: "cerebras", name: "Cerebras Cloud", envKey: "CEREBRAS_API_KEY", model: "llama3.1-8b", timeoutMs: 3500 },
  { id: "deepseek", name: "DeepSeek", envKey: "DEEPSEEK_API_KEY", model: "deepseek-chat", timeoutMs: 4500 },
  { id: "pollinations", name: "Pollinations AI (Keyless)", envKey: null, model: "openai", timeoutMs: 16000 }
];

const RATE_LIMIT_RE = /rate limit|too many requests|error 50\d|<!doctype/i;

function isValidCompletionText(text) {
  const clean = String(text || "").trim();
  if (clean.length < 20) return false;
  if (RATE_LIMIT_RE.test(clean)) return false;
  return true;
}

function sha256(str) {
  return createHash("sha256").update(String(str || "")).digest("hex").slice(0, 16);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getCircuit(id) {
  if (!circuitState.has(id)) {
    circuitState.set(id, { failures: 0, openUntil: 0, reason: null });
  }
  const st = circuitState.get(id);
  if (st.openUntil && Date.now() >= st.openUntil) {
    st.failures = 0;
    st.openUntil = 0;
    st.reason = null;
  }
  return st;
}

function recordFailure(id, reason) {
  const st = getCircuit(id);
  st.failures += 1;
  if (st.failures >= 2) {
    st.openUntil = Date.now() + COOLDOWN_MS;
    st.reason = reason;
  }
}

function recordSuccess(id) {
  circuitState.set(id, { failures: 0, openUntil: 0, reason: null });
}

function isConfigured(p) {
  return !p.envKey || Boolean(process.env[p.envKey]);
}

async function callOpenAiCompatible(p, endpoint, prompt, systemPrompt, maxTokens) {
  const signal = AbortSignal.timeout(p.timeoutMs);
  const headers = { "Content-Type": "application/json" };
  if (p.envKey && process.env[p.envKey]) {
    headers.Authorization = `Bearer ${process.env[p.envKey]}`;
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model: p.model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt }
      ],
      temperature: 0.4,
      max_tokens: maxTokens
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const rawBody = await res.text();
  if (RATE_LIMIT_RE.test(rawBody)) {
    throw new Error("Rate limit or error notice in response body");
  }

  let text = "";
  try {
    const data = JSON.parse(rawBody);
    text = String(data?.choices?.[0]?.message?.content || "").trim();
  } catch {
    text = rawBody.trim();
  }

  if (!isValidCompletionText(text)) {
    throw new Error("Invalid or rate-limited completion");
  }
  return text;
}

async function callProvider(p, prompt, systemPrompt, maxTokens = 420) {
  if (p.id === "gemini") {
    const signal = AbortSignal.timeout(p.timeoutMs);
    const key = process.env.GEMINI_API_KEY;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${p.model}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `${systemPrompt}\n\nSoru: ${prompt}` }] }],
        generationConfig: { maxOutputTokens: maxTokens }
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
    if (!text) throw new Error("Empty Gemini response");
    return text;
  }

  const endpoints = {
    groq: "https://api.groq.com/openai/v1/chat/completions",
    openrouter: "https://openrouter.ai/api/v1/chat/completions",
    cerebras: "https://api.cerebras.ai/v1/chat/completions",
    deepseek: "https://api.deepseek.com/v1/chat/completions",
    pollinations: "https://text.pollinations.ai/openai"
  };

  if (p.id === "pollinations") {
    try {
      return await callOpenAiCompatible(p, endpoints.pollinations, prompt, systemPrompt, maxTokens);
    } catch (firstErr) {
      await sleep(1200);
      return await callOpenAiCompatible(p, endpoints.pollinations, prompt, systemPrompt, maxTokens);
    }
  }

  return await callOpenAiCompatible(p, endpoints[p.id], prompt, systemPrompt, maxTokens);
}

function localSarayFallback(prompt) {
  const q = (prompt || "").toLowerCase();
  if (q.includes("amasya") || q.includes("124")) {
    return "Saray Emlak AI (Yerel Yedek): Amasya Merkez Hacı İlyas 124/12 parsel 1.420 m² Konut İmarlı (A-4) arsadır. TAKS 0.35 / KAKS 1.40 ile 1.988 m² inşaat alanı sunar; bölge emsali 16.800 - 20.400 TL/m² (yaklaşık 26.270.000 TL).";
  }
  if (q.includes("taks") || q.includes("kaks") || q.includes("imar")) {
    return "Saray Emlak AI (Yerel Yedek): TAKS taban oturumunu, KAKS (Emsal) toplam inşaat alanını belirler. 3194 İmar Kanunu kapsamındaki kesin yapılaşma koşulları için İmar Durumu aracını ve ilgili belediye e-İmar kaydını kontrol edin.";
  }
  if (q.includes("drone") || q.includes("video")) {
    return "Saray Emlak AI (Yerel Yedek): Drone Stüdyo sayfasından parselinizi ve Mühür, Buz veya Şimşek temasını seçerek 9:16 dikey tanıtım videosu ve iletişim kartlı outro oluşturabilirsiniz.";
  }
  return "Saray Emlak AI (Yerel Yedek): Ada/parsel sorgulama, TAKS/KAKS hesabı, emsal fiyat analizi ve sanal drone videosu konularında yardımcı olmaya hazırım.";
}

export function getFailoverStatus() {
  return {
    status: "operational",
    cache_entries: cache.size,
    global_deadline_budget_ms: GLOBAL_DEADLINE_BUDGET_MS,
    active_failover_order: [...PROVIDERS.map((p) => p.id), "local-fallback"],
    connected_providers: PROVIDERS.map((p) => {
      const c = getCircuit(p.id);
      return {
        id: p.id,
        name: p.name,
        configured: isConfigured(p),
        circuit_open: Boolean(c.openUntil),
        circuit_reason: c.reason,
        timeout_limit_ms: p.timeoutMs
      };
    })
  };
}

export async function runFailoverCompletion({
  prompt,
  provider = "auto",
  systemPrompt,
  maxTokens = 420,
  bypassCache = false
}) {
  const cleanPrompt = String(prompt || "").trim();
  const safeMaxTokens = Math.max(64, Math.min(4096, Number(maxTokens) || 420));
  const sys = systemPrompt || "Sen Saray Emlak Gayrimenkul için çalışan Türkiye parsel, 3194 İmar Kanunu, TAKS/KAKS ve arsa değerleme uzmanısın. Kısa, net ve Türkçe yanıt ver.";
  const cacheKey = `${provider}::${safeMaxTokens}::${sha256(sys)}::${cleanPrompt.toLowerCase()}`;

  if (!bypassCache) {
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return { ...cached.value, cached: true };
    }
  }

  const startedAt = Date.now();
  const attempts = [];
  const candidates = provider && provider !== "auto"
    ? PROVIDERS.filter((p) => p.id === provider).concat(PROVIDERS.filter((p) => p.id !== provider))
    : PROVIDERS;

  for (const p of candidates) {
    if (Date.now() - startedAt > GLOBAL_DEADLINE_BUDGET_MS) break;
    if (!isConfigured(p)) {
      attempts.push({ provider: p.id, status: "skipped_unconfigured" });
      continue;
    }
    const circuit = getCircuit(p.id);
    if (circuit.openUntil) {
      attempts.push({ provider: p.id, status: "skipped_circuit_open" });
      continue;
    }

    try {
      const text = await callProvider(p, cleanPrompt, sys, safeMaxTokens);
      recordSuccess(p.id);
      const result = {
        text,
        provider: p.id,
        latencyMs: Date.now() - startedAt,
        cached: false,
        attempts: [...attempts, { provider: p.id, status: "ok" }]
      };
      if (!bypassCache) {
        if (cache.has(cacheKey)) {
          cache.delete(cacheKey);
        } else if (cache.size >= MAX_CACHE_SIZE) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(cacheKey, { ts: Date.now(), value: result });
      }
      return result;
    } catch (err) {
      recordFailure(p.id, err.message);
      attempts.push({ provider: p.id, status: "failed", reason: err.message });
    }
  }

  return {
    text: localSarayFallback(cleanPrompt),
    provider: "local-fallback",
    latencyMs: Date.now() - startedAt,
    cached: false,
    attempts
  };
}
