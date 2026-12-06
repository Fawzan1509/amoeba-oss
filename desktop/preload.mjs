import { contextBridge } from "electron";

contextBridge.exposeInMainWorld("amoebaDesktop", {
  isDesktop: true,
  platform: process.platform,
  version: "0.1.53-oss",
});
