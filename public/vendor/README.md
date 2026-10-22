# vendor：第三方文件

这些文件放在本地，答辩现场断网时页面照样正常显示，不依赖任何 CDN。

| 文件 | 来源 | 许可证 |
|---|---|---|
| `gsap.min.js` | GSAP 3.12.5，cdnjs.cloudflare.com | GSAP Standard License（免费使用） |
| `fonts/inter-tight-latin.woff2` | Inter Tight 可变字体（拉丁字符），@fontsource-variable/inter-tight 5.2.7 | SIL Open Font License 1.1 |
| `fonts/noto-sans-sc-subset.woff2` | Noto Sans SC 可变字体，github.com/google/fonts（ofl/notosanssc） | SIL Open Font License 1.1 |

## 中文字体为什么是"子集"

完整的 Noto Sans SC 有 17 MB。这里只保留了：

- GB2312 一级汉字 3755 个（日常用字基本都在里面）
- 常用中文标点
- `public/` 里所有页面代码实际用到的字符

裁剪后约 1 MB，保留全部字重（100–900）。子集里没有的字（比如生僻字的目标名称），浏览器会自动改用系统字体（微软雅黑 / 苹方）显示，不会出现方框。

页面里新增了生僻的固定文字时，可以重新生成（需要 Python 和 `pip install fonttools brotli`）：

```
python -m fontTools.subset NotoSansSC[wght].ttf --text-file=chars.txt --flavor=woff2 --layout-features='*' --output-file=noto-sans-sc-subset.woff2
```
