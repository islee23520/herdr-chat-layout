const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const encodeBase64 = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_CHARS[a >> 2]
      + B64_CHARS[((a & 3) << 4) | (b >> 4)]
      + (i + 1 < bytes.length ? B64_CHARS[((b & 15) << 2) | (c >> 6)] : '=')
      + (i + 2 < bytes.length ? B64_CHARS[c & 63] : '=');
  }
  return out;
};

const utf8Bytes = (str) => {
  const out = [];
  for (let i = 0; i < str.length; i += 1) {
    const cp = str.codePointAt(i);
    if (cp > 0xffff) i += 1;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
};

const utf16LeBytes = (str) => {
  const out = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    out[i * 2] = code & 0xff;
    out[i * 2 + 1] = code >> 8;
  }
  return out;
};

export const buildWinClipboardScript = (outPath) => {
  const outB64 = encodeBase64(utf8Bytes(String(outPath ?? '')));
  return [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'Stop'",
    `$out = [System.IO.Path]::GetFullPath([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${outB64}')))`,
    '$dir = [System.IO.Path]::GetDirectoryName($out)',
    'if ($dir -and -not (Test-Path -LiteralPath $dir)) { [System.IO.Directory]::CreateDirectory($dir) | Out-Null }',
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    'function Try-SaveClipboardImage([string]$dest) {',
    "  if ([System.Windows.Forms.Clipboard]::ContainsData('PNG')) {",
    "    $data = [System.Windows.Forms.Clipboard]::GetData('PNG')",
    '    $bytes = $null',
    '    if ($data -is [System.IO.Stream]) {',
    '      try {',
    '        $ms = New-Object System.IO.MemoryStream',
    '        try {',
    '          if ($data.CanSeek) { $data.Position = 0 }',
    '          $data.CopyTo($ms)',
    '          $bytes = $ms.ToArray()',
    '        } finally { $ms.Dispose() }',
    '      } finally { $data.Dispose() }',
    '    } elseif ($data -is [byte[]]) {',
    '      $bytes = $data',
    '    }',
    '    if ($null -ne $bytes -and $bytes.Length -ge 8 -and $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50 -and $bytes[2] -eq 0x4E -and $bytes[3] -eq 0x47) {',
    '      [System.IO.File]::WriteAllBytes($dest, $bytes)',
    '      return $true',
    '    }',
    '  }',
    '  $img = [System.Windows.Forms.Clipboard]::GetImage()',
    '  if ($null -ne $img) {',
    '    try {',
    '      $img.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)',
    '      return $true',
    '    } finally { $img.Dispose() }',
    '  }',
    '  try {',
    '    Add-Type -AssemblyName PresentationCore -ErrorAction Stop',
    '    $bmp = [System.Windows.Clipboard]::GetImage()',
    '    if ($null -ne $bmp) {',
    '      $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder',
    '      $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bmp))',
    '      $fs = [System.IO.File]::Open($dest, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)',
    '      try { $enc.Save($fs) } finally { $fs.Dispose() }',
    '      return $true',
    '    }',
    '  } catch {}',
    '  if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {',
    '    foreach ($f in [System.Windows.Forms.Clipboard]::GetFileDropList()) {',
    "      if ($f -and (Test-Path -LiteralPath $f -PathType Leaf) -and ($f -match '\\.(png|jpe?g|gif|webp|bmp)$')) {",
    "        if ($f -match '\\.png$') {",
    '          [System.IO.File]::Copy($f, $dest, $true)',
    '          return $true',
    '        }',
    '        try {',
    '          $fileImg = [System.Drawing.Image]::FromFile($f)',
    '          try {',
    '            $fileImg.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)',
    '            return $true',
    '          } finally { $fileImg.Dispose() }',
    '        } catch {',
    "          if ($f -notmatch '\\.bmp$') {",
    '            [System.IO.File]::Copy($f, $dest, $true)',
    '            return $true',
    '          }',
    '        }',
    '      }',
    '    }',
    '  }',
    '  return $false',
    '}',
    'for ($attempt = 0; $attempt -lt 4; $attempt++) {',
    '  try {',
    '    if (Try-SaveClipboardImage $out) { exit 0 }',
    '    break',
    '  } catch {',
    '    if ($attempt -lt 3) { Start-Sleep -Milliseconds 40 }',
    '  }',
    '}',
    'exit 1',
  ].join('\n');
};

export const buildWinClipboardCommand = (outPath) => ({
  bin: 'powershell',
  args: ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand', encodeBase64(utf16LeBytes(buildWinClipboardScript(outPath)))],
});
