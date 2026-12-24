import { Ionicons } from '@expo/vector-icons';
import * as React from 'react';
import { ActivityIndicator, Image, LayoutChangeEvent, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { decodeBase64 } from '@/encryption/base64';
import { desktopFile, sessionReadFile } from '@/sync/ops';
import { openStream } from '@/desktopPreview/stream';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { MarkdownView } from '@/components/markdown/MarkdownView';
import { NativeOptionsPicker } from '@/components/NativeOptionsPicker';
import { canEmbedSessionPreviewUrl, isLoopbackPreviewHost, type SessionPreviewTarget, type SessionPreviewViewport } from '@/utils/sessionPreviewTargets';
import { registerSessionPreview, type RightPaneMode } from '@/-session/sessionPreviewStore';
import { browserAddress, navigate, openHtmlSite, type BrowserFrameHistory } from '@/desktopPreview/browser';
import { fileLocation, friendlyReadError, mimeForPath, sessionReadablePathCandidates } from '@/desktopPreview/sessionFiles';
import { mobileHtml } from '@/desktopPreview/mobileHtml';
import { ArtifactViewer } from './ArtifactViewer';

type PreviewPaneProps = {
    sessionId: string;
    projectPath?: string | null;
    target: SessionPreviewTarget | null;
    mode: RightPaneMode;
    refreshSignal?: number;
    filesEnabled: boolean;
    onModeChange: (mode: RightPaneMode) => void;
    onCollapse: () => void;
    children?: React.ReactNode;
};

type MobileDeviceId = 'iphone-15' | 'iphone-se' | 'pixel-8';
type MobileOrientation = 'portrait' | 'landscape';
type LocalPreviewPermission = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported';

const MOBILE_DEVICES: ReadonlyArray<{ id: MobileDeviceId; name: string; width: number; height: number }> = [
    { id: 'iphone-15', name: 'iPhone 15', width: 393, height: 852 },
    { id: 'iphone-se', name: 'iPhone SE', width: 375, height: 667 },
    { id: 'pixel-8', name: 'Pixel 8', width: 412, height: 915 },
];

export const PreviewPane = React.memo(function PreviewPane({
    sessionId,
    projectPath,
    target,
    mode,
    refreshSignal,
    filesEnabled,
    onModeChange,
    onCollapse,
    children,
}: PreviewPaneProps) {
    const { theme } = useUnistyles();
    const [reloadKey, setReloadKey] = React.useState(0);
    const [addressText, setAddressText] = React.useState('');
    const [frame, setFrame] = React.useState<BrowserFrameHistory>({ entries: [], index: -1 });
    const [viewport, setViewport] = React.useState<SessionPreviewViewport>(target?.preferredViewport ?? 'responsive');
    const [mobileDeviceId, setMobileDeviceId] = React.useState<MobileDeviceId>('iphone-15');
    const [mobileOrientation, setMobileOrientation] = React.useState<MobileOrientation>('portrait');
    const localPreviewPermission = useLocalPreviewPermission(target?.kind === 'url' ? target.uri : null);
    const canPreview = !!target && mode === 'preview';
    const canEmbedUrl = canPreview && target.kind === 'url' && canEmbedPreviewUrl(target.uri);
    const localPreviewDenied = canEmbedUrl && localPreviewPermission === 'denied';

    const revision = reloadKey + ':' + refreshSignal;
    const urlMime = target?.kind === 'url' ? mimeForPath(target.uri.split(/[?#]/)[0]) : '';
    const directMedia = /^(audio|video|model)\//.test(urlMime) || urlMime.includes('android.package');

    React.useEffect(() => {
        setFrame({ entries: [], index: -1 });
    }, [sessionId]);

    React.useEffect(() => {
        setAddressText(target?.kind === 'url' ? target.uri : '');
        setFrame(current => target?.kind === 'url' ? navigate(current, target.uri) : { entries: [], index: -1 });
    }, [sessionId, target?.kind, target?.uri]);

    React.useEffect(() => {
        setViewport(target?.preferredViewport ?? 'responsive');
    }, [target?.id, target?.preferredViewport]);

    const file = Platform.OS === 'web' && target?.kind === 'file' ? fileLocation(target.uri, projectPath) : null;
    const [feedback, setFeedback] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    React.useEffect(() => { setFeedback(''); }, [target?.id, sessionId]);
    async function fileAction(action: 'open' | 'reveal' | 'copy') {
        if (busy || !file) return;
        setBusy(true);
        setFeedback('');
        try {
            if (action === 'copy') {
                await navigator.clipboard.writeText(file.path);
                setFeedback('Full file path copied.');
            } else {
                await desktopFile(sessionId, file.path, action);
                setFeedback(action === 'open' ? 'Opened on your PC.' : 'Sent to File Explorer on your PC.');
            }
        } catch (error) {
            setFeedback(action === 'copy' ? 'Clipboard unavailable. Select the path to copy it manually.'
                : error instanceof Error ? error.message : 'Could not reach your PC.');
        } finally {
            setBusy(false);
        }
    }
    function handleOpenExternal() {
        if (!target) return;
        if (Platform.OS === 'web' && target.kind === 'file') return void fileAction('open');
        void openExternalUrl(externalUriForTarget(target));
    }

    const handleAddressSubmit = React.useCallback(() => {
        const uri = browserAddress(addressText);
        if (!uri) return;
        registerSessionPreview(sessionId, {
            uri,
            title: titleForAddress(uri),
            kind: 'url',
            preferredViewport: viewport,
        });
    }, [addressText, sessionId, viewport]);

    const goTo = (index: number) => {
        const uri = frame.entries[index];
        if (!uri) return;
        setFrame({ ...frame, index });
        registerSessionPreview(sessionId, { uri, title: titleForAddress(uri), kind: 'url', preferredViewport: viewport });
    };

    const mobileDevice = MOBILE_DEVICES.find((device) => device.id === mobileDeviceId) ?? MOBILE_DEVICES[0];

    return (
        <View style={styles.container}>
            <View style={styles.topBar}>
                <View style={styles.tabRow}>
                    {target ? (
                        <ModeButton
                            icon="globe-outline"
                            label="Preview"
                            active={mode === 'preview'}
                            onPress={() => onModeChange('preview')}
                        />
                    ) : null}
                    {filesEnabled ? (
                        <ModeButton
                            icon="folder-open-outline"
                            label="Files"
                            active={mode === 'files'}
                            onPress={() => onModeChange('files')}
                        />
                    ) : null}
                </View>
                <View style={styles.actions}>
                    {mode === 'preview' && target ? (
                        <>
                            <IconButton
                                icon="refresh"
                                label="Reload preview"
                                onPress={() => setReloadKey((current) => current + 1)}
                            />
                            <IconButton
                                icon="open-outline"
                                label="Open externally"
                                disabled={Platform.OS === 'web' && target.kind === 'file' && (busy || !file?.windows)}
                                onPress={handleOpenExternal}
                            />
                        </>
                    ) : null}
                    <IconButton icon="chevron-forward" label="Collapse pane" onPress={onCollapse} />
                </View>
            </View>

            {mode === 'preview' ? (
                <View style={styles.addressBar}>
                    {frame.entries.length > 1 && (
                        <>
                            <IconButton icon="arrow-back" label="Back" disabled={frame.index <= 0} onPress={() => goTo(frame.index - 1)} />
                            <IconButton icon="arrow-forward" label="Forward" disabled={frame.index >= frame.entries.length - 1} onPress={() => goTo(frame.index + 1)} />
                        </>
                    )}
                    <View style={styles.addressInputWrap}>
                        <Ionicons name={target?.kind === 'file' ? 'document-outline' : 'globe-outline'} size={13} color={theme.colors.textSecondary} />
                        <TextInput
                            accessibilityLabel="Preview address"
                            value={addressText}
                            onChangeText={setAddressText}
                            onSubmitEditing={handleAddressSubmit}
                            placeholder={target?.kind === 'file' ? target.title : 'Enter a URL'}
                            placeholderTextColor={theme.colors.textSecondary}
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardType="url"
                            returnKeyType="go"
                            selectTextOnFocus
                            style={styles.addressInput}
                        />
                    </View>
                    <IconButton
                        icon="return-down-back"
                        label="Go to address"
                        onPress={handleAddressSubmit}
                    />
                </View>
            ) : null}

            {canPreview && file && (
                <View style={styles.addressBar}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text selectable accessibilityLabel="File location"
                            style={{ color: theme.colors.textSecondary, fontSize: 12 }}>
                            {feedback.startsWith('Clipboard unavailable') ? file.path : file.folder}
                        </Text>
                        {!!feedback && <Text accessibilityLiveRegion="polite"
                            style={{ color: theme.colors.text, fontSize: 12 }}>{feedback}</Text>}
                    </View>
                    <IconButton icon="copy-outline" label="Copy file path" disabled={busy}
                        onPress={() => fileAction('copy')} />
                    {file.windows && <IconButton icon="folder-open-outline" label="Show in folder" disabled={busy}
                        onPress={() => fileAction('reveal')} />}
                </View>
            )}
            {canEmbedUrl && !directMedia && !localPreviewDenied ? (
                <View style={styles.viewportBar}>
                    <View style={styles.viewportToggle}>
                        <ViewportButton
                            icon="desktop-outline"
                            label="Responsive preview"
                            active={viewport === 'responsive'}
                            onPress={() => setViewport('responsive')}
                        />
                        <ViewportButton
                            icon="phone-portrait-outline"
                            label="Mobile preview"
                            active={viewport === 'mobile'}
                            onPress={() => setViewport('mobile')}
                        />
                    </View>
                    {viewport === 'mobile' ? (
                        <View style={styles.mobileControls}>
                            <View style={styles.devicePickerWrap}>
                                <NativeOptionsPicker
                                    title="Preview device"
                                    triggerLabel={mobileDevice.name}
                                    sections={[{
                                        key: 'devices',
                                        options: MOBILE_DEVICES.map((device) => ({ key: device.id, label: `${device.name} (${device.width} x ${device.height})` })),
                                    }]}
                                    selectedKey={mobileDevice.id}
                                    onSelect={(key) => setMobileDeviceId(key as MobileDeviceId)}
                                >
                                    <View style={styles.devicePickerTrigger}>
                                        <Text style={styles.devicePickerText} numberOfLines={1}>{mobileDevice.name}</Text>
                                        <Ionicons name="chevron-down" size={13} color={theme.colors.textSecondary} />
                                    </View>
                                </NativeOptionsPicker>
                            </View>
                            <IconButton
                                icon="phone-landscape-outline"
                                label="Rotate device"
                                onPress={() => setMobileOrientation((current) => current === 'portrait' ? 'landscape' : 'portrait')}
                            />
                        </View>
                    ) : null}
                </View>
            ) : null}

            {mode === 'files' ? (
                <View style={styles.content}>{children}</View>
            ) : !target ? (
                <EmptyPreview title="No preview yet" subtitle="Live websites and previewable artifacts will appear here." />
            ) : localPreviewDenied ? (
                <EmptyPreview
                    title="Local preview access is blocked"
                    subtitle="Allow Local Network Access for this site in your browser settings, then reload the preview."
                    actionLabel="Reload"
                    onAction={() => setReloadKey((current) => current + 1)}
                />
            ) : directMedia && target.kind === 'url' && /^https:\/\//i.test(target.uri) && browserAddress(target.uri) ? (
                <ArtifactViewer key={target.id + revision} sessionId={sessionId} url={target.uri} mime={urlMime} name={target.title} />
            ) : canEmbedUrl ? (
                viewport === 'mobile' ? (
                    <MobilePreviewFrame
                        device={mobileDevice}
                        orientation={mobileOrientation}
                        reloadKey={`${target.id}:${revision}`}
                        uri={target.uri}
                        title={target.title}
                        onHome={() => setReloadKey((current) => current + 1)}
                    />
                ) : (
                    <View style={styles.webFrameWrap}>
                        <PreviewIframe
                            reloadKey={`${target.id}:${revision}`}
                            uri={target.uri}
                            title={target.title}
                        />
                    </View>
                )
            ) : target.kind === 'url' ? (
                <EmptyPreview
                    title={target.title}
                    subtitle={blockedPreviewMessage(target.uri)}
                    actionLabel="Open"
                    onAction={handleOpenExternal}
                />
            ) : target.kind === 'file' ? (
                <SessionFilePreview key={sessionId + ':' + target.id + ':' + revision} sessionId={sessionId} projectPath={projectPath} target={target} />
            ) : (
                <EmptyPreview
                    title={target.title}
                    subtitle="This artifact cannot be embedded here yet."
                    actionLabel="Open"
                    onAction={handleOpenExternal}
                />
            )}
        </View>
    );
});

function PreviewIframe({
    reloadKey,
    uri,
    title,
    width = '100%',
    height = '100%',
    borderRadius = 0,
    onLoad,
}: {
    reloadKey: string;
    uri: string;
    title: string;
    width?: number | string;
    height?: number | string;
    borderRadius?: number;
    onLoad?: () => void;
}) {
    const { theme } = useUnistyles();
    return React.createElement('iframe', {
        key: reloadKey,
        src: uri,
        title,
        referrerPolicy: 'no-referrer',
        allowFullScreen: true,
        onLoad,
        sandbox: 'allow-forms allow-popups allow-scripts',
        style: {
            display: 'block',
            border: '0',
            width,
            height,
            borderRadius,
            backgroundColor: theme.colors.surface,
        },
    });
}

function MobilePreviewFrame({
    device,
    orientation,
    reloadKey,
    uri,
    title,
    onHome,
}: {
    device: (typeof MOBILE_DEVICES)[number];
    orientation: MobileOrientation;
    reloadKey: string;
    uri: string;
    title: string;
    onHome: () => void;
}) {
    const [availableSize, setAvailableSize] = React.useState({ width: 0, height: 0 });
    const [navigationDepth, setNavigationDepth] = React.useState(0);
    const navigationDepthRef = React.useRef(0);
    const observedHistoryLengthRef = React.useRef<number | null>(null);
    const pendingBackRef = React.useRef(false);
    const screenWidth = orientation === 'portrait' ? device.width : device.height;
    const screenHeight = orientation === 'portrait' ? device.height : device.width;
    const shellWidth = screenWidth + 12;
    const shellHeight = screenHeight + 12;
    const controlsHeight = 42;
    const simulatorHeight = shellHeight + controlsHeight;
    const scale = availableSize.width > 0 && availableSize.height > 0
        ? Math.min(1, Math.max(0.1, Math.min((availableSize.width - 24) / shellWidth, (availableSize.height - 24) / simulatorHeight)))
        : 0;

    const handleLayout = React.useCallback((event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        setAvailableSize((current) => current.width === width && current.height === height ? current : { width, height });
    }, []);

    React.useEffect(() => {
        navigationDepthRef.current = 0;
        observedHistoryLengthRef.current = null;
        pendingBackRef.current = false;
        setNavigationDepth(0);
    }, [reloadKey]);

    React.useEffect(() => {
        if (Platform.OS !== 'web' || typeof window === 'undefined') return;

        const syncHistoryState = () => {
            const observedLength = observedHistoryLengthRef.current;
            if (observedLength !== null && window.history.length > observedLength) {
                const nextDepth = navigationDepthRef.current + window.history.length - observedLength;
                navigationDepthRef.current = nextDepth;
                observedHistoryLengthRef.current = window.history.length;
                setNavigationDepth(nextDepth);
            }
        };
        const interval = window.setInterval(syncHistoryState, 300);
        return () => window.clearInterval(interval);
    }, []);

    const handleFrameLoad = React.useCallback(() => {
        if (Platform.OS !== 'web' || typeof window === 'undefined') return;
        const observedLength = observedHistoryLengthRef.current;
        if (observedLength === null) {
            observedHistoryLengthRef.current = window.history.length;
            return;
        }
        if (pendingBackRef.current) {
            pendingBackRef.current = false;
            return;
        }

        const addedEntries = Math.max(1, window.history.length - observedLength);
        const nextDepth = navigationDepthRef.current + addedEntries;
        navigationDepthRef.current = nextDepth;
        observedHistoryLengthRef.current = Math.max(observedLength, window.history.length);
        setNavigationDepth(nextDepth);
    }, []);

    const handleBack = React.useCallback(() => {
        if (Platform.OS === 'web' && typeof window !== 'undefined' && navigationDepthRef.current > 0) {
            const nextDepth = navigationDepthRef.current - 1;
            navigationDepthRef.current = nextDepth;
            pendingBackRef.current = true;
            setNavigationDepth(nextDepth);
            window.history.back();
        }
    }, []);

    return (
        <View style={styles.mobileStage} onLayout={handleLayout}>
            {scale > 0 ? (
                <View style={{ width: shellWidth * scale, height: simulatorHeight * scale }}>
                    <View style={[
                        styles.simulator,
                        {
                            width: shellWidth,
                            height: simulatorHeight,
                            transform: [{ scale }],
                            ...(Platform.OS === 'web' ? { transformOrigin: 'top left' as any } : {}),
                        },
                    ]}>
                        <View style={[styles.deviceShell, { width: shellWidth, height: shellHeight }]}>
                            <PreviewIframe
                                reloadKey={reloadKey}
                                uri={uri}
                                title={`${title} on ${device.name}`}
                                width={screenWidth}
                                height={screenHeight}
                                borderRadius={24}
                                onLoad={handleFrameLoad}
                            />
                        </View>
                        <View style={styles.simulatorControls}>
                            <SimulatorButton
                                icon="chevron-back"
                                label="Go back"
                                disabled={navigationDepth === 0}
                                onPress={handleBack}
                            />
                            <SimulatorButton
                                icon="ellipse-outline"
                                label="Go home"
                                onPress={onHome}
                            />
                        </View>
                    </View>
                </View>
            ) : null}
        </View>
    );
}

function SimulatorButton({
    icon,
    label,
    disabled = false,
    onPress,
}: {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    disabled?: boolean;
    onPress: () => void;
}) {
    const { theme } = useUnistyles();
    return (
        <Pressable
            accessibilityLabel={label}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => [styles.simulatorButton, disabled && styles.disabled, pressed && styles.pressed]}
        >
            <Ionicons name={icon} size={18} color={theme.colors.textSecondary} />
        </Pressable>
    );
}

function titleForAddress(uri: string): string {
    try {
        const url = new URL(uri);
        return url.hostname || uri;
    } catch {
        return uri;
    }
}

function canEmbedPreviewUrl(uri: string): boolean {
    if (Platform.OS !== 'web') return false;
    return canEmbedSessionPreviewUrl(uri, typeof window !== 'undefined' ? window.location.origin : undefined);
}

function blockedPreviewMessage(uri: string): string {
    try {
        const host = new URL(uri).hostname;
        if (host.endsWith('.here.now')) {
            return 'here.now sites block embedded browser previews. Open this site in a new tab to view it.';
        }
    } catch {
        // Fall through to the generic message.
    }

    return 'This website blocks embedded previews. Open it in a new tab to view it.';
}

function SessionFilePreview({
    sessionId,
    projectPath,
    target,
}: {
    sessionId: string;
    projectPath?: string | null;
    target: SessionPreviewTarget;
}) {
    const { theme } = useUnistyles();
    const [state, setState] = React.useState<
        | { kind: 'loading' }
        | { kind: 'error'; message: string }
        | { kind: 'blob'; url: string; mime: string; blendPath?: string }
        | { kind: 'stream'; url: string; mime: string; blendPath?: string }
        | { kind: 'site'; url: string }
        | { kind: 'static'; html: string }
        | { kind: 'markdown'; text: string }
    >({ kind: 'loading' });

    React.useEffect(() => {
        let cancelled = false;
        const controller = new AbortController();
        let objectUrl: string | null = null;
        const linkedUrls: string[] = [];
        setState({ kind: 'loading' });

        (async () => {
            try {
                const readablePaths = sessionReadablePathCandidates(target.uri, projectPath);
                const stream = Platform.OS === 'web' ? {} : undefined;
                let response = await sessionReadFile(sessionId, readablePaths[0], controller.signal, stream);
                let readablePath = readablePaths[0];
                for (let i = 1; !response.success && i < readablePaths.length; i++) {
                    readablePath = readablePaths[i];
                    if (cancelled || /size limit|preview expired/i.test(response.error ?? '')) break;
                    response = await sessionReadFile(sessionId, readablePath, controller.signal, stream);
                }
                if (cancelled) return;
                const blendPath = /\.blend$/i.test(readablePath) ? readablePath : undefined;
                if (response.success && response.streamSize && response.hash) {
                    const { hash, streamSize } = response;
                    const mime = mimeForPath(readablePath);
                    const url = await openStream(streamSize, mime, target.title, controller.signal, async offset => {
                        const part = await sessionReadFile(sessionId, readablePath, controller.signal, { offset, hash });
                        return part.success && part.hash === hash ? part.content : undefined;
                    });
                    if (!cancelled) setState({ kind: 'stream', url, mime, blendPath });
                    return;
                }
                if (!response.success || response.content === undefined) {
                    setState({ kind: 'error', message: friendlyReadError(response.error, target.title) });
                    return;
                }

                const mime = mimeForPath(readablePath);
                if (mime === 'text/html' && Platform.OS === 'web') {
                    const url = await openHtmlSite(readablePath, response.content, async path => {
                        const result = await sessionReadFile(sessionId, path, controller.signal);
                        return result.success ? result.content : undefined;
                    }, controller.signal, () => setState({ kind: 'error', message: 'Preview disconnected. Reload to reconnect.' }));
                    if (cancelled) return;
                    if (url) {
                        setState({ kind: 'site', url });
                        return;
                    }
                    const source = new TextDecoder().decode(decodeBase64(response.content));
                    const html = await mobileHtml(readablePath, source, async path => {
                        if (cancelled) return;
                        const result = await sessionReadFile(sessionId, path, controller.signal);
                        return result.success ? result.content : undefined;
                    }, async (path, type) => {
                        if (cancelled) return;
                        const signal = controller.signal;
                        const result = await sessionReadFile(sessionId, path, signal, {});
                        if (!result.success || cancelled) return;
                        let asset: Blob;
                        if (result.streamSize && result.hash) {
                            const hash = result.hash;
                            const url = await openStream(result.streamSize, type, path.split('/').pop()!, signal, async offset => {
                                const chunk = await sessionReadFile(sessionId, path, signal, { offset, hash });
                                return chunk.hash === hash ? chunk.content : undefined;
                            });
                            const response = await fetch(url, { signal });
                            if (!response.ok) return;
                            asset = await response.blob();
                        } else if (result.content) {
                            asset = new Blob([decodeBase64(result.content).slice().buffer as ArrayBuffer]);
                        } else return;
                        if (cancelled) return;
                        const link = URL.createObjectURL(asset.slice(0, asset.size, type));
                        linkedUrls.push(link);
                        return link;
                    });
                    if (!cancelled) setState({ kind: 'static', html });
                    return;
                }
                const bytes = decodeBase64(response.content);
                if (mime === 'text/markdown') {
                    setState({ kind: 'markdown', text: new TextDecoder().decode(bytes) });
                    return;
                }

                if (Platform.OS === 'web' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
                    const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
                    objectUrl = URL.createObjectURL(new Blob([arrayBuffer], { type: mime }));
                    setState({ kind: 'blob', url: objectUrl, mime, blendPath });
                    return;
                }

                setState({ kind: 'error', message: 'Open this artifact externally to preview it.' });
            } catch {
                if (!cancelled) setState({ kind: 'error', message: 'Could not preview this artifact.' });
            }
        })();

        return () => {
            cancelled = true;
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            linkedUrls.forEach(url => URL.revokeObjectURL(url));
        };
    }, [projectPath, sessionId, target.id, target.uri]);

    // Only transfer focus if the user hasn't moved on during the remote file read.
    const focusModel = React.useRef(true);
    React.useLayoutEffect(() => {
        if (Platform.OS !== 'web' || state.kind !== 'loading' || (!mimeForPath(target.uri).startsWith('model/') && !/\.blend$/i.test(target.uri))) return;
        const cancel = () => { focusModel.current = false; };
        document.addEventListener('focusin', cancel);
        document.addEventListener('input', cancel);
        return () => {
            document.removeEventListener('focusin', cancel);
            document.removeEventListener('input', cancel);
        };
    }, [state.kind, target.uri]);

    if (state.kind === 'loading') {
        return (
            <View style={styles.empty}>
                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
            </View>
        );
    }

    if (state.kind === 'stream') {
        return <ArtifactViewer sessionId={sessionId} url={state.url} mime={state.mime} name={target.title} blendPath={state.blendPath} focusModel={focusModel.current} streaming />;
    }
    if (state.kind === 'markdown') {
        return (
            <ScrollView style={styles.content} contentContainerStyle={styles.markdownContent}>
                <MarkdownView markdown={state.text} sessionId={sessionId} />
            </ScrollView>
        );
    }

    if (state.kind === 'static') {
        return <View style={styles.webFrameWrap}>
            {React.createElement('iframe', { sandbox: 'allow-scripts', srcDoc: state.html, title: target.title,
                referrerPolicy: 'no-referrer', style: { width: '100%', height: '100%', border: 0, background: 'white' } })}
        </View>;
    }
    if (state.kind === 'blob' && (/^(audio|video|model)\//.test(state.mime) || state.mime.includes('android.package')
        || state.mime === 'application/octet-stream' || state.mime === 'text/plain')) {
        return <ArtifactViewer sessionId={sessionId} url={state.url} mime={state.mime} name={target.title} blendPath={state.blendPath} focusModel={focusModel.current} />;
    }
    if (state.kind === 'blob' || state.kind === 'site') {
        if (state.kind === 'blob' && state.mime.startsWith('image/')) {
            return (
                <View style={styles.webFrameWrap}>
                    <Image source={{ uri: state.url }} style={styles.previewImage} resizeMode="contain" />
                </View>
            );
        }
        return (
            <View style={styles.webFrameWrap}>
                {React.createElement('iframe', {
                    referrerPolicy: 'no-referrer',
                    sandbox: state.kind === 'site' ? 'allow-scripts allow-same-origin'
                        : state.mime === 'application/pdf' ? undefined : 'allow-scripts',
                    src: state.url,
                    title: target.title,
                    style: {
                        border: '0',
                        width: '100%',
                        height: '100%',
                        backgroundColor: theme.colors.surface,
                    },
                })}
            </View>
        );
    }

    return (
        <EmptyPreview
            title={target.title}
            subtitle={state.message}
        />
    );
}

function externalUriForTarget(target: SessionPreviewTarget): string {
    if (target.kind !== 'file') {
        return target.uri;
    }

    if (target.uri.startsWith('file://')) {
        return target.uri;
    }

    const normalized = target.uri.replaceAll('\\', '/');
    const withLeadingSlash = /^[A-Za-z]:\//.test(normalized) ? `/${normalized}` : normalized;
    return `file://${encodeURI(withLeadingSlash)}`;
}

function ModeButton({
    icon,
    label,
    active,
    onPress,
}: {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    active: boolean;
    onPress: () => void;
}) {
    const { theme } = useUnistyles();
    return (
        <Pressable
            onPress={onPress}
            style={({ pressed }) => [
                styles.modeButton,
                active && { backgroundColor: theme.colors.surface },
                pressed && styles.pressed,
            ]}
        >
            <Ionicons name={icon} size={14} color={active ? theme.colors.text : theme.colors.textSecondary} />
            <Text style={[styles.modeText, active && { color: theme.colors.text }]} numberOfLines={1}>
                {label}
            </Text>
        </Pressable>
    );
}

function useLocalPreviewPermission(uri: string | null): LocalPreviewPermission {
    const [permission, setPermission] = React.useState<LocalPreviewPermission>('unknown');

    React.useEffect(() => {
        if (!uri || !isHostedPageAccessingLoopback(uri)) {
            setPermission('unsupported');
            return;
        }

        const permissions = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
        if (!permissions?.query) {
            setPermission('unsupported');
            return;
        }

        let active = true;
        let status: PermissionStatus | null = null;
        const updatePermission = () => {
            if (active && status) setPermission(status.state);
        };

        permissions.query({ name: 'local-network-access' as PermissionName })
            .then((result) => {
                if (!active) return;
                status = result;
                updatePermission();
                status.addEventListener?.('change', updatePermission);
            })
            .catch(() => {
                if (active) setPermission('unsupported');
            });

        return () => {
            active = false;
            status?.removeEventListener?.('change', updatePermission);
        };
    }, [uri]);

    return permission;
}

function isHostedPageAccessingLoopback(uri: string): boolean {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || window.location.protocol !== 'https:') {
        return false;
    }

    try {
        const host = new URL(uri).hostname.toLowerCase();
        return isLoopbackPreviewHost(host) && host !== '0.0.0.0';
    } catch {
        return false;
    }
}

function ViewportButton({
    icon,
    label,
    active,
    onPress,
}: {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    active: boolean;
    onPress: () => void;
}) {
    const { theme } = useUnistyles();
    return (
        <Pressable
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            onPress={onPress}
            style={({ pressed }) => [
                styles.viewportButton,
                active && { backgroundColor: theme.colors.surface },
                pressed && styles.pressed,
            ]}
        >
            <Ionicons name={icon} size={16} color={active ? theme.colors.text : theme.colors.textSecondary} />
        </Pressable>
    );
}

function IconButton({
    icon,
    label,
    onPress,
    disabled = false,
}: {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    onPress: () => void;
    disabled?: boolean;
}) {
    const { theme } = useUnistyles();
    return (
        <Pressable
            accessibilityLabel={label}
            accessibilityRole="button"
            disabled={disabled}
            {...(Platform.OS === 'web' ? { title: label } : {})}
            onPress={onPress}
            hitSlop={6}
            style={({ pressed }) => [styles.iconButton, (pressed || disabled) && styles.pressed]}
        >
            <Ionicons name={icon} size={18} color={theme.colors.textSecondary} />
        </Pressable>
    );
}

function EmptyPreview({
    title,
    subtitle,
    actionLabel,
    onAction,
}: {
    title: string;
    subtitle: string;
    actionLabel?: string;
    onAction?: () => void;
}) {
    const { theme } = useUnistyles();
    return (
        <View style={styles.empty}>
            <View style={styles.emptyIconWrap}>
                <Ionicons name="eye-outline" size={30} color={theme.colors.textSecondary} />
            </View>
            <Text style={styles.emptyTitle} numberOfLines={2}>{title}</Text>
            <Text style={styles.emptySubtitle}>{subtitle}</Text>
            {actionLabel && onAction ? (
                <Pressable onPress={onAction} style={({ pressed }) => [styles.openButton, pressed && styles.pressed]}>
                    <Text style={styles.openButtonText}>{actionLabel}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create((theme) => ({
    container: {
        flex: 1,
        backgroundColor: theme.colors.groupped.background,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderLeftColor: theme.colors.divider,
    },
    topBar: {
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    tabRow: {
        flex: 1,
        flexDirection: 'row',
        gap: 2,
        padding: 2,
        borderRadius: 8,
        backgroundColor: theme.colors.groupped.background,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    modeButton: {
        minWidth: 0,
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
    },
    modeText: {
        minWidth: 0,
        fontSize: 12,
        color: theme.colors.textSecondary,
    },
    actions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
    },
    addressBar: {
        minHeight: 42,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
        backgroundColor: theme.colors.groupped.background,
    },
    addressInputWrap: {
        minWidth: 0,
        flex: 1,
        height: 30,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        borderRadius: 7,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    addressInput: {
        minWidth: 0,
        flex: 1,
        height: 28,
        paddingVertical: 0,
        paddingHorizontal: 0,
        color: theme.colors.text,
        fontSize: 13,
    },
    viewportBar: {
        minHeight: 42,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
        backgroundColor: theme.colors.groupped.background,
    },
    viewportToggle: {
        height: 30,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        padding: 2,
        borderRadius: 7,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    viewportButton: {
        width: 32,
        height: 24,
        borderRadius: 5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    mobileControls: {
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 4,
    },
    devicePickerWrap: {
        width: 132,
    },
    devicePickerTrigger: {
        minWidth: 0,
        height: 30,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
        paddingHorizontal: 9,
        borderRadius: 7,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    devicePickerText: {
        minWidth: 0,
        flex: 1,
        fontSize: 12,
        color: theme.colors.text,
    },
    iconButton: {
        width: 30,
        height: 30,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
    },
    pressed: {
        opacity: 0.65,
    },
    content: {
        flex: 1,
    },
    webFrameWrap: {
        flex: 1,
        backgroundColor: theme.colors.surface,
    },
    mobileStage: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        backgroundColor: theme.colors.groupped.background,
    },
    deviceShell: {
        padding: 6,
        borderRadius: 30,
        overflow: 'hidden',
        backgroundColor: '#171719',
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.24,
        shadowRadius: 18,
    },
    simulator: {
        alignItems: 'center',
    },
    simulatorControls: {
        height: 42,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 22,
    },
    simulatorButton: {
        width: 34,
        height: 34,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 17,
    },
    disabled: {
        opacity: 0.3,
    },
    previewImage: {
        width: '100%',
        height: '100%',
    },
    markdownContent: {
        padding: 16,
    },
    empty: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 22,
        gap: 8,
    },
    emptyIconWrap: {
        width: 62,
        height: 62,
        borderRadius: 31,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        marginBottom: 8,
    },
    emptyTitle: {
        fontSize: 15,
        fontWeight: '600',
        color: theme.colors.text,
        textAlign: 'center',
    },
    emptySubtitle: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        lineHeight: 18,
    },
    openButton: {
        marginTop: 8,
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 7,
        backgroundColor: theme.colors.text,
    },
    openButtonText: {
        fontSize: 13,
        fontWeight: '600',
        color: theme.colors.surface,
    },
}));
