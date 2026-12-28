import { lookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import type { Notifier, PairedApprover } from "@okayed/core";

/**
 * Fetching addresses that people typed in: an approver app's wake URL, an identity provider they trust. Anyone who can
 * sign up can name one, and this server may sit inside a private network, so only public addresses are reached. The
 * check is on the address the connection really uses, so a name that resolves somewhere private is refused too.
 */
const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
// Everything outside 2000::/3 is private, local or reserved; inside it, 6to4 and Teredo can wrap an IPv4 address.
const PUBLIC6 = new BlockList();
PUBLIC6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) PRIVATE.addSubnet(net, bits, "ipv6");

export function isPublic(address: string): boolean {
  const v = isIP(address);
  if (v === 4) return !PRIVATE.check(address, "ipv4");
  if (v === 6) return PUBLIC6.check(address, "ipv6") && !PRIVATE.check(address, "ipv6");
  return false;
}

const publicOnly: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (e, found) => {
    if (e) return done(e, "", 4);
    const ok = found.filter((a) => isPublic(a.address));
    if (!ok.length) return done(new Error(`${host} isn't a public address`), "", 4);
    if (options.all) return done(null, ok as never);
    done(null, ok[0]!.address, ok[0]!.family);
  });
};

const MAX = 1024 * 1024;

/** A small `fetch`: no redirects, ten seconds, a megabyte. `allowPrivate` is the operator's to give. */
export function outboundFetch(allowPrivate: boolean): typeof fetch {
  return (input, init) =>
    new Promise((resolve, reject) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (!allowPrivate && isIP(host) && !isPublic(host)) return reject(new Error(`${host} isn't a public address`));
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
      const send = url.protocol === "https:" ? httpsRequest : httpRequest;
      const req = send(url, { method: init?.method ?? "GET", headers, signal: AbortSignal.timeout(10_000), ...(allowPrivate ? {} : { lookup: publicOnly }) }, (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX) res.destroy(new Error("the answer is too large"));
          else chunks.push(c);
        });
        res.on("error", reject);
        res.on("end", () => {
          const status = res.statusCode ?? 502;
          const empty = status === 204 || status === 205 || status === 304;
          resolve(new Response(empty ? null : Buffer.concat(chunks), { status }));
        });
      });
      req.on("error", reject);
      req.end(typeof init?.body === "string" ? init.body : undefined);
    });
}

/** Wakes a paired approver app with an empty POST, tried three times, without holding up the request that caused it. */
export class DirectNotifier implements Notifier {
  readonly name = "direct";
  private readonly fetch: typeof fetch;
  constructor(f: typeof fetch) {
    this.fetch = f;
  }
  async notify(approver: PairedApprover): Promise<void> {
    if (approver.wake) void this.wake(approver.wake);
  }
  private async wake(url: string): Promise<void> {
    for (const wait of [1000, 5000, 0]) {
      try {
        if ((await this.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).ok) return;
      } catch {
        // Tried again below; the app also polls.
      }
      if (wait) await new Promise((r) => setTimeout(r, wait).unref());
    }
  }
}
