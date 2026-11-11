export function verifyRestore(backup, readback) {
  const ok = stable(backup) === stable(readback);
  return {
    ok,
    writeAllowed: false,
    reason: ok ? "RESTORED" : "RESTORE_READBACK_MISMATCH",
  };
}

function stable(value) {
  return JSON.stringify(value);
}
