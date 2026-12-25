using Microsoft.Web.WebView2.Core;
using System.Text;
using System.Text.Json;

sealed class MediaPage
{
    public const string Host = "herdr-media.invalid";
    string? path;
    Uri? page;
    bool IsDocument => page != null && page.AbsolutePath.EndsWith("/document.html");
    bool IsModel => page != null && page.AbsolutePath.EndsWith("/model.html");
    public void Refresh(CoreWebView2 core)
    {
        if (page == null || IsDocument) core.Reload();
        else core.PostWebMessageAsString("refresh");
    }

    public void Clear() { path = null; page = null; }

    public Uri Select(string target)
    {
        path = target;
        var ext = Path.GetExtension(target).ToLowerInvariant();
        var index = ext is ".md" or ".markdown" ? "document.html" : ext is ".glb" or ".gltf" or ".fbx" ? "model.html?type=" + ext[1..] : "index.html";
        return page = new Uri($"https://{Host}/{Guid.NewGuid():N}/{index}");
    }

    public void Install(CoreWebView2 core, Form panel, PreviewSession session, bool inline)
    {
        core.AddWebResourceRequestedFilter($"https://{Host}/*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, e) => {
            var env = core.Environment;
            e.Response = env.CreateWebResourceResponse(null, 404, "Not found", "");
            if (page == null || path == null || e.Request.Method != "GET") return;
            if (e.Request.Uri == page.AbsoluteUri)
            {
                var html = IsDocument ? MarkdownPage.Render(path) : File.ReadAllText(Path.Combine(AppContext.BaseDirectory, IsModel ? "model.html" : "media.html"));
                var ext = Path.GetExtension(path).ToLowerInvariant();
                var type = ext is ".mp4" or ".webm" or ".mov" or ".m4v" ? "video" : "img";
                var content = new MemoryStream(Encoding.UTF8.GetBytes(IsDocument ? html : html.Replace("__TYPE__", type).Replace("__INLINE__", inline ? "true" : "false")));
                e.Response = env.CreateWebResourceResponse(content, 200, "OK", "Content-Type: text/html; charset=utf-8");
            }
            else if (!IsDocument && e.Request.Uri == new Uri(page, "asset").AbsoluteUri)
            {
                try { e.Response = Asset(env, e.Request, path); }
                catch (IOException) { /* Replaced between the two requests. */ }
                catch (UnauthorizedAccessException) { }
            }
            else if (IsModel || IsDocument)
            {
                var uri = new Uri(e.Request.Uri);
                var folder = new Uri(page, ".");
                if (!folder.IsBaseOf(uri)) return;
                var rel = Uri.UnescapeDataString(folder.MakeRelativeUri(uri).ToString());
                if (rel.Length > 1024 || rel.Contains('\\') || rel.Split('/').Any(p =>
                    p is "." or ".." or "" || p.EndsWith('.') || p.EndsWith(' ') || p.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)) return;
                var script = IsModel && (rel == "model.js" || (rel.StartsWith("three/") && rel.EndsWith(".js")));
                var ext = Path.GetExtension(rel).ToLowerInvariant();
                if (!script && !(IsModel && ext == ".bin") && ext is not (".png" or ".jpg" or ".jpeg" or ".webp" or ".gif")) return;
                var src = script ? AppContext.BaseDirectory : Path.GetDirectoryName(path)!;
                try
                {
                    foreach (var part in rel.Split('/'))
                    {
                        src = Path.Combine(src, part);
                        if (File.GetAttributes(src).HasFlag(FileAttributes.ReparsePoint)) return;
                    }
                    e.Response = Asset(env, e.Request, src);
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        };
        core.WebMessageReceived += (_, e) => {
            if (IsModel || IsDocument || page == null || path == null || e.Source != page.AbsoluteUri || core.Source != e.Source) return;
            try
            {
                using var doc = JsonDocument.Parse(e.WebMessageAsJson);
                var data = doc.RootElement;
                if (inline && data.TryGetProperty("close", out var close)) { panel.BeginInvoke(panel.Close); return; }
                var png = Convert.FromBase64String(data.GetProperty("png").GetString()!);
                var mask = Convert.FromBase64String(data.GetProperty("mask").GetString()!);
                using var save = new SaveFileDialog {
                    Filter = "PNG|*.png", FileName = Path.GetFileNameWithoutExtension(path) + "-review.png",
                    InitialDirectory = Path.GetDirectoryName(path), Title = "Save annotated frame and sibling .mask.png"
                };
                if (save.ShowDialog(panel) != DialogResult.OK) return;
                var maskPath = Path.ChangeExtension(save.FileName, ".mask.png");
                if (File.Exists(save.FileName) || File.Exists(maskPath))
                    throw new IOException("Choose a new name. Existing files are never replaced.");
                using (var output = File.Open(save.FileName, FileMode.CreateNew)) output.Write(png);
                using (var output = File.Open(maskPath, FileMode.CreateNew)) output.Write(mask);
                var result = JsonSerializer.SerializeToUtf8Bytes(new {
                    paths = new[] { save.FileName, maskPath }, source = path,
                    time = data.GetProperty("time").GetString(), note = data.GetProperty("note").GetString()
                });
                session.Review = result;
                panel.BeginInvoke(panel.Close);
            }
            catch (Exception ex) { MessageBox.Show(panel, ex.Message, "Cannot attach review"); }
        };
    }

    static CoreWebView2WebResourceResponse Asset(CoreWebView2Environment env, CoreWebView2WebResourceRequest request, string path)
    {
        var type = Path.GetExtension(path).ToLowerInvariant() switch {
            ".js" => "text/javascript", ".glb" or ".bin" or ".fbx" => "application/octet-stream", ".gltf" => "model/gltf+json",
            ".webm" => "video/webm", ".mp4" or ".mov" or ".m4v" => "video/mp4",
            ".jpg" or ".jpeg" => "image/jpeg", var ext => "image/" + ext[1..]
        };
        var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var size = stream.Length;
        var range = request.Headers.Contains("Range") ? request.Headers.GetHeader("Range") : "";
        var headers = $"Content-Type: {type}\r\nCache-Control: no-store\r\nAccept-Ranges: bytes\r\nX-Content-Type-Options: nosniff";
        if (range.StartsWith("bytes="))
        {
            var parts = range[6..].Split('-');
            if (parts.Length != 2 || !long.TryParse(parts[0], out var start) || start < 0 || start >= size)
            {
                stream.Dispose();
                return env.CreateWebResourceResponse(null, 416, "Range Not Satisfiable", $"Content-Range: bytes */{size}");
            }
            var end = long.TryParse(parts[1], out var last) ? Math.Min(last, size - 1) : size - 1;
            if (end < start) { stream.Dispose(); return env.CreateWebResourceResponse(null, 416, "Range Not Satisfiable", ""); }
            // WebView2 seeks each response stream to zero. Offset zero must be
            // the first requested byte, not the start of the original recording.
            var slice = new Segment(stream, start, end - start + 1);
            return env.CreateWebResourceResponse(slice, 206, "Partial Content",
                $"{headers}\r\nContent-Range: bytes {start}-{end}/{size}\r\nContent-Length: {slice.Length}");
        }
        return env.CreateWebResourceResponse(stream, 200, "OK", $"{headers}\r\nContent-Length: {size}");
    }

    sealed class Segment(FileStream input, long start, long length) : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => true;
        public override bool CanWrite => false;
        public override long Length => length;
        public override long Position { get; set; }
        public override long Seek(long offset, SeekOrigin origin)
        {
            var next = offset + (origin == SeekOrigin.End ? length : origin == SeekOrigin.Current ? Position : 0);
            if (next < 0) throw new IOException("Negative stream offset");
            return Position = next;
        }
        public override int Read(byte[] buffer, int offset, int count)
        {
            if (Position >= length) return 0;
            input.Position = start + Position;
            int read = input.Read(buffer, offset, (int)Math.Min(count, length - Position));
            Position += read;
            return read;
        }
        protected override void Dispose(bool disposing) { if (disposing) input.Dispose(); base.Dispose(disposing); }
        public override void Flush() { }
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
