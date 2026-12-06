import { startLocalBrainServer } from "./server.mjs";

const host = process.env.AMOEBA_BRAIN_HOST || "127.0.0.1";
const port = Number(process.env.AMOEBA_BRAIN_PORT || 48621);

const brain = await startLocalBrainServer({ host, port });
console.log(`Amoeba OSS Local Brain listening on ${brain.url}`);

const shutdown = async () => {
  await brain.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
