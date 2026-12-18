import { AgentContentView } from '@/components/AgentContentView';
import { MobileGlassBackdrop } from '@/components/MobileGlass';
import { AgentGoalBar, type AgentGoalAction } from '@/components/AgentGoalBar';
import { AgentQuestionBanner } from '@/components/AgentQuestionBanner';
import { AgentInput } from '@/components/AgentInput';
import { resolveVisibleAgentGoalStatus } from '@/components/agentGoalStatus';
import type { MultiTextInputHandle } from '@/components/MultiTextInput';
import { layout } from '@/components/layout';
import {
    getAvailableModels,
    getAvailablePermissionModes,
    getEffortLevelsForModel,
    getRigCurrentModelOptionKey,
    resolveCurrentOption,
    EffortLevel,
} from '@/components/modelModeOptions';
import { getSuggestions } from '@/components/autocomplete/suggestions';
import { ChatHeaderView } from '@/components/ChatHeaderView';
import { ChatList } from '@/components/ChatList';
import { Deferred } from '@/components/Deferred';
import { EmptyMessages } from '@/components/EmptyMessages';
import { SessionProfilePictureAvatar } from '@/components/SessionProfilePictureAvatar';
import { VoiceAssistantStatusBar } from '@/components/VoiceAssistantStatusBar';
import { useDraft } from '@/hooks/useDraft';
import { useImagePicker } from '@/hooks/useImagePicker';
import { Modal } from '@/modal';
import { Modal as PreviewModal, ScrollView } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { voiceHooks } from '@/realtime/hooks/voiceHooks';
import { getCurrentVoiceConversationId, getCurrentVoiceSessionDurationSeconds, startRealtimeSession, stopRealtimeSession } from '@/realtime/RealtimeSession';
import { gitStatusSync } from '@/sync/gitStatusSync';
import { sessionAbort, sessionCancelCommunication, sessionGoalAction, sessionSetAgentModes, spawnSideChat, sessionKill, sessionArchive } from '@/sync/ops';
import { storage, useIsDataReady, useLocalSetting, useRealtimeStatus, useSessionMessages, useSessionPendingCommunications, useSessionUsage, useSetting, useSideChatSessions } from '@/sync/storage';
import { useSession } from '@/sync/storage';
import { getSessionForkSource } from '@/utils/sessionFork';
import { useSessionProfilePicture } from '@/utils/sessionProfilePictures';
import { cacheAndroidChatHeadSession, consumeAndroidChatHeadPendingReplies } from '@/utils/androidChatHeads';
import { useHappyAction } from '@/hooks/useHappyAction';
import { HappyError } from '@/utils/errors';
import { Session } from '@/sync/storageTypes';
import { sync } from '@/sync/sync';
import { t } from '@/text';
import { tracking } from '@/track';
import { getVoiceMessageCount, getVoiceOnboardingPromptLoadCount } from '@/sync/persistence';
import { isRunningOnMac } from '@/utils/platform';
import { useDeviceType, useHeaderHeight, useIsLandscape, useIsTablet } from '@/utils/responsive';
import { FilesSidebar, SidebarMode } from '@/components/FilesSidebar';
import { PreviewPane } from '@/components/PreviewPane';
import { AndroidArtifactPreview } from '@/components/AndroidArtifactPreview';
import { AllFilesDiffView } from '@/components/AllFilesDiffView';
import { FileViewPanel } from '@/components/FileViewPanel';
import { GitFileStatus } from '@/sync/gitStatusFiles';
import { useOverlayNav } from '@/-session/sessionOverlayNav';
import { useSessionPreviewStore } from '@/-session/sessionPreviewStore';
import { formatPathRelativeToHome, getResumeCommandBlock, getSessionAvatarId, getSessionName, useSessionStatus } from '@/utils/sessionUtils';
import { discoverSessionPreviewTarget, presentedFiles, type SessionPreviewTarget } from '@/utils/sessionPreviewTargets';
import { ArtifactActionRow } from '@/components/MessageView';
import { useSessionQuickActions } from '@/hooks/useSessionQuickActions';
import { isVersionSupported, MINIMUM_CLI_VERSION } from '@/utils/versionUtils';
import { useKeyboardShortcuts } from '@/components/KeyboardShortcuts/KeyboardShortcutProvider';
import { openExternalUrl } from '@/utils/openExternalUrl';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as React from 'react';
import { useMemo } from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { ModelMode, PermissionMode } from '@/components/PermissionModeSelector';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import { performAgentGoalAction } from './agentGoalActionHandler';
import { MOBILE_GLASS_HEADER_HEIGHT } from '@/components/navigation/headerMetrics';
import {
    getRigIdentity,
    getRigReasoningSelection,
    isRigMetadata,
    isRigMetadataV1,
    isRigModelSelectionEnabled,
    isRigPermissionSelectionEnabled,
    isRigReasoningSelectionEnabled,
    rigCanAbort,
    rigCanBrowseFiles,
    rigCanReadFiles,
    rigCanUseAttachments,
    rigCanUseShell,
} from '@/sync/rig';
import { RigActivityBar } from '@/components/RigActivityBar';

