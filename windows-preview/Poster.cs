using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

// Use the Windows shell's thumbnail provider. Unsupported codecs keep
// the play button. Only local regular files on fixed drives are eligible.
static class Poster
{
    [ComImport, Guid("BCC18B79-BA16-442F-80C4-8A59C30C463B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemImageFactory
    {
        void GetImage(Size size, uint flags, out nint bitmap);
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string file, nint context, in Guid id,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory factory);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint handle);

    public static int Create(string path)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(path, @"^[a-zA-Z]:[\\/][^:]+$") ||
            Path.GetExtension(path).ToLowerInvariant() is not (".mp4" or ".webm" or ".m4v" or ".mov")) return 1;
        var source = new FileInfo(path);
        if (new DriveInfo(source.FullName[..3]).DriveType != DriveType.Fixed) return 1;
        for (FileSystemInfo? entry = source; entry != null; entry = (entry as DirectoryInfo)?.Parent ?? (entry as FileInfo)?.Directory)
            if (entry.Attributes.HasFlag(FileAttributes.ReparsePoint)) return 1;
        var key = source.FullName + "|" + source.LastWriteTimeUtc.Ticks + "|" + source.Length;
        var name = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))) + ".jpg";
        var rel = "data/chat-layout/video-posters/" + name;
        var dest = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../", rel));
        if (!File.Exists(dest))
        {
            SHCreateItemFromParsingName(source.FullName, 0, typeof(IShellItemImageFactory).GUID, out var item);
            item.GetImage(new Size(768, 432), 8 /* SIIGBF_THUMBNAILONLY */, out var bitmap);
            try
            {
                using var img = Image.FromHbitmap(bitmap);
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                using var output = File.Open(dest, FileMode.CreateNew);
                img.Save(output, ImageFormat.Jpeg);
            }
            finally { DeleteObject(bitmap); }
        }
        using var stdout = Console.OpenStandardOutput();
        stdout.Write(Encoding.ASCII.GetBytes(rel));
        return 0;
    }
}
