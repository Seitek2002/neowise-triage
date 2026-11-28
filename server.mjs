import { createApp } from "./app.mjs";

const port = Number(process.env.PORT || 3000);
const server = await createApp({
  log: (reason) => console.warn(`[triage] manual_review: ${reason}`),
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Откройте http://127.0.0.1:${port}`);
});
