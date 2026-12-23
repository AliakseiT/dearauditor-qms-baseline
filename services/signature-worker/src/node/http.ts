import { createServer, type IncomingMessage, type Server } from "node:http";

// The largest legitimate request is a form with a session token and a credential.
export const MAX_BODY_BYTES = 256 * 1024;

/** Serves a web-standard request handler with Node's HTTP server. */
export function createHttpServer(handler: (request: Request) => Promise<Response>, origin: string): Server {
  return createServer(async (incoming, outgoing) => {
    const reply = (status: number, text: string) => {
      outgoing.writeHead(status, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end(text);
    };

    let request: Request;
    try {
      const body = await readBody(incoming);
      if (body === null) return reply(413, "Request too large.");
      request = toRequest(origin, incoming.url ?? "", incoming.method ?? "GET", toHeaders(incoming), body);
    } catch {
      return reply(400, "Bad request.");
    }

    try {
      const response = await handler(request);
      const content = Buffer.from(await response.arrayBuffer());
      outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(content);
    } catch (error) {
      console.error(error);
      reply(500, "Internal error.");
    }
  });
}

async function readBody(incoming: IncomingMessage): Promise<Buffer<ArrayBuffer> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of incoming as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Builds a request on the configured origin. Throws if the target is not a path. */
export function toRequest(
  origin: string, path: string, method: string, headers: Headers, body: Buffer<ArrayBuffer>,
): Request {
  // Joined as text: resolving "//host/path" as a relative URL would change the host.
  if (!path.startsWith("/")) throw new Error("Unsupported request target.");
  const hasBody = method !== "GET" && method !== "HEAD";
  return new Request(`${origin}${path}`, { method, headers, ...(hasBody && { body }) });
}

function toHeaders(incoming: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, values] of Object.entries(incoming.headersDistinct)) {
    for (const value of values ?? []) headers.append(name, value);
  }
  return headers;
}
