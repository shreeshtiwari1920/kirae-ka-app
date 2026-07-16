import { useState } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/src/contexts/AuthContext';
import { theme } from '@/src/theme';

export default function Login() {
  const { sendOtp, verifyOtp } = useAuth();
  const router = useRouter();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [normalizedPhone, setNormalizedPhone] = useState('');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [devShortcut, setDevShortcut] = useState<string | null>(null);

  const doSend = async () => {
    setErr(null); setBusy(true);
    try {
      const res = await sendOtp(phone);
      setNormalizedPhone(res.phone);
      setDevOtp(res.dev_otp || null);
      setDevShortcut(res.dev_shortcut || null);
      setStep('otp');
      setCode('');
    } catch (e: any) {
      setErr(e.message || 'Failed to send OTP');
    } finally { setBusy(false); }
  };

  const doVerify = async () => {
    setErr(null); setBusy(true);
    try {
      await verifyOtp(normalizedPhone, code);
      router.replace('/');
    } catch (e: any) {
      setErr(e.message || 'Verification failed');
    } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={styles.c} testID="login-screen">
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.top}>
            <View style={styles.logo}><Ionicons name="home" size={44} color={theme.color.onBrandPrimary} /></View>
            <Text style={styles.brand}>KiraeKa</Text>
            <Text style={styles.tagline}>Rent & electricity, one shared record.</Text>
          </View>

          {step === 'phone' ? (
            <View style={styles.card} testID="phone-step">
              <Text style={styles.stepTitle}>Enter your phone number</Text>
              <Text style={styles.stepSub}>We&apos;ll send you a 6-digit code to verify.</Text>
              <View style={styles.phoneRow}>
                <View style={styles.cc}><Text style={styles.ccText}>+91</Text></View>
                <TextInput
                  testID="phone-input"
                  style={styles.phoneInput}
                  keyboardType="phone-pad"
                  placeholder="10-digit mobile number"
                  placeholderTextColor={theme.color.muted}
                  value={phone}
                  onChangeText={setPhone}
                  maxLength={15}
                  autoFocus
                />
              </View>
              {err ? <Text style={styles.err} testID="login-error">{err}</Text> : null}
              <Pressable
                testID="send-otp-btn"
                disabled={!phone || busy}
                onPress={doSend}
                style={[styles.btn, (!phone || busy) && { opacity: 0.5 }]}
              >
                {busy ? <ActivityIndicator color={theme.color.onBrandPrimary} /> : <Text style={styles.btnText}>Send OTP</Text>}
              </Pressable>
            </View>
          ) : (
            <View style={styles.card} testID="otp-step">
              <Text style={styles.stepTitle}>Enter the 6-digit code</Text>
              <Text style={styles.stepSub}>Sent to <Text style={{ fontWeight: '700' }}>{normalizedPhone}</Text></Text>
              {devOtp ? (
                <View style={styles.devBanner} testID="dev-otp-banner">
                  <Ionicons name="construct-outline" size={16} color={theme.color.warning} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.devTitle}>DEV MODE</Text>
                    <Text style={styles.devText}>Your code: <Text style={styles.devCode}>{devOtp}</Text></Text>
                    <Text style={styles.devText}>Shortcut (always works): <Text style={styles.devCode}>{devShortcut}</Text></Text>
                  </View>
                </View>
              ) : null}
              <TextInput
                testID="otp-input"
                style={styles.otpInput}
                keyboardType="number-pad"
                placeholder="123456"
                placeholderTextColor={theme.color.muted}
                value={code}
                onChangeText={setCode}
                maxLength={6}
                autoFocus
              />
              {err ? <Text style={styles.err} testID="login-error">{err}</Text> : null}
              <Pressable
                testID="verify-otp-btn"
                disabled={code.length < 4 || busy}
                onPress={doVerify}
                style={[styles.btn, (code.length < 4 || busy) && { opacity: 0.5 }]}
              >
                {busy ? <ActivityIndicator color={theme.color.onBrandPrimary} /> : <Text style={styles.btnText}>Verify & Continue</Text>}
              </Pressable>
              <Pressable testID="change-phone-btn" onPress={() => { setStep('phone'); setErr(null); }} style={styles.linkBtn}>
                <Text style={styles.linkText}>Change phone number</Text>
              </Pressable>
              <Pressable testID="resend-otp-btn" onPress={doSend} disabled={busy} style={styles.linkBtn}>
                <Text style={styles.linkText}>Resend OTP</Text>
              </Pressable>
            </View>
          )}

          <Text style={styles.legal}>By continuing you agree to KiraeKa&apos;s terms.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface },
  scroll: { paddingHorizontal: theme.spacing.lg, paddingBottom: theme.spacing['3xl'], gap: theme.spacing.xl, flexGrow: 1 },
  top: { alignItems: 'center', gap: theme.spacing.sm, marginTop: theme.spacing['2xl'] },
  logo: { width: 84, height: 84, borderRadius: 24, backgroundColor: theme.color.brand, alignItems: 'center', justifyContent: 'center' },
  brand: { fontSize: 32, fontWeight: '700', color: theme.color.onSurface, letterSpacing: -0.5, marginTop: theme.spacing.sm },
  tagline: { fontSize: 14, color: theme.color.muted, textAlign: 'center' },
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.color.border, padding: theme.spacing.xl, gap: theme.spacing.md },
  stepTitle: { fontSize: 20, fontWeight: '700', color: theme.color.onSurface },
  stepSub: { fontSize: 13, color: theme.color.muted, marginTop: -theme.spacing.sm },
  phoneRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: theme.color.borderStrong, borderRadius: theme.radius.md, overflow: 'hidden' },
  cc: { paddingHorizontal: theme.spacing.md, paddingVertical: 14, borderRightWidth: 1, borderRightColor: theme.color.border, backgroundColor: theme.color.surfaceTertiary },
  ccText: { fontSize: 16, fontWeight: '600', color: theme.color.onSurface },
  phoneInput: { flex: 1, fontSize: 17, paddingHorizontal: theme.spacing.md, paddingVertical: 14, color: theme.color.onSurface },
  otpInput: { fontSize: 26, letterSpacing: 8, textAlign: 'center', paddingVertical: 16, borderWidth: 1, borderColor: theme.color.borderStrong, borderRadius: theme.radius.md, color: theme.color.onSurface, fontWeight: '600' },
  btn: { backgroundColor: theme.color.brand, paddingVertical: 15, borderRadius: theme.radius.md, alignItems: 'center', marginTop: theme.spacing.sm, minHeight: 52 },
  btnText: { color: theme.color.onBrandPrimary, fontWeight: '600', fontSize: 16 },
  err: { color: theme.color.error, textAlign: 'center', fontSize: 13 },
  legal: { fontSize: 11, color: theme.color.muted, textAlign: 'center', marginTop: 'auto' },
  linkBtn: { alignItems: 'center', paddingVertical: theme.spacing.sm },
  linkText: { color: theme.color.brand, fontWeight: '600', fontSize: 13 },
  devBanner: { flexDirection: 'row', gap: theme.spacing.sm, backgroundColor: '#FFF4E5', padding: theme.spacing.md, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.warning },
  devTitle: { fontSize: 11, fontWeight: '700', color: theme.color.warning, letterSpacing: 0.8 },
  devText: { fontSize: 12, color: theme.color.onSurface, marginTop: 2 },
  devCode: { fontWeight: '700', fontSize: 14, color: theme.color.brand, letterSpacing: 2 },
});
