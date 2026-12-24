using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

// A child HWND, not a floating browser. The parent is the Herdr process that
// launched the local mod, never a window selected by title or focus.
sealed class Preview : Form
{
    [DllImport("user32.dll")] static extern bool GetClientRect(nint hwnd, out Rectangle rect);
    [DllImport("user32.dll")] static extern bool IsWindow(nint hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(nint hwnd);
    [DllImport("user32.dll")] static extern bool SetWindowPos(nint hwnd, nint after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool PostMessage(nint hwnd, uint msg, nint w, nint l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern nint FindWindowEx(nint parent, nint after, string? cls, string text);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint hwnd, out int pid);

    [DllImport("user32.dll")] static extern nint SetParent(nint child, nint parent);
    [DllImport("user32.dll")] static extern bool ShowWindow(nint hwnd, int cmd);

    const string Caption = "Herdr embedded preview";
    readonly nint owner;
    readonly PreviewSession session;
    readonly MediaPage media = new();
    readonly WebView2 web = new() { Dock = DockStyle.Fill };
    readonly TextBox address = new() { Dock = DockStyle.Fill, PlaceholderText = "Local file, localhost or HTTPS" };
    readonly Label notice = new() { Dock = DockStyle.Bottom, Height = 28, Padding = new Padding(6), AutoEllipsis = true };
    readonly System.Windows.Forms.Timer timer = new() { Interval = 250 };
    readonly bool inline;
    bool wide;
    string? file;
    DateTime modified;
    Rectangle last;
    Uri? origin;

    [DllImport("ntdll.dll")]
    static extern int NtQueryInformationProcess(nint process, int type, [Out] nint[] info, int size, out int returned);

    [STAThread]
    static int Main(string[] args)
    {
        try { return Run(args); }
        catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }

    static int Run(string[] args)
    {
        var info = new nint[6]; // PROCESS_BASIC_INFORMATION.InheritedFromUniqueProcessId
        if (NtQueryInformationProcess(-1, 0, info, info.Length * IntPtr.Size, out _) != 0) return 1;
        int pid = (int)info[5];
        using var caller = Process.GetProcessById(pid);
        if (caller.ProcessName == "herdr-app")
        {
            if (args.Length == 2 && args[0] == "--poster") return Poster.Create(args[1]);
            return PreviewSession.Launch(pid, args);
        }
        if (caller.MainModule?.FileName != Environment.ProcessPath || args.Length < 2 ||
            args[0] != "--host" || !int.TryParse(args[1], out var ownerId)) return 1;
        using var parent = Process.GetProcessById(ownerId);
        var hwnd = parent.MainWindowHandle;
        if (parent.ProcessName != "herdr-app" || hwnd == 0) return 2;
        using var connection = PreviewSession.Connect().GetAwaiter().GetResult();
        ApplicationConfiguration.Initialize();
        var old = FindWindowEx(hwnd, 0, null, Caption);
        if (old != 0)
        {
            GetWindowThreadProcessId(old, out var other);
            using var previous = Process.GetProcessById(other);
            if (previous.MainModule?.FileName == Environment.ProcessPath) PostMessage(old, 0x10, 0, 0);
        }
        using var panel = new Preview(hwnd, args[2..], connection);
        SetParent(panel.Handle, hwnd);
        panel.Show();
        ShowWindow(panel.Handle, 5);
        Application.Run(new ApplicationContext(panel));
        return 0;
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var p = base.CreateParams;
            p.Parent = owner;
            p.Style = (p.Style & ~unchecked((int)0x80000000)) | 0x40000000; // WS_CHILD
            return p;
        }
    }

    Preview(nint parent, string[] args, PreviewSession connection)
    {
        owner = parent;
        var initial = args.FirstOrDefault() ?? "";
        session = connection;
        inline = args.Length == 2 && args[1] == "inline";
        if (inline) Region = new Region(Rectangle.Empty);
        Text = Caption;
        TopLevel = false;
        FormBorderStyle = FormBorderStyle.None;
        BackColor = Color.FromArgb(30, 35, 46);
        ForeColor = Color.WhiteSmoke;
        Padding = new Padding(3);
        var bar = new TableLayoutPanel { Dock = DockStyle.Top, Height = 38, ColumnCount = 6, Padding = new Padding(2) };
        void ActionButton(string text, Action click)
        {
            var button = new Button { Text = text, AutoSize = false, Width = text.Length > 2 ? 58 : 40, FlatStyle = FlatStyle.Flat,
                Dock = DockStyle.Fill, Margin = new Padding(2, 0, 2, 0) };
            button.FlatAppearance.BorderSize = 0;
            button.Click += (_, _) => click();
            bar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            bar.Controls.Add(button);
        }
        ActionButton("Open", Pick);
        bar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        bar.Controls.Add(address);
        ActionButton("Go", () => LoadTarget(address.Text));
        ActionButton("↻", () => web.CoreWebView2?.Reload());
        ActionButton("↔", () => { wide = !wide; Fit(); });
        ActionButton("✕", Close);
        address.KeyDown += (_, e) => {
            if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; LoadTarget(address.Text); }
        };
        if (inline)
        {
            Padding = Padding.Empty;
            Controls.Add(web);
            bar.Dispose();
            notice.Visible = false;
        }
        else Controls.AddRange([web, notice, bar]);
        Shown += async (_, _) => {
            _ = WatchSession();
            Fit();
            timer.Start();
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null,
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HerdrPreview"));
                if (IsDisposed) return;
                var options = env.CreateCoreWebView2ControllerOptions();
                options.IsInPrivateModeEnabled = true;
                await web.EnsureCoreWebView2Async(env, options);
                if (IsDisposed) return;
                Configure(web.CoreWebView2);
                if (initial.Length != 0) LoadTarget(initial);
                else { notice.Text = "Open an image, video, 3D model or trusted HTML file, or enter a web address."; address.Focus(); }
            }
            catch (Exception ex) { if (!IsDisposed) notice.Text = ex.Message; }
        };
        timer.Tick += (_, _) => {
            if (!IsWindow(owner)) { Close(); return; }
            if (!IsIconic(owner)) Fit();
            if (file == null || !File.Exists(file)) return;
            var stamp = File.GetLastWriteTimeUtc(file);
            if (modified != stamp) { modified = stamp; media.Refresh(web.CoreWebView2); }
        };
        FormClosed += (_, _) => timer.Dispose();
    }

    async Task WatchSession()
    {
        await session.Listen(line => {
            if (IsDisposed || !inline) return;
            if (line == "close") { Close(); return; }
            if (line == "hide") { HideVideo(); return; }
            var parts = line.Split(',');
            if (parts.Length != 6) return;
            var values = new double[6];
            for (int i = 0; i < 6; i++)
                if (!double.TryParse(parts[i], System.Globalization.CultureInfo.InvariantCulture, out values[i])
                    || !double.IsFinite(values[i]) || Math.Abs(values[i]) > 10) return;
            PlaceVideo(values);
        });
        if (!IsDisposed) Close();
    }

    bool clipped;
    Rectangle clip;

    void HideVideo()
    {
        if (clipped) return;
        clipped = true;
        Region = new Region(Rectangle.Empty);
        web.CoreWebView2?.PostWebMessageAsString("pause");
    }

    // Coordinates are fractions of Herdr's client area. Clip the child HWND
    // against the chat viewport so it never covers the header or composer.
    void PlaceVideo(double[] b)
    {
        if (!GetClientRect(owner, out var r)) return;
        var next = new Rectangle((int)Math.Round(r.Width*b[0]), (int)Math.Round(r.Height*b[1]),
            (int)Math.Round(r.Width*b[2]), (int)Math.Round(r.Height*b[3]));
        var visible = Rectangle.Intersect(next, Rectangle.FromLTRB(0, (int)Math.Ceiling(b[4]*r.Height),
            r.Width, (int)Math.Floor(b[5]*r.Height)));
        if (visible.Width < 1 || visible.Height < 1) { HideVideo(); return; }
        visible.Offset(-next.X, -next.Y);
        if (next != last)
            SetWindowPos(Handle, 0, next.X, next.Y, next.Width, next.Height, 0x10);
        if (clipped || visible != clip) Region = new Region(visible);
        clip = visible;
        clipped = false;
        last = next;
    }

    void Fit()
    {
        if (inline) return;
        if (!GetClientRect(owner, out var r) || r.Width < 1 || r.Height < 1) return;
        var top = Math.Min(r.Height / 5, 54 * DeviceDpi / 96);
        int width = wide ? r.Width : Math.Min(r.Width, Math.Max(460 * DeviceDpi / 96, r.Width / 2));
        var next = new Rectangle(r.Width - width, top, width, r.Height - top);
        if (last == next) return;
        last = next;
        SetWindowPos(Handle, 0, next.X, next.Y, next.Width, next.Height, 0x10);
    }

    void Pick()
    {
        using var chooser = new OpenFileDialog {
            Filter = "Preview|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.svg;*.mp4;*.webm;*.m4v;*.mov;*.html;*.htm;*.md;*.markdown;*.glb;*.gltf;*.fbx"
        };
        if (chooser.ShowDialog(this) == DialogResult.OK) LoadTarget(chooser.FileName);
    }

    static bool Web(Uri u) => u.UserInfo == "" && ((u.Scheme == "https" && u.Host != MediaPage.Host) ||
        (u.Scheme == "http" && u.Host is "localhost" or "127.0.0.1" or "[::1]"));

    void LoadTarget(string input)
    {
        input = input.Trim().Trim('"');
        if (web.CoreWebView2 == null) { notice.Text = "Starting WebView2…"; return; }
        try
        {
            if (!Uri.TryCreate(input, UriKind.Absolute, out var u)) throw new ArgumentException("Enter an absolute path or URL.");
            if (u.IsFile)
            {
                var path = u.LocalPath;
                if (u.IsUnc || u.Host.Length != 0 || !System.Text.RegularExpressions.Regex.IsMatch(path, @"^[a-zA-Z]:[\\/][^:]+$") ||
                    !".png .jpg .jpeg .webp .gif .bmp .svg .mp4 .webm .m4v .mov .html .htm .md .markdown .glb .gltf .fbx".Split(' ').Contains(Path.GetExtension(path).ToLowerInvariant()))
                    throw new ArgumentException("Unsupported local file.");
                if (!File.Exists(path)) throw new FileNotFoundException("File not found.");
                if (Path.GetExtension(path).ToLowerInvariant() is ".html" or ".htm" or ".svg" &&
                    MessageBox.Show(this, $"Run active content only from a trusted file.\n{path}", "Preview",
                        MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.OK) return;
                file = path;
                modified = File.GetLastWriteTimeUtc(path);
            }
            else if (Web(u)) file = null;
            else throw new ArgumentException("Use HTTPS or HTTP on localhost.");
            if (file != null && Path.GetExtension(file).ToLowerInvariant() is not (".htm" or ".html" or ".svg"))
                u = media.Select(file);
            else media.Clear();
            origin = u;
            web.CoreWebView2.Navigate(u.AbsoluteUri);
            address.Text = input;
            notice.Text = "Loading…";
        }
        catch (Exception ex) { notice.Text = ex.Message; }
    }

    void Configure(CoreWebView2 core)
    {
        core.Settings.AreHostObjectsAllowed = false;
        media.Install(core, this, session, inline);
        core.Settings.IsGeneralAutofillEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.DownloadStarting += (_, e) => e.Cancel = true;
        core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
        core.NavigationStarting += (_, e) => {
            if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) { e.Cancel = true; return; }
            e.Cancel = origin == null || (origin.IsFile || origin.Host == MediaPage.Host ? u != origin :
                !Web(u) || origin.GetLeftPart(UriPartial.Authority) != u.GetLeftPart(UriPartial.Authority));
            if (e.Cancel) notice.Text = "Navigation blocked. Enter the new address explicitly.";
        };
        core.NavigationCompleted += (_, e) => {
            if (inline && clipped) core.PostWebMessageAsString("pause");
            if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
            notice.Text = e.IsSuccess ? (file == null ? core.Source : "Live  ·  " + file) : e.WebErrorStatus.ToString();
        };
    }
}
