export async function openStream(
    size: number, mime: string, name: string, signal: AbortSignal,
    read: (offset: number) => Promise<string | undefined>,
) {
    const workers = navigator.serviceWorker;
    if (!workers || !window.isSecureContext) throw new Error('Streaming requires HTTPS or localhost.');
    await workers.register('/agentic-stream.js');
    const id = await new Promise<string>((resolve, reject) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => {
            channel.port1.close();
            reject(new Error('Streaming unavailable. Reload the page.'));
        }, 10000);
        channel.port1.onmessage = event => {
            channel.port1.close();
            clearTimeout(timer);
            resolve(event.data);
        };
        void workers.ready.then(reg => {
            const connect = () => reg.active?.postMessage('agentic-client', [channel.port2]);
            if (workers.controller) connect();
            else workers.addEventListener('controllerchange', connect, { once: true, signal });
        });
    });
    signal.throwIfAborted();
    const token = crypto.randomUUID();
    workers.addEventListener('message', async event => {
        if (event.source !== workers.controller || event.data?.type !== 'agentic-range' || event.data.token !== token) return;
        const port = event.ports[0];
        const offset = event.data.offset;
        if (offset === undefined) return port.postMessage({ size, mime, name });
        try {
            if (Number.isSafeInteger(offset) && offset >= 0 && offset < size) {
                const data = await read(offset);
                if (data && !signal.aborted) {
                    const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
                    return port.postMessage(bytes, [bytes.buffer]);
                }
            }
        } catch { /* Signal the worker to terminate rather than truncate the download. */ }
        port.postMessage(null);
    }, { signal });
    return '/__agentic_stream/' + encodeURIComponent(id) + '/' + token;
}
