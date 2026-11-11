import { clearQuestion, light, react, say, setQuestion, status } from "./session.mjs";

const TOOLS = [
  { name: "ccon_status", description: "键盘是否在线，以及写入是否已允许。" },
  { name: "ccon_react", description: "设置右侧键区的语义状态色。" },
  { name: "ccon_say", description: "把短句留在本机。这一版不写到键盘上。" },
  { name: "ccon_light", description: "点亮右侧这一组里的一颗键。" },
];

export function handleMcp(session, message) {
  if (message.method === "tools/list") {
    return result(message.id, { tools: TOOLS });
  }
  if (message.method !== "tools/call") {
    return error(message.id, "UNKNOWN_METHOD");
  }
  try {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    let payload;
    if (name === "ccon_status") payload = status(session);
    else if (name === "ccon_react") payload = react(session, args.mode);
    else if (name === "ccon_say") payload = say(session, args.text);
    else if (name === "ccon_light") payload = light(session, args.key, args.color);
    else if (name === "ccon_question") payload = args.question ? setQuestion(session, args.question) : clearQuestion(session);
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
