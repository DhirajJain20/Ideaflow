import { env } from "./env.js";
import { app } from "./app.js";

app.listen(env.API_PORT, () => {
  console.log(`[mirro/server] Listening on http://localhost:${env.API_PORT}`);
});

export { app };
