export function discoverLatch(layers, indices, fnLayer) {
  if (!Number.isInteger(indices?.num) || !Number.isInteger(fnLayer)) return null;
  const fnWord = layers[fnLayer]?.[indices.num];
  const baseWord = layers[4]?.[indices.num];
  if (!Number.isInteger(fnWord) || fnWord === baseWord) return null;
  if ((fnWord & 0xff00) === 0) return null;
  return { combo: ["Fn", "Num"], opcode: fnWord, fnLayer, index: indices.num };
}
