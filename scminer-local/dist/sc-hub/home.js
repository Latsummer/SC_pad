const catalog = [
  { id: "rsi-mk2", name: "RSI" },
  { id: "aegis", name: "Aegis" },
  { id: "anvil", name: "Anvil" },
  { id: "origin", name: "Origin" },
  { id: "drake", name: "Drake" },
  { id: "misc", name: "MISC" },
  { id: "mirai", name: "MIRAI" },
  { id: "kruger", name: "Kruger" },
  { id: "crusader", name: "Crusader" },
  { id: "argo", name: "Argo" },
  { id: "gatac", name: "Gatac" },
];
const el = (id) => document.getElementById(id);
el("count").textContent = catalog.length;
el("downloads").querySelector("button").onclick = () => el("downloads").close();
let theme = catalog.find((t) => t.id === "origin"),
  mode = "ship";
function show() {
  const flying = mode === "ship";
  const title = theme.name + (flying ? " 飞船控制台" : " 步行面板");
  el("hero").src = "screens/" + theme.id + "-ship.webp";
  el("hero").alt = theme.name + " 飞船控制台";
  el("hero").parentElement.setAttribute("aria-label", "放大查看 " + el("hero").alt);
  el("detail").src = "screens/" + theme.id + "-" + mode + ".webp";
  el("detail").alt = title + "截图";
  el("title").textContent = title;
  el("description").textContent = flying
    ? "转弯和爬升时，3D 护盾跟随飞船姿态变化。留意各方向的受击闪光，轻触屏幕就能切换导弹模式、收放起落架或请求机库。"
    : "下船后，查看当前合约的目标、进度和剩余时间。生命体征、氧气和环境温度也在同一屏，方便你安排下一步行动。";
  for (const btn of document.querySelectorAll("[data-id]"))
    btn.setAttribute("aria-pressed", btn.dataset.id === theme.id);
  for (const btn of document.querySelectorAll("[data-mode]"))
    btn.setAttribute("aria-pressed", btn.dataset.mode === mode);
}
for (const item of catalog) {
  for (const selector of [".logos", ".options"]) {
    const b = document.createElement("button");
    b.dataset.id = item.id;
    if (selector === ".logos") {
      b.setAttribute("aria-label", "切换至 " + item.name + " 主题");
      const img = new Image();
      img.src = "logos/" + item.id + ".svg" + (item.id === "anvil" || item.id === "gatac" ? "#compact" : "");
      img.alt = item.name;
      b.append(img);
    } else b.textContent = item.name;
    b.onclick = () => {
      theme = item;
      show();
    };
    document.querySelector(selector).append(b);
  }
}
for (const b of document.querySelectorAll("[data-mode]"))
  b.onclick = () => {
    mode = b.dataset.mode;
    show();
  };
el("get").onclick = () => el("downloads").showModal();
const menu = el("menu");
const closeMenu = () => menu.setAttribute("aria-expanded", "false");
menu.onclick = () => menu.setAttribute("aria-expanded", menu.getAttribute("aria-expanded") !== "true");
document.addEventListener("click", (e) => {
  if (!menu.contains(e.target)) closeMenu();
});
document.addEventListener("focusin", (e) => {
  if (!e.target.closest("header")) closeMenu();
});

const viewer = el("viewer"),
  pan = el("pan"),
  photo = pan.querySelector("img");
let scale = 1;
function resizePhoto(next, reset = false) {
  const x = reset ? 0.5 : (pan.scrollLeft + pan.clientWidth / 2) / pan.scrollWidth;
  const y = reset ? 0.5 : (pan.scrollTop + pan.clientHeight / 2) / pan.scrollHeight;
  scale = Math.max(1, Math.min(4, next));
  photo.style.width = Math.floor(Math.min(pan.clientWidth, (pan.clientHeight * 4) / 3) * scale) + "px";
  pan.scrollLeft = pan.scrollWidth * x - pan.clientWidth / 2;
  pan.scrollTop = pan.scrollHeight * y - pan.clientHeight / 2;
  el("smaller").disabled = scale === 1;
  el("larger").disabled = scale === 4;
  photo.classList.toggle("full", scale === 4);
}
for (const button of document.querySelectorAll(".zoomable")) {
  const img = button.querySelector("img");
  button.onclick = () => {
    photo.src = img.src;
    photo.alt = img.alt;
    el("caption").textContent = img.alt.replace(/截图$/, "");
    viewer.showModal();
    resizePhoto(pan.clientWidth < 700 ? 2 : 1, true);
  };
}
photo.onclick = () => resizePhoto(scale === 4 ? 1 : scale + 1);
el("smaller").onclick = () => resizePhoto(scale - 1);
el("larger").onclick = () => resizePhoto(scale + 1);
el("close").onclick = () => viewer.close();
window.addEventListener("resize", () => {
  if (viewer.open) resizePhoto(scale);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    closeMenu();
    menu.focus();
    return;
  }
});
show();
