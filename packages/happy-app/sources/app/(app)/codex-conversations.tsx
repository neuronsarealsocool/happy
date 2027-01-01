import React, { useEffect, useRef, useState } from 'react';
import { AppState, FlatList, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUnistyles } from 'react-native-unistyles';
import { apiSocket } from '@/sync/apiSocket';
import { useAllMachines } from '@/sync/storage';
import { Ionicons } from '@expo/vector-icons';

type Thread = { id: string; title: string; cwd: string; updatedAt: number };
type Message = { role: 'user' | 'assistant'; text: string };
type Page = { threads: Thread[]; cursor: string | null };
type History = { rows: Message[]; start: number; end: number; lastTurn: string | null;
    busy: boolean; canStop: boolean; failed: boolean; model?: string };

class ConversationError extends Error {
    constructor(message: string, readonly code?: string) { super(message); }
}

async function call<T>(machine: string, args: Record<string, unknown>) {
    const reply = await apiSocket.machineRPC<T & { error?: string; code?: string }, typeof args>(machine, 'codex-conversations', args);
    if (!reply) throw new Error('No reply');
    if (reply.error) throw new ConversationError(reply.error, reply.code);
    return reply;
}

function usePoll<T>(load: () => Promise<T>, delay: number) {
    const focused = useIsFocused();
    const [value, setValue] = useState<T>();
    const [error, setError] = useState(false);
    const [revision, refresh] = React.useReducer(n => n + 1, 0);
    const latest = useRef(load);
    latest.current = load;
    useEffect(() => {
        if (!focused) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout>;
        async function tick() {
            if (AppState.currentState !== 'background') {
                try {
                    const next = await latest.current();
                    if (!cancelled) { setValue(next); setError(false); }
                } catch {
                    if (!cancelled) setError(true);
                }
            }
            if (!cancelled) timer = setTimeout(tick, delay);
        }
        tick();
        return () => { cancelled = true; clearTimeout(timer); };
    }, [focused, revision, delay]);
    return { value, error, refresh };
}

function Button({ label, onPress, active, disabled }: {
    label: string; onPress: () => void; active?: boolean; disabled?: boolean;
}) {
    const { theme } = useUnistyles();
    return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
        style={{ justifyContent: 'center', paddingHorizontal: 12, minHeight: 44, maxWidth: '100%',
            backgroundColor: active ? '#0866db' : 'transparent', borderRadius: 8, opacity: disabled ? 0.5 : 1 }}>
        <Text numberOfLines={1} style={{ fontWeight: '600', color: active ? 'white' : theme.colors.text }}>{label}</Text>
    </Pressable>;
}

export default function CodexConversations() {
    const machines = useAllMachines({ includeOffline: true }).filter(m => m.metadata && !m.metadata.machineKind);
    const [selection, select] = useState('');
    const machine = machines.find(m => m.id === selection) ?? machines.find(m => m.active) ?? machines[0];
    const { theme } = useUnistyles();
    const insets = useSafeAreaInsets();
    return <View style={{ flex: 1, backgroundColor: theme.colors.surface, paddingBottom: insets.bottom }}>
        {machines.length > 1 && <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {machines.map(m => <Button key={m.id} label={m.metadata?.displayName || m.metadata?.host || m.id}
                onPress={() => select(m.id)} active={m.id === machine?.id} />)}
        </View>}
        {machine ? <Library key={machine.id} machine={machine.id} /> :
            <Text style={{ color: theme.colors.text, padding: 24 }}>Connect your computer and start the Happy CLI daemon to see Codex conversations.</Text>}
    </View>;
}

function Library({ machine }: { machine: string }) {
    const [archived, archive] = useState(false);
    const [query, search] = useState('');
    const [thread, open] = useState<Thread>();
    const { theme: { colors } } = useUnistyles();
    const drafts = useRef(new Map<string, string>());
    if (thread) return <Conversation key={thread.id} machine={machine} thread={thread} back={() => open(undefined)}
        onBranch={id => { archive(false); search(''); open({ ...thread, id, title: 'Branch: ' + thread.title }); }}
        drafts={drafts.current} />;
    return <View style={{ flex: 1, width: '100%', maxWidth: 880, alignSelf: 'center', paddingHorizontal: 14 }}>
        <View style={{ flexDirection: 'row', marginVertical: 8 }}>
            <Button label="Chats" active={!archived} onPress={() => archive(false)} />
            <Button label="Archived" active={archived} onPress={() => archive(true)} />
        </View>
        <TextInput accessibilityLabel="Search Codex conversations" placeholder="Search conversations and projects"
            placeholderTextColor={colors.textSecondary} value={query} onChangeText={search}
            style={{ color: colors.text, backgroundColor: colors.surfaceHigh, borderRadius: 18, padding: 12, fontSize: 16 }} />
        <Threads key={String(archived)} {...{ machine, archived, query, open }} />
    </View>;
}

