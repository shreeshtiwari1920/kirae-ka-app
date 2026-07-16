import { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/src/contexts/AuthContext';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function Onboarding() {
  const { user, setRole, logout, refreshUser } = useAuth();
  const [busy, setBusy] = useState<null | 'owner' | 'tenant'>(null);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();

  const pick = async (role: 'owner' | 'tenant') => {
    setErr(null);
    setBusy(role);
    try {
      await setRole(role);
      if (role === 'owner') {
        // Seed demo data for first-time owner
        try {
          await api('/seed/demo', { method: 'POST' });
          await refreshUser();
        } catch {}
      }
      router.replace('/(tabs)');
    } catch (e: any) {
      setErr(e.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <SafeAreaView style={styles.c} testID="onboarding-screen">
      <View style={styles.header}>
        <Text style={styles.hi}>Hi, {user?.name?.split(' ')[0] || 'there'}!</Text>
        <Text style={styles.q}>How will you use KiraeKa?</Text>
      </View>
      <View style={styles.options}>
        <Pressable
          testID="role-owner-button"
          disabled={!!busy}
          onPress={() => pick('owner')}
          style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
        >
          <View style={styles.iconWrap}>
            <Ionicons name="key" size={28} color={theme.color.onBrandPrimary} />
          </View>
          <Text style={styles.title}>I&apos;m an Owner</Text>
          <Text style={styles.desc}>I rent out rooms and want to track dues from my tenants.</Text>
          {busy === 'owner' ? <ActivityIndicator style={{ marginTop: 8 }} color={theme.color.brand} /> : null}
        </Pressable>
        <Pressable
          testID="role-tenant-button"
          disabled={!!busy}
          onPress={() => pick('tenant')}
          style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
        >
          <View style={[styles.iconWrap, { backgroundColor: theme.color.brandSecondary }]}>
            <Ionicons name="person" size={28} color={theme.color.onBrandPrimary} />
          </View>
          <Text style={styles.title}>I&apos;m a Tenant</Text>
          <Text style={styles.desc}>My landlord invited me — I want to view and pay my bills.</Text>
          {busy === 'tenant' ? <ActivityIndicator style={{ marginTop: 8 }} color={theme.color.brand} /> : null}
        </Pressable>
      </View>
      {err ? <Text style={styles.err} testID="onboarding-error">{err}</Text> : null}
      <Pressable testID="onboarding-logout" onPress={async () => { await logout(); router.replace('/login'); }} style={{ padding: theme.spacing.md, alignItems: 'center' }}>
        <Text style={{ color: theme.color.muted }}>Not you? Sign out</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface, padding: theme.spacing.lg },
  header: { marginTop: theme.spacing['2xl'], marginBottom: theme.spacing['2xl'] },
  hi: { fontSize: 16, color: theme.color.muted, marginBottom: 4 },
  q: { fontSize: 28, fontWeight: '700', color: theme.color.onSurface },
  options: { gap: theme.spacing.md, flex: 1 },
  card: { backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.xl, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.color.border },
  iconWrap: { width: 56, height: 56, borderRadius: 16, backgroundColor: theme.color.brand, alignItems: 'center', justifyContent: 'center', marginBottom: theme.spacing.md },
  title: { fontSize: 20, fontWeight: '700', color: theme.color.onSurface, marginBottom: 4 },
  desc: { fontSize: 14, color: theme.color.muted, lineHeight: 20 },
  err: { color: theme.color.error, textAlign: 'center', marginBottom: theme.spacing.md },
});
