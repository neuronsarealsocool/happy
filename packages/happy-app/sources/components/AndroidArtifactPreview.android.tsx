import * as React from 'react';
import { ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUnistyles } from 'react-native-unistyles';
import { WebView } from 'react-native-webview';
import * as Files from 'expo-file-system/legacy';
import * as Intent from 'expo-intent-launcher';
import * as Sharing from 'expo-sharing';
import { sessionReadFile } from '@/sync/ops';
import { decodeBase64 } from '@/encryption/base64';
import { friendlyReadError, mimeForPath, sessionReadablePathCandidates } from '@/desktopPreview/sessionFiles';
import { mobileHtml } from '@/desktopPreview/mobileHtml';
import { browserAddress } from '@/desktopPreview/browser';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { MarkdownView } from './markdown/MarkdownView';
import type { ArtifactPreviewProps } from './AndroidArtifactPreview';

type Preview =
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'website'; uri: string }
    | { kind: 'pdf'; uri: string }
    | { kind: 'image'; uri: string }
    | { kind: 'markdown'; text: string }
    | { kind: 'html'; html: string };

export function AndroidArtifactPreview(props: ArtifactPreviewProps) {
    const [revision, reload] = React.useReducer((n: number) => n + 1, 0);
    const focused = useIsFocused();
    return (
        <Modal visible={focused} animationType="slide" onRequestClose={props.onClose} statusBarTranslucent>
            <Viewer {...props} key={revision} reload={reload} />
        </Modal>
    );
}

