/* version.js — 产品版本单一真源。
   about 页、帮助页脚、桌面壳（package.json / Cargo.toml / tauri.conf.json）
   必须与这里保持一致；发布前用 tools/check-version.ps1 或人工核对。
   版本序列：V1.9 打印设置 → V1.10 打印预览留白 → V1.11 最近文件快速切换
             → V1.12 常驻文件标签条 → V1.13 打印输出内容纯净性修复
             → V1.14 打印正文字号可设置
             → V1.15 字体颜色 / 最近缓存删除 / 公式速查扩充。 */
export const APP_VERSION = '1.15.0';
export const APP_VERSION_LABEL = 'V1.15';
