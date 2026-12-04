import { stairGroup } from "./stairs.js";
import { closeFillGaps } from "./fill-gaps.js";

const NS = "http://www.w3.org/2000/svg";
const tags = new Set([
  "svg",
  "g",
  "path",
  "text",
  "rect",
  "circle",
  "line",
  "polyline",
  "polygon",
]);
const attrs = new Set([
  "viewBox",
  "d",
  "fill",
  "font-size",
  "font-weight",
  "fill-rule",
  "clip-rule",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "width",
  "height",
  "cx",
  "cy",
  "r",
  "points",
  "transform",
  "text-anchor",
  "alignment-baseline",
  "pointer-events",
  "id",
  "class",
]);

// Переносим только графические элементы и разрешённые атрибуты источника.
function copyGraphic(node) {
  if (!tags.has(node.localName)) return null;
  if (node.id === "lineRoute") return null; // непроверенная линия не является маршрутом
  const target = document.createElementNS(NS, node.localName);
  for (const attr of node.attributes) {
    if (attrs.has(attr.name) && !/url\s*\(/i.test(attr.value))
      target.setAttribute(attr.name, attr.value);
  }
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE)
      target.append(document.createTextNode(child.textContent));
    else if (child.nodeType === Node.ELEMENT_NODE) {
      const graphic = copyGraphic(child);
      if (graphic) target.append(graphic);
    }
  }
  return target;
}

function addBuildingLabels(svg, url) {
  const match = url.match(/building-11-floor-(-?\d+)(?:-combined)?\.svg(?:\?|$)/);
  if (!match) return;
  const floor = Number(match[1]);
  const textNodes = [...svg.querySelectorAll("text")];
  const texts = new Set(textNodes.map(node => node.textContent.trim()));
  const labels = [];
  if (!texts.has("Основной корпус")) labels.push([1750, 180, "Основной корпус"]);
  const hasLabLabel = textNodes.some(node =>
    node.textContent.trim() === "Лабораторный" &&
    node.getAttribute("x") === "260" && node.getAttribute("y") === "3280");
  if (floor !== 4 && !hasLabLabel) {
    labels.push([260, 3280, "Лабораторный"], [260, 3356, "корпус"]);
  }
  if (!labels.length) return;
  // Отдельная группа защищает подписи от удаления соседних text в labelRooms.
  const group = document.createElementNS(NS, "g");
  group.setAttribute("class", "building-labels");
  group.setAttribute("pointer-events", "none");
  for (const [x, y, text] of labels) {
    const label = document.createElementNS(NS, "text");
    for (const [name, value] of Object.entries({
      x, y, "font-size": 64, "font-weight": 700, fill: "#173e59",
      "text-anchor": "middle", "pointer-events": "none",
    })) label.setAttribute(name, value);
    label.textContent = text;
    group.append(label);
  }
  svg.append(group);
}

// Смещения значков по утверждённому превью, в единицах схемы.
const qrMarkerOffsets = {
  "qr-benches-door": [79, 15],
  "qr-lab-232": [-31, 45],
  "qr-military-centre": [59, 15],
};

function addQrMarkers(svg) {
  for (const point of svg.querySelectorAll('path.auditorium[id^="qr-"], path#local-lobby')) {
    const { x, y, width, height } = point.getBBox();
    const [dx, dy] = qrMarkerOffsets[point.id] ?? [0, 0];
    const lobby = point.id === "local-lobby";
    const markerX = lobby ? x + width - 9 : x + width / 2 + dx;
    const markerY = lobby ? y + 73 : y + height / 2 + dy;
    const marker = document.createElementNS(NS, "g");
    if (lobby) marker.setAttribute("data-room-id", point.id);
    else marker.id = point.id;
    marker.setAttribute("class", "auditorium qr-map-marker");
    marker.setAttribute("transform", `translate(${markerX} ${markerY})`);
    marker.setAttribute("aria-label", lobby ? "QR вестибюля" : point.getAttribute("aria-label") || "QR-точка");

    const circle = document.createElementNS(NS, "circle");
    circle.setAttribute("r", "28");
    const icon = document.createElementNS(NS, "path");
    icon.setAttribute("d",
      "M-14-14h11v11h-11z M-11-11h5v5h-5z M3-14h11v11H3z M6-11h5v5H6z " +
      "M-14 3h11v11h-11z M-11 6h5v5h-5z M3 3h4v4H3z M10 3h4v4h-4z M7 10h7v4H7z");
    icon.setAttribute("fill-rule", "evenodd");
    icon.setAttribute("aria-hidden", "true");
    marker.append(circle, icon);
    if (!lobby) point.remove();
    svg.append(marker);
  }
}

export class FloorMap {
  constructor(host, onSelect) {
    this.host = host;
    this.onSelect = onSelect;
    this.generation = 0;
  }

