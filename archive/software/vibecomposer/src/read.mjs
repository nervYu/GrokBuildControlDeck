import { bytesToWords } from "./s4.mjs";

export async function readLayer(transport, command, layer, keymapKeyCount, key) {
  const layerBytes = keymapKeyCount * 2;
  const bytes = [];
  while (bytes.length < layerBytes) {
    const length = Math.min(56, layerBytes - bytes.length);
    const chunk = await transport.request(command, length, layer * layerBytes + bytes.length, key);
    if (!chunk || chunk.length !== length) {
      const error = new Error("键位层读回不完整。");
      error.code = "LAYER_UNREAD";
      throw error;
    }
    bytes.push(...chunk);
  }
  return bytesToWords(bytes);
}
