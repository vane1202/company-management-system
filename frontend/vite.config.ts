import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react(), {
    name: "keep-wechat-site-verification",
    apply: (_, env) => env.command === "build" && env.mode === "production",
    // Vite empties dist after buildStart. Only carry forward this site's existing challenge.
    buildStart() {
      const fileName = "d637a4afa41e1249c1b44460ba689cee.txt";
      const file = resolve(__dirname, "dist", fileName);
      if (!existsSync(file)) return;
      const source = readFileSync(file);
      if (!/^[a-f0-9]{40}$/.test(source.toString("utf8"))) {
        this.error("微信站长验证文件格式异常，请先检查原文件。");
      }
      this.emitFile({ type: "asset", fileName, source });
    }
  }],
  server: {
    host: "127.0.0.1",
    port: 15173,
    proxy: {
      "/api": "http://127.0.0.1:13080",
      "/health": "http://127.0.0.1:13080"
    }
  },
  preview: {
    host: "127.0.0.1",
    port: 15174
  }
});
