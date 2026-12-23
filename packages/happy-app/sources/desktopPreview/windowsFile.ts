import { encodeBase64 } from '../encryption/base64';

// Legacy CLI sessions expose only the shell RPC. Pass filenames as data, never command text.
export function windowsFileCommand(root: string, path: string, action: 'open' | 'reveal') {
    const base = root.replaceAll('/', '\\').replace(/\\+$/, '') + '\\';
    const relative = path.slice(base.length);
    if (!/^[a-z]:\\/i.test(path) || !path.toLowerCase().startsWith(base.toLowerCase()) ||
        /[:"\x00-\x1f/]/.test(relative) || relative.split('\\').some(part => !part || /[. ]$/.test(part))) {
        throw new Error('Select a file inside the session project.');
    }
    if (action === 'open' && !/\.(glb|gltf|obj|stl|blend|pdf|png|jpe?g|webp|gif|bmp|avif|mp[34]|mov|mkv|webm|m4a|wav|flac|ogg|aac|txt|md|html?)$/i.test(path)) {
        throw new Error('Use Show in folder to open this file type manually.');
    }
    const encoded = encodeBase64(new TextEncoder().encode(relative));
    const command = [
        "$ErrorActionPreference='Stop'",
        "$p=(Get-Location).Path",
        "$rel=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + encoded + "'))",
        "foreach($part in $rel.Split('\\')){$p=Join-Path $p $part; $item=Get-Item -LiteralPath $p -Force; if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Link'}}",
        "if($item.PSIsContainer){throw 'Not a file'}",
        action === 'reveal' ? "& (Join-Path $env:SystemRoot 'explorer.exe') '/select,' $p" : "Invoke-Item -LiteralPath $p",
    ].join('; ');
    const bytes = new Uint8Array(command.length * 2);
    for (let i = 0; i < command.length; i++) bytes[2 * i] = command.charCodeAt(i);
    return 'powershell.exe -NoProfile -NonInteractive -EncodedCommand ' + encodeBase64(bytes);
}
