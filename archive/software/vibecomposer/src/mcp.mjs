const TOOLS = [
  { name: "ccon_status", description: "键盘是否在线，以及写入是否已允许。" },
  { name: "ccon_react", description: "设置右侧键区在窗口里的状态色。不发送灯效命令。" },
  { name: "ccon_say", description: "把短句留在本机。不写到键盘上。" },
  { name: "ccon_light", description: "在窗口里点亮右侧这一组里的一颗键。不发送 D6 或 D8。" },
];

export function handleMcp(app, message, actions) {
  if (message.method === "tools/list") return result(message.id, { tools: TOOLS });
  if (message.method !== "tools/call") return error(message.id, "UNKNOWN_METHOD");
  try {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    let payload;
    if (name === "ccon_status") payload = actions.status();
    else if (name === "ccon_react") payload = actions.react(args.mode);
    else if (name === "ccon_say") payload = actions.say(args.text);
    else if (name === "ccon_light") payload = actions.light(args.key, args.color);
    else return error(message.id, "UNKNOWN_TOOL");
    return result(message.id, payload);
  } catch (cause) {
    return error(message.id, cause.code ?? "ERROR", cause.message);
  }
}

function result(id, payload) {
  return { jsonrpc: "2.0", id, result: payload };
}

function error(id, code, message = code) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
