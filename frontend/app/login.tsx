import { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/src/contexts/AuthContext';
import { theme } from '@/src/theme';

export default function Login() {
  const { loginWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const onPress = async () => {
    setErr(null);
    setBusy(true);
    try {
      await loginWithGoogle();
    } catch (e: any) {
      setErr(e.message || 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.c} testID="login-screen">
      <View style={styles.top}>
        <View style={styles.logoWrap}>
          <View style={styles.logo}>
            <Ionicons name="home" size={44} color={theme.color.onBrandPrimary} />
          </View>
          <Text style={styles.brand}>KiraeKa</Text>
          <Text style={styles.tagline}>Rent & electricity, one shared record.</Text>
        </View>
        <View style={styles.featureList}>
          {[
            ['receipt-outline', 'Track rent & electricity in one place'],
            ['card-outline', 'Pay via UPI or in-app checkout'],
            ['notifications-outline', 'Instant payment confirmations'],
          ].map(([icon, text]) => (
            <View key={text} style={styles.feature}>
              <Ionicons name={icon as any} size={20} color={theme.color.brand} />
              <Text style={styles.featureText}>{text}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.bottom}>
        {err ? <Text style={styles.err} testID="login-error">{err}</Text> : null}
        <Pressable
          testID="google-login-button"
          onPress={onPress}
          disabled={busy}
          style={({ pressed }) => [styles.btn, pressed && { opacity: 0.85 }]}
        >
          {busy ? (
            <ActivityIndicator color={theme.color.onBrandPrimary} />
          ) : (
            <>
              <Ionicons name="logo-google" size={20} color={theme.color.onBrandPrimary} />
              <Text style={styles.btnText}>Continue with Google</Text>
            </>
          )}
        </Pressable>
        <Text style={styles.legal}>By continuing you agree to KiraeKa&apos;s terms.</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface, paddingHorizontal: theme.spacing.lg, justifyContent: 'space-between' },
  top: { alignItems: 'center', marginTop: theme.spacing['3xl'] },
  logoWrap: { alignItems: 'center', gap: theme.spacing.md, marginBottom: theme.spacing['2xl'] },
  logo: { width: 84, height: 84, borderRadius: 24, backgroundColor: theme.color.brand, alignItems: 'center', justifyContent: 'center' },
  brand: { fontSize: 32, fontWeight: '700', color: theme.color.onSurface, letterSpacing: -0.5 },
  tagline: { fontSize: 15, color: theme.color.muted, textAlign: 'center' },
  featureList: { gap: theme.spacing.md, alignSelf: 'stretch', marginTop: theme.spacing.xl },
  feature: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md, backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.lg, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border },
  featureText: { fontSize: 14, color: theme.color.onSurface, flex: 1 },
  bottom: { paddingBottom: theme.spacing.xl, gap: theme.spacing.md },
  err: { color: theme.color.error, textAlign: 'center', fontSize: 13 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.spacing.sm, backgroundColor: theme.color.brand, paddingVertical: 16, borderRadius: theme.radius.md, minHeight: 52 },
  btnText: { color: theme.color.onBrandPrimary, fontSize: 16, fontWeight: '600' },
  legal: { fontSize: 11, color: theme.color.muted, textAlign: 'center' },
});
