import { connect } from 'net';

export async function runViewer(exec, exe, args, track) {
  const launch = await exec(exe, args);
  if (launch.code !== 0) throw new Error(launch.stderr || 'Could not start the preview host.');
  const { port, token } = JSON.parse(launch.stdout);
  const socket = await connect('127.0.0.1', port);
  let cancel;
  try {
    await socket.write(token);
    cancel = track?.(socket);
    // System.Text.Json escapes non-ASCII text, including multi-byte file names.
    let result = '';
    for (;;) {
      const chunk = await socket.read(8192);
      if (!chunk?.length) break;
      const data = String.fromCharCode(...chunk);
      result += result.length ? data : data.trimStart();
      if (result.length > 262144) throw new Error('Oversized preview response.');
    }
    return result ? JSON.parse(result) : null;
  } finally {
    cancel?.();
    socket.close();
  }
}
