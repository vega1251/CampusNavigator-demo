import { pagesFetch } from "./pages-api.js";
import { FloorMap } from "./map.js";
import { setupRoutes } from "./routes.js";
import { stairGroup } from "./stairs.js";

const $ = (id) => document.getElementById(id);
const search = $("search"),
  floorSelect = $("floor");
let floors = [],
  currentFloor = 1,
  selectedId = null,
  searchVersion = 0,
  selectionVersion = 0,
  floorViewGeneration = 0;
let routes = null;
const map = new FloorMap($("map-host"), (id) => {
  const roomId = `11:${currentFloor}:${id}`;
  if (routes?.handleMapClick(roomId)) return;
  selectRoom(roomId, { preserveView: true });
});

async function get(url) {
  const response = await pagesFetch(url);
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? "Помещение не найдено"
        : "Не удалось получить данные. Проверьте, запущен ли сервер.",
    );
  return response.json();
}
function title(room) {
  const stair = stairGroup(room);
  if (stair) return `Лестница ${stair.code}`;
  return room.number
    ? `11-${room.number}`
    : room.title || room.kind || "Помещение";
}
function markResults() {
  for (const button of $("results").querySelectorAll("button")) {
    button.classList.toggle("active", button.dataset.id === selectedId);
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.id === selectedId),
    );
  }
}
async function updateSearch() {
  const version = ++searchVersion;
  const q = search.value.trim();
  const params = new URLSearchParams({ q, limit: "400" });
  if (!q) params.set("floor", currentFloor);
  try {
    const rooms = (await get(`/api/rooms?${params}`))
      .filter((room) => room.kind !== "Лестница");
    if (version !== searchVersion) return;
    $("results").replaceChildren();
    $("results-status").textContent = rooms.length
      ? `${q ? "Найдено" : "Объектов на этаже"}: ${rooms.length}`
      : "Ничего не найдено. Попробуйте другой номер или название.";
    for (const room of rooms) {
      const li = document.createElement("li"),
        button = document.createElement("button");
      button.className = "room-button";
      button.dataset.id = room.id;
      const name = document.createElement("strong"),
        detail = document.createElement("span");
      name.textContent = title(room);
      detail.textContent = `${room.floor} этаж · ${room.title || room.kind || "Без названия"}`;
      button.append(name, detail);
      button.addEventListener("click", () => selectRoom(room.id));
      li.append(button);
      $("results").append(li);
    }
    markResults();
  } catch (error) {
    if (version === searchVersion) {
      $("results").replaceChildren();
      $("results-status").textContent = error.message;
    }
  }
}
async function showFloor(floor) {
  const version = ++floorViewGeneration;
  const item = floors.find((item) => item.floor === floor);
  if (!item) throw new Error("Карта этажа отсутствует");
  floorSelect.value = floor;
  $("map-status").textContent = "Загрузка карты…";
  const rooms = await get(`/api/rooms?floor=${floor}&limit=400`);
  if (version !== floorViewGeneration) return false;
  const loaded = await map.load(item.map_url, {
    fitContent: floor === -1,
    rooms,
  });
  if (!loaded || version !== floorViewGeneration) return false;
  const changed = currentFloor !== floor;
  currentFloor = floor;
  routes?.onFloorLoaded(floor);
  $("floor-status").textContent = `${item.object_count} объектов`;
  $("map-status").textContent =
    floor === 1
      ? "Первый этаж и территория на одном плане. Приблизьте нужную часть или найдите помещение."
      : "Перемещайте карту и меняйте масштаб. Нажмите на помещение, чтобы узнать его название.";
  if (changed) await updateSearch();
  return true;
}
async function selectRoom(id, { preserveView = false } = {}) {
  const version = ++selectionVersion;
  for (const button of $("selected").querySelectorAll("button"))
    button.disabled = true;
  try {
    const room = await get(`/api/rooms/${encodeURIComponent(id)}`);
    if (version !== selectionVersion) return;
    if (
      (room.floor !== currentFloor || !map.svg) &&
      !(await showFloor(room.floor))
    )
      return;
    if (version !== selectionVersion) return;
    if (routes) await routes.setRoom(room);
    if (version !== selectionVersion) return;
    map.select(room.source_id, { preserveView });
    selectedId = room.id;
    const section = $("selected");
    section.replaceChildren();
    section.hidden = false;
    const heading = document.createElement("strong"),
      detail = document.createElement("p"),
      location = document.createElement("p");
    heading.textContent = title(room);
    detail.textContent = room.title || room.kind;
    location.textContent = `Корпус №11 · ${room.floor} этаж`;
    section.append(heading, detail, location);
    const stair = stairGroup(room);
    if (stair) {
      const note = document.createElement("p");
      note.textContent =
        stair.sourceId === "206"
          ? "Лестница О-4 пока не подключена. Продолжение уточняется."
          : `Соединяет этажи: ${stair.floors.join(", ")}. Используется в межэтажных маршрутах.`;
      section.append(note);
    }
    const actions = document.createElement("div");
    actions.className = "route-actions";
    for (const [endpoint, text] of [
      ["from", "Отсюда"],
      ["to", "Сюда"],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.id = `choose-${endpoint}`;
      button.textContent = text;
      button.disabled = !routes?.canChoose(room.id);
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await routes.chooseEndpoint(room, endpoint);
        } finally {
          button.disabled = !routes.canChoose(room.id);
        }
      });
      actions.append(button);
    }
    section.append(actions);
    markResults();
    const url = new URL(locationHref());
    url.searchParams.set("room", room.id);
    history.replaceState(null, "", url);
    await updateSearch();
  } catch (error) {
    if (version === selectionVersion)
      $("map-status").textContent = error.message;
  }
}
function locationHref() {
  return window.location.href;
}
let timer;
search.addEventListener("input", () => {
  ++searchVersion;
  clearTimeout(timer);
  timer = setTimeout(updateSearch, 180);
});
floorSelect.addEventListener("change", async () => {
  routes?.browse();
  ++selectionVersion;
  selectedId = null;
  $("selected").hidden = true;
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  history.replaceState(null, "", url);
  try {
    if (await showFloor(Number(floorSelect.value))) {
      await updateSearch();
    }
  } catch (error) {
    $("map-status").textContent = error.message;
  }
});
$("zoom-in").addEventListener("click", () => map.zoom(1 / 1.4));
$("zoom-out").addEventListener("click", () => map.zoom(1.4));
$("reset").addEventListener("click", () => map.reset());
async function init() {
  try {
    floors = await get("/api/floors");
    for (const item of floors) {
      const option = document.createElement("option");
      option.value = item.floor;
      option.textContent = `${item.floor} этаж`;
      floorSelect.append(option);
    }
    floorSelect.disabled = false;
    const requestedFloor = Number(
      new URLSearchParams(window.location.search).get("floor") ?? 1,
    );
    await showFloor(
      floors.some((item) => item.floor === requestedFloor) ? requestedFloor : 1,
    );
    await updateSearch();
    const params = new URLSearchParams(window.location.search);
    const start = params.get("start");
    const end = params.get("end");
    const room = start || params.get("room");
    if (room) await selectRoom(room);
    routes = await setupRoutes({
      map,
      showFloor,
      initialFloor: currentFloor,
      initialStartId: start,
      initialEndId: end,
      initialMode: params.get("mode"),
    });
    if (selectedId && end === null) await selectRoom(selectedId);
  } catch (error) {
    $("map-status").textContent = error.message;
    $("results-status").textContent = "Не удалось загрузить приложение.";
  }
}
init();
