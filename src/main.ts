import "./styles.css";
import { mountTerminal } from "./TerminalView";

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("#app element missing from index.html");

mountTerminal(app).catch((err: unknown) => {
  console.error(err);
  app.textContent = `Failed to start the terminal: ${String(err)}`;
});
