using Markdig;
using System.Text.Json;
using System.Security.Cryptography;

static class MarkdownPage
{
    static readonly MarkdownPipeline Pipeline = new MarkdownPipelineBuilder()
        .UsePipeTables().UseTaskLists().UseAutoLinks().UseEmphasisExtras()
        .UseAutoIdentifiers().DisableHtml().Build();

    public static string Render(string path)
    {
        string source;
        try
        {
            source = new FileInfo(path).Length > 4 * 1024 * 1024
                ? "Document exceeds the 4 MiB preview limit." : File.ReadAllText(path);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            source = "Cannot read this document.";
        }
        // Keep System.Text.Json's HTML-safe escaping when embedding user text.
        var payload = JsonSerializer.Serialize(new {
            name = Path.GetFileName(path), source, html = Markdown.ToHtml(source, Pipeline)
        });
        return File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "document.html"))
            .Replace("__NONCE__", Convert.ToHexString(RandomNumberGenerator.GetBytes(16)))
            .Replace("__DOCUMENT__", payload);
    }
}
