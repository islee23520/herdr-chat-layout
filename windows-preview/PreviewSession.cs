using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

// Herdr waits only for a small launch receipt. The actual view lives for
// the duration of its connection to the owning chat view, not an exec task.
sealed class PreviewSession : IDisposable
{
    readonly TcpClient client;
    readonly StreamReader input;
    readonly System.Threading.Timer heartbeat;
    readonly object gate = new();
    bool finished;
    public byte[]? Review { get; set; }

    PreviewSession(TcpClient client, StreamReader reader)
    {
        this.client = client;
        input = reader;
        // Herdr's socket.read also has an idle timeout. A whitespace-only
        // frame keeps that read active without changing the JSON response.
        heartbeat = new System.Threading.Timer(_ => {
            lock (gate)
            {
                if (finished) return;
                try { client.GetStream().WriteByte(10); }
                catch (Exception ex) when (ex is IOException or InvalidOperationException or SocketException) { client.Dispose(); }
            }
        }, null, 4000, 4000);
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern nint GetStdHandle(int which);
    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern bool SetHandleInformation(nint handle, uint mask, uint flags);

    public static int Launch(int owner, string[] args)
    {
        var start = new ProcessStartInfo(Environment.ProcessPath!) {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true
        };
        start.ArgumentList.Add("--host");
        start.ArgumentList.Add(owner.ToString());
        foreach (var arg in args) start.ArgumentList.Add(arg);
        // Do not let the worker keep Herdr's output pipes open after the launcher exits.
        foreach (var which in new[] { -10, -11, -12 }) SetHandleInformation(GetStdHandle(which), 1, 0);
        using var host = Process.Start(start)!;
        var receipt = host.StandardOutput.ReadLine();
        if (string.IsNullOrEmpty(receipt)) return 3;
        using var output = Console.OpenStandardOutput();
        output.Write(Encoding.ASCII.GetBytes(receipt));
        return 0;
    }

    public static async Task<PreviewSession> Connect()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start(1);
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        using (var output = Console.OpenStandardOutput())
            output.Write(Encoding.ASCII.GetBytes(JsonSerializer.Serialize(new {port, token}) + "\n"));

        // Only the initial handshake expires. No listener remains during playback.
        using var handshake = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while (true)
        {
            var peer = await listener.AcceptTcpClientAsync(handshake.Token);
            try
            {
                var stream = peer.GetStream();
                using var attempt = CancellationTokenSource.CreateLinkedTokenSource(handshake.Token);
                attempt.CancelAfter(1500);
                var proof = new byte[token.Length];
                await stream.ReadExactlyAsync(proof, attempt.Token);
                if (CryptographicOperations.FixedTimeEquals(proof, Encoding.ASCII.GetBytes(token)))
                    return new PreviewSession(peer, new StreamReader(stream, Encoding.ASCII));
            }
            catch (Exception e) when (e is IOException or OperationCanceledException) { }
            peer.Dispose();
        }
    }

    public async Task Listen(Action<string> update)
    {
        try
        {
            while (await input.ReadLineAsync() is string line)
                update(line);
        }
        catch (Exception e) when (e is IOException or ObjectDisposedException) { }
    }

    public void Dispose()
    {
        heartbeat.Dispose();
        lock (gate) finished = true;
        try
        {
            if (Review != null) client.GetStream().Write(Review);
        }
        catch (Exception e) when (e is IOException or SocketException or InvalidOperationException) { }
        finally { input.Dispose(); client.Dispose(); }
    }
}
