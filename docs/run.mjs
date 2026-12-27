// Runs one compiled version of the program once on `input` and returns its output lines.
// stdin and stdout are files in Emscripten's in-memory file system, so the C code
// reads and writes in blocks with its usual stdio calls, as it would from a shell:
//   ./fs < input > output
// The program reads until "exit" or the end of the input.

export async function runProgram(createModule, wasmModule, input) {
  const module = await createModule({
    noInitialRun: true,
    print: () => {},
    printErr: () => {},
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(wasmModule, imports).then((instance) => done(instance, wasmModule));
      return {};
    },
  });

  const { FS } = module;
  FS.writeFile("/input", input);
  FS.close(FS.streams[0]);
  FS.open("/input", "r"); // takes descriptor 0, the lowest free one
  FS.close(FS.streams[1]);
  FS.open("/output", "w"); // descriptor 1

  try {
    module.callMain([]);
  } catch (error) {
    if (error?.name !== "ExitStatus") throw error;
  }

  const text = new TextDecoder("latin1").decode(FS.readFile("/output"));
  const lines = text.split("\n");
  lines.pop(); // after the last newline
  return { lines };
}
