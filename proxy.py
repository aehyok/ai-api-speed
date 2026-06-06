#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
TokenPulse 本地 CORS 代理
-------------------------------------------------
浏览器直连第三方 AI 接口常被 CORS 拦截（请求显示「临时标题」、传输 0 字节）。
本代理在本地转发请求并补上跨域响应头，支持 SSE 流式透传。

用法：
    python proxy.py            # 默认监听 8788
    python proxy.py 9000       # 自定义端口

在网页工具里把【API 地址】填成：
    http://localhost:8788/https://api.stepfun.ai/v1
即：  http://localhost:<代理端口>/<真实接口完整地址>
工具会自动拼成 .../chat/completions，代理再转发到真实地址。
"""
import sys
import urllib.request
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# 允许透传给上游的请求头（其余浏览器头不转发）
FORWARD_HEADERS = {"authorization", "content-type", "accept", "x-api-key"}
CHUNK = 65536


class ProxyHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self._forward("GET")

    def do_POST(self):
        self._forward("POST")

    def _target_url(self):
        # self.path 形如 /https://api.xxx.ai/v1/chat/completions
        raw = self.path.lstrip("/")
        # 修复被规范化掉的双斜杠：https:/ -> https://
        for scheme in ("https:/", "http:/"):
            if raw.startswith(scheme) and not raw.startswith(scheme + "/"):
                raw = scheme + "/" + raw[len(scheme):]
        if not (raw.startswith("http://") or raw.startswith("https://")):
            return None
        return raw

    def _forward(self, method):
        target = self._target_url()
        if not target:
            self._send_text(400, "代理路径无效，应为 /<完整目标URL>")
            return

        length = int(self.headers.get("Content-Length", 0) or 0)
        body = self.rfile.read(length) if length else None

        req = urllib.request.Request(target, data=body, method=method)
        for k, v in self.headers.items():
            if k.lower() in FORWARD_HEADERS:
                req.add_header(k, v)

        try:
            upstream = urllib.request.urlopen(req, timeout=600)
        except urllib.error.HTTPError as e:  # 上游返回 4xx/5xx，原样透传
            self.send_response(e.code)
            self._cors()
            ctype = e.headers.get("Content-Type", "application/json")
            self.send_header("Content-Type", ctype)
            data = e.read()
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        except Exception as e:  # 连接失败等
            self._send_text(502, f"代理转发失败: {e}")
            return

        # 流式透传（chunked），保留上游 Content-Type（text/event-stream 等）
        self.send_response(upstream.status)
        self._cors()
        ctype = upstream.headers.get("Content-Type", "application/octet-stream")
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        try:
            while True:
                # read1: 有数据就立即返回，不攒满 CHUNK，保证 SSE 实时透传
                chunk = upstream.read1(CHUNK)
                if not chunk:
                    break
                self.wfile.write(b"%X\r\n%s\r\n" % (len(chunk), chunk))
                self.wfile.flush()
            self.wfile.write(b"0\r\n\r\n")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass  # 客户端中途停止

    def _send_text(self, code, msg):
        data = msg.encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        sys.stderr.write("[proxy] " + (fmt % args) + "\n")


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8788
    server = ThreadingHTTPServer(("127.0.0.1", port), ProxyHandler)
    print(f"TokenPulse 代理已启动:  http://localhost:{port}")
    print(f"网页【API 地址】填:    http://localhost:{port}/<真实接口地址>")
    print(f"例如:                  http://localhost:{port}/https://api.stepfun.ai/v1")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n代理已停止")


if __name__ == "__main__":
    main()
