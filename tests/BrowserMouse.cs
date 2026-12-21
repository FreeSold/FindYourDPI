// Desktop-only probe for the temporary Chrome test instance. No input to other windows.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

class BrowserMouse {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle, out int pid);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] static extern bool GetClipCursor(out RectangleData r);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
    [StructLayout(LayoutKind.Sequential)]
    struct RectangleData { public int Left, Top, Right, Bottom; }
    static int Owner(IntPtr h) { int pid; GetWindowThreadProcessId(h, out pid); return pid; }
    sealed class EdgePopup : NativeWindow, IDisposable {
        public bool clicked;
        public EdgePopup(int x, int y) {
            CreateHandle(new CreateParams { Caption = "AngleLab edge test", Style = unchecked((int)0x80000000),
                                             ExStyle = 0x80, X = x, Y = y, Width = 84, Height = 260 });
            SetWindowPos(Handle, new IntPtr(-1), x, y, 84, 260, 0x10 | 0x40);
        }
        protected override void WndProc(ref Message m) {
            if (m.Msg == 0x201) clicked = true;
            base.WndProc(ref m);
        }
        public void Dispose() { DestroyHandle(); }
    }
    [STAThread]
    static int Main(string[] args) {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        int pid = int.Parse(args[0]);
        if (args.Length > 1) {
            var target = System.Diagnostics.Process.GetProcessById(pid).MainWindowHandle;
            if (target == IntPtr.Zero || Owner(target) != pid) return 1;
            SetForegroundWindow(target);
            if (Owner(GetForegroundWindow()) == pid) return 0;
            SetWindowPos(target, new IntPtr(-1), 0,0,0,0,3);
            Thread.Sleep(140);
            var center = Screen.FromHandle(target).Bounds;
            var pt = new Point(center.Left + center.Width / 2, center.Top + center.Height / 2);
            if (Owner(WindowFromPoint(pt)) == pid && SetCursorPos(pt.X,pt.Y) && Owner(WindowFromPoint(pt)) == pid)
                mouse_event(2|4, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(100);
            SetWindowPos(target, new IntPtr(-2), 0,0,0,0,3);
            return Owner(GetForegroundWindow()) == pid ? 0 : 1;
        }
        IntPtr foreground = GetForegroundWindow();
        Console.WriteLine("Foreground PID={0}, Chrome PID={1}", Owner(foreground),pid);
        if (pid != Owner(foreground)) { Console.WriteLine("Test Chrome is not foreground"); return 2; }
        Point start, p;
        RectangleData clip;
        if (!GetCursorPos(out start) || !GetClipCursor(out clip)) return 3;
        Rectangle monitor = Screen.FromHandle(foreground).Bounds;
        Console.WriteLine("Monitors={0}, browser screen={1}, start={2}, clip={3},{4}..{5},{6}",
            Screen.AllScreens.Length, monitor, start, clip.Left, clip.Top, clip.Right, clip.Bottom);
        int left = start.X, right = start.X;
        using (var popup = new EdgePopup(monitor.Right - 84, start.Y - 130)) {
            Application.DoEvents();
            if (WindowFromPoint(new Point(monitor.Right - 30, start.Y)) != popup.Handle) return 9;
            bool down = false;
            try {
                for (int i = 0; i < 240; i++) {
                    if (foreground != GetForegroundWindow()) return 4;
                    mouse_event(1, i < 120 ? 80 : -80, 0, 0, UIntPtr.Zero);
                    Thread.Sleep(6);
                    Application.DoEvents();
                    if (!GetCursorPos(out p)) return 5;
                    if (!monitor.Contains(p)) return 6;
                    left = Math.Min(left, p.X); right = Math.Max(right, p.X);
                    if (i == 119) {
                        if (Owner(WindowFromPoint(p)) != pid || foreground != GetForegroundWindow()) return 7;
                        mouse_event(2, 0, 0, 0, UIntPtr.Zero);
                        down = true;
                    }
                }
            } finally { if (down) mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
            Thread.Sleep(100);
            Application.DoEvents();
            Console.WriteLine("Cursor X={0}..{1}, edge popup clicked={2}", left, right, popup.clicked);
            return GetForegroundWindow() == foreground && !popup.clicked && right < monitor.Right - 84 ? 0 : 8;
        }
    }
}
