// Пользователь подтвердил открытость и непрерывность групп, кроме О-4.
export const stairGroups = [
  { sourceId: "200", code: "О-1", wing: "main", floors: [1, 2, 3] },
  { sourceId: "201", code: "О-2", wing: "main", floors: [-1, 1, 2, 3, 4] },
  { sourceId: "202", code: "О-3", wing: "main", floors: [1, 2, 3, 4] },
  { sourceId: "206", code: "О-4", wing: "main", floors: [-1] },
  { sourceId: "203", code: "Л-1", wing: "lab", floors: [1, 2, 3] },
  { sourceId: "204", code: "Л-2", wing: "lab", floors: [1, 2, 3] },
  { sourceId: "205", code: "Л-3", wing: "lab", floors: [1, 2, 3] },
  { sourceId: "local-canteen-stair", code: "С-1", wing: "lab", floors: [1, 2] },
];

export function stairGroup(room) {
  if (room.kind !== "Лестница") return null;
  return (
    stairGroups.find(
      (group) =>
        group.sourceId === room.source_id && group.floors.includes(room.floor),
    ) || null
  );
}
