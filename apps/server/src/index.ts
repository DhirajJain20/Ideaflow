import express, { type Request, type Response } from "express";
import { BOARD_OBJECT_TYPES } from "@mirro/shared";

const app = express();
app.use(express.json());

app.get("/health", (_req: Request, res: Response) => {
  res.status(200).json({
    status: "ok",
    service: "server",
    timestamp: new Date().toISOString(),
  });
});

const rawPort = process.env.API_PORT;
const port = rawPort !== undefined && rawPort !== "" ? Number(rawPort) : 4000;

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`Invalid API_PORT value: ${String(rawPort)}`);
}

app.listen(port, () => {
  console.log(
    `[mirro/server] Listening on http://localhost:${port} (object types: ${BOARD_OBJECT_TYPES.length})`
  );
});

export { app };
