// Pins every Docker Hub base image in the Containerfile to the digest its tag has now.
// Run again to take newer base images, then review the change and let CI build it.
import { readFileSync, writeFileSync } from "node:fs";

const FROM = /^(FROM docker\.io\/library\/([a-z]+):([\w.-]+))(?:@sha256:[0-9a-f]{64})?/gm;
const ACCEPT = "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json";

async function digestOf(name, tag) {
  const auth = await fetch(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/${name}:pull`);
  if (!auth.ok) throw new Error(`no token for ${name}: ${auth.status}`);
  const { token } = await auth.json();
  const res = await fetch(`https://registry-1.docker.io/v2/library/${name}/manifests/${tag}`, {
    method: "HEAD",
    headers: { authorization: `Bearer ${token}`, accept: ACCEPT },
  });
  const digest = res.headers.get("docker-content-digest");
  if (!res.ok || !/^sha256:[0-9a-f]{64}$/.test(digest ?? "")) throw new Error(`no digest for ${name}:${tag}: ${res.status}`);
  return digest;
}

let text = readFileSync("Containerfile", "utf8");
const found = [...text.matchAll(FROM)];
if (!found.length) throw new Error("no base images found in Containerfile");
for (const [whole, line, name, tag] of found) {
  const digest = await digestOf(name, tag);
  text = text.replace(whole, `${line}@${digest}`);
  console.log(`${name}:${tag} -> ${digest}`);
}
writeFileSync("Containerfile", text);
