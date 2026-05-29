# Balatro 核心循环 Demo

基于 Vue 3 + Vite 实现的 Balatro（小丑牌）核心玩法原型，包含完整的出牌评分、小丑牌效果、商店购买等循环。

## 安装

```bash
cd balatro-v1
npm install
```

## 使用

```bash
# 本地开发
npm run dev

# 构建生产包
npm run build

# 预览构建结果
npm run preview
```

浏览器访问 `http://localhost:5173` 即可开始游戏。

## 项目结构

```
0529/
├── balatro-v1/          # Vue 3 游戏主体
│   ├── src/
│   │   ├── App.vue      # 游戏主逻辑与 UI（单文件组件）
│   │   ├── main.js      # 应用入口
│   │   └── style.css    # 全局样式
│   ├── public/          # 静态资源
│   └── vite.config.js   # Vite 配置
├── 01-第1轮-PRD-*.html  # 产品需求文档
└── 01-第1轮-DESIGN-*.html  # 设计规范文档
```
