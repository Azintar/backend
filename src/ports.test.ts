import { createServer, type AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { assertPortsFree } from "./ports.js";

it("names the occupied port and how to change it", async () => {
  const busy = createServer();
  await new Promise<void>((resolve) => busy.listen(0, "127.0.0.1", resolve));
  const { port } = busy.address() as AddressInfo;
  const required = [
    { name: "API", host: "127.0.0.1", port, change: "Set PORT." },
  ];

  await expect(assertPortsFree(required)).rejects.toThrow(
    `API port ${port} on 127.0.0.1 is already in use. Set PORT.`,
  );
  await new Promise((resolve) => busy.close(resolve));
  await expect(assertPortsFree(required)).resolves.toBeUndefined();
});