export const SessionView = React.memo((props: { id: string }) => {
    const sessionId = props.id;
    const router = useRouter();
    const session = useSession(sessionId);
    const isDataReady = useIsDataReady();
    const { theme } = useUnistyles();
    const safeArea = useSafeAreaInsets();
    const isLandscape = useIsLandscape();
    const deviceType = useDeviceType();
    const headerHeight = useHeaderHeight();
    const mobileHeaderHeight = deviceType === 'phone' && Platform.OS !== 'web'
        ? Math.max(headerHeight, MOBILE_GLASS_HEADER_HEIGHT)
        : headerHeight;
    const contentRunsUnderHeader = deviceType === 'phone'
        && Platform.OS !== 'web'
        && !isLandscape;
    const realtimeStatus = useRealtimeStatus();
    const isTablet = useIsTablet();
    const { width: windowWidth } = useWindowDimensions();
    // Happy Agent offers readFile independently of shell and directory browsing.
    const fileDiffsSidebarEnabled = useSetting('fileDiffsSidebar')
        && rigCanBrowseFiles(session?.metadata) && rigCanUseShell(session?.metadata);
    const zenMode = useLocalSetting('zenMode');
    const [headerBackdropVisible, setHeaderBackdropVisible] = React.useState(false);

    React.useEffect(() => {
        setHeaderBackdropVisible(false);
    }, [sessionId]);
    const previewTarget = useSessionPreviewStore((state) => state.sessions[sessionId]?.target ?? null);
    const rightPaneMode = useSessionPreviewStore((state) => state.sessions[sessionId]?.mode ?? 'files');
    const rightPaneOpen = useSessionPreviewStore((state) => state.sessions[sessionId]?.isOpen ?? false);
    const savedRightPaneWidth = useSessionPreviewStore((state) => state.sessions[sessionId]?.width ?? null);
    const previewRefreshSignal = useSessionPreviewStore((state) => state.sessions[sessionId]?.refreshSignal ?? 0);
    const setRightPaneMode = useSessionPreviewStore((state) => state.setMode);
    const openRightPane = useSessionPreviewStore((state) => state.openPane);
    const collapseRightPane = useSessionPreviewStore((state) => state.collapsePane);
    const setRightPaneWidth = useSessionPreviewStore((state) => state.setWidth);
    const { registerShortcutHandler } = useKeyboardShortcuts();

    // Base condition: can we show the right-side desktop pane at all?
    const canShowRightPane = (isRunningOnMac() || Platform.OS === 'web')
        && windowWidth >= SIDEBAR_MIN_WINDOW_WIDTH
        && isDataReady && !!session;
    const hasRightPaneContent = fileDiffsSidebarEnabled || !!previewTarget;
    const canShowSidebar = canShowRightPane && fileDiffsSidebarEnabled;

    const showRightPane = canShowRightPane && hasRightPaneContent && !zenMode;
    const expandedRightPane = showRightPane && rightPaneOpen;
    const focused = useIsFocused();

    const defaultPaneWidth = Math.min(Math.max(Math.floor(windowWidth * 0.32), RIGHT_PANE_MIN_WIDTH), 460);
    const maxPaneWidth = Math.max(RIGHT_PANE_MIN_WIDTH, Math.min(RIGHT_PANE_MAX_WIDTH, windowWidth - 520));
    const rightPaneWidth = clampNumber(savedRightPaneWidth ?? defaultPaneWidth, RIGHT_PANE_MIN_WIDTH, maxPaneWidth);
    const collapsedPaneWidth = 42;

    // Animate diff sidebar width.
    //
    // On web we snap the value (duration: 0). The animated `width` change
    // triggers a flex-row reflow on every frame, which in turn re-measures
    // the entire chat tree (FlatList rows, message blocks). At ~60fps that
    // grinds to ~15fps on dev builds. Snapping skips the layout thrash —
    // the chat reflows once instead of 60 times. Native keeps the smooth
    // animation because it runs on Reanimated's UI thread.
    const sidebarAnim = useSharedValue(showRightPane ? 1 : 0);
    React.useEffect(() => {
        sidebarAnim.value = withTiming(showRightPane ? 1 : 0, {
            duration: Platform.OS === 'web' ? 0 : 250,
            easing: Easing.out(Easing.cubic),
        });
    }, [showRightPane]);
    const animatedSidebarStyle = useAnimatedStyle(() => ({
        width: sidebarAnim.value * (expandedRightPane ? rightPaneWidth : collapsedPaneWidth),
        opacity: sidebarAnim.value,
        overflow: 'hidden' as const,
    }), [collapsedPaneWidth, expandedRightPane, rightPaneWidth]);

    // Sidebar panels are user-managed and persisted in local settings so the
    // layout (which panels are open + which is active) survives reloads and
    // long absences. State is device-local, shared across sessions.
    const sidebarPanelsOpen = useLocalSetting('sidebarPanelsOpen') as SidebarMode[];
    const sidebarPanelActiveRaw = useLocalSetting('sidebarPanelActive') as SidebarMode | null;
    // Guard against an inconsistent persisted value: the active panel must be
    // one of the open panels, otherwise fall back to the last opened (or none).
    const sidebarPanelActive = React.useMemo<SidebarMode | null>(() => {
        if (sidebarPanelActiveRaw && sidebarPanelsOpen.includes(sidebarPanelActiveRaw)) {
            return sidebarPanelActiveRaw;
        }
        return sidebarPanelsOpen[sidebarPanelsOpen.length - 1] ?? null;
    }, [sidebarPanelActiveRaw, sidebarPanelsOpen]);

    const openSidebarPanel = React.useCallback((panel: SidebarMode) => {
        const cur = storage.getState().localSettings.sidebarPanelsOpen as SidebarMode[];
        const open = cur.includes(panel) ? cur : [...cur, panel];
        storage.getState().applyLocalSettings({ sidebarPanelsOpen: open, sidebarPanelActive: panel });
    }, []);
    const selectSidebarPanel = React.useCallback((panel: SidebarMode) => {
        const cur = storage.getState().localSettings.sidebarPanelsOpen as SidebarMode[];
        if (cur.includes(panel)) {
            storage.getState().applyLocalSettings({ sidebarPanelActive: panel });
        }
    }, []);
    // Raw panel removal (no side-chat teardown). Public closeSidebarPanel below
    // wraps this so closing the "Side chat" chip also tears down its children.
    const removeSidebarPanel = React.useCallback((panel: SidebarMode) => {
        const state = storage.getState().localSettings;
        const open = (state.sidebarPanelsOpen as SidebarMode[]).filter((p) => p !== panel);
        const active = state.sidebarPanelActive === panel
            ? (open[open.length - 1] ?? null)
            : (state.sidebarPanelActive as SidebarMode | null);
        storage.getState().applyLocalSettings({ sidebarPanelsOpen: open, sidebarPanelActive: active });
    }, []);

    // Side chats live inside the single "sideChat" panel as switchable tabs.
    // Creation is unified into the sidebar panel picker (the top "+") so there
    // is no separate per-tab add button. Which side chat is focused lives here
    // (not in the panel) so the picker can create-and-focus a new one in one go.
    const rawSideChats = useSideChatSessions(sessionId);
    const sideChatForkSource = session ? getSessionForkSource(session) : null;
    const [activeSideChatId, setActiveSideChatId] = React.useState<string | null>(null);
    // Optimistically hide a side chat the instant it's closed. The server's
    // /archive only flips active=false (not lifecycleState), so if the CLI is
    // already dead the fallback archive wouldn't drop the tab via
    // useSideChatSessions — this makes the tab disappear immediately regardless.
    const [closedSideChatIds, setClosedSideChatIds] = React.useState<Set<string>>(() => new Set());
    const sideChats = React.useMemo(
        () => rawSideChats.filter((s) => !closedSideChatIds.has(s.id)),
        [rawSideChats, closedSideChatIds],
    );
    // Prune closed ids once the underlying sessions actually leave the store, so
    // the set can't grow without bound.
    React.useEffect(() => {
        setClosedSideChatIds((prev) => {
            if (prev.size === 0) return prev;
            const live = new Set(rawSideChats.map((s) => s.id));
            const next = new Set<string>();
            let changed = false;
            prev.forEach((id) => { if (live.has(id)) next.add(id); else changed = true; });
            return changed ? next : prev;
        });
    }, [rawSideChats]);

    // Best-effort close: kill the agent, fall back to server-side archive.
    const archiveSideChatSession = React.useCallback((id: string) => {
        (async () => {
            const killed = await sessionKill(id);
            if (!killed.success) {
                await sessionArchive(id);
            }
            try {
                await sync.refreshSessions();
            } catch {
                // Broadcast sync reconciles shortly even if this flaked.
            }
        })();
    }, []);

    const [creatingSideChat, createSideChat] = useHappyAction(async () => {
        if (!sideChatForkSource) {
            throw new HappyError(t('sideChat.unavailable'), false);
        }
        const result = await spawnSideChat(sideChatForkSource);
        if (result.type === 'error') {
            throw new HappyError(result.errorMessage, true);
        }
        if (result.type === 'success') {
            setActiveSideChatId(result.sessionId);
            openSidebarPanel('sideChat');
        }
    });

    const closeSideChat = React.useCallback((id: string) => {
        const idx = sideChats.findIndex((s) => s.id === id);
        const neighbour = idx !== -1 ? (sideChats[idx - 1] ?? sideChats[idx + 1] ?? null) : null;
        setActiveSideChatId(neighbour?.id ?? null);
        setClosedSideChatIds((prev) => new Set(prev).add(id));
        if (!neighbour) {
            removeSidebarPanel('sideChat');
        }
        archiveSideChatSession(id);
    }, [sideChats, removeSidebarPanel, archiveSideChatSession]);

    // Closing the "Side chat" panel chip tears down every side chat at once.
    const closeAllSideChats = React.useCallback(() => {
        const ids = sideChats.map((s) => s.id);
        setActiveSideChatId(null);
        setClosedSideChatIds((prev) => {
            const next = new Set(prev);
            ids.forEach((id) => next.add(id));
            return next;
        });
        removeSidebarPanel('sideChat');
        ids.forEach(archiveSideChatSession);
    }, [sideChats, removeSidebarPanel, archiveSideChatSession]);

    const closeSidebarPanel = React.useCallback((panel: SidebarMode) => {
        if (panel === 'sideChat') {
            closeAllSideChats();
            return;
        }
        removeSidebarPanel(panel);
    }, [closeAllSideChats, removeSidebarPanel]);

    // Overlay state is managed as a browser-style history stack so the
    // sidebar's back / forward arrows can navigate between chat ↔ diff ↔ file
    // without a per-overlay close button. Stack + cursor live in one piece
    // of state so functional updates stay coordinated.
    type OverlayEntry =
        | { kind: 'none' }
        | { kind: 'diff'; file: string }
        | { kind: 'file'; path: string };
    const [overlayHistory, setOverlayHistory] = React.useState<{ stack: OverlayEntry[]; cursor: number }>(
        { stack: [{ kind: 'none' }], cursor: 0 }
    );
    const overlayCurrent = overlayHistory.stack[overlayHistory.cursor] ?? { kind: 'none' };
    const diffViewOpen = overlayCurrent.kind === 'diff';
    const fileViewPath = overlayCurrent.kind === 'file' ? overlayCurrent.path : null;
    const scrollToFile = overlayCurrent.kind === 'diff' ? overlayCurrent.file : null;

    const pushOverlay = React.useCallback((entry: OverlayEntry) => {
        setOverlayHistory((prev) => {
            const truncated = prev.stack.slice(0, prev.cursor + 1);
            truncated.push(entry);
            return { stack: truncated, cursor: truncated.length - 1 };
        });
    }, []);

    const handleSidebarFilePress = React.useCallback((file: GitFileStatus) => {
        if (file.status === 'deleted') return;
        pushOverlay({ kind: 'diff', file: file.fullPath });
    }, [pushOverlay]);
    const handleAllFilesFilePress = React.useCallback((filePath: string) => {
        pushOverlay({ kind: 'file', path: filePath });
    }, [pushOverlay]);

    // When sidebar capability is lost (screen too narrow, disabled), close views.
    // Don't close on zen mode toggle — keep the view visible.
    React.useEffect(() => {
        if (!canShowSidebar) {
            setOverlayHistory({ stack: [{ kind: 'none' }], cursor: 0 });
        }
    }, [canShowSidebar]);

    React.useEffect(() => {
        if (!fileDiffsSidebarEnabled && rightPaneMode === 'files') {
            if (previewTarget) {
                setRightPaneMode(sessionId, 'preview');
            } else {
                collapseRightPane(sessionId);
            }
        }
    }, [collapseRightPane, fileDiffsSidebarEnabled, previewTarget, rightPaneMode, sessionId, setRightPaneMode]);

    React.useEffect(() => {
        const unregisterFiles = registerShortcutHandler('pane.openFiles', () => {
            if (fileDiffsSidebarEnabled) {
                openRightPane(sessionId, 'files');
            }
        });
        const unregisterOpenLatest = registerShortcutHandler('artifact.openLatest', () => {
            if (previewTarget) {
                openExternalUrl(externalUriForPreviewTarget(previewTarget));
            }
        });
        return () => {
            unregisterFiles();
            unregisterOpenLatest();
        };
    }, [fileDiffsSidebarEnabled, openRightPane, previewTarget, registerShortcutHandler, sessionId]);

    // Right-side header content published by the active overlay (diff toggle / save button).
    const [headerRightSlot, setHeaderRightSlot] = React.useState<React.ReactNode>(null);

    // Wire intra-session back / forward into the global SidebarNavigator arrows.
    const canOverlayBack = overlayHistory.cursor > 0;
    const canOverlayForward = overlayHistory.cursor < overlayHistory.stack.length - 1;
    React.useEffect(() => {
        useOverlayNav.getState().publish({
            canBack: canOverlayBack,
            canForward: canOverlayForward,
            back: () => {
                if (!canOverlayBack) return false;
                setOverlayHistory((prev) => (
                    prev.cursor <= 0 ? prev : { ...prev, cursor: prev.cursor - 1 }
                ));
                return true;
            },
            forward: () => {
                if (!canOverlayForward) return false;
                setOverlayHistory((prev) => (
                    prev.cursor >= prev.stack.length - 1 ? prev : { ...prev, cursor: prev.cursor + 1 }
                ));
                return true;
            },
        });
        return () => useOverlayNav.getState().reset();
    }, [canOverlayBack, canOverlayForward]);

    // Compute header props based on session state
    const headerProps = useMemo(() => {
        if (!isDataReady) {
            return { title: '', folderName: undefined, isConnected: false, identityLine: undefined };
        }
        if (!session) {
            return { title: t('errors.sessionDeleted'), folderName: undefined, isConnected: false, identityLine: undefined };
        }
        const isConnected = session.presence === 'online';
        const pathSegments = session.metadata?.path?.split(/[/\\]/).filter(Boolean);
        const folderName = pathSegments?.[pathSegments.length - 1];
        const sessionName = getSessionName(session);
        const rigIdentity = getRigIdentity(session.metadata);
        return {
            title: sessionName,
            folderName,
            isConnected,
            identityLine: rigIdentity
                ? `${rigIdentity.clientName} · ${rigIdentity.providerName}${rigIdentity.modelName ? ` — ${rigIdentity.modelName}` : ''}`
                : undefined,
        };
    }, [session, isDataReady]);
    const headerAvatar = session ? (
        <SessionProfilePictureAvatar
            sessionId={sessionId}
            avatarId={getSessionAvatarId(session)}
            size={Platform.OS === 'web' ? 32 : (deviceType === 'phone' ? 44 : 28)}
            monochrome={!headerProps.isConnected}
            flavor={session.metadata?.flavor}
            clientId={session.metadata?.client?.id}
            editable
        />
    ) : null;
    const headerRight = session && deviceType === 'phone' && Platform.OS !== 'web'
        ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                <Ionicons name="call" size={25} color="#6C2CF6" />
                <Ionicons name="videocam" size={27} color="#6C2CF6" />
                <Ionicons name="information-circle" size={29} color="#6C2CF6" />
            </View>
        )
        : null;

    const mainContent = (
        <>
            {Platform.OS === 'web' && !showRightPane && focused && rightPaneOpen && rightPaneMode === 'preview' && previewTarget && (
                <PreviewModal visible onRequestClose={() => collapseRightPane(sessionId)}>
                    <PreviewPane sessionId={sessionId} projectPath={session?.metadata?.path}
                        target={previewTarget} mode="preview" refreshSignal={previewRefreshSignal}
                        filesEnabled={false} onModeChange={() => {}} onCollapse={() => collapseRightPane(sessionId)} />
                </PreviewModal>
            )}
            {Platform.OS === 'android' && rightPaneOpen && rightPaneMode === 'preview' && previewTarget && (
                <AndroidArtifactPreview
                    key={previewTarget.id + ':' + previewRefreshSignal}
                    sessionId={sessionId}
                    projectPath={session?.metadata?.path}
                    target={previewTarget}
                    onClose={() => collapseRightPane(sessionId)}
                />
            )}
            <MobileGlassBackdrop enabled={deviceType === 'phone' && Platform.OS !== 'web'} />
            {/* Status bar shadow for landscape mode */}
            {isLandscape && deviceType === 'phone' && (
                <View style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: safeArea.top,
                    backgroundColor: theme.colors.surface,
                    zIndex: 1000,
                    shadowColor: theme.colors.shadow.color,
                    shadowOffset: {
                        width: 0,
                        height: 2,
                    },
                    shadowOpacity: theme.colors.shadow.opacity,
                    shadowRadius: 3,
                    elevation: 5,
                }} />
            )}

            {/* Content based on state */}
            <View
                style={{
                    flex: 1,
                    paddingTop: !(isLandscape && deviceType === 'phone' && Platform.OS !== 'web')
                        ? contentRunsUnderHeader
                            ? 0
                            : safeArea.top + mobileHeaderHeight + (!isTablet && realtimeStatus !== 'disconnected' ? 32 : 0)
                        : 0,
                }}
            >
                {!isDataReady ? (
                    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                    </View>
                ) : !session ? (
                    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                        <Ionicons name="trash-outline" size={48} color={theme.colors.textSecondary} />
                        <Text style={{ color: theme.colors.text, fontSize: 20, marginTop: 16, fontWeight: '600' }}>{t('errors.sessionDeleted')}</Text>
                        <Text style={{ color: theme.colors.textSecondary, fontSize: 15, marginTop: 8, textAlign: 'center', paddingHorizontal: 32 }}>{t('errors.sessionDeletedDescription')}</Text>
                    </View>
                ) : (
                    <SessionViewLoaded
                        key={sessionId}
                        sessionId={sessionId}
                        session={session}
                        onHeaderBackdropVisibilityChange={contentRunsUnderHeader
                            ? setHeaderBackdropVisible
                            : undefined}
                    />
                )}
            </View>

            {/* Render the overlay header after the dynamic list so native blur samples its content. */}
            {!(isLandscape && deviceType === 'phone' && Platform.OS !== 'web') && (
                <View style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    zIndex: 1000
                }}>
                    <ChatHeaderView
                        title={headerProps.title}
                        folderName={headerProps.folderName}
                        isConnected={headerProps.isConnected}
                        backdropVisible={headerBackdropVisible}
                        identityLine={Platform.OS !== 'web' && deviceType === 'phone'
                            ? (headerProps.isConnected ? 'Active now' : 'Last seen recently')
                            : headerProps.identityLine}
                        extraPathSegment={fileViewPath ?? undefined}
                        leftSlot={Platform.OS === 'web' ? headerAvatar : headerAvatar}
                        rightSlot={(diffViewOpen || !!fileViewPath) ? headerRightSlot : headerRight}
                        onTitlePress={session ? () => router.push(`/session/${sessionId}/info`) : undefined}
                        onBackPress={() => router.back()}
                    />
                    {/* Voice status bar below header - not on tablet (shown in sidebar) */}
                    {!isTablet && realtimeStatus !== 'disconnected' && (
                        <VoiceAssistantStatusBar variant="full" />
                    )}
                </View>
            )}
        </>
    );

    if (!showRightPane) {
        return mainContent;
    }

    // Desktop layout: chat + animated sidebar at the same level (full height).
    // When a sidebar file is selected, InlineFileDiff overlays the main content
    // (chat stays mounted underneath so state is preserved).
    return (
        <View style={{ flex: 1, flexDirection: 'row' }}>
            <View
                style={{
                    flex: 1,
                    // Web-only: isolate the chat subtree's layout from the
                    // parent flex-row. If we ever bring back a width
                    // animation on the right sidebar, `contain` prevents
                    // layout work from leaking up to the chat tree on
                    // every frame.
                    ...(Platform.OS === 'web' ? { contain: 'layout style paint' as any } : {}),
                }}
            >
                {mainContent}
                {diffViewOpen && canShowSidebar && (
                    <View
                        pointerEvents="box-none"
                        style={{
                            position: 'absolute',
                            top: safeArea.top + mobileHeaderHeight,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            backgroundColor: theme.colors.surface,
                        }}
                    >
                        <AllFilesDiffView
                            sessionId={sessionId}
                            scrollToFile={scrollToFile}
                            onHeaderRightSlotChange={setHeaderRightSlot}
                        />
                    </View>
                )}
                {fileViewPath && canShowSidebar && (
                    <View
                        pointerEvents="box-none"
                        style={{
                            position: 'absolute',
                            top: safeArea.top + mobileHeaderHeight,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            backgroundColor: theme.colors.surface,
                        }}
                    >
                        <FileViewPanel
                            sessionId={sessionId}
                            filePath={fileViewPath}
                            onHeaderRightSlotChange={setHeaderRightSlot}
                        />
                    </View>
                )}
            </View>
            <Animated.View style={[{ minWidth: 0, alignSelf: 'stretch', position: 'relative' }, animatedSidebarStyle]}>
                {expandedRightPane ? (
                    <RightPaneResizeHandle
                        width={rightPaneWidth}
                        minWidth={RIGHT_PANE_MIN_WIDTH}
                        maxWidth={maxPaneWidth}
                        onWidthChange={(width) => setRightPaneWidth(sessionId, width)}
                    />
                ) : null}
                <View style={{ width: expandedRightPane ? rightPaneWidth : collapsedPaneWidth, flex: 1 }}>
                    {expandedRightPane ? (
                        <PreviewPane
                            sessionId={sessionId}
                            projectPath={session.metadata?.path}
                            target={previewTarget}
                            mode={rightPaneMode}
                            refreshSignal={previewRefreshSignal}
                            filesEnabled={fileDiffsSidebarEnabled}
                            onModeChange={(mode) => setRightPaneMode(sessionId, mode)}
                            onCollapse={() => collapseRightPane(sessionId)}
                        >
                            {fileDiffsSidebarEnabled ? (
                                <FilesSidebar
                                    sessionId={sessionId}
                                    selectedPath={sidebarPanelActive === 'changes' ? scrollToFile : sidebarPanelActive === 'allFiles' ? fileViewPath : null}
                                    onFilePress={handleSidebarFilePress}
                                    openPanels={sidebarPanelsOpen}
                                    activePanel={sidebarPanelActive}
                                    onOpenPanel={openSidebarPanel}
                                    onSelectPanel={selectSidebarPanel}
                                    onClosePanel={closeSidebarPanel}
                                    onAllFilesFilePress={handleAllFilesFilePress}
                                    sideChats={sideChats}
                                    activeSideChatId={activeSideChatId}
                                    onSelectSideChat={setActiveSideChatId}
                                    onCloseSideChat={closeSideChat}
                                    onCreateSideChat={createSideChat}
                                    canCreateSideChat={!!sideChatForkSource}
                                    creatingSideChat={creatingSideChat}
                                />
                            ) : null}
                        </PreviewPane>
                    ) : (
                        <CollapsedRightPaneRail
                            hasPreview={!!previewTarget}
                            hasFiles={fileDiffsSidebarEnabled}
                            onOpen={(mode) => openRightPane(sessionId, mode)}
                        />
                    )}
                </View>
            </Animated.View>
        </View>
    );
});

