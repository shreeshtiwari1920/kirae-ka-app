import { useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { FirebaseRecaptchaVerifierModal } from 'expo-firebase-recaptcha';
import { PhoneAuthProvider, RecaptchaVerifier, signInWithCredential, signInWithPhoneNumber } from 'firebase/auth';
import type { ConfirmationResult } from 'firebase/auth';
import { firebaseAuth, firebaseConfig } from '@/src/firebase';
import { useAuth } from '@/src/contexts/AuthContext';
import { theme } from '@/src/theme';

function normalizePhoneClient(raw: string): string {
  const trimmed = (raw || '').trim();
  const cleaned = trimmed.replace(/[^0-9+]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  const digits = cleaned.replace(/[^0-9]/g, '');
  if (digits.length === 10) return '+91' + digits;
  return '+' + digits;
}

export default function Login() {
  const { loginWithFirebaseIdToken } = useAuth();
  const router = useRouter();

  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phone, setPhone] = useState('');
  const [normalizedPhone, setNormalizedPhone] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Native (Expo Go): FirebaseRecaptchaVerifierModal ref + verificationId
  const recaptchaRef = useRef<any>(null);
  const [verificationId, setVerificationId] = useState<string | null>(null);
  // Web: ConfirmationResult from signInWithPhoneNumber
  const confirmationRef = useRef<ConfirmationResult | null>(null);
  const webRecaptchaRef = useRef<RecaptchaVerifier | null>(null);

  const doSend = async () => {
    setErr(null);
    setBusy(true);
    try {
      const e164 = normalizePhoneClient(phone);
      if (!e164 || e164.length < 8) throw new Error('Enter a valid phone number');
      setNormalizedPhone(e164);
      if (Platform.OS === 'web') {
        // Reset old recaptcha instance if any
        if (webRecaptchaRef.current) {
          try { webRecaptchaRef.current.clear(); } catch {}
          webRecaptchaRef.current = null;
        }
        const verifier = new RecaptchaVerifier(firebaseAuth, 'kiraeka-recaptcha', { size: 'invisible' });
        webRecaptchaRef.current = verifier;
        await verifier.render();
        const confirmation = await signInWithPhoneNumber(firebaseAuth, e164, verifier);
        confirmationRef.current = confirmation;
      } else {
        if (!recaptchaRef.current) throw new Error('Recaptcha not ready');
        const provider = new PhoneAuthProvider(firebaseAuth);
        const vid = await provider.verifyPhoneNumber(e164, recaptchaRef.current);
        setVerificationId(vid);
      }
      setStep('otp');
      setCode('');
    } catch (e: any) {
      const raw = e?.message || String(e);
      let friendly = raw;
      if (raw.includes('auth/invalid-phone-number')) friendly = 'Invalid phone number format.';
      else if (raw.includes('auth/too-many-requests')) friendly = 'Too many attempts. Try again later.';
      else if (raw.includes('auth/quota-exceeded')) friendly = 'SMS quota exceeded on this project.';
      else if (raw.includes('auth/billing-not-enabled')) friendly = 'Firebase billing not enabled — add a test phone number in the Firebase Console for free testing.';
      else if (raw.includes('auth/captcha-check-failed') || raw.includes('recaptcha')) friendly = 'Recaptcha failed — refresh and try again.';
      setErr(friendly);
    } finally { setBusy(false); }
  };

  const doVerify = async () => {
    setErr(null);
    setBusy(true);
    try {
      let idToken: string;
      if (Platform.OS === 'web') {
        if (!confirmationRef.current) throw new Error('No confirmation in progress');
        const cred = await confirmationRef.current.confirm(code);
        idToken = await cred.user.getIdToken();
      } else {
        if (!verificationId) throw new Error('No verification in progress');
        const credential = PhoneAuthProvider.credential(verificationId, code);
        const result = await signInWithCredential(firebaseAuth, credential);
        idToken = await result.user.getIdToken();
      }
      await loginWithFirebaseIdToken(idToken);
      router.replace('/');
    } catch (e: any) {
      const raw = e?.message || String(e);
      let friendly = raw;
      if (raw.includes('auth/invalid-verification-code')) friendly = 'Wrong code — please try again.';
      else if (raw.includes('auth/code-expired')) friendly = 'Code expired — please request a new one.';
      setErr(friendly);
    } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={styles.c} testID="login-screen">
      {/* Native reCAPTCHA modal — invisible on web */}
      {Platform.OS !== 'web' ? (
        <FirebaseRecaptchaVerifierModal
          ref={recaptchaRef}
          firebaseConfig={firebaseConfig}
          attemptInvisibleVerification={true}
        />
      ) : null}
      {/* Web reCAPTCHA container — nativeID maps to HTML id */}
      {Platform.OS === 'web' ? <View nativeID="kiraeka-recaptcha" style={{ height: 0, width: 0 }} /> : null}

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.top}>
            <View style={styles.logo}><Ionicons name="home" size={44} color={theme.color.onBrandPrimary} /></View>
            <Text style={styles.brand}>KiraeKa</Text>
            <Text style={styles.tagline}>Rent & electricity, one shared record.</Text>
          </View>

          {step === 'phone' ? (
            <View style={styles.card} testID="phone-step">
              <Text style={styles.stepTitle}>Enter your phone number</Text>
              <Text style={styles.stepSub}>Firebase will send you a 6-digit code.</Text>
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
              <Pressable testID="change-phone-btn" onPress={() => { setStep('phone'); setErr(null); confirmationRef.current = null; setVerificationId(null); }} style={styles.linkBtn}>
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
});
