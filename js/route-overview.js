import { pagesFetch } from "./pages-api.js";
import { FloorMap } from "./map.js";
import { displaySegments, routePoints } from "./route-display.js";

// Независимые карты участков: прокрутка страницы не превращается в перетаскивание SVG.
export class RouteOverview {
  constructor(host) {
    this.host = host;
    this.generation = 0;
  }
  clear() {
    ++this.generation;
    this.host.replaceChildren();
  }
  async show(route) {
    this.clear();
    const version = this.generation;
    const visible = displaySegments(route)
      .filter(
        ({ segment, index, indices }) =>
          index === 0 ||
          index === route.segments.length - 1 ||
          segment.points.length > 1 ||
          route.steps.some((step) => indices.includes(step.segment_index)),
      );
    const heading = document.createElement("h2");
    heading.textContent = "Весь маршрут";
    const description = document.createElement("p");
    description.className = "muted";
    description.textContent =
      "Идите по картам сверху вниз. Все участки уже показаны — переключать подсказки не нужно.";
    const sequence = document.createElement("p");
    sequence.className = "overview-sequence";
    sequence.textContent = visible
      .map(
        ({ segment }) =>
          segment.floor === 1 ? "1 этаж и территория" : `${segment.floor} этаж${segment.wings.length > 1 ? " · переход корпуса" : ""}`,
      )
      .join(" → ");
    const list = document.createElement("ol");
    list.className = "overview-list";
    this.host.append(heading, description, sequence, list);
    const resources = new Map();
    const getRooms = (floor) => {
      if (!resources.has(floor))
        resources.set(
          floor,
          pagesFetch(`/api/rooms?floor=${floor}&limit=400`).then((response) => {
            if (!response.ok)
              throw new Error("Не удалось загрузить подписи помещений.");
            return response.json();
          }),
        );
      return resources.get(floor);
    };
    await Promise.all(
      visible.map(async ({ segment, index, lastIndex, indices }, order) => {
        const place = segment.floor === 1 ? "1 этаж и территория" : `${segment.floor} этаж`;
        const item = document.createElement("li");
        item.className = "overview-item";
        item.dataset.segmentIndex = index;
        item.dataset.floor = segment.floor;
        const card = document.createElement("article");
        card.className = "overview-card";
        const title = document.createElement("h3");
        title.textContent = `${order + 1}. ${place}`;
        const wing = document.createElement("p");
        wing.className = "overview-wing";
        wing.textContent = segment.wings.map((value) => ({
          lab: "Лабораторная часть",
          main: "Основная часть",
          outdoor: "Улица",
        })[value])
          .join(" → ");
        const outdoorSections = indices.map((i) => route.segments[i])
          .filter((section) => section.environment === "outdoor").map(routePoints);
        const outdoorLegend = document.createElement("p");
        outdoorLegend.className = "overview-outdoor";
        outdoorLegend.textContent = "Участок на улице";
        const canvas = document.createElement("div");
        canvas.className = "overview-map";
        canvas.setAttribute(
          "aria-label",
          `Участок ${order + 1}, ${place}`,
        );
        const loading = document.createElement("p");
        loading.className = "overview-loading";
        loading.textContent = "Загрузка карты…";
        canvas.append(loading);
        const hints = document.createElement("ul");
        hints.className = "overview-hints";
        const steps = route.steps.filter(
          (step) => indices.includes(step.segment_index),
        );
        for (const step of steps.filter((step) => step.kind !== "stairs")) {
          const hint = document.createElement("li");
          hint.textContent = step.text;
          hints.append(hint);
        }
        card.append(title, wing);
        if (outdoorSections.length) card.append(outdoorLegend);
        card.append(canvas, hints);
        item.append(card);
        for (const step of steps.filter((step) => step.kind === "stairs")) {
          const transfer = document.createElement("p");
          transfer.className = "overview-transfer";
          transfer.textContent = `${step.target_floor > step.floor ? "↑" : "↓"} ${step.text}`;
          item.append(transfer);
        }
        list.append(item);
        try {
          const rooms = await getRooms(segment.floor);
          if (version !== this.generation) return;
          const xs = segment.points.map((p) => p[0]),
            ys = segment.points.map((p) => p[1]);
          const width = Math.max(400, Math.max(...xs) - Math.min(...xs) + 200);
          const height = Math.max(400, Math.max(...ys) - Math.min(...ys) + 200);
          const canvasWidth =
            canvas.clientWidth ||
            Math.max(250, this.host.parentElement.clientWidth - 42);
          canvas.style.height = `${Math.max(280, Math.min(850, canvasWidth * height / width))}px`;
          const map = new FloorMap(canvas, () => {});
          await map.load(segment.map_url || `/maps/building-11-floor-${segment.floor}.svg`, {
            rooms,
            fitContent: segment.floor === -1,
            interactive: false,
          });
          if (version !== this.generation) return;
          map.drawRoute(segment.points, {
            fit: true,
            segmentIndex: index,
            startLabel: index === 0 ? "А" : "",
            endLabel: lastIndex === route.segments.length - 1 ? "Б" : "",
          });
          if (outdoorSections.length) map.highlightRouteSections(outdoorSections, index);
          // Повторные этажи не создают дублирующиеся HTML/SVG ID.
          for (const node of [map.svg, ...map.svg.querySelectorAll("[id]")]) {
            if (node.id) node.id = `overview-${version}-${index}-${node.id}`;
          }
          map.svg.setAttribute("role", "img");
          map.svg.setAttribute(
            "aria-label",
            `Маршрут: ${place}, участок ${order + 1}`,
          );
        } catch (error) {
          if (version !== this.generation) return;
          canvas.replaceChildren();
          const message = document.createElement("p");
          message.className = "overview-loading";
          message.textContent = `${error.message} Можно открыть режим «По шагам».`;
          canvas.append(message);
        }
      }),
    );
  }
}
