// Stand-in for the Mac helper (MacHost/main.swift): relays each request from Chrome to a stand-in app over a Unix
// socket, one at a time, and gives up after the same kinds of waits as UnixSocketRelay.swift.
import net from "node:net";

// `build` is the app version this helper was installed with; the app takes no request from another version's helper.
const [, , socketPath, timeoutMs, questionsTimeoutMs, build] = process.argv;

const frame = (body) => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([size, body]);
};

function onFrames(stream, handle) {
  let waiting = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    waiting = Buffer.concat([waiting, chunk]);
    while (waiting.length >= 4 && waiting.length >= 4 + waiting.readUInt32LE(0)) {
      const end = 4 + waiting.readUInt32LE(0);
      handle(waiting.subarray(4, end));
      waiting = waiting.subarray(end);
    }
  });
}

function askApp(body) {
  const request = JSON.parse(body);
  return new Promise((resolve) => {
    const fail = (code, message) => {
      resolve(Buffer.from(JSON.stringify({ type: "error", code, message })));
      socket.destroy();
    };
    const offline = () => fail("app_offline", "Open Prefill on your Mac");
    const socket = net.connect(socketPath, () => socket.write(frame(Buffer.from(JSON.stringify({ ...request, build })))));
    socket.setTimeout(Number(request.type === "resolveQuestions" ? questionsTimeoutMs : timeoutMs), () => fail("timeout", "Prefill took too long to answer"));
    socket.on("error", offline);
    socket.on("close", offline);
    onFrames(socket, (reply) => {
      resolve(reply);
      socket.destroy();
    });
  });
}

let last = Promise.resolve();
onFrames(process.stdin, (body) => {
  last = last.then(async () => void process.stdout.write(frame(await askApp(body))));
});
process.stdin.on("end", () => process.exit(0));
