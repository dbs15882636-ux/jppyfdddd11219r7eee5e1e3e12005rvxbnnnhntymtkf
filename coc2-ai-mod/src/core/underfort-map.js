(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Coc2AI = root.Coc2AI || {};
    root.Coc2AI.UnderfortMap = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const LAYOUT_VERSION = 1;
  const ENTRY_ROOM_ID = "UF_R8";
  const DEFAULT_RESIDENT_ROOM = "UF_R10";
  const DEFAULT_CAPTIVE_ROOM = "UF_R8";

  const ROOMS = [
    {
      id: "UF_R8",
      source: "WAYFORT_R8",
      name: "Entrance & Holding Cells",
      x: 17,
      y: 8,
      exits: { south: "UF_R10", west: "UF_P8" },
      description:
        "A cool, torchlit stone landing beneath Wayfort's armory and vault. Heavy iron stairs ascend back to Wayfort's dungeon, while reinforced holding cells line the eastern wall.",
    },
    {
      id: "UF_P8",
      source: "WAYFORT_P8",
      name: "Grand Hall",
      x: 15,
      y: 8,
      exits: { north: "UF_P6", south: "UF_P10", east: "UF_R8", west: "UF_N8" },
      description:
        "The vaulted central chamber of the Underfort. Braziers cast warm amber light across carved stone pillars and woven tapestries.",
    },
    {
      id: "UF_P6",
      source: "WAYFORT_P6",
      name: "North Vault Gate",
      x: 15,
      y: 6,
      exits: { south: "UF_P8" },
      description:
        "A fortified northern alcove sealed by heavy oak-and-iron doors, serving as a quiet lookout and supply staging point.",
    },
    {
      id: "UF_R10",
      source: "WAYFORT_R10",
      name: "Living Quarters",
      x: 17,
      y: 10,
      exits: { north: "UF_R8", south: "UF_R12" },
      description:
        "Warmly furnished private chambers tucked away from the main hall, outfitted with plush rugs, cots, wardrobes, and soft lantern light.",
    },
    {
      id: "UF_R12",
      source: "WAYFORT_R12",
      name: "Underfort Kitchen",
      x: 17,
      y: 12,
      exits: { north: "UF_R10", west: "UF_P12" },
      description:
        "A bustling subterranean hearth stocked with root vegetables, dried meats, spice racks, and a simmering cauldron.",
    },
    {
      id: "UF_P10",
      source: "WAYFORT_P10",
      name: "Mess Hall",
      x: 15,
      y: 10,
      exits: { north: "UF_P8", south: "UF_P12" },
      description:
        "Long timber tables and benches fill this communal dining room, where residents gather to share meals, drinks, and rumors.",
    },
    {
      id: "UF_P12",
      source: "WAYFORT_P12",
      name: "Sanctum Chamber",
      x: 15,
      y: 12,
      exits: { north: "UF_P10", east: "UF_R12" },
      description:
        "A spacious audience room beneath the keep's throne, arranged with cushioned seats, maps of Savarra, and a quiet hearth.",
    },
    {
      id: "UF_N8",
      source: "WAYFORT_N8",
      name: "West Foyer",
      x: 13,
      y: 8,
      exits: { south: "UF_N10", east: "UF_P8", west: "UF_L8" },
      description:
        "A clean stone crossroads connecting the Grand Hall to the western galleries and lower storage wings.",
    },
    {
      id: "UF_N10",
      source: "WAYFORT_N10",
      name: "Stone Corridor",
      x: 13,
      y: 10,
      exits: { north: "UF_N8", south: "UF_N12" },
      description:
        "An arched subterranean passage lined with sconce lanterns and alcoves for hanging cloaks and gear.",
    },
    {
      id: "UF_N12",
      source: "WAYFORT_N12",
      name: "Cellar Storage",
      x: 13,
      y: 12,
      exits: { north: "UF_N10", west: "UF_L12" },
      description:
        "Neat rows of crates, ale casks, spare linens, and alchemical shelves fill this dry stone storeroom.",
    },
    {
      id: "UF_L12",
      source: "WAYFORT_L12",
      name: "Training Stockades",
      x: 11,
      y: 12,
      exits: { south: "UF_L14", east: "UF_N12" },
      description:
        "A wide practice room with wooden sparring dummies, weapon racks, and sturdy restraining posts.",
    },
    {
      id: "UF_L14",
      source: "WAYFORT_L14",
      name: "Sunken Courtyard",
      x: 11,
      y: 14,
      exits: { north: "UF_L12", south: "UF_L16", west: "UF_J14" },
      description:
        "A vaulted subterranean atrium lit by crystal glow-lamps, featuring a stone basin fed by a clear underground spring.",
    },
    {
      id: "UF_J14",
      source: "WAYFORT_J14",
      name: "Bath & Side Chamber",
      x: 9,
      y: 14,
      exits: { east: "UF_L14" },
      description:
        "A quiet, steam-warmed side chamber fed by the underground spring, ideal for resting and private conversation.",
    },
    {
      id: "UF_L16",
      source: "WAYFORT_L16",
      name: "South Crypt Gate",
      x: 11,
      y: 16,
      exits: { north: "UF_L14" },
      description:
        "The southernmost dead-end vault of the Underfort, reinforced with thick masonry and heavy iron bars.",
    },
    {
      id: "UF_L8",
      source: "WAYFORT_L8",
      name: "Gallery of Statues",
      x: 11,
      y: 8,
      exits: { east: "UF_N8", west: "UF_J8" },
      description:
        "An echoey hall lined with weathered stone sculptures and quiet alcoves overlooking the western wing.",
    },
    {
      id: "UF_J8",
      source: "WAYFORT_J8",
      name: "Lower Watchtower",
      x: 9,
      y: 8,
      exits: { north: "UF_J6", east: "UF_L8" },
      description:
        "The circular foundation beneath Wayfort's western tower, repurposed as a cozy lounge and study.",
    },
    {
      id: "UF_J6",
      source: "WAYFORT_J6",
      name: "Upper Watchtower Loft",
      x: 9,
      y: 6,
      exits: { south: "UF_J8" },
      description:
        "A secluded circular loft with arrow-slit vents and stacked cushions, offering privacy from the busier halls below.",
    },
  ];

  const ROOM_BY_ID = {};
  for (const r of ROOMS) ROOM_BY_ID[r.id] = r;

  function getRoom(roomId) {
    return ROOM_BY_ID[roomId] || null;
  }

  function listRooms() {
    return ROOMS.map((r) => ({ ...r, exits: { ...r.exits } }));
  }

  function isValidRoom(roomId) {
    return Boolean(ROOM_BY_ID[roomId]);
  }

  function move(currentRoomId, direction) {
    const room = ROOM_BY_ID[currentRoomId];
    if (!room || !room.exits) return null;
    const nextId = room.exits[String(direction || "").toLowerCase()];
    return nextId && ROOM_BY_ID[nextId] ? ROOM_BY_ID[nextId] : null;
  }

  /**
   * Renders a clean inline SVG minimap of the 17-room Underfort.
   * residentsByRoom: { [roomId]: ResidentRecord[] }
   */
  function renderMinimapSvg(currentRoomId, residentsByRoom = {}) {
    const minX = 9;
    const minY = 6;
    const scale = 22;
    const pad = 18;
    const cell = 24;
    const width = (17 - minX) * scale + pad * 2 + cell;
    const height = (16 - minY) * scale + pad * 2 + cell;

    const toPx = (r) => ({
      cx: (r.x - minX) * scale + pad + cell / 2,
      cy: (r.y - minY) * scale + pad + cell / 2,
    });

    const lines = [];
    const seenEdges = new Set();
    for (const r of ROOMS) {
      const p1 = toPx(r);
      for (const targetId of Object.values(r.exits || {})) {
        const key = [r.id, targetId].sort().join("--");
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);
        const t = ROOM_BY_ID[targetId];
        if (!t) continue;
        const p2 = toPx(t);
        lines.push(
          `<line x1="${p1.cx}" y1="${p1.cy}" x2="${p2.cx}" y2="${p2.cy}" stroke="rgba(212,175,55,0.45)" stroke-width="3" />`
        );
      }
    }

    const nodes = [];
    for (const r of ROOMS) {
      const p = toPx(r);
      const isCur = r.id === currentRoomId;
      const count = Array.isArray(residentsByRoom[r.id]) ? residentsByRoom[r.id].length : 0;
      const fill = isCur
        ? "#d4af37"
        : r.id === ENTRY_ROOM_ID
          ? "#2e3d59"
          : count > 0
            ? "#2d4c3e"
            : "#1c2231";
      const stroke = isCur ? "#fff2c2" : "rgba(255,255,255,0.28)";
      const rx = p.cx - cell / 2;
      const ry = p.cy - cell / 2;

      nodes.push(
        `<g data-uf-room="${r.id}" style="cursor:pointer;">` +
          `<title>${r.name}${count ? ` (${count} present)` : ""}</title>` +
          `<rect x="${rx}" y="${ry}" width="${cell}" height="${cell}" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="${isCur ? 2 : 1}" />` +
          (count > 0
            ? `<text x="${p.cx}" y="${p.cy + 4}" text-anchor="middle" font-size="11" font-weight="bold" fill="${isCur ? "#10131b" : "#f4dc9b"}">${count}</text>`
            : isCur
              ? `<circle cx="${p.cx}" cy="${p.cy}" r="3.5" fill="#10131b" />`
              : "") +
          `</g>`
      );
    }

    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" style="display:block;max-width:100%;height:auto;">${lines.join("")}${nodes.join("")}</svg>`;
  }

  return {
    LAYOUT_VERSION,
    ENTRY_ROOM_ID,
    DEFAULT_RESIDENT_ROOM,
    DEFAULT_CAPTIVE_ROOM,
    getRoom,
    listRooms,
    isValidRoom,
    move,
    renderMinimapSvg,
  };
});
