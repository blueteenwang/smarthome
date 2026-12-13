const root = document.getElementById("home3d-root");
let app = null, loading = null;
async function sync() {
  const active = document.documentElement.dataset.view === "home3d";
  if (active && !app && !loading) {
    root.textContent = "正在载入 3D 家庭空间…";
    root.setAttribute("aria-busy", "true");
    loading = import("./app.mjs").then(({Home3DApp}) => {
      app = new Home3DApp({root,
        control: (device, intent, action) => window.dispatchEvent(new CustomEvent("homesense-home3d-control", {detail: {device, intent, action}})),
        navigate: (next) => window.showView(next),
        onDevice: (device,source) => window.dispatchEvent(new CustomEvent('homesense-spatial-device-observed',{detail:{device,source}})),
      });
      globalThis.HomeNavigation?.bindSpatialApp(app);
      app.setActive(document.documentElement.dataset.view === "home3d");
    }).catch(() => {
      root.replaceChildren();
      const message = document.createElement("p"), retry = document.createElement("button");
      message.setAttribute("role", "alert");
      message.textContent = "3D 工作区暂时无法载入。已保存的布局不受影响，请刷新页面重试。";
      retry.textContent = "重新载入页面";
      retry.onclick = () => location.reload();
      root.append(message, retry);
    }).finally(() => { loading = null; root.removeAttribute("aria-busy"); });
  } else if(app&&app.active!==active){
    app.setActive(active);
    if(active&&app.initialized&&app.experience)window.dispatchEvent(new CustomEvent('homesense-family-ready'));
  }
}
new MutationObserver(sync).observe(document.documentElement, {
  attributes: true, attributeFilter: ["data-view"],
});
sync();
