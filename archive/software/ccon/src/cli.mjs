if (process.argv[2] === "probe" || process.argv[2] === "serve") {
  console.error("probe 和 serve 已退出使用路径。请在 software/vibecomposer 执行 npm start。probe 不会再改写 hardware/air100-probe.json。");
  process.exit(1);
}
console.error("用法已改为启动 VibeComposer。");
process.exit(2);
