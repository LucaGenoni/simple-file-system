// Web worker: one fresh copy of the chosen version for every run, so a run that never
// ends can be stopped by terminating the worker without freezing the page.
import { runProgram } from "./run.mjs";

const versions = new Map();

function load(version) {
  if (!versions.has(version)) {
    versions.set(version, Promise.all([
      import(`./fs${version}.mjs`).then((m) => m.default),
      WebAssembly.compileStreaming(fetch(new URL(`./fs${version}.wasm`, import.meta.url))),
    ]));
    // A failed download is tried again at the next command.
    versions.get(version).catch(() => versions.delete(version));
  }
  return versions.get(version);
}

onmessage = async ({ data }) => {
  try {
    const [createModule, wasm] = await load(data.version);
    postMessage({ id: data.id, ready: true });
    const result = await runProgram(createModule, wasm, data.input);
    postMessage({ id: data.id, ...result });
  } catch (error) {
    postMessage({ id: data.id, error: String(error) });
  }
};
