// Asks Windows to leave in memory what a program uses now. When memory is full,
// Windows moves programs that nobody used for a minute out to the disk. Bringing
// back speech took 5 to 119 seconds there.
function keepInMemory(pid, ffi = require("koffi")) {
  const kernel = ffi.load("kernel32.dll");
  const open = kernel.func("void *OpenProcess(uint32_t, int, uint32_t)");
  const usage = kernel.func(
    "int K32GetProcessMemoryInfo(void *, void *, uint32_t)",
  );
  const limit = kernel.func(
    "int SetProcessWorkingSetSizeEx(void *, size_t, size_t, uint32_t)",
  );
  const close = kernel.func("int CloseHandle(void *)");
  // Only to change this limit and to read how much memory it uses.
  const program = open(0x0100 | 0x1000, 0, pid);
  if (!program) return false;
  try {
    const counters = Buffer.alloc(72);
    counters.writeUInt32LE(counters.length);
    if (!usage(program, counters, counters.length)) return false;
    const used = Number(counters.readBigUInt64LE(16));
    // A firm minimum. It can still use more than the second number.
    return !!limit(program, used, used * 2, 0x1 | 0x8);
  } finally {
    close(program);
  }
}
module.exports = { keepInMemory };
