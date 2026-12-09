"use strict";
// Loaded before any application imports in the fixed local runtime probe.
// A transport attempt is a failed check, not an error a provider may swallow.
const deny = () => {
  process.stderr.write("BWB_OFFLINE_NETWORK_DENIED\n");
  process.exit(86);
};
require("node:net").Socket.prototype.connect = deny;
require("node:tls").connect = deny;
require("node:dgram").createSocket = deny;
require("node:http").request = deny;
require("node:http").get = deny;
require("node:https").request = deny;
require("node:https").get = deny;
require("node:http2").connect = deny;
globalThis.fetch = deny;
const dns = require("node:dns");
for (const key of Object.keys(dns)) {
  if (/^(lookup|resolve|reverse)/.test(key) && typeof dns[key] === "function") dns[key] = deny;
}
for (const key of Object.keys(dns.promises)) {
  if (typeof dns.promises[key] === "function") dns.promises[key] = deny;
}
require("node:module").syncBuiltinESMExports();
