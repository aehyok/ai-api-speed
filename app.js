(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const els = {
    baseUrl: $("baseUrl"), apiKey: $("apiKey"), model: $("model"),
    prompt: $("prompt"), maxTokens: $("maxTokens"), temperature: $("temperature"),
    useProxy: $("useProxy"), proxyUrl: $("proxyUrl"), proxyField: $("proxyField"),
    useProxyCount: $("useProxyCount"),
    runBtn: $("runBtn"), stopBtn: $("stopBtn"), clearBtn: $("clearBtn"),
    tps: $("tps"), tpsPeak: $("tpsPeak"), ttft: $("ttft"),
    tokens: $("tokens"), elapsed: $("elapsed"),
    output: $("output"), badge: $("connBadge"), chart: $("chart"),
  };

  // ---- 本地持久化（不含运行结果，仅配置；Key 也存本地）----
  const STORE_KEY = "tokenpulse.config";
  const PERSIST = ["baseUrl", "apiKey", "model", "prompt", "maxTokens", "temperature", "proxyUrl"];
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    PERSIST.forEach((k) => { if (saved[k] != null) els[k].value = saved[k]; });
    if (typeof saved.useProxy === "boolean") els.useProxy.checked = saved.useProxy;
  } catch (_) {}
  const saveConfig = () => {
    const o = { useProxy: els.useProxy.checked };
    PERSIST.forEach((k) => (o[k] = els[k].value));
    try { localStorage.setItem(STORE_KEY, JSON.stringify(o)); } catch (_) {}
  };

  // 代理开关：联动显隐代理地址输入
  const syncProxyUI = () => { els.proxyField.style.display = els.useProxy.checked ? "" : "none"; };
  els.useProxy.addEventListener("change", syncProxyUI);
  syncProxyUI();

  // ---- token 估算（中英混合）----
  function estimateTokens(text) {
    if (!text) return 0;
    const cjk = (text.match(/[㐀-鿿豈-﫿　-〿＀-￯]/g) || []).length;
    const rest = text.length - cjk;
    // CJK 约 1 token/字，其他约 1 token / 4 字符
    return Math.round(cjk + rest / 4);
  }

  // ---- 速度曲线 ----
  const chart = {
    canvas: els.chart, ctx: els.chart.getContext("2d"),
    data: [], max: 1,
    reset() { this.data = []; this.max = 1; this.draw(); },
    push(v) { this.data.push(v); if (v > this.max) this.max = v; if (this.data.length > 300) this.data.shift(); this.draw(); },
    draw() {
      const c = this.canvas, ctx = this.ctx;
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.height;
      if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 网格
      ctx.strokeStyle = "rgba(255,255,255,0.05)";
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const y = (h - 24) * (i / 4) + 4;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }

      const n = this.data.length;
      if (n < 2) { this._labels(w, h); return; }
      const maxV = this.max * 1.15 || 1;
      const padB = 20, top = 6;
      const xAt = (i) => (i / (n - 1)) * w;
      const yAt = (v) => h - padB - (v / maxV) * (h - padB - top);

      // 渐变填充
      const grad = ctx.createLinearGradient(0, top, 0, h - padB);
      grad.addColorStop(0, "rgba(109,124,255,0.35)");
      grad.addColorStop(1, "rgba(109,124,255,0)");
      ctx.beginPath();
      ctx.moveTo(0, h - padB);
      this.data.forEach((v, i) => ctx.lineTo(xAt(i), yAt(v)));
      ctx.lineTo(xAt(n - 1), h - padB);
      ctx.closePath();
      ctx.fillStyle = grad; ctx.fill();

      // 曲线
      ctx.beginPath();
      this.data.forEach((v, i) => { const x = xAt(i), y = yAt(v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = "#6d7cff"; ctx.lineWidth = 2.2;
      ctx.lineJoin = "round"; ctx.stroke();

      // 末端点
      const lx = xAt(n - 1), ly = yAt(this.data[n - 1]);
      ctx.beginPath(); ctx.arc(lx, ly, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#00d4c8"; ctx.fill();
      ctx.beginPath(); ctx.arc(lx, ly, 8, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(0,212,200,0.18)"; ctx.fill();

      this._labels(w, h, maxV);
    },
    _labels(w, h, maxV) {
      const ctx = this.ctx;
      ctx.fillStyle = "rgba(139,147,167,0.7)"; ctx.font = "11px system-ui";
      if (maxV) { ctx.textAlign = "left"; ctx.fillText(maxV.toFixed(0), 4, 14); }
    },
  };
  chart.draw();
  window.addEventListener("resize", () => chart.draw());

  // ---- 状态 ----
  let controller = null;
  let running = false;

  function setBadge(text, cls) {
    els.badge.textContent = text;
    els.badge.className = "badge" + (cls ? " " + cls : "");
  }
  function setRunning(on) {
    running = on;
    els.runBtn.disabled = on;
    els.stopBtn.disabled = !on;
  }

  els.clearBtn.addEventListener("click", () => { els.output.textContent = ""; });
  els.stopBtn.addEventListener("click", () => { if (controller) controller.abort(); });

  els.runBtn.addEventListener("click", run);

  async function run() {
    const baseUrl = els.baseUrl.value.trim().replace(/\/+$/, "");
    const apiKey = els.apiKey.value.trim();
    const model = els.model.value.trim();
    const prompt = els.prompt.value;
    const maxTokens = parseInt(els.maxTokens.value, 10) || 512;
    const temperature = parseFloat(els.temperature.value) || 0;

    if (!baseUrl) return alert("请填写 API 地址");
    if (!model) return alert("请填写模型名称");
    saveConfig();

    // 重置 UI
    els.output.textContent = "";
    chart.reset();
    setText(els.tps, "0.0"); setText(els.tpsPeak, "峰值 0.0 tok/s");
    setText(els.ttft, "—"); setText(els.tokens, "0"); setText(els.elapsed, "0.0");

    setRunning(true);
    setBadge("请求中…", "running");

    controller = new AbortController();
    let url = baseUrl + "/chat/completions";
    if (els.useProxy.checked) {
      const proxy = els.proxyUrl.value.trim().replace(/\/+$/, "");
      if (proxy) url = proxy + "/" + url; // http://localhost:8788/https://api.xxx/v1/chat/completions
    }
    const body = {
      model, temperature, max_tokens: maxTokens, stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: "user", content: prompt }],
    };

    const cursor = document.createElement("span");
    cursor.className = "cursor";
    els.output.appendChild(cursor);

    const allowEstimate = els.useProxyCount.checked;
    let fullText = "";
    let usageTokens = null;
    let startTime = 0, firstTokenTime = 0, lastTokenTime = 0;
    let estTokens = 0;
    const countOf = () => (usageTokens != null ? usageTokens : (allowEstimate ? estTokens : 0));

    // 实时瞬时速度采样
    let lastSampleTime = 0, lastSampleTokens = 0;
    const sampleInterval = 250; // ms

    function refreshMetrics(now) {
      const tokensNow = countOf();
      setText(els.tokens, String(tokensNow));
      if (firstTokenTime) {
        const elapsedS = (now - firstTokenTime) / 1000;
        setText(els.elapsed, ((now - startTime) / 1000).toFixed(1));
        const avg = elapsedS > 0 ? tokensNow / elapsedS : 0;
        setText(els.tps, avg.toFixed(1));
      }
    }

    try {
      startTime = performance.now();
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: "Bearer " + apiKey } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status} ${res.statusText}\n${errText.slice(0, 400)}`);
      }
      if (!res.body) throw new Error("响应无数据流（该接口可能不支持流式）");

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop();

        for (let line of lines) {
          line = line.trim();
          if (!line || !line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;

          let json;
          try { json = JSON.parse(payload); } catch (_) { continue; }

          // usage（精确 token 数，通常在最后一帧）
          if (json.usage && json.usage.completion_tokens != null) {
            usageTokens = json.usage.completion_tokens;
          }

          const delta = json.choices && json.choices[0] && json.choices[0].delta;
          const piece = delta && (delta.content || delta.reasoning_content || "");
          if (piece) {
            const now = performance.now();
            if (!firstTokenTime) {
              firstTokenTime = now;
              setText(els.ttft, Math.round(now - startTime).toString());
              lastSampleTime = now; lastSampleTokens = 0;
            }
            fullText += piece;
            lastTokenTime = now;
            estTokens = estimateTokens(fullText);
            cursor.before(document.createTextNode(piece));
            scrollOut();

            // 瞬时速度采样
            if (now - lastSampleTime >= sampleInterval) {
              const tk = countOf();
              const dt = (now - lastSampleTime) / 1000;
              const inst = dt > 0 ? (tk - lastSampleTokens) / dt : 0;
              chart.push(Math.max(0, inst));
              lastSampleTime = now; lastSampleTokens = tk;
              setText(els.tpsPeak, "峰值 " + chart.max.toFixed(1) + " tok/s");
              refreshMetrics(now);
            }
          }
        }
      }

      // 收尾
      const endTime = performance.now();
      const finalTokens = countOf();
      refreshMetrics(endTime);
      const span = firstTokenTime ? (endTime - firstTokenTime) / 1000 : 0;
      const finalAvg = span > 0 ? finalTokens / span : 0;
      setText(els.tps, finalAvg.toFixed(1));
      if (chart.data.length) chart.push(finalAvg);
      setText(els.tpsPeak, "峰值 " + chart.max.toFixed(1) + " tok/s");

      cursor.remove();
      const tag = usageTokens != null ? "精确" : "估算";
      setBadge(`完成 · ${finalTokens} tok (${tag})`, "done");
    } catch (err) {
      cursor.remove();
      if (err.name === "AbortError") {
        setBadge("已停止", "");
      } else {
        setBadge("请求失败", "error");
        const div = document.createElement("div");
        div.style.color = "var(--danger)";
        div.style.marginTop = "10px";
        div.style.fontSize = "12.5px";
        div.textContent = "⚠ " + err.message;
        els.output.appendChild(div);
        scrollOut();
      }
    } finally {
      setRunning(false);
      controller = null;
    }
  }

  function setText(el, txt) { el.textContent = txt; }
  function scrollOut() { els.output.scrollTop = els.output.scrollHeight; }
})();
