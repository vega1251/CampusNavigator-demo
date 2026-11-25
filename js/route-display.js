// Геометрия отображения отделена от координат и стоимости исходного графа.
export const routePoints = (segment) => segment.display_points || segment.points;
export const mapEnvironment = (segment) => segment.floor === 1 ? "combined" : "indoor";

export function displaySegments(route) {
  const groups = [];
  for (const [index, segment] of route.segments.entries()) {
    const previous = groups.at(-1);
    const points = routePoints(segment);
    if (segment.floor === 1 && previous?.segment.floor === 1) {
      const last = previous.segment.points.at(-1);
      const skip = last && points[0] && last[0] === points[0][0] && last[1] === points[0][1];
      previous.segment.points.push(...points.slice(skip ? 1 : 0));
      previous.segment.wings = [...new Set([...previous.segment.wings, ...segment.wings])];
      previous.indices.push(index);
      previous.lastIndex = index;
    } else {
      groups.push({ segment: { ...segment, points: [...points], wings: [...segment.wings] }, index,
                    lastIndex: index, indices: [index] });
    }
  }
  return groups;
}
