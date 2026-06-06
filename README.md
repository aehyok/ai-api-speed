# TokenPulse · AI API 出 Token 速度测试工具

一个**纯前端、零依赖**的网页小工具，用于测试 AI 接口的「每秒出多少个 token」(tokens / second)。

## 功能

- **核心指标**
  - 出 Token 速度（平均 tok/s）+ 峰值速度
  - 首字延迟 TTFT（time to first token，毫秒）
  - 总 Token 数（优先用接口返回的 `usage` 精确值，否则按字符估算）
  - 总耗时
- **实时速度曲线**：Canvas 绘制瞬时 tok/s 折线图
- **流式输出**：边出边显示模型回复，带打字光标
- **配置本地持久化**：地址 / Key / 模型 / 提示词自动记忆（仅存浏览器 localStorage）
- 高端深色 UI + 极光背景，响应式布局

## 兼容接口

任何 **OpenAI 兼容** 的 `/chat/completions` 流式接口：
OpenAI、DeepSeek、Moonshot(Kimi)、通义千问、智谱、本地 vLLM / Ollama / LM Studio 等。

## 使用

直接用浏览器打开 `index.html` 即可，或用本地服务器（推荐，避免个别浏览器限制）：

```bash
# Python
python -m http.server 8080
# 或 Node
npx serve .
```

然后访问 http://localhost:8080 ，填入 API 地址、Key、模型，点「开始测速」。

## 说明

- 所有请求都在**浏览器本地**直接发往你填写的 API，Key 不经过任何第三方服务器。
- 若目标接口有 **CORS 限制**（多数官方接口允许浏览器跨域，部分自建服务需配置），请在服务端放开跨域，或通过本地反向代理访问。
- token 数：勾选「按字符估算」时，在接口未返回 `usage` 的情况下用中英混合启发式估算（中文≈1 token/字，其他≈1 token/4 字符）；取消勾选则只采用接口返回的精确 `usage`。
