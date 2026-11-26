// Serve the frontend's data requests from files under the GitHub Pages project path.
const root = new URL("../", import.meta.url);
let catalog;
let routeSource;
let sourceRoutes;

const json = (data, status = 200) => Response.json(data, { status });
const error = (message, status = 404) => json({ detail: { message } }, status);
const normalize = (text) => text.toLowerCase().replaceAll("ё", "е").trim()
  .replace(/^11\s*[-–—]\s*/, "").split(/\s+/).join(" ");

async function load(path) {
  const response = await fetch(new URL(path, root));
  if (!response.ok) throw new Error("Не удалось загрузить данные демоверсии.");
  return response;
}

function searchRooms(rooms, params) {
  const query = normalize(params.get("q") ?? "");
  const floor = params.get("floor");
  const limit = Number(params.get("limit") ?? 50);
  const rank = (room) => room.number_key === query ? 0 : room.number_key.startsWith(query) ? 1 : 2;
  return rooms.filter((room) =>
    (floor === null || room.floor === Number(floor)) && room.search_text.includes(query)
  ).sort((a, b) => rank(a) - rank(b)).slice(0, limit)
    .map(({ number_key, search_text, ...room }) => room);
}

async function loadRoutes(index) {
  const response = await load(`data/routes/${index}.gz`);
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
}

export async function pagesFetch(url) {
  const { pathname, searchParams: params } = new URL(url, root);
  const data = await (catalog ??= load("data/catalog.json").then((response) => response.json())
    .catch((failure) => { catalog = undefined; throw failure; }));
  if (pathname === "/api/floors") return json(data.floors);
  if (pathname === "/api/rooms") return json(searchRooms(data.rooms, params));
  if (pathname.startsWith("/api/rooms/")) {
    const id = decodeURIComponent(pathname.slice("/api/rooms/".length));
    const room = data.rooms.find((item) => item.id === id);
    if (!room) return error("Помещение не найдено.");
    const { number_key, search_text, ...details } = room;
    return json(details);
  }
  if (pathname === "/api/navigation/areas") return json(data.areas);
  if (pathname === "/api/route-points") {
    const points = data.points[`${params.get("floor")}:${params.get("wing")}`];
    return points ? json(points) : error("Для этой части этажа нет схемы маршрутов.");
  }
  if (pathname === "/api/routes/preview") {
    const mode = params.get("mode") ?? "standard";
    if (mode !== "standard" && mode !== "prefer_indoor") return error("Неизвестный вариант маршрута.", 422);
    const start = data.destinations.indexOf(params.get("from"));
    const end = data.destinations.indexOf(params.get("to"));
    if (start < 0 || end < 0) return error("Для выбранного помещения нет точки маршрута.", 409);
    if (routeSource !== start) {
      routeSource = start;
      sourceRoutes = loadRoutes(start).catch((failure) => {
        if (routeSource === start) routeSource = undefined;
        throw failure;
      });
    }
    const routes = await sourceRoutes;
    const route = mode === "prefer_indoor" && Object.hasOwn(routes.prefer_indoor, end)
      ? routes.prefer_indoor[end] : routes.standard[end];
    return route ? json(route) : error("Между выбранными точками нет пути.", 409);
  }
  return error("Данные не найдены.");
}
