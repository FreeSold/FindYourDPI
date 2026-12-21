// Build as a separate executable alongside AngleLab.exe. Uses a temporary WebView profile.
using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Runtime.InteropServices;

class WindowsInput {
    [STAThread]
    static int Main() { return AngleLab.RunCheck(); }
}

sealed partial class AngleLab {
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
    static int result = 1;
    public static int RunCheck() {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var app = new AngleLab(Path.Combine(Path.GetTempPath(), "AngleLabCheck-" + Guid.NewGuid()))) {
            app.Shown += app.Check;
            try { Application.Run(app); } finally { app.Release(false); }
        }
        return result;
    }
    async void Check(object sender, EventArgs args) {
        Point original = Point.Empty;
        bool restore = false;
        try {
            for (int i = 0; i < 100; i++) {
                await Task.Delay(100);
                if (view.CoreWebView2 != null && SamePage(view.Source.AbsoluteUri) &&
                    await view.ExecuteScriptAsync("!!document.getElementById('preview-action')") == "true") break;
            }
            Activate(); view.Focus();
            await Task.Delay(150);
            Rect bounds;
            if (!GetClipCursor(out bounds) || !GetCursorPos(out original) ||
                bounds.Right - bounds.Left < SystemInformation.VirtualScreen.Width ||
                bounds.Bottom - bounds.Top < SystemInformation.VirtualScreen.Height)
                throw new Exception("Desktop cursor is already constrained or inaccessible.");
            Console.WriteLine("Screens: " + Screen.AllScreens.Length + ", foreground: " +
                (GetForegroundWindow() == Handle) + ", focused: " + view.ContainsFocus);
            foreach (string button in new[] { "preview-action", "main-action" }) {
                await view.ExecuteScriptAsync("document.getElementById('" + button + "').click()");
                await Task.Delay(160);
                if (!locked || !Pinned()) throw new Exception("Lock failed: " + await view.ExecuteScriptAsync(
                    "[document.title,document.getElementById('mode-name').textContent,document.getElementById('notice').textContent]"));
                restore = true;
                Console.WriteLine(button + " pinned at " + anchor);
                foreach (Screen screen in Screen.AllScreens) {
                    SetCursorPos(screen.Bounds.Right - 1, screen.Bounds.Top + screen.Bounds.Height / 2);
                    if (!Pinned()) throw new Exception("Cursor escaped onto " + screen.DeviceName);
                }
                if (!Pinned()) throw new Exception("OS clip failed");
                // Inject movement only while the foreground test window owns the 1x1 clip.
                for (int j = 0; j < 10 && locked && Pinned(); j++) mouse_event(1, 2000, 0, 0, UIntPtr.Zero);
                await Task.Delay(150);
                string turn = await view.ExecuteScriptAsync("document.getElementById('turn-angle').textContent");
                Console.WriteLine("Raw rotation: " + turn + ", pinned: " + Pinned());
                if (!Pinned() || !turn.Contains("+440")) throw new Exception("Unexpected movement");
                // A miss changes the accuracy from an empty value to 0%.
                mouse_event(2 | 4, 0, 0, 0, UIntPtr.Zero);
                await Task.Delay(120);
                if (!Pinned() || await view.ExecuteScriptAsync("document.getElementById('metric-accuracy').textContent") != "\"0%\"")
                    throw new Exception("Shot was lost or released the cursor");
                Console.WriteLine("Click received with clip intact");
                if (button == "preview-action")
                    await view.ExecuteScriptAsync("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
                else WindowState = FormWindowState.Minimized;
                await Task.Delay(150);
                if (locked || AtAnchor()) throw new Exception("Release failed");
                Console.WriteLine("Released");
            }
            result = 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e);
        } finally {
            Release(false);
            if (restore) SetCursorPos(original.X, original.Y);
            Close();
        }
    }
}