function CollapsedRightPaneRail({
    hasPreview,
    hasFiles,
    onOpen,
}: {
    hasPreview: boolean;
    hasFiles: boolean;
    onOpen: (mode: 'preview' | 'files') => void;
}) {
    const { theme } = useUnistyles();
    const preferredMode = hasPreview ? 'preview' : 'files';
    return (
        <View style={{
            flex: 1,
            alignItems: 'center',
            paddingTop: 10,
            backgroundColor: theme.colors.groupped.background,
            borderLeftWidth: 1,
            borderLeftColor: theme.colors.divider,
        }}>
            <Pressable
                accessibilityLabel={hasPreview ? 'Open preview pane' : 'Open files pane'}
                onPress={() => onOpen(preferredMode)}
                hitSlop={8}
                style={({ pressed }) => ({
                    width: 30,
                    height: 30,
                    borderRadius: 7,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.65 : 1,
                    backgroundColor: theme.colors.surface,
                })}
            >
                <Ionicons
                    name={hasPreview ? 'globe-outline' : 'folder-open-outline'}
                    size={18}
                    color={theme.colors.textSecondary}
                />
            </Pressable>
            {hasPreview && hasFiles ? (
                <Pressable
                    accessibilityLabel="Open files pane"
                    onPress={() => onOpen('files')}
                    hitSlop={8}
                    style={({ pressed }) => ({
                        width: 30,
                        height: 30,
                        borderRadius: 7,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginTop: 6,
                        opacity: pressed ? 0.65 : 1,
                    })}
                >
                    <Ionicons name="folder-open-outline" size={18} color={theme.colors.textSecondary} />
                </Pressable>
            ) : null}
        </View>
    );
}

