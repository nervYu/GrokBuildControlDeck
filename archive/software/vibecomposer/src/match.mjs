const HID_USAGE = {
  home: 0x4a,
  pgup: 0x4b,
  del: 0x4c,
  end: 0x4d,
  pgdn: 0x4e,
  num: 0x53,
  slash: 0x54,
  star: 0x55,
  minus: 0x56,
  plus: 0x57,
  enter: 0x58,
  1: 0x59,
  2: 0x5a,
  3: 0x5b,
  4: 0x5c,
  5: 0x5d,
  6: 0x5e,
  7: 0x5f,
  8: 0x60,
  9: 0x61,
  0: 0x62,
};

export function matchCluster(words, columns = 18) {
  const indices = {};
  for (const [name, usage] of Object.entries(HID_USAGE)) {
    const hits = [];
    words.forEach((word, index) => {
      if (word === usage) hits.push(index);
    });
    if (hits.length === 1) indices[name] = hits[0];
  }
  if (words.length >= 2) {
    const rotate = words.length - 2;
    const press = words.length - 1;
    if (!Object.values(indices).includes(rotate) && !Object.values(indices).includes(press)) {
      indices.knobRotate = rotate;
      indices.knob = press;
    }
  }
  return placeClusterDel(words, indices, columns);
}

function placeClusterDel(words, indices, columns) {
  if (!Number.isInteger(indices[0]) || !Number.isInteger(indices[3])) return indices;
  const index = Math.floor(indices[0] / columns) * columns + (indices[3] % columns);
  if (words[index] === 0x63 || words[index] === 0x4c) indices.del = index;
  return indices;
}

export function selectFnLayer(layers, activeLayer) {
  const active = layers[activeLayer];
  if (!active) return null;
  const order = [activeLayer + 1, 5, 1].filter((layer, index, list) => list.indexOf(layer) === index);
  for (const layer of order) {
    const candidate = layers[layer];
    if (!candidate || candidate.length !== active.length || layer === activeLayer) continue;
    if (candidate.some((word, index) => word !== active[index])) return layer;
  }
  return null;
}
