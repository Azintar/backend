import { createServer } from "node:net";

export interface RequiredPort {
  name: string;
  host: string;
  port: number;
  change: string;
}

function isFree({ host, port }: RequiredPort): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else reject(error);
    });
    probe.listen({ host, port }, () => probe.close(() => resolve(true)));
  });
}

export async function assertPortsFree(ports: RequiredPort[]): Promise<void> {
  for (const required of ports) {
    if (await isFree(required)) continue;
    throw new Error(
      `${required.name} port ${required.port} on ${required.host} is already in use. ${required.change}`,
    );
  }
}