function RightPaneResizeHandle({
    width,
    minWidth,
    maxWidth,
    onWidthChange,
}: {
    width: number;
    minWidth: number;
    maxWidth: number;
    onWidthChange: (width: number) => void;
}) {
    const { theme } = useUnistyles();

    const handlePointerDown = React.useCallback((event: any) => {
        if (Platform.OS !== 'web') return;

        event.preventDefault?.();
        event.stopPropagation?.();

        const startX = event.clientX;
        const startWidth = width;
        const previousCursor = document.body.style.cursor;
        const previousUserSelect = document.body.style.userSelect;

        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const handlePointerMove = (moveEvent: any) => {
            const nextWidth = clampNumber(startWidth + startX - moveEvent.clientX, minWidth, maxWidth);
            onWidthChange(nextWidth);
        };

        const handlePointerUp = () => {
            document.body.style.cursor = previousCursor;
            document.body.style.userSelect = previousUserSelect;
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerUp);
            window.removeEventListener('pointercancel', handlePointerUp);
        };

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);
    }, [maxWidth, minWidth, onWidthChange, width]);

    return (
        <View
            {...(Platform.OS === 'web' ? {
                onPointerDown: handlePointerDown,
                role: 'separator',
                'aria-orientation': 'vertical',
                'aria-label': 'Resize preview pane',
                tabIndex: 0,
            } as any : {})}
            style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: 0,
                width: 10,
                zIndex: 20,
                alignItems: 'center',
                justifyContent: 'center',
                ...(Platform.OS === 'web' ? { cursor: 'col-resize' as any, touchAction: 'none' as any } : {}),
            }}
        >
            <View style={{
                width: 1,
                height: '100%',
                backgroundColor: theme.colors.divider,
                opacity: 0.9,
            }} />
        </View>
    );
}

const SIDEBAR_MIN_WINDOW_WIDTH = 1100;
const RIGHT_PANE_MIN_WIDTH = 280;
const RIGHT_PANE_MAX_WIDTH = 780;

function clampNumber(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max);
}

