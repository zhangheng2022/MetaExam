using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

// Register specific process identities, never files or Windows services.
public static class MetaExamManagerShutdown {
    [StructLayout(LayoutKind.Sequential)]
    struct UniqueProcess {
        public int Id;
        public System.Runtime.InteropServices.ComTypes.FILETIME Started;
    }
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmStartSession(out uint session, uint flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmRegisterResources(uint session, uint files, string[] paths,
        uint count, UniqueProcess[] processes, uint services, string[] names);
    [DllImport("rstrtmgr.dll")]
    static extern int RmShutdown(uint session, uint flags, IntPtr callback);
    [DllImport("rstrtmgr.dll")]
    static extern int RmEndSession(uint session);

    public static void Close(int[] ids, string executable) {
        var processes = new UniqueProcess[ids.Length];
        for (int i = 0; i < ids.Length; i++) {
            using (var process = Process.GetProcessById(ids[i])) {
                if (!String.Equals(process.MainModule.FileName, executable,
                    StringComparison.OrdinalIgnoreCase) ||
                    process.SessionId != Process.GetCurrentProcess().SessionId)
                    throw new InvalidOperationException("MANAGER_EXIT_UNAVAILABLE");
                long started = process.StartTime.ToUniversalTime().ToFileTimeUtc();
                processes[i].Id = process.Id;
                processes[i].Started.dwLowDateTime = unchecked((int)started);
                processes[i].Started.dwHighDateTime = unchecked((int)(started >> 32));
            }
        }
        uint session;
        if (RmStartSession(out session, 0, new StringBuilder(33)) != 0)
            throw new InvalidOperationException("MANAGER_EXIT_UNAVAILABLE");
        try {
            if (RmRegisterResources(session, 0, null, (uint)processes.Length,
                processes, 0, null) != 0 || RmShutdown(session, 0, IntPtr.Zero) != 0)
                throw new InvalidOperationException("MANAGER_EXIT_UNAVAILABLE");
        } finally { RmEndSession(session); }
    }
}