function Threads({ machine, archived, query, open }: {
    machine: string; archived: boolean; query: string; open: (thread: Thread) => void;
}) {
    const { theme: { colors } } = useUnistyles();
    const { value, error, refresh } = usePoll(async () => {
        const results = new Map<string, Thread>();
        let cursor: string | null = null;
        do {
            const page: Page = await call<Page>(machine, { action: 'list', archived, cursor });
            page.threads.forEach(t => results.set(t.id, t));
            if (page.cursor && page.cursor === cursor) throw new Error('Stalled cursor');
            cursor = page.cursor;
        } while (cursor);
        return [...results.values()];
    }, 10000);
    const matches = value?.filter(t => (t.title + ' ' + t.cwd).toLowerCase().includes(query.trim().toLowerCase()));
    return <>
        <Button label={error ? 'Reconnect to updated PC daemon' : value ? 'Refresh (' + matches?.length + ')' : 'Loading Codex...'} onPress={refresh} />
        <FlatList data={matches} keyExtractor={t => t.id}
            ListEmptyComponent={value && !error ? <Text style={{ color: colors.textSecondary }}>No conversations found.</Text> : null}
            renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => open(item)}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14,
                    backgroundColor: pressed ? colors.surfaceHigh : colors.surface })}>
                <Ionicons name="terminal-outline" size={24} color={colors.textSecondary} />
                <View style={{ flex: 1 }}>
                    <Text numberOfLines={2} style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>{item.title}</Text>
                    <Text numberOfLines={1} ellipsizeMode="head" style={{ color: colors.textSecondary }}>{item.cwd}</Text>
                </View>
                <Text style={{ color: colors.textSecondary }}>{new Date(item.updatedAt * 1000).toLocaleDateString()}</Text>
            </Pressable>} />
    </>;
}

function Conversation({ machine, thread, back, drafts, onBranch }: {
    onBranch: (id: string) => void;
    machine: string; thread: Thread; back: () => void; drafts: Map<string, string>;
}) {
    const { theme: { colors } } = useUnistyles();
    const [text, setText] = useState(drafts.get(thread.id) ?? '');
    const [sending, setSending] = useState(false);
    const [warning, setWarning] = useState('');
    const [locked, setLocked] = useState(false);
    const [before, setBefore] = useState<number>();
    const { value, error, refresh } = usePoll(async () => {
        const pages: Message[] = [];
        let page = await call<History>(machine, { action: 'read', id: thread.id });
        const latest = page;
        while (before !== undefined && page.start > before) {
            const previous = await call<History>(machine, { action: 'read', id: thread.id, before: page.start });
            if (previous.start >= page.start) break;
            pages.unshift(...previous.rows);
            page = previous;
        }
        return { ...latest, start: page.start, rows: pages.concat(latest.rows).reverse() };
    }, 3500);
    const lock = useRef(false);
    const send = async (branch = false) => {
        if (!value || lock.current || error) return;
        if (branch && (!locked || value.busy || !text.trim())) return;
        lock.current = true;
        setSending(true);
        setWarning('');
        try {
            const result = await call<{ ok: boolean; threadId?: string }>(machine, {
                action: value.canStop ? 'stop' : branch ? 'branch' : 'send', id: thread.id, text, lastTurn: value.lastTurn,
            });
            if (!result.ok || (branch && !result.threadId)) throw new Error('No confirmation');
            setLocked(false);
            if (!value.canStop) { setText(''); drafts.delete(thread.id); }
            if (branch && result.threadId) onBranch(result.threadId);
        } catch (reason) {
            setLocked(reason instanceof ConversationError && reason.code === 'writer_busy');
            setWarning(reason instanceof ConversationError ? reason.message : 'No confirmation from the PC. Refresh before retrying.');
        } finally {
            lock.current = false;
            setSending(false);
            refresh();
        }
    };
    return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, maxWidth: 880, width: '100%', alignSelf: 'center', paddingHorizontal: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Button label="Back" onPress={back} />
            <Text numberOfLines={1} style={{ flex: 1, color: colors.text, fontWeight: '600' }}>{thread.title}</Text>
            <Button label="Refresh" onPress={refresh} />
        </View>
        <FlatList inverted data={value?.rows} keyExtractor={(_, i) => String((value?.end ?? 0) - i)}
            ListFooterComponent={value?.start ? <Button label="Earlier messages" onPress={() => { setBefore(value.start - 1); refresh(); }} /> : null}
            renderItem={({ item }) => <Text selectable style={{ alignSelf: item.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: '92%', fontSize: 16, lineHeight: 23, marginVertical: 6, padding: 13, borderRadius: 18,
                color: item.role === 'user' ? 'white' : colors.text, backgroundColor: item.role === 'user' ? '#0866db' : colors.surfaceHigh }}>
                {item.text}
            </Text>} />
        <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, marginVertical: 6 }}>
            {error ? 'Connection lost. Retrying...' : warning || (!value ? 'Loading...' : value.busy ? 'Working...' :
                value.failed ? 'Last turn stopped or failed' : value.model || 'Codex')}
        </Text>
        {locked && !value?.busy && <Button label="Send in a new branch" onPress={() => send(true)}
            disabled={sending || error || !text.trim()} />}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 8 }}>
            <TextInput accessibilityLabel="Message Codex" value={text} editable={!sending} multiline disableFullscreenUI
                placeholder="Message Codex" placeholderTextColor={colors.textSecondary} maxLength={32000}
                onChangeText={next => { setText(next); drafts.set(thread.id, next); }}
                style={{ flex: 1, padding: 12, maxHeight: 120, backgroundColor: colors.surfaceHigh, borderRadius: 22, color: colors.text, fontSize: 16 }} />
            <Button active label={value?.canStop ? 'Stop' : locked ? 'Retry' : 'Send'} onPress={() => send()}
                disabled={sending || error || !value || (!value.canStop && (value.busy || !text.trim()))} />
        </View>
    </KeyboardAvoidingView>;
}
