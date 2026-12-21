import "./styles.css";
import { startApp } from "./App";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("#app element missing from index.html");

startApp(root).catch((err: unknown) => {
  console.error(err);
  root.textContent = `Failed to start: ${String(err)}`;
});
