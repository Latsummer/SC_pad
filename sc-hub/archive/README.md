# SC Hub 动画备选稿

这里保存暂未启用的动画源码。展示页不加载这些文件，发布包也不嵌入它们。

## 圣盾 · 战术拦截

[轨道防御版](intros/aegis-intercept.js)以三道银色轨道迎击来袭目标，命中后红色脉冲沿轨道扩散，最后收拢成圣盾徽标。当前正式动画为磁力护盾。

恢复试播时，将文件复制到 `web/aegis-intercept.js`，在 `src/server/assets.rs` 按 `aegis-field.js` 的方式注册资源。在 `web/aegis-reveal.js` 中将首行替换为以下导入，即可沿用现有的品牌收尾和仪表盘过渡。

```js
import { intercept as drawField } from './aegis-intercept.js';
```

重新构建后打开展示页 `/?demo=1&theme=aegis&boot=1`。正式启用时同步更新资源路由测试。
