const OVERLAYS = {
  "yes-no": { home: "Yes", end: "No" },
  "skip-switch": { pgup: "Switch", pgdn: "Skip" },
  both: { home: "Yes", end: "No", pgup: "Switch", pgdn: "Skip" },
};

export function decisionOverlay(question) {
  if (!question) return {};
  const overlay = OVERLAYS[question];
  if (!overlay) {
    const error = new Error("未知的提问类型。");
    error.code = "UNKNOWN_QUESTION";
    throw error;
  }
  return { ...overlay };
}

export function keysForQuestion(question) {
  const base = { home: "Home", end: "End", pgup: "PgUp", pgdn: "PgDn" };
  return { ...base, ...decisionOverlay(question) };
}
