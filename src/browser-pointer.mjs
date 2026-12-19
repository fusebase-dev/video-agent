/** Page-world arrow for browser screencast. Playwright serializes this function. */
export function installGuidePointer() {
  document.getElementById("vg-worker-pointer")?.remove();
  const pointer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  pointer.id = "vg-worker-pointer";
  pointer.setAttribute("viewBox", "0 0 22 28");
  pointer.setAttribute("aria-hidden", "true");
  pointer.style.cssText =
    "position:fixed;left:0;top:0;width:22px;height:28px;overflow:visible;pointer-events:none;z-index:2147483647;transform:translate(-2px,-2px);transform-origin:2px 2px;filter:drop-shadow(1px 2px 2px #0009);";
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", "M2 2 L2 23 L8 17 L12 26 L17 24 L13 15 L21 15 Z");
  shape.setAttribute("fill", "white");
  shape.setAttribute("stroke", "#172a25");
  shape.setAttribute("stroke-width", "2");
  pointer.append(shape);
  document.documentElement.append(pointer);
  if (window.__vgGuidePointerInstalled) return;
  window.__vgGuidePointerInstalled = true;
  const current = () => document.getElementById("vg-worker-pointer");
  document.addEventListener(
    "mousemove",
    (event) => {
      const node = current();
      if (!node) return;
      node.style.left = `${event.clientX}px`;
      node.style.top = `${event.clientY}px`;
    },
    true,
  );
  document.addEventListener(
    "mousedown",
    () => {
      const node = current();
      if (node) node.style.transform = "translate(-2px,-2px) scale(0.92)";
    },
    true,
  );
  document.addEventListener(
    "mouseup",
    () => {
      const node = current();
      if (node) node.style.transform = "translate(-2px,-2px)";
    },
    true,
  );
  document.addEventListener(
    "click",
    (event) => {
      const ring = document.createElement("div");
      ring.className = "vg-worker-click";
      ring.style.cssText = `position:fixed;left:${event.clientX}px;top:${event.clientY}px;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;pointer-events:none;z-index:2147483646;`;
      document.documentElement.append(ring);
      const animation = ring.animate(
        [
          { boxShadow: "0 0 0 0 #3d926f88" },
          { boxShadow: "0 0 0 18px #3d926f00" },
        ],
        { duration: 450 },
      );
      animation.finished.finally(() => ring.remove());
    },
    true,
  );
}