  async load(url, { fitContent = false, rooms = [], interactive = true } = {}) {
    const generation = ++this.generation;
    this.svg = null;
    this.host.replaceChildren();
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error("Не удалось загрузить карту");
    const parsed = new DOMParser().parseFromString(
      await response.text(),
      "image/svg+xml",
    );
    if (generation !== this.generation) return false;
    if (parsed.querySelector("parsererror"))
      throw new Error("Некорректный формат карты");
    const svg = copyGraphic(parsed.documentElement);
    if (!svg || svg.localName !== "svg")
      throw new Error("Карта не содержит SVG");
    addBuildingLabels(svg, url);
    this.original = svg.getAttribute("viewBox").split(/[ ,]+/).map(Number);
    this.svg = svg;
    this.host.replaceChildren(svg);
    if (fitContent) {
      const bounds = svg.getBBox();
      const padding = 50;
      this.original = [
        bounds.x - padding,
        bounds.y - padding,
        bounds.width + padding * 2,
        bounds.height + padding * 2,
      ];
    }
    this.reset();
    this.labelRooms(rooms);
    closeFillGaps(svg);
    const streetDoor = svg.querySelector("#local-street-door");
    if (streetDoor) {
      streetDoor.setAttribute("pointer-events", "none");
      svg.append(streetDoor);
    }
    for (const door of svg.querySelectorAll(".street-door")) {
      door.setAttribute("pointer-events", "none");
      svg.append(door);
    }
    addQrMarkers(svg);
    if (!interactive) return true;
    for (const room of svg.querySelectorAll(".auditorium")) {
      room.setAttribute("tabindex", "0");
      room.setAttribute("role", "button");
      room.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          this.onSelect(room.getAttribute("data-room-id") || room.id);
        }
      });
    }
    let start = null;
    const pointers = new Map();
    let pinchDistance = null;
    svg.addEventListener("pointerdown", (event) => {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1)
        start = {
          x: event.clientX,
          y: event.clientY,
          box: [...this.box],
          target: event.target,
          moved: false,
        };
      if (pointers.size > 1 && start) start.moved = true;
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener("pointermove", (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDistance && distance > 0) this.zoom(pinchDistance / distance);
        pinchDistance = distance;
        return;
      }
      if (!start) return;
      const dx = event.clientX - start.x,
        dy = event.clientY - start.y;
      if (Math.hypot(dx, dy) > 6) start.moved = true;
      const scale = Math.max(
        start.box[2] / svg.clientWidth,
        start.box[3] / svg.clientHeight,
      );
      this.box = [
        start.box[0] - dx * scale,
        start.box[1] - dy * scale,
        start.box[2],
        start.box[3],
      ];
      this.draw();
    });
    const finish = (event) => {
      if (event.type === "pointerup" && start && !start.moved) {
        const target = start.target.closest(".auditorium");
        if (target) this.onSelect(target.getAttribute("data-room-id") || target.id);
      }
      pointers.delete(event.pointerId);
      pinchDistance = null;
      start = null;
    };
    svg.addEventListener("pointerup", finish);
    svg.addEventListener("pointercancel", finish);
    svg.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.zoom(event.deltaY > 0 ? 1.15 : 1 / 1.15);
      },
      { passive: false },
    );
    return true;
  }

  draw() {
    this.svg?.setAttribute("viewBox", this.box.join(" "));
  }
  labelRooms(rooms) {
    const measureContext = document.createElement("canvas").getContext("2d");
    const objects = new Map(
      [...this.svg.querySelectorAll(".auditorium")].map((node) => [
        node.id,
        node,
      ]),
    );
    for (const room of rooms) {
      const target = objects.get(room.source_id);
      if (!target) continue;
      const stair = stairGroup(room);
      target.setAttribute(
        "aria-label",
        stair
          ? `Лестница ${stair.code}`
          : [room.number, room.title || room.kind].filter(Boolean).join(" · "),
      );
      if (target.id.startsWith("qr-")) continue;
      const name = stair ? `Лестница ${stair.code}` : (room.title || "").trim();
      // Не угадываем назначение помещений без названия; учебным оставляем номера.
      if (
        !stair &&
        (!name ||
          /Лаборатория|Лекционная аудитория|Компьютерный класс|Лестница|Лифт/i.test(
            room.kind,
          ) ||
          /аудитори|самостоятельной работы|^лаборатори|^кабинет русского языка|^экспериментальный участок/i.test(
            name,
          ) ||
          (room.floor === 1 && room.source_id === "35"))
      )
        continue;
      let next = target.nextElementSibling;
      while (
        next?.localName === "text" &&
        !next.classList.contains("room-label")
      ) {
        const old = next;
        next = next.nextElementSibling;
        old.remove();
      }
      const bounds = target.getBBox();
      const labelWidth = room.source_id === "local-canteen" && this.svg.querySelector("#local-canteen-stair")
        ? Math.min(bounds.width, 105) : bounds.width;
      const width = Math.max(labelWidth - 12, 8),
        height = Math.max(bounds.height - 12, 8);
      const text = document.createElementNS(NS, "text");
      text.setAttribute("class", "room-label");
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("fill", stair ? "white" : "black");
      text.setAttribute("pointer-events", "none");
      text.setAttribute("text-rendering", "geometricPrecision");
      this.svg.append(text);
      const words = name.split(/\s+/);
      let size = /^(Актовый зал|Военный учебный центр)$/i.test(name) ? 24 : 16,
        lines;
      const family = getComputedStyle(text).fontFamily;
      const measure = (value) => measureContext.measureText(value).width;
      // Переносим и уменьшаем текст по реальным размерам SVG-шрифта.
      do {
        text.setAttribute("font-size", size);
        measureContext.font = `${size}px ${family}`;
        lines = room.number ? [String(room.number)] : [];
        let line = "";
        for (const word of words) {
          if (line && measure(`${line} ${word}`) > width) {
            lines.push(line);
            line = "";
          }
          if (measure(word) > width) {
            for (const char of word) {
              if (line && measure(line + char) > width) {
                lines.push(line);
                line = "";
              }
              line += char;
            }
          } else line = line ? `${line} ${word}` : word;
        }
        if (line) lines.push(line);
        if (lines.length * size * 1.2 <= height || size <= 3) break;
        size -= 0.5;
      } while (true);
      text.replaceChildren();
      const x = bounds.x + labelWidth / 2;
      const y =
        bounds.y +
        bounds.height / 2 -
        (lines.length - 1) * size * 0.6 +
        size * 0.35;
      for (const [index, line] of lines.entries()) {
        const span = document.createElementNS(NS, "tspan");
        span.setAttribute("x", x);
        span.setAttribute("y", y + index * size * 1.2);
        span.textContent = line;
        text.append(span);
      }
      text.dataset.roomId = room.source_id;
    }
  }
  clearRoute() {
    this.svg
      ?.querySelectorAll(".route-overlay")
      .forEach((node) => node.remove());
  }
  clearStart() {
    this.svg?.querySelector(".map-start")?.remove();
  }
  markStart(id) {
    this.clearStart();
    const target = [...(this.svg?.querySelectorAll(".auditorium") || [])].find(
      (node) => node.id === id,
    );
    if (!target) return;
    const b = target.getBBox(),
      x = b.x + b.width / 2,
      y = b.y + b.height / 2;
    const group = document.createElementNS(NS, "g");
    group.setAttribute("class", "map-start");
    group.setAttribute("pointer-events", "none");
    const circle = document.createElementNS(NS, "circle");
    for (const [key, value] of Object.entries({
      cx: x,
      cy: y,
      r: 18,
      fill: "#087e8b",
      stroke: "white",
      "stroke-width": 3,
    }))
      circle.setAttribute(key, value);
    const text = document.createElementNS(NS, "text");
    for (const [key, value] of Object.entries({
      x,
      y: y + 5,
      fill: "white",
      "font-size": 14,
      "text-anchor": "middle",
    }))
      text.setAttribute(key, value);
    text.textContent = "А";
    group.append(circle, text);
    this.svg.append(group);
  }
  highlightStep(points, segmentIndex = 0) {
    this.highlightRouteSections([points], segmentIndex);
  }
  highlightRouteSections(sections, segmentIndex) {
    this.svg?.querySelectorAll(".route-step").forEach((node) => node.remove());
    const overlay = this.svg?.querySelector(
      `.route-overlay[data-segment-index="${segmentIndex}"]`,
    );
    if (!overlay) return;
    overlay.querySelector(".route-step")?.remove();
    const group = document.createElementNS(NS, "g");
    group.setAttribute("class", "route-step");
    for (const points of sections.filter((section) => section.length > 1)) {
      for (const [color, width] of [
        ["white", 14],
        ["#087e8b", 8],
      ]) {
        const line = document.createElementNS(NS, "polyline");
        line.setAttribute(
          "points",
          points.map((point) => point.join(",")).join(" "),
        );
        line.setAttribute("fill", "none");
        line.setAttribute("stroke", color);
        line.setAttribute("stroke-width", width);
        line.setAttribute("stroke-linecap", "round");
        line.setAttribute("stroke-linejoin", "round");
        group.append(line);
      }
    }
    overlay.insertBefore(
      group,
      overlay.querySelector(".route-arrows") || overlay.querySelector("circle"),
    );
  }
  drawRoute(
    points,
    {
      append = false,
      fit = true,
      segmentIndex = 0,
      startLabel = "А",
      endLabel = "Б",
    } = {},
  ) {
    if (!this.svg || !points.length) return;
    if (!append) this.clearRoute();
    const group = document.createElementNS(NS, "g");
    group.setAttribute("class", "route-overlay");
    group.dataset.segmentIndex = segmentIndex;
    group.setAttribute("pointer-events", "none");
    if (points.length > 1) {
      for (const [color, width] of [
        ["white", 13],
        ["#bd3152", 7],
      ]) {
        const line = document.createElementNS(NS, "polyline");
        line.setAttribute("class", "route-line");
        line.setAttribute(
          "points",
          points.map((point) => point.join(",")).join(" "),
        );
        line.setAttribute("fill", "none");
        line.setAttribute("stroke", color);
        line.setAttribute("stroke-width", width);
        line.setAttribute("stroke-linecap", "round");
        line.setAttribute("stroke-linejoin", "round");
        group.append(line);
      }
    }
    this.addArrows(group, points);
    const endpoints =
      points.length === 1
        ? [[points[0], [startLabel, endLabel].filter(Boolean).join("/")]]
        : [
            [points[0], startLabel],
            [points.at(-1), endLabel],
          ];
    for (const [[x, y], label] of endpoints) {
      if (!label) continue;
      const circle = document.createElementNS(NS, "circle");
      circle.setAttribute("cx", x);
      circle.setAttribute("cy", y);
      circle.setAttribute("r", 18);
      circle.setAttribute("fill", "#bd3152");
      circle.setAttribute("stroke", "white");
      circle.setAttribute("stroke-width", 3);
      const text = document.createElementNS(NS, "text");
      text.setAttribute("x", x);
      text.setAttribute("y", y + 5);
      text.setAttribute("fill", "white");
      text.setAttribute("font-size", 14);
      text.setAttribute("text-anchor", "middle");
      text.textContent = label;
      group.append(circle, text);
    }
    this.svg.append(group);
    if (fit) this.fitRoute(points);
  }
  addArrows(overlay, points) {
    const group = document.createElementNS(NS, "g");
    group.setAttribute("class", "route-arrows");
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1],
        [bx, by] = points[i];
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 24) continue;
      const count = Math.max(1, Math.floor(length / 80));
      for (let j = 0; j < count; j++) {
        const ratio = (j + 0.5) / count;
        const arrow = document.createElementNS(NS, "polyline");
        arrow.setAttribute("class", "route-arrow");
        arrow.setAttribute("points", "-6,-5 0,0 -6,5");
        arrow.setAttribute(
          "transform",
          `translate(${ax + (bx - ax) * ratio} ${ay + (by - ay) * ratio}) rotate(${(Math.atan2(by - ay, bx - ax) * 180) / Math.PI})`,
        );
        arrow.setAttribute("fill", "none");
        arrow.setAttribute("stroke", "white");
        arrow.setAttribute("stroke-width", "2.5");
        arrow.setAttribute("stroke-linecap", "round");
        arrow.setAttribute("stroke-linejoin", "round");
        group.append(arrow);
      }
    }
    overlay.append(group);
  }
  fitRoute(points) {
    if (!this.svg || !points.length) return;
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    const left = Math.min(...xs),
      top = Math.min(...ys);
    const width = Math.max(Math.max(...xs) - left + 200, 400);
    const height = Math.max(Math.max(...ys) - top + 200, 400);
    this.box = [
      (left + Math.max(...xs) - width) / 2,
      (top + Math.max(...ys) - height) / 2,
      width,
      height,
    ];
    this.draw();
  }
  reset() {
    if (this.original) {
      this.box = [...this.original];
      this.draw();
    }
  }
  zoom(factor) {
    if (!this.svg) return;
    const [x, y, w, h] = this.box;
    const next = Math.max(
      this.original[2] / 30,
      Math.min(this.original[2] * 2, w * factor),
    );
    const ratio = next / w;
    this.box = [x + (w - next) / 2, y + (h - h * ratio) / 2, next, h * ratio];
    this.draw();
  }
  select(id, { preserveView = false } = {}) {
    this.svg
      ?.querySelectorAll(".selected")
      .forEach((node) => node.classList.remove("selected"));
    const target = [...(this.svg?.querySelectorAll(".auditorium") || [])].find(
      (node) => node.id === id,
    );
    if (!target) throw new Error("Объект отсутствует на карте");
    target.classList.add("selected");
    if (preserveView) return;
    // Поиск показывает помещение в контексте окружающей части этажа.
    const minimum = 1000;
    const b = target.getBBox(),
      w = Math.max(b.width * 3, minimum),
      h = Math.max(b.height * 3, minimum);
    this.box = [b.x + b.width / 2 - w / 2, b.y + b.height / 2 - h / 2, w, h];
    this.draw();
  }
}
