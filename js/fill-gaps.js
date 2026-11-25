// Визуальные заплатки до ближайшей стены; исходные контуры и зоны нажатий не меняются.
const EPS = 0.001;
const MAX_GAP = 8;

export function linearSegments(value) {
  if (/[^\d\s.,eE+\-MLHVZmlhvz]/.test(value)) return [];
  const tokens = value.match(/[MLHVZmlhvz]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) || [];
  const edges = [];
  let index = 0, command = null, current = [0, 0], origin = null;
  while (index < tokens.length) {
    if (/^[MLHVZ]$/i.test(tokens[index])) {
      command = tokens[index++];
      if (command.toUpperCase() === "Z") {
        if (origin && current.some((v, i) => v !== origin[i])) edges.push([current, origin]);
        current = origin;
        command = null;
        continue;
      }
    }
    if (!command) return [];
    const kind = command.toUpperCase(), relative = command !== kind;
    const count = kind === "M" || kind === "L" ? 2 : 1;
    const args = tokens.slice(index, index + count).map(Number);
    if (args.length !== count || args.some((v) => !Number.isFinite(v))) return [];
    index += count;
    const next = [...current];
    if (kind === "M" || kind === "L") {
      for (let i = 0; i < 2; i++) next[i] = args[i] + (relative ? current[i] : 0);
    } else {
      const axis = kind === "H" ? 0 : 1;
      next[axis] = args[0] + (relative ? current[axis] : 0);
    }
    if (kind === "M") {
      origin = next;
      command = relative ? "l" : "L";
    } else edges.push([current, next]);
    current = next;
  }
  return edges;
}

export function gapPath(edges, walls) {
  const area = edges.reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0);
  if (!area) return "";
  const patches = [];
  const polygon = (points) => {
    const signedArea = points.reduce((sum, a, i) => {
      const b = points[(i + 1) % points.length];
      return sum + a[0] * b[1] - b[0] * a[1];
    }, 0);
    if (signedArea < 0) points.reverse();
    patches.push(points.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join("") + "Z");
  };
  const sides = edges.map(([a, b]) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < EPS) return null;
    const tangent = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const normal = [tangent[1] * Math.sign(area), -tangent[0] * Math.sign(area)];
    const coordinates = (p) => [
      (p[0] - a[0]) * tangent[0] + (p[1] - a[1]) * tangent[1],
      (p[0] - a[0]) * normal[0] + (p[1] - a[1]) * normal[1],
    ];
    const point = (along, across) => [a[0] + along * tangent[0] + across * normal[0],
                                     a[1] + along * tangent[1] + across * normal[1]];
    const candidates = [];
    for (const [c, d] of walls) {
      const [tc, gc] = coordinates(c), [td, gd] = coordinates(d);
      if (Math.abs(td - tc) < EPS || Math.abs((gd - gc) / (td - tc)) > 0.03) continue;
      const start = Math.max(0, Math.min(tc, td)), end = Math.min(length, Math.max(tc, td));
      if (end - start <= EPS) continue;
      const gap = (at) => gc + (gd - gc) * (at - tc) / (td - tc);
      if (Math.max(gap(start), gap(end)) <= EPS || Math.min(gap(start), gap(end)) > MAX_GAP) continue;
      const cuts = [];
      if (Math.abs(gd - gc) > EPS) {
        for (const limit of [0, MAX_GAP]) {
          const at = tc + (limit - gc) * (td - tc) / (gd - gc);
          if (at > start && at < end) cuts.push(at);
        }
      }
      candidates.push({ gap, start, end, cuts });
    }
    const nearest = (at) => candidates.filter((c) => c.start <= at + EPS && c.end >= at - EPS
      && c.gap(at) > EPS && c.gap(at) <= MAX_GAP)
      .sort((a, b) => a.gap(at) - b.gap(at))[0];
    const stops = [...new Set([0, length, ...candidates.flatMap((c) => [c.start, c.end, ...c.cuts])])].sort((a, b) => a - b);
    for (let i = 1; i < stops.length; i++) {
      const start = stops[i - 1], end = stops[i];
      const wall = nearest((start + end) / 2);
      if (!wall || end - start <= EPS) continue; // Проём стены остаётся открытым.
      // Небольшое перекрытие убирает шов сглаживания на стыке заливок.
      polygon([point(start - 0.15, -0.2), point(end + 0.15, -0.2),
               point(end + 0.15, Math.max(0, wall.gap(end)) + 0.15),
               point(start - 0.15, Math.max(0, wall.gap(start)) + 0.15)]);
    }
    return { normal, nearest, length, a, b };
  });
  // Закрываем углы, включая скошенные и слегка наклонённые стороны исходного плана.
  for (let i = 0; i < sides.length; i++) {
    const first = sides[i], second = sides[(i + 1) % sides.length];
    if (!first || !second || first.b.some((v, j) => Math.abs(v - second.a[j]) > EPS)) continue;
    const corner = first.b;
    const wallA = first.nearest(first.length), wallB = second.nearest(0);
    if (!wallA || !wallB) continue;
    const [nx, ny] = first.normal, [mx, my] = second.normal;
    const determinant = nx * my - ny * mx;
    if (Math.abs(determinant) < EPS) continue;
    const a = wallA.gap(first.length) + 0.15, b = wallB.gap(0) + 0.15;
    const dx = (a * my - ny * b) / determinant, dy = (nx * b - a * mx) / determinant;
    if (Math.hypot(dx, dy) > MAX_GAP * 3) continue;
    polygon([[corner[0] - (nx + mx) * 0.2, corner[1] - (ny + my) * 0.2],
             [corner[0] + nx * a, corner[1] + ny * a], [corner[0] + dx, corner[1] + dy],
             [corner[0] + mx * b, corner[1] + my * b]]);
  }
  return patches.join(" ");
}

export function closeFillGaps(svg) {
  const paths = [...svg.querySelectorAll("path")];
  const walls = paths.filter((p) => !p.classList.contains("auditorium") && p.getAttribute("fill")?.toLowerCase() === "#1f4b99")
    .flatMap((p) => linearSegments(p.getAttribute("d") || ""));
  for (const target of paths) {
    if (!target.classList.contains("auditorium") && target.getAttribute("fill")?.toLowerCase() !== "#d1d1d1") continue;
    const style = getComputedStyle(target);
    if (style.fill === "none" || (style.stroke !== "none" && Number.parseFloat(style.strokeWidth) > 0)) continue;
    const geometry = gapPath(linearSegments(target.getAttribute("d") || ""), walls);
    if (!geometry) continue;
    const patch = document.createElementNS("http://www.w3.org/2000/svg", "path");
    patch.setAttribute("class", "room-fill-patches");
    patch.setAttribute("d", geometry);
    patch.setAttribute("fill", style.fill);
    patch.setAttribute("pointer-events", "none");
    patch.setAttribute("aria-hidden", "true");
    target.before(patch);
  }
}