function Viewer({ target, projectPath, sessionId, onClose, reload }: ArtifactPreviewProps & { reload: () => void }) {
    const { theme } = useUnistyles();
    const insets = useSafeAreaInsets();
    const [state, setState] = React.useState<Preview>({ kind: 'loading' });
    const [canGoBack, setCanGoBack] = React.useState(false);
    const web = React.useRef<WebView>(null);
    const file = React.useRef<{ bytes: string; mime: string; path: string } | null>(null);
    const [opening, setOpening] = React.useState(false);

    React.useEffect(() => {
        let active = true;
        const read = async (path: string) => {
            if (!active) return;
            const result = await sessionReadFile(sessionId, path);
            return result.success ? result.content : undefined;
        };
        const load = async (): Promise<Preview> => {
            if (target.kind === 'url') {
                const uri = browserAddress(target.uri);
                if (!uri) return { kind: 'error', message: 'Invalid web address.' };
                const mime = mimeForPath(uri.split(/[?#]/)[0]);
                if (mime === 'application/pdf') return { kind: 'pdf', uri };
                return { kind: 'website', uri };
            }
            let error;
            for (const path of sessionReadablePathCandidates(target.uri, projectPath)) {
                if (!active) break;
                const result = await sessionReadFile(sessionId, path);
                if (!result.success || !result.content) {
                    error = result.error;
                    continue;
                }
                const mime = mimeForPath(path);
                const bytes = result.content;
                file.current = { path, mime, bytes };
                if (mime === 'application/pdf') return { kind: 'pdf', uri: path };
                if (/^(video|audio|model)\//.test(mime) || mime.includes('android.package')) {
                    return { kind: 'error', message: 'Use Open externally or Share for this file type.' };
                }
                if (mime.startsWith('image/')) return { kind: 'image', uri: 'data:' + mime + ';base64,' + bytes };
                const text = new TextDecoder().decode(decodeBase64(bytes));
                if (mime === 'text/markdown') return { kind: 'markdown', text };
                if (mime === 'text/html') return { kind: 'html', html: await mobileHtml(path, text, read) };
                break;
            }
            return { kind: 'error', message: friendlyReadError(error, target.title) };
        };
        load().then(next => {
            if (active) setState(next);
        }).catch(() => {
            if (active) setState({ kind: 'error', message: 'Could not load the preview. Try reloading or opening the file.' });
        });
        return () => { active = false; };
    }, [sessionId, projectPath, target]);

    const open = async (share: boolean) => {
        if (opening) return;
        setOpening(true);
        try {
            if (target.kind === 'url') {
                const uri = browserAddress(target.uri);
                if (uri) await openExternalUrl(uri);
                return;
            }
            const local = file.current;
            if (!local || !Files.cacheDirectory) throw new Error();
            const name = local.path.split(/[\\/]/).pop()!.replace(/[^\w.-]/g, '_');
            const uri = Files.cacheDirectory + 'artifact-' + Date.now() + '-' + name;
            await Files.writeAsStringAsync(uri, local.bytes, { encoding: Files.EncodingType.Base64 });
            if (share) {
                await Sharing.shareAsync(uri, { mimeType: local.mime });
            } else {
                await Intent.startActivityAsync('android.intent.action.VIEW', {
                    data: await Files.getContentUriAsync(uri), type: local.mime, flags: 1,
                });
            }
        } catch {
            Alert.alert('Could not open file', 'Choose Share or install an app that supports this file type.');
        } finally {
            setOpening(false);
        }
    };

    const action = (icon: React.ComponentProps<typeof Ionicons>['name'], label: string, press: () => void) => (
        <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press} style={styles.action}>
            <Ionicons name={icon} color={theme.colors.textLink} size={23} />
        </Pressable>
    );
    const isWeb = state.kind === 'website';
    return (
        <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, backgroundColor: theme.colors.surface }}>
            <View style={[styles.toolbar, { borderColor: theme.colors.divider }]}>
                {action('close', 'Close preview', onClose)}
                {canGoBack && action('arrow-back', 'Previous page', () => web.current?.goBack())}
                <Text style={[styles.title, { color: theme.colors.text }]} numberOfLines={1} ellipsizeMode="middle">{target.title}</Text>
                {action('refresh', 'Reload preview', reload)}
                {file.current && action('share-outline', 'Share file', () => void open(true))}
                {(file.current || target.kind === 'url') && action('open-outline', 'Open externally', () => void open(false))}
            </View>
            {state.kind === 'loading' && <ActivityIndicator style={styles.center} size="large" />}
            {state.kind === 'image' && <Image source={{ uri: state.uri }} style={styles.image} resizeMode="contain" accessibilityLabel={target.title} />}
            {state.kind === 'markdown' && (
                <ScrollView contentContainerStyle={{ padding: 18 }}>
                    <MarkdownView markdown={state.text} sessionId={sessionId} />
                </ScrollView>
            )}
            {(state.kind === 'pdf' || state.kind === 'error') && (
                <View style={styles.center}>
                    <Ionicons name={state.kind === 'pdf' ? 'document-text-outline' : 'alert-circle-outline'} size={46} color={theme.colors.textSecondary} />
                    <Text style={{ color: theme.colors.text, textAlign: 'center' }}>{state.kind === 'pdf' ? target.title : state.message}</Text>
                    <Pressable accessibilityRole="button" onPress={state.kind === 'pdf' ? () => void open(false) : reload} style={styles.button}>
                        <Text style={styles.buttonLabel}>{state.kind === 'pdf' ? 'Open PDF' : 'Retry'}</Text>
                    </Pressable>
                </View>
            )}
            {(state.kind === 'html' || isWeb) && (
                <WebView
                    ref={web}
                    source={isWeb ? { uri: state.uri } : { html: state.html }}
                    originWhitelist={['*']}
                    onShouldStartLoadWithRequest={({ url }) => url === 'about:blank' || (isWeb && !!browserAddress(url) && /^https?:\/\//i.test(url))}
                    onNavigationStateChange={navigation => setCanGoBack(navigation.canGoBack)}
                    allowFileAccess={false}
                    allowFileAccessFromFileURLs={false}
                    allowUniversalAccessFromFileURLs={false}
                    thirdPartyCookiesEnabled={false}
                    geolocationEnabled={false}
                    domStorageEnabled={isWeb}
                    mixedContentMode="never"
                    setBuiltInZoomControls
                    setDisplayZoomControls={false}
                    startInLoadingState
                    onOpenWindow={() => {}}
                    onError={() => setState({ kind: 'error', message: 'Preview unavailable. Reload or open externally.' })}
                    onRenderProcessGone={() => setState({ kind: 'error', message: 'The page stopped responding.' })}
                />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    toolbar: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 4 },
    title: { flex: 1, fontSize: 16, fontWeight: '600' },
    action: { width: 48, height: 50, alignItems: 'center', justifyContent: 'center' },
    image: { width: '100%', flex: 1 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 18 },
    button: { paddingHorizontal: 22, paddingVertical: 13, backgroundColor: '#0866DD', borderRadius: 24 },
    buttonLabel: { color: 'white', fontSize: 16, fontWeight: '600' },
});
