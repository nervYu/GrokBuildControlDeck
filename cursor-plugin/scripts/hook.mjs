import { HOST, assertSafeReply, replyFor } from "../shared/contract.mjs";
import { freshRecord, instanceHome, portForParent, readInstanceRecords, readPidRecord } from "../shared/instance.mjs";

const raw = await new Promise((resolve, reject) => {
  const chunks = [];
  process.stdin.on("data", (chunk) => chunks.push(chunk));
  process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  process.stdin.on("error", reject);
});

let eventName = "";
let event = null;
try {
  event = JSON.parse(raw || "{}");
  eventName = event.hook_event_name ?? "";
} catch {
  event = null;
}

const reply = assertSafeReply(event ? replyFor(eventName) : { continue: true });
process.stdout.write(JSON.stringify(reply));

function endpoint() {
  const home = instanceHome();
  const now = Date.now();
  const direct = readPidRecord(home, process.ppid);
  if (direct && freshRecord(direct, now)) {
    return `http://${HOST}:${direct.port}`;
  }
  const found = portForParent({
    ppid: process.ppid,
    cursorPid: Number(process.env.CCDECK_CURSOR_PID || 0),
    files: readInstanceRecords(home),
    now,
  });
  if (!found?.port) return "";
  return `http://${HOST}:${found.port}`;
}

if (event) {
  const target = endpoint();
  if (!target) process.stderr.write("ccdeck hook 没有找到同一父进程的端口\n");
  else {
    try {
      await fetch(`${target}/event`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(300),
      });
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
    }
  }
}
