import { systemClock } from "./clock.js";
import { createAppServer } from "./server.js";

const port = Number(process.env.PORT ?? 3000);
const { server } = createAppServer({ clock: systemClock });

server.listen(port, "127.0.0.1", () => {
  console.log(`Pulse backend listening on http://127.0.0.1:${port}`);
});
