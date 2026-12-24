# Samples a core's processes on Windows for the core benchmark (src/windows-process-tree.ts,
# docs/benchmarks.md "Memory and CPU"). One line in, one line of JSON out, until its input ends:
#
#   track <pid>   puts the process and its living descendants into a new job object; later children
#                 join it by themselves
#   sample        the members of the job object now, with memory and CPU time, and the CPU time of
#                 the whole job, ended members included
#
# The job object has no limits: it only counts, and it ends nothing when this script exits.
$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class CoreSampler {
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool QueryInformationJobObject(IntPtr job, int infoClass, IntPtr info, int length, IntPtr returned);
  [DllImport("ntdll.dll")]
  static extern int NtQuerySystemInformation(int infoClass, IntPtr info, int length, out int returned);
  [DllImport("ntdll.dll")]
  static extern int NtQueryInformationProcess(IntPtr process, int infoClass, IntPtr info, int length, out int returned);

  const uint SetQuota = 0x100, Terminate = 0x1, QueryLimited = 0x1000;
  const int BufferTooSmall = unchecked((int)0xC0000004);
  static IntPtr job = IntPtr.Zero;
  static IntPtr buffer = IntPtr.Zero;
  static int size = 1 << 20;
  static readonly Dictionary<string, string> commandLines = new Dictionary<string, string>();

  sealed class Row {
    public long Pid, Parent, Created, CpuTicks, PrivateWorkingSet, PrivateBytes;
    public string Image;
  }

  // SYSTEM_PROCESS_INFORMATION (64-bit): one consistent reading of every process, the source of Task
  // Manager's numbers. PrivateBytes is the commit charge, PrivateWorkingSet what of it is in RAM.
  static List<Row> Processes() {
    for (;;) {
      if (buffer == IntPtr.Zero) buffer = Marshal.AllocHGlobal(size);
      int needed;
      int status = NtQuerySystemInformation(5, buffer, size, out needed);
      if (status == 0) break;
      if (status != BufferTooSmall) throw new Exception("NtQuerySystemInformation: 0x" + status.ToString("x"));
      Marshal.FreeHGlobal(buffer);
      buffer = IntPtr.Zero;
      size = Math.Max(size * 2, needed + (1 << 16));
    }
    var rows = new List<Row>();
    for (long at = buffer.ToInt64();;) {
      var p = new IntPtr(at);
      int nameBytes = (ushort)Marshal.ReadInt16(p, 56);
      IntPtr name = Marshal.ReadIntPtr(p, 64);
      rows.Add(new Row {
        PrivateWorkingSet = Marshal.ReadInt64(p, 8),
        Created = Marshal.ReadInt64(p, 32),
        CpuTicks = Marshal.ReadInt64(p, 40) + Marshal.ReadInt64(p, 48),
        Image = name == IntPtr.Zero ? "" : Marshal.PtrToStringUni(name, nameBytes / 2),
        Pid = Marshal.ReadInt64(p, 80),
        Parent = Marshal.ReadInt64(p, 88),
        PrivateBytes = Marshal.ReadInt64(p, 200),
      });
      int next = Marshal.ReadInt32(p);
      if (next == 0) return rows;
      at += next;
    }
  }

  static bool Join(long pid) {
    IntPtr process = OpenProcess(SetQuota | Terminate | QueryLimited, false, (int)pid);
    if (process == IntPtr.Zero) return false;
    try {
      bool member;
      if (IsProcessInJob(process, job, out member) && member) return true;
      return AssignProcessToJobObject(job, process);
    } finally {
      CloseHandle(process);
    }
  }

  public static string Track(int root) {
    // The handle of an earlier job object is closed; without limits that changes nothing for its members.
    if (job != IntPtr.Zero) CloseHandle(job);
    commandLines.Clear();
    job = CreateJobObjectW(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw new Win32Exception();
    if (!Join(root)) throw new Win32Exception();
    // The root first, so what it starts from now on joins by itself; then what it had started before.
    var rows = Processes();
    var family = new Dictionary<long, long>();
    foreach (var row in rows) if (row.Pid == root) family[row.Pid] = row.Created;
    for (bool found = true; found;) {
      found = false;
      foreach (var row in rows) {
        long parentCreated;
        // A pid is reused: a real child is younger than its parent.
        if (family.ContainsKey(row.Pid) || !family.TryGetValue(row.Parent, out parentCreated)) continue;
        if (row.Created < parentCreated) continue;
        family[row.Pid] = row.Created;
        Join(row.Pid);
        found = true;
      }
    }
    return "{\"tracked\":" + root + "}";
  }

  static string CommandLine(Row row) {
    string key = row.Pid + ":" + row.Created, known;
    if (commandLines.TryGetValue(key, out known)) return known;
    IntPtr process = OpenProcess(QueryLimited, false, (int)row.Pid);
    if (process == IntPtr.Zero) return "";
    IntPtr info = Marshal.AllocHGlobal(1 << 16);
    try {
      int returned;
      // ProcessCommandLineInformation: a UNICODE_STRING followed by its text.
      if (NtQueryInformationProcess(process, 60, info, 1 << 16, out returned) != 0) return "";
      string line = Marshal.PtrToStringUni(Marshal.ReadIntPtr(info, 8), (ushort)Marshal.ReadInt16(info) / 2);
      if (line.Length > 0) commandLines[key] = line;
      return line;
    } finally {
      Marshal.FreeHGlobal(info);
      CloseHandle(process);
    }
  }

  static HashSet<long> Members() {
    for (int capacity = 256;; capacity *= 2) {
      IntPtr info = Marshal.AllocHGlobal(8 + 8 * capacity);
      try {
        // JobObjectBasicProcessIdList: the number assigned, the number listed, the pids.
        bool complete = QueryInformationJobObject(job, 3, info, 8 + 8 * capacity, IntPtr.Zero);
        if (!complete && Marshal.GetLastWin32Error() != 234) throw new Win32Exception();
        if (!complete) continue;
        var pids = new HashSet<long>();
        for (int i = 0; i < Marshal.ReadInt32(info, 4); i++) pids.Add(Marshal.ReadInt64(info, 8 + 8 * i));
        return pids;
      } finally {
        Marshal.FreeHGlobal(info);
      }
    }
  }

  static long JobCpuTicks() {
    IntPtr info = Marshal.AllocHGlobal(48);
    try {
      // JobObjectBasicAccountingInformation: user and kernel time of all members, ended ones included.
      if (!QueryInformationJobObject(job, 1, info, 48, IntPtr.Zero)) throw new Win32Exception();
      return Marshal.ReadInt64(info, 0) + Marshal.ReadInt64(info, 8);
    } finally {
      Marshal.FreeHGlobal(info);
    }
  }

  static string Quote(string text) {
    var quoted = new StringBuilder("\"");
    foreach (char c in text) {
      if (c == '"' || c == '\\') quoted.Append('\\').Append(c);
      else if (c < 32 || c > 126) quoted.Append("\\u").Append(((int)c).ToString("x4"));
      else quoted.Append(c);
    }
    return quoted.Append('"').ToString();
  }

  public static string Sample() {
    var members = Members();
    var rows = new List<string>();
    foreach (var row in Processes()) {
      if (!members.Contains(row.Pid)) continue;
      rows.Add("{\"pid\":" + row.Pid + ",\"ppid\":" + row.Parent + ",\"image\":" + Quote(row.Image) +
        ",\"commandLine\":" + Quote(CommandLine(row)) + ",\"cpuMs\":" + row.CpuTicks / 10000 +
        ",\"privateWorkingSetKiB\":" + row.PrivateWorkingSet / 1024 +
        ",\"privateBytesKiB\":" + row.PrivateBytes / 1024 + "}");
    }
    return "{\"totalCpuMs\":" + JobCpuTicks() / 10000 + ",\"processes\":[" + string.Join(",", rows) + "]}";
  }
}
"@

[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $command, $argument = $line.Split(" ")
  try {
    if ($command -eq "track") { $answer = [CoreSampler]::Track([int]$argument) }
    else { $answer = [CoreSampler]::Sample() }
  } catch {
    $answer = ConvertTo-Json -Compress @{ error = [string]$_.Exception.Message }
  }
  [Console]::Out.WriteLine($answer)
}
