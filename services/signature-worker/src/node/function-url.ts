import { MAX_BODY_BYTES, toRequest } from "./http.ts";

/** The parts of a Lambda function URL event (payload format 2.0) that the service uses. */
export interface FunctionUrlEvent {
  rawPath: string;
  rawQueryString: string;
  headers: Record<string, string>;
  body?: string;
  isBase64Encoded: boolean;
  requestContext: { http: { method: string } };
}

export interface FunctionUrlResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

/** Serves a web-standard request handler as an AWS Lambda function URL. */
export function createFunctionUrlHandler(handler: (request: Request) => Promise<Response>, origin: string) {
  return async (event: FunctionUrlEvent): Promise<FunctionUrlResult> => {
    const reply = (statusCode: number, body: string) =>
      ({ statusCode, headers: { "content-type": "text/plain; charset=utf-8" }, body });

    let request: Request;
    try {
      const body = Buffer.from(event.body ?? "", event.isBase64Encoded ? "base64" : "utf8");
      if (body.length > MAX_BODY_BYTES) return reply(413, "Request too large.");
      const query = event.rawQueryString && `?${event.rawQueryString}`;
      request = toRequest(origin, `${event.rawPath}${query}`, event.requestContext.http.method, new Headers(event.headers), body);
    } catch {
      return reply(400, "Bad request.");
    }

    try {
      const response = await handler(request);
      return { statusCode: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
    } catch (error) {
      console.error(error);
      return reply(500, "Internal error.");
    }
  };
}
