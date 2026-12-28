import React, { useState, useEffect } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { Platform, View, Text, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '@/auth/AuthContext';
import { RoundButton } from '@/components/RoundButton';
import { Typography } from '@/constants/Typography';
import { encodeBase64 } from '@/encryption/base64';
import { generateAuthKeyPair, authQRStart } from '@/auth/authQRStart';
import { authQRWait } from '@/auth/authQRWait';
import { t } from '@/text';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { QRCode } from '@/components/qr/QRCode';

const QR_SIZE = 260;

const stylesheet = StyleSheet.create((theme) => ({
    scrollView: {
        flex: 1,
        backgroundColor: Platform.select({ web: theme.colors.surface, default: 'transparent' }),
    },
    container: {
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 32,
        paddingVertical: 24,
    },
    instruction: {
        ...Typography.default(),
        fontSize: 17,
        lineHeight: 22,
        color: theme.colors.text,
        textAlign: 'center',
        marginBottom: 8,
    },
    path: {
        ...Typography.default(),
        fontSize: 15,
        lineHeight: 20,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        marginBottom: 32,
    },
    qrPlaceholder: {
        width: QR_SIZE,
        height: QR_SIZE,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 16,
        backgroundColor: Platform.select({ web: theme.colors.surface, default: theme.colors.surfaceHigh }),
    },
    qrFrame: {
        padding: 12,
        borderRadius: 16,
        backgroundColor: 'white',
    },
    buttonContainer: {
        width: 280,
        maxWidth: '100%',
        marginTop: 32,
    },
}));

/**
 * Restore by scanning from another phone that already has the account.
 * The QR here is scanned by the other device, not by this one.
 */
export function PairingCode({ children, home = false }: { children?: React.ReactNode; home?: boolean }) {
    const focused = useIsFocused();
    const { theme } = useUnistyles();
    const [attempt, retry] = React.useReducer(n => n + 1, 0);
    if (!focused) return null;
    return <>
        {home && <Text accessibilityRole="header" style={{
            ...Typography.default('semiBold'), textAlign: 'center', paddingVertical: 16,
            fontSize: 17, color: theme.colors.text, backgroundColor: theme.colors.surface,
        }}>{t('onboarding.restoreTitle')}</Text>}
        <PairingAttempt key={attempt} retry={retry}>{children}</PairingAttempt>
    </>;
}

function PairingAttempt({ children, retry }: { children?: React.ReactNode; retry: () => void }) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const auth = useAuth();
    const { width } = useWindowDimensions();
    const router = useRouter();
    const [authReady, setAuthReady] = useState(false);
    const [failed, setFailed] = useState(false);

    // Memoize keypair generation to prevent re-creating on re-renders
    const keypair = React.useMemo(() => generateAuthKeyPair(), []);

    // Start QR authentication when component mounts
    useEffect(() => {
        let cancelled = false;
        const timeout = setTimeout(() => {
            cancelled = true;
            setFailed(true);
        }, 5 * 60_000);
        const startQRAuth = async () => {
            try {
                // Send authentication request
                const success = await authQRStart(keypair);
                if (cancelled) return;
                if (!success) throw new Error('Pairing unavailable');

                setAuthReady(true);

                // Start waiting for authentication
                const credentials = await authQRWait(
                    keypair,
                    () => {},
                    () => cancelled
                );

                if (credentials && !cancelled) {
                    clearTimeout(timeout);
                    // Convert secret bytes to base64url string for login
                    const secretString = encodeBase64(credentials.secret, 'base64url');
                    if (auth.isAuthenticated) {
                        setAuthReady(false);
                        setFailed(true);
                    }
                    await auth.login(credentials.token, secretString);
                    if (!cancelled && !children && !auth.isAuthenticated) {
                        // Straight home: the home route now renders the
                        // signed-in state, and there is no restore screen to
                        // return to.
                        router.dismissTo('/');
                    }
                } else if (!cancelled) {
                    setFailed(true);
                }

            } catch {
                if (!cancelled) setFailed(true);
            } finally {
                clearTimeout(timeout);
                if (!cancelled) setAuthReady(false);
            }
        };

        startQRAuth();

        // Cleanup function
        return () => {
            cancelled = true;
            clearTimeout(timeout);
        };
    }, [keypair]);

    return (
        <ScrollView style={styles.scrollView} contentContainerStyle={styles.container}>
            <Text style={styles.instruction}>{Platform.OS === 'web' && !auth.isAuthenticated ? t('welcome.loginWithMobileApp') : t('onboarding.restoreScan')}</Text>
            <Text style={styles.path}>Agentic Messenger › {t('tabs.settings')} › {t('settingsAccount.linkNewDevice')}</Text>
            {failed ? (
                <RoundButton title="Get a new QR code" onPress={() => retry()} />
            ) : authReady ? (
                <View style={styles.qrFrame}>
                    <QRCode
                        data={'happy:///account?' + encodeBase64(keypair.publicKey, 'base64url')}
                        size={Math.min(QR_SIZE, Math.max(140, width - 88))}
                        foregroundColor={'black'}
                        backgroundColor={'white'}
                    />
                </View>
            ) : (
                <View style={styles.qrPlaceholder}>
                    <ActivityIndicator size="small" color={theme.colors.text} />
                </View>
            )}
            <View style={styles.buttonContainer}>
                <RoundButton
                    size="normal"
                    display="inverted"
                    title={t('onboarding.restoreUseKey')}
                    onPress={() => router.push('/restore/manual')}
                />
                {children}
            </View>
        </ScrollView>
    );
}
