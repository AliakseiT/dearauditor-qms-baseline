import { createHash, createHmac } from "node:crypto";

const TIMEOUT_MS = 10_000;

const SERVICES = {
  dynamodb: { target: "DynamoDB_20120810", contentType: "application/x-amz-json-1.0" },
  secretsmanager: { target: "secretsmanager", contentType: "application/x-amz-json-1.1" },
};

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

/**
 * Calls an AWS JSON API with the function's own role. Lambda supplies the
 * region and role credentials as environment variables.
 */
export async function callAws(service: keyof typeof SERVICES, action: string, payload: object): Promise<any> {
  const { target, contentType } = SERVICES[service];
  const region = requireVar("AWS_REGION");
  // AWS_ENDPOINT_URL is the AWS SDKs' own override; tests point it at an emulator.
  const url = new URL(process.env.AWS_ENDPOINT_URL || `https://${service}.${region}.amazonaws.com`);
  const body = JSON.stringify(payload);
  const headers = { "content-type": contentType, "x-amz-target": `${target}.${action}` };
  const credentials = {
    accessKeyId: requireVar("AWS_ACCESS_KEY_ID"),
    secretAccessKey: requireVar("AWS_SECRET_ACCESS_KEY"),
    sessionToken: process.env.AWS_SESSION_TOKEN,
  };
  const response = await fetch(url, {
    method: "POST",
    headers: signedHeaders({ service, region, host: url.host, headers, body, credentials, now: new Date() }),
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`AWS ${service} ${action} failed (${response.status}).`);
  return response.json();
}

/** Signature Version 4 for `POST /` without a query, which is all these APIs use. */
export function signedHeaders(request: {
  service: string;
  region: string;
  host: string;
  headers: Record<string, string>;
  body: string;
  credentials: AwsCredentials;
  now: Date;
}): Record<string, string> {
  const { service, region, credentials } = request;
  const timestamp = request.now.toISOString().replace(/[-:]|\.\d+/g, "");
  const date = timestamp.slice(0, 8);
  const headers: Record<string, string> = {
    ...request.headers,
    "x-amz-date": timestamp,
    ...(credentials.sessionToken && { "x-amz-security-token": credentials.sessionToken }),
  };

  const signed = Object.entries({ ...headers, host: request.host }).sort(([a], [b]) => (a < b ? -1 : 1));
  const signedNames = signed.map(([name]) => name).join(";");
  const canonicalHeaders = signed.map(([name, value]) => `${name}:${value}\n`).join("");
  const canonicalRequest = ["POST", "/", "", canonicalHeaders, signedNames, sha256(request.body)].join("\n");

  const scope = `${date}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", timestamp, scope, sha256(canonicalRequest)].join("\n");
  const key = [date, region, service, "aws4_request"].reduce<string | Buffer>(hmac, `AWS4${credentials.secretAccessKey}`);
  const signature = hmac(key, stringToSign).toString("hex");
  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedNames}, Signature=${signature}`;
  return headers;
}

function requireVar(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required configuration: ${name}`);
  return value;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function hmac(key: string | Buffer, text: string): Buffer {
  return createHmac("sha256", key).update(text).digest();
}
