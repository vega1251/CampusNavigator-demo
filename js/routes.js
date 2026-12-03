import { pagesFetch } from "./pages-api.js";
import { RouteOverview } from "./route-overview.js";
import { routePoints, mapEnvironment as segmentEnvironment } from "./route-display.js";

function normalizeRoomQuery(value) {
  return value.trim().toLowerCase().replaceAll("ё", "е").replace(/^11[-–—\s]+/, "");
}

// Построенный маршрут хранится отдельно от выбора помещений и просмотра карты.
export async function setupRoutes({
  map,
  showFloor,
  initialFloor = 1,
  initialStartId = null,
}) {
  const $ = (id) => document.getElementById(id);
  const from = { value: "" }, to = { value: "" };
  const preference = $("map-route-mode");
  const status = $("route-status"),
    pick = $("map-pick-route"),
    pickStatus = $("map-pick-status");
  const lostButton = $("lost-start"),
    lostPanel = $("lost-panel"),
    lostSearch = $("lost-search"),
    lostResults = $("lost-results"),
    lostStatus = $("lost-status"),
    lostConfirm = $("lost-confirm");
  const wingTitle = (value) =>
    value === "lab" ? "Лабораторная часть" : "Основная часть";
  const pointName = (point) => point.number
    ? `11-${point.number}${point.title ? ` — ${point.title}` : ""}`
    : point.title || point.kind || "Помещение";
  const pointLabel = (point) =>
    `${pointName(point)} · ${point.floor} этаж · ${wingTitle(point.wing)}`;
  const quickStatus = $("quick-status");
  const quickFields = [
    { select: to, input: $("quick-to"), results: $("quick-to-results"), count: $("quick-to-count") },
    { select: from, input: $("quick-from"), results: $("quick-from-results"), count: $("quick-from-count") },
  ];
  function syncQuickFields() {
    for (const { select, input, results, count } of quickFields) {
      const point = points.get(select.value);
      input.value = point ? pointLabel(point) : "";
      results.replaceChildren();
      results.hidden = true;
      count.hidden = true;
      count.textContent = "";
    }
    quickStatus.textContent = "";
  }
  function matchingPoints(value) {
    const query = normalizeRoomQuery(value);
    if (!query) return [];
    const words = query.split(/\s+/);
    const exact = [], partial = [];
    for (const point of points.values()) {
      if (!point.available || point.kind === "Лестница") continue;
      const number = normalizeRoomQuery(String(point.number ?? ""));
      const title = normalizeRoomQuery(point.title ?? "");
      if (number === query || title === query) exact.push(point);
      else if (words.every((word) => number.includes(word) || title.includes(word)))
        partial.push(point);
    }
    return [...exact, ...partial];
  }
  const isOutdoor = (segment) => segment.environment === "outdoor";
  let mapEnvironment = initialFloor === 1 ? "combined" : "indoor";
  let returnFloor = initialFloor;
  function setEnvironment(value) {
    mapEnvironment = value;
    $("map-territory").setAttribute("aria-pressed", String(value === "combined"));
    $("map-territory").textContent = "Общий план";
    $("reset").textContent = value === "combined" ? "Весь план" : "Весь этаж";
    controls();
  }
  let points = new Map(),
    ready = false,
    route = null,
    routeRequest = null,
    activeStep = 0;
  let generation = 0,
    stepGeneration = 0,
    building = false,
    mapFloor = initialFloor;
  let mode = null,
    mapStart = null;
  let stepLoading = false;
  let view = "steps";
  const overview = new RouteOverview($("route-overview"));
  function applyView() {
    const whole = !!route && view === "overview";
    $("quick-show-route").hidden = !route;
    $("route-view-controls").hidden = !route;
    $("route-overview").hidden = !whole;
    $("map-canvas").hidden = whole;
    $("map-status").hidden = whole;
    $("route-steps").hidden = !route || whole;
    $("view-overview").setAttribute("aria-pressed", String(whole));
    $("view-steps").setAttribute("aria-pressed", String(!whole));
  }
  function browse() {
    ++stepGeneration;
    view = "steps";
    applyView();
  }

  async function get(url) {
    const response = await pagesFetch(url),
      data = await response.json();
    if (!response.ok)
      throw new Error(data.detail?.message || "Не удалось загрузить маршрут.");
    return data;
  }
  function controls() {
    const recovering = mode === "recover";
    preference.disabled = !ready || building || recovering;
    pick.disabled = !ready || building || !!route || recovering;
    $("map-territory").disabled = !ready || building;
    pick.setAttribute("aria-pressed", String(!!mode && !recovering));
    pick.textContent = mode && !recovering ? "Отменить выбор" : "Выбрать маршрут";
    lostButton.disabled = !ready || building || recovering;
    lostButton.setAttribute("aria-expanded", String(recovering));
    lostPanel.hidden = !recovering;
    for (const { input } of quickFields) input.disabled = !ready || recovering;
    lostConfirm.disabled = !recovering || !mapStart || building;
    lostConfirm.textContent = (routeRequest?.to || to.value)
      ? "Перестроить маршрут"
      : "Установить начало";
  }
  function canChoose(id) {
    return ready && points.get(id)?.available === true;
  }
  function selectRecoveryStart(id) {
    mapStart = canChoose(id) ? points.get(id) : null;
    map.clearStart();
    if (mapStart?.floor === mapFloor) map.markStart(mapStart.source_id);
    lostStatus.textContent = mapStart
      ? `Откуда: ${pointLabel(mapStart)}.`
      : "Выберите помещение из списка или на карте.";
    controls();
  }
  function searchRecoveryPoints() {
    const query = normalizeRoomQuery(lostSearch.value);
    lostResults.replaceChildren(new Option("Выберите помещение", ""));
    for (const point of matchingPoints(lostSearch.value))
      lostResults.append(new Option(pointLabel(point), point.id));
    lostResults.value = "";
    lostResults.hidden = lostResults.options.length <= 1;
    $("lost-results-label").hidden = lostResults.hidden;
    selectRecoveryStart("");
    if (query && lostResults.hidden)
      lostStatus.textContent = "Подходящих точек нет. Попробуйте другой запрос или выберите помещение на карте.";
  }
  function closeRecovery() {
    mode = null;
    mapStart = null;
    map.clearStart();
    controls();
  }
  function draftChanged() {
    syncQuickFields();
    mode = null;
    mapStart = null;
    map.clearStart();
    ++generation;
    building = false;
    controls();
    status.textContent = "Выберите начало и конец маршрута.";
  }
  function renderFloor(value, { focus = false, segmentIndex = null } = {}) {
    map.clearRoute();
    if (route) {
      let append = false;
      for (const [index, segment] of route.segments.entries()) {
        if (segment.floor !== value || segmentEnvironment(segment) !== mapEnvironment) continue;
        map.drawRoute(routePoints(segment), {
          append,
          fit: false,
          segmentIndex: index,
          startLabel: index === 0 ? "А" : "",
          endLabel: index === route.segments.length - 1 ? "Б" : "",
        });
        append = true;
      }
      const step = route.steps[activeStep],
        segment = route.segments[step.segment_index];
      if (segment.floor === value && segmentEnvironment(segment) === mapEnvironment)
        map.highlightStep(
          routePoints(segment).slice(step.start_index, step.end_index + 1),
          step.segment_index,
        );
      if (focus && segmentIndex !== null)
        map.fitRoute(routePoints(route.segments[segmentIndex]));
    }
    map.clearStart();
    if (mode && mapStart && mapStart.floor === value)
      map.markStart(mapStart.source_id);
  }
  function onFloorLoaded(value) {
    stepLoading = false;
    mapFloor = value;
    returnFloor = value;
    setEnvironment(value === 1 ? "combined" : "indoor");
    renderFloor(value);
  }
  async function showStep(index) {
    if (!route) return;
    browse();
    const current = route;
    activeStep = Math.max(0, Math.min(index, route.steps.length - 1));
    const step = route.steps[activeStep],
      segment = route.segments[step.segment_index];
    $("step-counter").textContent =
      `Шаг ${activeStep + 1} из ${route.steps.length} · ${isOutdoor(segment) ? "Улица" : `${step.floor} этаж`}`;
    $("previous-step").disabled = activeStep === 0;
    $("next-step").disabled = activeStep === route.steps.length - 1;
    for (const [i, node] of [
      ...$("step-list").querySelectorAll("button"),
    ].entries()) {
      node.classList.toggle("active-step", i === activeStep);
      if (i === activeStep) node.setAttribute("aria-current", "step");
      else node.removeAttribute("aria-current");
    }
    const version = ++stepGeneration;
    try {
      if (mapFloor !== segment.floor || mapEnvironment !== segmentEnvironment(segment) || !map.svg || stepLoading) {
        stepLoading = true;
        const loaded = await showFloor(segment.floor);
        if (
          !loaded ||
          version !== stepGeneration ||
          route !== current ||
          activeStep !== index
        )
          return;
        mapFloor = segment.floor;
        setEnvironment(segmentEnvironment(segment));
      } else if (version !== stepGeneration) return;
      if (route === current && activeStep === index) {
        if (isOutdoor(segment))
          $("map-status").textContent = "Первый этаж и территория · уличный участок на общем плане.";
        renderFloor(segment.floor, {
          focus: true,
          segmentIndex: step.segment_index,
        });
      }
    } catch (error) {
      if (route === current) status.textContent = error.message;
    } finally {
      if (version === stepGeneration) stepLoading = false;
    }
  }
  function instructions(data) {
    route = data;
    activeStep = 0;
    $("step-list").replaceChildren();
    for (const [index, step] of data.steps.entries()) {
      const li = document.createElement("li"),
        button = document.createElement("button");
      button.type = "button";
      button.textContent = step.text;
      button.addEventListener("click", () => showStep(index));
      li.append(button);
      $("step-list").append(li);
    }
    view = "overview";
    applyView();
    renderFloor(mapFloor);
    overview.show(data);
  }
  async function build() {
    if (!ready || building || mode === "recover" || !from.value || !to.value) return;
    const version = ++generation,
      start = from.value,
      end = to.value;
    const request = { from: start, to: end, mode: preference.value };
    const startName = pointName(points.get(start)),
      endName = pointName(points.get(end));
    building = true;
    controls();
    status.textContent = "Расчёт маршрута…";
    quickStatus.textContent = status.textContent;
    try {
      const data = await get(
        `/api/routes/preview?${new URLSearchParams(request)}`,
      );
      if (version !== generation) return;
      mode = null;
      mapStart = null;
      map.clearStart();
      instructions(data);
      routeRequest = request;
      status.textContent =
        data.status === "already_there"
          ? "Начало и конец совпадают."
          : `${startName} → ${endName}.` +
            (data.segments.some(isOutdoor) ? " Часть пути проходит по улице." : "");
      pickStatus.textContent =
        "Маршрут построен. Если вы сбились с пути, нажмите «Я потерялся».";
      quickStatus.textContent = data.status === "already_there"
        ? status.textContent
        : "Маршрут построен.";
    } catch (error) {
      if (version === generation) {
        status.textContent =
          error.message + (route ? " Прежний маршрут сохранён." : "");
        quickStatus.textContent = status.textContent;
        pickStatus.textContent =
          "Не удалось построить маршрут. Можно повторить выбор.";
      }
    } finally {
      if (version === generation) {
        building = false;
        controls();
      }
    }
  }
  function clear() {
    const restoreFloor = stepLoading;
    stepLoading = false;
    ++generation;
    ++stepGeneration;
    route = null;
    routeRequest = null;
    building = false;
    mode = null;
    mapStart = null;
    from.value = to.value = "";
    syncQuickFields();
    map.clearRoute();
    map.clearStart();
    overview.clear();
    view = "steps";
    applyView();
    $("route-steps").hidden = true;
    $("step-list").replaceChildren();
    status.textContent = "Выберите начало и конец маршрута.";
    pickStatus.textContent =
      "Нажмите «Выбрать маршрут», затем начало А и конец Б на карте.";
    controls();
    if (restoreFloor) showFloor(returnFloor).catch((error) => { status.textContent = error.message; });
  }
  function handleMapClick(id) {
    if (!mode) return false;
    if (building) return true;
    if (!canChoose(id)) {
      (mode === "recover" ? lostStatus : pickStatus).textContent =
        "Для этого объекта нет точки маршрута. Выберите помещение.";
      return true;
    }
    if (mode === "recover") {
      lostResults.value = id;
      selectRecoveryStart(id);
      return true;
    }
    const room = points.get(id);
    if (mode === "from") {
      from.value = id;
      to.value = "";
      syncQuickFields();
      mapStart = room;
      mode = "to";
      map.markStart(room.source_id);
      pickStatus.textContent =
        "Начало А выбрано. Нажмите конец Б; этаж можно переключить.";
    } else {
      to.value = id;
      mode = null;
      syncQuickFields();
      controls();
      build();
    }
    return true;
  }
  async function setRoom(room) {
    if (stepLoading) await showFloor(room.floor);
    if (route) browse();
  }
  async function chooseEndpoint(room, endpoint) {
    if (!canChoose(room.id)) return;
    (endpoint === "from" ? from : to).value = room.id;
    draftChanged();
    return build();
  }
  for (const field of quickFields) {
    const { select, input, results, count } = field;
    input.addEventListener("focus", () => input.select());
    input.addEventListener("input", () => {
      const matches = matchingPoints(input.value);
      results.replaceChildren();
      results.hidden = matches.length === 0;
      count.hidden = !input.value.trim();
      count.textContent = count.hidden ? "" : `Найдено: ${matches.length}`;
      quickStatus.textContent = "";
      for (const point of matches) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "room-button";
        button.textContent = pointLabel(point);
        button.addEventListener("click", () => {
          select.value = point.id;
          draftChanged();
          const missing = quickFields.find(({ select }) => !select.value);
          if (!missing) {
            input.focus();
            return build();
          }
          quickStatus.textContent = missing.select === from
            ? "Выберите помещение рядом с вами."
            : "Выберите, куда идти.";
          missing.input.focus();
        });
        item.append(button);
        results.append(item);
      }
    });
  }
  preference.addEventListener("change", () => {
    if (!mode) return build();
  });
  $("map-territory").addEventListener("click", async () => {
    browse();
    const version = ++stepGeneration;
    try {
      if (mapFloor !== 1 || mapEnvironment !== "combined" || !map.svg) {
        stepLoading = true;
        if (!(await showFloor(1)) || version !== stepGeneration) return;
      }
      map.reset();
      $("map-status").textContent = "Общий план · помещения первого этажа и дорожки между шестью дверями.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      if (version === stepGeneration) stepLoading = false;
    }
  });
  $("map-clear-route").addEventListener("click", clear);
  $("view-overview").addEventListener("click", () => {
    if (!route) return;
    ++stepGeneration;
    view = "overview";
    applyView();
  });
  $("view-steps").addEventListener("click", () => showStep(activeStep));
  $("previous-step").addEventListener("click", () => showStep(activeStep - 1));
  $("next-step").addEventListener("click", () => showStep(activeStep + 1));
  lostButton.addEventListener("click", () => {
    if (!ready || building) return;
    browse();
    mode = "recover";
    lostSearch.value = "";
    searchRecoveryPoints();
    lostSearch.focus();
  });
  lostSearch.addEventListener("input", searchRecoveryPoints);
  lostResults.addEventListener("change", () => selectRecoveryStart(lostResults.value));
  $("lost-map").addEventListener("click", () => {
    browse();
    lostStatus.textContent = "Нажмите на помещение рядом с вами. При необходимости переключите этаж.";
    $("map-host").focus();
  });
  $("lost-cancel").addEventListener("click", () => {
    closeRecovery();
    lostButton.focus();
  });
  lostConfirm.addEventListener("click", () => {
    if (mode !== "recover" || !mapStart || building) return;
    from.value = mapStart.id;
    if (routeRequest) {
      to.value = routeRequest.to;
      preference.value = routeRequest.mode;
    }
    closeRecovery();
    syncQuickFields();
    lostButton.focus();
    if (to.value) return build();
    status.textContent = "Новое начало установлено. Выберите, куда идти.";
  });
  pick.addEventListener("click", () => {
    if (route || !ready || building) return;
    mode = mode ? null : "from";
    mapStart = null;
    map.clearStart();
    pickStatus.textContent = mode
      ? "Нажмите начальное помещение А на карте."
      : "Выбор на карте отменён.";
    controls();
  });
  try {
    const areas = await get("/api/navigation/areas");
    const groups = await Promise.all(
      areas.map((a) =>
        get(`/api/route-points?floor=${a.floor}&wing=${a.wing}`),
      ),
    );
    points = new Map(groups.flat().map((p) => [p.id, p]));
    ready = true;
    setEnvironment(initialFloor === 1 ? "combined" : "indoor");
    clear();
    if (initialStartId !== null) {
      if (canChoose(initialStartId)) {
        from.value = initialStartId;
        syncQuickFields();
        status.textContent = "Начальная точка из QR-ссылки установлена. Выберите, куда идти.";
        quickStatus.textContent = status.textContent;
      } else {
        status.textContent = "Начальная точка из QR-ссылки не найдена или недоступна для маршрута. Выберите начало вручную.";
        quickStatus.textContent = status.textContent;
      }
    }
  } catch (error) {
    status.textContent = error.message;
    controls();
  }
  return {
    clear,
    setRoom,
    canChoose,
    chooseEndpoint,
    handleMapClick,
    onFloorLoaded,
    browse,
  };
}
