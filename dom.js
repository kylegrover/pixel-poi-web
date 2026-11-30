// Small DOM helpers shared by the page modules.

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

// Range sliders light up to their value (the CSS reads --fill).
export function fillRange(r) {
  r.style.setProperty("--fill", `${((r.value - r.min) / (r.max - r.min)) * 100}%`);
}
document.addEventListener("input", (e) => e.target.type === "range" && fillRange(e.target));
