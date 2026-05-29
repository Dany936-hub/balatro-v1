# CLAUDE.md

## 项目定位

Balatro（小丑牌）核心循环的 Web 原型，用于验证卡牌评分系统、小丑牌效果和商店循环的可玩性。技术栈：Vue 3 + Vite + GSAP。

## 目录约定

- `balatro-v1/src/App.vue` — 游戏全部逻辑和 UI，单文件大组件
- `balatro-v1/src/style.css` — 全局样式（CSS 变量、reset）
- `01-第1轮-PRD-*.html` — 本轮产品需求文档（只读参考）
- `01-第1轮-DESIGN-*.html` — 本轮设计规范文档（只读参考）

## 常用命令

```bash
cd balatro-v1

npm run dev      # 启动开发服务器（默认 http://localhost:5173）
npm run build    # 构建到 dist/
npm run preview  # 本地预览构建产物
```

## 关键游戏常量（位于 App.vue 顶部）

- `HAND_TYPES` — 牌型定义，含 chips / mult 基础值
- `JOKER_DEFS` — 所有小丑牌定义，含稀有度和价格
- `BLINDS` — 三轮盲注目标分数
