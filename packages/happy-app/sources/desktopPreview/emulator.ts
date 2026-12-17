type Point = [number, number];
export function gesture(from: Point, to: Point) {
    const coords = [...from, ...to].map(n => Math.round(1000 * Math.max(0, Math.min(1, n))));
    return Math.hypot(coords[0] - coords[2], coords[1] - coords[3]) < 12
        ? 'tap ' + coords.slice(0, 2).join(' ') : 'swipe ' + coords.join(' ');
}

// Never interpolate filenames, session output, device IDs or arbitrary shell input.
export function emulatorCommand(action = '') {
    if (action && !/^(?:home|back|tap(?: (?:\d{1,3}|1000)){2}|swipe(?: (?:\d{1,3}|1000)){4})$/.test(action)) {
        throw Error('Invalid emulator action');
    }
    const script = String.raw`
$ErrorActionPreference = 'Stop'
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
$devices = @(& $adb devices | Where-Object { $_ -match '^emulator-\d+\s+device$' })
if ($devices.Count -ne 1) { throw 'One running emulator required' }
$id = ($devices[0] -split '\s+')[0]
Add-Type -AssemblyName System.Drawing
$p = New-Object Diagnostics.Process
$p.StartInfo.FileName = $adb
$p.StartInfo.Arguments = "-s $id exec-out screencap -p"
$p.StartInfo.UseShellExecute = $false
$p.StartInfo.CreateNoWindow = $true
$p.StartInfo.RedirectStandardOutput = $true
[void]$p.Start()
$inStream = New-Object IO.MemoryStream
$p.StandardOutput.BaseStream.CopyTo($inStream)
$p.WaitForExit()
$inStream.Position = 0
$image = [Drawing.Image]::FromStream($inStream)
$action = '${action}'
if ($action -in 'home','back') {
    & $adb -s $id shell input keyevent "KEYCODE_$($action.ToUpper())" | Out-Null
} elseif ($action) {
    $parts = $action.Split(' ')
    $argsList = @($parts[0])
    for ($i = 1; $i -lt $parts.Count; $i++) {
        $limit = if ($i % 2) { $image.Width } else { $image.Height }
        $argsList += [int]([int]$parts[$i] * ($limit - 1) / 1000)
    }
    & $adb -s $id shell input @argsList | Out-Null
}
$scale = [Math]::Min(1.0, 1050 / [Math]::Max($image.Width, $image.Height))
$small = New-Object Drawing.Bitmap($image, [int]($image.Width*$scale), [int]($image.Height*$scale))
$output = New-Object IO.MemoryStream
$small.Save($output, [Drawing.Imaging.ImageFormat]::Jpeg)
[Convert]::ToBase64String($output.ToArray())
`;
    return 'powershell.exe -NoProfile -NonInteractive -EncodedCommand ' +
        btoa(script.split('').map(c => c + '\0').join(''));
}
