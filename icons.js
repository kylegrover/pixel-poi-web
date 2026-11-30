// Small line icons, drawn slightly loose to match the hand-drawn sky. Any
// element with data-icon="name" gets the icon prepended.
const PATHS = {
  // two crossing loops (poi in motion)
  connect: "M4 10c0-3 2.5-5 6-5s6 2 6 5-2.5 5-6 5-6-2-6-5zM10 2.5v15",
  list: "M5 5.5h11M5 10h11M5 14.5h8M2.2 5.5h.1M2.2 10h.1M2.2 14.5h.1",
  cycle: "M15.5 7.5A6 6 0 0 0 4.6 7M4.5 12.5a6 6 0 0 0 10.9.5M4.3 3.6 4.6 7l3.4-.4M15.7 16.4l-.3-3.4-3.4.3",
  edit: "M3.5 16.5l1-4 8.5-8.5 3 3-8.5 8.5-4 1zM11.5 5.5l3 3",
  spark: "M10 2.5c.6 4 2.5 6.6 7.5 7.5-5 .9-6.9 3.5-7.5 7.5-.6-4-2.5-6.6-7.5-7.5 5-.9 6.9-3.5 7.5-7.5z",
  dice: "M4 4.5h12v11H4zM7.2 8h.1M12.8 8h.1M10 10h.1M7.2 12h.1M12.8 12h.1",
  copy: "M7 7h9v9.5H7zM13 4.5V3.5H4v9.5h1",
  paste: "M6 4H4v13h12V4h-2M7.5 2.5h5V5.5h-5zM7 10h6M7 13h4",
  book: "M10 5.5C8 4 5.5 3.6 3 4v11.5c2.5-.4 5 0 7 1.5 2-1.5 4.5-1.9 7-1.5V4c-2.5-.4-5 0-7 1.5zM10 5.5V17",
  send: "M3 10l14-6.5-5 14-2.5-5.5L3 10zM9.5 12l7.5-8.5",
  more: "M4.5 10h.1M10 10h.1M15.5 10h.1",
  image: "M3 4.5h14v11H3zM3.5 13.5l4-4 3 3 2-2 4 4M13 7.7h.1",
};

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", "ico");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}

export function applyIcons(root = document) {
  for (const el of root.querySelectorAll("[data-icon]")) {
    if (!el.querySelector(":scope > .ico")) el.prepend(icon(el.dataset.icon));
  }
}
