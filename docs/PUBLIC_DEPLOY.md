# 公网永久部署说明（任何人输入网址即可 24 小时观看数据）

本项目已升级为**单端口统一公网架构**（FastAPI `8090` 同时提供所有公开 HTML/CSS/JS 前端页面与 11 类数据 API，同源访问无需额外端口，且自动开启公网只读保护、严禁泄露服务端配置与私钥）。

---

## 方式一：本机一键生成免费公网 HTTPS 网址（零账号、30 秒生效）

直接双击项目根目录：
- **`公开网站生成公网网址.bat`**

它会自动完成 4 件事：
1. 启动统一 `8090` 网站与数据中枢（不受 Steam 占用 8080 影响）。
2. 预热采集真实 A 股行情（含北证50）、财经新闻、官方政策、国际市场与六大产业数据，并生成最新八段式 AI 研报。
3. 通过官方 **Cloudflare Quick Tunnel (`cloudflared`)** 建立免费 HTTPS 公网隧道，生成类似 `https://xxxx.trycloudflare.com` 的公开网址。
4. 任何人用手机、微信或电脑浏览器输入该网址即可观看全部数据（自动开启公网只读保护，陌生人无法篡改配置）。

> **说明**：方式一依托你当前电脑运行，电脑关机或关闭后台窗口后网址失效；下次双击会生成新的公网网址。

---

## 方式二：24 小时永久固定网址部署（电脑关机也可访问）

仓库根目录已内置开箱即用的云部署配置 **`Dockerfile.public`** 与 **`render.yaml`**（自动排除 `server/config.json` 与敏感私钥）：

1. 将项目推送到你的 GitHub 仓库（确保 `.gitignore` 已忽略 `server/config.json`、`.env`、`.venv/`、`*.db`）。
2. 登录 [Render.com](https://render.com)（或 Railway / Zeabur / Fly.io），选择 **New → Blueprint** 并关联你的仓库，Render 会自动识别 `render.yaml` 与 `Dockerfile.public`。
3. 部署完成后即可获得永久固定公网 HTTPS 网址（如 `https://li-daxiao-market-data-hub.onrender.com`），也可绑定自己的域名，24 小时自动定时采集更新。