function externalUriForPreviewTarget(target: SessionPreviewTarget): string {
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

// Hoisted so AgentInput's React.memo doesn't see a new array ref on every keystroke
const AGENT_INPUT_AUTOCOMPLETE_PREFIXES = ['@', '/'];

// Imperative handle exposed by ChatComposer so SessionViewLoaded can read /
// clear the message text without subscribing to it (which would re-render
// the whole loaded screen on every keystroke).
type ChatComposerHandle = {
    getMessage: () => string;
    clearMessage: () => void;
    focus: () => void;
};

type ChatComposerProps = Omit<
    React.ComponentProps<typeof AgentInput>,
    'initialValue' | 'onChangeText'
> & {
    sessionId: string;
    composerHandleRef: React.RefObject<ChatComposerHandle | null>;
};

// Owns the chat-message draft autosave. The textarea itself is uncontrolled:
// keystrokes never round-trip through React state, so the parent can stay
// stable on every keystroke and deletion doesn't batch on a busy main thread.
// `message` here is a low-priority mirror updated via startTransition; it's
// only used to feed useDraft's debounced autosave. Reads/clears on send go
// through the MultiTextInput handle imperatively.
const ChatComposer = React.memo(function ChatComposer(props: ChatComposerProps) {
    const { sessionId, composerHandleRef, ...rest } = props;
    // Synchronously hydrate the textarea with any saved draft so the user sees
    // their work-in-progress on session open without an extra round-trip.
    const initialDraft = React.useMemo(() => {
        return storage.getState().sessions[sessionId]?.draft ?? '';
    }, [sessionId]);
    const inputHandleRef = React.useRef<MultiTextInputHandle>(null);
    const [message, setMessage] = React.useState(initialDraft);

    const applyDraft = React.useCallback((text: string) => {
        inputHandleRef.current?.setTextAndSelection(text, { start: text.length, end: text.length });
        setMessage(text);
    }, []);

    const { clearDraft } = useDraft(sessionId, message, applyDraft);

    const handleChangeText = React.useCallback((text: string) => {
        // Transition keeps the textarea responsive even when the draft
        // autosave / re-render takes longer than a frame.
        React.startTransition(() => setMessage(text));
    }, []);

    React.useImperativeHandle(composerHandleRef, () => ({
        getMessage: () => inputHandleRef.current?.getText() ?? '',
        clearMessage: () => {
            inputHandleRef.current?.setTextAndSelection('', { start: 0, end: 0 });
            setMessage('');
            clearDraft();
        },
        focus: () => {
            inputHandleRef.current?.focus();
        },
    }), [clearDraft]);

    return (
        <AgentInput
            {...rest}
            ref={inputHandleRef}
            sessionId={sessionId}
            initialValue={initialDraft}
            onChangeText={handleChangeText}
        />
    );
});

export function SessionViewLoaded({
    sessionId,
    session,
    active = true,
    embedded = false,
    onHeaderBackdropVisibilityChange,
}: {
    sessionId: string;
    session: Session;
    active?: boolean;
    embedded?: boolean;
    onHeaderBackdropVisibilityChange?: (visible: boolean) => void;
}) {
    const { theme } = useUnistyles();
    const router = useRouter();
    const safeArea = useSafeAreaInsets();
    const isLandscape = useIsLandscape();
    const deviceType = useDeviceType();
    const isTablet = useIsTablet();
    // Only the portrait phone chat uses an overlay dock. Tablet, desktop,
    // landscape, and embedded views retain their existing split layout.
    const usesFloatingMobileDock = !embedded
        && deviceType === 'phone'
        && Platform.OS !== 'web'
        && !isRunningOnMac()
        && !isLandscape;
    const [bottomDockInset, setBottomDockInset] = React.useState(0);
    const [isChatAtBottom, setIsChatAtBottom] = React.useState(true);
    const chatAtBottomRef = React.useRef(true);
    const showBottomDockDetails = !usesFloatingMobileDock || isChatAtBottom;
    const usesFloatingMobileDockRef = React.useRef(usesFloatingMobileDock);
    const showBottomDockDetailsRef = React.useRef(showBottomDockDetails);
    usesFloatingMobileDockRef.current = usesFloatingMobileDock;
    showBottomDockDetailsRef.current = showBottomDockDetails;

    const handleBottomDockInsetChange = React.useCallback((nextInset: number) => {
        setBottomDockInset((currentInset) => {
            // Hiding the auxiliary dock chrome must not shrink FlatList's
            // spacer: that resize changes its scroll offset and makes the
            // chrome immediately reappear. Keep the existing reserve while
            // reading older history; it is refreshed at the newest message.
            const nextReservedInset = Platform.OS === 'ios'
                && usesFloatingMobileDockRef.current
                && !showBottomDockDetailsRef.current
                ? Math.max(currentInset, nextInset)
                : nextInset;
            return Math.abs(currentInset - nextReservedInset) < 1
                ? currentInset
                : nextReservedInset;
        });
    }, []);
    const handleChatBottomVisibilityChange = React.useCallback((visible: boolean) => {
        if (!usesFloatingMobileDock || chatAtBottomRef.current === visible) {
            return;
        }
        chatAtBottomRef.current = visible;
        setIsChatAtBottom(visible);
    }, [usesFloatingMobileDock]);

    React.useEffect(() => {
        if (!usesFloatingMobileDock) {
            setBottomDockInset(0);
        }
    }, [usesFloatingMobileDock]);

    React.useEffect(() => {
        chatAtBottomRef.current = true;
        setIsChatAtBottom(true);
    }, [sessionId, usesFloatingMobileDock]);

    const realtimeStatus = useRealtimeStatus();
    const { messages, isLoaded } = useSessionMessages(sessionId);
    const previewFocused = useIsFocused();
    const filesPresented = React.useMemo(() => Platform.OS === 'web'
        ? presentedFiles(messages, session.metadata?.path) : [], [messages, session.metadata?.path]);
    const sessionProfilePicture = useSessionProfilePicture(sessionId);
    const registerDetectedPreview = useSessionPreviewStore((state) => state.registerDetectedPreview);
    const togglePreviewTarget = useSessionPreviewStore((state) => state.togglePreviewTarget);
    const acknowledgedCliVersions = useLocalSetting('acknowledgedCliVersions');
    const zenMode = useLocalSetting('zenMode');
    const sessionInputHorizontalPadding = Platform.OS === 'web' || isRunningOnMac() || isTablet ? 12 : 8;
    const chatListTopContentInset = embedded || (isLandscape && deviceType === 'phone')
        ? 12
        : deviceType === 'phone' && Platform.OS !== 'web'
            ? safeArea.top
                + MOBILE_GLASS_HEADER_HEIGHT
                + (realtimeStatus !== 'disconnected' ? 32 : 0)
                + 12
            : undefined;
    const { registerShortcutHandler } = useKeyboardShortcuts();

    // Check if CLI version is outdated and not already acknowledged
    const cliVersion = session.metadata?.version;
    const machineId = session.metadata?.machineId;
    const isCliOutdated = cliVersion && !isVersionSupported(cliVersion, MINIMUM_CLI_VERSION);
    const isAcknowledged = machineId && acknowledgedCliVersions[machineId] === cliVersion;
    const shouldShowCliWarning = isCliOutdated && !isAcknowledged;
    const flavor = session.metadata?.flavor;
    const isRig = isRigMetadata(session.metadata);
    const availableModels = React.useMemo(() => (
        getAvailableModels(flavor, session.metadata, t, session.modelMode)
    ), [flavor, session.metadata, session.modelMode]);
    const availableModes = React.useMemo(() => (
        getAvailablePermissionModes(flavor, session.metadata, t, session.permissionMode)
    ), [flavor, session.metadata, session.permissionMode]);
    const agentDefaultOverrides = useSetting('agentDefaultOverrides');
    const effectiveAgentDefaults = React.useMemo(() => (
        resolveAgentDefaultConfig(agentDefaultOverrides, flavor)
    ), [agentDefaultOverrides, flavor]);

    const permissionMode = React.useMemo<PermissionMode | null>(() => (
        resolveCurrentOption(availableModes, [
            session.permissionMode,
            ...(isRig ? [
                session.metadata?.currentOperatingModeCode,
                session.metadata?.permissionMode,
                session.metadata?.session?.permissionMode,
            ] : [
                effectiveAgentDefaults.permissionMode,
                session.metadata?.currentOperatingModeCode,
            ]),
        ])
    ), [availableModes, session.permissionMode, effectiveAgentDefaults.permissionMode, session.metadata?.currentOperatingModeCode, session.metadata?.permissionMode, session.metadata?.session?.permissionMode, isRig]);

    const modelMode = React.useMemo<ModelMode | null>(() => (
        resolveCurrentOption(availableModels, [
            session.modelMode,
            isRig ? getRigCurrentModelOptionKey(session.metadata) : effectiveAgentDefaults.modelMode,
            isRig ? undefined : session.metadata?.currentModelCode,
        ])
    ), [availableModels, session.modelMode, effectiveAgentDefaults.modelMode, session.metadata, isRig]);

    // Effort level state
    const modelKey = modelMode?.key ?? 'default';
    const availableEffortLevels = React.useMemo<EffortLevel[]>(() => (
        getEffortLevelsForModel(flavor, modelKey, session.metadata)
    ), [flavor, modelKey, session.metadata]);
    const effortLevel = React.useMemo<EffortLevel | null>(() => (
        resolveCurrentOption(availableEffortLevels, [
            session.effortLevel,
            isRig ? getRigReasoningSelection(session.metadata, modelKey) : effectiveAgentDefaults.effortLevel,
        ])
    ), [availableEffortLevels, session.effortLevel, effectiveAgentDefaults.effortLevel, session.metadata, modelKey, isRig]);

    const sessionStatus = useSessionStatus(session);
    const sessionUsage = useSessionUsage(sessionId);
    const alwaysShowContextSize = useSetting('alwaysShowContextSize');
    const experiments = useSetting('experiments');
    const expResumeSession = useSetting('expResumeSession');
    const { canResume, resumeSession, resumingSession } = useSessionQuickActions(session);
    const isDisconnected = !sessionStatus.isConnected;
    const resumeCommandBlock = getResumeCommandBlock(session);
    const attemptedAutoResumeRef = React.useRef<string | null>(null);

    const { selectedImages, pickFiles, removeImage, clearImages, addImages } = useImagePicker();
    const pendingCommunications = useSessionPendingCommunications(sessionId);
    const canUseAttachments = rigCanUseAttachments(session.metadata);
    React.useEffect(() => {
        if (!canUseAttachments && selectedImages.length > 0) {
            clearImages();
        }
    }, [canUseAttachments, selectedImages.length, clearImages]);

    // ChatComposer owns the message state + useDraft subscription. We only
    // hold an imperative handle so handleSend can read the live text and
    // clear it without subscribing to it (which would re-render the whole
    // SessionViewLoaded tree on every keystroke).
    const composerHandleRef = React.useRef<ChatComposerHandle | null>(null);
    const sendingSessionsRef = React.useRef(new Set<string>());
    const currentSessionIdRef = React.useRef<string | null>(sessionId);
    React.useEffect(() => {
        currentSessionIdRef.current = sessionId;
        return () => { currentSessionIdRef.current = null; };
    }, [sessionId]);

    // Handle dismissing CLI version warning
    const handleDismissCliWarning = React.useCallback(() => {
        if (machineId && cliVersion) {
            storage.getState().applyLocalSettings({
                acknowledgedCliVersions: {
                    ...acknowledgedCliVersions,
                    [machineId]: cliVersion
                }
            });
        }
    }, [machineId, cliVersion, acknowledgedCliVersions]);

    // Function to update permission mode
    const updatePermissionMode = React.useCallback((mode: PermissionMode) => {
        sessionSetAgentModes(sessionId, { permissionMode: mode.key });
    }, [sessionId]);

    const updateModelMode = React.useCallback((mode: ModelMode) => {
        const nextEffortLevels = getEffortLevelsForModel(flavor, mode.key, session.metadata);
        const currentEffortSupported = session.effortLevel
            ? nextEffortLevels.some((level) => level.key === session.effortLevel)
            : true;
        sessionSetAgentModes(sessionId, {
            modelMode: mode.key,
            ...(!currentEffortSupported ? { effortLevel: mode.defaultThinkingLevel ?? null } : {}),
        });
    }, [sessionId, flavor, session.metadata, session.effortLevel]);

    const updateEffortLevel = React.useCallback((level: EffortLevel) => {
        sessionSetAgentModes(sessionId, { effortLevel: level.key });
    }, [sessionId]);

    // Memoize header-dependent styles to prevent re-renders
    const headerDependentStyles = React.useMemo(() => ({
        contentContainer: {
            flex: 1
        },
        flatListStyle: {
            marginTop: 0 // No marginTop needed since header is handled by parent
        },
    }), []);

    // handleSend reads the live message via the composer ref, so it doesn't
    // need to re-create on every keystroke.
    const handleSend = React.useCallback(() => {
        if (sendingSessionsRef.current.has(sessionId)) return;
        const composer = composerHandleRef.current;
        const liveMessage = composer?.getMessage() ?? '';
        const draftUpdatedAt = storage.getState().sessions[sessionId]?.draftUpdatedAt;
        if (liveMessage.trim() || selectedImages.length > 0) {
            const attachments = selectedImages.length > 0 ? selectedImages : undefined;
            const communicationsToDismiss = [...pendingCommunications];
            sendingSessionsRef.current.add(sessionId);

            void (async () => {
                try {
                    const accepted = await sync.sendMessage(sessionId, liveMessage, {
                        source: 'chat',
                        attachments,
                        awaitDelivery: communicationsToDismiss.length > 0,
                        onAccepted: () => {
                            if (currentSessionIdRef.current === sessionId) {
                                const latest = storage.getState().sessions[sessionId];
                                const unchanged = !isRigMetadataV1(latest?.metadata)
                                    || latest?.draft == null || latest.draftUpdatedAt === draftUpdatedAt;
                                if (unchanged && composerHandleRef.current === composer && composer?.getMessage() === liveMessage) {
                                    composer.clearMessage();
                                }
                                for (const attachment of attachments ?? []) removeImage(attachment.id);
                            }
                        },
                    });
                    if (!accepted) return;
                    const dismissals = await Promise.allSettled(communicationsToDismiss.map((communication) => (
                        sessionCancelCommunication(sessionId, communication.id, communication.kind)
                    )));
                    for (const dismissal of dismissals) {
                        if (dismissal.status === 'rejected') {
                            console.error('Failed to dismiss an agent question:', dismissal.reason);
                        }
                    }
                } catch (error) {
                    console.error('Failed to send message while dismissing agent questions:', error);
                } finally {
                    sendingSessionsRef.current.delete(sessionId);
                }
            })();
        }
    }, [sessionId, selectedImages, removeImage, pendingCommunications]);

    const handleAbort = React.useCallback(() => {
        // Mode picks live in synced metadata — clear them there, otherwise the
        // next inbound metadata update resurrects them (#1492)
        if (!isRig) {
            sessionSetAgentModes(sessionId, { permissionMode: null, modelMode: null, effortLevel: null });
        }
        sessionAbort(sessionId);
    }, [sessionId, isRig]);

    const handleFileViewerPress = React.useCallback(() => {
        router.push(`/session/${sessionId}/files`);
    }, [router, sessionId]);

    const handleAutocompleteSuggestions = React.useCallback((query: string) => (
        getSuggestions(sessionId, query)
    ), [sessionId]);

    const connectionStatus = React.useMemo(() => ({
        text: sessionStatus.statusText,
        color: sessionStatus.statusColor,
        dotColor: sessionStatus.statusDotColor,
        isPulsing: sessionStatus.isPulsing,
    }), [sessionStatus.statusText, sessionStatus.statusColor, sessionStatus.statusDotColor, sessionStatus.isPulsing]);

    const usageData = React.useMemo(() => {
        const source = sessionUsage ?? session.latestUsage;
        if (!source) return undefined;
        return {
            inputTokens: source.inputTokens,
            outputTokens: source.outputTokens,
            cacheCreation: source.cacheCreation,
            cacheRead: source.cacheRead,
            contextSize: source.contextSize,
            contextWindow: source.contextWindow,
        };
    }, [sessionUsage, session.latestUsage]);
    const visibleAgentGoal = React.useMemo(() => (
        resolveVisibleAgentGoalStatus(session)
    ), [
        session.agentState?.agentGoalStatus,
        session.presence,
        session.metadata?.claudeSessionId,
        session.metadata?.codexThreadId,
    ]);
    const [goalActionInFlight, setGoalActionInFlight] = React.useState<AgentGoalAction | null>(null);
    const handleGoalAction = React.useCallback(async (action: AgentGoalAction) => {
        await performAgentGoalAction({
            action,
            currentGoalText: visibleAgentGoal?.text ?? '',
            promptEditGoal: (currentGoalText) => Modal.prompt(t('components.agentGoalBar.editGoal'), undefined, {
                placeholder: t('components.agentGoalBar.currentGoal'),
                defaultValue: currentGoalText,
                cancelText: t('common.cancel'),
                confirmText: t('common.save'),
            }),
            dispatchGoalAction: (nextAction, objective) => sessionGoalAction(sessionId, nextAction, objective),
            setInFlight: setGoalActionInFlight,
            onError: (error) => console.error('Failed to perform goal action', error),
        });
    }, [sessionId, visibleAgentGoal?.text]);

    // Handle microphone button press - memoized to prevent button flashing
    const handleMicrophonePress = React.useCallback(async () => {
        if (realtimeStatus === 'connecting') {
            return; // Prevent actions during transitions
        }
        if (realtimeStatus === 'disconnected' || realtimeStatus === 'error') {
            try {
                const initialPrompt = voiceHooks.onVoiceStarted(sessionId);
                const conversationId = await startRealtimeSession(sessionId, initialPrompt);
                if (conversationId) {
                    const hasPro = storage.getState().purchases.entitlements['pro'] ?? false;
                    tracking?.capture('voice_session_started', {
                        session_id: sessionId,
                        elevenlabs_conversation_id: conversationId,
                        has_pro: hasPro,
                        onboarding_prompt_load_count: getVoiceOnboardingPromptLoadCount(),
                        voice_message_count: getVoiceMessageCount(),
                    });
                }
            } catch (error) {
                console.error('Failed to start realtime session:', error);
                Modal.alert(t('common.error'), t('errors.voiceSessionFailed'));
                tracking?.capture('voice_session_error', {
                    session_id: sessionId,
                    elevenlabs_conversation_id: getCurrentVoiceConversationId(),
                    error: error instanceof Error ? error.message : 'Unknown error',
                });
            }
        } else if (realtimeStatus === 'connected') {
            const conversationId = getCurrentVoiceConversationId();
            const durationSeconds = getCurrentVoiceSessionDurationSeconds();
            await stopRealtimeSession();
            tracking?.capture('voice_session_stopped', {
                session_id: sessionId,
                elevenlabs_conversation_id: conversationId,
                ...(durationSeconds !== undefined ? { duration_seconds: durationSeconds } : {}),
            });

            // Notify voice assistant about voice session stop
            voiceHooks.onVoiceStopped();
        }
    }, [realtimeStatus, sessionId]);

    // Memoize mic button state to prevent flashing during chat transitions
    const micButtonState = useMemo(() => ({
        onMicPress: handleMicrophonePress,
        isMicActive: realtimeStatus === 'connected' || realtimeStatus === 'connecting'
    }), [handleMicrophonePress, realtimeStatus]);

    // Trigger session visibility and initialize git status sync
    React.useLayoutEffect(() => {

        // Trigger session sync
        sync.onSessionVisible(sessionId);

        // Mark session as currently being viewed (clears unread). Skipped when
        // embedded (e.g. the side-chat panel) so a second mounted chat body
        // doesn't steal "currently viewing" from the primary session.
        if (!embedded) {
            storage.getState().setCurrentViewingSession(sessionId);
        }

        // Initialize git status sync for this session
        gitStatusSync.getSync(sessionId).invalidate();

        return () => {
            if (embedded) {
                return;
            }
            // Clear viewing session on unmount
            const current = storage.getState().currentViewingSessionId;
            if (current === sessionId) {
                storage.getState().setCurrentViewingSession(null);
            }
        };
    }, [sessionId, realtimeStatus, embedded]);

    React.useEffect(() => {
        const handle = setTimeout(() => {
            if (Platform.OS === 'web' && document.activeElement?.closest('.model-canvas, .model-tools')) return;
            composerHandleRef.current?.focus();
        }, 50);

        return () => clearTimeout(handle);
    }, [sessionId]);

    React.useEffect(() => {
        if (!isLoaded || !previewFocused) return;
        // A later summary may mention other files. Only an actual presentation can auto-open.
        const target = filesPresented[0] ?? discoverSessionPreviewTarget(messages, { projectPath: session.metadata?.path });
        registerDetectedPreview(sessionId, target, !!filesPresented.length);
    }, [messages, registerDetectedPreview, session.metadata?.path, sessionId, filesPresented, isLoaded, previewFocused]);

    React.useEffect(() => {
        if (!isLoaded) {
            return;
        }
        let cancelled = false;
        void consumeAndroidChatHeadPendingReplies(sessionId).then((pendingReplies) => {
            if (cancelled || pendingReplies.length === 0) {
                return;
            }
            for (const reply of pendingReplies) {
                void sync.sendMessage(sessionId, reply.text, { source: 'chat' });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [isLoaded, sessionId]);

    React.useEffect(() => {
        if (!isLoaded) {
            return;
        }
        cacheAndroidChatHeadSession(
            sessionId,
            getSessionName(session),
            sessionProfilePicture,
            messages,
            session.thinking,
        );
    }, [isLoaded, messages, session, sessionId, sessionProfilePicture]);

    React.useEffect(() => {
        const unregisterFocusPrompt = registerShortcutHandler('app.focusPrompt', () => {
            composerHandleRef.current?.focus();
        });
        const unregisterPreview = registerShortcutHandler('pane.openPreview', () => {
            const latestPreviewTarget = filesPresented[0] ?? discoverSessionPreviewTarget(messages, { projectPath: session.metadata?.path });
            togglePreviewTarget(sessionId, latestPreviewTarget);
        });
        const unregisterAttach = registerShortcutHandler('composer.attach', () => {
            pickFiles();
        });
        const unregisterStop = registerShortcutHandler('session.stop', () => {
            if ((sessionStatus.state === 'thinking' || sessionStatus.state === 'waiting') && !isDisconnected) {
                handleAbort();
            }
        });
        const unregisterCopyLatest = registerShortcutHandler('message.copyLatest', async () => {
            const latestAgentText = [...messages]
                .reverse()
                .find((message) => message.kind === 'agent-text' && !message.isThinking && message.text.trim().length > 0);
            if (latestAgentText?.kind === 'agent-text') {
                await Clipboard.setStringAsync(latestAgentText.text);
            }
        });
        return () => {
            unregisterFocusPrompt();
            unregisterPreview();
            unregisterAttach();
            unregisterStop();
            unregisterCopyLatest();
        };
    }, [filesPresented, handleAbort, isDisconnected, messages, pickFiles, registerShortcutHandler, session.metadata?.path, sessionId, sessionStatus.state, togglePreviewTarget]);

    React.useEffect(() => {
        if (!canResume || resumingSession || attemptedAutoResumeRef.current === sessionId) {
            return;
        }

        attemptedAutoResumeRef.current = sessionId;
        resumeSession();
    }, [canResume, resumeSession, resumingSession, sessionId]);

    let content = (
        <View
            {...(Platform.OS === 'web' ? {
                'data-happy-transcript': true,
                role: 'region',
                'aria-label': 'Message transcript',
                tabIndex: 0,
            } as any : {})}
            style={{ flex: 1 }}
        >
            <Deferred>
                {messages.length > 0 && (
                    <ChatList
                        session={session}
                        topContentInset={chatListTopContentInset}
                        bottomContentInset={usesFloatingMobileDock ? bottomDockInset : undefined}
                        headerOverlayHeight={safeArea.top + MOBILE_GLASS_HEADER_HEIGHT}
                        onHeaderBackdropVisibilityChange={onHeaderBackdropVisibilityChange}
                        onBottomDockVisibilityChange={usesFloatingMobileDock
                            ? handleChatBottomVisibilityChange
                            : undefined}
                    />
                )}
            </Deferred>
        </View>
    );
    const placeholder = messages.length === 0 ? (
        <>
            {isLoaded ? (
                <EmptyMessages session={session} />
            ) : (
                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
            )}
        </>
    ) : null;

    const composer = (
        <ChatComposer
            composerHandleRef={composerHandleRef}
            placeholder={t('session.inputPlaceholder')}
            sessionId={sessionId}
            permissionMode={permissionMode}
            onPermissionModeChange={!session.metadata?.codexCloud && isRigPermissionSelectionEnabled(session.metadata) ? updatePermissionMode : undefined}
            availableModes={availableModes}
            modelMode={modelMode}
            availableModels={availableModels}
            onModelModeChange={!session.metadata?.codexCloud && isRigModelSelectionEnabled(session.metadata) ? updateModelMode : undefined}
            effortLevel={effortLevel}
            availableEffortLevels={availableEffortLevels}
            onEffortLevelChange={!session.metadata?.codexCloud && isRigReasoningSelectionEnabled(session.metadata) ? updateEffortLevel : undefined}
            metadata={session.metadata}
            connectionStatus={connectionStatus}
            blockSend={isRig && session.thinking && session.metadata?.capabilities?.steering !== true}
            onSend={handleSend}
            onMicPress={(embedded || isDisconnected) ? undefined : micButtonState.onMicPress}
            isMicActive={(embedded || isDisconnected) ? false : micButtonState.isMicActive}
            onAbort={isDisconnected || !rigCanAbort(session.metadata) ? undefined : handleAbort}
            showAbortButton={rigCanAbort(session.metadata) && (Platform.OS === 'web'
                ? sessionStatus.state === 'thinking' || sessionStatus.state === 'waiting'
                : sessionStatus.state === 'thinking')}
            onFileViewerPress={experiments && !isTablet && rigCanBrowseFiles(session.metadata) && rigCanReadFiles(session.metadata) ? handleFileViewerPress : undefined}
            selectedImages={canUseAttachments ? selectedImages : undefined}
            onPickImages={canUseAttachments ? pickFiles : undefined}
            onRemoveImage={canUseAttachments ? removeImage : undefined}
            onAddImages={canUseAttachments ? addImages : undefined}
            autocompletePrefixes={AGENT_INPUT_AUTOCOMPLETE_PREFIXES}
            autocompleteSuggestions={handleAutocompleteSuggestions}
            usageData={usageData}
            alwaysShowContextSize={alwaysShowContextSize}
            zenMode={zenMode}
            showStatusDetails={!usesFloatingMobileDock || isChatAtBottom}
            sessionStatusUsageLimits={session.agentState?.usageLimits}
        />
    );

    // Disconnected sessions get the full Resume affordance regardless of
    // whether they were explicitly archived or just lost their CLI (e.g.
    // Ctrl-C in terminal — lifecycleState stays 'running', server flips
    // active=false). InactiveArchivedHint handles both cases: shows the
    // Resume button when canResume is true, falls back to the
    // copy-this-command hint when the experiments toggle is off or the
    // machine isn't reachable.
    const inactiveHint = showBottomDockDetails && isDisconnected && !isRig ? (
        <CenteredInputWidth horizontalPadding={sessionInputHorizontalPadding}>
            <InactiveArchivedHint
                resumeCommandBlock={expResumeSession ? resumeCommandBlock : null}
                canResume={canResume}
                resuming={resumingSession}
                onResume={resumeSession}
            />
        </CenteredInputWidth>
    ) : null;

    const input = (
        <>
            {inactiveHint}
            {session.metadata?.codexCloud && (
                <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, fontSize: 13, textAlign: 'center', paddingVertical: 4 }}>
                    Codex Cloud{session.metadata.codexCloud.environment ? ' / ' + session.metadata.codexCloud.environment : ''}
                </Text>
            )}
            {showBottomDockDetails && visibleAgentGoal && (
                <CenteredInputWidth horizontalPadding={sessionInputHorizontalPadding}>
                    <AgentGoalBar
                        goal={visibleAgentGoal}
                        onAction={handleGoalAction}
                        inFlightAction={goalActionInFlight}
                    />
                </CenteredInputWidth>
            )}
            <CenteredInputWidth horizontalPadding={sessionInputHorizontalPadding}>
                <AgentQuestionBanner sessionId={sessionId} />
                {filesPresented.length > 0 && <ScrollView style={{ maxHeight: 100 }}>
                    <ArtifactActionRow files={filesPresented} text="" sessionId={sessionId} />
                </ScrollView>}
            </CenteredInputWidth>
            {showBottomDockDetails && <RigActivityBar metadata={session.metadata} />}
            {composer}
        </>
    );


    return (
        <>
            {/* CLI Version Warning Overlay - Subtle centered pill */}
            {shouldShowCliWarning && !(isLandscape && deviceType === 'phone') && (
                <Pressable
                    onPress={handleDismissCliWarning}
                    style={{
                        position: 'absolute',
                        top: 8, // Position at top of content area (padding handled by parent)
                        alignSelf: 'center',
                        backgroundColor: '#FFF3CD',
                        borderRadius: 100, // Fully rounded pill
                        paddingHorizontal: 14,
                        paddingVertical: 7,
                        flexDirection: 'row',
                        alignItems: 'center',
                        zIndex: 998, // Below voice bar but above content
                        shadowColor: '#000',
                        shadowOffset: { width: 0, height: 2 },
                        shadowOpacity: 0.15,
                        shadowRadius: 4,
                        elevation: 4,
                    }}
                >
                    <Ionicons name="warning-outline" size={14} color="#FF9500" style={{ marginRight: 6 }} />
                    <Text style={{
                        fontSize: 12,
                        color: '#856404',
                        fontWeight: '600'
                    }}>
                        {t('sessionInfo.cliVersionOutdated')}
                    </Text>
                    <Ionicons name="close" size={14} color="#856404" style={{ marginLeft: 8 }} />
                </Pressable>
            )}

            {/* Main content area - no padding since header is overlay */}
            <View style={{ flexBasis: 0, flexGrow: 1, paddingBottom: safeArea.bottom + ((isRunningOnMac() || Platform.OS === 'web') ? 8 : 0) }}>
                <AgentContentView
                    content={content}
                    input={input}
                    placeholder={placeholder}
                    floatingDock={usesFloatingMobileDock}
                    onDockInsetChange={handleBottomDockInsetChange}
                />
            </View >

            {/* Back button for landscape phone mode when header is hidden */}
            {
                isLandscape && deviceType === 'phone' && (
                    <Pressable
                        onPress={() => router.back()}
                        style={{
                            position: 'absolute',
                            top: safeArea.top + 8,
                            left: 16,
                            width: 44,
                            height: 44,
                            borderRadius: 22,
                            backgroundColor: `rgba(${theme.dark ? '28, 23, 28' : '255, 255, 255'}, 0.9)`,
                            alignItems: 'center',
                            justifyContent: 'center',
                            ...Platform.select({
                                ios: {
                                    shadowColor: '#000',
                                    shadowOffset: { width: 0, height: 2 },
                                    shadowOpacity: 0.1,
                                    shadowRadius: 4,
                                },
                                android: {
                                    elevation: 2,
                                }
                            }),
                        }}
                        hitSlop={15}
                    >
                        <Ionicons
                            name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
                            size={Platform.select({ ios: 28, default: 24 })}
                            color="#000"
                        />
                    </Pressable>
                )
            }
        </>
    )
}

function InactiveArchivedHint(props: {
    resumeCommandBlock: NonNullable<ReturnType<typeof getResumeCommandBlock>> | null;
    canResume: boolean;
    resuming: boolean;
    onResume: () => void;
}) {
    const { theme } = useUnistyles();
    const hintTextStyle = {
        color: theme.colors.agentEventText,
        fontSize: 13,
        lineHeight: 18,
        textAlign: 'left' as const,
    };

    return (
        <View style={{
            paddingTop: 12,
            paddingBottom: 10,
            gap: 10,
            alignItems: 'stretch',
        }}>
            <View style={{ paddingHorizontal: 8, gap: 4 }}>
                <Text style={hintTextStyle}>
                    {t('session.inactiveArchived')}
                </Text>
                {props.canResume ? null : props.resumeCommandBlock && (
                    <Text style={hintTextStyle}>
                        {t('session.resumeFromTerminal')}
                    </Text>
                )}
            </View>
            {props.canResume ? (
                <Pressable
                    onPress={props.onResume}
                    disabled={props.resuming}
                    style={({ pressed }) => ({
                        height: Platform.select({ web: 40, default: 44 }),
                        borderRadius: Platform.select({ web: 10, default: 18 }),
                        backgroundColor: Platform.select({
                            web: theme.colors.button.primary.background,
                            default: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh,
                        }),
                        borderWidth: Platform.select({ web: 0, default: StyleSheet.hairlineWidth }),
                        borderColor: theme.colors.divider,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: props.resuming ? 0.6 : Platform.OS === 'web' && pressed ? 0.8 : 1,
                        marginHorizontal: 8,
                    })}
                >
                    {props.resuming ? (
                        <ActivityIndicator size="small" color={Platform.select({ web: theme.colors.button.primary.tint, default: theme.colors.text })} />
                    ) : (
                        <Text style={{ color: Platform.select({ web: theme.colors.button.primary.tint, default: theme.colors.text }), fontSize: 15, fontWeight: '600' }}>
                            {t('sessionInfo.resumeSession')}
                        </Text>
                    )}
                </Pressable>
            ) : props.resumeCommandBlock && (
                <ResumeCommandCopyBlock resumeCommandBlock={props.resumeCommandBlock} />
            )}
        </View>
    );
}

function ResumeCommandCopyBlock({ resumeCommandBlock }: {
    resumeCommandBlock: NonNullable<ReturnType<typeof getResumeCommandBlock>>;
}) {
    const { theme } = useUnistyles();
    const [copied, setCopied] = React.useState(false);

    return (
        <Pressable
            onPress={async () => {
                await Clipboard.setStringAsync(resumeCommandBlock.copyText);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
            }}
            style={({ pressed }) => ({
                minHeight: 48,
                borderRadius: Platform.select({ web: 14, default: 18 }),
                backgroundColor: Platform.select({
                    web: theme.colors.surfaceHigh,
                    default: pressed ? theme.colors.surfacePressed : theme.colors.surface,
                }),
                borderWidth: Platform.select({ web: 0, default: StyleSheet.hairlineWidth }),
                borderColor: theme.colors.divider,
                flexDirection: 'row',
                gap: 8,
                paddingHorizontal: 16,
                paddingVertical: 12,
                alignItems: 'flex-start',
            })}
        >
            <View style={{ flex: 1 }}>
                {resumeCommandBlock.lines.map((line, index) => (
                    <Text
                        key={`${line}-${index}`}
                        style={{
                            color: theme.colors.text,
                            fontSize: 13,
                            lineHeight: 18,
                            fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
                        }}
                    >
                        {line}
                    </Text>
                ))}
            </View>
            <Ionicons
                name={copied ? 'checkmark' : 'copy-outline'}
                size={16}
                color={copied ? '#30D158' : theme.colors.textSecondary}
                style={{ marginTop: 1 }}
            />
        </Pressable>
    );
}

function CenteredInputWidth(props: {
    children: React.ReactNode;
    horizontalPadding: number;
}) {
    return (
        <View style={{
            width: '100%',
            paddingHorizontal: props.horizontalPadding,
            alignItems: 'center',
        }}>
            <View style={{
                width: '100%',
                maxWidth: layout.maxWidth,
            }}>
                {props.children}
            </View>
        </View>
    );
}
