# 插件图标说明

## 当前状态
已提供 SVG 格式的参考图标（icon.svg），但 Chrome 插件需要 PNG 格式（16x16、48x48、128x128）。

## 如何替换图标

### 方法1：在线工具（推荐）
1. 访问 https://favicon.io 或 https://www.favicon-generator.org/
2. 上传或设计你的图标
3. 下载包含多个尺寸的图标包
4. 将 icon16.png、icon48.png、icon128.png 放在此目录下

### 方法2：使用 Figma/Sketch
1. 设计一个 128x128 的图标
2. 导出为 16x16、48x48、128x128 三个尺寸
3. 放在此目录下

### 方法3：使用设计好的图标
如果你已有现成的图标，只需：
1. 准备三个尺寸的 PNG 文件
2. 分别命名为 icon16.png、icon48.png、icon128.png
3. 放在此目录下

## 临时方案
在图标准备好之前，可以暂时注释掉 manifest.json 中的图标相关配置：
```json
// "icons": {
//   "16": "icons/icon16.png",
//   "48": "icons/icon48.png",
//   "128": "icons/icon128.png"
// }
```
