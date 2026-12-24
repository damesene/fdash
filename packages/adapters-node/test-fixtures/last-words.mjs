// Ends right after its last messages, as the worker of the Rust core does: nothing is left to close.
const COUNT = 50;

let sent = 0;
for (let index = 0; index < COUNT; index += 1) {
  process.send({ type: "word", index }, () => {
    sent += 1;
    if (sent === COUNT) process.reallyExit(0);
  });
}
