using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed partial class AngleLab : Form
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool ClipCursor(ref Rect bounds);
    [DllImport("user32.dll", EntryPoint="ClipCursor")] static extern bool FreeCursor(IntPtr none);
    [DllImport("user32.dll")] static extern bool GetClipCursor(out Rect bounds);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern bool RegisterRawInputDevices(ref Device device, uint count, uint size);
    [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint command,
        out MousePacket packet, ref uint size, uint headerSize);

    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct Device { public ushort Page, Usage; public uint Flags; public IntPtr Window; }
    [StructLayout(LayoutKind.Sequential)]
    struct Header { public uint Type, Size; public IntPtr Device, Param; }
    [StructLayout(LayoutKind.Sequential)]
    struct MousePacket {
        public Header Header;
        public ushort Flags, Padding, Buttons, ButtonData;
        public uint RawButtons;
        public int X, Y;
        public uint Extra;
    }
    const int WM_INPUT = 0xFF;
    static readonly uint PacketSize = (uint)Marshal.SizeOf(typeof(MousePacket));
    static readonly uint HeaderSize = (uint)Marshal.SizeOf(typeof(Header));
    readonly WebView2 view = new WebView2();
    readonly Timer guard = new Timer { Interval = 40 };
    readonly Stopwatch heartbeat = new Stopwatch();
    readonly string page = new Uri(Path.GetFullPath(Path.Combine(
        AppDomain.CurrentDomain.BaseDirectory, "..", "index.html"))).AbsoluteUri + "?windows=1";
    bool locked, inFlight;
    Point anchor;
    int dx, dy;

    [STAThread]
    static void Main() {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var app = new AngleLab()) {
            try { Application.Run(app); }
            finally { app.Release(false); }
        }
    }
    readonly string profile;
    AngleLab(string userData = null) {
        profile = userData ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                          "AngleLab", "WebView2");
        Text = "角度实验室 · Windows 鼠标锁定";
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(800, 600);
        Size = new Size(1280, 900);
        WindowState = FormWindowState.Maximized;
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = Color.FromArgb(16, 21, 27);
        Controls.Add(view);
        Shown += Initialize;
        Deactivate += delegate { Release(true); };
        ResizeBegin += delegate { Release(true); };
        FormClosing += delegate { Release(false); };
        view.KeyDown += delegate(object sender, KeyEventArgs e) {
            if (e.KeyCode == Keys.Escape && locked) { e.Handled = true; Release(true); }
        };
        guard.Tick += delegate {
            if (locked && (heartbeat.ElapsedMilliseconds > 2000 || !Pinned())) Release(true);
        };
    }
    async void Initialize(object sender, EventArgs e) {
        try {
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            await view.EnsureCoreWebView2Async(env);
            var core = view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.NavigationStarting += (s, a) => {
                Release(false);
                a.Cancel = !SamePage(a.Uri);
            };
            core.NewWindowRequested += (s, a) => a.Handled = true;
            core.ProcessFailed += delegate { Release(false); };
            core.WebMessageReceived += Receive;
            core.Navigate(page);
        } catch (Exception ex) {
            Release(false);
            MessageBox.Show("无法启动训练窗口。请检查 WebView2 运行时。\n" + ex.Message, "角度实验室");
            Close();
        }
    }
    bool SamePage(string source) {
        return String.Equals(source, page, StringComparison.OrdinalIgnoreCase);
    }
    bool MouseInput(bool enable) {
        // The focused WebView is hosted in another process. Subscribe only during a foreground round.
        Device mouse = new Device { Page = 1, Usage = 2, Flags = enable ? 0x100u : 1u,
                                    Window = enable ? Handle : IntPtr.Zero };
        return RegisterRawInputDevices(ref mouse, 1, (uint)Marshal.SizeOf(typeof(Device)));
    }
    bool AtAnchor() {
        Rect r;
        return GetClipCursor(out r) && r.Left == anchor.X && r.Top == anchor.Y &&
               r.Right == anchor.X + 1 && r.Bottom == anchor.Y + 1;
    }
    bool Pinned() {
        Point p;
        return GetForegroundWindow() == Handle && AtAnchor() && GetCursorPos(out p) && p == anchor;
    }
    bool Acquire(int x, int y) {
        if (locked || GetForegroundWindow() != Handle || !view.ContainsFocus ||
            x <= 0 || x >= 100000 || y <= 0 || y >= 100000) return false;
        anchor = view.PointToScreen(new Point((int)(view.Width * (long)x / 100000),
                                              (int)(view.Height * (long)y / 100000)));
        if (!Screen.FromPoint(anchor).Bounds.Contains(anchor) || !MouseInput(true)) return false;
        var rect = new Rect { Left = anchor.X, Top = anchor.Y, Right = anchor.X + 1, Bottom = anchor.Y + 1 };
        if (!ClipCursor(ref rect)) { MouseInput(false); return false; }
        locked = true;
        if (!Pinned()) { Release(false); return false; }
        heartbeat.Restart();
        guard.Start();
        return true;
    }
    void Release(bool notify) {
        if (!locked) return;
        locked = false;
        if (AtAnchor()) FreeCursor(IntPtr.Zero);
        MouseInput(false);
        guard.Stop();
        heartbeat.Reset();
        dx = dy = 0;
        inFlight = false;
        if (notify) Send("released");
    }
    void Send(string message) {
        try { view.CoreWebView2.PostWebMessageAsString(message); }
        catch (Exception) { Release(false); }
    }
    void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
        if (!SamePage(e.Source)) return;
        string data = e.TryGetWebMessageAsString();
        if (data == "release") { Release(true); return; }
        if (data == "ping") { if (locked) heartbeat.Restart(); return; }
        if (data == "ack") { inFlight = false; Flush(false); return; }
        var parts = data.Split(' ');
        int x, y;
        if (parts.Length == 3 && parts[0] == "lock" && Int32.TryParse(parts[1], out x) &&
            Int32.TryParse(parts[2], out y)) {
            Send(Acquire(x, y) ? "locked" : "failed");
        }
    }
    void Flush(bool shot) {
        if (!locked || (!shot && (inFlight || (dx == 0 && dy == 0)))) return;
        Send((shot ? "shot " : "move ") + dx + " " + dy);
        dx = dy = 0;
        inFlight = locked;
    }
    protected override void WndProc(ref Message msg) {
        if (locked && msg.Msg == WM_INPUT) {
            MousePacket m;
            uint size = PacketSize;
            if (GetForegroundWindow() != Handle) Release(true);
            else if (GetRawInputData(msg.LParam, 0x10000003, out m, ref size, HeaderSize) == PacketSize &&
                     m.Header.Type == 0 && (m.Flags & 1) == 0) {
                // Relative sensor counts keep arriving even when the desktop cursor cannot move.
                dx += m.X; dy += m.Y;
                Flush((m.Buttons & 1) != 0);
            }
        }
        base.WndProc(ref msg);
    }
}
