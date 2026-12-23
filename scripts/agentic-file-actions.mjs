// Serialized into the pinned ProjectFilesModule, after its project-root and regular-file checks.
export async function desktopFileAction(path, action) {
    const { execFile } = await import('node:child_process');
    const { win32 } = await import('node:path');
    if (process.platform !== 'win32' || !/^[a-z]:\\/i.test(path) || /[:\x00-\x1f"]/.test(path.slice(2))) {
        return { success: false, error: 'Select a file on a local Windows drive.' };
    }
    if (action !== 'open' && action !== 'reveal') return { success: false, error: 'Unknown file action.' };
    // Never invoke scripts, programs, shortcuts or arbitrary file associations.
    if (action === 'open' && !/^\.(glb|gltf|obj|stl|blend|pdf|png|jpe?g|webp|gif|bmp|avif|mp[34]|mov|mkv|webm|m4a|wav|flac|ogg|aac|txt|md|html?)$/i.test(win32.extname(path))) {
        return { success: false, error: 'Use Show in folder to open this file type manually.' };
    }
    const root = process.env.SystemRoot;
    const exe = action === 'reveal' ? win32.join(root, 'explorer.exe')
        : win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const args = action === 'reveal' ? ['/select,', path] : [
        '-NoProfile', '-NonInteractive', '-Command',
        'Invoke-Item -LiteralPath $env:AGENTIC_FILE -ErrorAction Stop',
    ];
    return new Promise(resolve => {
        const child = execFile(exe, args, { windowsHide: action === 'open', timeout: 15000,
            env: { ...process.env, AGENTIC_FILE: path } }, error => {
            resolve(error ? { success: false, error: 'Windows could not open this file. Check the default app on your PC.' }
                : { success: true });
        });
        // Explorer delegates to the existing desktop process and can exit with status 1.
        if (action === 'reveal') child.once('spawn', () => resolve({ success: true }));
    });
}
